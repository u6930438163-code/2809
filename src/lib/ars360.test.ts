import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFaultGraphFromInfra,
  evaluateAcceptanceMatrix,
  runArs360Evaluation,
  runOuroborosCycleCheck,
  runStepZeroElimination,
} from './ars360';
import { build2809AuditFindings } from '../../server/audit2809';
import type { InfrastructureProfile, Priorytet0Verification } from './types';

const mockSandboxInfra: InfrastructureProfile = {
  target: 'LOCAL_SANDBOX',
  hostname: 'localhost',
  environmentClass: 'CONTAINER_SANDBOX',
  osName: 'Debian GNU/Linux 12 (bookworm)',
  osVersionId: '12',
  osCodename: 'bookworm',
  isDebian13Trixie: false,
  kernel: '4.19.0-gvisor',
  architecture: 'x86_64',
  cpuModel: 'AMD',
  cpuCores: 4,
  ramTotalMb: 4096,
  ramUsedMb: 512,
  ramFreeMb: 3584,
  gpu: 'none',
  diskTotalGb: 504,
  diskUsedGb: 1,
  diskAvailGb: 503,
  diskUsePercent: 1,
  privileges: 'uid=1000(appuser)',
  virtualization: 'gVisor container',
  persistentStorage: false,
  systemdAvailable: false,
  uptimeSeconds: 120,
  installedBinaries: { node: true, python3: true, git: true, tmux: false, sqlite3: false },
  networkInterfaces: ['lo', 'eth0'],
  collectedAt: '2026-12-28T19:00:00.000Z',
};

const mockVerificationBlocked: Priorytet0Verification = {
  API_CONNECTION_STATUS: 'FALLBACK_CONNECTED',
  AUTHENTICATION_STATUS: 'AUTHENTICATED',
  ACTUAL_PROVIDER: 'Google Gemini API',
  ACTUAL_MODEL_ID: 'gemini-4-hydrogen',
  AGENT_CONNECTION_STATUS: 'GEMINI_FALLBACK_ACTIVE',
  MCP_TOOLS_AVAILABLE: ['host_inspect', 'exec_command', 'ars360_diagnose'],
  EBON_HAWK_28_CONNECTION_STATUS: 'BLOCKED_MISSING_CREDENTIALS',
  EXECUTION_ENVIRONMENT: 'CONTAINER_SANDBOX (gVisor / Debian 12 bookworm)',
  REAL_RESPONSE_LATENCY: '240 ms',
  latencyMs: 240,
  primaryAgentConfigured: false,
  primaryAgentError: 'GPT_OSS_API_KEY lub GPT_OSS_BASE_URL nie są ustawione',
  fallbackActive: true,
  environmentClass: 'CONTAINER_SANDBOX',
  secrets: [
    { name: 'GEMINI_API_KEY', configured: true, requiredFor: 'Gemini fallback' },
    { name: 'GPT_OSS_API_KEY', configured: false, requiredFor: 'GPT-OSS 20B' },
    { name: 'GPT_OSS_BASE_URL', configured: false, requiredFor: 'GPT-OSS 20B' },
    { name: 'EBON_HAWK_28_HOST', configured: false, requiredFor: 'ebon_hawk_28 SSH' },
    { name: 'EBON_HAWK_28_SSH_USER', configured: false, requiredFor: 'ebon_hawk_28 SSH' },
    { name: 'EBON_HAWK_28_SSH_PRIVATE_KEY', configured: false, requiredFor: 'ebon_hawk_28 SSH' },
    { name: 'EBON_HAWK_28_MCP_URL', configured: false, requiredFor: 'ebon_hawk_28 MCP' },
    { name: 'EBON_HAWK_28_MCP_TOKEN', configured: false, requiredFor: 'ebon_hawk_28 MCP' },
  ],
  checkedAt: '2026-12-28T19:00:00.000Z',
};

test('Step Zero Elimination prunes zero-impact probes and retains real faults', () => {
  const faults = buildFaultGraphFromInfra(mockSandboxInfra, mockVerificationBlocked);
  const result = runStepZeroElimination(faults);
  assert.equal(result.prunedIds.includes('probe-noop-cache'), true);
  assert.equal(result.retainedIds.includes('fault-ebon-hawk-28-ssh'), true);
  assert.equal(result.retainedIds.includes('fault-os-debian13'), true);
});

test('Ouroboros detects dependency cycles accurately', () => {
  const cyclic = runOuroborosCycleCheck([
    { id: 'A', dependsOn: ['B'] },
    { id: 'B', dependsOn: ['A'] },
  ]);
  assert.equal(cyclic.stable, false);
  assert.equal(cyclic.cyclesDetected.length > 0, true);

  const acyclic = runOuroborosCycleCheck([
    { id: 'A', dependsOn: [] },
    { id: 'B', dependsOn: ['A'] },
  ]);
  assert.equal(acyclic.stable, true);
  assert.equal(acyclic.cyclesDetected.length, 0);
});

test('ARS-360 full pipeline flags PARTIAL_BLOCKED when ebon_hawk_28 credentials are missing', () => {
  const report = runArs360Evaluation(mockSandboxInfra, mockVerificationBlocked);
  assert.equal(report.evaluationSphere.verdict, 'PARTIAL_BLOCKED');
  assert.equal(report.ouroboros.stable, true);
  assert.equal(report.exactAntichain.minimalRootCauses.includes('fault-gpt-oss'), true);
  assert.equal(report.exactAntichain.minimalRootCauses.includes('fault-ebon-hawk-28-ssh'), true);
  assert.equal(report.implicitRepairDag.length > 0, true);
  assert.equal(report.dynamicProgramming.totalMinCost > 0, true);
});

test('Acceptance Matrix never reports PASS for container-as-VM or missing Debian 13 (18 keys)', () => {
  const matrix = evaluateAcceptanceMatrix({
    infra: mockSandboxInfra,
    verification: mockVerificationBlocked,
    terminalTested: true,
    mcpTested: true,
    guiAvailable: false,
    githubSynced: false,
    databaseReady: true,
    privateAccessUrl: null,
  });

  assert.equal(matrix.length, 18);
  const byKey = new Map(matrix.map((m) => [m.key, m]));
  assert.equal(byKey.get('DEBIAN_13_INSTALLED')?.status, 'BLOCKED');
  assert.equal(byKey.get('EXTERNAL_VM_VERIFIED')?.status, 'BLOCKED');
  assert.equal(byKey.get('GPT_OSS_20B_CONNECTED')?.status, 'BLOCKED');
  assert.equal(byKey.get('AI_STUDIO_INDEPENDENCE')?.status, 'BLOCKED');
  assert.equal(byKey.get('PRIVATE_ACCESS_URL')?.status, 'BLOCKED');
  assert.equal(byKey.get('GEMINI_FALLBACK')?.status, 'PASS');
  assert.equal(byKey.get('REAL_LINUX_TERMINAL')?.status, 'PASS');
  assert.equal(byKey.get('ARS360_ACTIVE')?.status, 'PASS');
  assert.equal(byKey.get('CLOUDFLARE_INDEPENDENCE')?.status, 'PASS');
});

test('2809 Forensic Audit classifies legacy Alex_1 and Debian13 engines as software simulation', () => {
  const findings = build2809AuditFindings();
  const alexFinding = findings.find((f) => f.component.includes('Most Alex_1'));
  const debianFinding = findings.find((f) => f.component.includes('System operacyjny Debian 13'));
  assert.equal(alexFinding?.classification, 'SOFTWARE_SIMULATION');
  assert.equal(alexFinding?.legacy2809Source.includes('alex1HyperspaceEngine.ts'), true);
  assert.equal(alexFinding?.current2810Status.includes('ebon_hawk_28'), true);
  assert.equal(debianFinding?.classification, 'SOFTWARE_SIMULATION');
  assert.equal(debianFinding?.legacy2809Source.includes('debianOsEngine.ts'), true);
});

test('Native Debian 13 Trixie ebon_hawk_28 VM host is verified OPTIMAL without remote SSH keys to itself', () => {
  const nativeDebian13Infra: InfrastructureProfile = {
    ...mockSandboxInfra,
    target: 'EBON_HAWK_28_LOCAL_VM',
    hostname: 'ebon-hawk-28',
    environmentClass: 'FULL_EXTERNAL_VM',
    osName: 'Debian GNU/Linux 13 (trixie)',
    osVersionId: '13',
    osCodename: 'trixie',
    isDebian13Trixie: true,
    kernel: '6.12.17-amd64',
    virtualization: 'kvm',
    persistentStorage: true,
    systemdAvailable: true,
    installedBinaries: { node: true, python3: true, git: true, tmux: true, sqlite3: true },
  };
  const nativeVerification: Priorytet0Verification = {
    ...mockVerificationBlocked,
    EBON_HAWK_28_CONNECTION_STATUS: 'CONNECTED_LOCAL_VM',
    primaryAgentConfigured: true,
    primaryAgentError: null,
    AGENT_CONNECTION_STATUS: 'GPT_OSS_ACTIVE',
    API_CONNECTION_STATUS: 'CONNECTED',
    environmentClass: 'FULL_EXTERNAL_VM',
  };

  const ars = runArs360Evaluation(nativeDebian13Infra, nativeVerification);
  assert.equal(ars.evaluationSphere.verdict, 'OPTIMAL_VERIFIED');
  assert.equal(ars.stepZeroElimination.retainedIds.length, 0);

  const matrix = evaluateAcceptanceMatrix({
    infra: nativeDebian13Infra,
    verification: nativeVerification,
    terminalTested: true,
    mcpTested: false,
    guiAvailable: false,
    githubSynced: true,
    databaseReady: true,
    privateAccessUrl: 'https://ebon-hawk-28.tailnet.ts.net',
  });
  const byKey = new Map(matrix.map((m) => [m.key, m]));
  assert.equal(byKey.get('EXTERNAL_VM_VERIFIED')?.status, 'PASS');
  assert.equal(byKey.get('DEBIAN_13_INSTALLED')?.status, 'PASS');
  assert.equal(byKey.get('PERSISTENT_STORAGE')?.status, 'PASS');
  assert.equal(byKey.get('SYSTEMD_ACTIVE')?.status, 'PASS');
  assert.equal(byKey.get('MCP_CONNECTED')?.status, 'PASS');
});

test('External ebon_hawk_28 VM connected over both SSH and MCP passes remote verification', () => {
  const remoteVesselInfra: InfrastructureProfile = {
    ...mockSandboxInfra,
    target: 'EBON_HAWK_28_REMOTE',
    hostname: 'ebon-hawk-28',
    environmentClass: 'FULL_EXTERNAL_VM',
    osName: 'Debian GNU/Linux 13 (trixie)',
    osVersionId: '13',
    osCodename: 'trixie',
    isDebian13Trixie: true,
    kernel: '6.12.17-amd64',
    virtualization: 'kvm',
    persistentStorage: true,
    systemdAvailable: true,
    installedBinaries: { node: true, python3: true, git: true, tmux: true, sqlite3: true },
  };
  const remoteVerification: Priorytet0Verification = {
    ...mockVerificationBlocked,
    EBON_HAWK_28_CONNECTION_STATUS: 'CONNECTED_SSH_AND_MCP',
    sshConnected: true,
    mcpConnected: true,
    graphicsDesktopUrl: 'https://ebon-hawk-28.example.ts.net/novnc/vnc.html',
    primaryAgentConfigured: true,
    primaryAgentError: null,
    AGENT_CONNECTION_STATUS: 'GPT_OSS_ACTIVE',
    API_CONNECTION_STATUS: 'CONNECTED',
    environmentClass: 'FULL_EXTERNAL_VM',
  };

  const ars = runArs360Evaluation(remoteVesselInfra, remoteVerification);
  assert.equal(ars.evaluationSphere.verdict, 'OPTIMAL_VERIFIED');
  assert.equal(ars.stepZeroElimination.retainedIds.length, 0);

  const matrix = evaluateAcceptanceMatrix({
    infra: remoteVesselInfra,
    verification: remoteVerification,
    terminalTested: true,
    mcpTested: false,
    guiAvailable: true,
    githubSynced: true,
    databaseReady: true,
    privateAccessUrl: 'https://ebon-hawk-28.example.ts.net',
  });
  const byKey = new Map(matrix.map((m) => [m.key, m]));
  assert.equal(byKey.get('MCP_CONNECTED')?.status, 'PASS');
  assert.equal(byKey.get('EXTERNAL_VM_VERIFIED')?.status, 'PASS');
  assert.equal(byKey.get('PRIVATE_ACCESS_URL')?.status, 'PASS');
});



