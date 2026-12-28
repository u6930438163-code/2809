import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import {
  candidateCount,
  encodeXorParity,
  recoverXorErasures,
  recoverFromCatalog,
  recoverAffineFile,
} from './ars360-data-recovery.ts';

const hash = (v: Uint8Array) => createHash('sha256').update(v).digest('hex');

test('one known anchor identifies a unique catalog entry and returns exact bytes', () => {
  const catalog = Array.from({ length: 256 }, (_, i) => ({
    id: String(i),
    bytes: Uint8Array.from([i, 8, 7, 6, 5]),
  }));
  for (const entry of catalog) {
    const r = recoverFromCatalog(entry.bytes[0], 0, catalog);
    assert.equal(r.status, 'RECOVERED');
    assert.deepEqual(r.bytes, entry.bytes);
  }
  const r = recoverFromCatalog(0, 0, [
    ...catalog,
    { id: 'collision', bytes: Uint8Array.of(0, 99) },
  ]);
  assert.equal(r.status, 'HOLD');
  assert.equal(r.bytes, null);
  assert.equal(recoverFromCatalog(0, 9, catalog).status, 'EXCLUDED');
});

test('one missing byte plus parity recovers whole file in every position', () => {
  const original = Uint8Array.from({ length: 128 }, (_, i) => (i * 31 + 17) & 255);
  const parity = encodeXorParity(original, 128);
  for (let missing = 0; missing < original.length; missing++) {
    const damaged: Array<number | null> = Array.from(original);
    damaged[missing] = null;
    const r = recoverXorErasures(damaged, parity, 128);
    assert.equal(r.status, 'RECOVERED');
    assert.equal(hash(r.bytes!), hash(original));
  }
});

test('multiple blocks recover one erasure per block', () => {
  const original = Uint8Array.from({ length: 257 }, (_, i) => (i * 7) & 255);
  const damaged: Array<number | null> = Array.from(original);
  for (const i of [1, 33, 65, 97, 129, 161, 193, 225, 256]) damaged[i] = null;
  const r = recoverXorErasures(damaged, encodeXorParity(original, 32), 32);
  assert.equal(r.status, 'RECOVERED');
  assert.deepEqual(r.bytes, original);
  assert.equal(r.recoveredOffsets.length, 9);
});

test('ambiguous and inconsistent blocks never return purported files', () => {
  const original = Uint8Array.of(1, 2, 3, 4);
  const p = encodeXorParity(original, 4);
  assert.equal(recoverXorErasures([null, null, 3, 4], p, 4).status, 'HOLD');
  assert.equal(recoverXorErasures([9, 2, 3, 4], p, 4).status, 'CONFLICT');
});

test('one byte plus known generator reconstructs full file at arbitrary offset', () => {
  for (const step of [0, 1, 7, 255]) {
    const original = Uint8Array.from({ length: 1024 }, (_, i) => (42 + i * step) & 255);
    const r = recoverAffineFile(original[123], 123, 1024, step);
    assert.equal(hash(r), hash(original));
  }
});

test('all two byte candidates and validation', () => {
  assert.equal(candidateCount(2, 1), 256n);
  assert.equal(candidateCount(16, 1), 256n ** 15n);
  assert.throws(() => recoverAffineFile(256, 0, 1, 0));
  assert.throws(() => recoverAffineFile(0, 2, 1, 0));
  assert.throws(() => recoverXorErasures([0], new Uint8Array(0), 1));
});
