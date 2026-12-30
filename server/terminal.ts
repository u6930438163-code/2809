import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import { Client as SshClient, type ClientChannel } from 'ssh2';
import { WebSocketServer, type WebSocket } from 'ws';
import { loadServerConfig } from './config';
import { isSshConfigured, verifyVesselHost } from './infra';

const PTY_PYTHON_SCRIPT = `
import os, pty, select, sys, termios, struct, fcntl, signal, json

pid, fd = pty.fork()
if pid == 0:
    env = os.environ.copy()
    env.setdefault("TERM", "xterm-256color")
    env["PS1"] = "\\[\\033[1;36m\\]" + env.get("BASTILLA_PROMPT_HOST", "bastilla-sandbox") + "\\[\\033[0m\\]:\\[\\033[1;34m\\]\\w\\[\\033[0m\\]$ "
    os.execvpe("/bin/bash", ["/bin/bash", "--norc", "-i"], env)

os.set_blocking(sys.stdin.fileno(), False)
os.set_blocking(fd, False)

# Control commands arrive prefixed with \\x1dRESIZE:cols,rows\\x1d
buf = b""
while True:
    r, _, _ = select.select([fd, sys.stdin.fileno()], [], [], 0.1)
    if fd in r:
        try:
            data = os.read(fd, 4096)
            if not data:
                break
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()
        except OSError:
            break
    if sys.stdin.fileno() in r:
        try:
            chunk = os.read(sys.stdin.fileno(), 4096)
            if not chunk:
                break
            buf += chunk
            while b"\\x1dRESIZE:" in buf:
                start = buf.index(b"\\x1dRESIZE:")
                before = buf[:start]
                if before:
                    os.write(fd, before)
                end = buf.find(b"\\x1d", start + 1)
                if end == -1:
                    buf = buf[start:]
                    break
                ctrl = buf[start+8:end].decode("utf-8", errors="ignore")
                buf = buf[end+1:]
                if "," in ctrl:
                    c, rows = ctrl.split(",", 1)
                    winsize = struct.pack("HHHH", int(rows), int(c), 0, 0)
                    fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)
            else:
                if buf:
                    os.write(fd, buf)
                    buf = b""
        except OSError:
            break

_, status = os.waitpid(pid, 0)
code = os.waitstatus_to_exitcode(status)
sys.stderr.write(f"\\n[PTY EXIT CODE: {code}]\\n")
sys.stderr.flush()
`;

export function attachTerminalWebSocket(wss: WebSocketServer) {
  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const url = new URL(req.url || '/ws/terminal', 'http://localhost');
    const mode = url.searchParams.get('mode') || 'auto';
    const cols = Math.max(20, Math.min(300, Number(url.searchParams.get('cols')) || 100));
    const rows = Math.max(10, Math.min(120, Number(url.searchParams.get('rows')) || 28));

    const cfg = loadServerConfig();
    const tryRemote = mode !== 'local' && isSshConfigured();

    if (tryRemote) {
      startRemoteSshPty(ws, cfg, cols, rows);
    } else {
      startLocalPty(ws, cols, rows);
    }
  });
}

function detectLocalPtyHostMeta() {
  let osPretty = `${os.type()} ${os.release()}`;
  let isDebian13 = false;
  try {
    const raw = fs.readFileSync('/etc/os-release', 'utf8');
    const prettyMatch = raw.match(/^PRETTY_NAME="?([^"\n]+)"?/m);
    if (prettyMatch?.[1]) osPretty = prettyMatch[1];
    isDebian13 =
      /^VERSION_ID="?13"?$/m.test(raw) || /^VERSION_CODENAME=trixie$/m.test(raw);
  } catch {
    // ignore missing /etc/os-release
  }
  const rel = os.release().toLowerCase();
  const isGvisor = rel.includes('gvisor');
  const isNativeDebian13 = !isGvisor && isDebian13 && fs.existsSync('/run/systemd/system');

  return {
    target: isNativeDebian13 ? ('EBON_HAWK_28_LOCAL_VM' as const) : ('LOCAL_SANDBOX' as const),
    promptTag: isNativeDebian13 ? 'ebon-hawk-28' : 'bastilla-sandbox',
    environment: isNativeDebian13
      ? `Native Linux PTY (${osPretty} · ${os.release()})`
      : isGvisor
      ? `gVisor container (${osPretty}) — brak kluczy SSH ebon_hawk_28`
      : `Local PTY (${osPretty} · ${os.release()})`,
  };
}

function startLocalPty(ws: WebSocket, cols: number, rows: number) {
  const hostMeta = detectLocalPtyHostMeta();
  let proc: ChildProcessWithoutNullStreams | null = null;
  try {
    const drop = process.getuid?.() === 0;
    const args = ['-I', '-u', '-c', PTY_PYTHON_SCRIPT];
    proc = spawn(drop ? '/usr/bin/setpriv' : 'python3', drop ?
      ['--reuid=65534','--regid=65534','--clear-groups','--no-new-privs','python3', ...args] : args, {
      cwd: process.cwd(),
      env: {
        PATH: '/usr/local/bin:/usr/bin:/bin',
        LANG: 'C.UTF-8',
        HOME: '/nonexistent',
        TERM: 'xterm-256color',
        BASTILLA_PROMPT_HOST: hostMeta.promptTag,
      },
    });
  } catch (err: unknown) {
    ws.send(
      JSON.stringify({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to start PTY',
      })
    );
    ws.close();
    return;
  }

  ws.send(
    JSON.stringify({
      type: 'meta',
      target: hostMeta.target,
      hostId: os.hostname(),
      environment: hostMeta.environment,
    })
  );

  proc.once('error', () => ws.close(1011, 'PTY unavailable'));
  proc.stdin.on('error', () => ws.close());
  // Initial resize
  proc.stdin.write(`\x1dRESIZE:${cols},${rows}\x1d`);

  proc.stdout.on('data', (chunk: Buffer) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify({ type: 'data', data: chunk.toString('utf8') }));
    }
  });

  proc.stderr.on('data', (chunk: Buffer) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify({ type: 'data', data: chunk.toString('utf8') }));
    }
  });

  proc.on('close', (code) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify({ type: 'exit', code: code ?? 0 }));
    }
  });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString('utf8')) as {
        type: 'input' | 'resize' | 'signal';
        data?: string;
        cols?: number;
        rows?: number;
      };
      if (!proc || proc.killed) return;
      if (msg.type === 'input' && typeof msg.data === 'string') {
        proc.stdin.write(msg.data);
      } else if (msg.type === 'resize' && msg.cols && msg.rows) {
        proc.stdin.write(`\x1dRESIZE:${msg.cols},${msg.rows}\x1d`);
      } else if (msg.type === 'signal' && msg.data === 'SIGINT') {
        proc.stdin.write('\x03');
      }
    } catch {
      // Ignore malformed frame
    }
  });

  ws.on('close', () => {
    if (proc && !proc.killed) {
      proc.kill('SIGTERM');
    }
  });
}

function startRemoteSshPty(
  ws: WebSocket,
  cfg: ReturnType<typeof loadServerConfig>,
  cols: number,
  rows: number
) {
  const conn = new SshClient();
  let streamRef: ClientChannel | null = null;

  conn
    .on('ready', () => {
      conn.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
        if (err) {
          ws.send(
            JSON.stringify({
              type: 'error',
              message: `SSH shell error: ${err.message}. Sesja zakończona.`,
            })
          );
          conn.end();
          ws.close(1011, 'SSH unavailable');
          return;
        }
        streamRef = stream;
        ws.send(
          JSON.stringify({
            type: 'meta',
            target: 'EBON_HAWK_28_REMOTE',
            hostId: cfg.vesselHost,
            environment: `SSH PTY @ ${cfg.vesselSshUser}@${cfg.vesselHost}`,
          })
        );

        stream.on('data', (chunk: Buffer) => {
          if (ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: 'data', data: chunk.toString('utf8') }));
          }
        });
        stream.stderr.on('data', (chunk: Buffer) => {
          if (ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: 'data', data: chunk.toString('utf8') }));
          }
        });
        stream.on('close', (code: number | null) => {
          if (ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: 'exit', code: code ?? 0 }));
          }
          conn.end();
        });
      });
    })
    .on('error', (err) => {
      if (ws.readyState === ws.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'data',
            data: `\r\n\x1b[33m[SSH ebon_hawk_28 niedostępny: ${err.message}]\x1b[0m\r\n`,
          })
        );
      }
      ws.close(1011, 'SSH unavailable');
    })
    .connect({
      host: cfg.vesselHost,
      hostVerifier: verifyVesselHost,
      port: cfg.vesselSshPort,
      username: cfg.vesselSshUser,
      privateKey: cfg.vesselSshPrivateKey,
      readyTimeout: 8000,
    });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString('utf8')) as {
        type: 'input' | 'resize' | 'signal';
        data?: string;
        cols?: number;
        rows?: number;
      };
      if (!streamRef) return;
      if (msg.type === 'input' && typeof msg.data === 'string') {
        streamRef.write(msg.data);
      } else if (msg.type === 'resize' && msg.cols && msg.rows) {
        streamRef.setWindow(msg.rows, msg.cols, 0, 0);
      } else if (msg.type === 'signal' && msg.data === 'SIGINT') {
        streamRef.write('\x03');
      }
    } catch {
      // Ignore malformed frame
    }
  });

  ws.on('close', () => {
    conn.end();
  });
}
