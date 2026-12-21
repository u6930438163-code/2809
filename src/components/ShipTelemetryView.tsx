import React, { useEffect, useState } from 'react';
import { Rocket } from 'lucide-react';
import {
  formatTime,
  type PropulsionMode,
  type ShipTelemetry,
  type VpnTunnelPublicState,
} from '../types';

interface ShipTelemetryViewProps {
  shipTelemetry: ShipTelemetry | null;
  tunnel: VpnTunnelPublicState | null;
  busy: boolean;
  onExecuteShipCommand: (command: string) => Promise<void>;
}

const PROPULSION_MODES: PropulsionMode[] = [
  'ION_CRUISE',
  'VECTOR_THRUST',
  'ORBITAL_HOLD',
  'STANDBY',
];

export const ShipTelemetryView: React.FC<ShipTelemetryViewProps> = ({
  shipTelemetry,
  tunnel,
  busy,
  onExecuteShipCommand,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const [shieldTarget, setShieldTarget] = useState(
    String(shipTelemetry?.shieldStrengthPct ?? 96)
  );
  useEffect(() => {
    if (typeof shipTelemetry?.shieldStrengthPct === 'number') {
      setShieldTarget(String(shipTelemetry.shieldStrengthPct));
    }
  }, [shipTelemetry?.shieldStrengthPct]);
  const isConnected = tunnel?.status === 'connected';

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7 border border-slate-800 bg-[#0d1118] overflow-hidden flex flex-col">
          <div className="relative flex-1 min-h-[260px] bg-[#07090e]">
            {!imgFailed ? (
              <img
                src="/src/assets/images/ship_2809_schematic_1797808107921.jpg"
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
                Statek Kosmiczny 2809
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
