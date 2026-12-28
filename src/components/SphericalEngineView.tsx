import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Eye, Globe, Play, RotateCw, Terminal } from 'lucide-react';
import type {
  OmnidirectionalCellSnapshot,
  ShipTelemetry,
  Subagent2809MissionSnapshot,
  VpnTunnelPublicState,
} from '../types';
import type {
  Ship2809ControlAdvisory,
  SphericalNullNodeBenchmarkReport,
} from '../core/spherical-null-node';
import { NullNodePanel, type NullNodeEvalParams } from './NullNodePanel';
import { Ars360LabView } from './Ars360LabView';

interface SphericalEngineViewProps {
  snapshot: Subagent2809MissionSnapshot | undefined;
  shipTelemetry: ShipTelemetry | null;
  tunnel: VpnTunnelPublicState | null;
  busy: boolean;
  onEvaluateSphere: (params: {
    segmentsCount?: number;
    stepsPerSegment?: number;
    radius?: number;
    includeSourceCode?: boolean;
  }) => Promise<{ snapshot?: Subagent2809MissionSnapshot; sourceCode?: string }>;
  onEvaluateNullNode: (params: NullNodeEvalParams) => Promise<{
    report?: SphericalNullNodeBenchmarkReport;
    advisory?: Ship2809ControlAdvisory;
    sourceCode?: string;
  }>;
  onExecuteTerminalCommand: (command: string) => Promise<string>;
}

type CanvasViewMode = 'sphere3d' | 'omni360';
type TerminalTabMode = 'code' | 'console';
type SphericalWorkspaceMode = 'ars360_lab' | 'rotor_3d';

interface TerminalLogLine {
  id: string;
  cmd: string;
  output: string;
  ts: string;
}

const SEGMENT_PRESETS = [100, 1000, 5000, 25000, 75000];
const RADIUS_PRESETS = [1, 100, 2809];

function intensityToColor(intensity: number, isHit: boolean): string {
  const norm = Math.max(0, Math.min(1, intensity / 1.5));
  if (isHit) {
    return `rgba(34, 211, 238, ${0.55 + norm * 0.45})`;
  }
  const r = Math.round(8 + norm * 32);
  const g = Math.round(35 + norm * 165);
  const b = Math.round(64 + norm * 185);
  return `rgb(${r}, ${g}, ${b})`;
}

export const SphericalEngineView: React.FC<SphericalEngineViewProps> = ({
  snapshot,
  shipTelemetry,
  tunnel,
  busy,
  onEvaluateSphere,
  onEvaluateNullNode,
  onExecuteTerminalCommand,
}) => {
  const [workspaceMode, setWorkspaceMode] = useState<SphericalWorkspaceMode>('ars360_lab');
  const [segmentsCount, setSegmentsCount] = useState<number>(snapshot?.segmentsContracted ?? 5000);
  const [stepsPerSegment, setStepsPerSegment] = useState<number>(snapshot?.lastBenchmark.stepsPerSegment ?? 8);
  const [radius, setRadius] = useState<number>(snapshot?.radiusR ?? 100);
  const [canvasMode, setCanvasMode] = useState<CanvasViewMode>('sphere3d');
  const [terminalTab, setTerminalTab] = useState<TerminalTabMode>('code');
  const [sourceCode, setSourceCode] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [loadingSource, setLoadingSource] = useState(false);
  const [evalError, setEvalError] = useState('');

  const [terminalInput, setTerminalInput] = useState('');
  const [terminalLogs, setTerminalLogs] = useState<TerminalLogLine[]>([
    {
      id: 'init-term-1',
      cmd: 'sphere status',
      output:
        'Subagent 2809 gotowy. Sfera 360° (4π sr) + Rotory S³ (O(N)->O(1)) aktywne w tunelu VPN E2E. Wpisz `sphere fold 25000`, `sphere render`, `sphere code` lub `help`.',
      ts: new Date().toLocaleTimeString('pl-PL'),
    },
  ]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isConnected = tunnel?.status === 'connected';

  // Fetch full backend engine source code over encrypted VPN E2E on first mount
  useEffect(() => {
    if (!isConnected || sourceCode) return;
    let active = true;
    setLoadingSource(true);
    onEvaluateSphere({ includeSourceCode: true })
      .then((res) => {
        if (active && res.sourceCode) {
          setSourceCode(res.sourceCode);
        }
      })
      .catch(() => {
        // user can retry manually
      })
      .finally(() => {
        if (active) setLoadingSource(false);
      });
    return () => {
      active = false;
    };
  }, [isConnected, onEvaluateSphere, sourceCode]);

  const handleRunFold = async (customSegments?: number, customRadius?: number) => {
    if (!isConnected || busy) return;
    setEvalError('');
    try {
      const res = await onEvaluateSphere({
        segmentsCount: customSegments ?? segmentsCount,
        stepsPerSegment,
        radius: customRadius ?? radius,
        includeSourceCode: !sourceCode,
      });
      if (res.sourceCode) setSourceCode(res.sourceCode);
      if (res.snapshot) {
        setSegmentsCount(res.snapshot.segmentsContracted);
        setRadius(res.snapshot.radiusR);
      }
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : 'Błąd wykonania obliczeń sferycznych.');
    }
  };

  const handleCopyCode = async () => {
    if (!sourceCode) return;
    try {
      await navigator.clipboard.writeText(sourceCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setEvalError('Przeglądarka zablokowała schowek — użyj przycisku pobierania .ts.');
    }
  };

  const handleDownloadCode = () => {
    if (!sourceCode) return;
    const blob = new Blob([sourceCode], { type: 'text/typescript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'starship2809_spherical_engine.ts';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const runTerminalCommand = async (rawCmd: string) => {
    const cmd = rawCmd.trim();
    if (!cmd || !isConnected || busy) return;
    setTerminalInput('');
    setTerminalTab('console');
    try {
      const output = await onExecuteTerminalCommand(cmd);
      setTerminalLogs((prev) => [
        ...prev.slice(-19),
        {
          id: `term-${Date.now()}`,
          cmd,
          output,
          ts: new Date().toLocaleTimeString('pl-PL'),
        },
      ]);
    } catch (err) {
      setTerminalLogs((prev) => [
        ...prev.slice(-19),
        {
          id: `term-err-${Date.now()}`,
          cmd,
          output: `Błąd: ${err instanceof Error ? err.message : 'odrzucenie pakietu VPN'}`,
          ts: new Date().toLocaleTimeString('pl-PL'),
        },
      ]);
    }
  };

  const bench = snapshot?.lastBenchmark;
  const op = bench?.operator;
  const omni = bench?.omnidirectionalSummary;

  const sourceLines = useMemo(() => (sourceCode ? sourceCode.split('\n') : []), [sourceCode]);

  // Real interactive Canvas renderer: 3D Rotor Sphere OR 360° Omnidirectional Map
  const drawCanvasFrame = useCallback(
    (angleOffset: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(300, Math.floor(rect.width));
      const height = Math.max(260, Math.floor(rect.height));

      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#05080f';
      ctx.fillRect(0, 0, width, height);

      if (canvasMode === 'omni360' && omni) {
        // Mode B: 360° x 180° Equirectangular Spherical Field Map ("Sfera widzi każdą stronę naraz")
        const padX = 28;
        const padY = 26;
        const gridW = width - padX * 2;
        const gridH = height - padY * 2 - 18;
        const cellW = gridW / omni.azimuthBins;
        const cellH = gridH / omni.elevationBins;

        for (let i = 0; i < omni.cells.length; i += 1) {
          const c: OmnidirectionalCellSnapshot = omni.cells[i];
          const x = padX + c.azIdx * cellW;
          const y = padY + c.elIdx * cellH;
          ctx.fillStyle = intensityToColor(c.intensity, Boolean(c.hitSegmentId));
          ctx.fillRect(x, y, Math.ceil(cellW), Math.ceil(cellH));

          if (c.hitSegmentId) {
            ctx.strokeStyle = 'rgba(224, 242, 254, 0.75)';
            ctx.lineWidth = 1;
            ctx.strokeRect(x + 1, y + 1, Math.max(1, cellW - 2), Math.max(1, cellH - 2));
          }
        }

        // Horizon & Cardinal 360° sector markers
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = 1;
        ctx.strokeRect(padX, padY, gridW, gridH);

        const horizonY = padY + gridH / 2;
        ctx.beginPath();
        ctx.setLineDash([4, 4]);
        ctx.moveTo(padX, horizonY);
        ctx.lineTo(padX + gridW, horizonY);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.font = width < 440 ? '9px ui-monospace, SFMono-Regular, monospace' : '11px ui-monospace, SFMono-Regular, monospace';
        ctx.fillStyle = '#e2e8f0';
        ctx.textAlign = 'center';
        const labels = [
          { x: padX + gridW * 0.125, text: width < 440 ? 'DZIOB 0°' : 'DZIOB (0°)' },
          { x: padX + gridW * 0.375, text: width < 440 ? 'BURTA P' : 'BURTA P (90°)' },
          { x: padX + gridW * 0.625, text: width < 440 ? 'RUFA 180°' : 'RUFA (180°)' },
          { x: padX + gridW * 0.875, text: width < 440 ? 'BURTA L' : 'BURTA L (270°)' },
        ];
        for (const lbl of labels) {
          ctx.fillText(lbl.text, lbl.x, height - 8);
        }
        ctx.textAlign = 'left';
        ctx.fillStyle = '#38bdf8';
        ctx.fillText(width < 440 ? 'ZENIT (+90°) · SFERA 4π SR' : 'ZENIT (+90°) · SFERA 4π SR — ZERO MARTWYCH STREF', padX, 16);
        ctx.textAlign = 'right';
        ctx.fillText('NADIR (-90°)', padX + gridW, 16);
        ctx.restore();
        return;
      }

      // Mode A: 3D Spherical Segment + 1-Step Rotor Projection around Starship 2809
      const cx = width / 2;
      const cy = height / 2;
      const sphereR = Math.min(width, height) * 0.38;

      const project3D = (x: number, y: number, z: number) => {
        const cosY = Math.cos(angleOffset);
        const sinY = Math.sin(angleOffset);
        const cosX = Math.cos(0.42);
        const sinX = Math.sin(0.42);

        const rx = x * cosY - z * sinY;
        const rz0 = x * sinY + z * cosY;
        const ry = y * cosX - rz0 * sinX;
        const rz = y * sinX + rz0 * cosX;

        const persp = 2.8 / (2.8 - rz * 0.45);
        return {
          sx: cx + rx * sphereR * persp,
          sy: cy - ry * sphereR * persp,
          depth: rz,
        };
      };

      // Outer invariant horizon circle ||P|| = R
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, sphereR, 0, Math.PI * 2);
      ctx.stroke();

      // Geodesic latitude / longitude rings
      ctx.strokeStyle = 'rgba(51, 65, 85, 0.55)';
      ctx.lineWidth = 1;
      for (let lat = -2; lat <= 2; lat += 1) {
        const phi = (lat * Math.PI) / 6;
        const rRing = Math.cos(phi);
        const yRing = Math.sin(phi);
        ctx.beginPath();
        for (let s = 0; s <= 48; s += 1) {
          const th = (s / 48) * Math.PI * 2;
          const pt = project3D(Math.cos(th) * rRing, yRing, Math.sin(th) * rRing);
          if (s === 0) ctx.moveTo(pt.sx, pt.sy);
          else ctx.lineTo(pt.sx, pt.sy);
        }
        ctx.stroke();
      }

      // Draw geodesic segments decomposed into points on sphere
      const visualSegs = Math.min(28, Math.max(12, Math.round(Math.log10(Math.max(10, segmentsCount)) * 8)));
      const golden = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < visualSegs; i += 1) {
        const t0 = i / visualSegs;
        const t1 = (i + 1.37) / (visualSegs + 1.37);
        const y0 = 1 - 2 * t0;
        const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
        const a0 = golden * i;
        const y1 = 1 - 2 * t1;
        const r1 = Math.sqrt(Math.max(0, 1 - y1 * y1));
        const a1 = golden * (i + 1);

        const pA = { x: Math.cos(a0) * r0, y: y0, z: Math.sin(a0) * r0 };
        const pB = { x: Math.cos(a1) * r1, y: y1, z: Math.sin(a1) * r1 };

        // Segment arc through sphere points
        ctx.beginPath();
        for (let k = 0; k <= 6; k += 1) {
          const frac = k / 6;
          const vx = pA.x + (pB.x - pA.x) * frac;
          const vy = pA.y + (pB.y - pA.y) * frac;
          const vz = pA.z + (pB.z - pA.z) * frac;
          const vn = Math.hypot(vx, vy, vz) || 1;
          const pt = project3D(vx / vn, vy / vn, vz / vn);
          if (k === 0) ctx.moveTo(pt.sx, pt.sy);
          else ctx.lineTo(pt.sx, pt.sy);
        }
        ctx.strokeStyle = i % 3 === 0 ? 'rgba(56, 189, 248, 0.72)' : 'rgba(16, 185, 129, 0.48)';
        ctx.lineWidth = i % 3 === 0 ? 1.5 : 1;
        ctx.stroke();

        // Point nodes on S²
        const pProj = project3D(pA.x, pA.y, pA.z);
        ctx.fillStyle = pProj.depth >= 0 ? '#67e8f9' : 'rgba(103, 232, 249, 0.35)';
        ctx.beginPath();
        ctx.arc(pProj.sx, pProj.sy, pProj.depth >= 0 ? 2.6 : 1.6, 0, Math.PI * 2);
        ctx.fill();
      }

      // Resultant 1-Step Rotor Vector from Starship 2809 Core
      if (op) {
        const axisEnd = project3D(op.netAxis.x, op.netAxis.y, op.netAxis.z);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(axisEnd.sx, axisEnd.sy);
        ctx.stroke();

        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(axisEnd.sx, axisEnd.sy, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Starship 2809 Isometric Reference Hull at Sphere Center O (0,0,0)
      ctx.fillStyle = '#0f172a';
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 13);
      ctx.lineTo(cx + 12, cy + 5);
      ctx.lineTo(cx, cy + 10);
      ctx.lineTo(cx - 12, cy + 5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.font = '11px ui-monospace, SFMono-Regular, monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'left';
      ctx.fillText(`STATEK 2809 @ S²(R=${radius}) · ROTOR O(1): ${op?.stateHash || 'S2-READY'}`, 14, 20);
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('ŻÓŁTY WEKTOR = ZWINIĘTY OPERATOR 1-KROKOWY', 14, height - 12);

      ctx.restore();
    },
    [canvasMode, omni, op, radius, segmentsCount]
  );

  useEffect(() => {
    if (workspaceMode !== 'rotor_3d') return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced || canvasMode === 'omni360') {
      drawCanvasFrame(0.6);
      return;
    }

    let raf = 0;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    const start = performance.now();

    const scheduleNext = () => {
      if (cancelled) return;
      timerId = setTimeout(() => {
        if (cancelled) return;
        raf = requestAnimationFrame((now) => {
          if (cancelled) return;
          const elapsed = (now - start) / 1000;
          drawCanvasFrame(elapsed * 0.45);
          scheduleNext();
        });
      }, 42);
    };

    drawCanvasFrame(0.35);
    scheduleNext();

    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
      cancelAnimationFrame(raf);
    };
  }, [canvasMode, drawCanvasFrame, workspaceMode]);

  return (
    <div className="space-y-6">
      {/* Workspace Mode Switcher: ARS-360 Research Lab vs 3D Rotor Sphere */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-800 bg-[#0d1118] px-4 py-2.5">
        <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-slate-400">
          MODUŁ SFERYCZNY 2809 · WYBÓR PRZESTRZENI ROBOCZEJ
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setWorkspaceMode('ars360_lab')}
            className={`px-3 py-1.5 text-xs font-mono border cursor-pointer transition-colors ${
              workspaceMode === 'ars360_lab'
                ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200 font-semibold'
                : 'border-slate-800 bg-[#07090e] text-slate-400 hover:border-slate-600 hover:text-slate-200'
            }`}
          >
            Laboratorium ARS-360 (Monografia 2809)
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('rotor_3d')}
            className={`px-3 py-1.5 text-xs font-mono border cursor-pointer transition-colors ${
              workspaceMode === 'rotor_3d'
                ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200 font-semibold'
                : 'border-slate-800 bg-[#07090e] text-slate-400 hover:border-slate-600 hover:text-slate-200'
            }`}
          >
            Silnik Sferyczny 3D &amp; Null-Node
          </button>
        </div>
      </div>

      {workspaceMode === 'ars360_lab' ? (
        <Ars360LabView />
      ) : (
        <>
      {/* Top Workspace: Live 360° Sphere Canvas + 1-Step Contraction Simulator */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Interactive 360° Sphere Viewport */}
        <section className="lg:col-span-7 border border-slate-800 bg-[#0d1118] flex flex-col">
          <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-white">
                Sferyczny Silnik Statku Kosmicznego 2809
              </h2>
              <p className="text-xs font-mono text-slate-400">
                Subagent 2809 · Redukcja O(N) odcinków do 1 kroku O(1) · Pokrycie 360° (4π sr)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setCanvasMode('sphere3d')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border cursor-pointer whitespace-nowrap ${
                  canvasMode === 'sphere3d'
                    ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300 font-semibold'
                    : 'border-slate-800 bg-[#07090e] text-slate-300 hover:border-slate-600'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Sfera 3D / Rotor S³</span>
              </button>
              <button
                type="button"
                onClick={() => setCanvasMode('omni360')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border cursor-pointer whitespace-nowrap ${
                  canvasMode === 'omni360'
                    ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300 font-semibold'
                    : 'border-slate-800 bg-[#07090e] text-slate-300 hover:border-slate-600'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Widok 360° Naraz</span>
              </button>
            </div>
          </div>

          <div className="relative flex-1 min-h-[300px] bg-[#05080f]">
            <canvas
              ref={canvasRef}
              className="w-full h-full min-h-[300px] block"
              aria-label="Wizualizacja sferycznego silnika 1-krokowego Statku 2809"
            />
          </div>

          <div className="p-3.5 border-t border-slate-800 bg-[#090d14] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
            <div>
              <div className="text-slate-400">Odcinki → Punkty</div>
              <div className="text-slate-100 font-semibold">
                {(bench?.segmentsCount ?? 0).toLocaleString('pl-PL')} →{' '}
                {(bench?.totalDiscretizedPoints ?? 0).toLocaleString('pl-PL')}
              </div>
            </div>
            <div>
              <div className="text-slate-400">Krok ewaluacji</div>
              <div className="text-cyan-400 font-semibold">1 krok · O(1)</div>
            </div>
            <div>
              <div className="text-slate-400">Przyspieszenie</div>
              <div className="text-emerald-400 font-semibold">
                {bench ? `${bench.speedupFactor}× szybciej` : '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-400">Widok sfery</div>
              <div className="text-slate-100 font-semibold">360° (0 martwych stref)</div>
            </div>
          </div>
        </section>

        {/* Right: Contraction Controls + Live Benchmark Telemetry */}
        <section className="lg:col-span-5 border border-slate-800 bg-[#0d1118] p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-semibold text-slate-100">
                Symulator Zwinięcia O(N) → O(1)
              </h3>
              <span className="text-xs font-mono text-cyan-400 tabular-nums">
                {op?.stateHash || 'S2-INIT'}
              </span>
            </div>

            <div className="space-y-2">
              <label className="block text-xs text-slate-400 font-mono">
                Liczba odcinków wejściowych (N): <strong className="text-slate-100">{segmentsCount.toLocaleString('pl-PL')}</strong>
              </label>
              <div className="flex flex-wrap gap-1.5">
                {SEGMENT_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    disabled={!isConnected || busy}
                    onClick={() => {
                      setSegmentsCount(n);
                      void handleRunFold(n, radius);
                    }}
                    className={`px-2.5 py-1 text-xs font-mono border cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                      segmentsCount === n
                        ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300 font-semibold'
                        : 'border-slate-800 bg-[#07090e] text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {n.toLocaleString('pl-PL')}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="sphere-radius-input" className="block text-xs text-slate-400 font-mono">
                  Promień sfery R
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="sphere-radius-input"
                    type="number"
                    min={1}
                    max={10000}
                    value={radius}
                    onChange={(e) => setRadius(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full bg-[#07090e] border border-slate-700 px-2.5 py-1.5 text-xs font-mono text-slate-100 tabular-nums"
                  />
                  {RADIUS_PRESETS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRadius(r)}
                      className="px-2 py-1 text-[11px] font-mono border border-slate-800 bg-[#07090e] text-slate-300 hover:border-slate-600 cursor-pointer"
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="sphere-steps-input" className="block text-xs text-slate-400 font-mono">
                  Punkty SLERP / odcinek
                </label>
                <input
                  id="sphere-steps-input"
                  type="number"
                  min={2}
                  max={64}
                  value={stepsPerSegment}
                  onChange={(e) => setStepsPerSegment(Math.max(2, Math.min(64, Number(e.target.value) || 8)))}
                  className="w-full bg-[#07090e] border border-slate-700 px-2.5 py-1.5 text-xs font-mono text-slate-100 tabular-nums"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={!isConnected || busy}
              onClick={() => void handleRunFold()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 cursor-pointer transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{busy ? 'Kompilacja rotora S³ (VPN E2E)…' : 'Zwiń odcinki do 1 kroku i uruchom benchmark'}</span>
            </button>

            {evalError && (
              <p className="text-xs font-mono text-rose-400" role="alert">
                {evalError}
              </p>
            )}
          </div>

          <div className="border-t border-slate-800 pt-4 space-y-2 text-xs font-mono tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-400">Klasyczna pętla {bench?.segmentsCount.toLocaleString('pl-PL') || 0} kroków</span>
              <span className="text-slate-200">{bench?.classicMultiStepMs ?? 0} ms</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Ewaluacja sferyczna (1 krok)</span>
              <span className="text-cyan-300 font-semibold">{bench?.sphericalOneStepQueryMs ?? 0} ms</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Błąd tożsamości |‖P‖ − R|</span>
              <span className="text-emerald-400">{bench?.maxInvariantError ?? 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Równoważność O(N) vs O(1)</span>
              <span className="text-emerald-400">{bench?.equivalenceError ?? 0}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Statek 2809 · Osłony / Napęd</span>
              <span className="text-slate-200">
                {shipTelemetry?.shieldStrengthPct ?? 96}% · {shipTelemetry?.propulsionMode || 'ION_CRUISE'}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Middle: Interactive Terminal 2809 with Full Pasteable Engine Source Code */}
      <section className="border border-slate-800 bg-[#0d1118] flex flex-col">
        <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-[#0a0e16]">
          <div className="flex items-center gap-3">
            <Terminal className="w-4 h-4 text-cyan-400" />
            <span className="font-mono text-xs font-semibold text-slate-100">
              TERMINAL 2809 · Kod Silnika Sferycznego i Konsola VPN E2E
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTerminalTab('code')}
              className={`px-3 py-1.5 text-xs font-mono border cursor-pointer whitespace-nowrap ${
                terminalTab === 'code'
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300 font-semibold'
                  : 'border-slate-800 bg-[#07090e] text-slate-300 hover:border-slate-600'
              }`}
            >
              Kod źródłowy ({sourceLines.length || '…'} linii)
            </button>
            <button
              type="button"
              onClick={() => setTerminalTab('console')}
              className={`px-3 py-1.5 text-xs font-mono border cursor-pointer whitespace-nowrap ${
                terminalTab === 'console'
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300 font-semibold'
                  : 'border-slate-800 bg-[#07090e] text-slate-300 hover:border-slate-600'
              }`}
            >
              Konsola poleceń 2809
            </button>
            <button
              type="button"
              disabled={!sourceCode}
              onClick={() => void handleCopyCode()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-500 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Skopiowano!' : 'Kopiuj kod'}</span>
            </button>
            <button
              type="button"
              disabled={!sourceCode}
              onClick={handleDownloadCode}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-500 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Pobierz .ts</span>
            </button>
          </div>
        </div>

        {terminalTab === 'code' ? (
          <div className="bg-[#05070b] p-4 font-mono text-xs overflow-auto max-h-[460px] text-slate-200 leading-relaxed">
            {loadingSource && !sourceCode ? (
              <div className="text-slate-400">Ładowanie kodu źródłowego silnika przez tunel VPN E2E…</div>
            ) : !sourceCode ? (
              <div className="flex items-center justify-between gap-3 text-slate-400">
                <span>Połącz tunel VPN E2E, aby załadować pełny kod źródłowy z Komputera Pokładowego 2809.</span>
                <button
                  type="button"
                  disabled={!isConnected || busy}
                  onClick={() => void handleRunFold()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-cyan-700 text-cyan-300 cursor-pointer"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>Pobierz kod</span>
                </button>
              </div>
            ) : (
              <pre className="m-0 whitespace-pre overflow-x-auto">
                <code>{sourceCode}</code>
              </pre>
            )}
          </div>
        ) : (
          <div className="bg-[#05070b] flex flex-col">
            <div className="p-4 space-y-3 max-h-[340px] overflow-y-auto font-mono text-xs">
              {terminalLogs.map((entry) => (
                <div key={entry.id} className="space-y-1 border-b border-slate-900 pb-2.5">
                  <div className="text-cyan-400">
                    <span className="text-slate-500">[{entry.ts}]</span> operator@2809:~$ {entry.cmd}
                  </div>
                  <pre className="whitespace-pre-wrap text-slate-200 font-mono leading-relaxed m-0">
                    {entry.output.replace(/\*\*/g, '')}
                  </pre>
                </div>
              ))}
            </div>

            <div className="p-3 border-t border-slate-800 bg-[#090d14] space-y-2.5">
              <div className="flex flex-wrap gap-2">
                {['sphere bench 25000', 'sphere render', 'null-node', 'diag', 'help'].map((cmd) => (
                  <button
                    key={cmd}
                    type="button"
                    disabled={!isConnected || busy}
                    onClick={() => void runTerminalCommand(cmd)}
                    className="px-2.5 py-1 text-[11px] font-mono border border-slate-800 bg-[#0d1118] text-slate-300 hover:border-cyan-600 hover:text-cyan-300 disabled:opacity-40 cursor-pointer"
                  >
                    {cmd}
                  </button>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runTerminalCommand(terminalInput);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={terminalInput}
                  onChange={(e) => setTerminalInput(e.target.value)}
                  disabled={!isConnected || busy}
                  placeholder="Wpisz komendę (np. sphere fold 50000, sphere code, sysinfo)…"
                  className="flex-1 bg-[#05070b] border border-slate-700 focus:border-cyan-500 focus:outline-none px-3 py-2 text-xs font-mono text-slate-100"
                />
                <button
                  type="submit"
                  disabled={!isConnected || busy || !terminalInput.trim()}
                  className="px-4 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  Wykonaj (VPN)
                </button>
              </form>
            </div>
          </div>
        )}
      </section>

      {/* Bottom: Detailed Engineering Specification of the 4 Layers */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
        <div className="border border-slate-800 bg-[#0d1118] p-4 space-y-2">
          <h4 className="font-display text-sm font-semibold text-cyan-300">
            1. Redukcja do odcinków
          </h4>
          <p className="text-slate-300 leading-relaxed">
            Każda trajektoria lotu Statku 2809, promień renderingu czy sekwencja operacji wektorowych zamieniana jest na
            elementarne odcinki <code className="text-cyan-300 font-mono">A → B</code>. Znika potrzeba utrzymywania
            ciężkich drzew sceny podczas szybkich zapytań.
          </p>
        </div>

        <div className="border border-slate-800 bg-[#0d1118] p-4 space-y-2">
          <h4 className="font-display text-sm font-semibold text-cyan-300">
            2. Punkty w sferze (‖P‖ = R)
          </h4>
          <p className="text-slate-300 leading-relaxed">
            Odcinki rozbijane są geodezyjnie (SLERP) na punkty sfery S². Każdy punkt leży w tej samej odległości R od
            centrum 2809, co daje niezmiennik tożsamości i stabilność bez rozjazdu skali.
          </p>
        </div>

        <div className="border border-slate-800 bg-[#0d1118] p-4 space-y-2">
          <h4 className="font-display text-sm font-semibold text-cyan-300">
            3. Zwinięcie O(N) → 1 krok O(1)
          </h4>
          <p className="text-slate-300 leading-relaxed">
            Dzięki łączności kwaternionów / rotorów Clifforda S³ tysiące odcinków składają się w jeden operator
            <code className="text-cyan-300 font-mono"> Q_total</code>. Odpytanie dowolnego punktu trwa zawsze 1 krok z
            błędem poniżej 10⁻¹¹.
          </p>
        </div>

        <div className="border border-slate-800 bg-[#0d1118] p-4 space-y-2">
          <h4 className="font-display text-sm font-semibold text-cyan-300">
            4. Sfera widzi 360° naraz
          </h4>
          <p className="text-slate-300 leading-relaxed">
            9-pasmowe Harmoniki Sferyczne (SH L≤2) kodują całe pole osłon, światła i zagrożeń ze wszystkich stron (4π sr)
            jednocześnie — dziób, rufa, burty, zenit i nadir bez martwych stref.
          </p>
        </div>
      </section>

      {/* Null-Node v2 Cryptographic & Octant Audit Panel */}
      <NullNodePanel
        isConnected={isConnected}
        busy={busy}
        onEvaluateNullNode={onEvaluateNullNode}
      />
        </>
      )}
    </div>
  );
};
