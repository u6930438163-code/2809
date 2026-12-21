import React, { useState } from 'react';
import { EyeOff, Radar, Shield, ShieldCheck } from 'lucide-react';
import {
  formatTime,
  type CloakMode,
  type DefenseOverviewState,
  type VpnPacketLogEntry,
  type VpnTunnelPublicState,
} from '../app-types';

interface VpnTunnelViewProps {
  tunnel: VpnTunnelPublicState | null;
  defenseState?: DefenseOverviewState;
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
  onTestHttpHoneypot: (
    path: '/.env' | '/api/debug/keys' | '/wp-login.php'
  ) => Promise<{ status: number; path: string; preview: string }>;
}

const CLOAK_MODES: Array<{ id: CloakMode; label: string; desc: string }> = [
  { id: 'PHANTOM_ZERO_TRACE', label: 'PHANTOM_ZERO_TRACE', desc: '100% maskowanie + inwersja 4π sr' },
  { id: 'DEEP_STEALTH', label: 'DEEP_STEALTH', desc: 'Maskowanie HTTP + niska sygnatura' },
  { id: 'STANDARD', label: 'STANDARD', desc: 'Podstawowa osłona VPN E2E' },
];

export const VpnTunnelView: React.FC<VpnTunnelViewProps> = ({
  tunnel,
  defenseState,
  auditLog,
  busy,
  onPingTunnel,
  onTestNonVpnBlocked,
  onToggleTunnel,
  onDefenseControl,
  onTestHttpHoneypot,
}) => {
  const [pingResult, setPingResult] = useState<string>('');
  const [blockTestResult, setBlockTestResult] = useState<string>('');
  const [honeypotTestResult, setHoneypotTestResult] = useState<string>('');
  const isConnected = tunnel?.status === 'connected';
  const shield = defenseState?.antiSphereShield;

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
    </div>
  );
};
