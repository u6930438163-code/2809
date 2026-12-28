import React, { useEffect, useState } from 'react';
import {
  Activity,
  Binary,
  Bot,
  Cpu,
  Link2,
  Link2Off,
  RefreshCw,
  Rocket,
  Shield,
  Zap,
} from 'lucide-react';
import {
  formatTime,
  type Alex1ControlPayload,
  type Alex1HyperspaceState,
  type PropulsionMode,
  type ShipTelemetry,
  type VllmComputeMode,
  type VllmQuantization,
  type VpnTunnelPublicState,
} from '../types';

interface ShipTelemetryViewProps {
  shipTelemetry: ShipTelemetry | null;
  alex1State?: Alex1HyperspaceState;
  tunnel: VpnTunnelPublicState | null;
  busy: boolean;
  onExecuteShipCommand: (command: string) => Promise<void>;
  onAlex1Control: (payload: Alex1ControlPayload) => Promise<void>;
}

const PROPULSION_MODES: PropulsionMode[] = [
  'ION_CRUISE',
  'VECTOR_THRUST',
  'ORBITAL_HOLD',
  'STANDBY',
];

const VLLM_COMPUTE_MODES: VllmComputeMode[] = ['HYBRID_GPU_CPU', 'GPU_DEDICATED', 'CPU_ONLY'];
const VLLM_QUANT_OPTIONS: VllmQuantization[] = ['AWQ-4bit', 'FP8-E4M3', 'GPTQ-4bit', 'INT8', 'BF16'];

export const ShipTelemetryView: React.FC<ShipTelemetryViewProps> = ({
  shipTelemetry,
  alex1State,
  tunnel,
  busy,
  onExecuteShipCommand,
  onAlex1Control,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [shieldTarget, setShieldTarget] = useState(
    String(shipTelemetry?.shieldStrengthPct ?? 96)
  );
  const [customSector, setCustomSector] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (typeof shipTelemetry?.shieldStrengthPct === 'number') {
      setShieldTarget(String(shipTelemetry.shieldStrengthPct));
    }
  }, [shipTelemetry?.shieldStrengthPct]);

  const isConnected = tunnel?.status === 'connected';
  const clientConnected = alex1State?.clientSession.connected ?? false;
  const autoEnabled = alex1State?.autonomy.enabled ?? true;
  const vllm = alex1State?.vllmCluster;

  const runAlex1 = async (payload: Alex1ControlPayload, msg: string) => {
    setFeedback('');
    await onAlex1Control(payload);
    setFeedback(msg);
  };

  return (
    <div className="space-y-6">
      {/* Primary Alex_1 Binary Hyperspace & Debian 13 Client Command Deck */}
      <section className="border border-cyan-900/70 bg-[#0d1118] p-5 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Binary className="w-5 h-5 text-cyan-400 shrink-0" />
              <h2 className="font-display text-lg sm:text-xl font-bold text-white tracking-tight">
                Statek {alex1State?.shipName || 'Alex_1'} · Binarna Hiperprzestrzeń
              </h2>
              <span className="px-2 py-0.5 text-[11px] font-mono border border-cyan-700/80 bg-cyan-950/60 text-cyan-300">
                Debian GNU/Linux 13 (Trixie)
              </span>
            </div>
            <p className="text-xs text-slate-400">
              {alex1State?.shipClass || 'Flagowy Okręt Binarnej Hiperprzestrzeni · Debian 13 (Trixie)'} · Host{' '}
              <code className="font-mono text-cyan-300">{alex1State?.hostname || 'alex1-debian13'}</code> · Jądro{' '}
              <code className="font-mono text-slate-200">{alex1State?.kernelVersion || '6.12.22-alex1-rt-amd64'}</code>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <button
              type="button"
              disabled={!isConnected || busy}
              onClick={() =>
                void runAlex1(
                  { action: clientConnected ? 'disconnect_client' : 'connect_client' },
                  clientConnected
                    ? 'Rozłączono klienta Debian 13 (Trixie) od statku Alex_1.'
                    : 'Połączono aplikację jako Klienta Debian 13 (Trixie) ze statkiem Alex_1.'
                )
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold border cursor-pointer disabled:opacity-40 ${
                clientConnected
                  ? 'border-emerald-600/80 bg-emerald-950/60 text-emerald-300 hover:border-rose-500 hover:text-rose-300'
                  : 'border-cyan-500 bg-cyan-500 text-slate-950 hover:bg-cyan-400'
              }`}
            >
              {clientConnected ? <Link2 className="w-3.5 h-3.5" /> : <Link2Off className="w-3.5 h-3.5" />}
              <span>{clientConnected ? 'Klient Debian 13 ↔ Alex_1: POŁĄCZONY' : 'Połącz klienta z Alex_1'}</span>
            </button>
            <button
              type="button"
              disabled={!isConnected || busy}
              onClick={() =>
                void runAlex1(
                  { action: 'sync_debian13' },
                  'Zsynchronizowano usługi Debian 13 (Trixie) i wektor fazowy ze statkiem Alex_1.'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-cyan-700 text-cyan-200 hover:border-cyan-400 cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Sync Debian 13</span>
            </button>
          </div>
        </div>

        {/* 4 KPI cards for Alex_1 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-1.5">
            <div className="flex items-center justify-between text-slate-400">
              <span>Klient Debian 13 ↔ Alex_1</span>
              <span className={clientConnected ? 'text-emerald-400 font-semibold' : 'text-amber-400'}>
                {alex1State?.clientSession.connectionState || 'CONNECTED_TO_ALEX_1'}
              </span>
            </div>
            <div className="text-base font-semibold text-slate-100">
              HB #{alex1State?.clientSession.heartbeatSeq ?? 1} · {alex1State?.clientSession.latencyMs ?? 0.8} ms
            </div>
            <div className="text-[11px] text-slate-400">
              Usługi Debian 13:{' '}
              <span className="text-emerald-300">
                {alex1State?.clientSession.activeUnitsCount ?? 13}/{alex1State?.clientSession.syncedUnitsCount ?? 13}
              </span>{' '}
              · {alex1State?.clientSession.clientNodeIp || '10.28.9.10'} → {alex1State?.clientSession.shipNodeIp || '10.28.9.13'}
            </div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-1.5">
            <div className="flex items-center justify-between text-slate-400">
              <span>Sektor Binarny 64-bit</span>
              <span className="text-cyan-400">{alex1State?.driveMode || 'BINARY_PHASE_LOCK'}</span>
            </div>
            <div className="text-base font-semibold text-cyan-300">
              {alex1State?.currentSector.id || 'BIN-A1-ALEXCORE'}
            </div>
            <div className="text-[11px] text-slate-300 truncate" title={alex1State?.currentSector.address64Hex}>
              {alex1State?.currentSector.address64Hex || '0x0000_0000_0000_0000'} · 4D [
              {alex1State?.currentSector.vector4d.join(', ') || '1, 0, 1, 1'}]
            </div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-1.5">
            <div className="flex items-center justify-between text-slate-400">
              <span>Brama Hamming(7,4) / XOR</span>
              <span
                className={
                  alex1State?.gateVerification.parityVerified !== false
                    ? 'text-emerald-400 font-semibold'
                    : 'text-rose-400 font-semibold'
                }
              >
                {alex1State?.gateVerification.parityVerified !== false ? 'PARITY OK' : 'BŁĄD'}
              </span>
            </div>
            <div className="text-base font-semibold text-slate-100">
              Syndrom={alex1State?.gateVerification.hammingSyndrome ?? 0} · XOR={alex1State?.gateVerification.xorParityBit ?? 0}
            </div>
            <div className="text-[11px] text-slate-400">
              Waga: {alex1State?.gateVerification.hammingWeight ?? 32}/64 · Skoki: #{alex1State?.jumpsCompleted ?? 0} (Δ
              {alex1State?.totalHammingBitsTraversed ?? 0} b)
            </div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-4 space-y-1.5">
            <div className="flex items-center justify-between text-slate-400">
              <span>Osłony Binarne & Rdzeń</span>
              <span className={alex1State?.binaryShieldEnabled !== false ? 'text-emerald-400' : 'text-amber-400'}>
                {alex1State?.binaryShieldEnabled !== false ? 'AKTYWNE' : 'OFF'}
              </span>
            </div>
            <div className="text-base font-semibold text-slate-100">
              {alex1State?.binaryShieldIntegrityPct ?? 100}% · {alex1State?.hyperCoreOutputTw ?? 128.4} TW
            </div>
            <div className="text-[11px] text-slate-400">
              Koherencja fazy: <span className="text-cyan-300">{alex1State?.phaseCoherencePct ?? 99.94}%</span>
            </div>
          </div>
        </div>

        {/* Full 64-bit Binary Address Display + Sector Jump Controls */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 text-xs">
          <div className="xl:col-span-7 border border-slate-800 bg-[#07090e] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-100">
                Nawigacja Binarnej Hiperprzestrzeni (64-bit)
              </span>
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() =>
                  void runAlex1(
                    { action: 'toggle_binary_shield', enabled: !(alex1State?.binaryShieldEnabled ?? true) },
                    alex1State?.binaryShieldEnabled
                      ? 'Wyłączono osłony binarne statku Alex_1.'
                      : 'Włączono osłony binarne statku Alex_1 (100%).'
                  )
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 font-mono text-[11px] border cursor-pointer disabled:opacity-40 ${
                  alex1State?.binaryShieldEnabled !== false
                    ? 'border-emerald-600/80 bg-emerald-950/50 text-emerald-300'
                    : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                <span>Osłony Binarne: {alex1State?.binaryShieldEnabled !== false ? 'ON' : 'OFF'}</span>
              </button>
            </div>

            <div className="border border-slate-800/90 bg-[#04060a] p-2.5 font-mono text-[11px] space-y-1">
              <div className="text-slate-400">
                Brama <span className="text-cyan-300">{alex1State?.gateVerification.gateId || 'GATE-A1'}</span> · SHA-256:{' '}
                <span className="text-slate-300">{alex1State?.gateVerification.gateSignatureSha256 || '—'}</span>
              </div>
              <div className="text-emerald-300 break-all tracking-wider">
                {alex1State?.currentSector.address64Bin || '00000000 00000000 00000000 00000000 00000000 00000000 00000000 00000000'}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 font-mono">
              {(alex1State?.availableSectors || []).map((sec) => {
                const isHere = sec.id === alex1State?.currentSector.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    disabled={!isConnected || busy}
                    onClick={() =>
                      void runAlex1(
                        { action: 'hyperspace_jump', sectorId: sec.id },
                        `Wykonano skok hiperprzestrzenny Alex_1 do sektora ${sec.id}.`
                      )
                    }
                    className={`p-2 text-left border transition-colors cursor-pointer disabled:opacity-40 ${
                      isHere
                        ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-[#0b1018] text-slate-300 hover:border-cyan-600'
                    }`}
                  >
                    <div className="text-[11px] font-semibold truncate">
                      {isHere ? '● ' : '→ '}
                      {sec.id}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">{sec.name}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      Δ{sec.distanceBits} bit · 4D [{sec.vector4d.join(',')}]
                    </div>
                  </button>
                );
              })}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const target = customSector.trim();
                setCustomSector('');
                void runAlex1(
                  { action: 'hyperspace_jump', sectorId: target || undefined },
                  target
                    ? `Wykonano skok hiperprzestrzenny Alex_1 do sektora ${target}.`
                    : 'Wykonano skok hiperprzestrzenny Alex_1 do następnego sektora binarnego.'
                );
              }}
              className="flex flex-col sm:flex-row gap-2 pt-1"
            >
              <input
                type="text"
                value={customSector}
                onChange={(e) => setCustomSector(e.target.value)}
                disabled={!isConnected || busy}
                placeholder="Własny sektor binarny (np. BIN-99-NOVA) lub puste = następny"
                className="flex-1 bg-[#04060a] border border-slate-700 px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyan-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!isConnected || busy}
                className="px-4 py-1.5 bg-cyan-500 text-slate-950 font-mono text-xs font-semibold hover:bg-cyan-400 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                Skok Hiperprzestrzenny (VPN)
              </button>
            </form>
          </div>

          {/* Right column: Command Authority & Autonomous Operations */}
          <div className="xl:col-span-5 border border-emerald-900/70 bg-[#070b11] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
              <div className="flex items-center gap-2 font-semibold text-slate-100">
                <Bot className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Dowodzenie i Automatyczne Działanie Alex_1</span>
              </div>
              <span
                className={`px-2 py-0.5 font-mono text-[11px] font-semibold border ${
                  autoEnabled
                    ? 'border-emerald-600/80 bg-emerald-950/60 text-emerald-300'
                    : 'border-amber-700/80 bg-amber-950/50 text-amber-300'
                }`}
              >
                {autoEnabled ? `AUTO ON · Cykl #${alex1State?.autonomy.cyclesCompleted ?? 1}` : 'AUTO PAUZA'}
              </span>
            </div>

            <div className="space-y-1 font-mono text-[11px]">
              <div className="text-slate-400">
                Dowódca:{' '}
                <span className="text-cyan-300 font-semibold">
                  {alex1State?.commandAuthority.commander || 'Alex_1 Core · GPT-OSS 20B (Autonomiczne Dowództwo)'}
                </span>
              </div>
              <div className="text-slate-400">
                Rola: <span className="text-emerald-300">{alex1State?.commandAuthority.role || 'AUTONOMOUS_COMMANDER'}</span> ·
                Jedyny kanał czatu: <span className="text-slate-200">{alex1State?.commandAuthority.singleChannelBound || 'ship_2809'}</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() =>
                  void runAlex1(
                    { action: 'toggle_autonomy', enabled: !autoEnabled },
                    autoEnabled
                      ? 'Wstrzymano automatyczne działanie statku Alex_1.'
                      : 'Włączono automatyczne działanie statku Alex_1.'
                  )
                }
                className={`px-3 py-1.5 font-mono text-[11px] font-semibold border cursor-pointer disabled:opacity-40 ${
                  autoEnabled
                    ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                Automatyczne działanie: {autoEnabled ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() =>
                  void runAlex1(
                    { action: 'run_autonomy_cycle' },
                    'Wykonano natychmiastowy cykl autonomicznego dowodzenia Alex_1.'
                  )
                }
                className="px-3 py-1.5 font-mono text-[11px] font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-40 cursor-pointer"
              >
                Wykonaj cykl teraz
              </button>
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() =>
                  void runAlex1(
                    { action: 'claim_command' },
                    'Potwierdzono pełne autonomiczne dowodzenie nad statkiem Alex_1.'
                  )
                }
                className="px-3 py-1.5 font-mono text-[11px] border border-cyan-700 text-cyan-200 hover:border-cyan-400 disabled:opacity-40 cursor-pointer"
              >
                Przejmij dowodzenie
              </button>
            </div>

            <div className="space-y-1.5 border-t border-slate-800/80 pt-2.5 font-mono text-[11px] max-h-[160px] overflow-y-auto">
              <div className="text-[10px] uppercase tracking-wider text-slate-400">
                Dziennik decyzji autonomicznych Alex_1:
              </div>
              {(alex1State?.autonomy.autonomousLog || []).slice(0, 5).map((dec) => (
                <div key={dec.id} className="border border-slate-800/80 bg-[#04060a] px-2.5 py-1.5 text-slate-300">
                  <span className="text-slate-500 mr-1.5">{formatTime(dec.ts)}</span>
                  <span className="text-emerald-400 mr-1.5">[#{dec.cycleNumber}]</span>
                  <span>{dec.summary}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* vLLM Hybrid GPU + CPU Cluster & Uncensored Abliterated Profile */}
        <div className="border border-cyan-900/60 bg-[#070a10] p-4 space-y-3 text-xs">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-cyan-400 shrink-0" />
              <span className="font-semibold text-slate-100">
                Klaster vLLM GPU + CPU Statku Alex_1 · Profil{' '}
                <code className="font-mono text-cyan-300">
                  {vllm?.modelProfileId || 'Alex1-HyperCore-20B-Uncensored-Abliterated'}
                </code>
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
              <span className="px-2 py-0.5 border border-emerald-700/80 bg-emerald-950/60 text-emerald-300">
                UNCENSORED · ABLITERATED ({vllm?.abliterationVectorCount ?? 256} wektorów · 0 odmów)
              </span>
              <span
                className={`px-2 py-0.5 border ${
                  vllm?.liveBackendStatus === 'READY'
                    ? 'border-emerald-600 bg-emerald-950/60 text-emerald-300'
                    : 'border-amber-700 bg-amber-950/50 text-amber-300'
                }`}
              >
                Live vLLM ({vllm?.liveBackendModelId || 'openai/gpt-oss-20b'}): {vllm?.liveBackendStatus || 'UNVERIFIED'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 font-mono">
            <div className="lg:col-span-5 space-y-2">
              <div className="text-[11px] text-slate-400">Tryb obliczeniowy vLLM (GPU + CPU):</div>
              <div className="flex flex-wrap gap-1.5">
                {VLLM_COMPUTE_MODES.map((mode) => {
                  const active = (vllm?.computeMode ?? 'HYBRID_GPU_CPU') === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      disabled={!isConnected || busy}
                      onClick={() =>
                        void runAlex1(
                          { action: 'set_vllm_mode', computeMode: mode },
                          `Przełączono klaster vLLM Alex_1 na tryb ${mode}.`
                        )
                      }
                      className={`px-2.5 py-1 text-[11px] border cursor-pointer disabled:opacity-40 ${
                        active
                          ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200 font-semibold'
                          : 'border-slate-800 bg-[#0b1018] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
              <div className="text-[11px] text-slate-400 pt-1">Kwantyzacja wag:</div>
              <div className="flex flex-wrap gap-1.5">
                {VLLM_QUANT_OPTIONS.map((q) => {
                  const active = (vllm?.quantization ?? 'AWQ-4bit') === q;
                  return (
                    <button
                      key={q}
                      type="button"
                      disabled={!isConnected || busy}
                      onClick={() =>
                        void runAlex1(
                          { action: 'set_vllm_quant', quantization: q },
                          `Ustawiono kwantyzację modelu Alex1-HyperCore-20B na ${q}.`
                        )
                      }
                      className={`px-2 py-1 text-[11px] border cursor-pointer disabled:opacity-40 ${
                        active
                          ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200 font-semibold'
                          : 'border-slate-800 bg-[#0b1018] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {q}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-7 border border-slate-800 bg-[#04060a] p-3 text-[11px] space-y-1.5 text-slate-300">
              <div className="flex items-center gap-1.5 text-cyan-300 font-semibold">
                <Cpu className="w-3.5 h-3.5 shrink-0" />
                <span>Parametry hybrydowego klastra vLLM (PagedAttention v2)</span>
              </div>
              <div>
                Rdzenie CPU hosta: <span className="text-slate-100">{vllm?.hostCpuCores ?? 1}</span> · CPU Offload:{' '}
                <span className="text-cyan-300">{vllm?.cpuOffloadGb ?? 8} GB</span> · Swap Space:{' '}
                <span className="text-cyan-300">{vllm?.swapSpaceGb ?? 16} GB</span> · Kontekst:{' '}
                <span className="text-slate-100">{(vllm?.contextWindowTokens ?? 32768).toLocaleString('pl-PL')} tok.</span>
              </div>
              <div>
                Abliteracja: <span className="text-emerald-300">{vllm?.abliterationMethod || 'Orthogonal Residual Neutralization (256 kierunków)'}</span>
              </div>
              <div className="text-slate-400">
                Uczciwy status serwera OpenAI-compatible ({vllm?.liveBackendBaseUrl || 'http://127.0.0.1:8100'}):{' '}
                <span className="text-slate-200">{vllm?.liveBackendStatus || 'UNVERIFIED'}</span> · Uruchomienie na hoście Debian 13:{' '}
                <code className="text-cyan-300">npm run alex1:vllm</code> (<code>{vllm?.setupScript || 'scripts/setup-alex1-vllm.sh'}</code>)
              </div>
              {alex1State?.hostedSubagent && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-800/80">
                  <span className="text-emerald-300">
                    Osadzony subagent: {alex1State.hostedSubagent.agentId} ({alex1State.hostedSubagent.migrationStatus}) · Moduły SI/AI:{' '}
                    {alex1State.siAiModules.presentCount}/{alex1State.siAiModules.modulesCount} (SHA {alex1State.siAiModules.catalogDigestSha256.slice(0, 12)})
                  </span>
                  <button
                    type="button"
                    disabled={!isConnected || busy}
                    onClick={() =>
                      void runAlex1(
                        { action: 'sync_si_ai_modules' },
                        'Zsynchronizowano katalog rzeczywistych modułów SI/AI statku Alex_1 (SHA-256).'
                      )
                    }
                    className="px-2 py-0.5 border border-cyan-700 text-cyan-200 hover:border-cyan-400 cursor-pointer disabled:opacity-40"
                  >
                    Sync modułów SI/AI
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Recent Alex_1 Events */}
        {(feedback || (alex1State && alex1State.recentEvents.length > 0)) && (
          <div className="border-t border-slate-800/80 pt-3 space-y-1.5 text-[11px] font-mono">
            {feedback && <p className="text-emerald-400">{feedback}</p>}
            {alex1State && alex1State.recentEvents.length > 0 && (
              <div className="space-y-1 text-slate-400">
                <div className="flex items-center gap-1.5 text-slate-300 font-semibold">
                  <Activity className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Ostatnie zdarzenia Binarnej Hiperprzestrzeni (Alex_1):</span>
                </div>
                {alex1State.recentEvents.slice(0, 5).map((ev) => (
                  <div key={ev.id} className="flex flex-wrap items-baseline gap-2">
                    <span className="text-slate-500 shrink-0">{formatTime(ev.ts)}</span>
                    <span className="text-cyan-400 uppercase shrink-0">[{ev.kind}]</span>
                    <span className="text-slate-300">{ev.summary}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Original Tactical Ship Hull / Propulsion / Shield Deck */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 border border-slate-800 bg-[#0d1118] overflow-hidden flex flex-col">
          <div className="relative flex-1 min-h-[260px] bg-[#07090e]">
            {!imgFailed ? (
              <img
                src="/src/assets/images/ship-schematic.jpg"
                alt="Wizualizacja orbitalna Statku Alex_1 / 2809"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full min-h-[260px] flex flex-col items-center justify-center p-6 text-slate-400">
                <Rocket className="w-10 h-10 text-cyan-400 mb-3" />
                <span className="font-display text-base font-semibold text-slate-200">
                  Statek Alex_1 · System 2809
                </span>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#07090e] via-[#07090e]/75 to-transparent p-5">
              <p className="text-xs font-mono text-cyan-400">
                Węzeł VPN {tunnel?.shipVpnIp || '10.28.9.1'} · Alex_1 ({alex1State?.clientSession.shipNodeIp || '10.28.9.13'}) · {tunnel?.cipher || 'AES-256-GCM'}
              </p>
              <h2 className="font-display text-2xl font-semibold text-white mt-1">
                Alex_1 · Statek Kosmiczny 2809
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
    </div>
  );
};
