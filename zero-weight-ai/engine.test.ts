import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BZW_AI_METADATA,
  BastillaZeroWeightAI,
  createDefaultBastillaAI,
  planActions,
  proveGoal,
  runForwardChaining,
  solveSatFormula,
} from './engine.ts';

test('zero-weight metadata guarantees 0 neural weights and 0 external deps', () => {
  assert.equal(BZW_AI_METADATA.weightsCount, 0);
  assert.equal(BZW_AI_METADATA.requiresGpu, false);
  assert.equal(BZW_AI_METADATA.externalDependencies, 0);
});

test('horn reasoner derives fixed-point closure, detects contradictions, and builds proof trees', () => {
  const rules = [
    { id: 'R1', premises: ['A', 'B'], conclusion: 'C', label: 'Krok 1' },
    { id: 'R2', premises: ['C'], conclusion: 'D', label: 'Krok 2' },
    { id: 'R3', premises: ['D'], conclusion: '!A', label: 'Sprzeczność testowa' },
  ];
  const fwd = runForwardChaining(['A', 'B'], rules);
  assert.ok(fwd.facts.includes('C'));
  assert.ok(fwd.facts.includes('D'));
  assert.equal(fwd.contradictions.length, 1);
  assert.equal(fwd.contradictions[0].positive, 'A');

  const bwd = proveGoal('D', ['A', 'B'], rules.slice(0, 2));
  assert.equal(bwd.proved, true);
  assert.equal(bwd.depth, 2);
  assert.equal(bwd.proof?.ruleId, 'R2');

  const missing = proveGoal('Z', ['A', 'B'], rules.slice(0, 2));
  assert.equal(missing.proved, false);
  assert.equal(missing.proof, null);
});

test('DPLL SAT solver finds verified models for SAT and rejects UNSAT formulas', () => {
  const sat = solveSatFormula('(A | B) & (!A | C) & (!B | C) & (!C | D)');
  assert.equal(sat.satisfiable, true);
  assert.equal(sat.verified, true);
  assert.equal(sat.assignment.C, true);
  assert.equal(sat.assignment.D, true);

  const unsat = solveSatFormula('(A | B) & (!A | B) & (A | !B) & (!A | !B)');
  assert.equal(unsat.satisfiable, false);
  assert.equal(unsat.verified, true);

  // Graph 3-coloring style constraint for 2 connected nodes requiring distinct colors
  const diff = solveSatFormula('(R1 | G1) & (!R1 | !G1) & (R2 | G2) & (!R2 | !G2) & (!R1 | !R2) & (!G1 | !G2)');
  assert.equal(diff.satisfiable, true);
  assert.equal(diff.verified, true);
  assert.notEqual(diff.assignment.R1, diff.assignment.R2);
});

test('A* STRIPS planner always returns the lowest-cost optimal plan', () => {
  const actions = [
    { id: 'build', label: 'Build', cost: 2, preconditions: ['src'], add: ['bin'], delete: [] },
    { id: 'test', label: 'Test', cost: 1, preconditions: ['bin'], add: ['ok'], delete: [] },
    { id: 'direct', label: 'Direct', cost: 10, preconditions: ['bin'], add: ['live'], delete: [] },
    { id: 'safe', label: 'Safe', cost: 2, preconditions: ['ok'], add: ['live'], delete: [] },
  ];
  const res = planActions(['src'], ['live'], actions);
  assert.equal(res.found, true);
  assert.equal(res.optimal, true);
  assert.equal(res.totalCost, 5);
  assert.deepEqual(
    res.steps.map((s) => s.actionId),
    ['build', 'test', 'safe'],
  );

  const impossible = planActions(['src'], ['unreachable'], actions);
  assert.equal(impossible.found, false);
});

test('exact symbolic math uses BigInt rationals without floating-point drift', () => {
  const ai = new BastillaZeroWeightAI();

  const frac = ai.math('1/3 + 1/6').result;
  assert.equal(frac.simplified, '1/2');

  const floatTrap = ai.math('0.1 + 0.2').result;
  assert.equal(floatTrap.simplified, '3/10');

  const poly = ai.math('3x^3 - 2x + 5', 'x', 2).result;
  assert.equal(poly.evaluated?.exact, '25');
  assert.equal(poly.evaluated?.approx, 25);
  assert.equal(poly.derivative, '9 * x ^ 2 - 2');

  const zeroRule = ai.math('x * 0 + (x - x) + 7').result;
  assert.equal(zeroRule.simplified, '7');
});

test('NCD classifier and PPM predictor learn online with zero neural weights and low memory', () => {
  const ai = createDefaultBastillaAI();

  assert.equal(ai.classify('sprawdź zdrowie ram cpu oraz logi błędów').result.label, 'diagnostyka');
  assert.equal(ai.classify('zweryfikuj firewall tokeny i blokadę ataku').result.label, 'bezpieczeństwo');
  assert.equal(ai.classify('wyznacz najkrótszy harmonogram i kolejność zadań').result.label, 'planowanie');
  assert.equal(ai.classify('oblicz dokładną pochodną wielomianu bez zaokrągleń').result.label, 'matematyka');

  const pred = ai.predictNext('sprawdź stan', 3).result;
  assert.ok(pred.length > 0);
  assert.equal(pred[0].token, 'ram');

  // Online zero-retraining learning
  ai.trainText('muzyka', 'zagraj spokojną melodię na fortepianie w rytmie jazz');
  assert.equal(ai.classify('spokojna melodia na fortepianie jazz').result.label, 'muzyka');

  const fp = ai.footprint();
  assert.equal(fp.weightsCount, 0);
  assert.ok(fp.classifierBytes < 64 * 1024, `expected <64KB corpus, got ${fp.classifierBytes}B`);
});
