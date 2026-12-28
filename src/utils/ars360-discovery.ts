/**
 * ARS-360 / Null-Node: exact finite-model discovery.
 * Empty operator input creates symbolic variables, not empirical observations.
 * Spherical coordinates visualize possible worlds; entailment is classical logic.
 */

export type DiscoveryStatus = 'KNOWN' | 'EXCLUDED' | 'HOLD' | 'CONFLICT';

export interface DiscoveryInput {
  variables?: string[];
  clauses?: string[][]; // AND of ORs; !P is negation
}

export interface DiscoveryWorld {
  values: Record<string, boolean>;
  xyz: [number, number, number];
  admissible: boolean;
}

export interface DiscoveryHypothesis {
  expression: string;
  status: DiscoveryStatus;
  support: number;
  against: number;
  witness: Record<string, boolean> | null;
  counterexample: Record<string, boolean> | null;
}

export interface DiscoveryQuestion {
  symbol: string;
  yes: number;
  no: number;
  minimumEliminated: number;
}

export interface DiscoveryResult {
  ok: boolean;
  engine: 'ARS-360 DISCOVERY / NULL-NODE';
  mode: 'CONSTRAINED' | 'ZERO_OPERATOR_DATA';
  assumptions: Required<DiscoveryInput>;
  nullNode: [number, number, number];
  totalWorlds: number;
  admissibleWorlds: number;
  worlds: DiscoveryWorld[];
  hypotheses: DiscoveryHypothesis[];
  derivedKnowledge: string[];
  equivalentExpressions: string[][];
  nextQuestion: DiscoveryQuestion | null;
  stopReason: 'CONFLICT' | 'NEEDS_OBSERVATION' | 'FIXED_POINT';
  empiricalFactsDiscovered: 0;
  limitation: string;
}

type Candidate = {
  expression: string;
  evaluate: (v: Record<string, boolean>) => boolean;
};

const MAX_VARIABLES = 6;
const MAX_CLAUSES = 128;

function validate(input: unknown): Required<DiscoveryInput> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Oczekiwano obiektu JSON.');
  }
  const raw = input as Record<string, unknown>;
  if (Object.keys(raw).some((k) => k !== 'variables' && k !== 'clauses')) {
    throw new Error('Dozwolone pola: variables, clauses.');
  }
  const variables = raw.variables === undefined ? ['P', 'Q'] : raw.variables;
  const clauses = raw.clauses === undefined ? [] : raw.clauses;
  if (
    !Array.isArray(variables) ||
    variables.length < 1 ||
    variables.length > MAX_VARIABLES ||
    variables.some(
      (v) =>
        typeof v !== 'string' ||
        !/^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(v) ||
        ['constructor', 'prototype'].includes(v)
    ) ||
    new Set(variables).size !== variables.length
  ) {
    throw new Error('Podaj 1–6 unikalnych symboli (np. P, Q, R).');
  }
  if (!Array.isArray(clauses) || clauses.length > MAX_CLAUSES) {
    throw new Error('Maksymalnie 128 klauzul.');
  }
  const allowed = new Set(variables.flatMap((v) => [v, '!' + v]));
  if (
    clauses.some(
      (c) =>
        !Array.isArray(c) ||
        c.length > 12 ||
        c.some((l) => typeof l !== 'string' || !allowed.has(l))
    )
  ) {
    throw new Error('Klauzula musi zawierać tylko zadeklarowane symbole lub ich negacje (!P).');
  }
  return {
    variables: [...variables],
    clauses: clauses.map((c) => [...new Set<string>(c)]),
  };
}

function literal(v: Record<string, boolean>, symbol: string): boolean {
  return symbol.startsWith('!') ? !v[symbol.slice(1)] : v[symbol];
}

function candidates(variables: string[]): Candidate[] {
  const out: Candidate[] = [];
  for (const p of variables) {
    out.push(
      { expression: p, evaluate: (v) => v[p] },
      { expression: '!' + p, evaluate: (v) => !v[p] },
      { expression: p + ' OR !' + p, evaluate: (v) => v[p] || !v[p] },
      { expression: p + ' AND !' + p, evaluate: (v) => v[p] && !v[p] }
    );
  }
  for (let i = 0; i < variables.length; i++) {
    for (let j = i + 1; j < variables.length; j++) {
      const p = variables[i];
      const q = variables[j];
      out.push(
        { expression: p + ' AND ' + q, evaluate: (v) => v[p] && v[q] },
        { expression: p + ' OR ' + q, evaluate: (v) => v[p] || v[q] },
        { expression: p + ' XOR ' + q, evaluate: (v) => v[p] !== v[q] },
        { expression: p + ' IFF ' + q, evaluate: (v) => v[p] === v[q] }
      );
      for (const a of [p, '!' + p]) {
        for (const b of [q, '!' + q]) {
          out.push(
            { expression: a + ' => ' + b, evaluate: (v) => !literal(v, a) || literal(v, b) },
            { expression: b + ' => ' + a, evaluate: (v) => !literal(v, b) || literal(v, a) }
          );
        }
      }
    }
  }
  return out;
}

export function discoverSphericalRelations(input: unknown = {}): DiscoveryResult {
  const { variables, clauses } = validate(input);
  const total = 2 ** variables.length;
  const half = total / 2;
  const worlds: DiscoveryWorld[] = Array.from({ length: total }, (_, i) => {
    const values = Object.fromEntries(variables.map((v, j) => [v, Boolean(i & (1 << j))]));
    // Exact bitwise complement occupies an antipodal point on S².
    const k = Math.min(i, total - 1 - i);
    const sign = i < half ? 1 : -1;
    const z = (k + 0.5) / half;
    const theta = k * Math.PI * (3 - Math.sqrt(5));
    const r = Math.sqrt(1 - z * z);
    const xyz: [number, number, number] = [
      sign * r * Math.cos(theta),
      sign * r * Math.sin(theta),
      sign * z,
    ];
    return {
      values,
      xyz,
      admissible: clauses.every((c) => c.some((l) => literal(values, l))),
    };
  });

  const allowed = worlds.filter((w) => w.admissible);
  const generated = candidates(variables);
  const hypotheses: DiscoveryHypothesis[] = generated.map((c) => {
    const yes = allowed.filter((w) => c.evaluate(w.values));
    const no = allowed.filter((w) => !c.evaluate(w.values));
    const status: DiscoveryStatus = !allowed.length
      ? 'CONFLICT'
      : !no.length
        ? 'KNOWN'
        : !yes.length
          ? 'EXCLUDED'
          : 'HOLD';
    return {
      expression: c.expression,
      status,
      support: yes.length,
      against: no.length,
      witness: yes[0]?.values ?? null,
      counterexample: no[0]?.values ?? null,
    };
  });

  // Discover equivalences by grouping independently generated formulas by their
  // truth signatures on ALL admissible worlds (not by guessing equivalences).
  const signatures = new Map<string, string[]>();
  if (allowed.length) {
    for (const c of generated) {
      const signature = allowed.map((w) => (c.evaluate(w.values) ? '1' : '0')).join('');
      if (!signature.includes('0') || !signature.includes('1')) continue;
      const group = signatures.get(signature) ?? [];
      group.push(c.expression);
      signatures.set(signature, group);
    }
  }
  const equivalentExpressions = [...signatures.values()].filter((g) => g.length > 1);

  // Choose a missing observation that splits the remaining worlds as evenly as possible.
  const nextQuestion =
    variables
      .map((symbol) => {
        const yes = allowed.filter((w) => w.values[symbol]).length;
        const no = allowed.length - yes;
        return { symbol, yes, no, minimumEliminated: Math.min(yes, no) };
      })
      .filter((q) => q.minimumEliminated > 0)
      .sort((a, b) => b.minimumEliminated - a.minimumEliminated)[0] ?? null;

  const known = hypotheses.filter((h) => h.status === 'KNOWN');

  return {
    ok: allowed.length > 0,
    engine: 'ARS-360 DISCOVERY / NULL-NODE',
    mode: clauses.length ? 'CONSTRAINED' : 'ZERO_OPERATOR_DATA',
    assumptions: { variables, clauses },
    nullNode: [0, 0, 0],
    totalWorlds: total,
    admissibleWorlds: allowed.length,
    worlds,
    hypotheses,
    derivedKnowledge: known.map((h) => h.expression),
    equivalentExpressions,
    nextQuestion,
    stopReason: !allowed.length ? 'CONFLICT' : nextQuestion ? 'NEEDS_OBSERVATION' : 'FIXED_POINT',
    empiricalFactsDiscovered: 0,
    limitation:
      'Wnioski wynikają wyłącznie z logiki klasycznej i jawnych założeń; geometria wizualizuje modele, nie dostarcza danych o świecie.',
  };
}

/**
 * Incremental symbolic learning; observations are explicit, never fabricated.
 * A contradictory update fails atomically and leaves the previous knowledge intact.
 */
export class SphericalDiscoverySession {
  private state: Required<DiscoveryInput>;

  constructor(input: unknown = {}) {
    this.state = validate(input);
    if (!discoverSphericalRelations(this.state).ok) {
      throw new Error('Sprzeczne założenia początkowe.');
    }
  }

  reflect(): DiscoveryResult {
    return discoverSphericalRelations(this.state);
  }

  observe(clause: string[]): { accepted: boolean; result: DiscoveryResult } {
    const proposed = validate({ ...this.state, clauses: [...this.state.clauses, clause] });
    const result = discoverSphericalRelations(proposed);
    if (result.ok) this.state = proposed;
    return { accepted: result.ok, result };
  }

  snapshot(): Required<DiscoveryInput> {
    return {
      variables: [...this.state.variables],
      clauses: this.state.clauses.map((c) => [...c]),
    };
  }
}

export function formatDiscoveryReport(input: unknown = {}): string {
  const result = discoverSphericalRelations(input);
  const group = (status: DiscoveryStatus) =>
    result.hypotheses
      .filter((h) => h.status === status)
      .map((h) => h.expression)
      .join('; ') || 'brak';

  return [
    '### ARS-360 · Samodzielne wnioskowanie sferyczne',
    'Tryb: ' + result.mode + ' | Założenia obserwacyjne: ' + result.assumptions.clauses.length,
    'Modele dopuszczalne: ' + result.admissibleWorlds + ' / ' + result.totalWorlds,
    '- **KNOWN (konieczne):** ' + group('KNOWN'),
    '- **EXCLUDED (wykluczone):** ' + group('EXCLUDED'),
    '- **HOLD (nierozstrzygnięte):** ' + group('HOLD'),
    '- **CONFLICT:** ' + (result.ok ? 'brak' : 'sprzeczne założenia — brak dopuszczalnej możliwości'),
    '- **Odkryte równoważności:** ' +
      (result.equivalentExpressions.map((g) => g.join(' ≡ ')).join('; ') || 'brak'),
    result.nextQuestion
      ? 'Najbardziej informacyjna następna obserwacja: ' + result.nextQuestion.symbol + '?'
      : 'Brak dalszego rozstrzygnięcia w tej przestrzeni.',
    result.limitation,
  ].join('\n\n');
}

/** A small, explicit command surface usable without an LLM or network. */
export function parseDiscoveryInputJson(raw: unknown = ''): unknown {
  if (typeof raw !== 'string' || raw.length > 16000) {
    throw new Error('Dane JSON muszą być tekstem do 16000 znaków.');
  }
  return raw.trim() ? JSON.parse(raw) : {};
}

export function tryDiscoveryCommand(text: string): string | null {
  const match = /^(?:\/?ars\s+(?:odkryj|discovery)|\/discover)(?:\s+([\s\S]*))?$/i.exec(
    text.trim()
  );
  if (!match) return null;
  try {
    return formatDiscoveryReport(parseDiscoveryInputJson(match[1] ?? ''));
  } catch (error) {
    return '**ARS-360:** ' + (error instanceof Error ? error.message : 'Nieprawidłowe dane.');
  }
}
