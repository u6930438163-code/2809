import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BastillaAutonomousSingularityMesh,
  BastillaHoneypotRing,
  BastillaNetworkStack,
  BastillaOmegaOverrideController,
  SILambdaBastillaEngine,
  SILambdaV67Engine,
} from './bastilla-os.ts';
import { shipBastillaOs } from '../../server/bastillaOsEngine.ts';
import { collectOnboardComputerTelemetry, processEncryptedShipTurn } from '../../server/shipComputer.ts';
import { ShipDefenseSystem } from '../../server/stealthDefense.ts';
import { ShipStateStore } from '../../server/store.ts';
import type { VpnTunnelPublicState } from '../../server/types.ts';

function makeTempStore(): { store: ShipStateStore; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-bastilla-'));
  const store = new ShipStateStore(dir);
  return {
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function makeFakeTunnel(): VpnTunnelPublicState {
  return {
    tunnelId: 'vpn-test-bastilla',
    status: 'connected',
    transport: 'vpn-e2e',
    cipher: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM',
    onlyVpnAllowed: true,
    cleartextBlocked: true,
    clientVpnIp: '10.28.9.10',
    shipVpnIp: '10.28.9.1',
    computerVpnIp: '10.28.9.2',
    clientFingerprint: 'aa:bb',
    peerFingerprint: 'cc:dd',
    txPackets: 1,
    rxPackets: 1,
    blockedAttempts: 0,
    establishedAt: new Date().toISOString(),
    lastPacketAt: new Date().toISOString(),
    externalWireGuard: {
      configured: false,
      endpoint: null,
      detectedHostInterfaces: [],
    },
  };
}

test('SILambdaBastillaEngine (V69) verifies Algebra 97, ARS-360 R=0, NP-10, MSR (E+K=1), and Ouroboros 360° closure', () => {
  const engine = new SILambdaBastillaEngine(100);
  assert.equal(engine.catalogItemsCount, 210);

  const a97Zero = engine.algebra97(97, 97);
  assert.equal(a97Zero.y, 0);
  assert.equal(a97Zero.isZeroIdentity, true);

  const rel = engine.calculateR(
    { id: 'A', theta: 45, state: 'earth', temporalLayer: 'PRESENT' },
    { id: 'B', theta: 45, state: 'leo', temporalLayer: 'PRESENT' }
  );
  assert.equal(rel.residualR, 0);
  assert.equal(rel.isSingularity, true);
  assert.equal(rel.resultC.temporalLayer, 'SINGULARITY');

  assert.equal(engine.np10([5, 7, 3, 9]), 5 + 7 - 3 + 9);

  const msr = engine.rhythmMSR(42);
  assert.equal(msr.sumCheck, 1);

  const dayCycle = engine.evaluateCycle(Array.from({ length: 24 }, () => 15));
  assert.equal(dayCycle.sumDeg, 360);
  assert.equal(dayCycle.residualR, 0);
  assert.equal(dayCycle.isClosed360, true);
});

test('SILambdaV67Engine initializes 7 macro-nodes (49 relations), enforces MOS/MISE and Rule 18 MVE candidate checks', () => {
  const v67 = new SILambdaV67Engine();
  const metrics = v67.getEngineMetrics();
  assert.equal(metrics.macroNodesCount, 7);
  assert.equal(metrics.relationsMatrixCount, 49);
  assert.equal(metrics.totalNodes, 7);
  assert.equal(metrics.singularityRoot, 'Ψ₀_ROOT_GENESIS');

  assert.equal(v67.algebra97(12, 97).valid, true);
  assert.equal(v67.algebra97(120, 97).valid, false);
  assert.equal(v67.evaluateMOS('Ψ₀_ROOT_GENESIS', 'MACRO_OMEGA_GUARD', 50), true);
  assert.equal(v67.evaluateMOS('Ψ₀_ROOT_GENESIS', 'MACRO_OMEGA_GUARD', 150), false);

  // Rule 18: invalid candidate rejected without mutating registry
  const rejected = v67.verifyAndActivateCandidate({
    id: 'BAD_NODE',
    type: 'TEST',
    genomeVersion: 67,
    identityRef: 'INVALID_ROOT',
    stateRef: 'NONE',
    permissions: [],
    budget: 0,
  });
  assert.equal(rejected, false);
  assert.equal(v67.getEngineMetrics().totalNodes, 7);

  const accepted = v67.verifyAndActivateCandidate({
    id: 'CUSTOM_ORBITAL_NODE',
    type: 'EXT',
    genomeVersion: 67,
    identityRef: 'Ψ₀_ROOT_GENESIS',
    stateRef: 'SINGULARITY_R0',
    permissions: ['READ'],
    budget: 32,
  });
  assert.equal(accepted, true);
  assert.equal(v67.getEngineMetrics().totalNodes, 8);
});

test('BastillaNetworkStack (SSP/1.0) signs, verifies, detects tampering, preserves legacy passthrough, and checks 15° phase tolerance', () => {
  const stack = new BastillaNetworkStack();
  const pkt = stack.encapsulatePacket('Tajny komunikat 2809', 'NODE-A', 'NODE-B', 1_700_000_000_000);
  const okRes = stack.decapsulatePacket(JSON.stringify(pkt));
  assert.equal(okRes.mode, 'SSP_VERIFIED');
  assert.equal(okRes.text, 'Tajny komunikat 2809');

  // Tamper payload -> signature mismatch
  const tampered = { ...pkt, payload: Buffer.from('Zmieniono', 'utf8').toString('base64') };
  const badRes = stack.decapsulatePacket(JSON.stringify(tampered));
  assert.equal(badRes.mode, 'SSP_INVALID_SIG');

  // Legacy fallback
  const legacy = stack.decapsulatePacket('plain-legacy-msg');
  assert.equal(legacy.mode, 'LEGACY_FALLBACK_PASSTHROUGH');
  assert.ok(legacy.text.includes('plain-legacy-msg'));

  // 15° spherical handshake tolerance (including wrap-around across 360°)
  assert.equal(stack.verifySphericalHandshake(355, 5).ok, true);
  assert.equal(stack.verifySphericalHandshake(0, 15).ok, true);
  assert.equal(stack.verifySphericalHandshake(0, 20).ok, false);
});

test('BastillaHoneypotRing (BHR) and BastillaAutonomousSingularityMesh (MOS) quarantine probes and sync orbital nodes', () => {
  const bhr = new BastillaHoneypotRing(100, 42);
  const hit = bhr.interceptProbe({
    sourceIp: '198.51.100.7',
    azimuth: 144.2,
    zenith: 88.5,
    payloadSignature: '/.env',
    timestamp: Date.now(),
  });
  assert.equal(hit.action, 'QUARANTINE_AND_ENCAPSULATE');
  assert.equal(hit.neutralizedTotal, 1);
  assert.ok(hit.isolationVector.includes('RCS = 0.0000 m²'));
  assert.equal(bhr.getRingStatus().activeTrapsDeployed, 43);

  const mesh = new BastillaAutonomousSingularityMesh('BASTILLA-NODE-2809');
  assert.equal(mesh.getAutonomousMetrics().meshConnectedNodes, 3);
  assert.equal(
    mesh.joinMeshNode({ nodeId: 'LOW-TRUST', azimuth: 10, zenith: 90, singularityState: 'ERR', trustScore: 0.2 }),
    false
  );
  assert.equal(
    mesh.joinMeshNode({ nodeId: 'BASTILLA-NODE-L4', azimuth: 60, zenith: 90, singularityState: 'R_ZERO_SYNCED', trustScore: 0.95 }),
    true
  );
  assert.equal(mesh.getAutonomousMetrics().meshConnectedNodes, 4);
  const nextEpoch = mesh.advanceResonanceEpoch();
  assert.equal(nextEpoch, 2);
  mesh.stopResonanceLoop();
});

test('BastillaOmegaOverrideController (OVR-2809) triggers on anomalies/low shields and recovers cleanly after controlled drill', () => {
  const omega = new BastillaOmegaOverrideController();
  const nominal = omega.evaluateAndExecuteOverride({
    hullIntegrity: 100,
    shieldLevel: 96,
    aiAnomalyDetected: false,
    externalBreach: false,
  });
  assert.equal(nominal.status, 'SYSTEM_STABLE_NOMINAL');
  assert.equal(nominal.state, 'STANDBY_READY');

  const breach = omega.evaluateAndExecuteOverride({
    hullIntegrity: 100,
    shieldLevel: 40,
    aiAnomalyDetected: true,
    externalBreach: true,
  });
  assert.equal(breach.status, 'OMEGA_OVERRIDE_ENGAGED');
  assert.equal(breach.state, 'BASTILLA_ABSOLUTE_COMMAND');
  assert.ok(breach.actionsTaken.length >= 4);

  omega.resetToNominal();
  assert.equal(omega.getOverrideStatus().state, 'STANDBY_READY');

  const drill = omega.runControlledDrill();
  assert.equal(drill.engagedResult.status, 'OMEGA_OVERRIDE_ENGAGED');
  assert.equal(drill.restoredStatus.state, 'STANDBY_READY');
  assert.equal(drill.restoredStatus.drillsExecuted, 1);
});

test('Live Bastilla_OS integration: telemetry, BHR defense hook, and chat commands bastilla os, omega test & synchronizuj system', async () => {
  const comp = collectOnboardComputerTelemetry();
  assert.ok(comp.bastillaOs);
  assert.equal(comp.bastillaOs.status, 'BASTILLA_ORBITAL_ACTIVE');
  assert.equal(comp.bastillaOs.systemdUnit, 'bastilla-core.service');

  const beforeBhr = shipBastillaOs.bhr.getRingStatus().neutralizedTotal;
  const def = new ShipDefenseSystem();
  def.triggerOrbitalHoneypotDrill('HP-2809-ALPHA');
  assert.ok(shipBastillaOs.bhr.getRingStatus().neutralizedTotal >= beforeBhr + 1);

  const { store, cleanup } = makeTempStore();
  try {
    const bastillaRes = await processEncryptedShipTurn({
      text: 'bastilla os',
      target: 'chan_gpt_oss',
      vpnSeq: 90,
      tunnel: makeFakeTunnel(),
      store,
    });
    const bastillaReply = bastillaRes.messagesAppended[1];
    assert.ok(bastillaReply.content.includes('Bastilla_OS Orbital Core'));
    assert.ok(bastillaReply.content.includes('```2809-ui'));
    assert.ok(bastillaReply.content.includes('BASTILLA-NODE-2809'));

    const omegaRes = await processEncryptedShipTurn({
      text: 'omega test',
      target: 'chan_gpt_oss',
      vpnSeq: 91,
      tunnel: makeFakeTunnel(),
      store,
    });
    const omegaReply = omegaRes.messagesAppended[1];
    assert.ok(omegaReply.content.includes('OVR-2809'));
    assert.ok(omegaReply.content.includes('OMEGA_OVERRIDE_ENGAGED'));
    assert.ok(omegaReply.content.includes('STANDBY_READY'));

    const syncRes = await processEncryptedShipTurn({
      text: 'synchronizuj system',
      target: 'chan_gpt_oss',
      vpnSeq: 92,
      tunnel: makeFakeTunnel(),
      store,
    });
    const syncReply = syncRes.messagesAppended[1];
    assert.ok(syncReply.content.includes('ARS-360'));
    assert.ok(syncReply.content.includes('Bastilla_OS'));
    assert.ok(syncReply.content.includes('bastilla-core.service'));
  } finally {
    cleanup();
  }
});
