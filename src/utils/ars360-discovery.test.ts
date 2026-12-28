import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  discoverSphericalRelations,
  SphericalDiscoverySession,
  formatDiscoveryReport,
  tryDiscoveryCommand,
} from './ars360-discovery.ts';

const status = (r: ReturnType<typeof discoverSphericalRelations>, e: string) =>
  r.hypotheses.find((h) => h.expression === e)?.status;

test('zero operator data enumerates all worlds without asserting empirical facts', () => {
  const r = discoverSphericalRelations();
  assert.equal(r.mode, 'ZERO_OPERATOR_DATA');
  assert.equal(r.admissibleWorlds, 4);
  assert.equal(r.empiricalFactsDiscovered, 0);
  assert.equal(status(r, 'P'), 'HOLD');
  assert.equal(status(r, 'P OR !P'), 'KNOWN');
  assert.equal(status(r, 'P AND !P'), 'EXCLUDED');
  assert.equal(r.nextQuestion?.minimumEliminated, 2);
});

test('all antipodal points are unit vectors and complements', () => {
  const r = discoverSphericalRelations({ variables: ['A', 'B', 'C'] });
  r.worlds.forEach((w, i) => {
    const opposite = r.worlds[r.totalWorlds - 1 - i];
    assert.ok(Math.abs(w.xyz.reduce((s, x) => s + x * x, 0) - 1) < 1e-12);
    w.xyz.forEach((x, j) => assert.ok(Math.abs(x + opposite.xyz[j]) < 1e-12));
    Object.keys(w.values).forEach((k) => assert.notEqual(w.values[k], opposite.values[k]));
  });
});

test('deduces a withheld consequence from indirect premises', () => {
  const r = discoverSphericalRelations({
    variables: ['A', 'B', 'C'],
    clauses: [['A'], ['!A', 'B'], ['!B', 'C']],
  });
  assert.equal(r.admissibleWorlds, 1);
  assert.equal(status(r, 'C'), 'KNOWN');
  assert.equal(status(r, '!C'), 'EXCLUDED');
  assert.equal(r.nextQuestion, null);
});

test('unknowns have a witness and counterexample', () => {
  const r = discoverSphericalRelations();
  const p = r.hypotheses.find((h) => h.expression === 'P')!;
  assert.equal(p.witness?.P, true);
  assert.equal(p.counterexample?.P, false);
});

test('contradiction does not produce vacuous discoveries', () => {
  const r = discoverSphericalRelations({ clauses: [['P'], ['!P']] });
  assert.equal(r.ok, false);
  assert.equal(r.stopReason, 'CONFLICT');
  assert.ok(r.hypotheses.every((h) => h.status === 'CONFLICT'));
  assert.deepEqual(r.derivedKnowledge, []);
});

test('incremental learning and atomic contradiction rejection', () => {
  const s = new SphericalDiscoverySession({ clauses: [['!P', 'Q']] });
  assert.equal(status(s.reflect(), 'Q'), 'HOLD');
  assert.equal(s.observe(['P']).accepted, true);
  assert.equal(status(s.reflect(), 'Q'), 'KNOWN');
  const before = s.snapshot();
  assert.equal(s.observe(['!Q']).accepted, false);
  assert.deepEqual(s.snapshot(), before);
  assert.deepEqual(s.reflect(), new SphericalDiscoverySession(before).reflect());
});

test('rejects invalid and oversized inputs', () => {
  for (const input of [
    null,
    { variables: ['P', 'P'] },
    { variables: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] },
    { clauses: [['X']] },
    { clauses: [null] },
    { variables: ['constructor'] },
    { unknown: 1 },
  ]) {
    assert.throws(() => discoverSphericalRelations(input));
  }
});

test('an empty clause is a contradiction', () => {
  assert.equal(discoverSphericalRelations({ clauses: [[]] }).ok, false);
});

test('report discloses empty-input limits and deterministic results', () => {
  assert.match(formatDiscoveryReport(), /ZERO_OPERATOR_DATA/);
  assert.match(formatDiscoveryReport(), /nie dostarcza danych/);
  assert.deepEqual(discoverSphericalRelations(), discoverSphericalRelations());
});

test('exhaustive blind tests: no incorrect true/false conclusions, no missed fixed symbols', () => {
  const variables = ['A', 'B', 'C', 'D'];
  for (let hidden = 0; hidden < 16; hidden++) {
    for (let mask = 0; mask < 16; mask++) {
      const clauses = variables.flatMap((v, i) =>
        mask & (1 << i) ? [[(hidden & (1 << i) ? '' : '!') + v]] : []
      );
      const r = discoverSphericalRelations({ variables, clauses });
      for (let i = 0; i < 4; i++) {
        const expected = mask & (1 << i) ? (hidden & (1 << i) ? 'KNOWN' : 'EXCLUDED') : 'HOLD';
        assert.equal(status(r, variables[i]), expected);
      }
      assert.ok(
        r.worlds.some(
          (w) => w.admissible && variables.every((v, i) => w.values[v] === Boolean(hidden & (1 << i)))
        )
      );
    }
  }
});

test('discovers nontrivial contraposition without observations by truth signature', () => {
  const r = discoverSphericalRelations();
  assert.ok(r.equivalentExpressions.some((g) => g.includes('P => Q') && g.includes('!Q => !P')));
  assert.ok(r.equivalentExpressions.some((g) => g.includes('Q => P') && g.includes('!P => !Q')));
});

test('chat command works without a model or operator-provided data', () => {
  assert.match(tryDiscoveryCommand('ars odkryj')!, /ZERO_OPERATOR_DATA/);
  assert.match(tryDiscoveryCommand('ars odkryj {"variables":["A"],"clauses":[["A"]]}')!, /CONSTRAINED/);
  assert.equal(tryDiscoveryCommand('normal chat'), null);
  assert.match(tryDiscoveryCommand('ars odkryj {invalid')!, /ARS-360/);
});
