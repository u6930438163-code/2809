export type ChatTarget = 'ship_2809' | 'onboard_computer' | 'bridge';

export type WorkspaceView = 'chat' | 'ship' | 'sphere' | 'computer' | 'vpn';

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
}

export interface ShipTelemetry {
  shipId: '2809';
  shipName: 'Statek Kosmiczny 2809';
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

export type VllmQuantization = 'AWQ-4bit' | 'FP8-E4M3' | 'GPTQ-4bit' | 'INT8' | 'BF16';
export type VllmComputeMode = 'HYBRID_GPU_CPU' | 'GPU_DEDICATED' | 'CPU_ONLY';
export type ChatEngineMode = 'GEMINI_VLLM_HYBRID' | 'LOCAL_VLLM_ONLY';

export interface ChatModelTelemetry {
  modelId: 'gpt-oss:20b';
  provider: 'ollama-local';
  status: 'UNVERIFIED' | 'READY' | 'GENERATING' | 'MISSING_MODEL' | 'OFFLINE' | 'ERROR';
  totalCalls: number;
  lastLatencyMs: number | null;
  tokensPerSecond: number | null;
  contextWindowTokens: number;
  lastError: string | null;
}

export interface GeminiEngineTelemetry {
  modelId: 'gemini-3.5-flash-lite';
  modelLabel: string;
  sdk: '@google/genai (Interactions API)';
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
  isUncensored: true;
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
  status: 'OPTIMAL_ONLINE' | 'REQUANTIZING' | 'STANDBY';
  abliterationVectorCount: number;
}

export interface SphericalVec3 {
  x: number;
  y: number;
  z: number;
}

export interface SpherePointSnapshot {
  cartesian: SphericalVec3;
  unitDirection: SphericalVec3;
  radius: number;
  azimuthRad: number;
  polarRad: number;
  invariantError: number;
}

export interface ContractedIdentityOperatorSnapshot {
  radius: number;
  segmentsFolded: number;
  pointsSampled: number;
  totalGeodesicArcLength: number;
  netRotor: { w: number; x: number; y: number; z: number };
  netAxis: SphericalVec3;
  netAngleRad: number;
  foldedDrift: SphericalVec3;
  shField: number[];
  maxInvariantError: number;
  stateHash: string;
}

export interface OmnidirectionalCellSnapshot {
  azIdx: number;
  elIdx: number;
  azimuthDeg: number;
  elevationDeg: number;
  sectorLabel: 'DZIOB' | 'RUFA' | 'BURTA_L' | 'BURTA_P' | 'ZENIT' | 'NADIR';
  intensity: number;
  shieldResponse: number;
  hitSegmentId: string | null;
}

export interface OmnidirectionalRenderSummarySnapshot {
  azimuthBins: number;
  elevationBins: number;
  totalSteradiansCovered: string;
  avgFieldIntensity: number;
  peakDirection: { azimuthDeg: number; elevationDeg: number; sectorLabel: string; intensity: number };
  blindSpotsCount: number;
  cells: OmnidirectionalCellSnapshot[];
}

export interface SphericalBenchmarkResultSnapshot {
  segmentsCount: number;
  stepsPerSegment: number;
  radius: number;
  totalDiscretizedPoints: number;
  classicMultiStepMs: number;
  sphericalFoldCompileMs: number;
  sphericalOneStepQueryMs: number;
  speedupFactor: number;
  equivalenceError: number;
  maxInvariantError: number;
  operator: ContractedIdentityOperatorSnapshot;
  sampleOneStepEval: {
    inputPoint: SpherePointSnapshot;
    transformedPoint: SpherePointSnapshot;
    shFieldIntensity: number;
    geodesicShiftRad: number;
    stepCount: 1;
    invariantError: number;
  };
  omnidirectionalSummary: OmnidirectionalRenderSummarySnapshot;
}

export interface Subagent2809MissionSnapshot {
  subagentId: 'SUBAGENT-2809-SPHERE';
  missionTitle: string;
  activeMode: 'OMNIDIRECTIONAL_1STEP_ROTOR';
  radiusR: number;
  segmentsContracted: number;
  totalPointsInSphere: number;
  oneStepSpeedup: number;
  equivalenceError: number;
  coveragePct: 100;
  blindSpots: 0;
  netAngleDeg: number;
  lastUpdatedIso: string;
  lastBenchmark: SphericalBenchmarkResultSnapshot;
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
}

export interface DefenseOverviewState {
  antiSphereShield: AntiSphereShieldState;
  honeypotNodes: HoneypotNode[];
  recentEvents: HoneypotEvent[];
  totalTrappedCount: number;
  activeQuarantineCount: number;
  armedTrapsCount: number;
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
  /** Historical simulation only; not an active chat provider. */
  vllmEngine?: VllmEngineTelemetry;
  chatModel?: ChatModelTelemetry;
  geminiEngine?: GeminiEngineTelemetry;
  sphericalEngine?: Subagent2809MissionSnapshot;
  defenseState?: DefenseOverviewState;
  autonomyState?: AutonomyState;
  sampledAt: string;
}

export interface VpnDecryptedResponsePayload {
  kind: 'chat_reply' | 'pong' | 'cleared' | 'sphere_result' | 'defense_updated' | 'autonomy_updated';
  ok: boolean;
  tunnel: VpnTunnelPublicState;
  shipTelemetry: ShipTelemetry;
  computerTelemetry: OnboardComputerTelemetry;
  messagesAppended: ShipMessage[];
  allMessages?: ShipMessage[];
  latencyMs?: number;
  sphericalSnapshot?: Subagent2809MissionSnapshot;
  sphericalSourceCode?: string;
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleTimeString('pl-PL', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** idx).toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

export function formatUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${h}h ${String(m).padStart(2, '0')}m ${String(r).padStart(2, '0')}s`;
}
