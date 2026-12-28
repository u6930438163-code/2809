/**
 * ARS-360 Dual Sphere: two independent projections of one finite model space.
 * Synthesis compares truth signatures; geometry does not create empirical data.
 */
import {
  discoverSphericalRelations,
  parseDiscoveryInputJson,
  type DiscoveryInput,
  type DiscoveryWorld,
} from './ars360-discovery.ts';

type Values = Record<string, boolean>;
type Eval = (values: Values) => boolean;

export interface DualSphereWorld extends DiscoveryWorld {
  left: boolean;
  right: boolean;
  match: boolean;
}

export interface DualSphereSectors {
  TT: number;
  TF: number;
  FT: number;
  FF: number;
}

export interface DualSphereAlternative {
  expression: string;
  scope: 'GLOBAL' | 'CONDITIONAL';
}

export interface DualSphereResult {
  ok: boolean;
  engine: 'ARS-360 DUAL SPHERE';
  anchorSide: 'left' | 'right';
  assumptions: Required<DiscoveryInput>;
  left: string;
  right: string;
  synthesizedSide: 'left' | 'right' | null;
  canonicalEquivalent: string;
  alternatives: DualSphereAlternative[];
  fullSphere: {
    total: number;
    admissible: number;
    sectors: DualSphereSectors;
    admittedSectors: DualSphereSectors;
    worlds: DualSphereWorld[];
  };
  signatures: {
    left: string;
    right: string;
  };
  verdict: 'EQUIVALENT' | 'DIFFERENT' | 'CONFLICT';
  globalEquivalent: boolean;
  counterexamples: DualSphereWorld[];
  globalCounterexamples: DualSphereWorld[];
  empiricalFactsDiscovered: 0;
  limitation: string;
}

const reserved = new Set(['AND', 'OR', 'XOR', 'IFF', 'NOT', 'TRUE', 'FALSE']);
const operators = new Set(['!', 'AND', 'OR', 'XOR', '=>', 'IFF', '(', ')']);
const precedence: Record<string, number> = { IFF: 1, '=>': 2, OR: 3, XOR: 4, AND: 5 };

const normalizeFormula = (raw: string): string =>
  raw
    .replace(/¬/g, '!')
    .replace(/∧/g, ' AND ')
    .replace(/∨/g, ' OR ')
    .replace(/⊕/g, ' XOR ')
    .replace(/⇒|→|->/g, '=>')
    .replace(/≡|↔|<=>/g, ' IFF ')
    .replace(/\bNOT\b/gi, '!')
    .trim();

const shape = (raw: string): string => normalizeFormula(raw).replace(/[\s()]/g, '');

function compile(raw: string, variables: string[]): Eval {
  if (typeof raw !== 'string' || raw.length > 16000) {
    throw new Error('Formuła musi być tekstem do 16000 znaków.');
  }
  const source = normalizeFormula(raw);
  const tokens: string[] = [];
  const pattern = /\s*(=>|[!()]|[A-Za-z][A-Za-z0-9_]*)/gy;
  let offset = 0;
  while (offset < source.length) {
    pattern.lastIndex = offset;
    const match = pattern.exec(source);
    if (!match) throw new Error('Niedozwolony znak w formule.');
    const token = match[1];
    const upper = token.toUpperCase();
    tokens.push(reserved.has(upper) ? upper : token);
    offset = pattern.lastIndex;
    if (tokens.length > 2048) throw new Error('Zbyt wiele tokenów.');
  }
  let index = 0;
  const allowed = new Set(variables);

  function parse(min = 1, depth = 0): Eval {
    if (depth > 64) throw new Error('Formuła jest zbyt zagnieżdżona.');
    const token = tokens[index++];
    let left: Eval;
    if (token === '!' || token === 'NOT') {
      const inner = parse(6, depth + 1);
      left = (v) => !inner(v);
    } else if (token === '(') {
      left = parse(1, depth + 1);
      if (tokens[index++] !== ')') throw new Error('Brak nawiasu zamykającego.');
    } else if (token === 'TRUE' || token === 'FALSE') {
      left = () => token === 'TRUE';
    } else if (token && allowed.has(token)) {
      left = (v) => v[token];
    } else {
      throw new Error('Nieznany lub brakujący symbol: ' + (token ?? 'koniec'));
    }

    while (index < tokens.length) {
      const op = tokens[index];
      const p = operators.has(op) ? precedence[op] : undefined;
      if (p === undefined || p < min) break;
      index++;
      const l = left;
      const r = parse(op === '=>' ? p : p + 1, depth + 1);
      left =
        op === 'AND'
          ? (v) => l(v) && r(v)
          : op === 'OR'
            ? (v) => l(v) || r(v)
            : op === 'XOR'
              ? (v) => l(v) !== r(v)
              : op === '=>'
                ? (v) => !l(v) || r(v)
                : (v) => l(v) === r(v);
    }
    return left;
  }

  const evaluate = parse();
  if (index !== tokens.length) throw new Error('Nieprawidłowa końcówka formuły.');
  return evaluate;
}

const signature = (bits: boolean[]): string => bits.map((b) => (b ? '1' : '0')).join('');

const dnf = (worlds: Values[], bits: boolean[], variables: string[]): string => {
  if (bits.every(Boolean)) return 'TRUE';
  if (!bits.some(Boolean)) return 'FALSE';
  return worlds
    .filter((_, i) => bits[i])
    .map((v) => '(' + variables.map((p) => (v[p] ? p : '!' + p)).join(' AND ') + ')')
    .join(' OR ');
};

export function discoverDualSphere(input: unknown = {}): DualSphereResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Oczekiwano obiektu JSON.');
  }
  const raw = input as Record<string, unknown>;
  if (Object.keys(raw).some((k) => !['variables', 'clauses', 'left', 'right'].includes(k))) {
    throw new Error('Dozwolone pola: variables, clauses, left, right.');
  }
  for (const key of ['left', 'right']) {
    if (
      raw[key] !== undefined &&
      (typeof raw[key] !== 'string' || !(raw[key] as string).trim())
    ) {
      throw new Error('Strona ' + key + ' musi być niepustym tekstem.');
    }
  }

  const base = discoverSphericalRelations({
    ...(raw.variables === undefined ? {} : { variables: raw.variables }),
    ...(raw.clauses === undefined ? {} : { clauses: raw.clauses }),
  });
  const variables = base.assumptions.variables;
  if (variables.some((v) => reserved.has(v.toUpperCase()))) {
    throw new Error('Symbol nie może być nazwą operatora logicznego.');
  }

  const worlds = base.worlds;
  const values = worlds.map((w) => w.values);
  const admissible = worlds.map((w) => w.admissible);
  const givenLeft = raw.left as string | undefined;
  const givenRight = raw.right as string | undefined;
  const anchorSide: 'left' | 'right' =
    givenLeft !== undefined || givenRight === undefined ? 'left' : 'right';
  const anchor =
    givenLeft ??
    givenRight ??
    (variables.length > 1 ? variables[0] + ' => ' + variables[1] : variables[0]);

  const anchorBits = values.map(compile(anchor, variables));
  const canonical = dnf(values, anchorBits, variables);
  const allSig = signature(anchorBits);
  const constrainedSig = signature(anchorBits.filter((_, i) => admissible[i]));
  const candidates = [...new Set([...base.hypotheses.map((h) => h.expression), canonical])];

  const alternatives: DualSphereAlternative[] = candidates
    .filter((s) => shape(s) !== shape(anchor))
    .map((expression) => {
      const bits = values.map(compile(expression, variables));
      const exact = signature(bits) === allSig;
      const constrained =
        base.admissibleWorlds > 0 &&
        signature(bits.filter((_, i) => admissible[i])) === constrainedSig;
      return {
        expression,
        scope: exact ? ('GLOBAL' as const) : constrained ? ('CONDITIONAL' as const) : ('DIFFERENT' as const),
      };
    })
    .filter((c): c is DualSphereAlternative => c.scope !== 'DIFFERENT')
    .sort(
      (a, b) =>
        Number(b.scope === 'GLOBAL') - Number(a.scope === 'GLOBAL') ||
        a.expression.length - b.expression.length ||
        a.expression.localeCompare(b.expression)
    );

  const generated = alternatives.find((c) => c.scope === 'GLOBAL')?.expression ?? canonical;
  const left = givenLeft ?? (anchorSide === 'right' ? generated : anchor);
  const right = givenRight ?? (anchorSide === 'left' ? generated : anchor);
  const leftBits = values.map(compile(left, variables));
  const rightBits = values.map(compile(right, variables));
  const sphere: DualSphereWorld[] = worlds.map((w, i) => ({
    ...w,
    left: leftBits[i],
    right: rightBits[i],
    match: leftBits[i] === rightBits[i],
  }));

  const sectors: DualSphereSectors = { TT: 0, TF: 0, FT: 0, FF: 0 };
  const admittedSectors: DualSphereSectors = { TT: 0, TF: 0, FT: 0, FF: 0 };
  for (const w of sphere) {
    const key = ((w.left ? 'T' : 'F') + (w.right ? 'T' : 'F')) as keyof DualSphereSectors;
    sectors[key]++;
    if (w.admissible) admittedSectors[key]++;
  }

  const counterexamples = sphere.filter((w) => w.admissible && !w.match);
  const globalCounterexamples = sphere.filter((w) => !w.match);
  const verdict: 'EQUIVALENT' | 'DIFFERENT' | 'CONFLICT' =
    base.admissibleWorlds === 0
      ? 'CONFLICT'
      : counterexamples.length
        ? 'DIFFERENT'
        : 'EQUIVALENT';

  return {
    ok: verdict !== 'CONFLICT',
    engine: 'ARS-360 DUAL SPHERE',
    anchorSide,
    assumptions: base.assumptions,
    left,
    right,
    synthesizedSide: givenLeft && givenRight ? null : anchorSide === 'left' ? 'right' : 'left',
    canonicalEquivalent: canonical,
    alternatives,
    fullSphere: {
      total: base.totalWorlds,
      admissible: base.admissibleWorlds,
      sectors,
      admittedSectors,
      worlds: sphere,
    },
    signatures: {
      left: signature(leftBits),
      right: signature(rightBits),
    },
    verdict,
    globalEquivalent: globalCounterexamples.length === 0,
    counterexamples,
    globalCounterexamples,
    empiricalFactsDiscovered: 0,
    limitation:
      'Całość oznacza wszystkie 2^n interpretacji zadeklarowanych symboli. Lista równoważnych formuł jest ograniczona do generowanych wzorców i pełnej DNF; nie jest listą wszystkich nieskończenie wielu zapisów. Równoważność warunkowa nie oznacza globalnej.',
  };
}

export function formatDualSphere(input: unknown = {}): string {
  const r = discoverDualSphere(input);
  const s = r.fullSphere.admittedSectors;
  return [
    '### ARS-360 · Dual Sphere',
    '**Lewa strona:** ' + r.left,
    '**Prawa strona:** ' + r.right,
    'Werdykt: **' +
      r.verdict +
      '** | Globalna równoważność: ' +
      (r.globalEquivalent ? 'TAK' : 'NIE'),
    'Cała sfera: ' + r.fullSphere.total + ' modeli, dopuszczalne: ' + r.fullSphere.admissible,
    'Sektory dopuszczalne: TT=' + s.TT + ', TF=' + s.TF + ', FT=' + s.FT + ', FF=' + s.FF,
    'Sygnatury globalne: ' + r.signatures.left + ' / ' + r.signatures.right,
    'Równoważności: ' +
      (r.alternatives.map((a) => a.expression + ' [' + a.scope + ']').join('; ') ||
        'brak innych wzorców'),
    'Kanoniczna postać DNF: ' + r.canonicalEquivalent,
    'Kontrprzykład: ' +
      (r.counterexamples.length
        ? JSON.stringify(r.counterexamples[0].values)
        : 'brak w dopuszczalnych modelach'),
    r.limitation,
  ].join('\n\n');
}

export function tryDualSphereCommand(text: string): string | null {
  const match = /^(?:\/?ars\s+(?:dual|dwie-strony)|\/dual)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return null;
  try {
    return formatDualSphere(parseDiscoveryInputJson(match[1] ?? ''));
  } catch (error) {
    return '**ARS-360 Dual:** ' + (error instanceof Error ? error.message : 'Nieprawidłowe dane.');
  }
}
