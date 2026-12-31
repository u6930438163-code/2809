import {
  AlertTriangle,
  Check,
  Copy,
  Cpu,
  GitBranch,
  HardDrive,
  Link2,
  Lock,
  Monitor,
  Network,
  RefreshCw,
  Server,
  ShieldAlert,
  Terminal,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import type { EbonHawk28ResourcePlan } from '../../server/resourcePlanner';
import type { SubagentStatusSnapshot } from '../../server/subagentBridge';
import type { VesselBridgeMode, VesselBridgeStatus } from '../../server/vesselBridge';
import type { Audit2809Report, InfrastructureProfile, Priorytet0Verification } from '../lib/types';
import { StatusBadge } from './StatusBadge';

interface Alex1AuditPanelProps {
  audit: Audit2809Report | null;
  infra: InfrastructureProfile | null;
  verification: Priorytet0Verification | null;
  resourcePlan: EbonHawk28ResourcePlan | null;
  subagentStatus: SubagentStatusSnapshot | null;
  vesselBridge: VesselBridgeStatus | null;
  testingBridge: boolean;
  loading: boolean;
  onTestBridge: () => void;
  onChangeBridgeMode: (mode: VesselBridgeMode) => void;
  onRefreshAudit: () => void;
  onNavigateTab: (tab: 'mcp' | 'verification' | 'terminal') => void;
}

const CLASSIFICATION_STYLES: Record<string, { label: string; className: string }> = {
  SOFTWARE_SIMULATION: {
    label: 'SYMULACJA W PAMIĘCI (2809)',
    className: 'border-amber-700/70 bg-amber-950/40 text-amber-300',
  },
  REAL_INTEGRATION_UNCONFIGURED: {
    label: 'INTEGRACJA RZECZYWISTA · BRAK SEKRETÓW',
    className: 'border-cyan-800/70 bg-cyan-950/30 text-cyan-300',
  },
  REAL_ACTIVE: {
    label: 'RZECZYWISTA · AKTYWNA',
    className: 'border-emerald-700/70 bg-emerald-950/40 text-emerald-300',
  },
  ENV_LIMITATION: {
    label: 'OGRANICZENIE SANDBOXA',
    className: 'border-rose-700/70 bg-rose-950/40 text-rose-300',
  },
};

export function Alex1AuditPanel({
  audit,
  infra,
  verification,
  resourcePlan,
  subagentStatus,
  vesselBridge,
  testingBridge,
  loading,
  onTestBridge,
  onChangeBridgeMode,
  onRefreshAudit,
  onNavigateTab,
}: Alex1AuditPanelProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);
  const configuredSecrets = (audit?.secrets ?? []).filter((s) => s.configured);
  const missingSecrets = (audit?.secrets ?? []).filter((s) => !s.configured);
  const hybridSetupCmd = 'sudo bash deploy/setup-ebon-hawk-28-ssh-mcp-hybrid.sh';

  const copyHybridCmd = () => {
    navigator.clipboard?.writeText(hybridSetupCmd).catch(() => {});
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Live SSH · MCP · Hybrid SSH+MCP Bridge Control Deck */}
      <section className="border border-cyan-800/70 bg-[#0d1118] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-cyan-400">
              MOST POŁĄCZEŃ · SSH · MCP JSON-RPC 2.0 · HYBRYDA SSH+MCP
            </div>
            <h2 className="font-display text-xl font-bold text-white mt-1">
              Konfiguracja Połączenia SSH, MCP i Hybrydy z {vesselBridge?.targetHost || 'ebon_hawk_28'}
            </h2>
            <p className="text-xs text-slate-400 mt-1 max-w-3xl">
              Hybryda automatycznie łączy bezpośredni JSON-RPC 2.0 MCP z kanałem SSH (w tym szyfrowany tunel{' '}
              <span className="font-mono text-cyan-300">SSH→127.0.0.1:{vesselBridge?.hybrid.remoteMcpPort || 3000}/api/mcp</span>{' '}
              oraz failover). Wszystkie klucze pozostają wyłącznie w AI Studio Secrets po stronie serwera.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span
              className={`px-2.5 py-1 border font-mono text-[11px] font-semibold ${
                vesselBridge?.allOperational
                  ? 'border-emerald-700 bg-emerald-950/40 text-emerald-300'
                  : vesselBridge?.effectiveState === 'UNREACHABLE'
                  ? 'border-rose-700 bg-rose-950/40 text-rose-300'
                  : 'border-amber-700 bg-amber-950/30 text-amber-300'
              }`}
            >
              {vesselBridge?.effectiveState || 'BRAK ODCZYTU'}
            </span>
            <button
              type="button"
              onClick={onTestBridge}
              disabled={testingBridge}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testingBridge ? 'animate-spin' : ''}`} />
              <span>{testingBridge ? 'Testowanie...' : 'Testuj SSH + MCP + Hybrydę'}</span>
            </button>
          </div>
        </div>

        {/* Bridge Mode Selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0a0e16] border border-slate-800 px-4 py-3">
          <div className="text-xs text-slate-300">
            <span className="font-mono text-cyan-300 mr-2">AKTYWNY TRYB MOSTU:</span>
            <span>{vesselBridge?.hybrid.routingPolicy || 'Hybryda SSH + MCP (Dual-Active lub tunel SSH→MCP)'}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0" role="group" aria-label="Tryb połączenia ze statkiem">
            {(
              [
                { id: 'hybrid', label: 'Hybryda SSH+MCP' },
                { id: 'ssh', label: 'Tylko SSH' },
                { id: 'mcp', label: 'Tylko MCP' },
              ] as const
            ).map((opt) => {
              const active = vesselBridge?.preferredMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={testingBridge}
                  aria-pressed={active}
                  onClick={() => onChangeBridgeMode(opt.id)}
                  className={`px-3 py-1.5 text-xs font-mono border cursor-pointer transition-colors disabled:opacity-50 ${
                    active
                      ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200 font-semibold'
                      : 'border-slate-700 bg-[#0d1118] text-slate-400 hover:text-white hover:border-slate-500'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 3 Live Channel Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div
            className={`border p-4 space-y-2 ${
              vesselBridge?.ssh.connected
                ? 'border-emerald-700/70 bg-emerald-950/15'
                : 'border-slate-800 bg-[#0a0e16]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-mono">
              <span className="flex items-center gap-1.5 text-cyan-300">
                <Terminal className="w-3.5 h-3.5" />
                <span>KANAŁ 1 · SSH DIRECT</span>
              </span>
              <span className={vesselBridge?.ssh.connected ? 'text-emerald-400 font-semibold' : 'text-amber-300'}>
                {vesselBridge?.ssh.connected
                  ? `ONLINE · ${vesselBridge.ssh.latencyMs ?? '—'} ${vesselBridge.ssh.latencyMs === null?'':'ms'}`
                  : vesselBridge?.ssh.configured
                  ? 'NIEOSIĄGALNY'
                  : 'OCZEKUJE'}
              </span>
            </div>
            <div className="text-xs font-mono text-slate-200 truncate">
              {vesselBridge?.ssh.endpoint || 'Brak odczytu adresu SSH'}
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {vesselBridge?.ssh.detail || 'Oczekuje na poświadczenia SSH w AI Studio Secrets.'}
            </p>
          </div>

          <div
            className={`border p-4 space-y-2 ${
              vesselBridge?.mcp.connected
                ? 'border-emerald-700/70 bg-emerald-950/15'
                : 'border-slate-800 bg-[#0a0e16]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-mono">
              <span className="flex items-center gap-1.5 text-cyan-300">
                <Link2 className="w-3.5 h-3.5" />
                <span>KANAŁ 2 · MCP JSON-RPC 2.0</span>
              </span>
              <span className={vesselBridge?.mcp.connected ? 'text-emerald-400 font-semibold' : 'text-amber-300'}>
                {vesselBridge?.mcp.connected
                  ? `ONLINE (${vesselBridge.mcp.transport === 'ssh_tunnel' ? 'TUNEL SSH' : 'DIRECT'}) · ${vesselBridge.mcp.toolsCount} narz.`
                  : vesselBridge?.mcp.configured
                  ? 'NIEOSIĄGALNY'
                  : 'OCZEKUJE'}
              </span>
            </div>
            <div className="text-xs font-mono text-slate-200 truncate">
              {vesselBridge?.mcp.endpoint || 'Brak odczytu adresu MCP'}
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {vesselBridge?.mcp.detail || 'Obsługuje bezpośredni endpoint MCP oraz tunelowany JSON-RPC przez SSH.'}
            </p>
          </div>

          <div
            className={`border p-4 space-y-2 ${
              vesselBridge?.hybrid.active
                ? 'border-emerald-700/70 bg-emerald-950/15'
                : 'border-slate-800 bg-[#0a0e16]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs font-mono">
              <span className="flex items-center gap-1.5 text-cyan-300">
                <Zap className="w-3.5 h-3.5" />
                <span>KANAŁ 3 · HYBRYDA SSH+MCP</span>
              </span>
              <span className={vesselBridge?.hybrid.active ? 'text-emerald-400 font-semibold' : 'text-cyan-300'}>
                {vesselBridge?.hybrid.active ? 'AKTYWNA' : vesselBridge?'NIEAKTYWNA':'BRAK ODCZYTU'}
              </span>
            </div>
            <div className="text-xs font-mono text-slate-200">
              {vesselBridge?.effectiveState === 'HYBRID_DUAL_ACTIVE'
                ? 'Dual-Active (HTTPS MCP + SSH + Failover)'
                : vesselBridge?.effectiveState === 'HYBRID_SSH_TUNNEL_MCP'
                ? `Tunel SSH→MCP (127.0.0.1:${vesselBridge.hybrid.remoteMcpPort})`
                : 'Auto: Dual-Active lub Tunel SSH→MCP'}
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {vesselBridge?.hybrid.failoverPolicy ||
                'Automatyczny failover między bezpośrednim MCP a szyfrowanym tunelem SSH→MCP.'}
            </p>
          </div>
        </div>

        {/* One-Step Activation Strip (auto-hides once bridge is live!) */}
        {!vesselBridge?.allOperational && (
          <div className="border border-amber-800/60 bg-amber-950/15 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-1 min-w-0">
              <div className="font-mono text-[11px] text-amber-300 font-semibold">
                AKTYWACJA POŁĄCZENIA ZE STATKIEM (PO DODANIU SEKRETÓW OSTRZEŻENIA ZNIKAJĄ AUTOMATYCZNIE)
              </div>
              <p className="text-slate-300">
                1) Uruchom na <span className="font-mono text-cyan-300">ebon_hawk_28</span>:{' '}
                <code className="px-1.5 py-0.5 bg-[#0a0e16] border border-slate-700 text-cyan-200">
                  {hybridSetupCmd}
                </code>{' '}
                · 2) Wklej wygenerowane zmienne ({(vesselBridge?.missingMinimalSecrets || ['EBON_HAWK_28_HOST', 'EBON_HAWK_28_SSH_USER', 'EBON_HAWK_28_SSH_PRIVATE_KEY']).join(', ')}, opcjonalnie EBON_HAWK_28_MCP_URL + EBON_HAWK_28_MCP_TOKEN) w{' '}
                <span className="text-white font-medium">AI Studio → Settings → Secrets</span> i kliknij{' '}
                <span className="text-cyan-300">Testuj SSH + MCP + Hybrydę</span>.
              </p>
            </div>
            <button
              type="button"
              onClick={copyHybridCmd}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-cyan-700 bg-cyan-950/40 text-cyan-200 hover:border-cyan-400 cursor-pointer shrink-0"
            >
              {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedCmd ? 'Skopiowano komendę' : 'Kopiuj komendę'}</span>
            </button>
          </div>
        )}
      </section>

      {/* Top Hero Strip: Real Host vs Legacy Alex_1 Simulation Verdict */}
      <section className="border border-slate-800 bg-[#0d1118] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-cyan-400">
              Audyt Kryminalistyczny SYSTEM 2809 → SYSTEM 2810
            </div>
            <h2 className="font-display text-xl font-bold text-white mt-1">
              Statek ebon_hawk_28 i Weryfikacja Zewnętrznej Infrastruktury
            </h2>
            <p className="text-xs text-slate-400 mt-1 max-w-3xl">
              Porównanie historycznego kodu z repozytorium{' '}
              <span className="font-mono text-cyan-300">u6930438163-code/2809</span> z bieżącą konfiguracją
              docelowego statku <span className="font-mono text-cyan-300">ebon_hawk_28</span> bez symulowania parametrów sieciowych i sprzętowych.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {verification && <StatusBadge status={verification.EBON_HAWK_28_CONNECTION_STATUS} />}
            <button
              type="button"
              onClick={onRefreshAudit}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-cyan-700/70 bg-cyan-950/30 text-cyan-200 hover:border-cyan-400 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Ponów audyt</span>
            </button>
          </div>
        </div>

        {/* Verdict Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="border border-amber-800/60 bg-amber-950/20 p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-mono text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>WERDYKT O ALEX_1 W 2809</span>
            </div>
            <div className="text-sm font-semibold text-white">Symulacja programowa w pamięci RAM</div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Poprzednie przyciski <code className="text-cyan-300">Połącz Alex_1</code> i{' '}
              <code className="text-cyan-300">Mostek Alex_1</code> przełączały pola w pamięci Node.js (
              <code className="text-amber-200">latencyMs=0.7</code>, fikcyjne PID systemd, brak SSH/VPN).
            </p>
          </div>

          <div className="border border-slate-800 bg-[#0a0e16] p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-mono text-cyan-300">
              <Server className="w-4 h-4 shrink-0" />
              <span>BIEŻĄCE ŚRODOWISKO WYKONAWCZE</span>
            </div>
            <div className="text-sm font-semibold text-white">
              {infra?.osName || 'Brak odczytu systemu'} · {infra?.environmentClass || 'brak pomiaru'}
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Jądro: <span className="font-mono text-slate-200">{infra?.kernel?.split(' ').slice(0, 3).join(' ') || 'brak odczytu'}</span>{' '}
              · systemd: <span className="font-mono text-rose-300">{infra?infra.systemdAvailable?'TAK':'NIE':'BRAK ODCZYTU'}</span> · dysk
              trwały: <span className="font-mono text-rose-300">{infra?infra.persistentStorage?'TAK':'NIE (efemeryczny)':'BRAK ODCZYTU'}</span>.
            </p>
          </div>

          <div className="border border-slate-800 bg-[#0a0e16] p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-mono text-cyan-300">
              <Network className="w-4 h-4 shrink-0" />
              <span>ZEWNĘTRZNA VM I WIREGUARD</span>
            </div>
            <div className="text-sm font-semibold text-white">
              {audit?.externalVmExists ? 'Skonfigurowano SSH ebon_hawk_28' : 'Brak poświadczeń ebon_hawk_28 w Secrets'}
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Interfejsy: <span className="font-mono text-slate-200">{audit?.networkInterfaces?.join(', ') || 'lo, eth1, eth2'}</span> ·
              WireGuard/TUN:{' '}
              <span className="font-mono text-amber-300">
                {audit?.wireguardInterfacesDetected?.length ? audit.wireguardInterfacesDetected.join(', ') : 'BRAK'}
              </span>
            </p>
          </div>
        </div>
      </section>

      {/* Dynamic CPU/GPU/RAM Allocation & 16K 120Hz Graphics Orchestrator */}
      {resourcePlan && (
        <section className="border border-cyan-900/60 bg-[#0d1118] p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800">
            <div>
              <div className="font-mono text-[11px] uppercase tracking-[0.2em] text-cyan-400">
                HOSTING EBON_HAWK_28 · CGROUPS V2 ({resourcePlan.cgroupSlice}) · GRAFIKA 16K 120HZ
              </div>
              <h3 className="font-display text-lg font-bold text-white mt-1">
                Dynamiczna Alokacja Zasobów CPU / GPU / RAM i Profil 16K 120FPS / 120Hz
              </h3>
              <p className="text-xs text-slate-400 mt-1 max-w-3xl">
                {resourcePlan.graphics.reason}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <span
                className={`px-2.5 py-1 border font-mono text-[11px] ${
                  resourcePlan.hostingStatus === 'HOSTED_ON_EBON_HAWK_28'
                    ? 'border-emerald-700 bg-emerald-950/40 text-emerald-300'
                    : resourcePlan.hostingStatus === 'SSH_READY_FOR_CUTOVER'
                    ? 'border-cyan-700 bg-cyan-950/40 text-cyan-300'
                    : 'border-amber-700 bg-amber-950/30 text-amber-300'
                }`}
              >
                {resourcePlan.hostingStatus === 'HOSTED_ON_EBON_HAWK_28'
                  ? 'HOSTING AKTYWNY NA EBON_HAWK_28'
                  : resourcePlan.hostingStatus === 'SSH_READY_FOR_CUTOVER'
                  ? 'SSH GOTOWE DO PRZEŁĄCZENIA HOSTINGU'
                  : 'SANDBOX AI STUDIO · WYMAGANE POŚWIADCZENIA EBON_HAWK_28'}
              </span>
              <button
                type="button"
                onClick={() => onNavigateTab('mcp')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer"
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>Skrypty migracji i 16K 120Hz</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="border border-slate-800 bg-[#0a0e16] p-4 space-y-1">
              <div className="font-mono text-[11px] text-cyan-300">WYKRYTE ZASOBY HOSTA</div>
              <div className="text-sm font-semibold text-white tabular-nums">
                {resourcePlan.hardware.cpuCores} vCPU · {resourcePlan.hardware.ramTotalGb} GB RAM
              </div>
              <div className="text-xs text-slate-300 font-mono">
                GPU:{' '}
                {resourcePlan.hardware.gpuCount > 0
                  ? `${resourcePlan.hardware.gpuCount}x ${resourcePlan.hardware.gpuModel} (${resourcePlan.hardware.vramTotalGb} GB VRAM)`
                  : '0 GPU (brak w kontenerze sandbox)'}
              </div>
              <div className="text-[11px] text-slate-400">
                Rezerwa bezpieczeństwa OS: {resourcePlan.osReserve.cpuCores} vCPU · {resourcePlan.osReserve.ramGb} GB RAM
              </div>
            </div>

            <div className="border border-slate-800 bg-[#0a0e16] p-4 space-y-1">
              <div className="font-mono text-[11px] text-cyan-300">WYNEGOCJOWANY PROFIL GRAFICZNY</div>
              <div className="text-sm font-semibold text-white tabular-nums">
                {resourcePlan.graphics.negotiatedResolution} @ {resourcePlan.graphics.negotiatedRefreshHz}Hz /{' '}
                {resourcePlan.graphics.negotiatedFps}FPS
              </div>
              <div className="text-xs text-slate-300 font-mono">
                Cel: {resourcePlan.graphics.requestedResolution} @ 120Hz · Enkoder: {resourcePlan.graphics.activeEncoder}
              </div>
              <div className="text-[11px] text-slate-400">{resourcePlan.graphics.colorFormat}</div>
            </div>

            <div className="border border-slate-800 bg-[#0a0e16] p-4 space-y-1">
              <div className="font-mono text-[11px] text-cyan-300">DYNAMICZNY GOVERNOR SYSTEMD</div>
              <div className="text-sm font-semibold text-white tabular-nums">
                Interwał równoważenia: co {resourcePlan.governorIntervalSec}s
              </div>
              <div className="text-xs text-slate-300">
                Skrypty: <code className="text-cyan-300">migrate-host-to-ebon-hawk-28.sh</code>,{' '}
                <code className="text-cyan-300">ebon-hawk-28-dynamic-resources.sh</code>,{' '}
                <code className="text-cyan-300">ebon-hawk-28-16k-120hz.sh</code>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#0a0e16] border-b border-slate-800 text-slate-400 font-mono">
                  <th className="py-2 px-3">Usługa w {resourcePlan.cgroupSlice}</th>
                  <th className="py-2 px-3">Rola</th>
                  <th className="py-2 px-3">CPU Weight / Quota</th>
                  <th className="py-2 px-3">RAM High / Max</th>
                  <th className="py-2 px-3">Budżet GPU VRAM</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 font-mono">
                {resourcePlan.slices.map((sl) => (
                  <tr key={sl.service} className="hover:bg-slate-900/40">
                    <td className="py-2.5 px-3 text-cyan-300 whitespace-nowrap">{sl.service}</td>
                    <td className="py-2.5 px-3 font-sans text-slate-300">{sl.role}</td>
                    <td className="py-2.5 px-3 text-slate-200 tabular-nums whitespace-nowrap">
                      W={sl.cpuWeight} · max {sl.cpuQuotaPercent}%
                    </td>
                    <td className="py-2.5 px-3 text-slate-200 tabular-nums whitespace-nowrap">
                      {sl.memoryHighGb} GB / {sl.memoryMaxGb} GB
                    </td>
                    <td className="py-2.5 px-3 text-slate-200 tabular-nums whitespace-nowrap">
                      {sl.gpuVramBudgetGb > 0
                        ? `${sl.gpuVramBudgetGb} GB (${Math.round(sl.gpuMemoryFraction * 100)}%)`
                        : 'CPU / brak GPU'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {subagentStatus?.sovereignty && (
            <div className="border border-emerald-800/60 bg-emerald-950/15 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-2 font-mono text-[11px] text-emerald-300">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    SUWERENNOŚĆ SUBAGENTA ({subagentStatus.sovereignty.mode}) · WYKLUCZONY Z GITHUB
                  </span>
                </div>
                <p className="text-slate-300 leading-relaxed">
                  {subagentStatus.sovereignty.note}
                </p>
              </div>
              <div className="font-mono text-[11px] text-slate-300 space-y-0.5 shrink-0">
                <div>
                  Repozytorium Git:{' '}
                  <span className="text-emerald-400 font-semibold">
                    {subagentStatus.sovereignty.removedFromGitRepo ? 'USUNIĘTY Z REPO' : 'WYMAGA USUNIĘCIA'}
                  </span>
                </div>
                <div>
                  GitHub Auto-Sync:{' '}
                  <span className="text-emerald-400 font-semibold">ZABLOKOWANY (private/ &amp; *bastillaMitek*)</span>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Forensic Breakdown Table */}
      <section className="border border-slate-800 bg-[#0d1118] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-white">
              Szczegółowa mapa modułów 2809 → 2810 (dowody w kodzie)
            </h3>
            <p className="text-xs text-slate-400">
              Dokładne pliki i funkcje odpowiedzialne za symulację oraz rzeczywiste integracje sieciowe.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-mono">
            <GitBranch className="w-3.5 h-3.5 text-cyan-400" />
            <span className="text-slate-300">
              GitHub 2809:{' '}
              {audit?.github2809Reachable === true
                ? 'PUBLICZNE / DOSTĘPNE'
                : audit?.github2809Reachable === false
                ? 'NIEDOSTĘPNE'
                : 'SPRAWDZANIE...'}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-800">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#0a0e16] border-b border-slate-800 text-slate-400 font-mono">
                <th className="py-2.5 px-3">Komponent</th>
                <th className="py-2.5 px-3">Klasyfikacja</th>
                <th className="py-2.5 px-3">Pliki i funkcje w 2809</th>
                <th className="py-2.5 px-3">Mechanizm w 2809</th>
                <th className="py-2.5 px-3">Stan obecny 2810</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {(audit?.findings ?? []).map((item) => {
                const badge = CLASSIFICATION_STYLES[item.classification] || CLASSIFICATION_STYLES.ENV_LIMITATION;
                return (
                  <tr key={item.component} className="align-top hover:bg-slate-900/40">
                    <td className="py-3 px-3 font-medium text-slate-100 whitespace-nowrap">{item.component}</td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className={`inline-block px-2 py-0.5 border font-mono text-[10px] ${badge.className}`}>
                        {badge.label}
                      </span>
                    </td>
                    <td className="py-3 px-3 font-mono text-[11px] text-cyan-300 max-w-xs">{item.legacy2809Source}</td>
                    <td className="py-3 px-3 text-slate-300 max-w-sm leading-relaxed">{item.legacyBehavior}</td>
                    <td className="py-3 px-3 text-slate-200 max-w-sm leading-relaxed">{item.current2810Status}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Secrets Inventory (presence only, NEVER values) */}
      <section className="border border-slate-800 bg-[#0d1118] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-cyan-400" />
            <h3 className="font-display text-base font-bold text-white">
              Dostępność Secrets po stronie serwera ({configuredSecrets.length} ustawionych · {missingSecrets.length} brakujących)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('verification')}
            className="px-3 py-1.5 text-xs font-mono border border-cyan-800 text-cyan-300 hover:border-cyan-400 cursor-pointer"
          >
            Otwórz zakładkę Weryfikacja i Stan →
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {(audit?.secrets ?? []).map((sec) => (
            <div
              key={sec.name}
              className={`border p-3 text-xs ${
                sec.configured
                  ? 'border-emerald-800/60 bg-emerald-950/15'
                  : 'border-slate-800 bg-[#0a0e16]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-mono">
                <span className="text-slate-100 truncate">{sec.name}</span>
                <span className={sec.configured ? 'text-emerald-400 font-semibold' : 'text-amber-400'}>
                  {sec.configured ? 'SET' : 'MISSING'}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1">{sec.requiredFor}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Free 24/7 Debian 13 VM Options (No Additional Cost) */}
      <section className="border border-slate-800 bg-[#0d1118] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-cyan-400" />
              <h3 className="font-display text-base font-bold text-white">
                Dostępne możliwości uruchomienia pełnego Debian 13 Trixie 24/7 bez dodatkowych opłat
              </h3>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Z kontenera Cloud Run gVisor nie da się uruchomić jądra KVM/VM ani aktywować płatnego hostingu. Poniżej znajdują się realne opcje 0 PLN/USD kompatybilne z przygotowanym pakietem wdrożeniowym.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('mcp')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer"
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Pobierz pakiet deploy/ (install.sh)</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {(audit?.freeDebianOptions ?? []).map((opt) => (
            <div key={opt.id} className="border border-slate-800 bg-[#0a0e16] p-4 space-y-2 text-xs">
              <div className="font-semibold text-cyan-300">{opt.name}</div>
              <div className="font-mono text-[11px] text-emerald-400">{opt.cost}</div>
              <div className="text-slate-200">{opt.specs}</div>
              <div className="text-slate-400">{opt.persistence}</div>
              <p className="text-slate-400 leading-relaxed pt-1 border-t border-slate-800/70">{opt.notes}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
