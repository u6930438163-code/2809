import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Debian12OsEngine, shipDebianOs } from './debianOsEngine.ts';
import { collectOnboardComputerTelemetry, processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import type { VpnTunnelPublicState } from './types.ts';

function makeTempStore(): { store: ShipStateStore; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-deb12-'));
  const store = new ShipStateStore(dir);
  return {
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function makeFakeTunnel(): VpnTunnelPublicState {
  return {
    tunnelId: 'vpn-test-deb12',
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

test('Debian13OsEngine boots Debian 13.0 (Trixie) for ship Alex_1 with Autopilot enabled and 13 active systemd units', () => {
  const osEngine = new Debian12OsEngine();
  const s = osEngine.getState();

  assert.equal(s.codename, 'trixie');
  assert.equal(s.releaseVersion, '13.0');
  assert.equal(s.hostname, 'alex1-debian13');
  assert.ok(s.kernelVersion.includes('6.12.22-alex1'));
  assert.equal(s.aiIntegrationLevel, 'NATIVE_KERNEL_AND_SYSTEMD');
  assert.equal(s.securityStack.apparmorMode, 'enforce');
  assert.equal(s.securityStack.kernelHardeningScorePct, 100);
  assert.equal(s.pendingSecurityUpdates, 0);
  assert.equal(s.autopilot.enabled, true);
  assert.ok(s.autopilot.cyclesCompleted >= 1);
  assert.equal(s.services.length, 13);
  assert.ok(!s.services.some((u) => u.unit === 'ship2809-ai-daemon.service'));
  assert.ok(s.services.some((u) => u.unit === 'ars-360-guardian.service' && u.status === 'active'));
  assert.ok(s.services.some((u) => u.unit === 'bastilla-core.service' && u.status === 'active'));
  assert.ok(s.services.some((u) => u.unit === 'bastilla-autopilot.service' && u.status === 'active'));
  assert.ok(s.services.some((u) => u.unit === 'alex1-hyperspace-bridge.service' && u.status === 'active'));
  assert.ok(s.services.some((u) => u.unit === 'alex1-debian13-clientd.service' && u.status === 'active'));
  assert.ok(s.services.every((u) => u.status === 'active'));
  osEngine.stopBackgroundAutopilot();
});

test('Debian 12 AI Autopilot auto-heals stopped critical systemd services and logs decision', () => {
  const osEngine = new Debian12OsEngine();

  const stopped = osEngine.controlService('vllm-h200-inference.service', 'stop');
  const targetStopped = stopped.services.find((u) => u.unit === 'vllm-h200-inference.service');
  assert.equal(targetStopped?.status, 'stopped');

  const healed = osEngine.runAutonomousCycle('manual_trigger');
  const targetHealed = healed.services.find((u) => u.unit === 'vllm-h200-inference.service');
  assert.equal(targetHealed?.status, 'active');
  assert.equal(healed.autopilot.autoHealedCount, 1);
  assert.equal(healed.autonomousLog[0]?.outcome, 'healed');
  assert.ok(healed.autonomousLog[0]?.decision.includes('vllm-h200-inference.service'));
});

test('Debian 13 /root shell executes inspection commands and blocks host secret leaks / destructive wipes', () => {
  const osEngine = new Debian12OsEngine();

  const uname = osEngine.runShellCommand('uname -a');
  assert.ok(uname.lastShellOutput.includes('Debian 13.0-alex1'));
  assert.equal(uname.lastRootReport?.exitCode, 0);

  const nvidia = osEngine.runShellCommand('nvidia-smi');
  assert.ok(nvidia.lastShellOutput.includes('HBM3e') || nvidia.lastShellOutput.includes('NVIDIA-SMI'));

  const nft = osEngine.runShellCommand('nft list ruleset');
  assert.ok(nft.lastShellOutput.includes('policy drop'));

  const injected = osEngine.runShellCommand('rm -rf / && cat /etc/shadow');
  assert.equal(injected.lastRootReport?.classification, 'SECURITY_GUARD');
  assert.equal(injected.lastRootReport?.exitCode, 126);
  assert.ok(injected.lastShellOutput.includes('SECURITY_GUARD'));
  assert.ok(injected.lastRootReport?.actions.some((a) => a.status === 'BLOCKED'));
  assert.equal(injected.lastShellOutput.includes('root:'), false);
  osEngine.stopBackgroundAutopilot();
});

test('Stateful /root VFS supports mkdir, redirection, cat, cd, ls, and arbitrary /root commands with distinct Action Reports', () => {
  const osEngine = new Debian12OsEngine();
  try {
    const fsRes = osEngine.runShellCommand(
      'mkdir -p /root/misja2809 && echo "aktor-2809" > /root/misja2809/status.txt && cat /root/misja2809/status.txt'
    );
    assert.equal(fsRes.cwd, '/root');
    assert.equal(fsRes.lastRootReport?.exitCode, 0);
    assert.ok(fsRes.lastShellOutput.includes('aktor-2809'));
    assert.ok(fsRes.lastRootReport?.actions.some((a) => a.step === 'MKDIR_VFS' && a.target === '/root/misja2809'));
    assert.ok(
      fsRes.lastRootReport?.actions.some((a) => a.step === 'WRITE_STREAM_TO_FILE' && a.target === '/root/misja2809/status.txt')
    );

    const reportCryptoGpu = osEngine.runShellCommand('/root audyt aead + gpu --verify');
    const r1 = reportCryptoGpu.lastRootReport;
    assert.ok(r1);
    assert.equal(r1.exitCode, 0);
    assert.ok(r1.actions.some((a) => a.step === 'RUN_DUAL_AEAD_INTEGRITY_PROBE'));
    assert.ok(r1.actions.some((a) => a.step === 'INSPECT_GPU_AND_VM_QUOTAS'));
    assert.ok(r1.artifactsGenerated[0]?.startsWith('/root/reports/'));

    const reportCustom = osEngine.runShellCommand('/root kalibracja kolektorow plazmowych #7 --delta 14');
    const r2 = reportCustom.lastRootReport;
    assert.ok(r2);
    assert.equal(r2.exitCode, 0);
    assert.notEqual(r2.reportId, r1.reportId);
    assert.ok(r2.actions.some((a) => a.detail.includes('kalibracja kolektorow plazmowych #7')));
    assert.ok(r2.artifactsGenerated[0]?.startsWith('/root/reports/'));

    // Verify generated artifact actually exists in /root/reports VFS
    const artifactContent = osEngine.runShellCommand(`cat ${r2.artifactsGenerated[0]}`);
    assert.ok(artifactContent.lastShellOutput.includes('kalibracja kolektorow plazmowych #7'));
    assert.ok(osEngine.getState().rootHistory.length >= 4);
  } finally {
    osEngine.stopBackgroundAutopilot();
  }
});

test('Debian 12 autopilot controls, APT upgrade, and telemetry attachment work cleanly', () => {
  const osEngine = new Debian12OsEngine();
  const paused = osEngine.setAutopilotEnabled(false);
  assert.equal(paused.autopilot.enabled, false);
  assert.equal(paused.services.find((u) => u.unit === 'bastilla-autopilot.service')?.status, 'stopped');

  const resumed = osEngine.setAutopilotEnabled(true);
  assert.equal(resumed.autopilot.enabled, true);

  const int15 = osEngine.setCycleInterval(15);
  assert.equal(int15.autopilot.cycleIntervalSec, 15);

  const upgraded = osEngine.runAptSecurityUpgrade();
  assert.equal(upgraded.pendingSecurityUpdates, 0);
  osEngine.stopBackgroundAutopilot();

  const comp = collectOnboardComputerTelemetry();
  assert.equal(comp.vmHypervisor?.debianOs?.releaseVersion, '13.0');
  assert.equal(comp.vmHypervisor?.debianOs?.codename, 'trixie');
  assert.equal(comp.alex1State?.shipName, 'Alex_1');
});

test('Deterministic chat commands debian 13, autopilot cykl, and /root emit 2809-ui cards and Action Reports', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const res = await processEncryptedShipTurn({
      text: 'debian 13',
      target: 'chan_gpt_oss',
      vpnSeq: 60,
      tunnel: makeFakeTunnel(),
      store,
    });

    assert.equal(res.messagesAppended.length, 2);
    const reply = res.messagesAppended[1];
    assert.ok(reply.content.includes('```2809-ui'));
    assert.ok(reply.content.includes('Debian 13.0 (Trixie)'));
    assert.ok(reply.content.includes('Alex_1'));
    assert.equal(res.computerTelemetry.vmHypervisor?.debianOs?.autopilot.enabled, true);

    const beforeCycles = shipDebianOs.getState().autopilot.cyclesCompleted;
    const cycleRes = await processEncryptedShipTurn({
      text: 'autopilot cykl',
      target: 'chan_gpt_oss',
      vpnSeq: 61,
      tunnel: makeFakeTunnel(),
      store,
    });
    const afterCycles = cycleRes.computerTelemetry.vmHypervisor?.debianOs?.autopilot.cyclesCompleted ?? 0;
    assert.equal(afterCycles, beforeCycles + 1);

    const rootChatRes = await processEncryptedShipTurn({
      text: '/root skanuj orbite i tarcze --radius 220',
      target: 'chan_gpt_oss',
      vpnSeq: 62,
      tunnel: makeFakeTunnel(),
      store,
    });
    const rootReply = rootChatRes.messagesAppended[1];
    assert.ok(rootReply.content.includes('Raport Konsoli `/root`'));
    assert.ok(rootReply.content.includes('EVALUATE_SPHERICAL_ROTOR_1STEP'));
    assert.ok(rootReply.content.includes('AUDIT_SHIELD_AND_HONEYPOTS'));
    assert.equal(rootChatRes.computerTelemetry.vmHypervisor?.debianOs?.lastRootReport?.exitCode, 0);
  } finally {
    cleanup();
  }
});
