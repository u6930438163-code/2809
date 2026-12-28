import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  Alex1HyperspaceEngine,
  computeBinaryAddress64,
  computeHammingDistance64,
  computeHammingWeight64,
  computeXorParity64,
  verifyBinaryGate64,
} from './alex1HyperspaceEngine.ts';
import { collectOnboardComputerTelemetry, processEncryptedShipTurn } from './shipComputer.ts';
import { maskPublicComputerTelemetry } from './stealthDefense.ts';
import { ShipStateStore } from './store.ts';
import type { VpnTunnelPublicState } from './types.ts';
import { VLLM_AVAILABLE_MODELS } from './vllm-engine.ts';

function makeTempStore(): { store: ShipStateStore; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-alex1-'));
  const store = new ShipStateStore(dir);
  return {
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function makeFakeTunnel(): VpnTunnelPublicState {
  return {
    tunnelId: 'vpn-test-alex1',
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

test('Alex_1 binary hyperspace math: 64-bit addressing, Hamming distance, XOR parity, and Hamming(7,4) 1-bit flip detection', () => {
  const a = computeBinaryAddress64('BIN-A1-ALEXCORE');
  const b = computeBinaryAddress64('BIN-13-TRIXIE');
  assert.equal(a.hex, computeBinaryAddress64('BIN-A1-ALEXCORE').hex);
  assert.notEqual(a.value, b.value);

  const dist = computeHammingDistance64(a.value, b.value);
  assert.ok(dist > 0 && dist <= 64);
  assert.equal(computeHammingDistance64(a.value, a.value), 0);

  const weight = computeHammingWeight64(a.value);
  assert.equal(computeXorParity64(a.value), (weight & 1) as 0 | 1);

  const validGate = verifyBinaryGate64('BIN-13-TRIXIE');
  assert.equal(validGate.parityVerified, true);
  assert.equal(validGate.hammingSyndrome, 0);

  const tamperedGate = verifyBinaryGate64('BIN-13-TRIXIE', { injectBitFlipAtNibble: 3 });
  assert.equal(tamperedGate.parityVerified, false);
  assert.notEqual(tamperedGate.hammingSyndrome, 0);
});

test('Alex1HyperspaceEngine manages Debian 13 client connection, hyperspace jumps, shields, vLLM GPU+CPU profile, and autonomous command', () => {
  const engine = new Alex1HyperspaceEngine();
  try {
    const init = engine.getState();
    assert.equal(init.shipName, 'Alex_1');
    assert.equal(init.osDistro, 'Debian GNU/Linux 13 (trixie)');
    assert.equal(init.clientSession.connected, true);
    assert.equal(init.clientSession.connectionState, 'CONNECTED_TO_ALEX_1');
    assert.equal(init.vllmCluster.modelProfileId, 'Alex1-HyperCore-20B-Uncensored-Abliterated');
    assert.equal(init.vllmCluster.isUncensored, true);
    assert.equal(init.vllmCluster.abliterated, true);
    assert.equal(init.vllmCluster.refusalFilterActive, false);
    assert.equal(init.vllmCluster.computeMode, 'HYBRID_GPU_CPU');
    assert.equal(init.vllmCluster.quantization, 'AWQ-4bit');
    assert.ok(init.vllmCluster.hostCpuCores >= 1);
    assert.equal(init.commandAuthority.role, 'AUTONOMOUS_COMMANDER');
    assert.equal(init.commandAuthority.singleChannelBound, 'ship_2809');
    assert.equal(init.autonomy.enabled, true);
    assert.ok(init.autonomy.cyclesCompleted >= 1);
    assert.ok(init.autonomy.autonomousLog.length >= 1);

    // Client disconnect / reconnect / sync
    const disc = engine.disconnectClient();
    assert.equal(disc.clientSession.connected, false);
    assert.equal(disc.clientSession.connectionState, 'DISCONNECTED');

    const recon = engine.connectClient();
    assert.equal(recon.clientSession.connected, true);
    const hbAfterConnect = recon.clientSession.heartbeatSeq;

    const synced = engine.syncDebian13();
    assert.ok(synced.clientSession.heartbeatSeq > hbAfterConnect);

    // Hyperspace jump to predefined and custom sector
    const jumped = engine.hyperspaceJump('BIN-13-TRIXIE');
    assert.equal(jumped.currentSector.id, 'BIN-13-TRIXIE');
    assert.equal(jumped.jumpsCompleted, 1);
    assert.equal(jumped.gateVerification.parityVerified, true);

    const jumpedCustom = engine.hyperspaceJump('NOVA-99');
    assert.equal(jumpedCustom.currentSector.id, 'BIN-NOVA-99');
    assert.equal(jumpedCustom.jumpsCompleted, 2);

    // Binary shields toggle
    const shieldOff = engine.toggleBinaryShield(false);
    assert.equal(shieldOff.binaryShieldEnabled, false);
    assert.equal(shieldOff.binaryShieldIntegrityPct, 0);
    const shieldOn = engine.toggleBinaryShield(true);
    assert.equal(shieldOn.binaryShieldEnabled, true);
    assert.equal(shieldOn.binaryShieldIntegrityPct, 100);

    // vLLM Hybrid GPU+CPU & quantization switches
    const cpuOnly = engine.setVllmComputeMode('CPU_ONLY');
    assert.equal(cpuOnly.vllmCluster.computeMode, 'CPU_ONLY');
    const hybrid = engine.setVllmComputeMode('HYBRID_GPU_CPU');
    assert.equal(hybrid.vllmCluster.computeMode, 'HYBRID_GPU_CPU');

    const fp8 = engine.setVllmQuantization('FP8-E4M3');
    assert.equal(fp8.vllmCluster.quantization, 'FP8-E4M3');

    // Autonomous command & cycle
    const paused = engine.setAutonomyEnabled(false);
    assert.equal(paused.autonomy.enabled, false);
    const claimed = engine.claimCommand('Alex_1 Core · Autonomous Commander');
    assert.equal(claimed.autonomy.enabled, true);
    assert.equal(claimed.commandAuthority.commander, 'Alex_1 Core · Autonomous Commander');

    const beforeCycles = claimed.autonomy.cyclesCompleted;
    const nextCycle = engine.runAutonomousCycle('manual_trigger');
    assert.equal(nextCycle.autonomy.cyclesCompleted, beforeCycles + 1);
    assert.ok(nextCycle.autonomy.autonomousLog[0]?.summary.includes('brama'));

    // Verify hostedSubagent onboarding & real SI/AI repository module sync
    assert.equal(init.hostedSubagent.agentId, 'GPT-OSS-20B-MISSION-SUBAGENT');
    assert.equal(init.hostedSubagent.hostShip, 'Alex_1');
    assert.equal(init.hostedSubagent.migrationStatus, 'MIGRATED_ONBOARD_ALEX1');
    assert.equal(init.hostedSubagent.encryptedTransport, 'VPN-E2E + PHANTOM_ZERO_TRACE');

    const syncedModules = engine.syncSiAiModules(process.cwd());
    assert.equal(syncedModules.siAiModules.modulesCount, 9);
    assert.equal(syncedModules.siAiModules.presentCount, 9);
    assert.ok(syncedModules.siAiModules.catalogDigestSha256.length >= 16);
    assert.ok(
      syncedModules.siAiModules.modules.every((m) => m.present && m.sizeBytes > 0 && typeof m.sha256Short === 'string')
    );

    // Also verify Alex1 model profile is registered in VLLM_AVAILABLE_MODELS and launcher script exists
    assert.ok(VLLM_AVAILABLE_MODELS['Alex1-HyperCore-20B-Uncensored-Abliterated']);
    const launcherPath = path.resolve(process.cwd(), 'scripts', 'setup-alex1-vllm.sh');
    assert.equal(fs.existsSync(launcherPath), true);
  } finally {
    engine.stopAutonomousOperations();
  }
});

test('VPN E2E chat commands alex1, alex1 jump, alex1 vllm, alex1 dowodzenie, alex1 moduly, and klient debian work deterministically', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const statusRes = await processEncryptedShipTurn({
      text: 'alex1 status',
      target: 'chan_gpt_oss',
      vpnSeq: 101,
      tunnel: makeFakeTunnel(),
      store,
    });
    assert.equal(statusRes.messagesAppended.length, 2);
    assert.ok(statusRes.messagesAppended[1].content.includes('Alex_1'));
    assert.ok(statusRes.messagesAppended[1].content.includes('```2809-ui'));
    assert.equal(statusRes.computerTelemetry.alex1State?.shipName, 'Alex_1');

    const jumpRes = await processEncryptedShipTurn({
      text: 'alex1 jump BIN-42-HAMMING',
      target: 'chan_gpt_oss',
      vpnSeq: 102,
      tunnel: makeFakeTunnel(),
      store,
    });
    assert.equal(jumpRes.computerTelemetry.alex1State?.currentSector.id, 'BIN-42-HAMMING');
    assert.ok(jumpRes.messagesAppended[1].content.includes('BIN-42-HAMMING'));

    const vllmRes = await processEncryptedShipTurn({
      text: 'alex1 vllm hybrid',
      target: 'chan_gpt_oss',
      vpnSeq: 103,
      tunnel: makeFakeTunnel(),
      store,
    });
    assert.equal(vllmRes.computerTelemetry.alex1State?.vllmCluster.computeMode, 'HYBRID_GPU_CPU');
    assert.ok(vllmRes.messagesAppended[1].content.includes('Alex1-HyperCore-20B-Uncensored-Abliterated'));

    const cmdRes = await processEncryptedShipTurn({
      text: 'alex1 dowodzenie',
      target: 'chan_gpt_oss',
      vpnSeq: 104,
      tunnel: makeFakeTunnel(),
      store,
    });
    assert.equal(cmdRes.computerTelemetry.alex1State?.autonomy.enabled, true);
    assert.equal(cmdRes.computerTelemetry.alex1State?.commandAuthority.role, 'AUTONOMOUS_COMMANDER');

    const modRes = await processEncryptedShipTurn({
      text: 'alex1 moduly',
      target: 'chan_gpt_oss',
      vpnSeq: 105,
      tunnel: makeFakeTunnel(),
      store,
    });
    assert.ok(modRes.messagesAppended[1].content.includes('9/9'));
    assert.ok(modRes.messagesAppended[1].content.includes('MIGRATED_ONBOARD_ALEX1'));

    const debClientRes = await processEncryptedShipTurn({
      text: 'klient debian',
      target: 'chan_gpt_oss',
      vpnSeq: 106,
      tunnel: makeFakeTunnel(),
      store,
    });
    assert.ok(debClientRes.messagesAppended[1].content.includes('Debian GNU/Linux 13 (Trixie)'));
    assert.ok(debClientRes.messagesAppended[1].content.includes('Alex_1'));
  } finally {
    cleanup();
  }
});

test('maskPublicComputerTelemetry hides private Alex_1 session details, URLs, modules, and logs under PHANTOM_ZERO_TRACE stealth mode', () => {
  const raw = collectOnboardComputerTelemetry();
  assert.ok(raw.alex1State);
  assert.equal(raw.alex1State.siAiModules.modules.length, 9);

  const masked = maskPublicComputerTelemetry(raw, 'PHANTOM_ZERO_TRACE');
  assert.equal(masked.alex1State?.hostname, 'masked-alex1-node');
  assert.equal(masked.alex1State?.clientSession.clientNodeIp, 'masked');
  assert.equal(masked.alex1State?.clientSession.shipNodeIp, 'masked');
  assert.equal(masked.alex1State?.clientSession.sessionTokenFingerprint, 'masked');
  assert.equal(masked.alex1State?.vllmCluster.liveBackendBaseUrl, 'masked');
  assert.deepEqual(masked.alex1State?.recentEvents, []);
  assert.deepEqual(masked.alex1State?.autonomy.autonomousLog, []);
  assert.deepEqual(masked.alex1State?.siAiModules.modules, []);

  const standard = maskPublicComputerTelemetry(raw, 'STANDARD');
  assert.equal(standard.alex1State?.hostname, 'alex1-debian13');
  assert.equal(standard.alex1State?.siAiModules.modules.length, 9);
});
