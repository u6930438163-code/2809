/**
 * Exact DPLL SAT Solver (Zero Weights)
 * Features unit propagation, pure-literal elimination, MOM/frequency branching,
 * DIMACS-like text parser, and independent solution verifier.
 */

export type Literal = number; // positive = var, negative = -var (1-indexed)
export type Clause = Literal[];

export interface SatResult {
  satisfiable: boolean;
  assignment: Record<string, boolean>;
  decisions: number;
  unitPropagations: number;
  pureEliminations: number;
  verified: boolean;
}

export interface ParsedCnf {
  clauses: Clause[];
  varNames: string[]; // index 0 unused; 1..N map to variable names
}

/**
 * Parses human-readable CNF formulas like:
 *   (A | B) & (!A | C) & (!B | !C)
 * Also supports newline-separated clauses with optional ∨/∧/¬ symbols.
 */
export function parseCnfFormula(formula: string): ParsedCnf {
  const normalized = formula
    .replace(/¬/g, '!')
    .replace(/~/g, '!')
    .replace(/∨|\bOR\b/gi, '|')
    .replace(/∧|\bAND\b/gi, '&')
    .replace(/,/g, '|');

  const rawClauses = normalized
    .split(/[&\n;]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const nameToId = new Map<string, number>();
  const varNames: string[] = [''];
  const clauses: Clause[] = [];

  for (const raw of rawClauses) {
    const stripped = raw.replace(/^\(+|\)+$/g, '').trim();
    if (!stripped) continue;

    const literals: Literal[] = [];
    for (const tokenRaw of stripped.split('|')) {
      const token = tokenRaw.trim().replace(/^\(+|\)+$/g, '');
      if (!token) continue;
      const negated = token.startsWith('!');
      const name = (negated ? token.slice(1) : token).trim();
      if (!name || !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name)) {
        throw new Error(`Nieprawidłowa zmienna logiczna: "${token}"`);
      }
      let id = nameToId.get(name);
      if (id === undefined) {
        id = varNames.length;
        nameToId.set(name, id);
        varNames.push(name);
      }
      literals.push(negated ? -id : id);
    }

    if (literals.length > 0) {
      clauses.push(dedupeClause(literals));
    }
  }

  return { clauses, varNames };
}

function dedupeClause(clause: Clause): Clause {
  return Array.from(new Set(clause));
}

export function verifyAssignment(clauses: readonly Clause[], model: ReadonlyMap<number, boolean>): boolean {
  for (const clause of clauses) {
    let satisfied = false;
    for (const lit of clause) {
      const varId = Math.abs(lit);
      const val = model.get(varId);
      if (val === undefined) continue;
      if ((lit > 0 && val) || (lit < 0 && !val)) {
        satisfied = true;
        break;
      }
    }
    if (!satisfied) return false;
  }
  return true;
}

export function solveCnf(clauses: readonly Clause[], varNames?: readonly string[]): SatResult {
  let decisions = 0;
  let unitPropagations = 0;
  let pureEliminations = 0;

  const maxVar = clauses.reduce(
    (acc, cl) => cl.reduce((m, lit) => Math.max(m, Math.abs(lit)), acc),
    varNames ? varNames.length - 1 : 0,
  );

  function simplify(current: Clause[], lit: Literal): Clause[] | null {
    const next: Clause[] = [];
    const neg = -lit;
    for (const clause of current) {
      if (clause.includes(lit)) continue;
      if (clause.includes(neg)) {
        const reduced = clause.filter((l) => l !== neg);
        if (reduced.length === 0) return null;
        next.push(reduced);
      } else {
        next.push(clause);
      }
    }
    return next;
  }

  function dpll(current: Clause[], model: Map<number, boolean>): Map<number, boolean> | null {
    let working = current;
    const localModel = new Map(model);

    // 1. Unit propagation loop
    while (true) {
      let unitLit: Literal | null = null;
      for (const clause of working) {
        if (clause.length === 0) return null;
        if (clause.length === 1) {
          unitLit = clause[0];
          break;
        }
      }
      if (unitLit === null) break;

      unitPropagations += 1;
      const varId = Math.abs(unitLit);
      localModel.set(varId, unitLit > 0);
      const simplified = simplify(working, unitLit);
      if (simplified === null) return null;
      working = simplified;
    }

    if (working.length === 0) return localModel;

    // 2. Pure literal elimination
    const pos = new Set<number>();
    const neg = new Set<number>();
    for (const clause of working) {
      for (const lit of clause) {
        if (lit > 0) pos.add(lit);
        else neg.add(-lit);
      }
    }

    let eliminatedPure = false;
    for (const v of pos) {
      if (!neg.has(v)) {
        pureEliminations += 1;
        localModel.set(v, true);
        const simplified = simplify(working, v);
        if (simplified === null) return null;
        working = simplified;
        eliminatedPure = true;
      }
    }
    for (const v of neg) {
      if (!pos.has(v)) {
        pureEliminations += 1;
        localModel.set(v, false);
        const simplified = simplify(working, -v);
        if (simplified === null) return null;
        working = simplified;
        eliminatedPure = true;
      }
    }
    if (eliminatedPure) {
      return dpll(working, localModel);
    }

    if (working.length === 0) return localModel;

    // 3. Branch using shortest-clause + highest-frequency heuristic
    let minLen = Infinity;
    for (const clause of working) {
      if (clause.length < minLen) minLen = clause.length;
    }
    const freq = new Map<number, number>();
    let branchLit = working[0][0];
    let bestScore = -1;
    for (const clause of working) {
      const weight = clause.length === minLen ? 4 : 1;
      for (const lit of clause) {
        const nextScore = (freq.get(lit) ?? 0) + weight;
        freq.set(lit, nextScore);
        if (nextScore > bestScore) {
          bestScore = nextScore;
          branchLit = lit;
        }
      }
    }

    decisions += 1;
    const varId = Math.abs(branchLit);

    const tryFirst = simplify(working, branchLit);
    if (tryFirst !== null) {
      const m1 = new Map(localModel);
      m1.set(varId, branchLit > 0);
      const sol1 = dpll(tryFirst, m1);
      if (sol1 !== null) return sol1;
    }

    const trySecond = simplify(working, -branchLit);
    if (trySecond !== null) {
      const m2 = new Map(localModel);
      m2.set(varId, branchLit < 0);
      return dpll(trySecond, m2);
    }

    return null;
  }

  const normalizedClauses = clauses.map(dedupeClause);
  const model = dpll(normalizedClauses, new Map());

  if (model === null) {
    return {
      satisfiable: false,
      assignment: {},
      decisions,
      unitPropagations,
      pureEliminations,
      verified: true,
    };
  }

  // Assign unconstrained variables to false for completeness
  for (let v = 1; v <= maxVar; v += 1) {
    if (!model.has(v)) model.set(v, false);
  }

  const assignment: Record<string, boolean> = {};
  for (let v = 1; v <= maxVar; v += 1) {
    const name = varNames?.[v] || `x${v}`;
    assignment[name] = model.get(v) ?? false;
  }

  return {
    satisfiable: true,
    assignment,
    decisions,
    unitPropagations,
    pureEliminations,
    verified: verifyAssignment(normalizedClauses, model),
  };
}

export function solveSatFormula(formula: string): SatResult {
  const { clauses, varNames } = parseCnfFormula(formula);
  if (clauses.length === 0) {
    return {
      satisfiable: true,
      assignment: {},
      decisions: 0,
      unitPropagations: 0,
      pureEliminations: 0,
      verified: true,
    };
  }
  return solveCnf(clauses, varNames);
}
