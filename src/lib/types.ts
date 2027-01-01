export type AcceptanceStatus = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT_TESTED';

export type EnvironmentClass =
  | 'FULL_EXTERNAL_VM'
  | 'CONTAINER_SANDBOX'
  | 'LOCAL_HOST'
  | 'UNREACHABLE';

export interface SecretStatus {
  name: string;
  configured: boolean;
  requiredFor: string;
}

export interface Priorytet0Verification {
  API_CONNECTION_STATUS: 'CONNECTED' | 'FALLBACK_CONNECTED' | 'ERROR' | 'UNCONFIGURED';
  AUTHENTICATION_STATUS: 'AUTHENTICATED' | 'MISSING_KEY' | 'AUTH_FAILED';
  ACTUAL_PROVIDER: string;
  ACTUAL_MODEL_ID: string;
  AGENT_CONNECTION_STATUS: 'GEMINI_ACTIVE' | 'GPT_OSS_ACTIVE' | 'GEMINI_FALLBACK_ACTIVE' | 'OFFLINE';
  MCP_TOOLS_AVAILABLE: string[];
  EBON_HAWK_28_CONNECTION_STATUS:
    | 'CONNECTED_SSH'
    | 'CONNECTED_MCP'
    | 'CONNECTED_SSH_AND_MCP'
    | 'CONNECTED_LOCAL_VM'
    | 'BLOCKED_MISSING_CREDENTIALS'
    | 'UNREACHABLE';
  EXECUTION_ENVIRONMENT: string;
  REAL_RESPONSE_LATENCY: string;
  latencyMs: number | null;
  primaryAgentConfigured: boolean;
  primaryAgentError: string | null;
  fallbackActive: boolean;
  environmentClass: EnvironmentClass;
  sshConnected?: boolean;
  mcpConnected?: boolean;
  graphicsDesktopUrl?: string | null;
  secrets: SecretStatus[];
  checkedAt: string;
}

export interface InfrastructureProfile {
  target: 'LOCAL_SANDBOX' | 'EBON_HAWK_28_REMOTE' | 'EBON_HAWK_28_LOCAL_VM';
  hostname: string;
  environmentClass: EnvironmentClass;
  osName: string;
  osVersionId: string;
  osCodename: string;
  isDebian13Trixie: boolean;
  kernel: string;
  architecture: string;
  cpuModel: string;
  cpuCores: number;
  ramTotalMb: number;
  ramUsedMb: number;
  ramFreeMb: number;
  gpu: string;
  diskTotalGb: number;
  diskUsedGb: number;
  diskAvailGb: number;
  diskUsePercent: number;
  privileges: string;
  virtualization: string;
  persistentStorage: boolean;
  systemdAvailable: boolean;
  uptimeSeconds: number;
  installedBinaries: Record<string, boolean>;
  networkInterfaces: string[];
  displaySession?: string;
  collectedAt: string;
}

export interface EbonHawk28MigrationReport {
  status: 'BLOCKED_MISSING_CREDENTIALS' | 'SSH_UNREACHABLE' | 'DEPLOYED_VERIFIED' | 'FAILED';
  targetHost: string | null;
  sshConnected: boolean;
  mcpConnected: boolean;
  novncReady: boolean;
  novncUrl: string | null;
  steps: Array<{ step: string; ok: boolean; detail: string }>;
  missingSecrets: string[];
  checkedAt: string;
}

export interface OracleMigrationReport {
  status:
    | 'BLOCKED_MISSING_ORACLE_CREDENTIALS'
    | 'BLOCKED_INVALID_TARGET_HOST'
    | 'SSH_UNREACHABLE'
    | 'DEPLOYED_VERIFIED'
    | 'FAILED';
  targetHost: string | null;
  sshUser: string | null;
  sshConnected: boolean;
  ociMetadataVerified: boolean;
  architecture: string | null;
  osName: string | null;
  healthVerified: boolean;
  publicUrl: string | null;
  missingSecrets: string[];
  readyArtifacts: Array<{ path: string; present: boolean; syntaxOk: boolean }>;
  stateSnapshotSummary: {
    chatMessagesCount: number;
    agentMemoryCount: number;
    taskQueueCount: number;
    approxJsonKb: number;
  };
  freeTierRecommendations: Array<{
    shape: string;
    specs: string;
    cost: string;
  }>;
  steps: Array<{ step: string; ok: boolean; detail: string }>;
  checkedAt: string;
}

export type AcceptanceKey =
  | 'EXTERNAL_VM_VERIFIED'
  | 'DEBIAN_13_INSTALLED'
  | 'FRONTEND_MIGRATED'
  | 'BACKEND_MIGRATED'
  | 'DATABASE_MIGRATED'
  | 'PERSISTENT_STORAGE'
  | 'REAL_LINUX_TERMINAL'
  | 'GPT_OSS_20B_CONNECTED'
  | 'GEMINI_FALLBACK'
  | 'MCP_CONNECTED'
  | 'ARS360_ACTIVE'
  | 'SYSTEMD_ACTIVE'
  | 'GITHUB_SYNC'
  | 'AI_STUDIO_INDEPENDENCE'
  | 'CLOUDFLARE_INDEPENDENCE'
  | 'BACKGROUND_EXECUTION'
  | 'SECURITY_VERIFIED'
  | 'PRIVATE_ACCESS_URL';

export interface AcceptanceReportItem {
  key: AcceptanceKey;
  label: string;
  status: AcceptanceStatus;
  evidence: string;
  blocker?: string;
}

export interface AcceptanceTestCommandResult {
  command: string;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  hostId: string;
}

export interface AcceptanceSuiteResult {
  ranAt: string;
  hostTarget: string;
  commands: AcceptanceTestCommandResult[];
  filePersistenceTest: {
    passed: boolean;
    path: string;
    detail: string;
  };
  pythonTest: {
    passed: boolean;
    output: string;
  };
  report: AcceptanceReportItem[];
}

export interface ExecutionDetail {
  tool: string;
  command: string;
  durationMs: number;
  hostId: string;
  exitCode: number;
  output: string;
}

export type ChatChannel = 'bastilla' | 'ars28';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  channel?: ChatChannel;
  provider?: string;
  modelId?: string;
  requestedAgent?: string;
  fallbackUsed?: boolean;
  fallbackReason?: string | null;
  latencyMs?: number;
  timestamp: string;
  executionDetails?: ExecutionDetail[];
}

export interface Ars360FaultNode {
  id: string;
  component: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  description: string;
  barrier: string;
  dependsOn: string[];
  repairCost: number;
  ramDeltaMb: number;
  cpuDeltaPct: number;
  reversible: boolean;
  zeroImpact?: boolean;
}

export interface Ars360RepairStep {
  id: string;
  action: string;
  targetNodeId: string;
  cost: number;
  dependsOnSteps: string[];
  rollbackAction: string;
  estimatedRamSavingsMb: number;
  estimatedCpuSavingsPct: number;
}

export interface Ars360Report {
  runId: string;
  timestamp: string;
  hostId: string;
  beforeMetrics: {
    ramUsedMb: number;
    ramTotalMb: number;
    cpuLoadPct: number;
    activeIssues: number;
  };
  afterMetrics: {
    ramUsedMb: number;
    ramTotalMb: number;
    cpuLoadPct: number;
    resolvedIssues: number;
    measurementMethod: 'REAL_MEASURED' | 'PROJECTED_BLOCKED';
  };
  stepZeroElimination: {
    totalCandidates: number;
    prunedCount: number;
    retainedIds: string[];
    prunedIds: string[];
  };
  sphereAntisphere: {
    nominalInvariants: string[];
    antisphereFaults: Ars360FaultNode[];
  };
  exactAntichain: {
    minimalRootCauses: string[];
  };
  sharedBarrierHypergraph: Array<{
    barrier: string;
    nodeIds: string[];
  }>;
  implicitRepairDag: Ars360RepairStep[];
  dynamicProgramming: {
    selectedStepIds: string[];
    totalMinCost: number;
  };
  ouroboros: {
    cyclesDetected: string[][];
    stable: boolean;
  };
  evaluationSphere: {
    verdict: 'OPTIMAL_VERIFIED' | 'PARTIAL_BLOCKED' | 'ROLLBACK_TRIGGERED';
    rollbackExecuted: boolean;
    notes: string;
  };
}

export interface ProcessInfo {
  pid: number;
  user: string;
  cpu: number;
  mem: number;
  stat: string;
  command: string;
}

export interface ServiceInfo {
  name: string;
  activeState: string;
  subState: string;
  description: string;
  source: 'systemd' | 'process' | 'planned';
}

export interface FileEntry {
  name: string;
  path: string;
  type: 'file' | 'dir';
  size: number;
  modifiedAt: string;
}

export interface AuditFindingItem {
  component: string;
  classification: 'SOFTWARE_SIMULATION' | 'REAL_INTEGRATION_UNCONFIGURED' | 'REAL_ACTIVE' | 'ENV_LIMITATION';
  legacy2809Source: string;
  legacyBehavior: string;
  current2810Status: string;
}

export interface FreeDebianHostingOption {
  id: string;
  name: string;
  specs: string;
  cost: string;
  persistence: string;
  notes: string;
}

export interface Audit2809Report {
  auditedAt: string;
  github2809Repo: string;
  github2809Reachable: boolean | null;
  legacyAlex1Verdict: 'SIMULATED_IN_MEMORY';
  externalVmExists: boolean;
  canLaunchVmFromSandbox: boolean;
  networkInterfaces: string[];
  wireguardInterfacesDetected: string[];
  secrets: SecretStatus[];
  findings: AuditFindingItem[];
  freeDebianOptions: FreeDebianHostingOption[];
}

