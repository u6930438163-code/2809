import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ARS360UniversalEngine,
  normalizeAngle360,
  runUniversalARSAlgorithm,
  SPHERE_FULL_CIRCLE_DEG,
  sphereAngularDistance,
} from './ars-360';

test('ARS-360 satisfies all three spherical axioms (reflexivity, commutativity, 360° closure)', () => {
  const engine = new ARS360UniversalEngine();
  const a = engine.createPoint('Ziemia', 35, 'Użytkownik na Ziemi', 'PRESENT');
  const b = engine.createPoint('Statek_2809_LEO', 215, 'Statek 2809 na LEO', 'PRESENT');

  // Axiom 1: A R A = 360° (R = 0)
  const selfRel = engine.R(a, a);
  assert.equal(selfRel.closureDeg, SPHERE_FULL_CIRCLE_DEG);
  assert.equal(selfRel.residualR, 0);
  assert.equal(selfRel.isSingularity, true);

  // Axiom 2: A R B = B R A (even at exact 180° opposition)
  const ab = engine.R(a, b);
  const ba = engine.R(b, a);
  assert.equal(ab.angularDistanceDeg, ba.angularDistanceDeg);
  assert.equal(ab.closureDeg, ba.closureDeg);
  assert.equal(ab.residualR, ba.residualR);
  assert.equal(ab.resultC.theta, ba.resultC.theta);
  assert.equal(ab.resultC.id, ba.resultC.id);

  // Axiom 3: Σ = 360° => R = 0
  const report = engine.verifyAxioms(a, b, [120, 120, 120]);
  assert.equal(report.allAxiomsPassed, true);
});

test('ARS-360 partitions 360° space by 24 hours into 15 exact nodes with R = 0', () => {
  const out = runUniversalARSAlgorithm({
    mode: 'PARTITION_CYCLE',
    timeUnits: 24,
  });

  assert.equal(out.residualR, 0);
  assert.equal(out.isSingularity, true);
  assert.equal(out.axioms.allAxiomsPassed, true);
  const sol = out.solution as { nodesPerUnitDeg: number; sumDeg: number; nodes: unknown[] };
  assert.equal(sol.nodesPerUnitDeg, 15);
  assert.equal(sol.sumDeg, 360);
  assert.equal(sol.nodes.length, 24);
});

test('ARS-360 synchronizes Earth and Ship 2809 in Singularity R = 0', () => {
  const out = runUniversalARSAlgorithm({
    mode: 'SYNC_PAIR',
    a: { id: 'Ziemia', theta: 0, state: 'Ziemia' },
    b: { id: 'Statek_2809', theta: 360, state: 'LEO 2809' },
  });

  assert.equal(out.residualR, 0);
  assert.equal(out.isSingularity, true);
  assert.equal(out.axioms.allAxiomsPassed, true);
});

test('ARS-360 unifies Past, Present, and Future into Singularity R = 0 and derives missing X', () => {
  // Missing Future derived from Past + Present
  const futureRes = runUniversalARSAlgorithm({
    mode: 'UNIFY_TIME_OR_SOLVE_X',
    past: { id: 'T_minus', theta: 0, state: 'Start' },
    present: { id: 'T_zero', theta: 120, state: 'Now' },
  });
  assert.equal(futureRes.residualR, 0);
  assert.equal(futureRes.isSingularity, true);
  const fSol = futureRes.solution as {
    missingLayer: string;
    computedMissingPoint: { theta: number };
  };
  assert.equal(fSol.missingLayer, 'FUTURE');
  assert.equal(fSol.computedMissingPoint.theta, 0);

  // Missing Past derived symmetrically from Present + Future
  const pastRes = runUniversalARSAlgorithm({
    mode: 'UNIFY_TIME_OR_SOLVE_X',
    present: { id: 'T_zero', theta: 45, state: 'Now' },
    future: { id: 'T_plus', theta: 135, state: 'Target' },
  });
  assert.equal(pastRes.residualR, 0);
  assert.equal(pastRes.isSingularity, true);
  const pSol = pastRes.solution as { missingLayer: string };
  assert.equal(pSol.missingLayer, 'PAST');
});

test('ARS-360 joins datasets via single operator R and detects open-cycle errors', () => {
  const joined = runUniversalARSAlgorithm({
    mode: 'JOIN_SETS',
    setA: [
      { id: 'A1', theta: 15, state: 'node-1' },
      { id: 'A2', theta: 90, state: 'node-2' },
    ],
    setB: [
      { id: 'B1', theta: 15, state: 'match-1' },
      { id: 'B2', theta: 180, state: 'mismatch' },
    ],
    maxResidualDeg: 0,
  });

  assert.equal(joined.residualR, 0);
  assert.equal(joined.isSingularity, true);
  assert.equal((joined.solution as unknown[]).length, 1);

  const openCycle = runUniversalARSAlgorithm({
    mode: 'VERIFY_CYCLE',
    arcStepsDeg: [100, 140],
  });
  assert.equal(openCycle.isSingularity, false);
  assert.equal(openCycle.residualR, 120);
  assert.equal((openCycle.solution as { missingClosureDeg: number }).missingClosureDeg, 120);
});

test('ARS-360 Spherical Honeypot Evaluator neutralizes unauthorized probes with R > 0 and passes authorized VPN R = 0', () => {
  const engine = new ARS360UniversalEngine();

  const auth = engine.evaluateThreatOnSphere360({
    probeId: 'vpn-session',
    signature: 'authorized-tunnel',
    isAuthorized: true,
  });
  assert.equal(auth.residualR, 0);
  assert.equal(auth.neutralizedByGeometry, false);
  assert.equal(auth.verdict, 'AUTHORIZED_SINGULARITY_R0');

  const intruder = engine.evaluateThreatOnSphere360({
    probeId: 'HP-WEB-ENV',
    signature: '/.env:203.0.113.42',
    isAuthorized: false,
  });
  assert.ok(intruder.residualR > 0);
  assert.equal(intruder.neutralizedByGeometry, true);
  assert.equal(intruder.verdict, 'INTRUSION_DEVIATION_QUARANTINE');
  assert.equal(
    sphereAngularDistance(intruder.probeThetaDeg, intruder.counterPhaseDeg),
    180
  );
  assert.equal(normalizeAngle360(-90), 270);
});
