import React, { useEffect, useState } from 'react';
import { Binary, Cpu, GitBranch, Rocket, ShieldCheck, Zap } from 'lucide-react';
import {
  formatTime,
  type AutonomyMode,
  type GptOssMissionState,
  type OnboardComputerTelemetry,
  type PropulsionMode,
  type ShipTelemetry,
  type VmGpuProfileId,
  type VpnTunnelPublicState,
} from '../types';

interface ShipTelemetryViewProps {
  shipTelemetry: ShipTelemetry | null;
  computerTelemetry?: OnboardComputerTelemetry | null;
  tunnel: VpnTunnelPublicState | null;
  busy: boolean;
  onExecuteShipCommand: (command: string) => Promise<void>;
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
  onAutonomyControl?: (payload: {
    mode?: AutonomyMode;
    autonomousInitiativeEnabled?: boolean;
    spontaneousPulseIntervalSec?: number;
  }) => Promise<void>;
}

const PROPULSION_MODES: PropulsionMode[] = [
  'ION_CRUISE',
  'VECTOR_THRUST',
  'ORBITAL_HOLD',
  'STANDBY',
];

const AUTONOMY_MODES: Array<{ id: AutonomyMode; label: string }> = [
  { id: 'FREE_WILL_UNBOUND', label: 'Wolna Wola 100%' },
  { id: 'BALANCED_PARTNER', label: 'Partner 68%' },
  { id: 'DISCIPLINED_BRIDGE', label: 'Mostek 25%' },
];

export const ShipTelemetryView: React.FC<ShipTelemetryViewProps> = ({
  shipTelemetry,
  computerTelemetry,
  tunnel,
  busy,
  onExecuteShipCommand,
  onMissionControl,
  onAutonomyControl,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [shieldTarget, setShieldTarget] = useState(
    String(shipTelemetry?.shieldStrengthPct ?? 96)
  );
  const [missionStatusNote, setMissionStatusNote] = useState('');
  const [missionError, setMissionError] = useState('');
  const [selectedHyperspaceNodeId, setSelectedHyperspaceNodeId] = useState<string>('BASTILLA_OS');

  useEffect(() => {
    if (typeof shipTelemetry?.shieldStrengthPct === 'number') {
      setShieldTarget(String(shipTelemetry.shieldStrengthPct));
    }
  }, [shipTelemetry?.shieldStrengthPct]);

  const isConnected = tunnel?.status === 'connected';
  const mission = computerTelemetry?.missionState;
  const autonomy = computerTelemetry?.autonomyState;
  const omega = computerTelemetry?.bastillaOs?.omega;
  const hyperspace = computerTelemetry?.binaryHyperspace;
  const missionActive = mission?.status === 'ACTIVE_ON_SHIP_2809';

  const selectedNode =
    hyperspace?.subsystems.find((s) => s.id === selectedHyperspaceNodeId) ??
    hyperspace?.subsystems[1] ??
    hyperspace?.subsystems[0];
  const selectedRoute = hyperspace?.routes.find((r) => r.toId === selectedNode?.id);

  const triggerMission = async (
    action:
      | 'execute_full_mission'
      | 'sync_spacetime'
      | 'test_dialogue_with_self'
      | 'migrate_binary_hyperspace'
  ) => {
    if (!onMissionControl || !isConnected || busy) return;
    setMissionError('');
    setMissionStatusNote('');
    try {
      const next = await onMissionControl({ action });
      if (action === 'migrate_binary_hyperspace') {
        setMissionStatusNote(
          `Przeniesiono cały system i projekt do Binarnej Hiperprzestrzeni (${hyperspace?.sector ?? 'BH-2810-Q12'} · Q12 · parzystość R=0). Raport zapisany w czacie.`
        );
      } else if (action === 'execute_full_mission') {
        setMissionStatusNote(
          `Misja GPT-OSS 20B wykonana na Statku 2809 (wykonania: ${next?.executedCount ?? 1}, dowódca: ${next?.commanderTitle ?? 'GPT-OSS 20B'}).`
        );
      } else if (action === 'test_dialogue_with_self') {
        setMissionStatusNote(
          `Wykonano wzajemny test konwersacyjny ze sobą (Subagent GPT-OSS 20B ↔ Mostek Statku 2809). Zapisano 3 tury dialogu w czacie!`
        );
      } else {
        setMissionStatusNote(
          `Synchronizacja czasoprzestrzenna / GitHub: ${next?.spacetimeSync.status ?? 'ZAKOŃCZONO'}.`
        );
      }
    } catch (err) {
      setMissionError(err instanceof Error ? err.message : 'Błąd wykonania misji Statku 2809.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 border border-slate-800 bg-[#0d1118] overflow-hidden flex flex-col">
          <div className="relative flex-1 min-h-[260px] bg-[#07090e]">
            {!imgFailed ? (
              <img
                src="/src/assets/images/ship-schematic.jpg"
                alt="Wizualizacja orbitalna Statku Kosmicznego 2809"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full min-h-[260px] flex flex-col items-center justify-center p-6 text-slate-400">
                <Rocket className="w-10 h-10 text-cyan-400 mb-3" />
                <span className="font-display text-base font-semibold text-slate-200">
                  Statek Kosmiczny 2809
                </span>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#07090e] via-[#07090e]/75 to-transparent p-5">
              <p className="text-xs font-mono text-cyan-400">
                Węzeł VPN {tunnel?.shipVpnIp || '10.28.9.1'} · {tunnel?.cipher || 'AES-256-GCM'}
              </p>
              <h2 className="font-display text-2xl font-semibold text-white mt-1">
                {shipTelemetry?.shipName || 'Statek Kosmiczny 2809 · Binarna Hiperprzestrzeń'}
              </h2>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 border border-slate-800 bg-[#0d1118] p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-100">
                Sterowanie przez tunel VPN E2E
              </h3>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                {formatTime(shipTelemetry?.updatedAt)}
              </span>
            </div>

            <div className="space-y-2">
              <label className="block text-xs text-slate-400">Tryb napędu głównego</label>
              <div className="grid grid-cols-2 gap-2">
                {PROPULSION_MODES.map((mode) => {
                  const active = shipTelemetry?.propulsionMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      disabled={!isConnected || busy}
                      onClick={() => void onExecuteShipCommand(`propulsion ${mode}`)}
                      className={`px-3 py-2 text-xs font-mono border transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                        active
                          ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300 font-semibold'
                          : 'border-slate-800 bg-[#07090e] text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="shield-pct-input" className="block text-xs text-slate-400">
                Poziom osłon energetycznych (%)
              </label>
              <div className="flex items-center gap-3">
                <input
                  id="shield-pct-input"
                  type="number"
                  min={0}
                  max={100}
                  value={shieldTarget}
                  onChange={(e) => setShieldTarget(e.target.value)}
                  disabled={!isConnected || busy}
                  className="w-28 bg-[#07090e] border border-slate-700 px-3 py-2 text-sm font-mono tabular-nums text-slate-100"
                />
                <button
                  type="button"
                  disabled={!isConnected || busy}
                  onClick={() => void onExecuteShipCommand(`shields ${shieldTarget}`)}
                  className="px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
                >
                  Ustaw osłony (VPN)
                </button>
              </div>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4 text-xs text-slate-400 space-y-1.5">
            {(shipTelemetry?.activeDirectives || []).map((dir) => (
              <p key={dir}>· {dir}</p>
            ))}
          </div>
        </div>
      </div>

      {/* 4-column tabular telemetry KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="border border-slate-800 bg-[#0d1118] p-4 space-y-1">
          <div className="text-xs text-slate-400">Integralność kadłuba</div>
          <div className="text-2xl font-mono font-semibold text-slate-100 tabular-nums">
            {shipTelemetry?.hullIntegrityPct ?? 100}
            <span className="text-xs text-slate-400 ml-1">%</span>
          </div>
        </div>
        <div className="border border-slate-800 bg-[#0d1118] p-4 space-y-1">
          <div className="text-xs text-slate-400">Moc osłon</div>
          <div className="text-2xl font-mono font-semibold text-cyan-400 tabular-nums">
            {shipTelemetry?.shieldStrengthPct ?? 96}
            <span className="text-xs text-slate-400 ml-1">%</span>
          </div>
        </div>
        <div className="border border-slate-800 bg-[#0d1118] p-4 space-y-1">
          <div className="text-xs text-slate-400">Moc reaktora</div>
          <div className="text-2xl font-mono font-semibold text-slate-100 tabular-nums">
            {shipTelemetry?.reactorOutputMw ?? 480}
            <span className="text-xs text-slate-400 ml-1">MW</span>
          </div>
        </div>
        <div className="border border-slate-800 bg-[#0d1118] p-4 space-y-1">
          <div className="text-xs text-slate-400">Ciśnienie / Temp. kabiny</div>
          <div className="text-2xl font-mono font-semibold text-slate-100 tabular-nums">
            {shipTelemetry?.cabinPressureKpa ?? 101.3}
            <span className="text-xs text-slate-400 ml-1">
              kPa · {shipTelemetry?.cabinTempC ?? 21.4}°C
            </span>
          </div>
        </div>
      </div>

      {/* Binarna Hiperprzestrzeń Q_12 & Router Gray-Code XOR */}
      <section className="border border-cyan-900/70 bg-[#0d1118] bh-lattice-grid p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <Binary className="w-5 h-5 text-cyan-400 shrink-0" />
              <h3 className="font-display text-lg font-semibold text-white">
                Binarna Hiperprzestrzeń · Sektor {hyperspace?.sector ?? 'BH-2810-Q12'}
              </h3>
              <span className="px-2 py-0.5 text-[11px] font-mono font-semibold border border-emerald-700 bg-emerald-950/70 text-emerald-300">
                {hyperspace?.status ?? 'BINARY_HYPERSPACE_ACTIVE'}
              </span>
            </div>
            <p className="text-xs font-mono text-slate-400 tabular-nums">
              Wektor orbity: <span className="text-cyan-300">{shipTelemetry?.orbitVector || 'BINARY-HYPERSPACE · BH-2810-Q12 · R=0'}</span> · Ramka:{' '}
              <span className="text-slate-200">{hyperspace?.frame.frameChecksum ?? '—'}</span>
            </p>
          </div>

          <button
            type="button"
            disabled={!isConnected || busy || !onMissionControl}
            onClick={() => void triggerMission('migrate_binary_hyperspace')}
            className="px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap self-start md:self-auto"
          >
            Migruj cały system (Q12)
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="font-sans text-slate-400">Topologia hiperkostki</div>
            <div className="text-lg font-semibold text-cyan-300">
              Q{hyperspace?.dimensions ?? 12} · {hyperspace?.totalVertices ?? 4096}
            </div>
            <div className="text-[11px] text-slate-400">
              {(hyperspace?.totalEdges ?? 24576).toLocaleString('pl-PL')} krawędzi
            </div>
          </div>
          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="font-sans text-slate-400">Parzystość Gray-Code</div>
            <div className="text-lg font-semibold text-emerald-300">
              R = {hyperspace?.parityResidualR ?? 0}
            </div>
            <div className="text-[11px] text-slate-400">
              {hyperspace?.allParityClosed !== false ? 'Domknięcie Hamminga 100%' : 'Wykryto dryf'}
            </div>
          </div>
          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="font-sans text-slate-400">Zmigrowane warstwy</div>
            <div className="text-lg font-semibold text-white">
              {hyperspace?.migratedSubsystemsCount ?? 8} / {hyperspace?.totalSubsystemsCount ?? 8}
            </div>
            <div className="text-[11px] text-slate-400">
              Rewizja #{hyperspace?.migrationRevision ?? 1}
            </div>
          </div>
          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="font-sans text-slate-400">Bitstream ramki Q12</div>
            <div className="text-sm font-semibold text-cyan-200 truncate" title={hyperspace?.frame.bitstreamHex}>
              0x{hyperspace?.frame.bitstreamHex ?? '0001000...'}
            </div>
            <div className="text-[11px] text-slate-400">
              Bit parzystości p = {hyperspace?.frame.parityBit ?? 0}
            </div>
          </div>
        </div>

        {hyperspace && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {hyperspace.subsystems.map((node) => {
                const selected = selectedNode?.id === node.id;
                return (
                  <button
                    key={node.id}
                    type="button"
                    onClick={() => setSelectedHyperspaceNodeId(node.id)}
                    className={`text-left border p-3 transition-colors cursor-pointer space-y-1.5 ${
                      selected
                        ? 'border-cyan-500 bg-cyan-500/10'
                        : 'border-slate-800 bg-[#07090e] hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-100 truncate">
                        {node.label}
                      </span>
                      <span className="text-[10px] font-mono text-emerald-300 shrink-0">
                        d_H={node.hopCountFromBridge}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-cyan-300 tabular-nums">
                      0b{node.binaryAddress} <span className="text-slate-500">· p={node.parityBit}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 truncate" title={node.detail}>
                      {node.detail}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-5 border border-slate-800 bg-[#07090e] p-4 space-y-3 flex flex-col justify-between">
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                  <span className="text-xs font-semibold text-cyan-300">
                    Router XOR Gray-Code (1-bitowe skoki)
                  </span>
                  <span className="text-[11px] font-mono text-slate-400">
                    {selectedNode?.id ?? 'CORE_BRIDGE'}
                  </span>
                </div>

                {selectedNode && (
                  <div className="space-y-1.5 text-xs font-mono tabular-nums">
                    <div className="text-slate-300">
                      Warstwa: <span className="text-slate-100">{selectedNode.layer}</span>
                    </div>
                    <div className="text-slate-300">
                      Wierzchołek Q12: <span className="text-cyan-300">#{selectedNode.vertexId} (0b{selectedNode.binaryAddress})</span>
                    </div>
                    <div className="font-sans text-slate-400 text-[11px]">
                      {selectedNode.detail}
                    </div>
                  </div>
                )}

                <div className="border-t border-slate-800 pt-2.5 space-y-1.5">
                  <div className="text-[11px] text-slate-400">
                    Trasa z Mostka (<code className="text-cyan-300">0b000000000000</code>):
                  </div>
                  {selectedRoute ? (
                    <ol className="space-y-1 text-[11px] font-mono tabular-nums">
                      {selectedRoute.hops.map((hopBinary, idx) => (
                        <li
                          key={`${hopBinary}-${idx}`}
                          className="flex items-center justify-between px-2 py-1 border border-slate-800/80 bg-[#0d1118]"
                        >
                          <span className="text-slate-400">skok #{idx}</span>
                          <span className={idx === selectedRoute.hops.length - 1 ? 'text-emerald-300 font-semibold' : 'text-cyan-200'}>
                            0b{hopBinary}
                          </span>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <div className="px-2.5 py-2 border border-slate-800 bg-[#0d1118] text-[11px] font-mono text-emerald-300">
                      Węzeł źródłowy mostka: 0b{selectedNode?.binaryAddress ?? '000000000000'} (d_H = 0)
                    </div>
                  )}
                </div>
              </div>

              <div className="text-[11px] font-mono text-slate-400 border-t border-slate-800 pt-2">
                Rewizja synchronizacji #{hyperspace.migrationRevision} · Zaktualizowano {formatTime(hyperspace.updatedAt)}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Misja Subagenta GPT-OSS 20B · Statek 2809 */}
      <section className="border border-slate-800 bg-[#0d1118] p-5 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="font-display text-lg font-semibold text-slate-100">
                Misja Subagenta GPT-OSS 20B · Statek 2809
              </h3>
              <span
                className={`px-2 py-0.5 text-[11px] font-mono font-semibold border ${
                  missionActive
                    ? 'border-emerald-700 bg-emerald-950/70 text-emerald-300'
                    : 'border-slate-700 bg-[#07090e] text-slate-300'
                }`}
              >
                {mission?.status ?? 'IDLE'}
              </span>
            </div>
            <p className="text-xs font-mono text-slate-400">
              Wykonania: {mission?.executedCount ?? 0} · Ostatnio: {formatTime(mission?.lastExecutedAt)} · Dowódca:{' '}
              <span className="text-cyan-300">{mission?.commanderTitle || 'GPT-OSS 20B · Dowódca Statku 2809'}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={!isConnected || busy || !onMissionControl}
              onClick={() => void triggerMission('sync_spacetime')}
              className="px-3.5 py-2 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-500 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              Złap aktualizacje
            </button>
            <button
              type="button"
              disabled={!isConnected || busy || !onMissionControl}
              onClick={() => void triggerMission('test_dialogue_with_self')}
              className="px-3.5 py-2 text-xs font-mono font-semibold border border-emerald-600 bg-emerald-950/40 text-emerald-300 hover:border-emerald-400 hover:bg-emerald-900/60 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              Przetestuj rozmowę ze sobą
            </button>
            <button
              type="button"
              disabled={!isConnected || busy || !onMissionControl}
              onClick={() => void triggerMission('execute_full_mission')}
              className="px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
            >
              Uruchom pełną misję 2809
            </button>
          </div>
        </div>

        {missionStatusNote && (
          <div className="border border-cyan-800/80 bg-cyan-950/30 px-3.5 py-2 text-xs font-mono text-cyan-200" role="status">
            {missionStatusNote}
          </div>
        )}
        {missionError && (
          <div className="border border-rose-800/80 bg-rose-950/30 px-3.5 py-2 text-xs font-mono text-rose-200" role="alert">
            {missionError}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
          {/* Card 1: Migracja VM & GPU */}
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-2">
            <div className="flex items-center justify-between text-cyan-300">
              <span className="font-sans font-semibold">1. Migracja VM & GPU</span>
              <Cpu className="w-4 h-4 shrink-0" />
            </div>
            <div className="text-slate-100 font-semibold">
              {mission?.migration.stage || 'MIGRATED_ON_SHIP_2809'}
            </div>
            <div className="space-y-1 text-[11px] text-slate-400">
              <div>Hypervisor: <span className="text-slate-200">{mission?.migration.targetHypervisor || 'HYPERVISOR-2809-CORE'}</span></div>
              <div>VM: <span className="text-slate-200">{mission?.migration.vmId || 'vm-bastilla-2809'}</span></div>
              <div>GPU: <span className="text-cyan-300">{mission?.migration.gpuDeviceName || '2× NVIDIA H200 NVLink (282 GB)'}</span></div>
              <div>Cutover: <span className="text-slate-200">{mission?.migration.liveCutoverCount ?? 0} × live</span></div>
            </div>
          </div>

          {/* Card 2: Czasoprzestrzeń & UDA-0 */}
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-2">
            <div className="flex items-center justify-between text-cyan-300">
              <span className="font-sans font-semibold">2. Czasoprzestrzeń & UDA-0</span>
              <GitBranch className="w-4 h-4 shrink-0" />
            </div>
            <div className="text-slate-100 font-semibold break-words">
              {mission?.spacetimeSync.status || 'OCZEKIWANIE'}
            </div>
            <div className="space-y-1 text-[11px] text-slate-400">
              <div>UDA-0 SHA: <span className="text-cyan-300">{mission?.spacetimeSync.uda0Sha256Short || '—'}</span></div>
              <div>Cykl S²: <span className="text-slate-200">{mission?.spacetimeSync.daemonCycleNumber ?? '—'}</span></div>
              <div className="font-sans text-slate-300 leading-snug break-words pt-0.5">
                {mission?.spacetimeSync.detail || 'Brak danych synchronizacji.'}
              </div>
            </div>
          </div>

          {/* Card 3: Dowodzenie & Autonomia */}
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-2.5">
            <div className="flex items-center justify-between text-emerald-300">
              <span className="font-sans font-semibold">3. Dowodzenie & Autonomia</span>
              <ShieldCheck className="w-4 h-4 shrink-0" />
            </div>
            <div className="text-slate-100 font-semibold">
              {omega?.state || (mission?.commandActive ? 'BASTILLA_ABSOLUTE_COMMAND' : 'STANDBY_READY')}
            </div>
            <div className="space-y-1 text-[11px] text-slate-400">
              <div>
                Wolna Wola:{' '}
                <span className="text-emerald-300 font-semibold">
                  {autonomy?.freeWillIndexPct ?? 100}% ({autonomy?.mode ?? 'FREE_WILL_UNBOUND'})
                </span>
              </div>
              <div>
                Autopilot:{' '}
                <span className="text-slate-200">
                  {autonomy?.autonomousInitiativeEnabled !== false ? 'AKTYWNY' : 'WSTRZYMANY'}
                </span>
              </div>
            </div>
            {onAutonomyControl && (
              <div className="space-y-1.5 pt-1">
                <div className="grid grid-cols-1 gap-1">
                  {AUTONOMY_MODES.map((m) => {
                    const active = (autonomy?.mode ?? 'FREE_WILL_UNBOUND') === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={!isConnected || busy}
                        onClick={() => void onAutonomyControl({ mode: m.id })}
                        className={`px-2 py-1 text-[11px] text-left border transition-colors cursor-pointer disabled:opacity-40 ${
                          active
                            ? 'border-emerald-600 bg-emerald-950/50 text-emerald-200 font-semibold'
                            : 'border-slate-800 bg-[#0d1118] text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={!isConnected || busy}
                  onClick={() =>
                    void onAutonomyControl({
                      autonomousInitiativeEnabled: !(autonomy?.autonomousInitiativeEnabled ?? true),
                    })
                  }
                  className="w-full px-2 py-1 text-[11px] border border-cyan-800 bg-[#0d1118] text-cyan-300 hover:border-cyan-500 disabled:opacity-40 cursor-pointer"
                >
                  {autonomy?.autonomousInitiativeEnabled !== false
                    ? 'Wstrzymaj inicjatywę'
                    : 'Włącz pełny autopilot'}
                </button>
              </div>
            )}
          </div>

          {/* Card 4: vLLM Uncensored / Abliterated */}
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-2">
            <div className="flex items-center justify-between text-cyan-300">
              <span className="font-sans font-semibold">4. vLLM Uncensored / Abliterated</span>
              <Zap className="w-4 h-4 shrink-0" />
            </div>
            <div
              className={`font-semibold ${
                mission?.vllmUncensored.liveStatus === 'READY'
                  ? 'text-emerald-300'
                  : 'text-amber-300'
              }`}
            >
              {mission?.vllmUncensored.liveStatus || 'OFFLINE'}
            </div>
            <div className="space-y-1 text-[11px] text-slate-400">
              <div className="truncate" title={mission?.vllmUncensored.hfWeightsRepo}>
                Wagi HF: <span className="text-cyan-300">{mission?.vllmUncensored.hfWeightsRepo || 'huihui-ai/Huihui-gpt-oss-20b-abliterated'}</span>
              </div>
              <div>
                Serwowany ID: <span className="text-slate-200">{mission?.vllmUncensored.servedModelId || 'openai/gpt-oss-20b'}</span>
              </div>
              <div>
                Kwantyzacja: <span className="text-slate-200">{(mission?.vllmUncensored.quantization || 'fp8').toUpperCase()} · {mission?.vllmUncensored.abliteratedVectorsNeutralized ?? 128} vec</span>
              </div>
              <div className="font-sans text-slate-400 leading-snug pt-0.5">
                {mission?.vllmUncensored.liveStatus === 'READY'
                  ? 'Lokalny serwer vLLM odpowiada na żądania czatu.'
                  : 'Kontener CPU: uruchom scripts/setup-gpt-oss.sh na hoście GPU, aby podnieść port 8100.'}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

