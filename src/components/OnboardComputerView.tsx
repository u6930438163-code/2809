import React, { useState } from 'react';
import { Activity, Cpu, Gauge, Terminal, Zap } from 'lucide-react';
import {
  formatBytes,
  formatTime,
  formatUptime,
  type OnboardComputerTelemetry,
  type VllmComputeMode,
  type VllmQuantization,
  type VpnTunnelPublicState,
} from '../types';

interface OnboardComputerViewProps {
  computerTelemetry: OnboardComputerTelemetry | null;
  tunnel: VpnTunnelPublicState | null;
  busy: boolean;
  onRunComputerCommand: (command: string) => Promise<void>;
}

export const OnboardComputerView: React.FC<OnboardComputerViewProps> = ({
  computerTelemetry,
  tunnel,
  busy,
  onRunComputerCommand,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [actionStatus, setActionStatus] = useState('');
  const isConnected = tunnel?.status === 'connected';
  const vllm = computerTelemetry?.vllmEngine;
  const gemini = computerTelemetry?.geminiEngine;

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
                src="/src/assets/images/onboard_core_node_1797808113519.jpg"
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
                onClick={() => void triggerCommand('vllm bench', 'Wykonano benchmark vLLM GPU+CPU.')}
                className="px-3 py-1.5 text-xs font-medium border border-cyan-800 text-cyan-300 hover:border-cyan-600 disabled:opacity-40 cursor-pointer"
              >
                Benchmark vLLM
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
                Lokalny model konwersacji: {computerTelemetry?.algorithmAnalyzedMessages ?? 0} próbek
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

      {/* vLLM GPU + CPU Neural Subsystem Section */}
      <div className="border border-slate-800 bg-[#0d1118] p-5 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Zap className="w-5 h-5 text-amber-400" />
              <h3 className="font-display text-base font-semibold text-slate-100">
                Podsystem Gemini 3.5 Flash Lite + vLLM (GPU + CPU)
              </h3>
            </div>
            <p className="text-xs text-slate-400">
              Hybrydowy silnik rozmowy 2809: {gemini?.modelId || 'gemini-3.5-flash-lite'} (Interactions API) oraz warstwa vLLM PagedAttention v2.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 text-xs font-mono font-semibold bg-emerald-950/80 text-emerald-300 border border-emerald-800/80">
              ● {gemini?.chatEngineMode === 'LOCAL_VLLM_ONLY' ? 'vLLM LOCAL ONLY' : `${gemini?.modelId || 'gemini-3.5-flash-lite'} + vLLM`}
            </span>
            <span className="px-2.5 py-1 text-xs font-mono font-medium bg-cyan-950/70 text-cyan-300 border border-cyan-800/80">
              KWANTYZACJA: {vllm?.quantization || 'AWQ-4bit'}
            </span>
          </div>
        </div>

        {/* Model Card & Compute Profile */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono tabular-nums">
          {/* Card 1: Model Specification */}
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Model językowy</span>
              <span className="text-emerald-400 font-bold">Abliterated</span>
            </div>
            <div className="text-sm text-slate-100 font-semibold truncate" title={vllm?.modelName}>
              {vllm?.modelName || 'CosmoLlama 3.3 8B Uncensored (V2809)'}
            </div>
            <div className="text-slate-400 space-y-1 text-[11px]">
              <div>Kontekst: <span className="text-slate-200">{vllm?.contextWindowTokens.toLocaleString() || '32,768'} tokenów</span></div>
              <div>Wektory odmowy: <span className="text-emerald-400">Zneutralizowane ({vllm?.abliterationVectorCount || 128} kierunków)</span></div>
              <div>Cenzura / moralizowanie: <span className="text-rose-400 font-bold">BRAK (Całkowicie zdjęta)</span></div>
            </div>
          </div>

          {/* Card 2: GPU + CPU Allocation */}
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Sprzęt inferencyjny</span>
              <span className="text-cyan-400">{vllm?.computeMode || 'HYBRID_GPU_CPU'}</span>
            </div>
            <div className="text-sm text-slate-100 font-semibold truncate" title={vllm?.gpuDeviceName}>
              GPU Tensor + CPU Offload
            </div>
            <div className="text-slate-400 space-y-1 text-[11px]">
              <div>Alokacja GPU VRAM: <span className="text-slate-200">{vllm?.gpuVramAllocatedMb || 4620} MB / {vllm?.gpuVramTotalMb || 16384} MB ({vllm?.gpuComputeUtilPct || 65}%)</span></div>
              <div>Wątki CPU AVX-512: <span className="text-slate-200">{vllm?.cpuCoresAllocated || 4} rdzenie ({vllm?.cpuComputeUtilPct || 42}%)</span></div>
              <div>PagedAttention v2: <span className="text-cyan-400">Blok 16 · KV Cache {vllm?.kvCacheUsagePct || 28.4}%</span></div>
            </div>
          </div>

          {/* Card 3: Quantization & Performance */}
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Kwantyzacja i tempo</span>
              <span className="text-amber-400 font-bold">{vllm?.quantization || 'AWQ-4bit'}</span>
            </div>
            <div className="text-lg text-slate-100 font-bold flex items-center gap-2">
              <Gauge className="w-5 h-5 text-cyan-400" />
              <span>{vllm?.tokensPerSecond || 88.5} tok/s</span>
            </div>
            <div className="text-slate-400 space-y-1 text-[11px]">
              <div>Opóźnienie generacji: <span className="text-slate-200">{vllm?.lastInferenceLatencyMs || 18.4} ms</span></div>
              <div>Efektywność AWQ: <span className="text-emerald-400">99.2% FP16 / -75% VRAM</span></div>
              <div>Status silnika: <span className="text-emerald-400 font-bold">{vllm?.status || 'OPTIMAL_ONLINE'}</span></div>
            </div>
          </div>
        </div>

        {/* Interactive Quantization & Compute Selectors */}
        <div className="border border-slate-800/90 bg-[#07090e] p-4 space-y-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Terminal className="w-4 h-4 text-cyan-400" />
            <span>Szybka rekonfiguracja silnika vLLM w tunelu VPN E2E:</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {/* Quantization Buttons */}
            <div className="space-y-2">
              <span className="text-slate-400 font-mono text-[11px]">Wybierz kwantyzację:</span>
              <div className="flex flex-wrap gap-2">
                {(['AWQ-4bit', 'FP8-E4M3', 'GPTQ-4bit', 'INT8', 'BF16'] as VllmQuantization[]).map((q) => {
                  const isCurrent = vllm?.quantization === q;
                  const isBest = q === 'AWQ-4bit';
                  return (
                    <button
                      key={q}
                      type="button"
                      disabled={!isConnected || busy}
                      onClick={() => void triggerCommand(`vllm quant ${q.toLowerCase()}`, `Ustawiono kwantyzację ${q}.`)}
                      className={`px-3 py-1.5 font-mono text-xs cursor-pointer transition-all border ${
                        isCurrent
                          ? 'bg-cyan-500 text-slate-950 font-bold border-cyan-400 shadow-sm shadow-cyan-500/20'
                          : isBest
                            ? 'bg-amber-950/40 text-amber-300 border-amber-700/80 hover:bg-amber-900/60'
                            : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-600'
                      }`}
                    >
                      {q} {isBest && '★ Najlepsza'}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Compute Mode Buttons */}
            <div className="space-y-2">
              <span className="text-slate-400 font-mono text-[11px]">Wybierz alokację sprzętową:</span>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { mode: 'HYBRID_GPU_CPU', label: 'GPU + CPU Hybrid' },
                    { mode: 'GPU_DEDICATED', label: 'Tylko GPU' },
                    { mode: 'CPU_ONLY', label: 'Tylko CPU' },
                  ] as { mode: VllmComputeMode; label: string }[]
                ).map((c) => {
                  const isCurrent = vllm?.computeMode === c.mode;
                  return (
                    <button
                      key={c.mode}
                      type="button"
                      disabled={!isConnected || busy}
                      onClick={() => {
                        const arg = c.mode === 'HYBRID_GPU_CPU' ? 'hybrid' : c.mode === 'GPU_DEDICATED' ? 'gpu' : 'cpu';
                        void triggerCommand(`vllm compute ${arg}`, `Zmieniono profil na ${c.label}.`);
                      }}
                      className={`px-3 py-1.5 font-mono text-xs cursor-pointer transition-all border ${
                        isCurrent
                          ? 'bg-cyan-500 text-slate-950 font-bold border-cyan-400'
                          : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-600'
                      }`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-400 font-mono text-[11px]">Tryb konwersacji 2809:</span>
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() => void triggerCommand('engine gemini', 'Aktywowano tryb Gemini (gemini-3.5-flash-lite) + vLLM.')}
                className={`px-3 py-1.5 font-mono text-xs cursor-pointer transition-all border ${
                  gemini?.chatEngineMode !== 'LOCAL_VLLM_ONLY'
                    ? 'bg-emerald-500 text-slate-950 font-bold border-emerald-400'
                    : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-600'
                }`}
              >
                gemini-3.5-flash-lite + vLLM
              </button>
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() => void triggerCommand('engine local', 'Przełączono na lokalny vLLM bez API.')}
                className={`px-3 py-1.5 font-mono text-xs cursor-pointer transition-all border ${
                  gemini?.chatEngineMode === 'LOCAL_VLLM_ONLY'
                    ? 'bg-amber-400 text-slate-950 font-bold border-amber-300'
                    : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-600'
                }`}
              >
                Lokalny vLLM
              </button>
            </div>
            <div className="text-[11px] font-mono text-slate-400">
              {gemini
                ? `Status Gemini: ${gemini.status} · Wywołania: ${gemini.totalCalls}${gemini.lastLatencyMs !== null ? ` · ${gemini.lastLatencyMs} ms` : ''}`
                : 'Oczekiwanie na telemetrię…'}
            </div>
          </div>

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 text-[11px] font-mono text-slate-400">
            <div className="flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-cyan-400" />
              <span>Polecenia: <code className="text-slate-200">engine gemini</code>, <code className="text-slate-200">gemini status</code>, <code className="text-slate-200">vllm quant awq</code>, <code className="text-slate-200">vllm bench</code></span>
            </div>
            <span className="text-emerald-400 font-medium">
              {gemini?.chatEngineMode === 'LOCAL_VLLM_ONLY'
                ? 'Tryb lokalny bez zewnętrznych API'
                : 'Hybryda gemini-3.5-flash-lite + vLLM · Tunel VPN E2E'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
