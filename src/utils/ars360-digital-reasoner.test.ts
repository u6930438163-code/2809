import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  analyzeDigitalFacts,
  queryDigitalPrinciples,
  querySphericalIndex,
  reconstructOrderedFragments,
  createVirtualDescriptor,
  serializeVirtualDescriptor,
  readVirtualSlice,
  computeMediaTargetSize,
  evaluateAdaptiveCompressionHeuristic,
  tryDigitalReasonerCommand,
  trySphericalIndexCommand,
  VIRTUAL_MAX_CHUNK,
} from './ars360-digital-reasoner.ts';

test('digital reasoner computes exact quettabyte bits and transfer lower bound', () => {
  const r = analyzeDigitalFacts({ bytes: (10n ** 30n).toString(), bytes_per_second: '1000000000' });
  assert.equal(r.verdict, 'CONSISTENT');
  assert.equal(r.facts.bits.value, (8n * 10n ** 30n).toString());
  assert.equal(r.facts.transfer_seconds_lower_bound.value, (10n ** 21n).toString());
});

test('digital reasoner computes exact 16K raster and 1 TB sparse ratio', () => {
  const r = analyzeDigitalFacts({
    bytes: '1000000000000',
    data_extent_bytes: '3149824',
    width: 1920,
    height: 1080,
    target_width: 15360,
    target_height: 8640,
    bits_per_pixel: 24,
  });
  assert.equal(r.facts.pixel_ratio.value, '64');
  assert.equal(r.facts.target_pixels.value, '132710400');
  assert.equal(r.facts.logical_hole_bytes.value, '999996850176');
  assert.equal(r.facts.logical_to_extent_ratio.value, '244140625/769');
});

test('digital reasoner detects conflicts and enforces HOLD checks with zero data', () => {
  assert.equal(analyzeDigitalFacts({ bytes: '1', bits: '9' }).verdict, 'CONFLICT');
  const empty = analyzeDigitalFacts({});
  assert.deepEqual(empty.facts, {});
  assert.ok(empty.checks.every((c) => c.status === 'HOLD'));
  const principles = queryDigitalPrinciples('compression');
  assert.equal(principles.mode, 'PRINCIPLES_ONLY');
  assert.equal(principles.observations_used, 0);
  assert.ok('compression' in principles.topics);
});

test('digital reasoner rejects invalid values', () => {
  for (const x of [
    { bytes: -1 },
    { width: 0 },
    { bytes: '2', data_extent_bytes: '3' },
    { extra: 1 },
  ]) {
    assert.throws(() => analyzeDigitalFacts(x));
  }
});

test('spherical index preserves ACBDEF non-alphabetical order and stitches fragments', () => {
  const res = querySphericalIndex(['A', 'C', 'B', 'D', 'E', 'F'], 'D');
  assert.equal(res.found, true);
  assert.equal(res.primary?.position, 4);
  assert.equal(res.primary?.angleDeg, 180);
  assert.deepEqual(res.backward, ['B', 'C', 'A']);
  assert.deepEqual(res.forward, ['E', 'F']);
  assert.deepEqual(res.cyclicForward, ['E', 'F', 'A', 'C', 'B']);
  assert.deepEqual(res.cyclicBackward, ['B', 'C', 'A', 'F', 'E']);

  const stitched = reconstructOrderedFragments([
    ['A', 'C', 'B'],
    ['B', 'D', 'E'],
    ['E', 'F', 'G'],
  ]);
  assert.equal(stitched.status, 'RECONSTRUCTED');
  assert.deepEqual(stitched.sequence, ['A', 'C', 'B', 'D', 'E', 'F', 'G']);

  const cyclic = reconstructOrderedFragments([
    ['A', 'B'],
    ['B', 'A'],
  ]);
  assert.equal(cyclic.status, 'CONFLICT');
});

test('virtual 1 QB file descriptor from 0 B and 1 B reads exact head and tail slices', () => {
  const qb = 10n ** 30n;
  const d0 = createVirtualDescriptor(new Uint8Array(0), qb);
  const d1 = createVirtualDescriptor(Uint8Array.of(0x42), qb);
  assert.equal(serializeVirtualDescriptor(d0).length, 151);
  assert.equal(serializeVirtualDescriptor(d1).length, 152);
  assert.deepEqual(readVirtualSlice(d0, qb - 16n, 16), new Uint8Array(16));
  const tail1 = readVirtualSlice(d1, qb - 16n, 16);
  assert.equal(tail1.length, 16);
  assert.ok(tail1.every((b) => b === 0x42));
  assert.throws(() => createVirtualDescriptor(Uint8Array.of(1, 2), 10n));
  assert.throws(() => readVirtualSlice(d1, -1n, 1));
  assert.throws(() => readVirtualSlice(d1, 0n, VIRTUAL_MAX_CHUNK + 1));
});

test('media scale target geometry and adaptive compression heuristic', () => {
  assert.deepEqual(computeMediaTargetSize(1920, 1080, '8k', 'canvas'), [7680, 4320]);
  assert.deepEqual(computeMediaTargetSize(1920, 1080, '16k', 'canvas'), [15360, 8640]);
  const [w, h] = computeMediaTargetSize(1055, 1491, '8k', 'long-edge');
  assert.equal(h, 7680);
  assert.equal(w % 2, 0);
  assert.equal(w, 5434);

  const repetitive = new Uint8Array(16384).fill(0x41);
  assert.equal(evaluateAdaptiveCompressionHeuristic(repetitive).recommended, 'DEFLATE');

  // High-entropy LCG pseudo-random buffer
  const randomBuf = new Uint8Array(16384);
  let state = 2809;
  for (let i = 0; i < randomBuf.length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    randomBuf[i] = (state >>> 24) & 0xff;
  }
  assert.equal(evaluateAdaptiveCompressionHeuristic(randomBuf).recommended, 'STORE');
});

test('digital reasoner and spherical index chat commands work deterministically', () => {
  assert.match(tryDigitalReasonerCommand('ars zasady compression')!, /PRINCIPLES_ONLY/);
  assert.match(
    tryDigitalReasonerCommand('ars reasoner {"bytes":"1000000000","bytes_per_second":"1000000000"}')!,
    /transfer_seconds_lower_bound/
  );
  assert.equal(tryDigitalReasonerCommand('normal text'), null);
  assert.match(trySphericalIndexCommand('ars indeks ACBDEF D')!, /180°/);
  assert.equal(trySphericalIndexCommand('normal text'), null);
});
