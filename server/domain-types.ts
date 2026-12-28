import type { Subagent2809MissionSnapshot, Vec3 } from './spherical-engine.ts';

export type ChatTarget = 'ship_2809' | 'onboard_computer' | 'bridge';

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
  | {
      kind: 'chat';
      text: string;
      target: ChatTarget;
    }
  | {
      kind: 'command';
      command: string;
      target: ChatTarget;
    }
  | {
      kind: 'clear_chat';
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
    };

export interface VpnDecryptedResponsePayload {
  kind: 'chat_reply' | 'pong' | 'cleared' | 'sphere_result' | 'defense_updated' | 'autonomy_updated';
  ok: boolean;
  tunnel: VpnTunnelPublicState;
  shipTelemetry: ShipTelemetry;
  computerTelemetry: OnboardComputerTelemetry;
  messagesAppended: ShipMessage[];
  allMessages?: ShipMessage[];
  auditEntry?: VpnPacketLogEntry;
  latencyMs?: number;
  sphericalSnapshot?: Subagent2809MissionSnapshot;
  sphericalSourceCode?: string;
}
