import { mockGptOss } from './gpt-oss-test-fixture.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  collectOnboardComputerTelemetry,
  processEncryptedShipTurn,
  readSphericalEngineSourceCode,
} from './ship-computer.ts';
import {
  createZeroSH,
  evaluateClassicMultiStep,
  evaluateOneStepIdentity,
  foldSegmentsToSingleStep,
  generateStarship2809Segments,
  projectDirectionIntoSH,
  projectToSphere,
  renderOmnidirectionalSphereScene,
  runSphericalEngineBenchmark,
  sampleSHFieldOneStep,
  segmentToSpherePoints,
} from './spherical-engine.ts';
import { ShipStateStore } from './ship-state-store.ts';
import { VpnEndToEndGateway } from './vpn-tunnel.ts';

describe('Starship 2809 Spherical Single-Step Calculation & 360° Rendering Engine', () => {
  it('maintains strict spherical norm identity ||P|| = R across projections and geodesic SLERP segments', () => {
    const radii = [1, 100, 2809];
    for (const r of radii) {
      const pt = projectToSphere({ x: 3.7, y: -9.2, z: 4.1 }, r);
      assert.ok(pt.invariantError < 1e-11, `Expected invariantError < 1e-11 for R=${r}, got ${pt.invariantError}`);
      const len = Math.hypot(pt.cartesian.x, pt.cartesian.y, pt.cartesian.z);
      assert.ok(Math.abs(len - r) < 1e-10);

      // Normal segment + antipodal segment
      const segPts = segmentToSpherePoints(
        { id: 's1', from: { x: 1, y: 0, z: 0 }, to: { x: 0, y: 1, z: 1 } },
        12,
        r
      );
      assert.equal(segPts.length, 13);
      for (const sp of segPts) {
        assert.ok(sp.invariantError < 1e-10);
      }

      const antipodePts = segmentToSpherePoints(
        { id: 's-anti', from: { x: 1, y: 0, z: 0 }, to: { x: -1, y: 0, z: 0 } },
        8,
        r
      );
      assert.equal(antipodePts.length, 9);
      for (const ap of antipodePts) {
        assert.ok(ap.invariantError < 1e-10);
      }
    }
  });

  it('folds N = 1500 segments into a single O(1) Clifford rotor with machine-precision equivalence', () => {
    const radius = 100;
    const segments = generateStarship2809Segments(1500, radius);
    const op = foldSegmentsToSingleStep(segments, radius, 8);

    assert.equal(op.segmentsFolded, 1500);
    assert.equal(op.pointsSampled, 1500 * 9);
    assert.ok(op.maxInvariantError < 1e-10);

    const testQueries = [
      { x: 1, y: 0, z: 0 },
      { x: -0.4, y: 0.9, z: -0.2 },
      { x: 0.1, y: -0.3, z: 2.5 },
    ];

    for (const q of testQueries) {
      const classic = evaluateClassicMultiStep(segments, q, radius);
      const oneStep = evaluateOneStepIdentity(op, q);
      assert.equal(oneStep.stepCount, 1);
      const err = Math.hypot(
        classic.cartesian.x - oneStep.transformedPoint.cartesian.x,
        classic.cartesian.y - oneStep.transformedPoint.cartesian.y,
        classic.cartesian.z - oneStep.transformedPoint.cartesian.z
      );
      assert.ok(err < 1e-8, `Expected equivalence error < 1e-8, got ${err}`);
    }
  });

  it('renders omnidirectional 360° field (4π sr) with zero blind spots via 9-band Spherical Harmonics', () => {
    const sh = createZeroSH();
    projectDirectionIntoSH(sh, { x: 1, y: 0, z: 0 }, 2.0);
    projectDirectionIntoSH(sh, { x: -1, y: 0, z: 0 }, 1.2);
    projectDirectionIntoSH(sh, { x: 0, y: 0, z: 1 }, 1.5);
    assert.ok(sampleSHFieldOneStep(sh, { x: 1, y: 0, z: 0 }) > 0);

    const segments = generateStarship2809Segments(120, 2809);
    const op = foldSegmentsToSingleStep(segments, 2809, 6);
    const omni = renderOmnidirectionalSphereScene(op, segments, 16, 8);

    assert.equal(omni.cells.length, 128);
    assert.equal(omni.blindSpotsCount, 0);
    assert.match(omni.totalSteradiansCovered, /4π/);
    const sectors = new Set(omni.cells.map((c) => c.sectorLabel));
    assert.ok(sectors.has('DZIOB') && sectors.has('RUFA') && sectors.has('ZENIT') && sectors.has('NADIR'));
  });

  it('benchmarks O(N) vs O(1) speedup and integrates with 2809 commands, chat, and terminal source code', async () => {
    const bench = runSphericalEngineBenchmark({ segmentsCount: 2000, stepsPerSegment: 8, radius: 2809 });
    assert.equal(bench.segmentsCount, 2000);
    assert.ok(bench.speedupFactor >= 1);
    assert.ok(bench.equivalenceError < 1e-7);

    const src = readSphericalEngineSourceCode();
    assert.match(src, /foldSegmentsToSingleStep/);
    assert.match(src, /renderOmnidirectionalSphereScene/);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sphere-2809-test-'));
    try {
      const store = new ShipStateStore(tmp);
      const gateway = new VpnEndToEndGateway();

      const compTel = collectOnboardComputerTelemetry(store);
      assert.ok(compTel.sphericalEngine);
      assert.equal(compTel.sphericalEngine.blindSpots, 0);

      // Deterministic terminal command: sphere fold
      const cmdTurn = await processEncryptedShipTurn({
        text: 'sphere fold 1200 r=500',
        target: 'onboard_computer',
        vpnSeq: 1,
        tunnel: gateway.getPublicState(),
        store,
      });
      assert.match(cmdTurn.messagesAppended[1].content, /1.?200/);
      assert.match(cmdTurn.messagesAppended[1].content, /O\(N\) \\to O\(1\)|O\(1\)/);

      // Deterministic command: sphere code
      const codeTurn = await processEncryptedShipTurn({
        text: 'sphere code',
        target: 'onboard_computer',
        vpnSeq: 2,
        tunnel: gateway.getPublicState(),
        store,
      });
      assert.match(codeTurn.messagesAppended[1].content, /evaluateOneStepIdentity/);

      // Full Polish prompt combining spherical segment engine + Subagent 2809 mission
      const { model, calls } = mockGptOss();
      const chatTurn = await processEncryptedShipTurn({
        modelClient: model,
        text: 'Mam pomysł na silnik: upraszczać obliczenia rendering robiąc z nich odcinki na punkty w sferze w jednym kroku. Użyj statku kosmicznego 2809. Misja dla subagenta 2809.',
        target: 'ship_2809',
        vpnSeq: 3,
        tunnel: gateway.getPublicState(),
        store,
          });
      assert.match(JSON.stringify(calls[0].body.messages), /sphericalResult/);
      assert.equal(chatTurn.messagesAppended[1].content, 'Odpowiedź testowa z transportu Ollama.');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
