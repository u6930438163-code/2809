import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BINARY_HYPERSPACE_DIMENSIONS,
  BINARY_HYPERSPACE_NODES,
  computeHypercubeHops,
  evaluateBinaryHyperspaceSnapshot,
  formatBinaryAddress,
  grayDecode,
  grayEncode,
  hammingDistance,
  verifyBinaryHyperspaceFrame,
} from './binary-hyperspace.ts';

test('Gray code round-trips across Q_12 vertex space and consecutive Gray codes have Hamming distance 1', () => {
  for (let i = 0; i < 256; i += 1) {
    const encoded = grayEncode(i);
    assert.equal(grayDecode(encoded), i);
    const nextEncoded = grayEncode(i + 1);
    assert.equal(hammingDistance(encoded, nextEncoded), 1);
  }
});

test('Hypercube XOR router moves one bit per hop with exact Hamming distance path length', () => {
  const src = BINARY_HYPERSPACE_NODES[0].vertexId;
  for (const node of BINARY_HYPERSPACE_NODES.slice(1)) {
    const hops = computeHypercubeHops(src, node.vertexId, BINARY_HYPERSPACE_DIMENSIONS);
    const dist = hammingDistance(src, node.vertexId);
    assert.equal(hops[0], src);
    assert.equal(hops[hops.length - 1], node.vertexId);
    assert.equal(hops.length - 1, dist);
    for (let i = 1; i < hops.length; i += 1) {
      assert.equal(hammingDistance(hops[i - 1], hops[i]), 1);
    }
    assert.equal(formatBinaryAddress(node.vertexId).length, BINARY_HYPERSPACE_DIMENSIONS);
  }
});

test('evaluateBinaryHyperspaceSnapshot migrates all 8 subsystems and verifies deterministic binary frame checksum', () => {
  const snap = evaluateBinaryHyperspaceSnapshot({
    revision: 7,
    activeCommander: 'GPT-OSS 20B (openai/gpt-oss-20b) · Bastilla_OS',
  });

  assert.equal(snap.status, 'BINARY_HYPERSPACE_ACTIVE');
  assert.equal(snap.dimensions, 12);
  assert.equal(snap.totalVertices, 4096);
  assert.equal(snap.totalEdges, 24576);
  assert.equal(snap.migratedSubsystemsCount, 8);
  assert.equal(snap.totalSubsystemsCount, 8);
  assert.equal(snap.parityResidualR, 0);
  assert.equal(snap.allParityClosed, true);

  const vertices = snap.subsystems.map((s) => s.vertexId);
  assert.equal(verifyBinaryHyperspaceFrame(snap.frame, vertices, 7), true);
  assert.equal(verifyBinaryHyperspaceFrame(snap.frame, vertices, 8), false);
});
