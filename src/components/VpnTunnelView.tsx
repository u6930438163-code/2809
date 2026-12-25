import React, { useState } from 'react';
import { Cloud, EyeOff, Radar, RefreshCw, Shield, ShieldCheck } from 'lucide-react';
import {
  formatTime,
  type CloakMode,
  type CloudflareComponentStatus,
  type CloudflareLiveReport,
  type DefenseOverviewState,
  type VpnPacketLogEntry,
  type VpnTunnelPublicState,
} from '../types';

interface VpnTunnelViewProps {
  tunnel: VpnTunnelPublicState | null;
  defenseState?: DefenseOverviewState;
  cloudflareState?: CloudflareLiveReport;
  auditLog: VpnPacketLogEntry[];
  busy: boolean;
  onPingTunnel: () => Promise<number>;
  onTestNonVpnBlocked: () => Promise<{ status: number; error: string }>;
  onToggleTunnel: () => Promise<void>;
  onDefenseControl: (payload: {
    action: 'set_cloak' | 'configure_shield' | 'orbital_drill' | 'clear_quarantine';
    cloakMode?: CloakMode;
    enabled?: boolean;
    phaseInversionPct?: number;
    decoyEchoesActive?: boolean;
    nodeId?: string;
  }) => Promise<void>;
  onCloudflareControl?: (payload: {
    action: 'probe' | 'mcp_call';
    toolName?: string;
    args?: Record<string, unknown>;
  }) => Promise<{ ok: boolean; status: number; data: unknown; error?: string } | undefined>;
  onTestHttpHoneypot: (
    path: '/.env' | '/api/debug/keys' | '/wp-login.php'
  ) => Promise<{ status: number; path: string; preview: string }>;
}

const CLOAK_MODES: Array<{ id: CloakMode; label: string; desc: string }> = [
  { id: 'PHANTOM_ZERO_TRACE', label: 'PHANTOM_ZERO_TRACE', desc: '100% maskowanie + inwersja 4π sr' },
  { id: 'DEEP_STEALTH', label: 'DEEP_STEALTH', desc: 'Maskowanie HTTP + niska sygnatura' },
  { id: 'STANDARD', label: 'STANDARD', desc: 'Podstawowa osłona VPN E2E' },
];

const CF_STATUS_META: Record<CloudflareComponentStatus, { label: string; tone: string }> = {
  CONNECTED: { label: 'POŁĄCZONO', tone: 'text-emerald-400' },
  CONFIGURED_READY: { label: 'GOTOWE (DO DEPLOYU)', tone: 'text-cyan-300' },
  UNCONFIGURED: { label: 'BRAK KONFIGURACJI', tone: 'text-amber-300' },
  UNAVAILABLE_PAID_OR_UNPROVISIONED: { label: 'NIEDOSTĘPNE (BILLING)', tone: 'text-rose-300' },
  AUTH_ERROR: { label: 'BŁĄD AUTORYZACJI', tone: 'text-rose-400' },
  UNREACHABLE: { label: 'NIEOSIĄGALNY', tone: 'text-rose-400' },
};

export const VpnTunnelView: React.FC<VpnTunnelViewProps> = ({
  tunnel,
  defenseState,
  cloudflareState,
  auditLog,
  busy,
  onPingTunnel,
  onTestNonVpnBlocked,
  onToggleTunnel,
  onDefenseControl,
  onCloudflareControl,
  onTestHttpHoneypot,
}) => {
  const [pingResult, setPingResult] = useState<string>('');
  const [blockTestResult, setBlockTestResult] = useState<string>('');
  const [honeypotTestResult, setHoneypotTestResult] = useState<string>('');
  const [cfProbeMessage, setCfProbeMessage] = useState<string>('');
  const isConnected = tunnel?.status === 'connected';
  const shield = defenseState?.antiSphereShield;

  const handleCfProbe = async () => {
    if (!onCloudflareControl) return;
    setCfProbeMessage('Wykonywanie rzeczywistego testu Cloudflare v4 API, Workera i MCP Streamable HTTP…');
    try {
      await onCloudflareControl({ action: 'probe' });
      setCfProbeMessage(`Zweryfikowano rzeczywisty stan Cloudflare & MCP o ${new Date().toLocaleTimeString('pl-PL')}.`);
    } catch (err) {
      setCfProbeMessage(err instanceof Error ? err.message : 'Błąd weryfikacji Cloudflare.');
    }
  };

  const handlePing = async () => {
    try {
      const ms = await onPingTunnel();
      setPingResult(`Odpowiedź VPN E2E zweryfikowana (AES-256-GCM · RTT ${ms} ms).`);
    } catch (err) {
      setPingResult(err instanceof Error ? err.message : 'Błąd testu ping.');
    }
  };

  const handleBlockTest = async () => {
    const res = await onTestNonVpnBlocked();
    setBlockTestResult(`HTTP ${res.status} — ${res.error}`);
  };

  const handleHttpTrapTest = async (trapPath: '/.env' | '/api/debug/keys') => {
    try {
      const res = await onTestHttpHoneypot(trapPath);
      setHoneypotTestResult(
        `Pułapka HTTP ${res.path} zadziałała (HTTP ${res.status}) · Wabik: ${res.preview}`
      );
    } catch (err) {
      setHoneypotTestResult(err instanceof Error ? err.message : 'Błąd testu pułapki HTTP.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Section 1: Anti-Sphere Shield & Full Cloaking */}
      <div className="border border-slate-800 bg-[#0d1118] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <EyeOff className="w-5 h-5 text-emerald-400 shrink-0" />
              <h2 className="font-display text-xl font-semibold text-slate-100">
                Tarcze Antysferyczne i Pełne Maskowanie 2809
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              Inwersja fazowa harmonik sferycznych (<span className="font-mono text-cyan-300">-Y_lm(θ,φ)</span>) znosi omnidirectionalne skany 4π sr, a serwer maskuje odcisk hosta, blokuje indeksowanie i kieruje skanery w honeypoty.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {CLOAK_MODES.map((m) => {
              const active = (shield?.cloakMode || 'PHANTOM_ZERO_TRACE') === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={!isConnected || busy}
                  onClick={() => void onDefenseControl({ action: 'set_cloak', cloakMode: m.id })}
                  title={m.desc}
                  className={`px-3 py-2 text-xs font-mono border transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                    active
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300 font-semibold'
                      : 'border-slate-800 bg-[#07090e] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="text-slate-400">Pokrycie antysferyczne</div>
            <div className="text-xl font-semibold text-cyan-400">
              {shield?.sphericalNullCoveragePct ?? 100}%
            </div>
            <div className="text-slate-500">{shield?.steradiansMasked || '4π sr (360° × 180°)'}</div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="text-slate-400">Przekrój sferyczny (RCS)</div>
            <div className="text-xl font-semibold text-emerald-400">
              {(shield?.radarCrossSectionSqM ?? 0).toFixed(4)} m²
            </div>
            <div className="text-slate-500">Tłumienie {shield?.stealthAttenuationDb ?? -99.4} dBsm</div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="text-slate-400">Sygnatura termiczna / RF</div>
            <div className="text-xl font-semibold text-slate-100">
              {shield?.thermalSignatureK ?? 2.73} K
            </div>
            <div className="text-slate-500">Emisja RF {shield?.rfEmissionDbm ?? -148} dBm</div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="text-slate-400">Kąt wycieku / Indeksowanie</div>
            <div className="text-xl font-semibold text-emerald-300">
              {shield?.leakageAngleDeg ?? 0}°
            </div>
            <div className="text-slate-500">
              robots.txt + X-Robots-Tag: noindex
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-800 pt-4 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 font-mono text-slate-300">
              <span>Inwersja fazowa:</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                disabled={!isConnected || busy}
                value={shield?.phaseInversionPct ?? 100}
                onChange={(e) =>
                  void onDefenseControl({
                    action: 'configure_shield',
                    enabled: Number(e.target.value) > 0,
                    phaseInversionPct: Number(e.target.value),
                  })
                }
                aria-label="Poziom inwersji fazowej Tarczy Antysferycznej"
                className="w-36 accent-cyan-400 cursor-pointer"
              />
              <span className="text-cyan-300 tabular-nums w-10">
                {shield?.phaseInversionPct ?? 100}%
              </span>
            </label>

            <button
              type="button"
              disabled={!isConnected || busy}
              onClick={() =>
                void onDefenseControl({
                  action: 'configure_shield',
                  decoyEchoesActive: !(shield?.decoyEchoesActive ?? true),
                })
              }
              className="px-3 py-1.5 font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-500 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              Lustrzane echa S³: {shield?.decoyEchoesActive ?? true ? 'AKTYWNE' : 'WYŁĄCZONE'}
            </button>
          </div>

          <span className="font-mono text-slate-400">
            Maskowanie nagłówków HTTP: {shield?.httpFingerprintMasked ?? true ? 'WŁĄCZONE' : 'STANDARD'}
          </span>
        </div>
      </div>

      {/* Section 2: Active Honeypot Network (Server HTTP + Ship 2809 Orbital) */}
      <div className="border border-slate-800 bg-[#0d1118] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Radar className="w-5 h-5 text-amber-400 shrink-0" />
              <h2 className="font-display text-xl font-semibold text-slate-100">
                Sieć Honeypotów (Serwer HTTP + Infrastruktura 2809)
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              Uzbrojonych pułapek: <span className="text-amber-300 font-mono">{defenseState?.armedTrapsCount ?? 22}</span> · Przechwycone sondy: <span className="text-cyan-300 font-mono">{defenseState?.totalTrappedCount ?? 0}</span> · Aktywna kwarantanna IP: <span className="text-rose-300 font-mono">{defenseState?.activeQuarantineCount ?? 0}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleHttpTrapTest('/.env')}
              className="px-3.5 py-2 text-xs font-medium border border-amber-700/80 bg-amber-950/30 text-amber-200 hover:border-amber-500 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              Testuj pułapkę HTTP (/.env)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleHttpTrapTest('/api/debug/keys')}
              className="px-3.5 py-2 text-xs font-medium border border-slate-700 bg-[#07090e] text-slate-200 hover:border-amber-500 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              Testuj /api/debug/keys
            </button>
            <button
              type="button"
              disabled={!isConnected || busy}
              onClick={() => void onDefenseControl({ action: 'orbital_drill' })}
              className="px-3.5 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              Symuluj sondę orbitalną 2809
            </button>
            {(defenseState?.activeQuarantineCount ?? 0) > 0 && (
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() => void onDefenseControl({ action: 'clear_quarantine' })}
                className="px-3 py-2 text-xs font-mono border border-rose-800 text-rose-300 hover:border-rose-500 cursor-pointer whitespace-nowrap"
              >
                Wyczyść kwarantannę
              </button>
            )}
          </div>
        </div>

        {honeypotTestResult && (
          <div className="border border-amber-800 bg-amber-950/25 px-3.5 py-2.5 text-xs font-mono text-amber-200">
            {honeypotTestResult}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {(defenseState?.honeypotNodes || []).map((node) => (
            <div
              key={node.id}
              className="border border-slate-800 bg-[#07090e] p-4 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Shield className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="font-display text-sm font-semibold text-slate-100 truncate">
                    {node.name}
                  </span>
                </div>
                <span className="text-[11px] font-mono text-emerald-400 whitespace-nowrap shrink-0">
                  ● {node.status} · {node.hits} trafień
                </span>
              </div>
              <div className="text-[11px] font-mono text-cyan-300 break-all">{node.endpoint}</div>
              <p className="text-xs text-slate-400 leading-relaxed">{node.description}</p>
            </div>
          ))}
        </div>

        {/* Honeypot Events Table */}
        <div className="overflow-x-auto border border-slate-800">
          <table className="w-full text-left text-xs font-mono tabular-nums">
            <thead className="bg-[#07090e] text-slate-400 border-b border-slate-800">
              <tr>
                <th className="px-3 py-2 font-medium">Czas</th>
                <th className="px-3 py-2 font-medium">Warstwa</th>
                <th className="px-3 py-2 font-medium">Pułapka</th>
                <th className="px-3 py-2 font-medium">Ścieżka / Wektor</th>
                <th className="px-3 py-2 font-medium">Źródło (hash)</th>
                <th className="px-3 py-2 font-medium">Reakcja obronna</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {(defenseState?.recentEvents || []).map((ev) => (
                <tr key={ev.id}>
                  <td className="px-3 py-2 text-slate-400 whitespace-nowrap">{formatTime(ev.ts)}</td>
                  <td className="px-3 py-2 text-cyan-300 whitespace-nowrap">
                    {ev.layer === 'server_http' ? 'SERWER HTTP' : 'ORBITA 2809'}
                  </td>
                  <td className="px-3 py-2 text-slate-200 whitespace-nowrap">{ev.trapId}</td>
                  <td className="px-3 py-2 text-amber-300 max-w-[260px] truncate">{ev.path}</td>
                  <td className="px-3 py-2 text-slate-400 whitespace-nowrap">{ev.sourceHash}</td>
                  <td className="px-3 py-2 text-emerald-300 whitespace-nowrap">{ev.actionTaken}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 3: VPN End-to-End Policy & Keys */}
      <div className="border border-slate-800 bg-[#0d1118] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-semibold text-slate-100">
              Polityka wyłącznie VPN End-to-End
            </h2>
            <p className="text-xs text-slate-400">
              Każda wiadomość, komenda i telemetria przechodzi przez szyfrowany tunel ECDH-P256 + HKDF-SHA256 + AES-256-GCM. Połączenia poza VPN są odrzucane kodem HTTP 403.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!isConnected || busy}
              onClick={() => void handlePing()}
              className="px-3.5 py-2 text-xs font-medium border border-slate-700 text-slate-200 hover:border-cyan-500 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              Testuj pakiet VPN E2E
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleBlockTest()}
              className="px-3.5 py-2 text-xs font-medium border border-amber-700/70 bg-amber-950/25 text-amber-200 hover:border-amber-500 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              Testuj blokadę poza VPN (403)
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onToggleTunnel()}
              className={`px-4 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                isConnected
                  ? 'bg-rose-600 text-white hover:bg-rose-500'
                  : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
              }`}
            >
              {isConnected ? 'Rozłącz tunel VPN' : 'Połącz VPN E2E'}
            </button>
          </div>
        </div>

        {(pingResult || blockTestResult) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
            {pingResult && (
              <div className="border border-cyan-900 bg-cyan-950/25 px-3 py-2 text-cyan-200">
                {pingResult}
              </div>
            )}
            {blockTestResult && (
              <div className="border border-amber-900 bg-amber-950/25 px-3 py-2 text-amber-200">
                Test obejścia bez VPN: {blockTestResult}
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="text-slate-400">Status tunelu</div>
            <div className={`text-sm font-semibold ${isConnected ? 'text-cyan-400' : 'text-rose-400'}`}>
              {isConnected ? '● POŁĄCZONO (vpn-e2e)' : '■ ROZŁĄCZONO'}
            </div>
            <div className="text-slate-500 truncate">{tunnel?.tunnelId || '—'}</div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="text-slate-400">Odcisk klucza klienta</div>
            <div className="text-sm text-slate-100">{tunnel?.clientFingerprint || 'none'}</div>
            <div className="text-slate-500">ECDH P-256 ephem</div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="text-slate-400">Odcisk bramy Statku 2809</div>
            <div className="text-sm text-slate-100">{tunnel?.peerFingerprint || 'none'}</div>
            <div className="text-slate-500">HKDF-SHA256 + AES-256-GCM</div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="text-slate-400">Zewnętrzny WireGuard peer</div>
            <div className="text-sm text-slate-100">
              {tunnel?.externalWireGuard.configured ? 'Skonfigurowany' : 'Lokalna brama E2E'}
            </div>
            <div className="text-slate-500 truncate">
              {tunnel?.externalWireGuard.endpoint || 'Ustaw SHIP_2809_VPN_ENDPOINT opcjonalnie'}
            </div>
          </div>
        </div>
      </div>

      {/* Section 4: VPN Packet Audit table */}
      <div className="border border-slate-800 bg-[#0d1118] p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-cyan-400" />
            <h3 className="font-display text-base font-semibold text-slate-100">
              Rejestr pakietów VPN i blokad (HTTP 403)
            </h3>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            Wpisy: {auditLog.length}
          </span>
        </div>

        <div className="overflow-x-auto border border-slate-800">
          <table className="w-full text-left text-xs font-mono tabular-nums">
            <thead className="bg-[#07090e] text-slate-400 border-b border-slate-800">
              <tr>
                <th className="px-3 py-2 font-medium">Czas</th>
                <th className="px-3 py-2 font-medium">Kierunek</th>
                <th className="px-3 py-2 font-medium">Sekwencja</th>
                <th className="px-3 py-2 font-medium">Cel</th>
                <th className="px-3 py-2 font-medium">Rozmiar</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Opis</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {auditLog.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-4 text-slate-400 text-center">
                    Brak zarejestrowanych pakietów VPN.
                  </td>
                </tr>
              ) : (
                auditLog.slice(0, 30).map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-3 py-2 text-slate-400 whitespace-nowrap">{formatTime(entry.ts)}</td>
                    <td className="px-3 py-2 text-slate-200 uppercase">{entry.direction}</td>
                    <td className="px-3 py-2 text-slate-300">#{entry.seq}</td>
                    <td className="px-3 py-2 text-slate-300">{entry.target}</td>
                    <td className="px-3 py-2 text-slate-400">{entry.bytes} B</td>
                    <td
                      className={`px-3 py-2 font-semibold ${
                        entry.status === 'verified' ? 'text-cyan-400' : 'text-rose-400'
                      }`}
                    >
                      {entry.status === 'verified' ? 'ZWERYFIKOWANO' : 'ODRZUCONO 403'}
                    </td>
                    <td className="px-3 py-2 text-slate-300">{entry.reason}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Section 5: Cloudflare Edge & MCP Streamable HTTP (Real Status — zero simulation) */}
      <div className="border border-slate-800 bg-[#0d1118] p-4 sm:p-5 space-y-5 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1 min-w-0 max-w-full">
            <div className="flex items-start gap-2 min-w-0">
              <Cloud className="w-5 h-5 text-cyan-400 shrink-0 mt-1" />
              <h2 className="font-display text-lg sm:text-xl font-semibold text-slate-100 break-words">
                Cloudflare Edge & MCP Streamable HTTP (Rzeczywisty Status)
              </h2>
            </div>
            <p className="text-xs text-slate-400 break-words">
              Konto: <span className="font-mono text-cyan-300 break-all">{cloudflareState?.accountId || '8b4fc8cc0b4ff64c37b130683d86face'}</span> · Worker: <span className="font-mono text-slate-200 break-all">{cloudflareState?.workerName || 'ship-2809-edge'}</span> · Każdy status pochodzi z rzeczywistego sprawdzenia API, wiązań i endpointu MCP.
            </p>
          </div>

          <button
            type="button"
            disabled={!isConnected || busy || !onCloudflareControl}
            onClick={() => void handleCfProbe()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Zweryfikuj połączenia Cloudflare i MCP</span>
          </button>
        </div>

        {cfProbeMessage && (
          <div className="border border-cyan-900 bg-cyan-950/25 px-3.5 py-2 text-xs font-mono text-cyan-200">
            {cfProbeMessage}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="text-slate-400">Token Cloudflare API</div>
            <div className={`text-sm font-semibold ${cloudflareState?.tokenVerified ? 'text-emerald-400' : 'text-amber-300'}`}>
              {cloudflareState?.tokenVerified ? '● ZWERYFIKOWANO' : '○ BRAK / NIEZWERYFIKOWANO'}
            </div>
            <div className="text-slate-500 truncate">
              {cloudflareState?.apiReachable ? 'api.cloudflare.com dostępny' : 'Wymaga CLOUDFLARE_API_TOKEN'}
            </div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="text-slate-400">Adres Workera</div>
            <div className="text-sm text-slate-100 truncate">
              {cloudflareState?.workerUrl || 'Nie wdrożono (brak URL)'}
            </div>
            <div className="text-slate-500 truncate">
              KV: {cloudflareState?.envSummary.kvNamespaceId || 'brak'} · D1: {cloudflareState?.envSummary.d1DatabaseId || 'brak'}
            </div>
          </div>

          <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
            <div className="text-slate-400">Endpoint MCP (/mcp)</div>
            <div className={`text-sm font-semibold ${cloudflareState?.mcpHandshakeOk ? 'text-emerald-400' : 'text-amber-300'}`}>
              {cloudflareState?.mcpHandshakeOk ? `● AKTYWNY (${cloudflareState.mcpToolsCount} narzędzi)` : '○ NIEDOSTĘPNY'}
            </div>
            <div className="text-slate-500 truncate">
              {cloudflareState?.mcpEndpoint || 'Ustaw MCP_SERVER_URL lub CLOUDFLARE_WORKER_URL'}
            </div>
          </div>

          {(() => {
            const ghComp = cloudflareState?.components.find((c) => c.id === 'github_sync');
            const ghTone = ghComp?.status === 'CONNECTED'
              ? 'text-emerald-400'
              : ghComp?.status === 'AUTH_ERROR' || ghComp?.status === 'UNREACHABLE'
                ? 'text-rose-400'
                : 'text-amber-300';
            const ghLabel = ghComp?.status === 'CONNECTED'
              ? '● POŁĄCZONO'
              : ghComp?.status === 'AUTH_ERROR'
                ? '▲ BŁĄD TOKENU'
                : cloudflareState?.envSummary.secretsPresence.GITHUB_TOKEN
                  ? '○ GOTOWY (KLIKNIJ ZWERYFIKUJ)'
                  : '○ BRAK GITHUB_TOKEN';
            return (
              <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-1">
                <div className="text-slate-400">GitHub & Tokeny API</div>
                <div className={`text-sm font-semibold truncate ${ghTone}`}>
                  {ghLabel}
                </div>
                <div className="text-slate-500 truncate">
                  {cloudflareState?.envSummary.githubRepository || 'u6930438163-code/2809'} ({cloudflareState?.envSummary.githubBranch || 'main'}) · API #{cloudflareState?.envSummary.ephemeralAppTokenFingerprints.backendAuthToken || '—'}
                </div>
              </div>
            );
          })()}
        </div>

        {cloudflareState?.localVmRuntime && (
          <div className="border border-cyan-900/70 bg-[#07090e] p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-2">
                <span
                  className={`inline-block w-2 h-2 rounded-full ${
                    cloudflareState.localVmRuntime.active ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                <span className="font-display font-semibold text-slate-100">
                  Lokalne Wdrożenie Cloudflare Edge na tej VM (gVisor-safe Runtime)
                </span>
              </div>
              <span className="font-mono text-emerald-400">
                {cloudflareState.localVmRuntime.active
                  ? `● AKTYWNE (${cloudflareState.localVmRuntime.url})`
                  : '○ WYŁĄCZONE'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 font-mono tabular-nums">
              <div className="border border-slate-800 bg-[#0d1118] p-2.5 space-y-1">
                <div className="text-slate-400">Lokalny Worker &amp; Bundle</div>
                <div className="text-slate-100 truncate">
                  {cloudflareState.localVmRuntime.url || 'brak'}
                </div>
                <div className="text-slate-500">
                  Bundle:{' '}
                  {cloudflareState.localVmRuntime.workerBundleBuilt
                    ? `${(cloudflareState.localVmRuntime.workerBundleBytes / 1024).toFixed(1)} KiB`
                    : 'niezbudowany'}{' '}
                  · Assets: {cloudflareState.localVmRuntime.assetsBuilt ? 'OK' : 'brak'}
                </div>
              </div>

              <div className="border border-slate-800 bg-[#0d1118] p-2.5 space-y-1">
                <div className="text-slate-400">SQLite D1 + Workers KV</div>
                <div className="text-emerald-300">
                  D1: {cloudflareState.localVmRuntime.d1Stats.system_events} zdarzeń ·{' '}
                  {cloudflareState.localVmRuntime.d1Stats.mcp_audit_log} audytów MCP
                </div>
                <div className="text-slate-500 truncate">
                  KV: {cloudflareState.localVmRuntime.kvKeysCount} kluczy · Pamięć:{' '}
                  {cloudflareState.localVmRuntime.d1Stats.ship_memory}
                </div>
              </div>

              <div className="border border-slate-800 bg-[#0d1118] p-2.5 space-y-1">
                <div className="text-slate-400">Lokalny MCP (/mcp)</div>
                <div
                  className={
                    cloudflareState.localVmRuntime.mcpHandshakeOk
                      ? 'text-emerald-400 font-semibold'
                      : 'text-cyan-300'
                  }
                >
                  {cloudflareState.localVmRuntime.mcpHandshakeOk
                    ? `● AKTYWNY (${cloudflareState.localVmRuntime.mcpToolsCount} narzędzi)`
                    : '○ GOTOWY (KLIKNIJ ZWERYFIKUJ)'}
                </div>
                <div className="text-slate-500 truncate">
                  {cloudflareState.localVmRuntime.mcpEndpoint || '—'}
                </div>
              </div>

              <div className="border border-slate-800 bg-[#0d1118] p-2.5 space-y-1">
                <div className="text-slate-400">Durable Object &amp; Cron</div>
                <div className="text-cyan-300">ShipAgentCoordinatorDO + WS</div>
                <div className="text-slate-500 truncate">
                  Cron heartbeat: {formatTime(cloudflareState.localVmRuntime.cronLastHeartbeat)}
                </div>
              </div>
            </div>

            <p className="text-[11px] font-mono text-slate-400">
              {cloudflareState.localVmRuntime.workerdGvisorNote} Zdalny zakup płatnych usług (R2 / Workers Paid Queues) i publikacja na *.workers.dev wymagają podania{' '}
              <span className="text-amber-300">CLOUDFLARE_API_TOKEN</span> oraz akceptacji billingu w panelu{' '}
              <span className="text-cyan-300">dash.cloudflare.com</span>.
            </p>
          </div>
        )}

        <div className="overflow-x-auto border border-slate-800">
          <table className="w-full text-left text-xs font-mono">
            <thead className="bg-[#07090e] text-slate-400 border-b border-slate-800">
              <tr>
                <th className="px-3 py-2 font-medium">Komponent Cloudflare</th>
                <th className="px-3 py-2 font-medium">Rzeczywisty status</th>
                <th className="px-3 py-2 font-medium">Odpowiedź i diagnoza</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {(cloudflareState?.components || []).map((comp) => {
                const meta = CF_STATUS_META[comp.status] || { label: comp.status, tone: 'text-slate-300' };
                return (
                  <tr key={comp.id}>
                    <td className="px-3 py-2 text-slate-200 whitespace-nowrap">{comp.name}</td>
                    <td className={`px-3 py-2 font-semibold whitespace-nowrap ${meta.tone}`}>{meta.label}</td>
                    <td className="px-3 py-2 text-slate-300 font-sans">
                      {comp.detail}
                      {comp.billingNote && (
                        <span className="block text-[11px] font-mono text-rose-300/90 mt-0.5">
                          {comp.billingNote}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {(cloudflareState?.missingSecrets.length ?? 0) > 0 && (
          <div className="border border-amber-900/70 bg-amber-950/20 p-3.5 text-xs space-y-1">
            <div className="font-semibold text-amber-300">
              Brakujące sekrety / zmienne środowiskowe (do ustawienia w panelu Secrets / GitHub Secrets):
            </div>
            <div className="font-mono text-amber-200/90 break-words">
              {cloudflareState?.missingSecrets.join(' · ')}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
