import type { OuroborosValidationResult, SwarmNodeSpec } from './types';

export class OuroborosCycleError extends Error {
  constructor(public readonly cycles: string[][]) {
    super(`Ouroboros DAG violation: detected ${cycles.length} cycle(s): ${cycles.map((c) => c.join(' -> ')).join('; ')}`);
    this.name = 'OuroborosCycleError';
  }
}

/**
 * Validates that agent task dependencies form a strict DAG and returns a
 * deterministic topological execution order (lexicographically tie-broken).
 */
export function validateSwarmDag(nodes: SwarmNodeSpec[]): OuroborosValidationResult {
  const byId = new Map<string, SwarmNodeSpec>();
  for (const node of nodes) {
    byId.set(node.id, node);
  }

  // Verify missing dependency references upfront
  for (const node of nodes) {
    for (const dep of node.dependsOn) {
      if (!byId.has(dep)) {
        throw new Error(`Missing dependency "${dep}" referenced by task "${node.id}"`);
      }
    }
  }

  const state = new Map<string, 'unvisited' | 'visiting' | 'visited'>();
  for (const node of nodes) state.set(node.id, 'unvisited');

  const stack: string[] = [];
  const cycles: string[][] = [];

  function dfs(id: string) {
    state.set(id, 'visiting');
    stack.push(id);

    const node = byId.get(id)!;
    for (const dep of [...node.dependsOn].sort()) {
      const depState = state.get(dep);
      if (depState === 'visiting') {
        const idx = stack.indexOf(dep);
        cycles.push([...stack.slice(idx), dep]);
      } else if (depState === 'unvisited') {
        dfs(dep);
      }
    }

    stack.pop();
    state.set(id, 'visited');
  }

  for (const node of [...nodes].sort((a, b) => a.id.localeCompare(b.id))) {
    if (state.get(node.id) === 'unvisited') {
      dfs(node.id);
    }
  }

  if (cycles.length > 0) {
    return { stable: false, cycles, executionOrder: [] };
  }

  // Kahn's topological sort with deterministic lexicographical tie-breaking
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const node of nodes) {
    inDegree.set(node.id, node.dependsOn.length);
    dependents.set(node.id, []);
  }
  for (const node of nodes) {
    for (const dep of node.dependsOn) {
      dependents.get(dep)!.push(node.id);
    }
  }

  const ready = [...nodes]
    .filter((n) => (inDegree.get(n.id) ?? 0) === 0)
    .map((n) => n.id)
    .sort();

  const executionOrder: string[] = [];
  while (ready.length > 0) {
    const current = ready.shift()!;
    executionOrder.push(current);

    for (const child of dependents.get(current) ?? []) {
      const next = (inDegree.get(child) ?? 0) - 1;
      inDegree.set(child, next);
      if (next === 0) {
        ready.push(child);
        ready.sort();
      }
    }
  }

  return { stable: true, cycles: [], executionOrder };
}
