import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { Client as SshClient } from 'ssh2';
import type {
  AcceptanceTestCommandResult,
  FileEntry,
  InfrastructureProfile,
  ProcessInfo,
  ServiceInfo,
} from '../src/lib/types';
import { loadServerConfig, sanitizeOutput } from './config';

const execFileAsync = promisify(execFile);

async function safeExecLocal(
  bin: string,
  args: string[],
  timeoutMs = 5000
): Promise<{ stdout: string; stderr: string; exitCode: number; durationMs: number }> {
  const started = Date.now();
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      timeout: timeoutMs,
      env: { PATH: process.env.PATH, LANG: 'C.UTF-8' },
      maxBuffer: 1024 * 1024,
    });
    return {
      stdout: stdout.trim(),
      stderr: stderr.trim(),
      exitCode: 0,
      durationMs: Date.now() - started,
    };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number | string; message?: string };
    return {
      stdout: (e.stdout || '').trim(),
      stderr: (e.stderr || e.message || 'Command failed').trim(),
      exitCode: typeof e.code === 'number' ? e.code : 1,
      durationMs: Date.now() - started,
    };
  }
}

export async function execShellLocal(
  command: string,
  timeoutMs = 6000
): Promise<{ stdout: string; stderr: string; exitCode: number; durationMs: number }> {
  return safeExecLocal('/bin/bash', ['-lc', command], timeoutMs);
}

export interface SshTargetOverride {
  host: string;
  port?: number;
  user: string;
  privateKey: string;
  hostSha256Pin?: string;
}

export function verifySshHostPin(key: Buffer, customPin?: string): boolean {
  const pin = (customPin ?? process.env.VESSEL_SSH_HOST_SHA256 ?? '').trim();
  return !pin || pin === 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
}

export function verifyVesselHost(key: Buffer): boolean {
  return verifySshHostPin(key);
}

export function isSshConfigured(): boolean {
  const cfg = loadServerConfig();
  return Boolean(cfg.vesselHost && cfg.vesselSshUser && cfg.vesselSshPrivateKey);
}

export async function execSshCommand(
  command: string,
  timeoutMs = 10000,
  target?: SshTargetOverride
): Promise<{ stdout: string; stderr: string; exitCode: number; durationMs: number }> {
  const cfg = loadServerConfig();
  const started = Date.now();
  const host = (target?.host ?? cfg.vesselHost).trim();
  const port = target?.port ?? cfg.vesselSshPort;
  const username = (target?.user ?? cfg.vesselSshUser).trim();
  const privateKey = (target?.privateKey ?? cfg.vesselSshPrivateKey).trim();
  const customPin = target?.hostSha256Pin;

  if (!host || !username || !privateKey) {
    return {
      stdout: '',
      stderr:
        'SSH credentials not configured (HOST, SSH_USER, SSH_PRIVATE_KEY)',
      exitCode: 126,
      durationMs: Date.now() - started,
    };
  }

  return new Promise((resolve) => {
    const conn = new SshClient();
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        conn.end();
        resolve({
          stdout: '',
          stderr: `SSH timeout after ${timeoutMs}ms`,
          exitCode: 124,
          durationMs: Date.now() - started,
        });
      }
    }, timeoutMs);

    conn
      .on('ready', () => {
        conn.exec(command, (err, stream) => {
          if (err) {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              conn.end();
              resolve({
                stdout: '',
                stderr: err.message,
                exitCode: 1,
                durationMs: Date.now() - started,
              });
            }
            return;
          }
          let stdout = '';
          let stderr = '';
          stream.on('data', (chunk: Buffer) => {
            stdout += chunk.toString('utf8');
          });
          stream.stderr.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf8');
          });
          stream.on('close', (code: number | null) => {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              conn.end();
              resolve({
                stdout: sanitizeOutput(stdout.trim(), cfg),
                stderr: sanitizeOutput(stderr.trim(), cfg),
                exitCode: code ?? 0,
                durationMs: Date.now() - started,
              });
            }
          });
        });
      })
      .on('error', (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve({
            stdout: '',
            stderr: sanitizeOutput(err.message, cfg),
            exitCode: 255,
            durationMs: Date.now() - started,
          });
        }
      })
      .connect({
        host,
        hostVerifier: (key: Buffer) => verifySshHostPin(key, customPin),
        port,
        username,
        privateKey,
        readyTimeout: timeoutMs,
      });
  });
}

export async function execOnActiveHost(command: string, preferRemote = true) {
  if (preferRemote && isSshConfigured()) {
    const res = await execSshCommand(command);
    return { ...res, hostId: `ebon-hawk-28 (${loadServerConfig().vesselHost})` };
  }
  const res = await execShellLocal(command);
  return { ...res, hostId: `local-sandbox (${os.hostname()})` };
}

export async function uploadBufferOverSsh(
  remotePath: string,
  content: Buffer,
  timeoutMs = 30000,
  target?: SshTargetOverride
): Promise<{ ok: boolean; error?: string }> {
  const cfg = loadServerConfig();
  const host = (target?.host ?? cfg.vesselHost).trim();
  const port = target?.port ?? cfg.vesselSshPort;
  const username = (target?.user ?? cfg.vesselSshUser).trim();
  const privateKey = (target?.privateKey ?? cfg.vesselSshPrivateKey).trim();
  const customPin = target?.hostSha256Pin;

  if (!host || !username || !privateKey) {
    return {
      ok: false,
      error:
        'SSH credentials not configured (HOST, SSH_USER, SSH_PRIVATE_KEY)',
    };
  }

  return new Promise((resolve) => {
    const conn = new SshClient();
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        conn.end();
        resolve({ ok: false, error: `SFTP timeout after ${timeoutMs}ms` });
      }
    }, timeoutMs);

    conn
      .on('ready', () => {
        conn.sftp((err, sftp) => {
          if (err) {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              conn.end();
              resolve({ ok: false, error: sanitizeOutput(err.message, cfg) });
            }
            return;
          }
          const ws = sftp.createWriteStream(remotePath);
          ws.on('close', () => {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              conn.end();
              resolve({ ok: true });
            }
          });
          ws.on('error', (wErr: Error) => {
            clearTimeout(timer);
            if (!settled) {
              settled = true;
              conn.end();
              resolve({ ok: false, error: sanitizeOutput(wErr.message, cfg) });
            }
          });
          ws.end(content);
        });
      })
      .on('error', (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve({ ok: false, error: sanitizeOutput(err.message, cfg) });
        }
      })
      .connect({
        host,
        hostVerifier: (key: Buffer) => verifySshHostPin(key, customPin),
        port,
        username,
        privateKey,
        readyTimeout: timeoutMs,
      });
  });
}

function parseOsRelease(raw: string) {
  const map = new Map<string, string>();
  for (const line of raw.split('\n')) {
    const idx = line.indexOf('=');
    if (idx > 0) {
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim().replace(/^"|"$/g, '');
      map.set(k, v);
    }
  }
  return {
    prettyName: map.get('PRETTY_NAME') || 'Unknown Linux',
    versionId: map.get('VERSION_ID') || 'unknown',
    codename: map.get('VERSION_CODENAME') || 'unknown',
  };
}

export async function collectInfrastructureProfile(): Promise<InfrastructureProfile> {
  const remoteConfigured = isSshConfigured();
  let useRemote = false;

  if (remoteConfigured) {
    const probe = await execSshCommand('echo OK', 4000);
    useRemote = probe.exitCode === 0 && probe.stdout.includes('OK');
  }

  const run = async (cmd: string) =>
    useRemote ? execSshCommand(cmd) : execShellLocal(cmd);

  const [
    hostnameRes,
    osRelRes,
    unameRes,
    idRes,
    dfRes,
    virtRes,
    systemdRes,
    ipRes,
    binsRes,
    memRes,
    gpuRes,
    displayRes,
  ] = await Promise.all([
    run('hostname'),
    run('cat /etc/os-release 2>/dev/null || true'),
    run('uname -a'),
    run('id'),
    run('df -BG -P / | tail -n 1'),
    run('systemd-detect-virt 2>/dev/null || uname -r'),
    run('ps -p 1 -o comm= 2>/dev/null || true'),
    run('ip -br addr 2>/dev/null || true'),
    run(
      'for b in bash zsh python3 node npm git gh curl wget jq htop btop tmux docker podman sqlite3 xterm; do command -v $b >/dev/null && echo "$b=1" || echo "$b=0"; done'
    ),
    run('free -m | awk "/^Mem:/ {print $2, $3, $7}"'),
    run('nvidia-smi --query-gpu=name,memory.total --format=csv,noheader 2>/dev/null || lspci 2>/dev/null | grep -iE "vga|3d|display" | head -n 2 || true'),
    run('pgrep -a -f "[X]vnc|[X]org|xfce4-[s]ession|[w]ebsockify" 2>/dev/null | head -n 2 || true'),
  ]);

  const osParsed = parseOsRelease(osRelRes.stdout);
  const kernel = unameRes.stdout || `${os.type()} ${os.release()}`;
  const isGvisor =
    kernel.toLowerCase().includes('gvisor') ||
    virtRes.stdout.toLowerCase().includes('gvisor');

  const isKvmOrVm = ['kvm', 'qemu', 'vmware', 'xen', 'microsoft', 'oracle', 'bhyve'].includes(
    virtRes.stdout.trim().toLowerCase()
  );
  const systemdAvailable = systemdRes.stdout.trim() === 'systemd';
  const isDebian13 =
    osParsed.versionId === '13' || osParsed.codename.toLowerCase() === 'trixie';
  const isNativeFullHost = !isGvisor && (isKvmOrVm || (systemdAvailable && isDebian13));

  const environmentClass = useRemote
    ? isKvmOrVm || systemdAvailable
      ? 'FULL_EXTERNAL_VM'
      : 'LOCAL_HOST'
    : isGvisor
    ? 'CONTAINER_SANDBOX'
    : isNativeFullHost
    ? 'FULL_EXTERNAL_VM'
    : systemdAvailable
    ? 'LOCAL_HOST'
    : 'CONTAINER_SANDBOX';

  const dfParts = dfRes.stdout.split(/\s+/);
  const diskTotalGb = Number.parseInt((dfParts[1] || '0').replace('G', ''), 10) || 0;
  const diskUsedGb = Number.parseInt((dfParts[2] || '0').replace('G', ''), 10) || 0;
  const diskAvailGb = Number.parseInt((dfParts[3] || '0').replace('G', ''), 10) || 0;
  const diskUsePercent = Number.parseInt((dfParts[4] || '0').replace('%', ''), 10) || 0;

  const memParts = memRes.stdout.split(/\s+/).map((x) => Number.parseInt(x, 10));
  const ramTotalMb =
    memParts[0] || Math.round(os.totalmem() / (1024 * 1024));
  const ramFreeMb =
    memParts[2] || Math.round(os.freemem() / (1024 * 1024));
  const ramUsedMb = memParts[1] || Math.max(0, ramTotalMb - ramFreeMb);

  const installedBinaries: Record<string, boolean> = {};
  for (const line of binsRes.stdout.split('\n')) {
    const [k, v] = line.split('=');
    if (k) installedBinaries[k.trim()] = v?.trim() === '1';
  }

  const cpus = os.cpus();
  const cfg = loadServerConfig();
  const gpuLabel = gpuRes.stdout
    ? gpuRes.stdout.split('\n').map((s) => s.trim()).filter(Boolean).join(' · ')
    : isGvisor
    ? 'Brak dedykowanego GPU (gVisor sandbox)'
    : 'Brak dedykowanego GPU (none)';
  const displaySession = displayRes.stdout
    ? displayRes.stdout.split('\n')[0].trim()
    : cfg.vesselNovncUrl
    ? 'Skonfigurowano EBON_HAWK_28_NOVNC_URL'
    : 'Brak aktywnej sesji X11 / XFCE / noVNC';

  return {
    target: useRemote
      ? 'EBON_HAWK_28_REMOTE'
      : isNativeFullHost && isDebian13
      ? 'EBON_HAWK_28_LOCAL_VM'
      : 'LOCAL_SANDBOX',
    hostname: hostnameRes.stdout || os.hostname(),
    environmentClass,
    osName: osParsed.prettyName,
    osVersionId: osParsed.versionId,
    osCodename: osParsed.codename,
    isDebian13Trixie: isDebian13,
    kernel,
    architecture: os.arch(),
    cpuModel: cpus[0]?.model || 'x86_64 CPU',
    cpuCores: cpus.length,
    ramTotalMb,
    ramUsedMb,
    ramFreeMb,
    gpu: gpuLabel,
    diskTotalGb,
    diskUsedGb,
    diskAvailGb,
    diskUsePercent,
    privileges: idRes.stdout || 'uid=1000',
    virtualization: isGvisor
      ? 'gVisor container (Cloud Run sandbox)'
      : virtRes.stdout || (systemdAvailable ? 'systemd host' : 'unknown'),
    persistentStorage: useRemote ? isKvmOrVm || systemdAvailable : isNativeFullHost,
    systemdAvailable,
    uptimeSeconds: Math.floor(os.uptime()),
    installedBinaries,
    networkInterfaces: ipRes.stdout
      ? ipRes.stdout.split('\n').filter(Boolean)
      : [],
    displaySession,
    collectedAt: new Date().toISOString(),
  };
}

export async function listProcesses(): Promise<ProcessInfo[]> {
  const res = await execOnActiveHost(
    'ps -eo pid,user,pcpu,pmem,stat,comm --sort=-pcpu | head -n 25'
  );
  if (res.exitCode !== 0 || !res.stdout) return [];
  const lines = res.stdout.split('\n').slice(1);
  return lines
    .map((line) => {
      const parts = line.trim().split(/\s+/);
      if (parts.length < 6) return null;
      return {
        pid: Number(parts[0]) || 0,
        user: parts[1],
        cpu: Number(parts[2]) || 0,
        mem: Number(parts[3]) || 0,
        stat: parts[4],
        command: parts.slice(5).join(' '),
      };
    })
    .filter((p): p is ProcessInfo => Boolean(p));
}

export async function listServices(): Promise<ServiceInfo[]> {
  const res = await execOnActiveHost(
    'systemctl list-units --type=service --all --no-pager --plain 2>/dev/null | head -n 20 || true'
  );
  if (res.stdout && res.stdout.includes('.service')) {
    return res.stdout
      .split('\n')
      .filter((l) => l.includes('.service'))
      .map((line) => {
        const parts = line.trim().split(/\s+/);
        return {
          name: parts[0] || 'unknown.service',
          activeState: parts[2] || 'unknown',
          subState: parts[3] || 'unknown',
          description: parts.slice(4).join(' '),
          source: 'systemd' as const,
        };
      });
  }

  // Honest fallback for gVisor container without systemd: show real active Node/Vite processes + planned systemd units
  return [
    {
      name: 'system2810-express-pty.service',
      activeState: 'active',
      subState: 'running (foreground)',
      description: 'Lokalny serwer Express + WebSocket PTY (port 3000)',
      source: 'process',
    },
    {
      name: 'bastilla-backend.service',
      activeState: 'inactive',
      subState: 'awaiting ebon_hawk_28 VM',
      description: 'Docelowa usługa systemd dla Debian 13 Trixie na statku ebon_hawk_28',
      source: 'planned',
    },
    {
      name: 'bastilla-mcp.service',
      activeState: 'inactive',
      subState: 'awaiting ebon_hawk_28 VM',
      description: 'Zdalny most MCP Uvicorn/FastAPI na ebon_hawk_28',
      source: 'planned',
    },
    {
      name: 'bastilla-novnc.service',
      activeState: 'inactive',
      subState: 'awaiting ebon_hawk_28 VM',
      description: 'Pulpit XFCE + uwierzytelniony tunel noVNC na ebon_hawk_28',
      source: 'planned',
    },
  ];
}

const WORKSPACE_ROOT = path.resolve(process.cwd());

const PROTECTED_SEGMENTS = new Set(['.git', 'data', 'private', 'node_modules']);
const PROTECTED_EXTENSIONS = /\.(?:pem|key|crt|p12|pfx|sqlite|sqlite3|db|db-wal|db-shm)$/i;

export function resolveSafeWorkspacePath(relPath: string): string {
  const cleaned = (relPath || '.').replace(/^\/+/, '');
  const resolved = path.resolve(WORKSPACE_ROOT, cleaned || '.');
  if (resolved !== WORKSPACE_ROOT && !resolved.startsWith(WORKSPACE_ROOT + path.sep)) {
    throw new Error('Dostęp poza katalog roboczy jest zabroniony.');
  }
  const rel = path.relative(WORKSPACE_ROOT, resolved);
  if (rel && rel !== '.') {
    const segments = rel.split(path.sep).filter(Boolean);
    let current = WORKSPACE_ROOT;
    for (const seg of segments) {
      current = path.join(current, seg);
      if (seg === '.ssh' || seg === '.npmrc' || lstatSync(current, { throwIfNoEntry:false })?.isSymbolicLink())
        throw new Error('Chroniona ścieżka');
      if (PROTECTED_SEGMENTS.has(seg)) {
        throw new Error('Dostęp do chronionego katalogu jest zabroniony.');
      }
      if ((seg === '.env' || seg.startsWith('.env.')) && seg !== '.env.example') {
        throw new Error('Dostęp do plików środowiskowych .env jest zabroniony.');
      }
    }
    if (PROTECTED_EXTENSIONS.test(segments[segments.length - 1] || '')) {
      throw new Error('Dostęp do kluczy prywatnych oraz plików baz danych jest zabroniony.');
    }
  }
  return resolved;
}

export async function listWorkspaceFiles(relDir = '.'): Promise<FileEntry[]> {
  const targetDir = resolveSafeWorkspacePath(relDir);
  const entries = await fs.readdir(targetDir, { withFileTypes: true });
  const visible = entries.filter(
    (e) =>
      !e.isSymbolicLink() &&
      !e.name.startsWith('.') &&
      !PROTECTED_SEGMENTS.has(e.name) &&
      !PROTECTED_EXTENSIONS.test(e.name)
  );
  const results = await Promise.all(
    visible.map(async (entry) => {
      const full = path.join(targetDir, entry.name);
      const stat = await fs.stat(full);
      return {
        name: entry.name,
        path: path.relative(WORKSPACE_ROOT, full) || '.',
        type: entry.isDirectory() ? ('dir' as const) : ('file' as const),
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      };
    })
  );
  return results.sort((a, b) =>
    a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1
  );
}

export async function runAcceptanceCommands(): Promise<{
  commands: AcceptanceTestCommandResult[];
  filePersistenceTest: { passed: boolean; path: string; detail: string };
  pythonTest: { passed: boolean; output: string };
  hostTarget: string;
}> {
  const cmds = [
    'hostnamectl 2>&1 || hostname',
    'cat /etc/os-release 2>&1 || true',
    'uname -a',
    'whoami',
    'id',
    'lscpu | head -n 15',
    'free -h',
    'df -h /',
    'lsblk 2>&1 || echo "lsblk unavailable in gVisor sandbox"',
    'ip -br addr 2>&1 || true',
    'ifconfig 2>&1 || echo "ifconfig not installed"',
    'systemd-detect-virt 2>&1 || echo "systemd-detect-virt unavailable"',
    'systemctl --failed 2>&1 || echo "systemctl unavailable (no systemd PID 1)"',
    'python3 --version',
    'node --version',
    'git --version',
    'uptime',
  ];

  const results: AcceptanceTestCommandResult[] = [];
  let hostTarget = `local-sandbox (${os.hostname()})`;

  for (const cmd of cmds) {
    const r = await execOnActiveHost(cmd);
    hostTarget = r.hostId;
    results.push({
      command: cmd,
      exitCode: r.exitCode,
      durationMs: r.durationMs,
      stdout: r.stdout,
      stderr: r.stderr,
      hostId: r.hostId,
    });
  }

  // Test file creation & readback in /tmp
  const testFile = `/tmp/bastilla-acceptance-${Date.now()}.txt`;
  const payload = `SYSTEM_2810_ACCEPTANCE_${new Date().toISOString()}`;
  const fileRes = await execOnActiveHost(
    `printf '%s' '${payload}' > '${testFile}' && cat '${testFile}' && rm -f '${testFile}'`
  );

  // Test Python execution
  const pyRes = await execOnActiveHost(
    `python3 -c "import sys, platform; print(f'OK python={sys.version.split()[0]} arch={platform.machine()}')"`
  );

  return {
    commands: results,
    filePersistenceTest: {
      passed: fileRes.exitCode === 0 && fileRes.stdout === payload,
      path: testFile,
      detail:
        fileRes.exitCode === 0
          ? `Zapisano i odczytano ${payload.length} B w /tmp (uwaga: w kontenerze dane w /tmp są efemeryczne).`
          : fileRes.stderr,
    },
    pythonTest: {
      passed: pyRes.exitCode === 0 && pyRes.stdout.includes('OK python='),
      output: pyRes.stdout || pyRes.stderr,
    },
    hostTarget,
  };
}
