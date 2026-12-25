import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SCIENTIFIC_VERDICT_MATRIX,
  SphericalNullNodeAccumulator,
  TWO_OVER_THREE_PI,
  analyzeOctantEnergy,
  areFloat64ArraysBitExact,
  buildMerkleProof,
  buildMerkleTreeSha256,
  computeNullNodeEquilibrium,
  computeShip2809ControlAdvisory,
  constantTimeEqualHex,
  decodeAuthenticatedPacketV2,
  decodeLosslessPacket,
  deriveNullNodeSubkey,
  encodeAuthenticatedPacketV2,
  encodeLosslessPacket,
  evaluateDualTopology,
  generateEphemeralNullNodeKey,
  hmacSha256Hex,
  locateTamperedChunk,
  processDifferentialNoiseStream,
  projectToUnitSphere,
  runSphericalNullNodeBenchmark,
  sha256Bytes,
  verifyAntipodalSymmetry,
  verifyMerkleProof,
  verifyRotationalInvariance,
  verifyTwoOverThreePiConvergence,
  type Vec3,
} from '../src/core/spherical-null-node.ts';

test('sha256Bytes matches FIPS 180-4 test vectors', () => {
  assert.equal(
    sha256Bytes(new Uint8Array(0)),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  );
  assert.equal(
    sha256Bytes(new TextEncoder().encode('abc')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  );
});

test('hmacSha256Hex matches RFC 4231 test vector #2', () => {
  // RFC 4231 Test Case 2: key = "Jefe", data = "what do ya want for nothing?"
  const mac = hmacSha256Hex('Jefe', new TextEncoder().encode('what do ya want for nothing?'));
  assert.equal(mac, '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  assert.equal(constantTimeEqualHex(mac, mac.toUpperCase()), true);
  assert.equal(constantTimeEqualHex(mac, `${mac.slice(0, -1)}0`), false);
});

test('deriveNullNodeSubkey enforces domain separation', () => {
  const master = generateEphemeralNullNodeKey();
  const k1 = deriveNullNodeSubkey(master, 'nn28-packet-v2-hmac');
  const k2 = deriveNullNodeSubkey(master, 'accumulator-checkpoint-v2');
  assert.equal(k1.byteLength, 32);
  assert.equal(k2.byteLength, 32);
  assert.notDeepEqual(k1, k2);
  assert.throws(() => deriveNullNodeSubkey(master, '  '), RangeError);
});

test('dual W-B-W cross and B-W-B diamond topology satisfy involution and bounded norm', () => {
  const res = evaluateDualTopology(1.5, -0.75);
  assert.equal(res.wbwCross.kind, 'WBW_CROSS');
  assert.equal(res.wbwCross.crossingNodeB, 0);
  assert.ok(res.wbwCross.involutionResidual < 1e-15);

  assert.equal(res.bwbDiamond.kind, 'BWB_DIAMOND');
  assert.equal(res.bwbDiamond.diamondJunctionW, 0.375);
  assert.ok(Math.abs(res.bwbDiamond.envelopeMagnitude - Math.hypot(1.5, -0.75)) < 1e-15);
  assert.ok(Math.abs(res.coupledNorm - Math.hypot(1.5, -0.75)) < 1e-15);
  assert.throws(() => evaluateDualTopology(Number.NaN, 1), RangeError);
});

test('unit-sphere projection preserves ||v|| = 1 within IEEE-754 precision and rejects NaN/Infinity', () => {
  const inputs: [number, number, number][] = [
    [3, 4, 12],
    [-10, 0.25, 7],
    [0, 0, 0],
    [1e-6, -2e-6, 3e-6],
  ];
  for (const [x, y, z] of inputs) {
    const p = projectToUnitSphere(x, y, z);
    const err = Math.abs(Math.hypot(p.x, p.y, p.z) - 1);
    assert.ok(err < 1e-12, `norm error ${err} too large`);
  }
  assert.throws(() => projectToUnitSphere(Number.POSITIVE_INFINITY, 0, 0), RangeError);
  assert.throws(() => projectToUnitSphere(0, Number.NaN, 0), RangeError);
});

test('Null-Node equilibrium is genuinely zero for antipodal pairs and non-zero for asymmetric sets', () => {
  const a = projectToUnitSphere(1, 2, 3);
  const b = projectToUnitSphere(-0.4, 0.7, -0.2);
  const balanced: Vec3[] = [
    a,
    { x: -a.x, y: -a.y, z: -a.z },
    b,
    { x: -b.x, y: -b.y, z: -b.z },
  ];
  const eqBal = computeNullNodeEquilibrium(balanced);
  assert.equal(eqBal.isBalanced, true);
  assert.ok(eqBal.centroidResidualNorm < 1e-15);
  assert.equal(eqBal.centerBalanceAloneInsufficient, true);

  const asymmetric: Vec3[] = [...balanced, projectToUnitSphere(1, 0, 0)];
  const eqAsym = computeNullNodeEquilibrium(asymmetric);
  assert.equal(eqAsym.isBalanced, false);
  assert.ok(eqAsym.centroidResidualNorm > 0.19, `expected non-zero residual, got ${eqAsym.centroidResidualNorm}`);
});

test('SO(3) rotational invariance checks det(R)=1 and orthogonality ||R^T R - I||', () => {
  const pts: Vec3[] = [
    projectToUnitSphere(1, 0.5, -0.2),
    projectToUnitSphere(-0.3, 0.8, 0.4),
    projectToUnitSphere(0.1, -0.9, 0.7),
  ];
  const rot = verifyRotationalInvariance(pts, { x: 0.4, y: -0.6, z: 0.7 }, 2.137);
  assert.equal(rot.invariantVerified, true);
  assert.ok(rot.maxNormError < 1e-12);
  assert.ok(rot.commutationResidual < 1e-12);
  assert.ok(rot.determinantError < 1e-12);
  assert.ok(rot.orthogonalityError < 1e-12);
});

test('antipodal symmetry distinguishes odd fields from even/shifted fields', () => {
  const pts = [projectToUnitSphere(1, 2, 3), projectToUnitSphere(-2, 1, 0.5)];
  const odd = verifyAntipodalSymmetry(pts, (p) => 2 * p.x - p.y + 0.3 * p.z);
  assert.equal(odd.isAntipodalSymmetric, true);
  assert.ok(odd.maxPairResidual < 1e-12);

  const shifted = verifyAntipodalSymmetry(pts, (p) => p.x + 1.0);
  assert.equal(shifted.isAntipodalSymmetric, false);
  assert.ok(shifted.maxPairResidual > 1.9);
});

test('8-octant S^2 energy monitor detects balanced dipole anomalies missed by global center', () => {
  const pts: Vec3[] = [];
  const uniformW: number[] = [];
  const dipoleW: number[] = [];
  const signs = [-1, 1];
  for (const sx of signs) {
    for (const sy of signs) {
      for (const sz of signs) {
        const p = projectToUnitSphere(sx, sy, sz);
        pts.push(p);
        uniformW.push(1.0);
        // +8 w (+,+,+) i +8 w (-,-,-) => (+8)*p + (+8)*(-p) = 0, ale kontrast RMS = 8x!
        dipoleW.push((sx === sy && sy === sz) ? 8.0 : 1.0);
      }
    }
  }
  const clean = analyzeOctantEnergy(pts, uniformW);
  assert.equal(clean.dipoleAnomalyDetected, false);
  assert.equal(clean.octants.length, 8);

  const dipole = analyzeOctantEnergy(pts, dipoleW, { injectedAnomaly: true });
  assert.equal(dipole.dipoleAnomalyDetected, true);
  assert.equal(dipole.injectedAnomaly, true);
  assert.ok(dipole.globalBalanceResidual < 1e-14);
  assert.ok(dipole.dipoleContrastRatio >= 8);
});

test('Fibonacci S^2 quadrature converges to 2/(3*pi)', () => {
  const conv = verifyTwoOverThreePiConvergence(50_000, 1e-4);
  assert.equal(conv.converged, true);
  assert.ok(Math.abs(conv.exactValue - TWO_OVER_THREE_PI) < 1e-15);
  assert.ok(conv.absoluteError < 1e-5, `error=${conv.absoluteError}`);
});

test('differential noise cancels common-mode pairs but honestly retains asymmetric noise', () => {
  const sig = [0.5, -0.8, 1.2, -0.3];
  const cm = [0.2, 0.4, -0.1, 0.7];
  const nL = [0.05, 0.0, -0.04, 0.02];
  const nR = [0.03, -0.01, 0.01, 0.04];

  const report = processDifferentialNoiseStream(sig, cm, nL, nR);
  assert.ok(report.commonModeCancelledResidual < 1e-15);
  assert.equal(report.asymmetricNoiseDetected, true);
  assert.ok(report.uncanceledAsymmetricNoiseNorm > 0.05);
});

test('lossless Float64 codec v1 round-trips bit-exactly, detects tampering, and enforces DoS cap', () => {
  const original = Float64Array.from([0, -0, 1.2345678901234567, -Math.PI, 1e-300, 1e200, 42]);
  const encoded = encodeLosslessPacket(original);
  const decoded = decodeLosslessPacket(encoded.bytes, encoded.sha256);

  assert.equal(decoded.ok, true);
  if (decoded.ok) {
    assert.equal(decoded.bitExactVerified, true);
    assert.equal(decoded.sha256, encoded.sha256);
    assert.equal(areFloat64ArraysBitExact(original, decoded.samples), true);
  }

  const corrupted = encoded.bytes.slice();
  corrupted[16] ^= 0x01;
  const bad = decodeLosslessPacket(corrupted, encoded.sha256);
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.equal(bad.reason, 'SHA256_MISMATCH');
  }

  const capped = decodeLosslessPacket(encoded.bytes, encoded.sha256, { maxSampleCount: 3 });
  assert.equal(capped.ok, false);
  if (!capped.ok) {
    assert.equal(capped.reason, 'SAMPLE_LIMIT_EXCEEDED');
  }
});

test('Merkle tree SHA-256 builds valid inclusion proofs and localizes 1-bit tampering', () => {
  const samples = new Float64Array(1024);
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.sin(i * 0.13);
  const rawBytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  const chunkBytes = 512; // 64 samples/chunk => 16 chunks
  const tree = buildMerkleTreeSha256(rawBytes, chunkBytes);
  assert.equal(tree.chunkCount, 16);

  const targetChunk = 11;
  const proof = buildMerkleProof(tree, targetChunk);
  const slice = rawBytes.subarray(targetChunk * chunkBytes, (targetChunk + 1) * chunkBytes);
  assert.equal(verifyMerkleProof(slice, proof, tree.rootHex), true);

  const tampered = rawBytes.slice();
  tampered[targetChunk * chunkBytes + 7] ^= 0x02;
  const localized = locateTamperedChunk(tampered, tree, chunkBytes);
  assert.equal(localized, targetChunk);
  assert.equal(
    verifyMerkleProof(tampered.subarray(targetChunk * chunkBytes, (targetChunk + 1) * chunkBytes), proof, tree.rootHex),
    false
  );
});

test('NN28 v2 authenticated packet rejects header tampering, wrong keys, and DoS lengths', () => {
  const key = generateEphemeralNullNodeKey();
  const wrongKey = generateEphemeralNullNodeKey();
  const samples = Float64Array.from([1, -2.5, Math.E, Math.LN2, -0]);

  const pkt = encodeAuthenticatedPacketV2(samples, key, 64);
  const okRes = decodeAuthenticatedPacketV2(pkt.bytes, key, { chunkBytes: 64 });
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(areFloat64ArraysBitExact(samples, okRes.samples), true);
    assert.equal(okRes.merkleRootHex, pkt.merkleRootHex);
  }

  const hdrTampered = pkt.bytes.slice();
  hdrTampered[12] ^= 0x01;
  const hdrRes = decodeAuthenticatedPacketV2(hdrTampered, key, { chunkBytes: 64 });
  assert.equal(hdrRes.ok, false);

  const badKeyRes = decodeAuthenticatedPacketV2(pkt.bytes, wrongKey, { chunkBytes: 64 });
  assert.equal(badKeyRes.ok, false);
  if (!badKeyRes.ok) assert.equal(badKeyRes.reason, 'HMAC_MISMATCH');

  const capped = decodeAuthenticatedPacketV2(pkt.bytes, key, { maxSampleCount: 2 });
  assert.equal(capped.ok, false);
  if (!capped.ok) assert.equal(capped.reason, 'SAMPLE_LIMIT_EXCEEDED');
});

test('streaming accumulator handles 100k samples, exports signed checkpoint, and rejects tampering', () => {
  const key = generateEphemeralNullNodeKey();
  const acc = new SphericalNullNodeAccumulator();
  for (let i = 0; i < 100_000; i += 1) {
    acc.push(Math.sin(i * 0.01));
  }
  const snap = acc.snapshot();
  assert.equal(snap.count, 100_000);
  assert.ok(Number.isFinite(snap.mean));
  assert.ok(snap.stdDev > 0.65 && snap.stdDev < 0.75);
  assert.equal(snap.rollingStateDigest.length, 32);
  assert.ok(snap.dualEnergyW > 0 && snap.dualEnergyB > 0);

  const cp = acc.exportSignedCheckpoint(key);
  const restored = SphericalNullNodeAccumulator.fromSignedCheckpoint(cp, key);
  assert.equal(restored.ok, true);
  if (restored.ok) {
    assert.equal(restored.accumulator.snapshot().rollingStateDigest, snap.rollingStateDigest);
  }

  const tamperedCp = { ...cp, snapshot: { ...cp.snapshot, mean: cp.snapshot.mean + 0.01 } };
  const badCp = SphericalNullNodeAccumulator.fromSignedCheckpoint(tamperedCp, key);
  assert.equal(badCp.ok, false);
  if (!badCp.ok) assert.equal(badCp.reason, 'HMAC_VERIFICATION_FAILED');
});

test('Ship 2809 control advisory escalates dipole anomalies and integrity failures', () => {
  const nominal = computeShip2809ControlAdvisory({
    hullIntegrityPct: 100,
    shieldStrengthPct: 96,
    reactorOutputMw: 480,
    propulsionMode: 'ION_CRUISE',
    nullBalanceResidual: 0.01,
    asymmetricNoiseResidual: 0.0,
    dipoleAnomalyDetected: false,
    integrityVerified: true,
  });
  assert.equal(nominal.status, 'NOMINAL');
  assert.equal(nominal.anomalyDetected, false);
  assert.ok(Math.abs(nominal.recommendedShieldTrimPct) <= 5);
  assert.ok(nominal.recommendedDampingGain >= 0.05 && nominal.recommendedDampingGain <= 0.95);

  const dipoleCaution = computeShip2809ControlAdvisory({
    hullIntegrityPct: 100,
    shieldStrengthPct: 96,
    reactorOutputMw: 480,
    propulsionMode: 'ION_CRUISE',
    nullBalanceResidual: 0.0,
    asymmetricNoiseResidual: 0.0,
    dipoleAnomalyDetected: true,
    integrityVerified: true,
  });
  assert.equal(dipoleCaution.status, 'CAUTION');
  assert.equal(dipoleCaution.anomalyDetected, true);
  assert.ok(dipoleCaution.recommendedDampingGain > nominal.recommendedDampingGain);

  const integrityAlert = computeShip2809ControlAdvisory({
    hullIntegrityPct: 100,
    shieldStrengthPct: 96,
    reactorOutputMw: 480,
    propulsionMode: 'ION_CRUISE',
    nullBalanceResidual: 0.0,
    asymmetricNoiseResidual: 0.0,
    integrityVerified: false,
  });
  assert.equal(integrityAlert.status, 'ALERT');
  assert.equal(integrityAlert.anomalyDetected, true);
});

test('benchmark report v2 exposes Merkle, HMAC-SHA256, octant dipole detection, and honest verdicts', () => {
  const report = runSphericalNullNodeBenchmark(2_000, {
    chunkSamples: 64,
    injectDipoleAnomaly: true,
    testTamper: true,
    testForgery: true,
  });
  assert.equal(report.version, 2);
  assert.equal(report.sampleCount, 2_000);
  assert.ok(report.elapsedMs > 0);
  assert.ok(report.throughputSamplesPerSec > 0);
  assert.equal(report.complexity.perSampleUpdate, 'O(1)');
  assert.equal(report.complexity.fullStreamPass, 'O(N)');
  assert.equal(report.complexity.merkleProofDepth, 'O(log C)');
  assert.equal(report.equilibriumBalanced.isBalanced, true);
  assert.equal(report.equilibriumAsymmetric.isBalanced, false);
  assert.equal(report.rotationalInvariance.invariantVerified, true);
  assert.ok(report.rotationalInvariance.determinantError < 1e-12);
  assert.ok(report.rotationalInvariance.orthogonalityError < 1e-12);
  assert.equal(report.octantAnalysis.dipoleAnomalyDetected, true);
  assert.equal(report.twoOverThreePi.converged, true);
  assert.equal(report.losslessRoundTrip.bitExactVerified, true);
  assert.equal(report.losslessRoundTrip.tamperDetected, true);
  assert.equal(report.merkleIntegrity.proofVerified, true);
  assert.notEqual(report.merkleIntegrity.tamperedChunkIndex, null);
  assert.equal(report.hmacAuth.roundTripVerified, true);
  assert.equal(report.hmacAuth.headerTamperRejected, true);
  assert.equal(report.hmacAuth.forgeryRejected, true);
  assert.equal(report.hmacAuth.checkpointSignedVerified, true);
  assert.equal(report.verdictMatrix.length, SCIENTIFIC_VERDICT_MATRIX.length);
  assert.ok(report.verdictMatrix.some((e) => e.status === 'CONFIRMED'));
  assert.ok(report.verdictMatrix.some((e) => e.status === 'UNCONFIRMED'));
  assert.ok(report.verdictMatrix.some((e) => e.status === 'HYPOTHESIS'));
});
