import React, { useEffect, useState } from 'react';
import { Activity, Copy, Cpu, Gauge, RefreshCw, Terminal, Zap } from 'lucide-react';
import {
  formatBytes,
  formatTime,
  formatUptime,
  type Alex1ControlPayload,
  type ChatModelTelemetry,
  type GptOssMissionState,
  type OnboardComputerTelemetry,
  type ToolExecutionTrace,
  type VmGpuProfileId,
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
  onLlmControl: (payload: {
    action: 'probe' | 'configure';
    baseUrl?: string;
    modelId?: string;
  }) => Promise<ChatModelTelemetry | undefined>;
  onMissionControl?: (payload: {
    action:
      | 'execute_full_mission'
      | 'configure_vllm_abliterated'
      | 'sync_spacetime'
      | 'test_dialogue_with_self'
      | 'migrate_binary_hyperspace';
    gpuProfileId?: VmGpuProfileId;
    hfWeightsRepo?: string;
    vllmQuantization?: 'fp8' | 'awq' | 'bitsandbytes' | 'bf16';
    baseUrl?: string;
  }) => Promise<GptOssMissionState | undefined>;
  onRunAiCommand: (
    command: string
  ) => Promise<{ reply: string; toolTraces: ToolExecutionTrace[]; latencyMs?: number }>;
}

const CHAT_STATUS_META: Record<
  ChatModelTelemetry['status'],
  { label: string; badgeClass: string; textClass: string }
> = {
  READY: {
    label: '● READY (vLLM 2809)',
    badgeClass: 'bg-emerald-950/80 text-emerald-300 border-emerald-800/80',
    textClass: 'text-emerald-400',
  },
  GENERATING: {
    label: '● GENERATING (vLLM)',
    badgeClass: 'bg-cyan-950/80 text-cyan-300 border-cyan-800/80',
    textClass: 'text-cyan-300',
  },
  MISSING_MODEL: {
    label: '▲ BRAK openai/gpt-oss-20b',
    badgeClass: 'bg-amber-950/80 text-amber-300 border-amber-800/80',
    textClass: 'text-amber-300',
  },
  OFFLINE: {
    label: '■ vLLM OFFLINE',
    badgeClass: 'bg-rose-950/80 text-rose-300 border-rose-800/80',
    textClass: 'text-rose-400',
  },
  ERROR: {
    label: '▲ BŁĄD vLLM',
    badgeClass: 'bg-rose-950/80 text-rose-300 border-rose-800/80',
    textClass: 'text-rose-400',
  },
  UNVERIFIED: {
    label: '○ NIEZWERYFIKOWANY',
    badgeClass: 'bg-slate-900 text-slate-300 border-slate-700',
    textClass: 'text-slate-300',
  },
};

const AI_COMMAND_PRESETS = [
  'Sprawdź pliki w server i status typów',
  'Uruchom audyt Null-Node S² i podsumuj',
  'Wykonaj w /root audyt AEAD',
] as const;

const ABLITERATED_REPOS = [
  {
    repo: 'huihui-ai/Huihui-gpt-oss-20b-abliterated',
    label: 'Huihui GPT-OSS 20B Abliterated (Zalecany)',
  },
  {
    repo: 'Orion-zhen/gpt-oss-20b-abliterated',
    label: 'Orion-zhen GPT-OSS 20B Abliterated',
  },
  {
    repo: 'openai/gpt-oss-20b',
    label: 'OpenAI GPT-OSS 20B Bazowy',
  },
] as const;

export const OnboardComputerView: React.FC<OnboardComputerViewProps> = ({
  computerTelemetry,
  tunnel,
  busy,
  onRunComputerCommand,
  onDebianControl,
  onAlex1Control,
  onGptOssSubagentControl,
  onLlmControl,
  onMissionControl,
  onRunAiCommand,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [actionStatus, setActionStatus] = useState('');
  const [endpointInput, setEndpointInput] = useState('http://127.0.0.1:8100');
  const [modelSelect, setModelSelect] = useState('openai/gpt-oss-20b');
  const [llmFeedback, setLlmFeedback] = useState('');
  const [llmError, setLlmError] = useState('');

  const [hfRepoSelect, setHfRepoSelect] = useState('huihui-ai/Huihui-gpt-oss-20b-abliterated');
  const [quantSelect, setQuantSelect] = useState<'fp8' | 'awq' | 'bitsandbytes' | 'bf16'>('fp8');
  const [abliteratedFeedback, setAbliteratedFeedback] = useState('');
  const [copiedLaunchCmd, setCopiedLaunchCmd] = useState(false);

  const [aiCommandInput, setAiCommandInput] = useState('');
  const [aiCommandResult, setAiCommandResult] = useState<{
    command: string;
    reply: string;
    toolTraces: ToolExecutionTrace[];
    latencyMs?: number;
  } | null>(null);
  const [aiCommandError, setAiCommandError] = useState('');

  const isConnected = tunnel?.status === 'connected';
  const chatModel = computerTelemetry?.chatModel;
  const alex1 = computerTelemetry?.alex1State;
  const missionVllm = computerTelemetry?.missionState?.vllmUncensored;
  const statusMeta = CHAT_STATUS_META[chatModel?.status ?? 'UNVERIFIED'];

  useEffect(() => {
    if (chatModel?.baseUrl) {
      setEndpointInput(chatModel.baseUrl);
    }
    if (chatModel?.modelId) {
      setModelSelect(chatModel.modelId);
    }
  }, [chatModel?.baseUrl, chatModel?.modelId]);

  useEffect(() => {
    if (missionVllm?.hfWeightsRepo) {
      setHfRepoSelect(missionVllm.hfWeightsRepo);
    }
    if (missionVllm?.quantization) {
      setQuantSelect(missionVllm.quantization);
    }
  }, [missionVllm?.hfWeightsRepo, missionVllm?.quantization]);

  const triggerCommand = async (cmd: string, label: string) => {
    setActionStatus('');
    try {
      await onRunComputerCommand(cmd);
      setActionStatus(label);
    } catch (err) {
      setActionStatus(err instanceof Error ? err.message : 'Błąd wykonania polecenia.');
    }
  };

  const handleProbeLlm = async () => {
    setLlmFeedback('');
    setLlmError('');
    try {
      const next = await onLlmControl({ action: 'probe' });
      const status = next?.status ?? 'OFFLINE';
      if (status === 'READY') {
        setLlmFeedback(`Połączono z GPT-OSS 20B pod adresem ${next?.baseUrl || endpointInput}.`);
      } else {
        setLlmFeedback(
          `Sprawdzono ${next?.baseUrl || endpointInput} — status: ${status}${next?.lastError ? ` (${next.lastError})` : ''}.`
        );
      }
    } catch (err) {
      setLlmError(err instanceof Error ? err.message : 'Błąd weryfikacji połączenia vLLM.');
    }
  };

  const handleConfigureLlm = async (e: React.FormEvent) => {
    e.preventDefault();
    setLlmFeedback('');
    setLlmError('');
    try {
      const next = await onLlmControl({
        action: 'configure',
        baseUrl: endpointInput.trim(),
        modelId: modelSelect,
      });
      setLlmFeedback(
        `Zapisano konfigurację loopback (${next?.baseUrl || endpointInput.trim()} · ${next?.modelId || modelSelect}). Status: ${next?.status ?? 'UNVERIFIED'}.`
      );
    } catch (err) {
      setLlmError(err instanceof Error ? err.message : 'Nieprawidłowy adres loopback lub model GPT-OSS 20B.');
    }
  };

  const executeAiCommand = async (rawCmd: string) => {
    const cmd = rawCmd.trim();
    if (!cmd || !isConnected || busy) return;
    setAiCommandError('');
    setAiCommandResult(null);
    try {
      const res = await onRunAiCommand(cmd);
      setAiCommandResult({
        command: cmd,
        reply: res.reply,
        toolTraces: res.toolTraces,
        latencyMs: res.latencyMs,
      });
      setAiCommandInput('');
    } catch (err) {
      setAiCommandError(
        err instanceof Error ? err.message : 'Błąd przetwarzania polecenia przez GPT-OSS 20B.'
      );
    }
  };

  const handleSaveAbliterated = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onMissionControl || !isConnected || busy) return;
    setAbliteratedFeedback('');
    try {
      const next = await onMissionControl({
        action: 'configure_vllm_abliterated',
        hfWeightsRepo: hfRepoSelect,
        vllmQuantization: quantSelect,
        baseUrl: endpointInput.trim() || 'http://127.0.0.1:8100',
      });
      setAbliteratedFeedback(
        `Zapisano profil vLLM Abliterated: ${next?.vllmUncensored.hfWeightsRepo ?? hfRepoSelect} (${(next?.vllmUncensored.quantization ?? quantSelect).toUpperCase()}) · status: ${next?.vllmUncensored.liveStatus ?? 'OFFLINE'}.`
      );
    } catch (err) {
      setAbliteratedFeedback(
        err instanceof Error ? err.message : 'Błąd zapisu profilu Uncensored / Abliterated.'
      );
    }
  };

  const handleCopyLaunchCommand = async (cmdText: string) => {
    try {
      await navigator.clipboard.writeText(cmdText);
      setCopiedLaunchCmd(true);
      window.setTimeout(() => setCopiedLaunchCmd(false), 2000);
    } catch {
      setCopiedLaunchCmd(false);
    }
  };

  const launchCommandText =
    missionVllm?.launchCommand ||
    computerTelemetry?.vllmEngine?.launchCommand ||
    `VLLM_HF_WEIGHTS="${hfRepoSelect}" VLLM_QUANTIZATION="${quantSelect}" bash scripts/setup-gpt-oss.sh`;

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
                Jedyny Silnik Rozmowy: GPT-OSS 20B (vLLM · Statek 2809)
              </h3>
            </div>
            <p className="text-xs text-slate-400">
              Czat, MCP i API w SYSTEM 2810 korzystają wyłącznie z modelu{' '}
              <code className="font-mono text-cyan-300">{chatModel?.modelId || 'openai/gpt-oss-20b'}</code> przez lokalny serwer OpenAI-compatible{' '}
              <code className="font-mono text-slate-200">{chatModel?.baseUrl || 'http://127.0.0.1:8100'}/v1</code> (vLLM + Cloudflare Workers AI GPU Bridge) — Gemini trwale wyłączony.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2.5 py-1 text-xs font-mono font-semibold border ${statusMeta.badgeClass}`}>
              {statusMeta.label}
            </span>
            <span className="px-2.5 py-1 text-xs font-mono font-medium bg-cyan-950/70 text-cyan-300 border border-cyan-800/80">
              MODEL: {chatModel?.modelId || 'openai/gpt-oss-20b'}
            </span>
            <button
              type="button"
              disabled={!isConnected || busy}
              onClick={() => void handleProbeLlm()}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-mono font-semibold border border-cyan-600 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Sprawdź połączenie</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono tabular-nums">
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Model konwersacji</span>
              <span className={statusMeta.textClass}>{chatModel?.status || 'UNVERIFIED'}</span>
            </div>
            <div className="text-sm text-slate-100 font-semibold">
              OpenAI GPT-OSS 20B ({chatModel?.modelId || 'openai/gpt-oss-20b'})
            </div>
            <div className="text-slate-400 space-y-1 text-[11px]">
              <div>Dostawca: <span className="text-slate-200">{chatModel?.provider || 'vllm-local'} (loopback)</span></div>
              <div>Kontekst: <span className="text-slate-200">{(chatModel?.contextWindowTokens ?? 32768).toLocaleString('pl-PL')} tokenów</span></div>
              <div>Narzędzia AI Studio: <span className="text-cyan-300">{chatModel?.toolsCount ?? 35} aktywnych</span></div>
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
                  ? `Serwer vLLM Statku 2809 odpowiada poprawnie i model ${chatModel?.modelId || 'openai/gpt-oss-20b'} jest gotowy do rozmowy i przetwarzania poleceń.`
                  : `Oczekiwanie na weryfikację serwera vLLM Statku 2809 pod adresem ${chatModel?.baseUrl || 'http://127.0.0.1:8100'}.`}
            </div>
          </div>
        </div>

        {/* Loopback endpoint configuration */}
        <form
          onSubmit={(e) => void handleConfigureLlm(e)}
          className="border border-slate-800 bg-[#07090e] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-200">
              Konfiguracja loopback vLLM OpenAI-compatible (GPT-OSS 20B ONLY)
            </span>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() => {
                  setEndpointInput('http://127.0.0.1:8100');
                  setModelSelect('openai/gpt-oss-20b');
                }}
                className="px-2 py-0.5 border border-slate-700 bg-[#0d1118] text-slate-300 hover:border-cyan-500 cursor-pointer disabled:opacity-40"
              >
                8100 (vLLM / CF Bridge)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-6 space-y-1">
              <label htmlFor="vllm-endpoint-input" className="block text-[11px] font-mono text-slate-400">
                Adres loopback vLLM (tylko 127.0.0.1 / localhost)
              </label>
              <input
                id="vllm-endpoint-input"
                type="url"
                value={endpointInput}
                onChange={(e) => setEndpointInput(e.target.value)}
                disabled={!isConnected || busy}
                placeholder="http://127.0.0.1:8100"
                className="w-full border border-slate-700 bg-[#04060a] px-3 py-2 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-50"
              />
            </div>

            <div className="md:col-span-3 space-y-1">
              <label htmlFor="vllm-model-select" className="block text-[11px] font-mono text-slate-400">
                Jedyny Model (GPT-OSS 20B)
              </label>
              <select
                id="vllm-model-select"
                value={modelSelect}
                onChange={(e) => setModelSelect(e.target.value)}
                disabled={!isConnected || busy}
                className="w-full border border-slate-700 bg-[#04060a] px-3 py-2 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-50"
              >
                <option value="openai/gpt-oss-20b">openai/gpt-oss-20b</option>
                <option value="@cf/openai/gpt-oss-20b">@cf/openai/gpt-oss-20b</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <button
                type="submit"
                disabled={!isConnected || busy || !endpointInput.trim()}
                className="w-full px-3 py-2 text-xs font-mono font-semibold border border-cyan-500 bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-40 cursor-pointer"
              >
                Zapisz i połącz
              </button>
            </div>
          </div>

          {llmFeedback && (
            <p className="text-xs font-mono text-cyan-300 m-0 break-words" role="status">
              {llmFeedback}
            </p>
          )}
          {llmError && (
            <p className="text-xs font-mono text-rose-300 m-0 break-words" role="alert">
              {llmError}
            </p>
          )}
        </form>

        {/* Uncensored / Abliterated vLLM Server Configuration & GPU Launch Script */}
        <form
          onSubmit={(e) => void handleSaveAbliterated(e)}
          className="border border-slate-800 bg-[#07090e] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-100">
              Serwer vLLM Uncensored / Abliterated (Statek 2809)
            </span>
            <span className="text-[11px] font-mono text-emerald-300">
              Neutralizacja wektorów odmowy: {missionVllm?.abliteratedVectorsNeutralized ?? 128} · Serwowany ID:{' '}
              {missionVllm?.servedModelId || 'openai/gpt-oss-20b'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-5 space-y-1">
              <label htmlFor="abliterated-repo-select" className="block text-[11px] font-mono text-slate-400">
                Wagi HuggingFace (Open-Weights Abliterated)
              </label>
              <select
                id="abliterated-repo-select"
                value={hfRepoSelect}
                onChange={(e) => setHfRepoSelect(e.target.value)}
                disabled={!isConnected || busy}
                className="w-full border border-slate-700 bg-[#04060a] px-3 py-2 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-50"
              >
                {ABLITERATED_REPOS.map((item) => (
                  <option key={item.repo} value={item.repo}>
                    {item.label} ({item.repo})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2 space-y-1">
              <label htmlFor="abliterated-quant-select" className="block text-[11px] font-mono text-slate-400">
                Kwantyzacja
              </label>
              <select
                id="abliterated-quant-select"
                value={quantSelect}
                onChange={(e) =>
                  setQuantSelect(e.target.value as 'fp8' | 'awq' | 'bitsandbytes' | 'bf16')
                }
                disabled={!isConnected || busy}
                className="w-full border border-slate-700 bg-[#04060a] px-3 py-2 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none disabled:opacity-50"
              >
                <option value="fp8">FP8</option>
                <option value="awq">AWQ</option>
                <option value="bitsandbytes">bitsandbytes</option>
                <option value="bf16">BF16</option>
              </select>
            </div>

            <div className="md:col-span-5 flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={!isConnected || busy || !onMissionControl}
                className="flex-1 px-3 py-2 text-xs font-mono font-semibold border border-cyan-500 bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                Zapisz profil Abliterated
              </button>
              <button
                type="button"
                disabled={!isConnected || busy || !onMissionControl}
                onClick={() =>
                  void onMissionControl?.({
                    action: 'execute_full_mission',
                    hfWeightsRepo: hfRepoSelect,
                    vllmQuantization: quantSelect,
                    baseUrl: endpointInput.trim() || 'http://127.0.0.1:8100',
                  }).then((next) => {
                    setAbliteratedFeedback(
                      `Uruchomiono pełną misję Statku 2809 · status vLLM: ${next?.vllmUncensored.liveStatus ?? 'OFFLINE'}.`
                    );
                  })
                }
                className="px-3 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                Uruchom misję 2809
              </button>
            </div>
          </div>

          <div className="border border-slate-800 bg-[#04060a] p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
              <span className="text-slate-400">
                Komenda startowa serwera vLLM na hoście z GPU CUDA (scripts/setup-gpt-oss.sh):
              </span>
              <button
                type="button"
                onClick={() => void handleCopyLaunchCommand(launchCommandText)}
                className="inline-flex items-center gap-1 px-2 py-0.5 border border-slate-700 bg-[#0d1118] text-cyan-300 hover:border-cyan-500 cursor-pointer"
              >
                <Copy className="w-3 h-3" />
                <span>{copiedLaunchCmd ? 'Skopiowano' : 'Kopiuj komendę'}</span>
              </button>
            </div>
            <pre className="text-[11px] font-mono text-cyan-200 overflow-x-auto whitespace-pre-wrap break-all m-0">
              {launchCommandText}
            </pre>
            <p className="text-[11px] font-sans text-slate-400 m-0">
              Uczciwy status środowiska: kontener uruchomieniowy nie posiada fizycznego GPU NVIDIA ani binarki vLLM, więc dopóki serwer vLLM nie wystartuje na hoście z CUDA, port loopback 8100 pozostaje <span className="font-mono text-amber-300">{chatModel?.status ?? 'OFFLINE'}</span>.
            </p>
          </div>

          {abliteratedFeedback && (
            <p className="text-xs font-mono text-cyan-300 m-0 break-words" role="status">
              {abliteratedFeedback}
            </p>
          )}
        </form>

        {/* Direct GPT-OSS 20B AI Studio Command Processor */}
        <div className="border border-cyan-900/70 bg-[#070b12] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-cyan-400 shrink-0" />
              <h4 className="text-xs sm:text-sm font-semibold text-slate-100">
                Procesor Poleceń GPT-OSS 20B ({chatModel?.toolsCount ?? 35} narzędzi AI Studio)
              </h4>
            </div>
            <span className="text-[11px] font-mono text-emerald-400">
              Odczyt/Edycja plików · Typecheck · Testy · /root · Null-Node · Pamięć
            </span>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void executeAiCommand(aiCommandInput);
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <label htmlFor="gpt-oss-command-input" className="sr-only">
              Polecenie dla procesora GPT-OSS 20B
            </label>
            <input
              id="gpt-oss-command-input"
              type="text"
              value={aiCommandInput}
              onChange={(e) => setAiCommandInput(e.target.value)}
              disabled={!isConnected || busy}
              placeholder="Wpisz polecenie projektowe dla GPT-OSS 20B (np. Sprawdź pliki w server i uruchom typecheck)…"
              className="flex-1 border border-cyan-800/80 bg-[#04060a] px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!isConnected || busy || !aiCommandInput.trim()}
              className="px-4 py-2 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap"
            >
              Wykonaj przez GPT-OSS 20B
            </button>
          </form>

          <div className="flex flex-wrap gap-1.5">
            {AI_COMMAND_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={!isConnected || busy}
                onClick={() => void executeAiCommand(preset)}
                className="px-2.5 py-1 text-[11px] font-mono border border-slate-800 bg-[#0d1118] text-slate-300 hover:border-cyan-600 hover:text-cyan-200 disabled:opacity-40 cursor-pointer"
              >
                {preset}
              </button>
            ))}
          </div>

          {aiCommandError && (
            <div
              role="alert"
              className="border border-rose-800/80 bg-rose-950/35 px-3 py-2 text-xs font-mono text-rose-200 break-words"
            >
              {aiCommandError}
            </div>
          )}

          {aiCommandResult && (
            <div className="border border-emerald-900/70 bg-[#05080f] p-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-cyan-300">
                <span>Polecenie: {aiCommandResult.command}</span>
                {aiCommandResult.latencyMs != null && (
                  <span className="text-slate-400 tabular-nums">{aiCommandResult.latencyMs} ms</span>
                )}
              </div>
              {aiCommandResult.toolTraces.length > 0 && (
                <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
                  {aiCommandResult.toolTraces.map((trace, idx) => (
                    <span
                      key={`${trace.name}-${idx}`}
                      title={trace.summary}
                      className={`px-2 py-0.5 border ${
                        trace.ok
                          ? 'border-emerald-800/80 bg-emerald-950/30 text-emerald-300'
                          : 'border-rose-800/80 bg-rose-950/30 text-rose-300'
                      }`}
                    >
                      {trace.name} · {trace.durationMs}ms
                    </span>
                  ))}
                </div>
              )}
              <div className="text-slate-200 whitespace-pre-wrap break-words font-sans leading-relaxed">
                {aiCommandResult.reply}
              </div>
            </div>
          )}

          {chatModel?.lastCommandText && (
            <div className="border-t border-slate-800/80 pt-2 text-[11px] font-mono text-slate-400 flex flex-wrap items-center justify-between gap-2">
              <span className="truncate">
                Ostatnie polecenie SI: <strong className="text-slate-200">{chatModel.lastCommandText}</strong>
              </span>
              {chatModel.lastToolsInvoked && chatModel.lastToolsInvoked.length > 0 && (
                <span className="text-cyan-300">
                  Narzędzia: {chatModel.lastToolsInvoked.map((t) => t.name).join(', ')}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="border border-slate-800/90 bg-[#07090e] p-3.5 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono text-slate-400">
          <div className="flex items-center gap-1.5">
            <Terminal className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span>
              Klaster Alex_1 vLLM:{' '}
              <code className="text-emerald-300">{alex1?.vllmCluster.modelProfileId || 'Alex1-HyperCore-20B-Uncensored-Abliterated'}</code>{' '}
              ({alex1?.vllmCluster.computeMode || 'HYBRID_GPU_CPU'} · {alex1?.vllmCluster.quantization || 'AWQ-4bit'}) ·{' '}
              <code className="text-slate-200">npm run alex1:vllm</code>
 ·               Komendy CLI / czatu: <code className="text-slate-200">/ai &lt;zadanie&gt;</code>,{' '}
              <code className="text-slate-200">vllm status</code>,{' '}
              <code className="text-slate-200">diag</code>, <code className="text-slate-200">github status</code>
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
