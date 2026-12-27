import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARS360UniversalEngine } from './ars-360';

const engine = new ARS360UniversalEngine();
const points = (angles: number[], prefix: string) =>
  angles.map((theta, i) => engine.createPoint(prefix + i, theta, i));
function check(a: number[], b: number[], tolerance = 0) {
  const A = points(a, 'a'), B = points(b, 'b');
  const expected = A.flatMap(x => B.map(y => engine.R(x, y)))
    .filter(r => r.residualR <= tolerance + 1e-9);
  assert.deepEqual(engine.joinSetsByR(A, B, tolerance), expected);
}
test('zero-step preserves duplicates, original order and circular boundary', () => {
  check([0, 90, 0, 359.999999999, 0.000000001, 180],
    [...Array.from({length: 40}, (_, i) => i * 7), 90, 0, 359.999999999, 0.000000001, 90]);
});
test('zero-step handles empty sets and fallback tolerance', () => {
  check([], Array(40).fill(0));
  check([0], []);
  check([359.9, 0, 180], Array.from({length: 40}, (_, i) => i * 9), 1);
});
test('zero-step matches reference on deterministic mixed inputs', () => {
  let seed = 123456;
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  for (let i = 0; i < 30; i++) {
    const b = Array.from({length: 64}, () => (next() % 360000) / 1000);
    const a = Array.from({length: 20}, (_, j) => j % 2 ? b[next() % b.length] : (next() % 360000) / 1000);
    check(a, b);
  }
});
