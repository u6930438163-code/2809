import React, { useMemo, useState } from 'react';
import { Calculator, Cpu, GitBranch, Play, Plus, Route, Sparkles } from 'lucide-react';
import {
  BZW_AI_METADATA,
  createDefaultBastillaAI,
  type ActionDef,
  type HornRule,
} from '../../zero-weight-ai/engine';

type EngineMode = 'logic' | 'sat' | 'math' | 'planner' | 'ncd';

const DEFAULT_FACTS = 'brak_gpu, zero_wag, dokladny_solver, klasyfikator_ncd';
const DEFAULT_RULES = `brak_gpu & zero_wag => niska_energia | Brak GPU i wag oznacza niskie zużycie energii
niska_energia & dokladny_solver => weryfikowalne_ai | Deterministyczny solver bez halucynacji
weryfikowalne_ai & klasyfikator_ncd => bastilla_bzw_gotowa | Pełny rdzeń BZW-AI aktywny`;
const DEFAULT_GOAL = 'bastilla_bzw_gotowa';

const DEFAULT_SAT = '(A | B) & (!A | C) & (!B | C) & (!C | D)';
const DEFAULT_MATH = '3x^3 - 2x^2 + (1/2)x + 7';

const DEFAULT_PLAN_ACTIONS: ActionDef[] = [
  { id: 'build', label: 'Zbuduj kod', cost: 2, preconditions: ['source_ready'], add: ['artifact'], delete: [] },
  { id: 'test', label: 'Uruchom testy', cost: 1, preconditions: ['artifact'], add: ['verified'], delete: [] },
  { id: 'deploy_direct', label: 'Wdróż bez testów', cost: 10, preconditions: ['artifact'], add: ['live'], delete: [] },
  { id: 'deploy_safe', label: 'Wdróż po testach', cost: 2, preconditions: ['verified'], add: ['live'], delete: [] },
];

function parseRulesText(raw: string): HornRule[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, idx) => {
      const [body, label] = line.split('|').map((s) => s.trim());
      const [lhs, rhs] = (body ?? '').split('=>').map((s) => s.trim());
      const premises = (lhs ?? '')
        .split('&')
        .map((p) => p.trim())
        .filter(Boolean);
      return {
        id: `R${idx + 1}`,
        premises,
        conclusion: rhs ?? '',
        label,
      };
    })
    .filter((r) => r.premises.length > 0 && r.conclusion.length > 0);
}

export function ZeroWeightAiLab() {
  const ai = useMemo(() => createDefaultBastillaAI(), []);
  const [mode, setMode] = useState<EngineMode>('logic');

  // Logic state
  const [factsInput, setFactsInput] = useState(DEFAULT_FACTS);
  const [rulesInput, setRulesInput] = useState(DEFAULT_RULES);
  const [goalInput, setGoalInput] = useState(DEFAULT_GOAL);

  // SAT state
  const [satInput, setSatInput] = useState(DEFAULT_SAT);

  // Math state
  const [mathInput, setMathInput] = useState(DEFAULT_MATH);
  const [mathX, setMathX] = useState('2');

  // Planner state
  const [planStart, setPlanStart] = useState('source_ready');
  const [planGoal, setPlanGoal] = useState('live');

  // NCD / PPM state
  const [ncdQuery, setNcdQuery] = useState('sprawdź stan ram cpu oraz błędy w logach');
  const [trainLabel, setTrainLabel] = useState('nowa_klasa');
  const [trainText, setTrainText] = useState('');
  const [trainRevision, setTrainRevision] = useState(0);

  const logicOut = useMemo(() => {
    const facts = factsInput.split(',').map((s) => s.trim()).filter(Boolean);
    const rules = parseRulesText(rulesInput);
    const forward = ai.infer(facts, rules);
    const proof = ai.prove(goalInput, facts, rules);
    return { forward, proof };
  }, [ai, factsInput, rulesInput, goalInput]);

  const satOut = useMemo(() => {
    try {
      return { ok: true as const, data: ai.solveSat(satInput) };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : 'Błąd formuły CNF' };
    }
  }, [ai, satInput]);

  const mathOut = useMemo(() => {
    try {
      const parsedX = mathX.trim() === '' ? undefined : Number(mathX);
      return {
        ok: true as const,
        data: ai.math(mathInput, 'x', parsedX !== undefined && Number.isFinite(parsedX) ? parsedX : undefined),
      };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : 'Błąd wyrażenia' };
    }
  }, [ai, mathInput, mathX]);

  const planOut = useMemo(() => {
    const start = planStart.split(',').map((s) => s.trim()).filter(Boolean);
    const goal = planGoal.split(',').map((s) => s.trim()).filter(Boolean);
    return ai.plan(start, goal, DEFAULT_PLAN_ACTIONS);
  }, [ai, planStart, planGoal]);

  const ncdOut = useMemo(() => {
    void trainRevision;
    const cls = ai.classify(ncdQuery);
    const next = ai.predictNext(ncdQuery, 4);
    const fp = ai.footprint();
    return { cls, next, fp };
  }, [ai, ncdQuery, trainRevision]);

  const handleTrainSample = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trainLabel.trim() || !trainText.trim()) return;
    ai.trainText(trainLabel.trim(), trainText.trim());
    setTrainText('');
    setTrainRevision((v) => v + 1);
  };

  const tabs: Array<{ id: EngineMode; label: string; icon: React.ReactNode }> = [
    { id: 'logic', label: 'Dedukcja (Horn)', icon: <GitBranch className="w-3.5 h-3.5" /> },
    { id: 'sat', label: 'Solver SAT (DPLL)', icon: <Cpu className="w-3.5 h-3.5" /> },
    { id: 'math', label: 'Matematyka BigInt', icon: <Calculator className="w-3.5 h-3.5" /> },
    { id: 'planner', label: 'Planner A*', icon: <Route className="w-3.5 h-3.5" /> },
    { id: 'ncd', label: 'NCD + PPM Online', icon: <Sparkles className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-4">
      <div className="p-4 sm:p-5 bg-[#0b1018] border border-slate-800 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white font-display">
              {BZW_AI_METADATA.name} · v{BZW_AI_METADATA.version}
            </h3>
            <p className="text-xs text-slate-400 mt-1 max-w-2xl leading-relaxed">
              Deterministyczny i informacyjno-teoretyczny rdzeń AI działający lokalnie w CPU i kilobajtach RAM:
              zero wag neuronowych, zero GPU, 100% weryfikowalnych wyników (dedukcja, SAT, A*, algebra dokładna, NCD/PPM).
            </p>
          </div>
          <div className="grid grid-cols-3 gap-2 text-[11px] font-mono shrink-0">
            <div className="px-2.5 py-1.5 bg-[#06090f] border border-slate-800">
              <div className="text-slate-500">Wagi</div>
              <div className="text-emerald-400 font-semibold tabular-nums">0</div>
            </div>
            <div className="px-2.5 py-1.5 bg-[#06090f] border border-slate-800">
              <div className="text-slate-500">GPU</div>
              <div className="text-cyan-300 font-semibold">NIE</div>
            </div>
            <div className="px-2.5 py-1.5 bg-[#06090f] border border-slate-800">
              <div className="text-slate-500">Korpus</div>
              <div className="text-cyan-300 font-semibold tabular-nums">
                {(ncdOut.fp.classifierBytes / 1024).toFixed(1)} KB
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-800/80">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMode(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
                mode === tab.id
                  ? 'bg-cyan-950/60 border-cyan-500 text-cyan-200'
                  : 'bg-[#06090f] border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {mode === 'logic' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 bg-[#0b1018] border border-slate-800 space-y-3">
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Fakty początkowe (oddzielone przecinkiem)</label>
              <input
                value={factsInput}
                onChange={(e) => setFactsInput(e.target.value)}
                className="w-full px-3 py-2 bg-[#06090f] border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Reguły Horna (p1 & p2 =&gt; wniosek | opis)</label>
              <textarea
                rows={4}
                value={rulesInput}
                onChange={(e) => setRulesInput(e.target.value)}
                className="w-full px-3 py-2 bg-[#06090f] border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Cel do udowodnienia</label>
              <input
                value={goalInput}
                onChange={(e) => setGoalInput(e.target.value)}
                className="w-full px-3 py-2 bg-[#06090f] border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <div className="p-4 bg-[#0b1018] border border-slate-800 space-y-3 font-mono text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className={logicOut.proof.result.proved ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                {logicOut.proof.result.proved ? 'UDOWODNIONO' : 'BRAK DOWODU'}
              </span>
              <span className="text-slate-400 tabular-nums">{logicOut.proof.latencyUs} µs</span>
            </div>
            <pre className="p-3 bg-[#06090f] border border-slate-800 text-cyan-200 whitespace-pre-wrap overflow-x-auto leading-relaxed">
              {logicOut.proof.result.formattedProof}
            </pre>
            <div className="text-[11px] text-slate-400">
              Wyprowadzone fakty: {logicOut.forward.result.derived.join(', ') || 'brak'} · Sprzeczności:{' '}
              <span className={logicOut.forward.result.contradictions.length > 0 ? 'text-rose-400' : 'text-emerald-400'}>
                {logicOut.forward.result.contradictions.length}
              </span>
            </div>
          </div>
        </div>
      )}

      {mode === 'sat' && (
        <div className="p-4 bg-[#0b1018] border border-slate-800 space-y-3">
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">Formuła CNF (np. (A | B) &amp; (!A | C) &amp; (!B | !C))</label>
            <input
              value={satInput}
              onChange={(e) => setSatInput(e.target.value)}
              className="w-full px-3 py-2 bg-[#06090f] border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
            />
          </div>
          {!satOut.ok ? (
            <div className="p-3 bg-rose-950/30 border border-rose-800/60 text-xs font-mono text-rose-300">{satOut.error}</div>
          ) : (
            <div className="space-y-3 font-mono text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <span className={satOut.data.result.satisfiable ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                  {satOut.data.result.satisfiable ? 'SAT (SPEŁNIALNA · ZWERYFIKOWANA)' : 'UNSAT (SPRZECZNA)'}
                </span>
                <span className="text-slate-400 tabular-nums">
                  {satOut.data.latencyUs} µs · decyzje: {satOut.data.result.decisions} · unit prop: {satOut.data.result.unitPropagations}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {Object.entries(satOut.data.result.assignment).map(([k, v]) => (
                  <div key={k} className="px-3 py-2 bg-[#06090f] border border-slate-800 flex items-center justify-between">
                    <span className="text-slate-300">{k}</span>
                    <span className={v ? 'text-emerald-400 font-semibold' : 'text-slate-500'}>{v ? 'TRUE' : 'FALSE'}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'math' && (
        <div className="p-4 bg-[#0b1018] border border-slate-800 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px] gap-3">
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Wyrażenie symboliczne (obsługa BigInt ułamków, np. 0.1 + 0.2)</label>
              <input
                value={mathInput}
                onChange={(e) => setMathInput(e.target.value)}
                className="w-full px-3 py-2 bg-[#06090f] border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Wartość x</label>
              <input
                value={mathX}
                onChange={(e) => setMathX(e.target.value)}
                className="w-full px-3 py-2 bg-[#06090f] border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>
          {!mathOut.ok ? (
            <div className="p-3 bg-rose-950/30 border border-rose-800/60 text-xs font-mono text-rose-300">{mathOut.error}</div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-xs">
              <div className="p-3 bg-[#06090f] border border-slate-800">
                <div className="text-[10px] text-slate-500 mb-1">Uproszczenie (dokładne)</div>
                <div className="text-cyan-300 break-words">{mathOut.data.result.simplified}</div>
              </div>
              <div className="p-3 bg-[#06090f] border border-slate-800">
                <div className="text-[10px] text-slate-500 mb-1">Pochodna d/dx</div>
                <div className="text-emerald-300 break-words">{mathOut.data.result.derivative}</div>
              </div>
              <div className="p-3 bg-[#06090f] border border-slate-800">
                <div className="text-[10px] text-slate-500 mb-1">f({mathX || 'x'}) · {mathOut.data.latencyUs} µs</div>
                <div className="text-white break-words">
                  {mathOut.data.result.evaluated ? `${mathOut.data.result.evaluated.exact} (≈ ${mathOut.data.result.evaluated.approx})` : '—'}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'planner' && (
        <div className="p-4 bg-[#0b1018] border border-slate-800 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Stan początkowy</label>
              <input
                value={planStart}
                onChange={(e) => setPlanStart(e.target.value)}
                className="w-full px-3 py-2 bg-[#06090f] border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Stan docelowy</label>
              <input
                value={planGoal}
                onChange={(e) => setPlanGoal(e.target.value)}
                className="w-full px-3 py-2 bg-[#06090f] border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>
          </div>
          <div className="font-mono text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <span className={planOut.result.found ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                {planOut.result.found ? `PLAN OPTYMALNY · koszt ${planOut.result.totalCost}` : 'BRAK PLANU'}
              </span>
              <span className="text-slate-400 tabular-nums">
                {planOut.latencyUs} µs · rozwinięte węzły: {planOut.result.expandedNodes}
              </span>
            </div>
            <div className="space-y-1.5">
              {planOut.result.steps.map((step, i) => (
                <div key={`${step.actionId}-${i}`} className="px-3 py-2 bg-[#06090f] border border-slate-800 flex items-center justify-between gap-2">
                  <span className="text-cyan-300 flex items-center gap-2">
                    <Play className="w-3 h-3 shrink-0" />
                    {i + 1}. {step.label} ({step.actionId})
                  </span>
                  <span className="text-slate-400 tabular-nums">koszt: {step.cost}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {mode === 'ncd' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-4 bg-[#0b1018] border border-slate-800 space-y-3">
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Zapytanie tekstowe (klasyfikacja NCD LZ77 + predykcja PPM)</label>
              <input
                value={ncdQuery}
                onChange={(e) => setNcdQuery(e.target.value)}
                className="w-full px-3 py-2 bg-[#06090f] border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <form onSubmit={handleTrainSample} className="pt-2 border-t border-slate-800 space-y-2">
              <div className="text-[11px] font-mono text-slate-400">Naucz online (0 epok, 0 gradientów, natychmiastowa pamięć):</div>
              <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr_auto] gap-2">
                <input
                  value={trainLabel}
                  onChange={(e) => setTrainLabel(e.target.value)}
                  placeholder="klasa"
                  className="px-2.5 py-1.5 bg-[#06090f] border border-slate-700 text-xs font-mono text-slate-100"
                />
                <input
                  value={trainText}
                  onChange={(e) => setTrainText(e.target.value)}
                  placeholder="przykład zdania..."
                  className="px-2.5 py-1.5 bg-[#06090f] border border-slate-700 text-xs font-mono text-slate-100"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1 px-3 py-1.5 bg-cyan-950/60 border border-cyan-500 text-xs font-mono text-cyan-200 hover:bg-cyan-900/60 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Dodaj
                </button>
              </div>
            </form>
          </div>

          <div className="p-4 bg-[#0b1018] border border-slate-800 space-y-3 font-mono text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-emerald-400 font-semibold">
                KLASA: {ncdOut.cls.result.label} ({Math.round(ncdOut.cls.result.confidence * 100)}%)
              </span>
              <span className="text-slate-400 tabular-nums">{ncdOut.cls.latencyUs} µs</span>
            </div>
            <div className="space-y-1">
              {ncdOut.cls.result.distances.map((d) => (
                <div key={d.label} className="flex items-center justify-between px-2.5 py-1 bg-[#06090f] border border-slate-800">
                  <span className="text-slate-300">{d.label}</span>
                  <span className="text-cyan-300 tabular-nums">NCD {d.ncd.toFixed(3)}</span>
                </div>
              ))}
            </div>
            <div className="pt-2 border-t border-slate-800">
              <div className="text-[11px] text-slate-500 mb-1">Następny token (PPM rzędu {ncdOut.fp.predictor.maxOrder}):</div>
              <div className="flex flex-wrap gap-1.5">
                {ncdOut.next.result.map((c) => (
                  <span key={`${c.token}-${c.order}`} className="px-2 py-0.5 bg-[#06090f] border border-slate-700 text-cyan-200">
                    {c.token} ({Math.round(c.probability * 100)}%)
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
