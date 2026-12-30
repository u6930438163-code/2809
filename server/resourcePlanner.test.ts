import assert from 'node:assert/strict';
import test from 'node:test';
import { computeEbonHawk28ResourcePlan } from './resourcePlanner';

test('ebon_hawk_28 GPU workstation negotiates 16K 120Hz / 120FPS and balanced dynamic cgroup slices', () => {
  const plan = computeEbonHawk28ResourcePlan({
    hostname: 'ebon-hawk-28',
    cpuCores: 64,
    ramTotalGb: 256,
    ramFreeGb: 210,
    gpuCount: 2,
    gpuModel: 'NVIDIA RTX 6000 Ada Generation',
    vramTotalGb: 96,
    maxFramebufferPx: 16384,
    hwEncoder: 'nvenc_av1',
    isEbonHawk28Host: true,
    sshConfigured: true,
    targetHost: 'ebon-hawk-28.local',
  });

  assert.equal(plan.hostingStatus, 'HOSTED_ON_EBON_HAWK_28');
  assert.equal(plan.graphics.negotiatedTier, '16K_120HZ');
  assert.equal(plan.graphics.negotiatedResolution, '15360x8640');
  assert.equal(plan.graphics.negotiatedRefreshHz, 120);
  assert.equal(plan.graphics.negotiatedFps, 120);
  assert.equal(plan.graphics.achievableOnCurrentHost, true);
  assert.equal(plan.missingHostingSecrets.length, 0);

  // VRAM budgets across services must never exceed physical VRAM
  const totalVramAllocated = plan.slices.reduce((acc, s) => acc + s.gpuVramBudgetGb, 0);
  assert.ok(totalVramAllocated <= 96);
  // OS safety reserve is strictly positive
  assert.ok(plan.osReserve.cpuCores >= 1);
  assert.ok(plan.osReserve.ramGb >= 1.5);
});

test('mid-range GPU steps down cleanly to 8K 120Hz and entry GPU to 4K 120Hz', () => {
  const mid = computeEbonHawk28ResourcePlan({
    hostname: 'ebon-hawk-28',
    cpuCores: 16,
    ramTotalGb: 64,
    ramFreeGb: 48,
    gpuCount: 1,
    gpuModel: 'NVIDIA RTX 4080',
    vramTotalGb: 16,
    maxFramebufferPx: 16384,
    hwEncoder: 'nvenc_av1',
    isEbonHawk28Host: true,
    sshConfigured: false,
    targetHost: null,
  });
  assert.equal(mid.graphics.negotiatedTier, '8K_120HZ');
  assert.equal(mid.graphics.negotiatedResolution, '7680x4320');
  assert.equal(mid.graphics.negotiatedRefreshHz, 120);

  const entry = computeEbonHawk28ResourcePlan({
    hostname: 'ebon-hawk-28',
    cpuCores: 8,
    ramTotalGb: 32,
    ramFreeGb: 20,
    gpuCount: 1,
    gpuModel: 'NVIDIA RTX 3060',
    vramTotalGb: 8,
    maxFramebufferPx: 8192,
    hwEncoder: 'nvenc_hevc',
    isEbonHawk28Host: true,
    sshConfigured: false,
    targetHost: null,
  });
  assert.equal(entry.graphics.negotiatedTier, '4K_120HZ');
  assert.equal(entry.graphics.negotiatedResolution, '3840x2160');
});

test('AI Studio sandbox without GPU honestly reports fallback and required hosting secrets', () => {
  const sandbox = computeEbonHawk28ResourcePlan({
    hostname: 'localhost',
    cpuCores: 4,
    ramTotalGb: 8,
    ramFreeGb: 5,
    gpuCount: 0,
    gpuModel: null,
    vramTotalGb: 0,
    maxFramebufferPx: 0,
    hwEncoder: 'software',
    isEbonHawk28Host: false,
    sshConfigured: false,
    targetHost: null,
  });

  assert.equal(sandbox.hostingStatus, 'AI_STUDIO_SANDBOX_PENDING_CREDENTIALS');
  assert.equal(sandbox.graphics.negotiatedTier, '1080P_120HZ_CPU_FALLBACK');
  assert.equal(sandbox.graphics.achievableOnCurrentHost, false);
  assert.ok(sandbox.missingHostingSecrets.includes('EBON_HAWK_28_HOST'));
  assert.ok(sandbox.missingHostingSecrets.includes('EBON_HAWK_28_SSH_PRIVATE_KEY'));
});
