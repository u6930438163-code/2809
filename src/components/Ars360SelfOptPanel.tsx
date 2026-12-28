import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  Layers,
  Play,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  computeSymbolicCombinatorics,
  describeQuettaScale,
  getBuiltInAdapter,
  OuroborosEngine,
  queryDigitalPrinciplesReasoner,
  type BuiltInAdapterId,
  type EvaluationSphereReport,
  type OptimizationTrialReport,
} from '../core/ars360-self-optimization';
import { useFirebase } from '../contexts/FirebaseContext';
import { FirebaseCloudPanel } from './FirebaseCloudPanel';

const ADAPTER_OPTIONS: ReadonlyArray<{
  id: BuiltInAdapterId;
  label: string;
  domain: string;
  law: string;
}> = [
  {
    id: 'relational_join_0d',
    label: 'Indeks Relacyjny 0D',
    domain: 'Data / Query Engine',
    law: 'O(n+m+k) vs O(nm+k) + test k=nm',
  },
  {
    id: 'deterministic_lru_cache',
    label: 'Bounded LRU Cache',
    domain: 'Compute / Serving Layer',
    law: 'E[T]=h·T_hit+(1-h)·T_miss + Cache-Buster',
  },
  {
    id: 'symbolic_descriptor_adaptive',
    label: 'Deskryptor f(i)=b + Adaptive STORE',
    domain: 'Storage / Transfer',
    law: 'f(i)=b & 2^n > 2^n-1 (pigeonhole)',
  },
  {
    id: 'adaptive_batch_pipeline',
    label: 'Adaptive Chunk Batching',
    domain: 'Messaging / Telemetry RPC',
    law: 'T = N·t_w + ceil(N/B)·t_fixed',
  },
];

const STRUCTURAL_FACT_PRESETS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'equality_join', label: 'equality_join' },
  { id: 'nested_scan', label: 'nested_scan' },
  { id: 'deterministic_function', label: 'deterministic_function' },
  { id: 'repeated_queries', label: 'repeated_queries' },
  { id: 'bulk_data_transfer', label: 'bulk_data_transfer' },
  { id: 'repeated_byte_structure', label: 'repeated_byte_structure' },
  { id: 'high_entropy_possible', label: 'high_entropy_possible' },
  { id: 'per_item_overhead', label: 'per_item_overhead' },
  { id: 'batchable_stream', label: 'batchable_stream' },
  { id: 'serial_bottleneck', label: 'serial_bottleneck' },
];

function polarTrianglePoint(cx: number, cy: number, radius: number, angleDeg: number): [number, number] {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return [cx + radius * Math.cos(rad), cy + radius * Math.sin(rad)];
}

const DualTriangleSvg: React.FC<{ report: EvaluationSphereReport }> = ({ report }) => {
  const cx = 140;
  const cy = 132;
  const rMax = 92;

  const cPct = (report.triangle.capabilities?.percent ?? 0) / 100;
  const pPct = (report.triangle.performance?.percent ?? 0) / 100;
  const kPct = (report.triangle.correctness?.percent ?? 0) / 100;

  const outerC = polarTrianglePoint(cx, cy, rMax, 0);
  const outerP = polarTrianglePoint(cx, cy, rMax, 120);
  const outerK = polarTrianglePoint(cx, cy, rMax, 240);

  const midC = polarTrianglePoint(cx, cy, rMax * 0.5, 0);
  const midP = polarTrianglePoint(cx, cy, rMax * 0.5, 120);
  const midK = polarTrianglePoint(cx, cy, rMax * 0.5, 240);

  const valC = polarTrianglePoint(cx, cy, Math.max(6, rMax * cPct), 0);
  const valP = polarTrianglePoint(cx, cy, Math.max(6, rMax * pPct), 120);
  const valK = polarTrianglePoint(cx, cy, Math.max(6, rMax * kPct), 240);

  const antiC = polarTrianglePoint(cx, cy, Math.max(6, rMax * (1 - cPct)), 0);
  const antiP = polarTrianglePoint(cx, cy, Math.max(6, rMax * (1 - pPct)), 120);
  const antiK = polarTrianglePoint(cx, cy, Math.max(6, rMax * (1 - kPct)), 240);

  const pts = (a: [number, number], b: [number, number], c: [number, number]) =>
    `${a[0].toFixed(1)},${a[1].toFixed(1)} ${b[0].toFixed(1)},${b[1].toFixed(1)} ${c[0].toFixed(1)},${c[1].toFixed(1)}`;

  return (
    <svg
      viewBox="0 0 280 245"
      className="w-full max-w-[280px] mx-auto select-none"
      role="img"
      aria-label="Dual Evaluation Triangle T=(C,P,K) and Antitriangle A=(1-C,1-P,1-K)"
    >
      {/* Outer 100% boundary */}
      <polygon points={pts(outerC, outerP, outerK)} fill="#07090e" stroke="#334155" strokeWidth="1.2" />
      {/* 50% grid */}
      <polygon points={pts(midC, midP, midK)} fill="none" stroke="#1e293b" strokeDasharray="3 3" strokeWidth="1" />
      {/* Axis spokes from Point 0D */}
      <line x1={cx} y1={cy} x2={outerC[0]} y2={outerC[1]} stroke="#1e293b" strokeWidth="1" />
      <line x1={cx} y1={cy} x2={outerP[0]} y2={outerP[1]} stroke="#1e293b" strokeWidth="1" />
      <line x1={cx} y1={cy} x2={outerK[0]} y2={outerK[1]} stroke="#1e293b" strokeWidth="1" />

      {/* Antitriangle A = (1-C, 1-P, 1-K) */}
      <polygon
        points={pts(antiC, antiP, antiK)}
        fill="rgba(244, 63, 94, 0.12)"
        stroke="#f43f5e"
        strokeDasharray="4 3"
        strokeWidth="1.25"
      />

      {/* Evaluation Triangle T = (C, P, K) */}
      <polygon
        points={pts(valC, valP, valK)}
        fill="rgba(6, 182, 212, 0.22)"
        stroke="#06b6d4"
        strokeWidth="2"
      />

      {/* Point 0D Center */}
      <circle cx={cx} cy={cy} r="3" fill="#e2e8f0" />
      <text x={cx + 6} y={cy + 4} fill="#94a3b8" fontSize="9" fontFamily="monospace">
        0D
      </text>

      {/* Vertex Labels */}
      <text x={cx} y={24} textAnchor="middle" fill="#67e8f9" fontSize="10" fontFamily="monospace" fontWeight="600">
        C · {report.triangle.capabilities?.exact ?? 'null'} ({report.triangle.capabilities?.percent ?? '—'}%)
      </text>
      <text x={228} y={198} textAnchor="middle" fill="#67e8f9" fontSize="10" fontFamily="monospace" fontWeight="600">
        P · {report.triangle.performance?.exact ?? 'null'} ({report.triangle.performance?.percent ?? '—'}%)
      </text>
      <text x={52} y={198} textAnchor="middle" fill="#67e8f9" fontSize="10" fontFamily="monospace" fontWeight="600">
        K · {report.triangle.correctness?.exact ?? 'null'} ({report.triangle.correctness?.percent ?? '—'}%)
      </text>

      {/* Legend */}
      <line x1={18} y1={228} x2={34} y2={228} stroke="#06b6d4" strokeWidth="2" />
      <text x={40} y={231} fill="#cbd5e1" fontSize="9" fontFamily="monospace">
        T=(C,P,K)
      </text>
      <line x1={124} y1={228} x2={140} y2={228} stroke="#f43f5e" strokeDasharray="4 3" strokeWidth="1.5" />
      <text x={146} y={231} fill="#fda4af" fontSize="9" fontFamily="monospace">
        A=(1-C,1-P,1-K)
      </text>
    </svg>
  );
};

export const Ars360SelfOptPanel: React.FC = () => {
  const { user: firebaseUser, syncBusy, signInWithGoogle, saveArs360SessionToCloud } = useFirebase();
  const engineRef = useRef<OuroborosEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new OuroborosEngine();
  }
  const engine = engineRef.current;

  const [sphereReport, setSphereReport] = useState<EvaluationSphereReport>(() => engine.sphere.report());
  const [selectedAdapter, setSelectedAdapter] = useState<BuiltInAdapterId>('relational_join_0d');
  const [workloadSize, setWorkloadSize] = useState<number>(1200);
  const [trialsCount, setTrialsCount] = useState<number>(5);
  const [minGainPct, setMinGainPct] = useState<number>(10);
  const [horizonName, setHorizonName] = useState<string>('Multi-Adapter & Live Telemetry Verification');
  const [lastTrial, setLastTrial] = useState<OptimizationTrialReport | null>(null);
  const [batchRuns, setBatchRuns] = useState<OptimizationTrialReport[]>([]);
  const [statusNotice, setStatusNotice] = useState<string>(
    'Stan początkowy Scope v1: wszystkie 5 kryteriów w stanie UNKNOWN (0 sfabrykowanych wyników). Uruchom cykl Ouroboros, aby wykonać pomiary MEASURED.'
  );

  // Layer 1 PRINCIPLES_ONLY interactive facts
  const [activeFacts, setActiveFacts] = useState<string[]>([
    'equality_join',
    'nested_scan',
    'deterministic_function',
    'repeated_queries',
  ]);
  const [toolsCount, setToolsCount] = useState<number>(100);
  const [scaleIndex, setScaleIndex] = useState<number>(11);

  const reasoningLayer1 = useMemo(() => queryDigitalPrinciplesReasoner(activeFacts), [activeFacts]);
  const combinatorics = useMemo(() => computeSymbolicCombinatorics(toolsCount), [toolsCount]);
  const quettaDesc = useMemo(() => describeQuettaScale(scaleIndex), [scaleIndex]);

  const handleRunSingle = () => {
    const adapter = getBuiltInAdapter(selectedAdapter);
    const res = engine.runCycle(adapter, {
      trials: trialsCount,
      warmupRounds: 2,
      workloadSize,
      minImprovementPct: minGainPct,
    });
    setLastTrial(res.trialLayer2);
    setBatchRuns([...engine.recentTrials.slice(0, 6)]);
    setSphereReport(res.sphereAfter);
    setStatusNotice(
      `Cykl Ouroboros (${res.trialLayer2.adapterId}): ${res.action} · ${res.trialLayer2.baselineMedianMs} ms -> ${res.trialLayer2.candidateMedianMs} ms (${res.trialLayer2.speedup}×, +${res.trialLayer2.improvementPct}%, klasa=${res.trialLayer2.generalizationClass}, rollbackProbe=${res.trialLayer2.rollbackReady ? 'VERIFIED' : 'FAIL'}).`
    );
  };

  const handleRunAll4 = () => {
    const ids: BuiltInAdapterId[] = [
      'relational_join_0d',
      'deterministic_lru_cache',
      'symbolic_descriptor_adaptive',
      'adaptive_batch_pipeline',
    ];
    let latest: OptimizationTrialReport | null = null;
    for (const id of ids) {
      const res = engine.runCycle(getBuiltInAdapter(id), {
        trials: trialsCount,
        warmupRounds: 2,
        workloadSize,
        minImprovementPct: minGainPct,
      });
      latest = res.trialLayer2;
    }
    setLastTrial(latest);
    setBatchRuns([...engine.recentTrials.slice(0, 6)]);
    setSphereReport(engine.sphere.report());
    setStatusNotice(
      `Zakończono pakiet 4 uniwersalnych adapterów (MEASURED). Zakres v${engine.sphere.scopeVersion}: ${engine.sphere.closed ? 'ZAMKNIĘTY (100%) — gotowy do kontrolowanej ekspansji' : 'otwarte luki w Antysferze'}.`
    );
  };

  const handleExpandScope = () => {
    try {
      const nextV = engine.expandHorizon(horizonName.trim() || 'Kolejny horyzont operacyjny', minGainPct);
      const rep = engine.sphere.report();
      setSphereReport(rep);
      setStatusNotice(
        `Ekspansja Zakresu -> v${nextV} (${rep.scopeName}). Nowe kryteria w stanie UNKNOWN obniżyły procent do ${rep.globalScore?.percent ?? 0}% bez degradacji wcześniejszych dowodów.`
      );
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : 'Nie można rozszerzyć zakresu.');
    }
  };

  const handleRollbackScope = () => {
    try {
      const restoredV = engine.sphere.rollbackScope('Operator GUI scope rollback');
      const rep = engine.sphere.report();
      setSphereReport(rep);
      setStatusNotice(`Wykonano Rollback Zakresu -> przywrócono v${restoredV} (${rep.scopeName}).`);
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : 'Brak starszego snapshotu zakresu.');
    }
  };

  const toggleFact = (fact: string) => {
    setActiveFacts((prev) => (prev.includes(fact) ? prev.filter((f) => f !== fact) : [...prev, fact]));
  };

  const handleSaveToFirebase = async () => {
    if (!firebaseUser) {
      await signInWithGoogle();
      return;
    }
    if (!lastTrial) {
      setStatusNotice('Najpierw uruchom cykl Ouroboros, aby zapisać zmierzony wynik MEASURED w Firestore.');
      return;
    }
    const savedId = await saveArs360SessionToCloud(sphereReport, lastTrial);
    if (savedId) {
      setStatusNotice(`Zapisano wynik ARS-360 (${savedId}) + niezmienny dowód ledger w Firebase Firestore.`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Control & Action Strip */}
      <section className="border border-slate-800 bg-[#0d1118] p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-cyan-400">
              ARS-360 SELF-OPTIMIZATION MAX · OUROBOROS + DUAL TRIANGLE + ANTISPHERE
            </div>
            <h2 className="font-display text-lg font-semibold text-white">
              Uniwersalny Silnik Samooptymalizacji Dowolnego Systemu i Ekspansji Zakresu
            </h2>
            <p className="text-xs text-slate-300 max-w-3xl">
              Rozdział Warstwy 1 (<span className="font-mono text-cyan-300">PRINCIPLES_ONLY · 0 obserwacji</span>) od
              Warstwy 2 (<span className="font-mono text-emerald-300">MEASURED · pary naprzemienne A/B + Antysfera + żywa sonda Rollback</span>).
              Ekspansja zakresu możliwa wyłącznie po 100% zamknięciu bieżącego zakresu.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRunSingle}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Uruchom Cykl Ouroboros</span>
            </button>
            <button
              type="button"
              onClick={handleRunAll4}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-mono border border-cyan-500/60 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20 transition-colors cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Test 4 Adapterów</span>
            </button>
            <button
              type="button"
              disabled={syncBusy}
              onClick={() => void handleSaveToFirebase()}
              data-testid="ars360-save-firebase-btn"
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-mono border border-emerald-600/70 bg-emerald-950/30 text-emerald-200 hover:bg-emerald-900/40 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>
                {!firebaseUser
                  ? 'Zaloguj i zapisz w Firebase'
                  : syncBusy
                    ? 'Zapisywanie…'
                    : 'Zapisz w Firebase'}
              </span>
            </button>
            <a
              href="/assets/aistudio/ARS-360-Self-Optimization-MAX.py"
              download="ARS-360-Self-Optimization-MAX.py"
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-500/60 hover:text-cyan-300 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Pobierz Python MAX (.py)</span>
            </a>
          </div>
        </div>

        {/* Status Notice Banner */}
        <div className="border border-slate-800 bg-[#07090e] px-3.5 py-2.5 text-xs font-mono text-slate-200 flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          <span>{statusNotice}</span>
        </div>
      </section>

      {/* Main Split: Dual Evaluation Sphere (Left 5) + Ouroboros Runner & Antisphere (Right 7) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Dual Triangle T=(C,P,K) & Antitriangle A=(1-C,1-P,1-K) + Controlled Expansion */}
        <section className="lg:col-span-5 border border-slate-800 bg-[#0d1118] flex flex-col">
          <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-white">
                Dual Evaluation Sphere · Zakres v{sphereReport.scopeVersion}
              </h3>
              <p className="text-[11px] font-mono text-slate-400 truncate">{sphereReport.scopeName}</p>
            </div>
            <span
              className={`px-2 py-1 text-[10px] font-mono font-semibold border ${
                sphereReport.closed
                  ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-500/60 bg-amber-500/15 text-amber-300'
              }`}
            >
              {sphereReport.closed ? 'ZAMKNIĘTY 100%' : 'OTWARTY'}
            </span>
          </div>

          <div className="p-4 space-y-4">
            <DualTriangleSvg report={sphereReport} />

            {/* 4-Valued State Counters (Never Conflate UNKNOWN with FAIL) */}
            <div className="grid grid-cols-4 border-t border-l border-slate-800 bg-[#07090e] font-mono tabular-nums text-center">
              {[
                { label: 'PASS', value: sphereReport.counts.PASS, color: 'text-emerald-400' },
                { label: 'FAIL', value: sphereReport.counts.FAIL, color: 'text-rose-400' },
                { label: 'UNKNOWN', value: sphereReport.counts.UNKNOWN, color: 'text-amber-300' },
                { label: 'CONFLICT', value: sphereReport.counts.CONFLICT, color: 'text-fuchsia-400' },
              ].map((item) => (
                <div key={item.label} className="p-2.5 border-r border-b border-slate-800">
                  <div className="text-[10px] text-slate-400">{item.label}</div>
                  <div className={`text-base font-semibold mt-0.5 ${item.color}`}>{item.value}</div>
                </div>
              ))}
            </div>

            {/* Scope Expansion & Rollback Controls */}
            <div className="border border-slate-800 bg-[#07090e] p-3 space-y-2.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-cyan-400">
                Kontrolowana Ekspansja Zakresu (wymaga 100% PASS)
              </div>
              <input
                type="text"
                aria-label="Nazwa kolejnego horyzontu ekspansji"
                value={horizonName}
                onChange={(e) => setHorizonName(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white focus:border-cyan-500 focus:outline-none"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!sphereReport.closed}
                  onClick={handleExpandScope}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  <span>Rozszerz Zakres (v{sphereReport.scopeVersion + 1})</span>
                </button>
                <button
                  type="button"
                  disabled={!sphereReport.canRollbackScope}
                  onClick={handleRollbackScope}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-slate-700 bg-[#0d1118] text-slate-200 hover:border-amber-400 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Rollback Zakresu</span>
                </button>
              </div>
              <div className="text-[11px] font-mono text-slate-400">{sphereReport.closureMeaning}</div>
            </div>

            {/* Criteria List with Evidence & Provenance */}
            <div className="border border-slate-800 bg-[#07090e] divide-y divide-slate-800 max-h-[240px] overflow-y-auto">
              {sphereReport.criteria.map((c) => (
                <div key={c.criterionId} className="p-2.5 text-xs font-mono space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-white font-semibold">
                      {c.criterionId} <span className="text-slate-500">[{c.axis}]</span>
                    </span>
                    <span
                      className={
                        c.state === 'PASS'
                          ? 'text-emerald-400'
                          : c.state === 'FAIL'
                            ? 'text-rose-400'
                            : c.state === 'CONFLICT'
                              ? 'text-fuchsia-400'
                              : 'text-amber-300'
                      }
                    >
                      {c.state} · {c.provenance}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400">{c.description}</div>
                  {c.evidence && <div className="text-[11px] text-cyan-300/90 break-words">{c.evidence}</div>}
                </div>
              ))}
            </div>

            {/* Tamper-Evident Evidence Ledger Footer */}
            <div className="border border-slate-800 bg-[#07090e] px-3 py-2 flex items-center justify-between text-[11px] font-mono">
              <span className="text-slate-400">
                Evidence Ledger: <span className="text-white tabular-nums">{sphereReport.ledgerEntriesCount}</span> wpisów
              </span>
              <span className={sphereReport.ledgerVerified ? 'text-emerald-400' : 'text-rose-400'}>
                {sphereReport.ledgerVerified ? 'HASH-CHAIN VERIFIED' : 'CHAIN TAMPERED'}
              </span>
            </div>
          </div>
        </section>

        {/* Right: Ouroboros Universal Optimizer & Antisphere Counterexamples */}
        <section className="lg:col-span-7 border border-slate-800 bg-[#0d1118] flex flex-col">
          <div className="p-4 border-b border-slate-800">
            <h3 className="font-display text-sm font-semibold text-white">
              Warstwa 2 · Ouroboros Runner, Antysfera i Żywa Sonda Rollback (MEASURED)
            </h3>
            <p className="text-[11px] font-mono text-slate-400">
              Pary naprzemienne (A/B, B/A), dokładna weryfikacja wyjścia, test kontrprzykładów Antysfery i bitowy dowód przywrócenia stanu.
            </p>
          </div>

          {/* Adapter Config Controls */}
          <div className="p-4 border-b border-slate-800 bg-[#07090e] grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="ars-opt-adapter" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                Uniwersalny Adapter Systemu
              </label>
              <select
                id="ars-opt-adapter"
                value={selectedAdapter}
                onChange={(e) => setSelectedAdapter(e.target.value as BuiltInAdapterId)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white focus:border-cyan-500 focus:outline-none"
              >
                {ADAPTER_OPTIONS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label} ({a.domain})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="ars-opt-size" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                Rozmiar N
              </label>
              <select
                id="ars-opt-size"
                value={workloadSize}
                onChange={(e) => setWorkloadSize(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white tabular-nums focus:border-cyan-500 focus:outline-none"
              >
                <option value={600}>600</option>
                <option value={1200}>1200 (Study B)</option>
                <option value={1800}>1800</option>
              </select>
            </div>
            <div>
              <label htmlFor="ars-opt-trials" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                Próby / Cel %
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  id="ars-opt-trials"
                  aria-label="Liczba prób naprzemiennych"
                  value={trialsCount}
                  onChange={(e) => setTrialsCount(Number(e.target.value))}
                  className="w-full px-2 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white tabular-nums"
                >
                  <option value={5}>5×</option>
                  <option value={7}>7×</option>
                  <option value={9}>9×</option>
                </select>
                <select
                  aria-label="Minimalna poprawa procentowa"
                  value={minGainPct}
                  onChange={(e) => setMinGainPct(Number(e.target.value))}
                  className="w-full px-2 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white tabular-nums"
                >
                  <option value={10}>+10%</option>
                  <option value={25}>+25%</option>
                  <option value={50}>+50%</option>
                </select>
              </div>
            </div>
          </div>

          <div className="p-4 space-y-4">
            {lastTrial ? (
              <>
                {/* Measured Metrics Ribbon */}
                <div className="grid grid-cols-2 sm:grid-cols-4 border-t border-l border-slate-800 bg-[#07090e] font-mono tabular-nums">
                  <div className="p-3 border-r border-b border-slate-800">
                    <div className="text-[10px] text-slate-400">PRZED → PO (MEDIANA)</div>
                    <div className="text-sm font-semibold text-white mt-0.5">
                      {lastTrial.baselineMedianMs} → {lastTrial.candidateMedianMs} ms
                    </div>
                    <div className="text-[10px] text-slate-500">p95: {lastTrial.baselineP95Ms} → {lastTrial.candidateP95Ms} ms</div>
                  </div>
                  <div className="p-3 border-r border-b border-slate-800">
                    <div className="text-[10px] text-slate-400">PRZYSPIESZENIE</div>
                    <div className="text-sm font-semibold text-cyan-300 mt-0.5">
                      {lastTrial.speedup}× (+{lastTrial.improvementPct}%)
                    </div>
                    <div className="text-[10px] text-slate-500">Win-rate: {(lastTrial.candidateWinRate * 100).toFixed(0)}%</div>
                  </div>
                  <div className="p-3 border-r border-b border-slate-800">
                    <div className="text-[10px] text-slate-400">ROLLBACK PROBE</div>
                    <div className={`text-sm font-semibold mt-0.5 ${lastTrial.rollbackReady ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {lastTrial.rollbackReady ? 'VERIFIED' : 'FAILED'}
                    </div>
                    <div className="text-[10px] text-slate-500 truncate" title={lastTrial.rollbackProbeDetail}>
                      {lastTrial.rollbackProbeDetail}
                    </div>
                  </div>
                  <div className="p-3 border-r border-b border-slate-800">
                    <div className="text-[10px] text-slate-400">WERDYKT BRAMKI</div>
                    <div className={`text-sm font-semibold mt-0.5 ${lastTrial.accepted ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {lastTrial.accepted ? 'ACCEPTED' : 'ROLLED BACK'}
                    </div>
                    <div className="text-[10px] text-amber-300">{lastTrial.generalizationClass}</div>
                  </div>
                </div>

                {/* Gate Checklist */}
                <div className="border border-slate-800 bg-[#07090e] p-3 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono">
                  <div className="flex items-center gap-2">
                    {lastTrial.correctnessOk ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    )}
                    <span className="text-slate-200 truncate" title={lastTrial.correctnessDetail}>
                      Poprawność: {lastTrial.correctnessOk ? 'PASS' : 'FAIL'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {lastTrial.securityOk ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                    )}
                    <span className="text-slate-200 truncate" title={lastTrial.securityDetail}>
                      Bezpieczeństwo: {lastTrial.securityOk ? 'PASS' : 'FAIL'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0" />
                    <span className="text-slate-200">Pochodzenie: {lastTrial.provenance}</span>
                  </div>
                </div>

                {/* Antisphere Counterexamples Table */}
                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Antysfera · Testy Kontrprzykładów i Granic Teoretycznych</span>
                  </div>
                  <div className="overflow-x-auto border border-slate-800">
                    <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                      <thead>
                        <tr className="bg-[#07090e] border-b border-slate-800 text-[10px] uppercase text-slate-400">
                          <th className="px-3 py-2">Przypadek Antysfery</th>
                          <th className="px-3 py-2">Przed → Po (ms)</th>
                          <th className="px-3 py-2">Speedup</th>
                          <th className="px-3 py-2">Werdykt</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lastTrial.antisphereResults.map((ar) => (
                          <tr key={ar.caseName} className="border-b border-slate-800/80 last:border-b-0">
                            <td className="px-3 py-2">
                              <div className="text-white font-semibold">{ar.caseName}</div>
                              <div className="text-[11px] text-slate-400">{ar.description}</div>
                            </td>
                            <td className="px-3 py-2 text-slate-300 whitespace-nowrap">
                              {ar.baselineMs} → {ar.candidateMs}
                            </td>
                            <td className="px-3 py-2 text-cyan-300">{ar.speedup}×</td>
                            <td className="px-3 py-2">
                              <span
                                className={
                                  ar.verdict === 'PASS'
                                    ? 'text-emerald-400'
                                    : ar.verdict === 'COUNTEREXAMPLE_CONFIRMED'
                                      ? 'text-amber-300'
                                      : 'text-rose-400'
                                }
                              >
                                {ar.verdict}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ) : (
              <div className="border border-slate-800 bg-[#07090e] p-6 text-center space-y-2">
                <div className="text-xs font-mono text-slate-300">
                  Brak wykonanych pomiarów w tej sesji. Kliknij <span className="text-cyan-300">Uruchom Cykl Ouroboros</span> lub{' '}
                  <span className="text-cyan-300">Test 4 Adapterów</span>, aby uruchomić realny benchmark A/B, testy Antysfery i żywą sondę Rollback.
                </div>
              </div>
            )}

            {/* Recent Trials History */}
            {batchRuns.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                  Ostatnie pomiary (MEASURED)
                </div>
                <div className="overflow-x-auto border border-slate-800">
                  <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="bg-[#07090e] border-b border-slate-800 text-[10px] uppercase text-slate-400">
                        <th className="px-3 py-1.5">Adapter</th>
                        <th className="px-3 py-1.5">Mediana</th>
                        <th className="px-3 py-1.5">Zysk</th>
                        <th className="px-3 py-1.5">Klasa</th>
                      </tr>
                    </thead>
                    <tbody>
                      {batchRuns.map((run, idx) => (
                        <tr key={`${run.adapterId}-${idx}`} className="border-b border-slate-800/70 last:border-b-0">
                          <td className="px-3 py-1.5 text-white">{run.adapterId}</td>
                          <td className="px-3 py-1.5 text-slate-300">
                            {run.baselineMedianMs} → {run.candidateMedianMs} ms
                          </td>
                          <td className="px-3 py-1.5 text-cyan-300">
                            {run.speedup}× (+{run.improvementPct}%)
                          </td>
                          <td className="px-3 py-1.5 text-emerald-400">{run.generalizationClass}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Bottom Split: Layer 1 PRINCIPLES_ONLY Reasoner (7 cols) + Point 0D & Quettabyte Scale (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 border border-slate-800 bg-[#0d1118] flex flex-col">
          <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2">
                <Cpu className="w-4 h-4 text-cyan-400" />
                <span>Warstwa 1 · Digital Reasoner (PRINCIPLES_ONLY · 0 obserwacji)</span>
              </h3>
              <p className="text-[11px] font-mono text-slate-400">
                Wnioskowanie w przód (forward chaining) wyłącznie z praw świata cyfrowego · provenance = MODEL
              </p>
            </div>
            <span className="px-2 py-1 text-[10px] font-mono border border-cyan-500/50 bg-cyan-500/10 text-cyan-300">
              observations_used = {reasoningLayer1.observationsUsed}
            </span>
          </div>

          <div className="p-4 space-y-4">
            {/* Fact Selector Buttons */}
            <div className="flex flex-wrap gap-1.5">
              {STRUCTURAL_FACT_PRESETS.map((f) => {
                const on = activeFacts.includes(f.id);
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => toggleFact(f.id)}
                    className={`px-2.5 py-1 text-[11px] font-mono border transition-colors cursor-pointer ${
                      on
                        ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-700 bg-[#07090e] text-slate-400 hover:border-slate-500'
                    }`}
                  >
                    {on ? '✓ ' : '+ '}
                    {f.label}
                  </button>
                );
              })}
            </div>

            {/* Derived Hypotheses */}
            <div className="border border-slate-800 bg-[#07090e] divide-y divide-slate-800">
              {reasoningLayer1.hypotheses.length === 0 ? (
                <div className="p-3 text-xs font-mono text-slate-400">
                  Zaznacz fakty strukturalne (np. equality_join + nested_scan), aby wyprowadzić hipotezy z praw cyfrowych.
                </div>
              ) : (
                reasoningLayer1.hypotheses.map((h) => (
                  <div key={h.hypothesisId} className="p-3 space-y-1 text-xs font-mono">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-cyan-300 font-semibold">
                        {h.hypothesisId} · {h.title}
                      </span>
                      <span className="text-[10px] text-slate-400">{h.sourceRule}</span>
                    </div>
                    <div className="text-[11px] text-emerald-300">Zysk: {h.expectedGain}</div>
                    <div className="text-[11px] text-amber-300">Ryzyko Antysfery: {h.counterexampleRisk}</div>
                    <div className="text-[11px] text-slate-400">Strażnik: {h.requiredGuard}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>

        {/* Point 0D Symbolic Combinatorics & Open Quettabyte Scale */}
        <section className="lg:col-span-5 border border-slate-800 bg-[#0d1118] flex flex-col">
          <div className="p-4 border-b border-slate-800">
            <h3 className="font-display text-sm font-semibold text-white">
              Punkt 0D (2ⁿ−1) i Otwarta Skala U(n) = 10³ⁿ B
            </h3>
            <p className="text-[11px] font-mono text-slate-400">
              Symboliczna kombinatoryka bez materializacji podzbiorów + następnik poza Quettabajtem (10³⁰ B)
            </p>
          </div>
          <div className="p-4 space-y-4 font-mono text-xs tabular-nums">
            <div className="border border-slate-800 bg-[#07090e] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="ars-0d-tools" className="text-[10px] uppercase text-cyan-400">
                  Liczba narzędzi (n)
                </label>
                <input
                  id="ars-0d-tools"
                  type="number"
                  min={1}
                  max={10000}
                  value={toolsCount}
                  onChange={(e) => setToolsCount(Math.max(1, Math.min(10000, Number(e.target.value) || 1)))}
                  className="w-24 px-2 py-1 text-xs bg-[#0d1118] border border-slate-700 text-white text-right"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800">
                <div>
                  <div className="text-[10px] text-slate-400">Pary n(n-1)/2</div>
                  <div className="text-sm text-white font-semibold">{combinatorics.unorderedPairs}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Niepuste podzbiory 2ⁿ−1</div>
                  <div className="text-sm text-cyan-300 font-semibold">{combinatorics.nonemptySubsetsCompact}</div>
                </div>
              </div>
              <div className="text-[11px] text-slate-400">{combinatorics.note}</div>
            </div>

            <div className="border border-slate-800 bg-[#07090e] p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="ars-qb-idx" className="text-[10px] uppercase text-cyan-400">
                  Indeks skali U(n) = 10³ⁿ B
                </label>
                <input
                  id="ars-qb-idx"
                  type="number"
                  min={0}
                  max={100}
                  value={scaleIndex}
                  onChange={(e) => setScaleIndex(Math.max(0, Math.min(100, Number(e.target.value) || 0)))}
                  className="w-24 px-2 py-1 text-xs bg-[#0d1118] border border-slate-700 text-white text-right"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800">
                <div>
                  <div className="text-[10px] text-slate-400">Wzór / Symbol</div>
                  <div className="text-sm text-white font-semibold">
                    {quettaDesc.decimalFormula} ({quettaDesc.decimalSymbol})
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400">Następnik U(n+1)</div>
                  <div className="text-sm text-emerald-400 font-semibold">
                    U({quettaDesc.successorIndex}) = 10^{3 * quettaDesc.successorIndex} B
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-slate-400">{quettaDesc.note}</div>
            </div>
          </div>
        </section>
      </div>

      {/* Firebase Cloud Persistence & chan_gpt_oss Mission Notes */}
      <FirebaseCloudPanel />
    </div>
  );
};
