import crypto from 'node:crypto';

export function canonicalNormalize(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalNormalize(item));
  }
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    if (record[key] !== undefined) {
      sorted[key] = canonicalNormalize(record[key]);
    }
  }
  return sorted;
}

export function canonicalStringify(value: unknown): string {
  return JSON.stringify(canonicalNormalize(value));
}

export function sha256(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export interface SwarmNodeSpec {
  id: string;
  agentId: string;
  dependsOn: string[];
  zeroImpact?: boolean;
  prompt?: string;
  idempotencyKey?: string;
}

export interface OuroborosValidationResult {
  stable: boolean;
  cycles: string[][];
  executionOrder: string[];
}

export interface StepZeroDecision {
  retained: SwarmNodeSpec[];
  pruned: Array<{ id: string; reason: 'EMPTY_PROMPT' | 'ZERO_IMPACT_PROBE' | 'DUPLICATE_IN_WINDOW' }>;
  dedupHits: number;
  estimatedTokensSaved: number;
}

export interface ZeroFabricationEvidence {
  credentialsPresent: boolean;
  observedOsCodename?: string;
  observedKernel?: string;
  observedRamMb?: number;
  probeExitCode?: number;
  probeCommand?: string;
  simulated?: boolean;
}

export interface ClaimedAgentOutput {
  declaredOnline?: boolean;
  declaredOsCodename?: string;
  declaredRamMb?: number;
  summary: string;
  stateKey: string;
  stateValue: unknown;
}

export interface AttestationVerdict {
  verified: boolean;
  violations: string[];
  evidenceDigest: string;
}

export interface MeshCommitInput {
  agentId: string;
  taskId: string;
  stateKey: string;
  stateValue: unknown;
  expectedHeadHash?: string | null;
  dependsOnSeqs?: number[];
  evidenceDigest: string;
  rollbackOfSeq?: number | null;
}

export interface MeshEntry {
  seq: number;
  prevHash: string;
  stateHash: string;
  agentId: string;
  taskId: string;
  stateKey: string;
  stateValue: unknown;
  dependsOnSeqs: number[];
  evidenceDigest: string;
  rollbackOfSeq: number | null;
  createdAt: string;
}

export interface MeshIntegrityReport {
  valid: boolean;
  totalEntries: number;
  headSeq: number;
  headHash: string;
  walMode: string;
  brokenAtSeq: number | null;
  reason: string | null;
}

export interface MeshRollbackResult {
  ok: boolean;
  rolledBackToSeq: number;
  newCommitSeq: number;
  newHeadHash: string;
  restoredKeysCount: number;
  walCheckpointed: boolean;
}

export interface SwarmExecutionReport {
  runId: string;
  stepZero: StepZeroDecision;
  ouroboros: OuroborosValidationResult;
  committedSeqs: number[];
  headSeq: number;
  headHash: string;
  integrity: MeshIntegrityReport;
}
