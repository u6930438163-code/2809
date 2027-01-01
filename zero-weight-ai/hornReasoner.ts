/**
 * Deterministic Horn-Clause Inference Engine (Zero Weights)
 * Supports forward-chaining fixed-point closure, backward-chaining goal queries,
 * exact explainable proof trees, and contradiction detection.
 */

export interface HornRule {
  id: string;
  premises: string[];
  conclusion: string;
  label?: string;
}

export interface ProofNode {
  fact: string;
  source: 'axiom' | 'rule';
  ruleId?: string;
  ruleLabel?: string;
  children: ProofNode[];
}

export interface InferenceResult {
  facts: string[];
  derived: string[];
  contradictions: Array<{ positive: string; negative: string }>;
  iterations: number;
  proofs: Record<string, ProofNode>;
}

const MAX_ITERATIONS = 512;

function normalizeAtom(raw: string): string {
  return raw.trim();
}

function negateAtom(atom: string): string {
  return atom.startsWith('!') ? atom.slice(1) : `!${atom}`;
}

export function runForwardChaining(
  initialFacts: readonly string[],
  rules: readonly HornRule[],
  maxIterations = MAX_ITERATIONS,
): InferenceResult {
  const known = new Set<string>();
  const proofs = new Map<string, ProofNode>();
  const derived: string[] = [];

  for (const raw of initialFacts) {
    const fact = normalizeAtom(raw);
    if (!fact || known.has(fact)) continue;
    known.add(fact);
    proofs.set(fact, { fact, source: 'axiom', children: [] });
  }

  let iterations = 0;
  let changed = true;

  while (changed && iterations < maxIterations) {
    changed = false;
    iterations += 1;

    for (const rule of rules) {
      const conclusion = normalizeAtom(rule.conclusion);
      if (!conclusion || known.has(conclusion)) continue;

      const premises = rule.premises.map(normalizeAtom).filter(Boolean);
      const allMet = premises.every((p) => known.has(p));
      if (!allMet) continue;

      known.add(conclusion);
      derived.push(conclusion);
      proofs.set(conclusion, {
        fact: conclusion,
        source: 'rule',
        ruleId: rule.id,
        ruleLabel: rule.label,
        children: premises.map((p) => proofs.get(p)!),
      });
      changed = true;
    }
  }

  const contradictions: Array<{ positive: string; negative: string }> = [];
  const seenNeg = new Set<string>();
  for (const fact of known) {
    if (fact.startsWith('!')) continue;
    const neg = negateAtom(fact);
    if (known.has(neg) && !seenNeg.has(fact)) {
      seenNeg.add(fact);
      contradictions.push({ positive: fact, negative: neg });
    }
  }

  const proofRecord: Record<string, ProofNode> = {};
  for (const [k, v] of proofs.entries()) {
    proofRecord[k] = v;
  }

  return {
    facts: Array.from(known),
    derived,
    contradictions,
    iterations,
    proofs: proofRecord,
  };
}

export function proveGoal(
  goal: string,
  initialFacts: readonly string[],
  rules: readonly HornRule[],
): { proved: boolean; proof: ProofNode | null; depth: number; iterations: number } {
  const target = normalizeAtom(goal);
  if (!target) return { proved: false, proof: null, depth: 0, iterations: 0 };

  const axioms = new Set(initialFacts.map(normalizeAtom).filter(Boolean));
  const rulesByHead = new Map<string, HornRule[]>();
  for (const rule of rules) {
    const head = normalizeAtom(rule.conclusion);
    if (!head) continue;
    const list = rulesByHead.get(head);
    if (list) list.push(rule);
    else rulesByHead.set(head, [rule]);
  }

  let steps = 0;
  const memoFail = new Set<string>();

  function search(atom: string, active: Set<string>, depth: number): ProofNode | null {
    steps += 1;
    if (depth > 64 || steps > 10_000) return null;
    if (axioms.has(atom)) {
      return { fact: atom, source: 'axiom', children: [] };
    }
    if (active.has(atom) || memoFail.has(atom)) return null;

    const matching = rulesByHead.get(atom);
    if (!matching) {
      memoFail.add(atom);
      return null;
    }

    active.add(atom);
    for (const rule of matching) {
      const children: ProofNode[] = [];
      let ok = true;
      for (const rawPremise of rule.premises) {
        const premise = normalizeAtom(rawPremise);
        if (!premise) continue;
        const sub = search(premise, active, depth + 1);
        if (!sub) {
          ok = false;
          break;
        }
        children.push(sub);
      }
      if (ok) {
        active.delete(atom);
        return {
          fact: atom,
          source: 'rule',
          ruleId: rule.id,
          ruleLabel: rule.label,
          children,
        };
      }
    }
    active.delete(atom);
    memoFail.add(atom);
    return null;
  }

  const proof = search(target, new Set(), 0);
  const depth = proof ? measureProofDepth(proof) : 0;
  return { proved: proof !== null, proof, depth, iterations: steps };
}

export function measureProofDepth(node: ProofNode): number {
  if (node.children.length === 0) return 0;
  let max = 0;
  for (const child of node.children) {
    const d = measureProofDepth(child);
    if (d > max) max = d;
  }
  return max + 1;
}

export function formatProofTree(node: ProofNode, indent = 0): string {
  const pad = '  '.repeat(indent);
  const meta =
    node.source === 'axiom'
      ? '[aksjomat]'
      : `[reguła ${node.ruleId ?? '?'}${node.ruleLabel ? `: ${node.ruleLabel}` : ''}]`;
  const lines = [`${pad}- ${node.fact} ${meta}`];
  for (const child of node.children) {
    lines.push(formatProofTree(child, indent + 1));
  }
  return lines.join('\n');
}
