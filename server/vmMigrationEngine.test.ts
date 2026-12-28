import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { collectOnboardComputerTelemetry, processEncryptedShipTurn } from './shipComputer.ts';
import { maskPublicComputerTelemetry } from './stealthDefense.ts';
import { ShipStateStore } from './store.ts';
import type { VpnTunnelPublicState } from './types.ts';
import { ShipVmHypervisorEngine, shipVmHypervisor } from './vmMigrationEngine.ts';

function makeTempStore(): { store: ShipStateStore; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-vm-'));
  const filePath = path.join(dir, 'state.json');
  const store = new ShipStateStore(filePath);
  return {
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function makeFakeTunnel(): VpnTunnelPublicState {
  return {
    tunnelId: 'vpn-test-vm',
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

test('ShipVmHypervisorEngine migrates current host VM onto Statek 2809 with dynamic allocation and H200 GPU', () => {
  const vm = new ShipVmHypervisorEngine();
  const s = vm.getState();

  assert.equal(s.stage, 'MIGRATED_ON_SHIP_2809');
  assert.equal(s.migrationProgressPct, 100);
  assert.equal(s.liveCutoverCount, 1);
  assert.equal(s.sourceHostFingerprint.pid, process.pid);
  assert.equal(s.sourceHostFingerprint.hostname, os.hostname());
  assert.equal(s.resources.dynamicAllocationEnabled, true);
  assert.equal(s.resources.policy, 'DYNAMIC_ELASTIC');
  assert.equal(s.gpu.assigned, true);
  assert.equal(s.gpu.profileId, 'SINGLE_H200_141GB');
  assert.equal(s.gpu.vramTotalGb, 141);

  const afterCutover = vm.executeLiveMigration();
  assert.equal(afterCutover.liveCutoverCount, 2);
  assert.ok(afterCutover.downtimeMs < 2);
});

test('ShipVmHypervisorEngine dynamically scales vCPU/RAM on policy change, bounds, and stress burst', () => {
  const vm = new ShipVmHypervisorEngine();
  const eco = vm.setPolicy('ECO_CRUISE');
  const burst = vm.triggerStressBurst();

  assert.ok(burst.resources.vcpuAllocated >= eco.resources.vcpuAllocated);
  assert.ok(burst.resources.ramAllocatedGb >= eco.resources.ramAllocatedGb);
  assert.ok(burst.resources.autoscalingEventsCount > eco.resources.autoscalingEventsCount);

  const bounded = vm.setBounds({ vcpuMin: 8, vcpuMax: 32, ramMinGb: 32, ramMaxGb: 128 });
  assert.equal(bounded.resources.vcpuMin, 8);
  assert.equal(bounded.resources.vcpuMax, 32);
  assert.ok(bounded.resources.vcpuAllocated >= 8 && bounded.resources.vcpuAllocated <= 32);
  assert.ok(bounded.resources.ramAllocatedGb >= 32 && bounded.resources.ramAllocatedGb <= 128);

  const manual = vm.setDynamicAllocation(false);
  assert.equal(manual.resources.dynamicAllocationEnabled, false);
});

test('GPU assignment updates VRAM/Tensor metrics and synchronizes with vLLM engine telemetry', () => {
  const prevProfile = shipVmHypervisor.getState().gpu.profileId;
  const prevAssigned = shipVmHypervisor.getState().gpu.assigned;
  try {
    const dual = shipVmHypervisor.assignGpu('DUAL_H200_NVLINK_282GB', true);
    assert.equal(dual.gpu.gpuCount, 2);
    assert.equal(dual.gpu.vramTotalGb, 282);
    assert.equal(dual.gpu.tensorCoresActive, 1056);

    const detached = shipVmHypervisor.assignGpu('DUAL_H200_NVLINK_282GB', false);
    assert.equal(detached.gpu.assigned, false);
    assert.equal(detached.gpu.vramTotalGb, 0);
  } finally {
    shipVmHypervisor.assignGpu(prevProfile, prevAssigned);
  }
});

test('maskPublicComputerTelemetry hides VM source host fingerprint when cloaked', () => {
  const comp = collectOnboardComputerTelemetry();
  const masked = maskPublicComputerTelemetry(comp, 'PHANTOM_ZERO_TRACE');
  assert.equal(masked.vmHypervisor?.sourceHostFingerprint.hostname, 'masked-node-2809');
  assert.equal(masked.vmHypervisor?.sourceHostFingerprint.pid, 0);

  const unmasked = maskPublicComputerTelemetry(comp, 'STANDARD');
  assert.equal(unmasked.vmHypervisor?.sourceHostFingerprint.pid, process.pid);
});

test('deterministic migracja vm and gpu dual commands emit interactive 2809-ui cards', async () => {
  const { store, cleanup } = makeTempStore();
  const prevProfile = shipVmHypervisor.getState().gpu.profileId;
  try {
    const res = await processEncryptedShipTurn({
      text: 'migracja vm',
      target: 'chan_gpt_oss',
      vpnSeq: 20,
      tunnel: makeFakeTunnel(),
      store,
    });

    assert.equal(res.messagesAppended.length, 2);
    const reply = res.messagesAppended[1];
    assert.ok(reply.content.includes('```2809-ui'));
    assert.ok(reply.content.includes('Stan Migracji VM, Zasobów Dynamicznych i GPU na Statku 2809'));
    assert.equal(res.computerTelemetry.vmHypervisor?.stage, 'MIGRATED_ON_SHIP_2809');

    const gpuRes = await processEncryptedShipTurn({
      text: 'gpu dual',
      target: 'chan_gpt_oss',
      vpnSeq: 21,
      tunnel: makeFakeTunnel(),
      store,
    });
    assert.equal(gpuRes.computerTelemetry.vmHypervisor?.gpu.profileId, 'DUAL_H200_NVLINK_282GB');
    assert.equal(gpuRes.computerTelemetry.vmHypervisor?.gpu.vramTotalGb, 282);
  } finally {
    shipVmHypervisor.assignGpu(prevProfile, true);
    cleanup();
  }
});
