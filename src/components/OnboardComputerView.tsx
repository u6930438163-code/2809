import React, { useState } from 'react';
import { Activity, Cpu, Gauge, Terminal, Zap } from 'lucide-react';
import {
  formatBytes,
  formatTime,
  formatUptime,
  type Alex1ControlPayload,
  type ChatModelTelemetry,
  type OnboardComputerTelemetry,
  type VpnTunnelPublicState,
} from '../types';
import { DebianOsPanel, type DebianControlPayload } from './DebianOsPanel';
import {
  GptOssSubagentPanel,
  type GptOssSubagentControlPayload,
} from './GptOssSubagentPanel';

interface OnboardComputerViewProps {
  computerTelemetry: OnboardComputerTelemetry | null;
  tunnel: VpnTunnelPublicState | null;
  busy: boolean;
  onRunComputerCommand: (command: string) => Promise<void>;
  onDebianControl: (payload: DebianControlPayload) => Promise<void>;
  onAlex1Control: (payload: Alex1ControlPayload) => Promise<void>;
  onGptOssSubagentControl: (payload: GptOssSubagentControlPayload) => Promise<{
    gptOssMission?: import('../types').GptOssMissionRecord;
    gptOssRollbackResult?: { ok: boolean; changeId: string; path?: string; action?: 'restored' | 'deleted'; error?: string };
  } | void>;
}

const CHAT_STATUS_META: Record<
  ChatModelTelemetry['status'],
  { label: string; badgeClass: string; textClass: string }
> = {
  READY: {
    label: '● READY',
    badgeClass: 'bg-emerald-950/80 text-emerald-300 border-emerald-800/80',
    textClass: 'text-emerald-400',
  },
  GENERATING: {
    label: '● GENERATING',
    badgeClass: 'bg-cyan-950/80 text-cyan-300 border-cyan-800/80',
    textClass: 'text-cyan-300',
  },
  MISSING_MODEL: {
    label: '▲ BRAK MODELU',
    badgeClass: 'bg-amber-950/80 text-amber-300 border-amber-800/80',
    textClass: 'text-amber-300',
  },
  OFFLINE: {
    label: '■ OFFLINE',
    badgeClass: 'bg-rose-950/80 text-rose-300 border-rose-800/80',
    textClass: 'text-rose-400',
  },
  ERROR: {
    label: '▲ BŁĄD',
    badgeClass: 'bg-rose-950/80 text-rose-300 border-rose-800/80',
    textClass: 'text-rose-400',
  },
  UNVERIFIED: {
    label: '○ NIEZWERYFIKOWANY',
    badgeClass: 'bg-slate-900 text-slate-300 border-slate-700',
    textClass: 'text-slate-300',
  },
};

export const OnboardComputerView: React.FC<OnboardComputerViewProps> = ({
  computerTelemetry,
  tunnel,
  busy,
  onRunComputerCommand,
  onDebianControl,
  onAlex1Control,
  onGptOssSubagentControl,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [actionStatus, setActionStatus] = useState('');
  const isConnected = tunnel?.status === 'connected';
  const chatModel = computerTelemetry?.chatModel;
  const alex1 = computerTelemetry?.alex1State;
  const statusMeta = CHAT_STATUS_META[chatModel?.status ?? 'UNVERIFIED'];

  const triggerCommand = async (cmd: string, label: string) => {
    setActionStatus('');
    await onRunComputerCommand(cmd);
    setActionStatus(label);
  };

  return (
    <div className="space-y-6">
      {/* Top host overview grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-4 border border-slate-800 bg-[#0d1118] overflow-hidden flex flex-col">
          <div className="relative aspect-square bg-[#07090e]">
            {!imgFailed ? (
              <img
                src="/src/assets/images/onboard-computer-node.jpg"
                alt="Moduł obliczeniowy Komputera Pokładowego 2809"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-slate-400">
                <Cpu className="w-10 h-10 text-cyan-400 mb-3" />
                <span className="font-display text-base font-semibold text-slate-200">
                  Komputer Pokładowy 2809
                </span>
              </div>
            )}
          </div>
          <div className="p-4 border-t border-slate-800 space-y-2">
            <h2 className="font-display text-lg font-semibold text-slate-100">
              Komputer Pokładowy 2809
            </h2>
            <p className="text-xs font-mono text-slate-400">
              Węzeł VPN {tunnel?.computerVpnIp || '10.28.9.2'} · Node {computerTelemetry?.nodeVersion || '—'}
            </p>
            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() => void triggerCommand('diag', 'Diagnostyka wykonana w tunelu VPN E2E.')}
                className="px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 cursor-pointer"
              >
                Uruchom diagnostykę
              </button>
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() => void triggerCommand('sysinfo', 'Odświeżono telemetrię sprzętową (VPN E2E).')}
                className="px-3 py-1.5 text-xs font-medium border border-slate-700 text-slate-200 hover:border-slate-500 disabled:opacity-40 cursor-pointer"
              >
                Odśwież sysinfo
              </button>
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() => void triggerCommand('vllm status', `Sprawdzono stan serwera vLLM Statku 2809 (${chatModel?.baseUrl || 'http://127.0.0.1:8100'}).`)}
                className="px-3 py-1.5 text-xs font-medium border border-cyan-800 text-cyan-300 hover:border-cyan-600 disabled:opacity-40 cursor-pointer"
              >
                Status vLLM
              </button>
            </div>
            {actionStatus && (
              <p className="text-xs font-mono text-cyan-400 pt-1">{actionStatus}</p>
            )}
          </div>
        </div>

        <div className="lg:col-span-8 border border-slate-800 bg-[#0d1118] p-5 space-y-5">
          <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <h3 className="font-display text-base font-semibold text-slate-100">
              Rzeczywista telemetria sprzętowa hosta
            </h3>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              Próbka: {formatTime(computerTelemetry?.sampledAt)}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono tabular-nums">
            <div className="border border-slate-800/80 bg-[#07090e] p-3.5 space-y-1">
              <div className="text-slate-400">Hostname / System</div>
              <div className="text-sm text-slate-100 font-medium">
                {computerTelemetry?.hostname || '—'}
              </div>
              <div className="text-slate-400">
                {computerTelemetry
                  ? `${computerTelemetry.platform} ${computerTelemetry.kernel} (${computerTelemetry.arch})`
                  : '—'}
              </div>
            </div>

            <div className="border border-slate-800/80 bg-[#07090e] p-3.5 space-y-1">
              <div className="text-slate-400">Procesor hosta i obciążenie</div>
              <div className="text-sm text-slate-100 font-medium">
                {computerTelemetry ? `${computerTelemetry.cpuCores} × CPU` : '—'}
              </div>
              <div className="text-slate-400 truncate" title={computerTelemetry?.cpuModel}>
                {computerTelemetry?.cpuModel || '—'}
              </div>
              <div className="text-cyan-400">
                Load avg: {computerTelemetry ? computerTelemetry.loadAvg.join(' / ') : '—'}
              </div>
            </div>

            <div className="border border-slate-800/80 bg-[#07090e] p-3.5 space-y-1">
              <div className="text-slate-400">Pamięć operacyjna RAM hosta</div>
              <div className="text-lg text-slate-100 font-semibold">
                {computerTelemetry ? `${computerTelemetry.memUsedPct}%` : '—'}
              </div>
              <div className="text-slate-400">
                {computerTelemetry
                  ? `${formatBytes(computerTelemetry.memUsedBytes)} / ${formatBytes(computerTelemetry.memTotalBytes)}`
                  : '—'}
              </div>
            </div>

            <div className="border border-slate-800/80 bg-[#07090e] p-3.5 space-y-1">
              <div className="text-slate-400">Czas pracy węzła</div>
              <div className="text-lg text-slate-100 font-semibold">
                {computerTelemetry ? formatUptime(computerTelemetry.uptimeSeconds) : '—'}
              </div>
              <div className="text-cyan-400">
                Analizator komunikacji: {computerTelemetry?.algorithmAnalyzedMessages ?? 0} próbek
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-medium text-slate-300">
              Wykryte interfejsy sieciowe hosta
            </h4>
            <div className="overflow-x-auto border border-slate-800">
              <table className="w-full text-left text-xs font-mono tabular-nums">
                <thead className="bg-[#07090e] text-slate-400 border-b border-slate-800">
                  <tr>
                    <th className="px-3 py-2 font-medium">Interfejs</th>
                    <th className="px-3 py-2 font-medium">Adres</th>
                    <th className="px-3 py-2 font-medium">Rodzina</th>
                    <th className="px-3 py-2 font-medium">Typ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {computerTelemetry && computerTelemetry.hostInterfaces.length > 0 ? (
                    computerTelemetry.hostInterfaces.map((iface) => (
                      <tr key={`${iface.name}-${iface.address}`}>
                        <td className="px-3 py-2 text-slate-200">{iface.name}</td>
                        <td className="px-3 py-2 text-slate-300">{iface.address}</td>
                        <td className="px-3 py-2 text-slate-400">{iface.family}</td>
                        <td className="px-3 py-2 text-cyan-400">
                          {iface.isTunnel ? 'Interfejs tunelu OS' : 'Interfejs bazowy (ekspozycja poza VPN zablokowana)'}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4} className="px-3 py-3 text-slate-400">
                        Brak zewnętrznych interfejsów sieciowych poza loopback (transmisja realizowana wyłącznie przez bramę VPN E2E).
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Honest Local GPT-OSS 20B (vLLM Statku 2809) Engine Section */}
      <div className="border border-slate-800 bg-[#0d1118] p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Zap className="w-5 h-5 text-cyan-400" />
              <h3 className="font-display text-base font-semibold text-slate-100">
                {chatModel?.routing?'Silnik Rozmowy: Gemini / vLLM':'Jedyny Silnik Rozmowy: GPT-OSS 20B (vLLM · Statek 2809)'}
              </h3>
            </div>
            <p className="text-xs text-slate-400">
              Model: <code className="font-mono text-cyan-300">{chatModel?.modelId || 'openai/gpt-oss-20b'}</code> · dostawca: <code className="font-mono text-slate-200">{chatModel?.provider || 'vllm-local'}</code>. {chatModel?.routing?'Gemini / vLLM zgodnie z konfiguracją serwera.':'Lokalny vLLM.'} Bez OpenAI API i Ollamy.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2.5 py-1 text-xs font-mono font-semibold border ${statusMeta.badgeClass}`}>
              {statusMeta.label}
            </span>
            <span className="px-2.5 py-1 text-xs font-mono font-medium bg-cyan-950/70 text-cyan-300 border border-cyan-800/80">
              MODEL: {chatModel?.modelId || 'openai/gpt-oss-20b'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono tabular-nums">
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Model konwersacji</span>
              <span className={statusMeta.textClass}>{chatModel?.status || 'UNVERIFIED'}</span>
            </div>
            <div className="text-sm text-slate-100 font-semibold">
              {chatModel?.modelId || 'openai/gpt-oss-20b'}
            </div>
            <div className="text-slate-400 space-y-1 text-[11px]">
              <div>Dostawca: <span className="text-slate-200">{chatModel?.provider || 'vllm-local'}{chatModel?.provider==='gemini'?'':' (loopback)'}</span></div>
              <div>Kontekst: <span className="text-slate-200">{chatModel?.contextWindowTokens===0?'—':(chatModel?.contextWindowTokens ?? 32768).toLocaleString('pl-PL')} tokenów</span></div>
              <div>OpenAI API / Ollama: <span className="text-emerald-400">WYŁĄCZONE</span></div>
            </div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Rzeczywista wydajność</span>
              <Gauge className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="text-lg text-slate-100 font-bold">
              {chatModel?.tokensPerSecond != null ? `${chatModel.tokensPerSecond} tok/s` : '— tok/s'}
            </div>
            <div className="text-slate-400 space-y-1 text-[11px]">
              <div>
                Ostatnie opóźnienie:{' '}
                <span className="text-slate-200">
                  {chatModel?.lastLatencyMs != null ? `${chatModel.lastLatencyMs} ms` : 'brak pomiaru'}
                </span>
              </div>
              <div>
                Wywołania w sesji: <span className="text-cyan-300">{chatModel?.totalCalls ?? 0}</span>
              </div>
            </div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Diagnostyka połączenia</span>
              <Activity className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="text-slate-300 text-[11px] leading-relaxed font-sans break-words">
              {chatModel?.lastError
                ? chatModel.lastError
                : chatModel?.status === 'READY'
                  ? `Dostawca ${chatModel?.provider || 'vllm-local'} odpowiedział poprawnie dla ${chatModel?.modelId || 'openai/gpt-oss-20b'}.`
                  : `Oczekiwanie na potwierdzenie dostawcy ${chatModel?.provider || 'vllm-local'}.`}
            </div>
          </div>
        </div>

        <div className="border border-slate-800/90 bg-[#07090e] p-3.5 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono text-slate-400">
          <div className="flex items-center gap-1.5">
            <Terminal className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>
              Klaster Alex_1 vLLM:{' '}
              <code className="text-emerald-300">{alex1?.vllmCluster.modelProfileId || 'Alex1-HyperCore-20B-Uncensored-Abliterated'}</code>{' '}
              ({alex1?.vllmCluster.computeMode || 'HYBRID_GPU_CPU'} · {alex1?.vllmCluster.quantization || 'AWQ-4bit'}) ·{' '}
              <code className="text-slate-200">npm run alex1:vllm</code>
            </span>
          </div>
          <span className="text-cyan-300">Tylko localhost ({chatModel?.baseUrl || 'http://127.0.0.1:8100'}/v1) · Tunel VPN E2E</span>
        </div>
      </div>

      {/* GPT-OSS 20B Autonomous Mission Subagent */}
      <GptOssSubagentPanel
        subagent={computerTelemetry?.gptOssSubagentState}
        isConnected={isConnected}
        busy={busy}
        onControl={onGptOssSubagentControl}
      />

      {/* Debian 13 (Trixie) Alex_1 OS & Bastilla_OS Root Console */}
      <DebianOsPanel
        debianOs={computerTelemetry?.vmHypervisor?.debianOs}
        alex1State={alex1}
        isConnected={isConnected}
        busy={busy}
        onDebianControl={onDebianControl}
        onAlex1Control={onAlex1Control}
      />
    </div>
  );
};
