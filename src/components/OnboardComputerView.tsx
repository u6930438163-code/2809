import React, { useState } from 'react';
import { Activity, Cpu, Gauge, Terminal, Zap } from 'lucide-react';
import {
  formatBytes,
  formatTime,
  formatUptime,
  type OnboardComputerTelemetry,
  type VpnTunnelPublicState,
} from '../app-types';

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
  const model = computerTelemetry?.chatModel;

  const triggerCommand = async (cmd: string, label: string) => {
    setActionStatus('');
    try {
      await onRunComputerCommand(cmd);
      setActionStatus(label);
    } catch (error) {
      setActionStatus(error instanceof Error ? error.message : 'Polecenie nie powiodło się.');
    }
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
                onClick={() => void triggerCommand('engine status', 'Odświeżono status GPT-OSS 20B.')}
                className="px-3 py-1.5 text-xs font-medium border border-cyan-800 text-cyan-300 hover:border-cyan-600 disabled:opacity-40 cursor-pointer"
              >
                Status GPT-OSS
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
                Lokalny analizator pamięci: {computerTelemetry?.algorithmAnalyzedMessages ?? 0} próbek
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

      {/* Single local language model */}
      <div className="border border-slate-800 bg-[#0d1118] p-5 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Zap className="w-5 h-5 text-amber-400" />
              <h3 className="font-display text-base font-semibold text-slate-100">GPT-OSS 20B · Ollama lokalnie</h3>
            </div>
            <p className="text-xs text-slate-400">Jedyny model konwersacji 2809. Bez przełączania na innych dostawców.</p>
          </div>
          <span className="px-2.5 py-1 text-xs font-mono border border-cyan-800 text-cyan-300">
            {model?.status ?? 'UNVERIFIED'}
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono tabular-nums">
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-3">
            <div className="text-slate-400">Model językowy</div>
            <div className="text-sm text-slate-100 font-semibold">{model?.modelId ?? 'gpt-oss:20b'}</div>
            <div className="text-slate-400">Kontekst: {model?.contextWindowTokens.toLocaleString() ?? '—'} tokenów</div>
          </div>
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-3">
            <div className="text-slate-400">Środowisko inferencyjne</div>
            <div className="text-sm text-slate-100 font-semibold">Ollama · host aplikacji</div>
            <div className="text-slate-400">Wywołania: {model?.totalCalls ?? 0}</div>
          </div>
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-3">
            <div className="text-slate-400">Ostatnia inferencja</div>
            <div className="text-lg text-slate-100 font-bold flex items-center gap-2">
              <Gauge className="w-5 h-5 text-cyan-400" />
              {model?.tokensPerSecond ?? '—'} tok/s
            </div>
            <div className="text-slate-400">Czas: {model?.lastLatencyMs ?? '—'} ms</div>
          </div>
        </div>
        {model?.lastError && <p role="status" className="text-xs text-amber-300">{model.lastError}</p>}
        <div className="border border-slate-800/90 bg-[#07090e] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
            <Terminal className="w-4 h-4 text-cyan-400" />
            <span>Tryb stały · brak zastępczego modelu</span>
          </div>
          <button type="button" disabled={!isConnected || busy}
            onClick={() => void triggerCommand('engine status', 'Odświeżono status GPT-OSS 20B.')}
            className="px-3 py-1.5 font-mono text-xs border border-cyan-800 text-cyan-300 hover:border-cyan-600 disabled:opacity-40">
            Sprawdź model
          </button>
          <span className="flex items-center gap-1.5 text-xs text-slate-400">
            <Activity className="w-3.5 h-3.5 text-cyan-400" /> engine status
          </span>
        </div>
      </div>
    </div>
  );
};
