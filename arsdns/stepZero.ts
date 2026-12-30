import { canonicalStringify, sha256, type StepZeroDecision, type SwarmNodeSpec } from './types';

/**
 * Step-Zero Elimination Filter:
 * Eliminates empty, zero-impact, or duplicate swarm probes within the cache window
 * before any prompt reaches an LLM or external MCP endpoint.
 */
export class StepZeroFilter {
  private readonly seenSignatures = new Map<string, number>();

  constructor(private readonly dedupWindowMs = 15_000, private readonly now = () => Date.now()) {}

  evaluate(nodes: SwarmNodeSpec[]): StepZeroDecision {
    const currentNow = this.now();

    // Evict expired signatures
    for (const [sig, ts] of this.seenSignatures.entries()) {
      if (currentNow - ts > this.dedupWindowMs) {
        this.seenSignatures.delete(sig);
      }
    }

    const retained: SwarmNodeSpec[] = [];
    const pruned: StepZeroDecision['pruned'] = [];
    const retainedIds = new Set<string>();
    let dedupHits = 0;

    for (const node of nodes) {
      if (node.zeroImpact) {
        pruned.push({ id: node.id, reason: 'ZERO_IMPACT_PROBE' });
        continue;
      }

      if (typeof node.prompt === 'string' && !node.prompt.trim()) {
        pruned.push({ id: node.id, reason: 'EMPTY_PROMPT' });
        continue;
      }

      const signature = sha256(
        canonicalStringify({
          agentId: node.agentId,
          prompt: node.prompt ?? node.id,
          idempotencyKey: node.idempotencyKey ?? null,
        })
      );

      const previousTs = this.seenSignatures.get(signature);
      if (previousTs !== undefined && currentNow - previousTs <= this.dedupWindowMs) {
        dedupHits++;
        pruned.push({ id: node.id, reason: 'DUPLICATE_IN_WINDOW' });
        continue;
      }

      this.seenSignatures.set(signature, currentNow);
      retained.push(node);
      retainedIds.add(node.id);
    }

    // Remove pruned dependency IDs from retained tasks so DAG stays consistent
    const normalizedRetained = retained.map((node) => ({
      ...node,
      dependsOn: node.dependsOn.filter((dep) => retainedIds.has(dep)),
    }));

    return {
      retained: normalizedRetained,
      pruned,
      dedupHits,
      estimatedTokensSaved: pruned.length * 450,
    };
  }

  clear(): void {
    this.seenSignatures.clear();
  }
}
