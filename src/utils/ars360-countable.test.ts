import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pair,
  unpair,
  integerIndex,
  countablePage,
  tryCountableCommand,
} from './ars360-countable.ts';

test('all pairs in 100x100 grid have unique indices and invert exactly', () => {
  const keys = new Set<string>();
  for (let x = 0; x < 100; x++) {
    for (let y = 0; y < 100; y++) {
      const index = pair(String(x), String(y));
      assert.ok(!keys.has(index));
      keys.add(index);
      assert.deepEqual(unpair(index), { x: String(x), y: String(y) });
    }
  }
});

test('first 10000 indices invert without gaps', () => {
  for (let n = 0; n < 10000; n++) {
    const { x, y } = unpair(String(n));
    assert.equal(pair(x, y), String(n));
  }
});

test('very large exact coordinate roundtrip', () => {
  const x = '9'.repeat(128);
  const y = '8'.repeat(128);
  assert.deepEqual(unpair(pair(x, y)), { x, y });
});

test('zigzag integers enumerate both directions', () => {
  const r = countablePage({ family: 'integers', count: 100 });
  assert.deepEqual(
    r.items.slice(0, 7).map((x) => x.value),
    ['0', '1', '-1', '2', '-2', '3', '-3']
  );
  for (const x of r.items) assert.equal(integerIndex(x.value as string), x.index);
});

test('quettabyte and qubibyte computed exactly', () => {
  const a = countablePage({ family: 'decimal-bytes', index: '10', count: 2 });
  const b = countablePage({ family: 'binary-bytes', index: '10', count: 2 });
  assert.equal(a.items[0].value, '1' + '0'.repeat(30));
  assert.equal(b.items[0].value, (2n ** 100n).toString());
  assert.equal('symbol' in a.items[0] && a.items[0].symbol, 'QB');
  assert.equal('symbol' in a.items[1] && a.items[1].symbol, null);
});

test('large exponent symbolic, no huge allocation', () => {
  const a = countablePage({
    family: 'decimal-bytes',
    index: '100000000000000000000000',
    count: 1,
  }).items[0];
  assert.equal(a.value, null);
  assert.equal('expression' in a && a.expression, '10^300000000000000000000000 B');
});

test('pagination and exact very large index', () => {
  const a = countablePage({ family: 'naturals', index: '9007199254740993', count: 2 });
  assert.equal(a.items[1].value, '9007199254740994');
  assert.equal(a.nextIndex, '9007199254740995');
  assert.equal(a.previousIndex, '9007199254740991');
});

test('multiples represented without infinite loop', () => {
  assert.deepEqual(
    countablePage({ family: 'multiples', step: '12', index: '4', count: 3 }).items.map(
      (x) => x.value
    ),
    ['48', '60', '72']
  );
});

test('reject unsupported families and unsafe input', () => {
  for (const x of [
    { family: 'reals' },
    { count: 101 },
    { index: '-1' },
    { index: 3 },
    { family: 'multiples', step: '0' },
    { index: '1'.repeat(257) },
  ]) {
    assert.throws(() => countablePage(x));
  }
});

test('command returns bounded enumeration and rejects malformed JSON', () => {
  assert.match(tryCountableCommand('ars nieskończoność {"family":"pairs","index":"5","count":1}')!, /5 →/);
  assert.match(tryCountableCommand('ars infinity {')!, /ARS-360/);
  assert.equal(tryCountableCommand('hello'), null);
});

test('entire set remains the same across different finite views', () => {
  const a = countablePage({ family: 'pairs', index: '0', count: 3 });
  const b = countablePage({ family: 'pairs', index: '1000', count: 5 });
  assert.deepEqual(a.universe, b.universe);
  assert.equal(a.universe.representation, 'ENTIRE_SET_SYMBOLIC');
  assert.equal(a.universe.cardinality, 'aleph_0');
  assert.equal(a.universe.materialized, false);
  assert.equal(a.universe.hasLastElement, false);
  assert.notDeepEqual(a.items, b.items);
});
