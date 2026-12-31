import { FitAddon } from '@xterm/addon-fit';
import { Terminal as XTerm } from '@xterm/xterm';
import { FolderOpen, Monitor, RefreshCw, Server, Upload, XOctagon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, requestWsTicket } from '../lib/authClient';
import { isFirebaseHosted } from '../lib/firebaseHostingBackend';
import type { FileEntry, InfrastructureProfile, ProcessInfo, ServiceInfo } from '../lib/types';
import { StatusBadge } from './StatusBadge';

interface TerminalWorkspaceProps {
  infra: InfrastructureProfile | null;
  novncUrl: string | null;
  onTerminalVerified: () => void;
}

type SubTab = 'pty' | 'processes' | 'services' | 'files' | 'novnc';

export function TerminalWorkspace({
  infra,
  novncUrl,
  onTerminalVerified,
}: TerminalWorkspaceProps) {
  const [subTab, setSubTab] = useState<SubTab>('pty');
  const [wsStatus, setWsStatus] = useState<'connecting' | 'connected' | 'disconnected'>('connecting');
  const [targetLabel, setTargetLabel] = useState<string>('Inicjalizacja PTY...');
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [processes, setProcesses] = useState<ProcessInfo[]>([]);
  const [services, setServices] = useState<ServiceInfo[]>([]);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [currentDir, setCurrentDir] = useState('.');
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  const termContainerRef = useRef<HTMLDivElement | null>(null);
  const xtermRef = useRef<XTerm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const lineBufferRef = useRef('');

  const connectTerminal = useCallback(async () => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    const term = xtermRef.current;
    const fit = fitAddonRef.current;
    if (!term || !fit) return;

    fit.fit();
    if (isFirebaseHosted(window.location.origin)) {
      setWsStatus('disconnected');
      setTargetLabel('PTY: otwórz interfejs Cloudflare');
      term.writeln('Terminal PTY wymaga transportu WebSocket w istniejącym interfejsie Cloudflare:');
      term.writeln('https://system-2810.bastilla-u6930438163.workers.dev');
      return;
    }
    setWsStatus('connecting');
    const ticket = await requestWsTicket();
    if (!xtermRef.current) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ticketQuery = ticket ? `&ticket=${encodeURIComponent(ticket)}` : '';
    const wsUrl = `${proto}//${window.location.host}/ws/terminal?cols=${term.cols}&rows=${term.rows}${ticketQuery}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      setWsStatus('connected');
      onTerminalVerified();
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as {
          type: 'data' | 'meta' | 'exit' | 'error';
          data?: string;
          environment?: string;
          code?: number;
          message?: string;
        };
        if (msg.type === 'meta' && msg.environment) {
          setTargetLabel(msg.environment);
        } else if (msg.type === 'data' && msg.data) {
          term.write(msg.data);
        } else if (msg.type === 'exit') {
          term.writeln(`\r\n[Proces PTY zakończony kodem ${msg.code ?? 0}]`);
          setWsStatus('disconnected');
        } else if (msg.type === 'error' && msg.message) {
          term.writeln(`\r\n[Błąd PTY: ${msg.message}]`);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onclose = () => {
      setWsStatus('disconnected');
    };
  }, [onTerminalVerified]);

  useEffect(() => {
    if (!termContainerRef.current) return;

    const term = new XTerm({
      cursorBlink: true,
      fontFamily: '"JetBrains Mono", monospace',
      fontSize: 13,
      lineHeight: 1.35,
      theme: {
        background: '#080B12',
        foreground: '#E2E8F0',
        cursor: '#38BDF8',
        selectionBackground: '#0284C744',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(termContainerRef.current);
    fit.fit();

    xtermRef.current = term;
    fitAddonRef.current = fit;

    const disposable = term.onData((data) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'input', data }));
      }
      if (data === '\r') {
        const cmd = lineBufferRef.current.trim();
        if (cmd) {
          setCmdHistory((prev) => [cmd, ...prev.slice(0, 19)]);
        }
        lineBufferRef.current = '';
      } else if (data === '\x7f') {
        lineBufferRef.current = lineBufferRef.current.slice(0, -1);
      } else if (data.length === 1 && data >= ' ') {
        lineBufferRef.current += data;
      }
    });

    const handleResize = () => {
      fit.fit();
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows })
        );
      }
    };
    window.addEventListener('resize', handleResize);

    connectTerminal();

    return () => {
      window.removeEventListener('resize', handleResize);
      disposable.dispose();
      wsRef.current?.close();
      term.dispose();
    };
  }, [connectTerminal]);

  const sendRawInput = (text: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'input', data: text }));
      const cleaned = text.trim();
      if (text.endsWith('\r') && cleaned) {
        setCmdHistory((prev) => [cleaned, ...prev.slice(0, 19)]);
      }
      onTerminalVerified();
    }
  };

  const sendSigInt = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'signal', data: 'SIGINT' }));
    }
  };

  const loadProcesses = async () => {
    const resp = await apiFetch('/api/processes');
    if (resp.ok) setProcesses(await resp.json());
  };

  const loadServices = async () => {
    const resp = await apiFetch('/api/services');
    if (resp.ok) setServices(await resp.json());
  };

  const loadFiles = async (dir = '.') => {
    const resp = await apiFetch(`/api/files?dir=${encodeURIComponent(dir)}`);
    if (resp.ok) {
      setFiles(await resp.json());
      setCurrentDir(dir);
    }
  };

  useEffect(() => {
    if (subTab === 'pty') {
      requestAnimationFrame(() => fitAddonRef.current?.fit());
    }
    if (subTab === 'processes') void loadProcesses();
    if (subTab === 'services') void loadServices();
    if (subTab === 'files') void loadFiles(currentDir);
  }, [subTab, currentDir]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const resp = await apiFetch('/api/files/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: file.name, content: text }),
    });
    const data = await resp.json();
    if (resp.ok) {
      setUploadStatus(`Przesłano do ${data.savedPath}`);
      void loadFiles('.');
    } else {
      setUploadStatus(`Błąd: ${data.error}`);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[#121824] border border-slate-800 rounded-lg px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'pty' as const, label: 'Terminal PTY' },
            { id: 'processes' as const, label: 'Menedżer procesów' },
            { id: 'services' as const, label: 'Usługi systemd' },
            { id: 'files' as const, label: 'Pliki i transfer' },
            { id: 'novnc' as const, label: 'Pulpit XFCE / noVNC' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                subTab === tab.id
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-xs font-mono text-slate-400">
          {infra && (
            <span className="tabular-nums">
              RAM {infra.ramUsedMb}/{infra.ramTotalMb} MB · CPU {infra.cpuCores} vCPU
            </span>
          )}
          <StatusBadge status={wsStatus === 'connected' ? 'ACTIVE' : wsStatus.toUpperCase()} />
        </div>
      </div>

      {/* PTY Terminal Panel (kept mounted so session stays alive across tab switches) */}
      <div className={subTab === 'pty' ? 'grid grid-cols-1 xl:grid-cols-4 gap-4' : 'hidden'}>
        <div className="xl:col-span-3 bg-[#121824] border border-slate-800 rounded-lg overflow-hidden flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800 bg-[#0F1520]">
            <span className="text-xs font-mono text-slate-300 truncate">{targetLabel}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => sendRawInput('uname -a && cat /etc/os-release | head -n 4\r')}
                className="px-2.5 py-1 text-xs font-mono rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 whitespace-nowrap"
              >
                Weryfikuj OS
              </button>
              <button
                type="button"
                onClick={() => sendRawInput('tmux ls 2>/dev/null || echo "tmux nie jest zainstalowany lub brak sesji"\r')}
                className="px-2.5 py-1 text-xs font-mono rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 whitespace-nowrap"
              >
                tmux ls
              </button>
              <button
                type="button"
                onClick={sendSigInt}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono rounded bg-rose-950/60 hover:bg-rose-900/60 text-rose-200 border border-rose-800/70 whitespace-nowrap"
              >
                <XOctagon className="w-3 h-3" />
                Ctrl+C
              </button>
              <button
                type="button"
                onClick={connectTerminal}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" />
                Połącz ponownie
              </button>
            </div>
          </div>
          <div
            ref={termContainerRef}
            data-testid="xterm-container"
            className="h-[460px] w-full bg-[#080B12] p-2"
          />
        </div>

        {/* Command History Sidebar */}
        <div className="bg-[#121824] border border-slate-800 rounded-lg p-4 flex flex-col">
          <h3 className="text-sm font-semibold text-slate-200 pb-3 border-b border-slate-800">
            Historia poleceń sesji
          </h3>
          <div className="mt-3 flex-1 overflow-y-auto space-y-1.5 max-h-[400px]">
            {cmdHistory.length === 0 ? (
              <p className="text-xs text-slate-500">
                Wpisz polecenie w terminalu, aby zapisać je w historii sesji.
              </p>
            ) : (
              cmdHistory.map((cmd, idx) => (
                <button
                  key={`${cmd}-${idx}`}
                  type="button"
                  onClick={() => sendRawInput(`${cmd}\r`)}
                  className="w-full text-left px-2.5 py-1.5 text-xs font-mono text-slate-300 hover:text-white bg-[#0B0F17] hover:bg-slate-800 rounded border border-slate-800/80 truncate"
                >
                  $ {cmd}
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Processes Panel */}
      {subTab === 'processes' && (
        <div className="bg-[#121824] border border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-800">
            <h3 className="text-base font-semibold text-slate-100">
              Aktywne procesy hosta (ps)
            </h3>
            <button
              type="button"
              onClick={() => void loadProcesses()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Odśwież
            </button>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs font-mono">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-4">PID</th>
                  <th className="py-2 pr-4">Użytkownik</th>
                  <th className="py-2 pr-4 text-right">CPU %</th>
                  <th className="py-2 pr-4 text-right">MEM %</th>
                  <th className="py-2 pr-4">Stan</th>
                  <th className="py-2">Polecenie</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 tabular-nums">
                {processes.map((p) => (
                  <tr key={p.pid} className="hover:bg-slate-800/30">
                    <td className="py-2 pr-4 text-sky-300">{p.pid}</td>
                    <td className="py-2 pr-4 text-slate-300">{p.user}</td>
                    <td className="py-2 pr-4 text-right text-slate-200">{p.cpu.toFixed(1)}</td>
                    <td className="py-2 pr-4 text-right text-slate-200">{p.mem.toFixed(1)}</td>
                    <td className="py-2 pr-4 text-slate-400">{p.stat}</td>
                    <td className="py-2 text-slate-200 truncate max-w-md">{p.command}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Services Panel */}
      {subTab === 'services' && (
        <div className="bg-[#121824] border border-slate-800 rounded-lg p-5">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-800">
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                Menedżer usług systemd i procesów zaplecza
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                W kontenerze bez PID 1 systemd wyświetla usługi zaplanowane dla VM ebon_hawk_28 obok działającego procesu Express PTY.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadServices()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
            >
              <Server className="w-3.5 h-3.5" />
              Odśwież usługi
            </button>
          </div>
          <div className="mt-4 divide-y divide-slate-800/70">
            {services.map((s) => (
              <div key={s.name} className="py-3 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-mono text-slate-100">{s.name}</div>
                  <div className="text-xs text-slate-400 mt-0.5">{s.description}</div>
                </div>
                <div className="flex items-center gap-3 text-xs font-mono">
                  <span className="text-slate-400">{s.subState}</span>
                  <StatusBadge status={s.activeState === 'active' ? 'ACTIVE' : 'BLOCKED'} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Files Panel */}
      {subTab === 'files' && (
        <div className="bg-[#121824] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
            <div className="flex items-center gap-2 text-sm font-mono text-slate-200">
              <FolderOpen className="w-4 h-4 text-sky-400" />
              <span>Katalog: /{currentDir === '.' ? '' : currentDir}</span>
            </div>
            <div className="flex items-center gap-3">
              {currentDir !== '.' && (
                <button
                  type="button"
                  onClick={() => void loadFiles('.')}
                  className="px-3 py-1.5 text-xs rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                >
                  Wróć do katalogu głównego
                </button>
              )}
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded bg-sky-600 hover:bg-sky-500 text-white cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Prześlij plik tekstowy
                <input type="file" className="hidden" onChange={handleFileUpload} />
              </label>
            </div>
          </div>
          {uploadStatus && (
            <div className="text-xs font-mono text-emerald-300">{uploadStatus}</div>
          )}
          <div className="divide-y divide-slate-800/70 text-xs font-mono">
            {files.map((f) => (
              <div key={f.path} className="py-2.5 flex items-center justify-between gap-4">
                <button
                  type="button"
                  onClick={() => {
                    if (f.type === 'dir') void loadFiles(f.path);
                  }}
                  className={`text-left ${
                    f.type === 'dir' ? 'text-sky-300 hover:underline' : 'text-slate-200'
                  }`}
                >
                  {f.type === 'dir' ? `[DIR] ${f.name}` : f.name}
                </button>
                <span className="text-slate-400 tabular-nums">
                  {f.type === 'file' ? `${f.size} B` : 'katalog'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* XFCE / noVNC Desktop Panel */}
      {subTab === 'novnc' && (
        <div className="bg-[#121824] border border-slate-800 rounded-lg p-6">
          <div className="flex items-start gap-4">
            <Monitor className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <h3 className="text-base font-semibold text-slate-100">
                  Pulpit graficzny XFCE / noVNC (ebon_hawk_28)
                </h3>
                <StatusBadge status={novncUrl ? 'ACTIVE' : 'BLOCKED'} />
              </div>
              {infra && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                  <div className="p-2.5 rounded bg-[#0B0F17] border border-slate-800">
                    <span className="text-slate-400">GPU / Układ graficzny: </span>
                    <span className="text-slate-200">{infra.gpu}</span>
                  </div>
                  <div className="p-2.5 rounded bg-[#0B0F17] border border-slate-800">
                    <span className="text-slate-400">Sesja X11 / noVNC: </span>
                    <span className="text-slate-200">{infra.displaySession || 'Brak aktywnej sesji'}</span>
                  </div>
                </div>
              )}
              {novncUrl ? (
                <iframe
                  title="Bastilla OS XFCE noVNC"
                  src={novncUrl}
                  className="w-full h-[540px] rounded border border-slate-700 bg-black"
                />
              ) : (
                <div className="text-sm text-slate-300 space-y-2 max-w-2xl">
                  <p>
                    Tunel graficzny noVNC nie jest jeszcze podłączony, ponieważ zewnętrzny statek ebon_hawk_28 oraz
                    zmienna <code className="font-mono text-amber-300">EBON_HAWK_28_NOVNC_URL</code> nie zostały skonfigurowane.
                  </p>
                  <p className="text-xs font-mono text-slate-400">
                    Po uruchomieniu Debian 13 Trixie z usługami bastilla-vnc + bastilla-novnc otwórz bezpieczny
                    tunel SSH: ssh -L 6080:127.0.0.1:6080 bastilla-agent@EBON_HAWK_28_HOST
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
