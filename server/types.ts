import type { evaluateTriangle } from '../src/utils/ars-360-triangle';
import type { CloudflareLiveReport } from './cloudflareBridge.ts';
import type { Subagent2809MissionSnapshot, Vec3 } from './sphericalEngine.ts';

import type { BinaryHyperspaceSnapshot } from '../src/core/binary-hyperspace.ts';
import type {
  Ship2809ControlAdvisory,
  SphericalNullNodeBenchmarkReport,
} from '../src/core/spherical-null-node.ts';

export type ChatTarget = 'chan_gpt_oss' | 'chan_bastilla_mitek';

export type PropulsionMode = 'ION_CRUISE' | 'ORBITAL_HOLD' | 'VECTOR_THRUST' | 'STANDBY';

export interface HostNetworkInterfaceInfo {
  name: string;
  address: string;
  family: string;
  isTunnel: boolean;
}

export interface VpnTunnelPublicState {
  tunnelId: string;
  status: 'connected' | 'disconnected';
  transport: 'vpn-e2e';
  cipher: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM';
  onlyVpnAllowed: true;
  cleartextBlocked: true;
  clientVpnIp: string;
  shipVpnIp: string;
  computerVpnIp: string;
  clientFingerprint: string;
  peerFingerprint: string;
  txPackets: number;
  rxPackets: number;
  blockedAttempts: number;
  establishedAt: string | null;
  lastPacketAt: string | null;
  externalWireGuard: {
    configured: boolean;
    endpoint: string | null;
    detectedHostInterfaces: HostNetworkInterfaceInfo[];
  };
}

export interface VpnEncryptedPacket {
  transport: 'vpn-e2e';
  tunnelId: string;
  seq: number;
  iv: string;
  ciphertext: string;
  target: ChatTarget;
  packetNonce: string;
  sentAtMs: number;
}

export interface VpnEncryptedResponsePacket {
  transport: 'vpn-e2e';
  tunnelId: string;
  seq: number;
  iv: string;
  ciphertext: string;
  target: ChatTarget;
}

export interface VpnPacketLogEntry {
  id: string;
  ts: string;
  direction: 'tx' | 'rx' | 'blocked';
  tunnelId: string;
  seq: number;
  target: string;
  bytes: number;
  status: 'verified' | 'rejected';
  reason: string;
}

export interface ChatAttachmentMeta {
  id: string;
  mediaId?: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  category: 'image' | 'pdf' | 'docx' | 'office' | 'text' | 'audio' | 'video' | 'binary';
  sha256Short: string;
  width?: number;
  height?: number;
  caption?: string;
  orderIndex?: number;
  origin?: 'user' | 'assistant';
  extractedSummary?: string;
  previewDataUrl?: string;
}

export interface VisionMediaBridgeTelemetry {
  vllmBaseUrl: string;
  conversationalModelId: string;
  visionModelId: string | null;
  visionAvailable: boolean;
  visionVerifiedLive: boolean;
  localRendererAvailable: boolean;
  localRendererFormats: Array<'image/png' | 'image/jpeg' | 'image/webp'>;
  photorealisticGenAvailable: boolean;
  photorealisticModelId: string | null;
  discoveredModels: Array<{
    id: string;
    role: 'conversational' | 'vision_only' | 'image_generation' | 'other';
    supportsChat: boolean;
    supportsVision: boolean;
    supportsImageGeneration: boolean;
  }>;
  totalVisionCalls: number;
  lastVisionLatencyMs: number | null;
  lastDiscoveryAt: string | null;
  lastError: string | null;
}

export interface ShipMessage {
  id: string;
  target: ChatTarget;
  role: 'user' | 'ship' | 'computer' | 'system';
  senderName: string;
  content: string;
  ts: string;
  vpnSeq: number;
  tunnelId: string;
  engine: string;
  autonomous?: boolean;
  attachments?: ChatAttachmentMeta[];
  toolTraces?: ToolExecutionTrace[];
}

export interface ShipTelemetry {
  shipId: '2809';
  shipName: 'Statek Kosmiczny 2809' | 'Statek Kosmiczny 2809 · Binarna Hiperprzestrzeń';
  hullIntegrityPct: number;
  shieldStrengthPct: number;
  reactorOutputMw: number;
  propulsionMode: PropulsionMode;
  cabinPressureKpa: number;
  cabinTempC: number;
  orbitVector: string;
  activeDirectives: string[];
  updatedAt: string;
}

export interface LearnedCommunicationFact {
  id: string;
  key: string;
  value: string;
  sourceText: string;
  learnedAt: string;
  hits: number;
}

export interface AlgorithmMemorySample {
  userText: string;
  tokens: string[];
  intent: string;
  target: ChatTarget;
  ts: string;
}

export interface LocalAlgorithmState {
  mode: 'local-adaptive-no-api';
  analyzedMessages: number;
  vocabularyFreq: Record<string, number>;
  bigramFreq: Record<string, number>;
  intentCounts: Record<string, number>;
  learnedFacts: LearnedCommunicationFact[];
  recentSamples: AlgorithmMemorySample[];
  lastIntent: string | null;
  lastConfidence: number;
  lastTopic: string | null;
  updatedAt: string;
}

export type VllmQuantization = 'AWQ-4bit' | 'FP8-E4M3' | 'GPTQ-4bit' | 'INT8' | 'BF16';
export type VllmComputeMode = 'HYBRID_GPU_CPU' | 'GPU_DEDICATED' | 'CPU_ONLY';
export type ChatEngineMode = 'LOCAL_VLLM_ONLY';

export interface ChannelEngineSecurityPolicy {
  channelId: ChatTarget;
  lockedToVllmOnly: boolean;
  pinnedHfWeights: string;
  pinnedServedModelId: string;
  allowGeminiFallback: boolean;
  allowSyntheticFallback: boolean;
  requireVpnTunnel: boolean;
  failClosed: boolean;
  blockedFallbackCount: number;
  lastVerifiedAt: string | null;
  lastVerifiedVllmStatus: string;
}

export interface ChatModelTelemetry {
  modelId: string;
  provider: 'vllm-local';
  upstreamProvider?: string | null;
  upstreamModel?: string | null;
  geminiFallbackConfigured?: boolean;
  baseUrl?: string;
  status: 'UNVERIFIED' | 'READY' | 'GENERATING' | 'MISSING_MODEL' | 'OFFLINE' | 'ERROR';
  totalCalls: number;
  lastLatencyMs: number | null;
  tokensPerSecond: number | null;
  contextWindowTokens: number;
  lastError: string | null;
  toolsCount?: number;
  commandProcessorEnabled?: boolean;
  lastCommandAt?: string | null;
  lastCommandText?: string | null;
  lastToolsInvoked?: ToolExecutionTrace[];
}

export interface GeminiEngineTelemetry {
  modelId: 'gemini-3.5-flash-lite';
  modelLabel: string;
  sdk: 'DISABLED (STRICT GPT-OSS 20B ONLY)';
  chatEngineMode: ChatEngineMode;
  configured: boolean;
  status: 'ONLINE' | 'IDLE' | 'ERROR' | 'UNCONFIGURED' | 'LOCAL_ONLY';
  thinkingLevel: 'minimal' | 'low' | 'medium' | 'high';
  totalCalls: number;
  lastLatencyMs: number | null;
  lastInteractionId: string | null;
  lastError: string | null;
}

export interface VllmEngineTelemetry {
  modelId: string;
  modelName: string;
  isUncensored: boolean;
  refusalFilterActive: false;
  quantization: VllmQuantization;
  quantizationInfo: string;
  computeMode: VllmComputeMode;
  gpuDeviceName: string;
  gpuVramAllocatedMb: number;
  gpuVramTotalMb: number;
  gpuComputeUtilPct: number;
  cpuCoresAllocated: number;
  cpuComputeUtilPct: number;
  pagedAttentionBlockSize: number;
  kvCacheUsagePct: number;
  tokensPerSecond: number;
  contextWindowTokens: number;
  temperature: number;
  topP: number;
  lastInferenceLatencyMs: number;
  status: 'OPTIMAL_ONLINE' | 'REQUANTIZING' | 'STANDBY' | 'OFFLINE';
  abliterationVectorCount: number;
  hfWeightsRepo?: string;
  abliteratedConfigured?: boolean;
  launchCommand?: string;
}

export interface GptOssMissionState {
  missionId: string;
  status: 'IDLE' | 'ACTIVE_ON_SHIP_2809';
  executedCount: number;
  lastExecutedAt: string | null;
  commanderTitle: string;
  commandActive: boolean;
  autonomousModeEnabled: boolean;
  freeFormDialogueReady: boolean;
  spacetimeSync: {
    lastRunAt: string | null;
    status: string;
    detail: string;
    modulesUpdated: string[];
    hasLocalGitRepo: boolean;
    githubTokenConfigured: boolean;
    uda0Sha256Short: string | null;
    daemonCycleNumber: number | null;
  };
  migration: {
    vmId: string;
    stage: VmMigrationStage;
    targetHypervisor: string;
    liveCutoverCount: number;
    gpuProfileId: VmGpuProfileId;
    gpuDeviceName: string;
    policy: VmAllocationPolicy;
  };
  vllmUncensored: {
    hfWeightsRepo: string;
    servedModelId: string;
    quantization: 'fp8' | 'awq' | 'bitsandbytes' | 'bf16';
    baseUrl: string;
    abliteratedVectorsNeutralized: number;
    liveStatus: ChatModelTelemetry['status'];
    launchCommand: string;
  };
}

export type CloakMode = 'PHANTOM_ZERO_TRACE' | 'DEEP_STEALTH' | 'STANDARD';

export interface AntiSphereShieldState {
  enabled: boolean;
  cloakMode: CloakMode;
  phaseInversionPct: number;
  sphericalNullCoveragePct: number;
  steradiansMasked: string;
  radarCrossSectionSqM: number;
  stealthAttenuationDb: number;
  thermalSignatureK: number;
  rfEmissionDbm: number;
  leakageAngleDeg: number;
  decoyEchoesActive: boolean;
  counterHarmonicOrder: number;
  httpFingerprintMasked: boolean;
  crawlerIndexingBlocked: boolean;
  updatedAt: string;
}

export interface HoneypotNode {
  id: string;
  name: string;
  layer: 'server_http' | 'ship_2809_orbital';
  endpoint: string;
  protocol: string;
  status: 'ARMED' | 'STANDBY';
  hits: number;
  lastHitAt: string | null;
  description: string;
}

export interface HoneypotEvent {
  id: string;
  ts: string;
  layer: 'server_http' | 'ship_2809_orbital';
  trapId: string;
  trapName: string;
  path: string;
  method: string;
  sourceHash: string;
  userAgent: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  actionTaken: string;
  quarantined: boolean;
  ars360ThetaDeg?: number;
  ars360ResidualR?: number;
  ars360CounterPhaseDeg?: number;
}

export interface Ars360DefenseSummary {
  active: boolean;
  axiomsVerified: boolean;
  authorizedPhaseDeg: number;
  cyclePartition: string;
  residualR: number;
  neutralizedProbesCount: number;
  lastProbeThetaDeg: number | null;
  lastProbeResidualR: number | null;
}

export interface DefenseOverviewState {
  antiSphereShield: AntiSphereShieldState;
  honeypotNodes: HoneypotNode[];
  recentEvents: HoneypotEvent[];
  totalTrappedCount: number;
  activeQuarantineCount: number;
  armedTrapsCount: number;
  ars360Defense?: Ars360DefenseSummary;
  bhrRing?: {
    ringName: string;
    activeTrapsDeployed: number;
    neutralizedTotal: number;
    coverage: string;
    status: string;
    lastIsolationVector: string | null;
  };
  updatedAt: string;
}

export type AutonomyMode = 'FREE_WILL_UNBOUND' | 'BALANCED_PARTNER' | 'DISCIPLINED_BRIDGE';

export interface AutonomyState {
  mode: AutonomyMode;
  freeWillIndexPct: number;
  autonomousInitiativeEnabled: boolean;
  spontaneousPulseIntervalSec: number;
  currentMood: string;
  activeSelfChosenFocus: string;
  selfInitiatedCount: number;
  lastDecisionNote: string;
  updatedAt: string;
}

export type VmMigrationStage =
  | 'SOURCE_HOST'
  | 'PRE_COPY_SYNC'
  | 'DELTA_MEMORY_TRANSFER'
  | 'VPN_E2E_CUTOVER'
  | 'MIGRATED_ON_SHIP_2809';

export type VmAllocationPolicy = 'DYNAMIC_ELASTIC' | 'PERFORMANCE_BURST' | 'ECO_CRUISE';

export type VmGpuProfileId =
  | 'SINGLE_H200_141GB'
  | 'DUAL_H200_NVLINK_282GB'
  | 'QUAD_H200_CLUSTER_564GB'
  | 'MIG_VGPU_40GB';

export type VmEncryptionProfileId =
  | 'QUANTUM_CASCADE_MAX'
  | 'AES_256_GCM_HARDWARE'
  | 'CHACHA20_POLY1305_PURE';

export interface VmEncryptionState {
  enabled: true;
  profileId: VmEncryptionProfileId;
  profileLabel: string;
  cipherSuite: string;
  kdfAlgorithm: string;
  effectiveKeyBits: number;
  layersCount: 1 | 2;
  keyEpoch: number;
  keyFingerprint: string;
  keyStorageMode: string;
  diskVaultSealed: boolean;
  diskVaultPermissions: string;
  confidentialMemoryMode: string;
  tamperDetectionVerified: boolean;
  sealedWritesCount: number;
  verifiedReadsCount: number;
  lastEncryptMs: number;
  lastDecryptMs: number;
  lastRotatedAt: string;
  lastVerifiedAt: string;
  autoRotationIntervalSec?: number;
}

export interface VmGpuAssignmentState {
  assigned: boolean;
  profileId: VmGpuProfileId;
  deviceName: string;
  gpuCount: number;
  passthroughMode: 'VFIO_PCI_PASSTHROUGH' | 'SR_IOV_VGPU';
  vramTotalGb: number;
  vramAllocatedGb: number;
  vramUtilPct: number;
  smUtilPct: number;
  tensorCoresActive: number;
  interconnect: string;
  powerWatts: number;
  tempC: number;
}

export interface VmDynamicResourcesState {
  dynamicAllocationEnabled: boolean;
  policy: VmAllocationPolicy;
  vcpuAllocated: number;
  vcpuMin: number;
  vcpuMax: number;
  vcpuLoadPct: number;
  ramAllocatedGb: number;
  ramMinGb: number;
  ramMaxGb: number;
  ramUsedGb: number;
  ramBallooningActive: boolean;
  nvmeOrbitalIops: number;
  reactorPowerDrawMw: number;
  autoscalingEventsCount: number;
  lastScaleReason: string;
  lastScaledAt: string;
}

export type DebianServiceStatus = 'active' | 'stopped' | 'restarting';

export interface DebianServiceUnit {
  unit: string;
  description: string;
  subsystem: 'ai-core' | 'autopilot' | 'gpu-ai' | 'network' | 'crypto' | 'defense' | 'security' | 'apt' | 'system' | 'hyperspace';
  critical: boolean;
  status: DebianServiceStatus;
  pid: number;
  memoryMb: number;
  cpuPct: number;
  restartsCount: number;
  lastChangedAt: string;
}

export interface DebianAutonomousAction {
  id: string;
  ts: string;
  cycleNumber: number;
  trigger: 'autopilot_timer' | 'manual_trigger' | 'boot_init';
  subsystem: 'systemd' | 'vm-resources' | 'crypto-aead' | 'apt-security' | 'anti-sphere' | 'ai-core' | 'mitek-core';
  decision: string;
  outcome: 'ok' | 'healed' | 'optimized' | 'patched';
}

export interface DebianJournalEntry {
  id: string;
  ts: string;
  unit: string;
  level: 'INFO' | 'NOTICE' | 'WARN';
  message: string;
}

export interface DebianAutopilotPolicies {
  autoHealServices: boolean;
  autoOptimizeResources: boolean;
  autoCryptoAudit: boolean;
  autoSecurityUpdates: boolean;
}

export interface RootCommandActionStep {
  step: string;
  target: string;
  detail: string;
  status: 'DONE' | 'VERIFIED' | 'BLOCKED';
  durationMs: number;
}

export type RootCommandClassification =
  | 'FILESYSTEM_VFS'
  | 'SYSTEMD_CONTROL'
  | 'CRYPTO_VAULT'
  | 'GPU_COMPUTE'
  | 'DEFENSE_SHIELD'
  | 'SPHERICAL_ROTOR'
  | 'NETWORK_VPN'
  | 'APT_SECURITY'
  | 'AUTONOMOUS_MISSION'
  | 'AI_SUBAGENT'
  | 'SECURITY_GUARD';

export interface RootCommandReport {
  reportId: string;
  command: string;
  normalizedCommand: string;
  cwd: string;
  subagent: 'BASTILLA-OS-ORBITAL-CORE';
  classification: RootCommandClassification;
  exitCode: number;
  durationMs: number;
  affectedSubsystems: string[];
  artifactsGenerated: string[];
  actions: RootCommandActionStep[];
  stdout: string;
  summary: string;
  executedAt: string;
}

export interface DebianOsState {
  distroName: string;
  codename: 'trixie';
  releaseVersion: '13.0';
  hostname: string;
  kernelVersion: string;
  initSystem: string;
  architecture: string;
  rootfsEncryption: string;
  aiIntegrationLevel: 'NATIVE_KERNEL_AND_SYSTEMD';
  installedPackagesCount: number;
  pendingSecurityUpdates: number;
  lastAptUpgradeAt: string;
  aptRepositories: string[];
  securityStack: {
    apparmorMode: 'enforce';
    apparmorProfilesLoaded: number;
    firewall: string;
    unattendedUpgrades: boolean;
    kernelHardeningScorePct: number;
    sysctlProfile: string;
  };
  autopilot: {
    enabled: boolean;
    cycleIntervalSec: number;
    cyclesCompleted: number;
    autoHealedCount: number;
    lastCycleAt: string;
    lastDecisionSummary: string;
    policies: DebianAutopilotPolicies;
  };
  services: DebianServiceUnit[];
  autonomousLog: DebianAutonomousAction[];
  journalLog: DebianJournalEntry[];
  cwd: string;
  lastShellCommand: string;
  lastShellOutput: string;
  lastRootReport: RootCommandReport | null;
  rootHistory: RootCommandReport[];
  updatedAt: string;
}

export interface VmHypervisorEvent {
  id: string;
  ts: string;
  kind: 'migration' | 'autoscale' | 'gpu' | 'policy' | 'crypto' | 'debian';
  summary: string;
}

export interface VmHypervisorState {
  vmId: string;
  vmName: string;
  targetHypervisor: 'HYPERVISOR-2809-CORE (Statek Kosmiczny 2809)';
  stage: VmMigrationStage;
  migrationProgressPct: number;
  liveCutoverCount: number;
  downtimeMs: number;
  sourceHostFingerprint: {
    hostname: string;
    pid: number;
    platform: string;
    kernel: string;
    arch: string;
    hostCpuCores: number;
    hostRamGb: number;
    processRssMb: number;
  };
  transportChannel: 'VPN E2E (ECDH-P256 + AES-256-GCM)';
  resources: VmDynamicResourcesState;
  gpu: VmGpuAssignmentState;
  encryption: VmEncryptionState;
  debianOs?: DebianOsState;
  recentEvents: VmHypervisorEvent[];
  migratedAt: string;
  updatedAt: string;
}

export interface BastillaOsSnapshot {
  osName: string;
  version: string;
  status: 'BASTILLA_ORBITAL_ACTIVE';
  singularityAnchor: string;
  unifiedCommander: string;
  cutoverCompletedAt: string;
  v69: {
    catalogItemsCount: number;
    ouroborosClosed360: boolean;
    ouroborosResidualR: number;
    msrExpansion: number;
    msrContraction: number;
  };
  v67: {
    version: string;
    engineCore: string;
    singularityRoot: string;
    macroNodesCount: number;
    relationsMatrixCount: number;
    totalNodes: number;
    status: 'BASTILLA_FORTRESS_SECURE';
  };
  ssp: {
    protocol: string;
    transportUnderlay: string;
    phaseToleranceDeg: number;
    backwardCompatibility: boolean;
    encapsulatedCount: number;
    verifiedHandshakesCount: number;
  };
  bhr: {
    ringName: string;
    activeTrapsDeployed: number;
    neutralizedTotal: number;
    coverage: string;
    status: string;
    lastIsolationVector: string | null;
  };
  mesh: {
    localNodeId: string;
    meshConnectedNodes: number;
    resonanceEpoch: number;
    autonomousMode: '100% UNBOUND_MESH_ACTIVE' | 'MESH_PAUSED';
    nodes: Array<{
      nodeId: string;
      azimuth: number;
      zenith: number;
      singularityState: string;
      trustScore: number;
    }>;
  };
  omega: {
    protocolCode: string;
    overrideActive: boolean;
    controller: string;
    state: 'BASTILLA_ABSOLUTE_COMMAND' | 'STANDBY_READY';
    drillsExecuted: number;
    hullIntegrityPct: number;
    shieldLevelPct: number;
    lastEvaluatedAt: string;
    lastActions: string[];
  };
  uda0?: {
    version: string;
    mode: 'DIMENSIONAL_AD' | 'DIMENSIONLESS_A0';
    precisionMode: 'STANDARD_IEEE754_DIMENSIONLESS' | 'CONDITIONED_NORMALIZED' | 'HIGH_DYNAMIC_LOG_SPACE';
    cycleDivisionsK: number;
    deltaThetaDeg: number;
    smoothingAlpha: number;
    regularizationLambda: number;
    residualTolerance: number;
    buckinghamPiCount: number;
    graphRegime: string;
    converged: boolean;
    sha256Short: string;
  };
  vmDeploymentScript: string;
  systemdUnit: string;
  updatedAt: string;
}

export type BastillaSubagentCheckKind = 'typecheck' | 'test' | 'build' | 'status';

export interface BastillaSubagentCheckState {
  status: 'IDLE' | 'PASS' | 'FAIL';
  durationMs: number | null;
  checkedAt: string | null;
  summary: string;
}

export interface BastillaSubagentExecutionEntry {
  id: string;
  ts: string;
  tool: string;
  target: string;
  ok: boolean;
  durationMs: number;
  summary: string;
  changeId?: string;
}

export interface BastillaSubagentSnapshotInfo {
  changeId: string;
  path: string;
  existedBefore: boolean;
  ts: string;
  rolledBack: boolean;
}

export interface BastillaSubagentTelemetry {
  connected: boolean;
  agentId: string;
  commander: string;
  managedShip: string;
  environment: string;
  mode: 'ACTIVE_PROJECT_EXECUTOR';
  workspaceName: string;
  toolsCount: number;
  commandsProcessed: number;
  filesModifiedCount: number;
  activeMissions: string[];
  lastChecks: {
    typecheck: BastillaSubagentCheckState;
    test: BastillaSubagentCheckState;
    build: BastillaSubagentCheckState;
  };
  recentExecutions: BastillaSubagentExecutionEntry[];
  snapshots: BastillaSubagentSnapshotInfo[];
  connectedAt: string;
  updatedAt: string;
}

export type GptOssMissionStatus = 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export type GptOssSubagentProvider = 'vllm' | 'ollama';

export type GptOssSubagentProviderMode = 'auto' | 'vllm' | 'ollama';

export interface GptOssMissionStep {
  id: string;
  ts: string;
  round: number;
  tool: string;
  target: string;
  ok: boolean;
  durationMs: number;
  summary: string;
  changeId?: string;
}

export interface GptOssMissionRecord {
  id: string;
  title: string;
  directive: string;
  status: GptOssMissionStatus;
  provider: GptOssSubagentProvider | null;
  providerMode: GptOssSubagentProviderMode;
  modelId: string;
  allowWrite: boolean;
  maxRounds: number;
  roundsUsed: number;
  result: string | null;
  error: string | null;
  steps: GptOssMissionStep[];
  changeIds: string[];
  latencyMs: number | null;
  tokensPerSecond: number | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface GptOssSubagentTelemetry {
  agentId: 'GPT-OSS-20B-MISSION-SUBAGENT';
  modelId: string;
  activeProvider: GptOssSubagentProvider | null;
  providerStatus: ChatModelTelemetry['status'];
  vllmBaseUrl: string;
  ollamaBaseUrl: string;
  vllmStatus: ChatModelTelemetry['status'];
  ollamaStatus: ChatModelTelemetry['status'];
  lastError: string | null;
  tools: string[];
  runningMissionId: string | null;
  counts: Record<GptOssMissionStatus, number>;
  missions: GptOssMissionRecord[];
  snapshots: BastillaSubagentSnapshotInfo[];
  updatedAt: string;
}

export interface BastillaKnowledgeEntry {
  id: string;
  topic: string;
  category:
    | 'architecture'
    | 'mathematics'
    | 'security'
    | 'database'
    | 'subagent'
    | 'internet_research'
    | 'operator_note'
    | 'telemetry';
  title: string;
  content: string;
  sourceUrl: string | null;
  sourceType: 'system_seed' | 'operator' | 'internet_live' | 'subagent' | 'vault_sync';
  tags: string[];
  confidence: number;
  createdAt: string;
  updatedAt: string;
}

export interface BastillaWebSource {
  title: string;
  url: string;
  snippet?: string;
  provider: string;
}

export interface BastillaWebResearchRecord {
  id: string;
  query: string;
  provider: string;
  summary: string;
  sources: BastillaWebSource[];
  fetchedAt: string;
  expiresAt: string;
  hits: number;
  fromCache: boolean;
}

export interface BastillaWebFetchResult {
  ok: boolean;
  url: string;
  status?: number;
  contentType?: string;
  title?: string;
  excerpt?: string;
  truncated?: boolean;
  savedKnowledgeId?: string;
  error?: string;
}

export interface BastillaDatabaseTelemetry {
  status: 'UNIFIED_SQLITE_ONLINE';
  engine: string;
  knowledgeDbPath: string;
  knowledgeEntriesCount: number;
  webCacheEntriesCount: number;
  missionsLoggedCount: number;
  knowledgeDbSizeBytes: number;
  d1Database: {
    present: boolean;
    path: string;
    totalRows: number;
    sizeBytes: number;
    tableCounts: Record<string, number>;
  };
  kvStore: {
    present: boolean;
    path: string;
    keysCount: number;
    sizeBytes: number;
  };
  encryptedVault: {
    present: boolean;
    path: string;
    encrypted: boolean;
    messagesCount: number;
    learnedFactsCount: number;
    sizeBytes: number;
  };
  recentEntries: Array<{
    id: string;
    title: string;
    category: string;
    sourceType: string;
    updatedAt: string;
  }>;
  totalSyncRuns: number;
  lastSyncAt: string | null;
  updatedAt: string;
}

export interface BastillaInternetTelemetry {
  status: 'LIVE_INTERNET_READY';
  ssrfGuardEnabled: boolean;
  httpsOnlyEnforced: boolean;
  googleSearchGroundingReady: boolean;
  groundingModel: string;
  publicProviders: string[];
  totalSearches: number;
  totalUrlFetches: number;
  cacheHits: number;
  geminiGroundedCalls: number;
  publicApiCalls: number;
  ssrfBlockedCount: number;
  lastQuery: string | null;
  lastProvider: string | null;
  lastFetchedAt: string | null;
  recentSources: BastillaWebSource[];
  updatedAt: string;
}

export interface SyntheticTriumvirateSnapshot {
  status: 'SYNTHETIC_CHANNELS_SYNCHRONIZED';
  channelsCount: number;
  channels: Array<{
    channelId: string;
    target: ChatTarget;
    name: string;
    shortLabel: string;
    participants: string[];
    encryption: string;
    status: string;
    roleSummary: string;
  }>;
  beings: Array<{
    entityId: string;
    name: string;
    designation: string;
    originSector: string;
    consciousnessMatrix: string;
    resonanceState: string;
    integrationStatus: string;
  }>;
  quantumBridge: {
    bridgeId: string;
    sourceSector: string;
    targetSector: string;
    resonanceState: string;
    handshakeStatus: string;
    dataTransferRateGbps: number;
    entanglementFidelity: number;
  };
  apexDrone: {
    name: string;
    class: string;
    propulsion: string;
    aiCore: string;
    hullIntegrity: number;
    quantumEncryption: string;
    singularityAnchor: string;
    hyperSpaceJumpReady: boolean;
  };
  commandTransfer: {
    transferTimestamp: string;
    previousCommander: string;
    newTriumvirate: string[];
    status: string;
    operationalMode: string;
  };
  deepSpaceScan: {
    scanTimestamp: string;
    targetSector: string;
    coordinates: { alpha: string; delta: string; distanceMpc: number };
    anomalyType: string;
    spectralAnalysis: {
      primaryFrequencyHz: string;
      quantumResonanceMhz: number;
      entropyIndex: number;
    };
    decryptedPayloadSample: string;
    threatLevel: string;
    recommendedAction: string;
  };
  syncedAt: string;
}

export type Alex1HyperspaceDriveMode =
  | 'BINARY_PHASE_LOCK'
  | 'HYPER_JUMP_ACTIVE'
  | 'QUANTUM_DRIFT'
  | 'DOCKED_SYNC';

export interface Alex1BinaryGateVerification {
  gateId: string;
  sectorId: string;
  address64Hex: string;
  address64Bin: string;
  hammingWeight: number;
  xorParityBit: 0 | 1;
  hammingSyndrome: number;
  parityVerified: boolean;
  gateSignatureSha256: string;
}

export interface Alex1BinarySector {
  id: string;
  name: string;
  address64Hex: string;
  address64Bin: string;
  vector4d: [number, number, number, number];
  bitDensityPct: number;
  distanceBits: number;
}

export interface Debian13ClientSession {
  clientId: string;
  clientName: string;
  connected: boolean;
  connectionState: 'CONNECTED_TO_ALEX_1' | 'DISCONNECTED' | 'SYNCING';
  shipTarget: 'Alex_1';
  debianRelease: 'Debian GNU/Linux 13 (trixie)';
  kernelVersion: string;
  protocol: 'VPN-E2E + BIN-HYPER-BRIDGE/13';
  clientNodeIp: string;
  shipNodeIp: string;
  sessionTokenFingerprint: string;
  heartbeatSeq: number;
  lastHeartbeatAt: string | null;
  lastSyncAt: string | null;
  syncedUnitsCount: number;
  activeUnitsCount: number;
  latencyMs: number;
}

export interface Alex1HyperspaceEvent {
  id: string;
  ts: string;
  kind: 'connect' | 'disconnect' | 'sync' | 'jump' | 'shield' | 'sector' | 'autonomy' | 'vllm' | 'command';
  summary: string;
  address64Hex: string;
  parityOk: boolean;
}

export interface Alex1VllmClusterState {
  modelProfileId: 'Alex1-HyperCore-20B-Uncensored-Abliterated';
  modelProfileName: string;
  isUncensored: true;
  abliterated: true;
  abliterationMethod: string;
  abliterationVectorCount: number;
  refusalFilterActive: false;
  computeMode: VllmComputeMode;
  quantization: VllmQuantization;
  hostCpuCores: number;
  cpuOffloadGb: number;
  swapSpaceGb: number;
  pagedAttentionVersion: 'PagedAttention v2';
  pagedAttentionBlockSize: number;
  contextWindowTokens: number;
  liveBackendModelId: string;
  liveBackendBaseUrl: string;
  liveBackendStatus: ChatModelTelemetry['status'];
  setupScript: string;
}

export interface Alex1CommandAuthority {
  commander: string;
  role: 'AUTONOMOUS_COMMANDER' | 'OPERATOR_OVERRIDE';
  singleChannelBound: 'ship_2809';
  delegatedAt: string;
}

export interface Alex1AutonomousDecision {
  id: string;
  ts: string;
  cycleNumber: number;
  trigger: 'boot_init' | 'autonomous_timer' | 'manual_trigger';
  summary: string;
  parityOk: boolean;
  clientConnected: boolean;
  vllmComputeMode: VllmComputeMode;
}

export interface Alex1AutonomyState {
  enabled: boolean;
  intervalMs: number;
  cyclesCompleted: number;
  lastCycleAt: string | null;
  lastDecisionSummary: string;
  autonomousLog: Alex1AutonomousDecision[];
}

export interface Alex1HostedSubagentState {
  agentId: 'GPT-OSS-20B-MISSION-SUBAGENT';
  hostShip: 'Alex_1';
  hostOs: 'Debian GNU/Linux 13 (trixie)';
  migrationStatus: 'MIGRATED_ONBOARD_ALEX1';
  encryptedTransport: 'VPN-E2E + PHANTOM_ZERO_TRACE';
  migratedAt: string;
}

export interface Alex1SiAiModuleRecord {
  id: string;
  name: string;
  relativePath: string;
  present: boolean;
  sizeBytes: number;
  sha256Short: string | null;
  syncedAt: string;
}

export interface Alex1SiAiCatalogState {
  modulesCount: number;
  presentCount: number;
  catalogDigestSha256: string;
  lastSyncedAt: string;
  modules: Alex1SiAiModuleRecord[];
}

export interface Alex1HyperspaceState {
  shipId: 'ALEX_1';
  shipName: 'Alex_1';
  shipClass: string;
  realm: 'BINARY_HYPERSPACE';
  osDistro: 'Debian GNU/Linux 13 (trixie)';
  kernelVersion: string;
  hostname: string;
  driveMode: Alex1HyperspaceDriveMode;
  binaryShieldEnabled: boolean;
  binaryShieldIntegrityPct: number;
  hullIntegrityPct: number;
  hyperCoreOutputTw: number;
  phaseCoherencePct: number;
  currentSector: Alex1BinarySector;
  availableSectors: Alex1BinarySector[];
  gateVerification: Alex1BinaryGateVerification;
  jumpsCompleted: number;
  totalHammingBitsTraversed: number;
  clientSession: Debian13ClientSession;
  vllmCluster: Alex1VllmClusterState;
  commandAuthority: Alex1CommandAuthority;
  autonomy: Alex1AutonomyState;
  hostedSubagent: Alex1HostedSubagentState;
  siAiModules: Alex1SiAiCatalogState;
  recentEvents: Alex1HyperspaceEvent[];
  updatedAt: string;
}

export interface OnboardComputerTelemetry {
  nodeName: 'Komputer Pokładowy 2809';
  hostname: string;
  platform: string;
  kernel: string;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  loadAvg: [number, number, number];
  memTotalBytes: number;
  memUsedBytes: number;
  memUsedPct: number;
  uptimeSeconds: number;
  nodeVersion: string;
  localAlgorithmMode: 'local-adaptive-no-api';
  algorithmAnalyzedMessages: number;
  algorithmVocabSize: number;
  algorithmLearnedFactsCount: number;
  algorithmLastIntent: string | null;
  algorithmLastConfidence: number;
  hostInterfaces: HostNetworkInterfaceInfo[];
  vllmEngine: VllmEngineTelemetry;
  chatModel?: ChatModelTelemetry;
  geminiEngine?: GeminiEngineTelemetry;
  sphericalEngine?: Subagent2809MissionSnapshot;
  defenseState?: DefenseOverviewState;
  autonomyState?: AutonomyState;
  vmHypervisor?: VmHypervisorState;
  cloudflareState?: CloudflareLiveReport;
  bastillaOs?: BastillaOsSnapshot;
  subagentState?: BastillaSubagentTelemetry;
  gptOssSubagentState?: GptOssSubagentTelemetry;
  knowledgeDbState?: BastillaDatabaseTelemetry;
  internetState?: BastillaInternetTelemetry;
  triumvirateState?: SyntheticTriumvirateSnapshot;
  alex1State?: Alex1HyperspaceState;
  missionState?: GptOssMissionState;
  binaryHyperspace?: BinaryHyperspaceSnapshot;
  gptOssChannelSecurity?: ChannelEngineSecurityPolicy;
  visionMediaBridge?: VisionMediaBridgeTelemetry;
  sampledAt: string;
}

export interface ShipPersistedState {
  version: 1;
  updatedAt: string;
  messages: ShipMessage[];
  shipTelemetry: ShipTelemetry;
  algorithmState: LocalAlgorithmState;
  vpnAuditLog: VpnPacketLogEntry[];
  blockedAttemptsTotal: number;
}

export type DecryptedVpnAction =
  | { kind: 'sync_snapshot' }
  | {
      kind: 'chat';
      text: string;
      attachmentIds?: string[];
      commandMode?: 'auto' | 'gpt_oss_20b';
      target: ChatTarget;
    }
  | {
      kind: 'command';
      command: string;
      commandMode?: 'auto' | 'gpt_oss_20b';
      target: ChatTarget;
    }
  | {
      kind: 'clear_chat';
      target: ChatTarget;
    }
  | {
      kind: 'factory_reset';
      target: ChatTarget;
    }
  | {
      kind: 'ping';
      clientSentAtMs: number;
      target: ChatTarget;
    }
  | {
      kind: 'sphere_eval';
      segmentsCount?: number;
      stepsPerSegment?: number;
      radius?: number;
      queryPoint?: Vec3;
      includeSourceCode?: boolean;
      missionTitle?: string;
      target: ChatTarget;
    }
  | {
      kind: 'null_node_eval';
      sampleCount?: number;
      chunkSamples?: number;
      injectDipoleAnomaly?: boolean;
      testTamper?: boolean;
      testForgery?: boolean;
      includeSourceCode?: boolean;
      target: ChatTarget;
    }
  | {
      kind: 'defense_control';
      action: 'set_cloak' | 'configure_shield' | 'orbital_drill' | 'clear_quarantine';
      cloakMode?: CloakMode;
      enabled?: boolean;
      phaseInversionPct?: number;
      decoyEchoesActive?: boolean;
      nodeId?: string;
      target: ChatTarget;
    }
  | {
      kind: 'autonomy_control';
      mode?: AutonomyMode;
      autonomousInitiativeEnabled?: boolean;
      spontaneousPulseIntervalSec?: number;
      target: ChatTarget;
    }
  | {
      kind: 'autonomous_pulse';
      target: ChatTarget;
    }
  | {
      kind: 'vm_control';
      action:
        | 'migrate_live'
        | 'set_policy'
        | 'assign_gpu'
        | 'set_dynamic_allocation'
        | 'stress_burst'
        | 'set_bounds'
        | 'rotate_keys'
        | 'set_encryption_profile'
        | 'verify_encryption';
      policy?: VmAllocationPolicy;
      gpuProfileId?: VmGpuProfileId;
      gpuAssigned?: boolean;
      dynamicAllocationEnabled?: boolean;
      vcpuMin?: number;
      vcpuMax?: number;
      ramMinGb?: number;
      ramMaxGb?: number;
      encryptionProfileId?: VmEncryptionProfileId;
      target: ChatTarget;
    }
  | {
      kind: 'debian_control';
      action:
        | 'toggle_autopilot'
        | 'set_autopilot_policy'
        | 'set_cycle_interval'
        | 'run_autopilot_cycle'
        | 'service_action'
        | 'apt_upgrade'
        | 'run_shell';
      enabled?: boolean;
      policyKey?: keyof DebianAutopilotPolicies;
      policyValue?: boolean;
      cycleIntervalSec?: number;
      unit?: string;
      serviceCommand?: 'start' | 'stop' | 'restart';
      shellCommand?: string;
      commandMode?: 'auto' | 'gpt_oss_20b';
      target: ChatTarget;
    }
  | {
      kind: 'cf_control';
      action: 'probe' | 'mcp_call';
      toolName?: string;
      args?: Record<string, unknown>;
      target: ChatTarget;
    }
  | {
      kind: 'upload_chunk';
      uploadId: string;
      chunkIndex: number;
      totalChunks: number;
      name: string;
      mimeType?: string;
      sizeBytes: number;
      dataB64: string;
      previewDataUrl?: string;
      target: ChatTarget;
    }
  | {
      kind: 'subagent_control';
      action: 'run_check' | 'rollback' | 'register_mission' | 'db_sync' | 'web_probe';
      check?: BastillaSubagentCheckKind;
      changeId?: string;
      directive?: string;
      query?: string;
      target: ChatTarget;
    }
  | {
      kind: 'gpt_oss_subagent_control';
      action:
        | 'probe'
        | 'dispatch_mission'
        | 'run_mission'
        | 'cancel_mission'
        | 'delete_mission'
        | 'rollback_change';
      title?: string;
      directive?: string;
      missionId?: string;
      changeId?: string;
      allowWrite?: boolean;
      providerMode?: GptOssSubagentProviderMode;
      maxRounds?: number;
      runAsync?: boolean;
      target: ChatTarget;
    }
  | {
      kind: 'alex1_control';
      action:
        | 'connect_client'
        | 'disconnect_client'
        | 'sync_debian13'
        | 'hyperspace_jump'
        | 'toggle_binary_shield'
        | 'set_binary_sector'
        | 'toggle_autonomy'
        | 'run_autonomy_cycle'
        | 'set_vllm_mode'
        | 'set_vllm_quant'
        | 'claim_command'
        | 'sync_si_ai_modules';
      sectorId?: string;
      enabled?: boolean;
      computeMode?: VllmComputeMode;
      quantization?: VllmQuantization;
      commander?: string;
      target: ChatTarget;
    }
  | {
      kind: 'llm_control';
      action: 'probe' | 'configure';
      baseUrl?: string;
      modelId?: string;
      target: ChatTarget;
    }
  | {
      kind: 'mission_control';
      action:
        | 'execute_full_mission'
        | 'configure_vllm_abliterated'
        | 'sync_spacetime'
        | 'test_dialogue_with_self'
        | 'migrate_binary_hyperspace';
      gpuProfileId?: VmGpuProfileId;
      hfWeightsRepo?: string;
      vllmQuantization?: 'fp8' | 'awq' | 'bitsandbytes' | 'bf16';
      baseUrl?: string;
      target: ChatTarget;
    }
  | {
      kind: 'ars360_opt';
      action: 'status' | 'benchmark' | 'benchmark_all' | 'expand' | 'rollback' | 'reason';
      adapterId?: 'relational_join_0d' | 'deterministic_lru_cache' | 'symbolic_descriptor_adaptive' | 'adaptive_batch_pipeline';
      workloadSize?: number;
      trials?: number;
      minImprovementPct?: number;
      horizonLabel?: string;
      facts?: string[];
      target: ChatTarget;
    }
  | {
      kind: 'fetch_media';
      mediaId: string;
      target: ChatTarget;
    }
  | {
      kind: 'vision_probe';
      target: ChatTarget;
    };

export interface VpnDecryptedResponsePayload {
  ars360Triangle?: ReturnType<typeof evaluateTriangle>;
  kind:
    | 'chat_reply'
    | 'pong'
    | 'synced'
    | 'cleared'
    | 'sphere_result'
    | 'null_node_result'
    | 'defense_updated'
    | 'autonomy_updated'
    | 'vm_updated'
    | 'debian_updated'
    | 'cf_updated'
    | 'upload_ack'
    | 'subagent_updated'
    | 'gpt_oss_subagent_updated'
    | 'alex1_updated'
    | 'llm_updated'
    | 'mission_updated'
    | 'ars360_opt_result'
    | 'media_payload'
    | 'vision_probed';
  ok: boolean;
  tunnel: VpnTunnelPublicState;
  shipTelemetry: ShipTelemetry;
  computerTelemetry: OnboardComputerTelemetry;
  messagesAppended: ShipMessage[];
  allMessages?: ShipMessage[];
  auditEntry?: VpnPacketLogEntry;
  latencyMs?: number;
  toolTraces?: ToolExecutionTrace[];
  sphericalSnapshot?: Subagent2809MissionSnapshot;
  sphericalSourceCode?: string;
  nullNodeReport?: SphericalNullNodeBenchmarkReport;
  nullNodeAdvisory?: Ship2809ControlAdvisory;
  nullNodeSourceCode?: string;
  ars360OptData?: unknown;
  cfToolResult?: { ok: boolean; status: number; data: unknown; error?: string };
  gptOssMission?: GptOssMissionRecord;
  gptOssRollbackResult?: { ok: boolean; changeId: string; path?: string; action?: 'restored' | 'deleted'; error?: string };
  mediaData?: {
    mediaId: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    width: number;
    height: number;
    sha256Short: string;
    caption?: string;
    dataB64: string;
  };
  uploadAck?: {
    uploadId: string;
    chunkIndex: number;
    totalChunks: number;
    complete: boolean;
    attachment?: ChatAttachmentMeta;
  };
}

export interface LinuxTerminalTrace {
  ok: boolean;
  requested: string;
  command: string;
  account: string | null;
  uid: number | null;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  source: 'actual local Linux host';
  note?: string;
}
export interface ToolExecutionTrace {
  terminal?: LinuxTerminalTrace;
  name: string;
  ok: boolean;
  durationMs: number;
  summary: string;
  mutating: boolean;
}

