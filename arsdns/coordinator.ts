import crypto from 'node:crypto';
import { OuroborosCycleError, validateSwarmDag } from './ouroboros';
import { DeterministicStateMesh } from './stateMesh';
import { StepZeroFilter } from './stepZero';
import { verifyZeroFabrication, ZeroFabricationError } from './zeroFabrication';
import type {
  ClaimedAgentOutput,
  MeshEntry,
  SwarmExecutionReport,
  SwarmNodeSpec,
  ZeroFabricationEvidence,
} from './types';

export type SwarmAgentExecutor = (params: {
  node: SwarmNodeSpec;
  upstreamEntries: Record<string, MeshEntry>;
  meshHeadHash: string;
}) => Promise<{
  claim: ClaimedAgentOutput;
  evidence: ZeroFabricationEvidence;
}>;

/**
 * Orchestrates multi-agent swarm tasks deterministically through:
 * 1) Step-Zero Elimination (prunes empty/noop/duplicate probes)
 * 2) Ouroboros DAG validation (forbids circular agent loops)
 * 3) Zero-Fabrication Attestation (verifies claims match real evidence)
 * 4) WAL-Backed Hash-Chained State Mesh commits (with optimistic CAS)
 */
export class ArsdnsSwarmCoordinator {
  constructor(
    public readonly mesh: DeterministicStateMesh,
    public readonly stepZero: StepZeroFilter = new StepZeroFilter()
  ) {}

  async executeSwarm(
    nodes: SwarmNodeSpec[],
    executor: SwarmAgentExecutor
  ): Promise<SwarmExecutionReport> {
    const runId = `arsdns-${crypto.randomUUID().slice(0, 8)}`;

    // Step 1: Filter zero-impact / duplicate tasks before routing
    const stepZeroDecision = this.stepZero.evaluate(nodes);

    // Step 2: Enforce acyclic dependency graph & deterministic order
    const ouroboros = validateSwarmDag(stepZeroDecision.retained);
    if (!ouroboros.stable) {
      throw new OuroborosCycleError(ouroboros.cycles);
    }

    const byId = new Map(stepZeroDecision.retained.map((n) => [n.id, n]));
    const committedByTask = new Map<string, MeshEntry>();
    const committedSeqs: number[] = [];

    // Step 3 & 4: Execute sequentially in topological order, attest, and commit atomically
    for (const taskId of ouroboros.executionOrder) {
      const node = byId.get(taskId)!;
      const upstreamEntries: Record<string, MeshEntry> = {};
      const dependsOnSeqs: number[] = [];

      for (const depId of node.dependsOn) {
        const depEntry = committedByTask.get(depId);
        if (depEntry) {
          upstreamEntries[depId] = depEntry;
          dependsOnSeqs.push(depEntry.seq);
        }
      }

      const headBefore = this.mesh.getHead();
      const { claim, evidence } = await executor({
        node,
        upstreamEntries,
        meshHeadHash: headBefore.hash,
      });

      const verdict = verifyZeroFabrication(claim, evidence);
      if (!verdict.verified) {
        throw new ZeroFabricationError(verdict.violations);
      }

      const entry = this.mesh.appendCommit({
        agentId: node.agentId,
        taskId: node.id,
        stateKey: claim.stateKey,
        stateValue: claim.stateValue,
        expectedHeadHash: headBefore.hash,
        dependsOnSeqs,
        evidenceDigest: verdict.evidenceDigest,
      });

      committedByTask.set(node.id, entry);
      committedSeqs.push(entry.seq);
    }

    this.mesh.checkpointWal();
    const headAfter = this.mesh.getHead();

    return {
      runId,
      stepZero: stepZeroDecision,
      ouroboros,
      committedSeqs,
      headSeq: headAfter.seq,
      headHash: headAfter.hash,
      integrity: this.mesh.verifyIntegrity(),
    };
  }
}
