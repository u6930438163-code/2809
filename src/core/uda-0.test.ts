import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditMillenniumProblems,
  canonicalSha256,
  runUda0,
  sha256Hex,
} from './uda-0';

test('sha256Hex matches standard FIPS 180-4 test vectors', () => {
  assert.equal(
    sha256Hex(''),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  );
  assert.equal(
    sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  );
});

test('UDA-0 v2.0 self-adapts across 5 diverse domains without manual tuning', () => {
  const hawking = runUda0({
    label: '1_Hawking_Kosmiczny',
    variables: {
      E_thermal: { value: 1.38e-23 * 6.17e-8, dims: { M: 1, L: 2, T: -2 } },
      M: { value: 1.98847e30, dims: { M: 1 } },
      G: { value: 6.6743e-11, dims: { M: -1, L: 3, T: -2 } },
      c: { value: 299792458, dims: { L: 1, T: -1 } },
      hbar: { value: 1.054571817e-34, dims: { M: 1, L: 2, T: -1 } },
    },
    massKgForPlanck: 1.98847e30,
    cyclicHintDivisions: 24,
  });

  const hydro = runUda0({
    label: '2_Hydrodynamika_Reynolds',
    variables: {
      rho: { value: 998.0, dims: { M: 1, L: -3 } },
      v: { value: 1.5, dims: { L: 1, T: -1 } },
      L: { value: 0.05, dims: { L: 1 } },
      mu: { value: 1.002e-3, dims: { M: 1, L: -1, T: -1 } },
    },
    series: [1.0, 1.02, 1.01, 0.99, 1.03, 1.0, 1.01, 0.98],
  });

  const logicA0 = runUda0({
    label: '3_Logika_Bezwymiarowa_A0',
    assertions: [
      {
        name: 'trojkat_geometryczny',
        conditionWHolds: true,
        claimedXHolds: true,
        requiresGeometricSpace: true,
      },
      {
        name: 'kontrapozycja_logiczna',
        conditionWHolds: true,
        claimedXHolds: true,
        requiresGeometricSpace: false,
      },
    ],
  });

  const graphC8 = runUda0({
    label: '4_Graf_Relacyjny_C8',
    relationNodes: 8,
    relationEdges: Array.from({ length: 8 }, (_, i) => [i, (i + 1) % 8] as [number, number]),
  });

  const noisy = runUda0({
    label: '5_Szereg_Wieloskalowy_Zaszumiony',
    series: [1e-3, 1e6, 2.5e2, 8e5, 3e-2, 4e5, 1.2e1, 9e4, 7e-1, 5e5],
  });

  // Hawking: log-space, regularization active, K=24, exact Planck invariant
  assert.equal(hawking.regime.mode, 'DIMENSIONAL_AD');
  assert.equal(hawking.autoCalibratedParams.precisionMode, 'HIGH_DYNAMIC_LOG_SPACE');
  assert.ok(hawking.autoCalibratedParams.regularizationLambda > 0);
  assert.equal(hawking.autoCalibratedParams.cycleDivisionsK, 24);
  assert.equal(hawking.dimensionlessInvariants.buckinghamPi.numGroupsK, 2);
  assert.ok(hawking.planckHawking !== null);
  assert.ok(hawking.planckHawking.invariantMTRelError < 1e-12);

  // Hydrodynamics: derives Reynolds group cleanly with zero unnecessary regularization
  assert.equal(hydro.dimensionlessInvariants.buckinghamPi.numGroupsK, 1);
  const reVal = hydro.dimensionlessInvariants.buckinghamPi.groups[0].value ?? 0;
  assert.ok(Math.abs(reVal - 74700.6) < 1 || Math.abs(1 / reVal - 74700.6) < 1);
  assert.equal(hydro.autoCalibratedParams.regularizationLambda, 0);

  // Logic A_0: blocks Euclidean geometry when no space exists and catches contradiction
  assert.equal(logicA0.regime.mode, 'DIMENSIONLESS_A0');
  assert.equal(logicA0.logicAndAntitheorem.geometricPythagorasAllowed, false);
  assert.equal(logicA0.logicAndAntitheorem.contradictionsCount, 1);
  assert.equal(logicA0.logicAndAntitheorem.contrapositionTautologyOk, true);
  assert.ok(logicA0.duality.every((d) => d.involutionOk));

  // Graph C_8: classifies topological regime without coordinates
  assert.equal(graphC8.dimensionlessInvariants.graph.regime, 'LOW_DIM_OR_CYCLIC');
  assert.ok(graphC8.dimensionlessInvariants.graph.lambda2 > 0.5);

  // Noisy multi-scale series: turns on regularization and lowers alpha compared to steady hydro
  assert.equal(noisy.autoCalibratedParams.precisionMode, 'HIGH_DYNAMIC_LOG_SPACE');
  assert.ok(noisy.autoCalibratedParams.regularizationLambda > 0);
  assert.ok(
    hydro.autoCalibratedParams.smoothingAlpha > noisy.autoCalibratedParams.smoothingAlpha
  );

  // All reports converge and carry verifiable SHA-256
  for (const r of [hawking, hydro, logicA0, graphC8, noisy]) {
    assert.equal(r.ars360OperatorCheck.withinTolerance, true);
    assert.equal(r.selfAdaptationLoop[r.selfAdaptationLoop.length - 1].converged, true);
    const { sha256Checksum, ...rest } = r;
    assert.equal(canonicalSha256(rest), sha256Checksum);
  }
});

test('auditMillenniumProblems reports 1 solved and 6 honestly OPEN problems', () => {
  const items = auditMillenniumProblems();
  assert.equal(items.length, 7);
  assert.equal(items.filter((i) => i.status === 'SOLVED').length, 1);
  assert.equal(items.filter((i) => i.status === 'OPEN_UNSOLVED').length, 6);
  const ym = items.find((i) => i.problem.includes('Yang'));
  assert.ok(ym && ym.keyResult.includes('λ₂=2'));
  const hodge = items.find((i) => i.problem.includes('Hodge'));
  assert.ok(hodge && hodge.keyResult.includes('χ=24'));
});
