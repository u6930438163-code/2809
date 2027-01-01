/**
 * Bastilla Zero-Weight AI (BZW-AI) — CLI & Performance Benchmark
 * Usage:
 *   npm run bzw -- demo
 *   npm run bzw -- benchmark
 *   npm run bzw -- math "(3x^3 - 2x + 1)" 2
 *   npm run bzw -- sat "(A | B) & (!A | C) & (!B | !C)"
 *   npm run bzw -- classify "sprawdź stan ram i błędy serwera"
 */

import { BZW_AI_METADATA, createDefaultBastillaAI, type ActionDef, type HornRule } from './engine.ts';

function kb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function runDemo(): void {
  const ai = createDefaultBastillaAI();

  const rules: HornRule[] = [
    { id: 'R1', premises: ['no_gpu', 'zero_weights'], conclusion: 'low_energy', label: 'Brak GPU i wag = niska energia' },
    { id: 'R2', premises: ['low_energy', 'exact_solver'], conclusion: 'verifiable_ai', label: 'Niska energia + dokładny solver' },
    { id: 'R3', premises: ['verifiable_ai', 'online_ncd'], conclusion: 'bastilla_ready', label: 'Gotowość BZW-AI' },
  ];
  const facts = ['no_gpu', 'zero_weights', 'exact_solver', 'online_ncd'];
  const proof = ai.prove('bastilla_ready', facts, rules);

  const sat = ai.solveSat('(A | B) & (!A | C) & (!B | C) & (!C | D)');
  const math = ai.math('3x^3 - 2x^2 + (1/2)x + 7', 'x', 2);

  const actions: ActionDef[] = [
    { id: 'build', label: 'Zbuduj kod', cost: 2, preconditions: ['source_ready'], add: ['artifact'], delete: [] },
    { id: 'test', label: 'Uruchom testy', cost: 1, preconditions: ['artifact'], add: ['verified'], delete: [] },
    { id: 'deploy_fast', label: 'Wdróż bezpośrednio', cost: 10, preconditions: ['artifact'], add: ['live'], delete: [] },
    { id: 'deploy_safe', label: 'Wdróż po testach', cost: 2, preconditions: ['verified'], add: ['live'], delete: [] },
  ];
  const plan = ai.plan(['source_ready'], ['live'], actions);
  const cls = ai.classify('uruchom diagnostykę serwera ram i cpu');
  const next = ai.predictNext('sprawdź stan ram');

  console.log(
    JSON.stringify(
      {
        meta: BZW_AI_METADATA,
        footprint: ai.footprint(),
        logicProof: proof.result,
        sat: sat.result,
        math: math.result,
        plan: plan.result,
        classification: cls.result,
        nextToken: next.result,
      },
      null,
      2,
    ),
  );
}

function runBenchmark(): void {
  const memBefore = process.memoryUsage();
  const ai = createDefaultBastillaAI();

  const rules: HornRule[] = [];
  for (let i = 0; i < 40; i += 1) {
    rules.push({ id: `R${i}`, premises: [`s${i}`], conclusion: `s${i + 1}` });
  }

  const actions: ActionDef[] = [
    { id: 'a1', cost: 1, preconditions: ['p0'], add: ['p1'], delete: [] },
    { id: 'a2', cost: 2, preconditions: ['p1'], add: ['p2'], delete: [] },
    { id: 'a3', cost: 6, preconditions: ['p0'], add: ['goal'], delete: [] },
    { id: 'a4', cost: 1, preconditions: ['p2'], add: ['goal'], delete: [] },
  ];

  const runs = 1000;
  const bench = (name: string, fn: () => void) => {
    const start = process.hrtime.bigint();
    for (let i = 0; i < runs; i += 1) fn();
    const elapsedNs = Number(process.hrtime.bigint() - start);
    const totalMs = elapsedNs / 1_000_000;
    const perOpUs = elapsedNs / runs / 1_000;
    const opsPerSec = Math.round(runs / (totalMs / 1000));
    return { name, runs, totalMs: Number(totalMs.toFixed(2)), perOpUs: Number(perOpUs.toFixed(1)), opsPerSec };
  };

  const results = [
    bench('Horn Inference (40 reguł)', () => ai.infer(['s0'], rules)),
    bench('DPLL SAT (4 klauzule)', () => ai.solveSat('(A | B) & (!A | C) & (!B | C) & (!C | D)')),
    bench('A* Optimal Planner', () => ai.plan(['p0'], ['goal'], actions)),
    bench('Symbolic Math + d/dx', () => ai.math('3x^3 - 2x^2 + (1/2)x + 7', 'x', 2)),
    bench('NCD Classifier (LZ77)', () => ai.classify('sprawdź bezpieczeństwo tokenów i firewall')),
    bench('PPM Next-Token Predictor', () => ai.predictNext('sprawdź stan ram', 3)),
  ];

  const memAfter = process.memoryUsage();
  const fp = ai.footprint();

  console.log(`\n=== ${BZW_AI_METADATA.name} v${BZW_AI_METADATA.version} — BENCHMARK ===`);
  console.log(`Wagi sieci neuronowej: ${fp.weightsCount}`);
  console.log(`Pamięć danych modelu (NCD): ${kb(fp.classifierBytes)} (${fp.classifierExamples} przykładów, ${fp.classifierLabels} klas)`);
  console.log(`Konteksty PPM: ${fp.predictor.contexts} | Słownik: ${fp.predictor.vocabulary} tokenów`);
  console.log(`Delta heapUsed po benchmarku: ${kb(Math.max(0, memAfter.heapUsed - memBefore.heapUsed))}`);
  console.log(`Całkowity RSS procesu Node: ${(memAfter.rss / (1024 * 1024)).toFixed(1)} MB\n`);
  for (const r of results) {
    console.log(
      `- ${r.name.padEnd(28)} ${String(r.perOpUs).padStart(7)} µs/op | ${String(r.opsPerSec).padStart(9)} op/s | ${r.totalMs} ms / ${r.runs} wykonań`,
    );
  }
}

const [cmd = 'demo', arg1 = '', arg2 = ''] = process.argv.slice(2);
const ai = createDefaultBastillaAI();

switch (cmd) {
  case 'demo':
    runDemo();
    break;
  case 'benchmark':
    runBenchmark();
    break;
  case 'math':
    console.log(JSON.stringify(ai.math(arg1 || '3x^3 - 2x + 1', 'x', arg2 ? Number(arg2) : undefined), null, 2));
    break;
  case 'sat':
    console.log(JSON.stringify(ai.solveSat(arg1 || '(A | B) & (!A | !B)'), null, 2));
    break;
  case 'classify':
    console.log(JSON.stringify(ai.classify(arg1 || 'sprawdź stan serwera i logi'), null, 2));
    break;
  default:
    console.error('Użycie: npm run bzw -- demo | benchmark | math "<expr>" [x] | sat "<cnf>" | classify "<tekst>"');
    process.exitCode = 1;
}
