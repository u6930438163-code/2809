/**
 * Optimal A* STRIPS Action Planner (Zero Weights)
 * Finds mathematically shortest / lowest-cost action sequences from initial state
 * to goal state using an admissible heuristic (remaining unmet goals).
 */

export interface ActionDef {
  id: string;
  label?: string;
  cost?: number;
  preconditions: string[];
  add: string[];
  delete: string[];
}

export interface PlanStep {
  actionId: string;
  label: string;
  cost: number;
  resultingState: string[];
}

export interface PlanResult {
  found: boolean;
  optimal: boolean;
  totalCost: number;
  steps: PlanStep[];
  expandedNodes: number;
  generatedNodes: number;
}

interface SearchNode {
  key: string;
  facts: Set<string>;
  g: number;
  f: number;
  parent: SearchNode | null;
  action: ActionDef | null;
}

function stateKey(facts: ReadonlySet<string>): string {
  return Array.from(facts).sort().join('\0');
}

function satisfies(state: ReadonlySet<string>, reqs: readonly string[]): boolean {
  for (const r of reqs) {
    if (!state.has(r)) return false;
  }
  return true;
}

function heuristic(state: ReadonlySet<string>, goals: readonly string[], minActionCost: number): number {
  let missing = 0;
  for (const g of goals) {
    if (!state.has(g)) missing += 1;
  }
  return missing === 0 ? 0 : minActionCost > 0 ? minActionCost : 0;
}

/**
 * Min-heap priority queue ordered by f-score (tie-break: lower remaining goals).
 */
class MinHeap {
  private items: SearchNode[] = [];

  get size(): number {
    return this.items.length;
  }

  push(node: SearchNode): void {
    this.items.push(node);
    this.bubbleUp(this.items.length - 1);
  }

  pop(): SearchNode | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(idx: number): void {
    let i = idx;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent].f <= this.items[i].f) break;
      [this.items[parent], this.items[i]] = [this.items[i], this.items[parent]];
      i = parent;
    }
  }

  private sinkDown(idx: number): void {
    let i = idx;
    const n = this.items.length;
    while (true) {
      const left = (i << 1) + 1;
      const right = left + 1;
      let smallest = i;
      if (left < n && this.items[left].f < this.items[smallest].f) smallest = left;
      if (right < n && this.items[right].f < this.items[smallest].f) smallest = right;
      if (smallest === i) break;
      [this.items[i], this.items[smallest]] = [this.items[smallest], this.items[i]];
      i = smallest;
    }
  }
}

export function planActions(
  initialFacts: readonly string[],
  goalFacts: readonly string[],
  actions: readonly ActionDef[],
  maxExpanded = 15_000,
): PlanResult {
  const startSet = new Set(initialFacts.map((s) => s.trim()).filter(Boolean));
  const goals = Array.from(new Set(goalFacts.map((s) => s.trim()).filter(Boolean)));

  if (satisfies(startSet, goals)) {
    return {
      found: true,
      optimal: true,
      totalCost: 0,
      steps: [],
      expandedNodes: 0,
      generatedNodes: 1,
    };
  }

  let minActionCost = Infinity;
  let maxAddPerAction = 1;
  for (const a of actions) {
    const cost = a.cost ?? 1;
    if (cost < minActionCost) minActionCost = cost;
    if (a.add.length > maxAddPerAction) maxAddPerAction = a.add.length;
  }
  if (!Number.isFinite(minActionCost)) minActionCost = 1;

  // Admissible heuristic: ceil(unmetGoals / maxAddPerAction) * minActionCost
  const admissibleH = (state: ReadonlySet<string>): number => {
    let missing = 0;
    for (const g of goals) {
      if (!state.has(g)) missing += 1;
    }
    if (missing === 0) return 0;
    const base = Math.ceil(missing / maxAddPerAction) * minActionCost;
    return Math.max(base, heuristic(state, goals, minActionCost));
  };

  const startKey = stateKey(startSet);
  const startNode: SearchNode = {
    key: startKey,
    facts: startSet,
    g: 0,
    f: admissibleH(startSet),
    parent: null,
    action: null,
  };

  const open = new MinHeap();
  open.push(startNode);
  const bestG = new Map<string, number>([[startKey, 0]]);

  let expandedNodes = 0;
  let generatedNodes = 1;

  while (open.size > 0 && expandedNodes < maxExpanded) {
    const current = open.pop()!;
    const knownBest = bestG.get(current.key);
    if (knownBest !== undefined && current.g > knownBest) continue;

    if (satisfies(current.facts, goals)) {
      const steps: PlanStep[] = [];
      let cursor: SearchNode | null = current;
      while (cursor && cursor.action) {
        steps.push({
          actionId: cursor.action.id,
          label: cursor.action.label ?? cursor.action.id,
          cost: cursor.action.cost ?? 1,
          resultingState: Array.from(cursor.facts).sort(),
        });
        cursor = cursor.parent;
      }
      steps.reverse();
      return {
        found: true,
        optimal: true,
        totalCost: current.g,
        steps,
        expandedNodes,
        generatedNodes,
      };
    }

    expandedNodes += 1;

    for (const action of actions) {
      if (!satisfies(current.facts, action.preconditions)) continue;
      const nextFacts = new Set(current.facts);
      for (const rem of action.delete) nextFacts.delete(rem);
      for (const add of action.add) nextFacts.add(add);

      const nextKey = stateKey(nextFacts);
      const nextG = current.g + (action.cost ?? 1);
      const prevG = bestG.get(nextKey);
      if (prevG !== undefined && nextG >= prevG) continue;

      bestG.set(nextKey, nextG);
      generatedNodes += 1;
      open.push({
        key: nextKey,
        facts: nextFacts,
        g: nextG,
        f: nextG + admissibleH(nextFacts),
        parent: current,
        action,
      });
    }
  }

  return {
    found: false,
    optimal: false,
    totalCost: Infinity,
    steps: [],
    expandedNodes,
    generatedNodes,
  };
}
