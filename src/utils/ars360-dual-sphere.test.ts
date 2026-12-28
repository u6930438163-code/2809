import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discoverDualSphere, tryDualSphereCommand } from './ars360-dual-sphere.ts';

test('finds right side of the screenshot equivalence from left only', () => {
  const r = discoverDualSphere({ left: 'P ⇒ Q' });
  assert.equal(r.synthesizedSide, 'right');
  assert.equal(r.right, '!Q => !P');
  assert.equal(r.globalEquivalent, true);
  assert.deepEqual(r.fullSphere.sectors, { TT: 3, TF: 0, FT: 0, FF: 1 });
  assert.equal(r.fullSphere.total, 4);
});

test('recovers left side from right only', () => {
  const r = discoverDualSphere({ right: '¬Q ⇒ ¬P' });
  assert.equal(r.synthesizedSide, 'left');
  assert.ok(r.alternatives.some((a) => a.expression === 'P => Q' && a.scope === 'GLOBAL'));
  assert.equal(r.globalEquivalent, true);
});

test('two directions independently compared', () => {
  const r = discoverDualSphere({ left: 'P => Q', right: 'Q => P' });
  assert.equal(r.verdict, 'DIFFERENT');
  assert.equal(r.counterexamples.length, 2);
  assert.equal(r.fullSphere.sectors.TF, 1);
  assert.equal(r.fullSphere.sectors.FT, 1);
});

test('conditional equivalence is not global', () => {
  const r = discoverDualSphere({ left: 'P', right: 'Q', clauses: [['!P', 'Q'], ['!Q', 'P']] });
  assert.equal(r.verdict, 'EQUIVALENT');
  assert.equal(r.globalEquivalent, false);
  assert.equal(r.counterexamples.length, 0);
  assert.equal(r.globalCounterexamples.length, 2);
});

test('contradictory constraints never prove equivalence in the admitted space', () => {
  const r = discoverDualSphere({ left: 'P', right: 'Q', clauses: [['P'], ['!P']] });
  assert.equal(r.verdict, 'CONFLICT');
  assert.equal(r.ok, false);
});

test('canonical synthesis covers non-template formulas', () => {
  const r = discoverDualSphere({ variables: ['A', 'B', 'C'], left: '(A AND B) OR (!A AND C)' });
  assert.equal(r.globalEquivalent, true);
  assert.equal(r.fullSphere.total, 8);
  assert.equal(r.fullSphere.sectors.TT, 4);
  assert.equal(r.fullSphere.sectors.FF, 4);
});

test('sphere retains every interpretation and pairs exact antipodes', () => {
  const r = discoverDualSphere({ variables: ['A', 'B', 'C'], left: 'A XOR B' });
  for (let i = 0; i < r.fullSphere.total; i++) {
    const a = r.fullSphere.worlds[i];
    const b = r.fullSphere.worlds[r.fullSphere.total - 1 - i];
    assert.ok(a.xyz.every((x, j) => Math.abs(x + b.xyz[j]) < 1e-12));
  }
  assert.equal(
    Object.values(r.fullSphere.sectors).reduce((a, b) => a + b),
    8
  );
});

test('zero input demo and malformed expressions handled', () => {
  assert.equal(discoverDualSphere().globalEquivalent, true);
  for (const left of ['P;Q', 'P => R', 'P Q', '(P', 'P =>', '!'.repeat(70) + 'P']) {
    assert.throws(() => discoverDualSphere({ left }));
  }
  assert.match(tryDualSphereCommand('ars dual')!, /EQUIVALENT/);
  assert.equal(tryDualSphereCommand('ordinary chat'), null);
});

test('constants and implication precedence', () => {
  assert.equal(discoverDualSphere({ left: 'P OR !P', right: 'TRUE' }).globalEquivalent, true);
  assert.equal(discoverDualSphere({ left: 'P => Q => P', right: 'TRUE' }).globalEquivalent, true);
  assert.equal(
    discoverDualSphere({ left: 'P AND Q OR !P', right: '!P OR Q' }).globalEquivalent,
    true
  );
});

test('reconstructs all 16 Boolean functions of two variables by canonical synthesis', () => {
  for (let mask = 0; mask < 16; mask++) {
    const terms = Array.from({ length: 4 }, (_, i) => i)
      .filter((i) => mask & (1 << i))
      .map((i) => '(' + (i & 1 ? 'P' : '!P') + ' AND ' + (i & 2 ? 'Q' : '!Q') + ')');
    const r = discoverDualSphere({ left: terms.join(' OR ') || 'FALSE' });
    assert.equal(r.globalEquivalent, true);
    assert.equal(r.fullSphere.total, 4);
    assert.equal(r.fullSphere.sectors.TT, terms.length);
  }
});
