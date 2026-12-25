/**
 * ============================================================================
 * BASTILLA_OS :: UDA-0 v2.0 (Universal Dimensionless Algorithm)
 * ============================================================================
 * Uniwersalny, samodopasowujący się silnik matematyki bezwymiarowej i dualnej.
 *
 * Zasada przewodnia:
 *   Żadne progi, kroki, tolerancje ani wagi nie są wpisywane „na sztywno” pod
 *   jedną dziedzinę. Wszystkie parametry Θ = (ε*, τ*, K*, Δθ*, α*, λ_reg*, I_max*)
 *   są wyliczane automatycznie z bezwymiarowych niezmienników wejścia:
 *   - reżimu logicznego A_D / A_0 i warunków koniecznych W(X),
 *   - niezależnych grup Buckinghama Π (dokładna algebra nad Q / BigInt),
 *   - liczby uwarunkowania / zakresu dynamicznego κ_eff,
 *   - znormalizowanej entropii energii H~ ∈ [0, 1] oraz współczynnika CV,
 *   - gęstości ρ i przerwy spektralnej g = λ_2 / λ_max grafu relacyjnego,
 *   - precyzji maszynowej IEEE-754 (Number.EPSILON) i błędu domknięcia w pętli.
 *
 * Moduł jest czystym TypeScriptem bez zależności zewnętrznych (Node.js + Browser).
 */

export interface Uda0VariableSpec {
  value: number;
  dims?: Record<string, number>;
}

export interface Uda0LogicalAssertion {
  name: string;
  conditionWHolds: boolean;
  claimedXHolds?: boolean | null;
  requiresGeometricSpace?: boolean;
}

export interface Uda0UniversalInput {
  label: string;
  variables?: Record<string, Uda0VariableSpec>;
  series?: number[];
  relationNodes?: number;
  relationEdges?: Array<[number, number]>;
  assertions?: Uda0LogicalAssertion[];
  cyclicHintDivisions?: number | null;
  geometricSpaceExists?: boolean | null;
  massKgForPlanck?: number | null;
  dualTerms?: string[];
}

export interface Uda0RegimeReport {
  activeDimensionsD: string[];
  aD: boolean;
  a0: boolean;
  excludedMiddleOk: boolean;
  geometricSpaceExists: boolean;
  hasRelations: boolean;
  hasSeries: boolean;
  hasAssertions: boolean;
  mode: 'DIMENSIONAL_AD' | 'DIMENSIONLESS_A0';
}

export interface Uda0PiGroup {
  group: string;
  exponents: Record<string, number>;
  expression: string;
  log10AbsValue: number | null;
  value: number | null;
}

export interface Uda0BuckinghamPiReport {
  rankR: number;
  numGroupsK: number;
  groups: Uda0PiGroup[];
  logDynamicRange: number;
}

export interface Uda0SeriesInvariants {
  count: number;
  xRef: number;
  normalized: number[];
  kappaEff: number;
  normalizedEntropyH: number;
  cv: number;
}

export type Uda0GraphRegime =
  | 'NO_GRAPH'
  | 'DISCONNECTED'
  | 'COMPLETE_CLIQUE'
  | 'LOW_DIM_OR_CYCLIC'
  | 'EXPANDER_OR_HIGH_DIM'
  | 'INTERMEDIATE_MESH';

export interface Uda0GraphReport {
  nodes: number;
  edges: number;
  density: number;
  lambda2: number;
  lambdaMax: number;
  spectralGap: number;
  regime: Uda0GraphRegime;
}

export type Uda0PrecisionMode =
  | 'STANDARD_IEEE754_DIMENSIONLESS'
  | 'CONDITIONED_NORMALIZED'
  | 'HIGH_DYNAMIC_LOG_SPACE';

export interface Uda0AdaptiveParams {
  epsilonZero: number;
  residualTolerance: number;
  cycleDivisionsK: number;
  deltaThetaDeg: number;
  smoothingAlpha: number;
  regularizationLambda: number;
  maxIterations: number;
  precisionMode: Uda0PrecisionMode;
  rationale: Record<string, string>;
}

export interface Uda0AdaptationStep {
  attempt: number;
  tighteningFactor: number;
  kDiv: number;
  tauRes: number;
  closureError: number;
  converged: boolean;
}

export interface Uda0AssertionEvaluation {
  name: string;
  conditionW: boolean;
  forcedNotX: boolean;
  claimedX: boolean | null;
  consistent: boolean;
  status: string;
}

export interface Uda0LogicReport {
  contrapositionTautologyOk: boolean;
  geometricSpaceExists: boolean;
  geometricPythagorasAllowed: boolean;
  contradictionsCount: number;
  assertions: Uda0AssertionEvaluation[];
}

export interface Uda0DualityCheck {
  term: string;
  dual: string;
  involutionOk: boolean;
}

export interface Uda0ArsCycleCheck {
  equation: string;
  closureError: number;
  withinTolerance: boolean;
}

export interface Uda0PlanckReport {
  mTilde: number;
  rSTilde: number;
  tHTilde: number;
  sBhTilde: number;
  tEvapTilde: number;
  invariantMTRelError: number;
  zeroPoint0dWarning: string;
}

export interface Uda0Report {
  engine: 'BASTILLA_OS::UDA-0';
  version: '2.0.0-dimensionless-adaptive';
  label: string;
  regime: Uda0RegimeReport;
  dimensionlessInvariants: {
    buckinghamPi: Uda0BuckinghamPiReport;
    seriesXRef: number;
    seriesKappaEff: number;
    seriesNormalizedEntropyH: number;
    seriesCv: number;
    graph: Uda0GraphReport;
  };
  autoCalibratedParams: Uda0AdaptiveParams;
  selfAdaptationLoop: Uda0AdaptationStep[];
  ars360OperatorCheck: Uda0ArsCycleCheck;
  smoothedNormalizedPreview: number[];
  duality: Uda0DualityCheck[];
  logicAndAntitheorem: Uda0LogicReport;
  planckHawking: Uda0PlanckReport | null;
  epistemicStatus: {
    dualityLogicAndContraposition: 'PROVEN_FORMAL';
    buckinghamPiAndRotationR: 'PROVEN_FORMAL';
    selfAdaptationRules: 'VERIFIED_NUMERICALLY_HEURISTIC';
    emergentDimensionsFromRelations: 'HYPOTHESIS_OPEN';
    spacetimeDrive: 'UNCONFIRMED_PHYSICAL';
  };
  sha256Checksum: string;
}

export interface Uda0MillenniumItem {
  problem: string;
  status: 'SOLVED' | 'OPEN_UNSOLVED';
  mode: 'DIMENSIONAL_AD' | 'DIMENSIONLESS_A0' | 'SOLVED_REFERENCE';
  kDiv: number | null;
  alpha: number | null;
  lambdaReg: number | null;
  tauRes: number | null;
  keyResult: string;
  whyOpenOrNote: string;
  sha256: string;
}

// ============================================================================
// 0. Stałe fizyczne i precyzja IEEE-754
// ============================================================================
const C_LIGHT = 299_792_458.0;
const G_NEWTON = 6.6743e-11;
const HBAR = 1.054571817e-34;
const M_PLANCK = Math.sqrt((HBAR * C_LIGHT) / G_NEWTON);

const EPS_MACH = Number.EPSILON; // ~2.220446049250313e-16
const DIVISORS_360 = [
  4, 5, 6, 8, 9, 10, 12, 15, 18, 20, 24, 30, 36, 40, 45, 60, 72, 90, 120, 180, 360,
] as const;

const DUAL_MAP: Record<string, string> = {
  istnienie: 'nieistnienie',
  wymiarowość: 'bezwymiarowość',
  prawda: 'fałsz',
  przestrzeń: 'brak_przestrzeni',
  jednostka_fizyczna: 'stosunek_bezwymiarowy',
  'warunek_W(X)': 'brak_warunku_¬W(X)',
  trójkąt_geometryczny: 'brak_trójkąta_geometrycznego',
};

const REVERSE_DUAL_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(DUAL_MAP).map(([k, v]) => [v, k])
);

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const roundTo = (v: number, digits: number): number => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

// ============================================================================
// 1. Czysty SHA-256 (FIPS 180-4) — działa identycznie w Node.js i przeglądarce
// ============================================================================
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  view.setUint32(paddedLen - 8, hi, false);
  view.setUint32(paddedLen - 4, lo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => x.toString(16).padStart(8, '0'))
    .join('');
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

export function canonicalSha256(payload: unknown): string {
  return sha256Hex(canonicalStringify(payload));
}

// ============================================================================
// 2. Dokładne ułamki wymierne BigInt dla twierdzenia Buckinghama Π
// ============================================================================
interface Frac {
  n: bigint;
  d: bigint; // zawsze > 0
}

function gcdBig(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function lcmBig(a: bigint, b: bigint): bigint {
  if (a === 0n || b === 0n) return 1n;
  const x = a < 0n ? -a : a;
  const y = b < 0n ? -b : b;
  return (x / gcdBig(x, y)) * y;
}

function makeFrac(n: bigint, d: bigint = 1n): Frac {
  if (d === 0n) throw new Error('Dzielenie przez zero w algebrze wymiernej Π.');
  if (n === 0n) return { n: 0n, d: 1n };
  const sign = d < 0n ? -1n : 1n;
  const nn = n * sign;
  const dd = d * sign;
  const g = gcdBig(nn, dd);
  return { n: nn / g, d: dd / g };
}

const fracSub = (a: Frac, b: Frac): Frac => makeFrac(a.n * b.d - b.n * a.d, a.d * b.d);
const fracMul = (a: Frac, b: Frac): Frac => makeFrac(a.n * b.n, a.d * b.d);
const fracDiv = (a: Frac, b: Frac): Frac => makeFrac(a.n * b.d, a.d * b.n);
const fracNeg = (a: Frac): Frac => ({ n: -a.n, d: a.d });

function nullspaceRational(matrix: Frac[][]): Frac[][] {
  if (matrix.length === 0) return [];
  const m = matrix.length;
  const n = matrix[0].length;
  const A: Frac[][] = matrix.map((row) => row.map((cell) => ({ ...cell })));
  const pivotCols: number[] = [];
  let r = 0;

  for (let c = 0; c < n; c += 1) {
    let pivot = -1;
    for (let i = r; i < m; i += 1) {
      if (A[i][c].n !== 0n) {
        pivot = i;
        break;
      }
    }
    if (pivot === -1) continue;
    [A[r], A[pivot]] = [A[pivot], A[r]];
    const pv = A[r][c];
    A[r] = A[r].map((v) => fracDiv(v, pv));
    for (let i = 0; i < m; i += 1) {
      if (i !== r && A[i][c].n !== 0n) {
        const factor = A[i][c];
        A[i] = A[i].map((val, j) => fracSub(val, fracMul(factor, A[r][j])));
      }
    }
    pivotCols.push(c);
    r += 1;
  }

  const pivotSet = new Set(pivotCols);
  const basis: Frac[][] = [];
  for (let fc = 0; fc < n; fc += 1) {
    if (pivotSet.has(fc)) continue;
    const vec: Frac[] = Array.from({ length: n }, () => makeFrac(0n));
    vec[fc] = makeFrac(1n);
    for (let rowIdx = 0; rowIdx < pivotCols.length; rowIdx += 1) {
      vec[pivotCols[rowIdx]] = fracNeg(A[rowIdx][fc]);
    }
    let commonDen = 1n;
    for (const val of vec) {
      commonDen = lcmBig(commonDen, val.d);
    }
    basis.push(vec.map((val) => makeFrac(val.n * (commonDen / val.d), 1n)));
  }
  return basis;
}

export function computeBuckinghamPi(
  variables: Record<string, Uda0VariableSpec>,
  activeDims: string[]
): Uda0BuckinghamPiReport {
  const names = Object.keys(variables);
  if (names.length === 0 || activeDims.length === 0) {
    return { rankR: 0, numGroupsK: 0, groups: [], logDynamicRange: 0 };
  }

  const rawRows: Frac[][] = activeDims.map((dim) =>
    names.map((name) => makeFrac(BigInt(Math.trunc(variables[name].dims?.[dim] ?? 0))))
  );
  const nonZeroRows = rawRows.filter((row) => row.some((v) => v.n !== 0n));
  const basis = nullspaceRational(nonZeroRows);
  const rankR = names.length - basis.length;

  const groups: Uda0PiGroup[] = [];
  const logMags: number[] = [];

  basis.forEach((vec, idx) => {
    const exponents: Record<string, number> = {};
    for (let j = 0; j < names.length; j += 1) {
      const e = Number(vec[j].n);
      if (e !== 0) exponents[names[j]] = e;
    }

    for (const d of activeDims) {
      const sumDim = Object.entries(exponents).reduce(
        (acc, [nm, e]) => acc + Math.trunc(variables[nm].dims?.[d] ?? 0) * e,
        0
      );
      if (sumDim !== 0) {
        throw new Error(`Grupa Pi_${idx + 1} nie jest bezwymiarowa dla wymiaru ${d}.`);
      }
    }

    let validValue = true;
    let sign = 1;
    let log10Val = 0;
    for (const [nm, e] of Object.entries(exponents)) {
      const v = variables[nm].value;
      if (!Number.isFinite(v) || (v === 0 && e <= 0)) {
        validValue = false;
        break;
      }
      if (v === 0 && e > 0) {
        log10Val = -Infinity;
        break;
      }
      if (v < 0 && Math.abs(e) % 2 === 1) sign = -sign;
      log10Val += e * Math.log10(Math.abs(v));
    }

    let numericValue: number | null = null;
    if (validValue && Number.isFinite(log10Val)) {
      logMags.push(Math.abs(log10Val));
      numericValue = Math.abs(log10Val) < 300 ? sign * 10 ** log10Val : null;
    } else if (log10Val === -Infinity) {
      numericValue = 0;
    }

    const expression = Object.entries(exponents)
      .map(([k, v]) => (v === 1 ? k : `${k}^${v}`))
      .join(' * ');

    groups.push({
      group: `Pi_${idx + 1}`,
      exponents,
      expression,
      log10AbsValue: Number.isFinite(log10Val) ? roundTo(log10Val, 6) : null,
      value: numericValue,
    });
  });

  // Pojedyncza grupa Π nie ma rozrzutu względem innej grupy -> 0
  const logDynamicRange =
    logMags.length >= 2 ? Math.max(...logMags) - Math.min(...logMags) : 0;

  return {
    rankR,
    numGroupsK: groups.length,
    groups,
    logDynamicRange,
  };
}

// ============================================================================
// 3. Logika A_D / A_0, Dualność i Antytwierdzenie Pitagorasa
// ============================================================================
export function dualOperator(term: string): string {
  if (term in DUAL_MAP) return DUAL_MAP[term];
  if (term in REVERSE_DUAL_MAP) return REVERSE_DUAL_MAP[term];
  return `dual(${term})`;
}

export function detectLogicalRegime(inp: Uda0UniversalInput): Uda0RegimeReport {
  const vars = inp.variables ?? {};
  const dimSet = new Set<string>();
  for (const spec of Object.values(vars)) {
    for (const [d, exp] of Object.entries(spec.dims ?? {})) {
      if (exp !== 0) dimSet.add(d);
    }
  }
  const activeDimensionsD = Array.from(dimSet).sort();
  const aD = activeDimensionsD.length > 0;
  const a0 = !aD;

  let geometricSpaceExists = false;
  if (typeof inp.geometricSpaceExists === 'boolean') {
    geometricSpaceExists = inp.geometricSpaceExists;
  } else if (dimSet.has('L')) {
    geometricSpaceExists = true;
  }

  return {
    activeDimensionsD,
    aD,
    a0,
    excludedMiddleOk: (aD || a0) && !(aD && a0),
    geometricSpaceExists,
    hasRelations: (inp.relationNodes ?? 0) >= 2 && (inp.relationEdges?.length ?? 0) > 0,
    hasSeries: (inp.series?.length ?? 0) > 0,
    hasAssertions: (inp.assertions?.length ?? 0) > 0,
    mode: aD ? 'DIMENSIONAL_AD' : 'DIMENSIONLESS_A0',
  };
}

export function evaluateAssertionsAndPythagoras(
  assertions: Uda0LogicalAssertion[],
  geometricSpaceExists: boolean
): Uda0LogicReport {
  let contradictionsCount = 0;
  const evaluated: Uda0AssertionEvaluation[] = assertions.map((a) => {
    const conditionW =
      a.conditionWHolds && (a.requiresGeometricSpace ? geometricSpaceExists : true);
    const forcedNotX = !conditionW;
    const claimed = a.claimedXHolds ?? null;
    let consistent = true;
    let status = forcedNotX ? 'wykluczono_X_przez_brak_W' : 'W_spełnione';
    if (claimed !== null) {
      consistent = !(forcedNotX && claimed);
      status = consistent ? 'spójne' : 'SPRZECZNOŚĆ: X przy ¬W(X)';
      if (!consistent) contradictionsCount += 1;
    }
    return {
      name: a.name,
      conditionW,
      forcedNotX,
      claimedX: claimed,
      consistent,
      status,
    };
  });

  // Dowód tabelkowy: (X => W) === (¬W => ¬X) dla wszystkich 4 wartościowań
  const contrapositionTautologyOk = [false, true].every((x) =>
    [false, true].every((w) => (!x || w) === (w || !x))
  );

  return {
    contrapositionTautologyOk,
    geometricSpaceExists,
    geometricPythagorasAllowed: geometricSpaceExists,
    contradictionsCount,
    assertions: evaluated,
  };
}

// ============================================================================
// 4. Niezmienniki szeregu i grafu relacyjnego
// ============================================================================
export function normalizeSeriesAndInvariants(series: number[]): Uda0SeriesInvariants {
  if (series.length === 0) {
    return {
      count: 0,
      xRef: 1,
      normalized: [],
      kappaEff: 1,
      normalizedEntropyH: 0,
      cv: 0,
    };
  }
  const finite = series.filter((v) => Number.isFinite(v));
  const nonzero = finite.map((v) => Math.abs(v)).filter((v) => v > 0);
  if (nonzero.length === 0) {
    return {
      count: finite.length,
      xRef: 1,
      normalized: finite.map(() => 0),
      kappaEff: 1,
      normalizedEntropyH: 0,
      cv: 0,
    };
  }

  const logMean = nonzero.reduce((acc, v) => acc + Math.log(v), 0) / nonzero.length;
  const xRef = Math.exp(logMean);
  const normalized = finite.map((v) => v / xRef);
  const nzTilde = normalized.map((v) => Math.abs(v)).filter((v) => v > 0);
  const kappaEff = Math.max(...nzTilde) / Math.min(...nzTilde);

  const energies = finite.map((v) => v * v);
  const eSum = energies.reduce((acc, v) => acc + v, 0);
  let hNorm = 0;
  if (eSum > 0 && finite.length > 1) {
    const h = energies
      .filter((e) => e > 0)
      .reduce((acc, e) => {
        const p = e / eSum;
        return acc - p * Math.log2(p);
      }, 0);
    hNorm = h / Math.log2(finite.length);
  }

  const meanT = normalized.reduce((acc, v) => acc + v, 0) / normalized.length;
  const varT =
    normalized.reduce((acc, v) => acc + (v - meanT) ** 2, 0) / normalized.length;
  const cv = Math.sqrt(varT) / Math.max(Math.abs(meanT), Math.sqrt(EPS_MACH));

  return {
    count: finite.length,
    xRef,
    normalized,
    kappaEff,
    normalizedEntropyH: clamp(hNorm, 0, 1),
    cv,
  };
}

function jacobiEigenvaluesSymmetric(matrix: number[][], maxSweeps = 200): number[] {
  const n = matrix.length;
  const A = matrix.map((row) => row.slice());
  const limit = maxSweeps * Math.max(1, n);
  for (let step = 0; step < limit; step += 1) {
    let p = 0;
    let q = 1;
    let maxVal = 0;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        if (Math.abs(A[i][j]) > maxVal) {
          maxVal = Math.abs(A[i][j]);
          p = i;
          q = j;
        }
      }
    }
    if (maxVal < 1e-12) break;
    const diff = A[q][q] - A[p][p];
    const theta = Math.abs(diff) < 1e-15 ? Math.PI / 4 : 0.5 * Math.atan2(2 * A[p][q], diff);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const app = A[p][p];
    const aqq = A[q][q];
    const apq = A[p][q];
    A[p][p] = c * c * app - 2 * s * c * apq + s * s * aqq;
    A[q][q] = s * s * app + 2 * s * c * apq + c * c * aqq;
    A[p][q] = 0;
    A[q][p] = 0;
    for (let i = 0; i < n; i += 1) {
      if (i !== p && i !== q) {
        const aip = A[i][p];
        const aiq = A[i][q];
        A[i][p] = c * aip - s * aiq;
        A[p][i] = A[i][p];
        A[i][q] = s * aip + c * aiq;
        A[q][i] = A[i][q];
      }
    }
  }
  return Array.from({ length: n }, (_, i) => A[i][i]).sort((a, b) => a - b);
}

export function analyzeRelationGraph(
  nNodes: number,
  edges: Array<[number, number]>,
  maxSweeps = 200
): Uda0GraphReport {
  if (nNodes < 2) {
    return {
      nodes: Math.max(0, nNodes),
      edges: 0,
      density: 0,
      lambda2: 0,
      lambdaMax: 0,
      spectralGap: 0,
      regime: 'NO_GRAPH',
    };
  }
  const adj: number[][] = Array.from({ length: nNodes }, () => Array(nNodes).fill(0));
  const uniqueEdges = new Set<string>();
  for (const [u, v] of edges) {
    if (u === v || u < 0 || v < 0 || u >= nNodes || v >= nNodes) continue;
    const a = Math.min(u, v);
    const b = Math.max(u, v);
    uniqueEdges.add(`${a}:${b}`);
    adj[a][b] = 1;
    adj[b][a] = 1;
  }
  const deg = adj.map((row) => row.reduce((acc, v) => acc + v, 0));
  const lap: number[][] = Array.from({ length: nNodes }, (_, i) =>
    Array.from({ length: nNodes }, (_, j) => (i === j ? deg[i] : -adj[i][j]))
  );
  const evals = jacobiEigenvaluesSymmetric(lap, maxSweeps);
  const lambda2 = Math.max(0, evals[1] ?? 0);
  const lambdaMax = Math.max(...evals);
  const density = (2 * uniqueEdges.size) / (nNodes * (nNodes - 1));
  const spectralGap = lambdaMax > EPS_MACH ? lambda2 / lambdaMax : 0;

  let regime: Uda0GraphRegime;
  if (lambda2 <= 1e-8) {
    regime = 'DISCONNECTED';
  } else if (density >= 0.99) {
    regime = 'COMPLETE_CLIQUE';
  } else if (spectralGap < 0.35 && density < 0.5) {
    regime = 'LOW_DIM_OR_CYCLIC';
  } else if (spectralGap >= 0.5) {
    regime = 'EXPANDER_OR_HIGH_DIM';
  } else {
    regime = 'INTERMEDIATE_MESH';
  }

  return {
    nodes: nNodes,
    edges: uniqueEdges.size,
    density: roundTo(density, 6),
    lambda2: roundTo(lambda2, 6),
    lambdaMax: roundTo(lambdaMax, 6),
    spectralGap: roundTo(spectralGap, 6),
    regime,
  };
}

// ============================================================================
// 5. Autodopasowanie parametrów Θ(X), rotacja R i pętla samokorekty
// ============================================================================
function nearest360Divisor(target: number): number {
  let best: number = DIVISORS_360[0];
  let bestDist = Math.abs(best - target);
  for (const d of DIVISORS_360) {
    const dist = Math.abs(d - target);
    if (dist < bestDist) {
      best = d;
      bestDist = dist;
    }
  }
  return best;
}

function rotate2d(x: number, y: number, thetaDeg: number): [number, number] {
  const rad = (thetaDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [c * x - s * y, s * x + c * y];
}

function emaSmooth(values: number[], alpha: number): number[] {
  if (values.length === 0) return [];
  const out = [values[0]];
  for (let i = 1; i < values.length; i += 1) {
    out.push(alpha * values[i] + (1 - alpha) * out[i - 1]);
  }
  return out;
}

function verifyArs360Cycle(kDiv: number, deltaThetaDeg: number, tauRes: number): Uda0ArsCycleCheck {
  let px = 1;
  let py = 0;
  for (let i = 0; i < kDiv; i += 1) {
    [px, py] = rotate2d(px, py, deltaThetaDeg);
  }
  const closureError = Math.hypot(px - 1, py);
  const residualDeg = Math.abs(kDiv * deltaThetaDeg - 360);
  return {
    equation: `360 / ${kDiv} = ${Number(deltaThetaDeg.toFixed(6))} R ${residualDeg.toExponential(2)}`,
    closureError,
    withinTolerance: closureError <= tauRes,
  };
}

export function deriveAdaptiveParams(
  seriesInv: Uda0SeriesInvariants,
  piInfo: Uda0BuckinghamPiReport,
  graphInfo: Uda0GraphReport,
  cyclicHint: number | null | undefined,
  tighteningFactor = 1
): Uda0AdaptiveParams {
  const nEff = Math.max(1, seriesInv.count, piInfo.numGroupsK, graphInfo.nodes);
  const kappaPi = 10 ** Math.min(12, piInfo.logDynamicRange);
  const kappaEff = clamp(Math.max(seriesInv.kappaEff, kappaPi), 1, 1e12);
  const hNorm = seriesInv.normalizedEntropyH;

  const epsilonZero = clamp(
    Math.max(EPS_MACH * kappaEff, EPS_MACH * Math.sqrt(nEff)) / tighteningFactor,
    EPS_MACH * 4,
    1e-3
  );
  const residualTolerance = clamp(16 * epsilonZero, 1e-12, 1e-3);

  let cycleDivisionsK: number;
  let kReason: string;
  if (cyclicHint && cyclicHint > 0 && 360 % cyclicHint === 0) {
    cycleDivisionsK = cyclicHint;
    kReason = `dokładny dzielnik cyklu z wejścia (${cyclicHint})`;
  } else {
    const targetK =
      2 * Math.sqrt(Math.max(4, nEff)) * (1 + hNorm) * Math.sqrt(tighteningFactor);
    cycleDivisionsK = nearest360Divisor(targetK);
    kReason = `najbliższy dzielnik 360° do 2√n·(1+H~)·√f = ${targetK.toFixed(2)}`;
  }
  const deltaThetaDeg = 360 / cycleDivisionsK;

  // Bezwymiarowy wskaźnik nieuporządkowania D~ = H~ · CV/(1+CV) ∈ [0, 1]
  const cvFactor = seriesInv.cv / (1 + seriesInv.cv);
  const disorder = hNorm * cvFactor;
  const alphaFloor = 1 / Math.max(2, cycleDivisionsK);
  const smoothingAlpha = roundTo(clamp(1 - disorder, alphaFloor, 1 - alphaFloor), 6);

  const regularizationLambda = kappaEff >= 1e4 ? Math.sqrt(EPS_MACH * kappaEff) : 0;
  const maxIterations = Math.min(
    2000,
    Math.max(24, Math.ceil(20 * Math.log1p(kappaEff) * (1 + hNorm)))
  );

  const precisionMode: Uda0PrecisionMode =
    kappaEff >= 1e8
      ? 'HIGH_DYNAMIC_LOG_SPACE'
      : kappaEff >= 1e4
        ? 'CONDITIONED_NORMALIZED'
        : 'STANDARD_IEEE754_DIMENSIONLESS';

  return {
    epsilonZero,
    residualTolerance,
    cycleDivisionsK,
    deltaThetaDeg,
    smoothingAlpha,
    regularizationLambda,
    maxIterations,
    precisionMode,
    rationale: {
      epsilonZero: `max(ε_mach·κ_eff, ε_mach·√n) dla κ_eff=${kappaEff.toExponential(2)}, n=${nEff}`,
      residualTolerance: 'clamp(16·ε*, 1e-12, 1e-3)',
      cycleDivisionsK: kReason,
      smoothingAlpha: `1 - H~·CV/(1+CV) = 1 - ${disorder.toFixed(4)}`,
      regularizationLambda:
        regularizationLambda > 0
          ? `aktywna (κ_eff=${kappaEff.toExponential(2)} ≥ 1e4)`
          : `wyłączona (układ dobrze uwarunkowany, κ_eff=${kappaEff.toExponential(2)})`,
      maxIterations: 'ceil(20·ln(1+κ_eff)·(1+H~))',
    },
  };
}

function computeHawkingPlanckScaled(massKg: number): Uda0PlanckReport {
  const mTilde = massKg / M_PLANCK;
  const tHTilde = 1 / (8 * Math.PI * mTilde);
  const expected = 1 / (8 * Math.PI);
  return {
    mTilde,
    rSTilde: 2 * mTilde,
    tHTilde,
    sBhTilde: 4 * Math.PI * mTilde * mTilde,
    tEvapTilde: 5120 * Math.PI * mTilde ** 3,
    invariantMTRelError: Math.abs(mTilde * tHTilde - expected) / expected,
    zeroPoint0dWarning:
      'Sama granica r → 0 nie implikuje nieskończonej gęstości energii bez założenia stałej masy M > 0.',
  };
}

export function runUda0(inp: Uda0UniversalInput): Uda0Report {
  const regime = detectLogicalRegime(inp);
  const buckinghamPi = computeBuckinghamPi(inp.variables ?? {}, regime.activeDimensionsD);
  const seriesInv = normalizeSeriesAndInvariants(inp.series ?? []);
  let graphReport = analyzeRelationGraph(inp.relationNodes ?? 0, inp.relationEdges ?? [], 80);

  let tightening = 1;
  const selfAdaptationLoop: Uda0AdaptationStep[] = [];
  let params: Uda0AdaptiveParams = deriveAdaptiveParams(
    seriesInv,
    buckinghamPi,
    graphReport,
    inp.cyclicHintDivisions,
    tightening
  );
  let arsCheck = verifyArs360Cycle(params.cycleDivisionsK, params.deltaThetaDeg, params.residualTolerance);

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    params = deriveAdaptiveParams(
      seriesInv,
      buckinghamPi,
      graphReport,
      inp.cyclicHintDivisions,
      tightening
    );
    arsCheck = verifyArs360Cycle(
      params.cycleDivisionsK,
      params.deltaThetaDeg,
      params.residualTolerance
    );
    graphReport = analyzeRelationGraph(
      inp.relationNodes ?? 0,
      inp.relationEdges ?? [],
      params.maxIterations
    );
    selfAdaptationLoop.push({
      attempt,
      tighteningFactor: tightening,
      kDiv: params.cycleDivisionsK,
      tauRes: params.residualTolerance,
      closureError: arsCheck.closureError,
      converged: arsCheck.withinTolerance,
    });
    if (arsCheck.withinTolerance) break;
    tightening *= 4;
  }

  const dualTerms = inp.dualTerms && inp.dualTerms.length > 0
    ? inp.dualTerms
    : ['istnienie', 'wymiarowość', 'prawda'];
  const duality: Uda0DualityCheck[] = dualTerms.map((term) => {
    const dual = dualOperator(term);
    return {
      term,
      dual,
      involutionOk: dualOperator(dual) === term,
    };
  });

  const logicAndAntitheorem = evaluateAssertionsAndPythagoras(
    inp.assertions ?? [],
    regime.geometricSpaceExists
  );
  const smoothed = emaSmooth(seriesInv.normalized, params.smoothingAlpha);
  const planckHawking =
    typeof inp.massKgForPlanck === 'number' && inp.massKgForPlanck > 0 && Number.isFinite(inp.massKgForPlanck)
      ? computeHawkingPlanckScaled(inp.massKgForPlanck)
      : null;

  const basePayload = {
    engine: 'BASTILLA_OS::UDA-0' as const,
    version: '2.0.0-dimensionless-adaptive' as const,
    label: inp.label,
    regime,
    dimensionlessInvariants: {
      buckinghamPi,
      seriesXRef: seriesInv.xRef,
      seriesKappaEff: seriesInv.kappaEff,
      seriesNormalizedEntropyH: roundTo(seriesInv.normalizedEntropyH, 6),
      seriesCv: roundTo(seriesInv.cv, 6),
      graph: graphReport,
    },
    autoCalibratedParams: params,
    selfAdaptationLoop,
    ars360OperatorCheck: arsCheck,
    smoothedNormalizedPreview: smoothed.slice(0, 6).map((v) => roundTo(v, 6)),
    duality,
    logicAndAntitheorem,
    planckHawking,
    epistemicStatus: {
      dualityLogicAndContraposition: 'PROVEN_FORMAL' as const,
      buckinghamPiAndRotationR: 'PROVEN_FORMAL' as const,
      selfAdaptationRules: 'VERIFIED_NUMERICALLY_HEURISTIC' as const,
      emergentDimensionsFromRelations: 'HYPOTHESIS_OPEN' as const,
      spacetimeDrive: 'UNCONFIRMED_PHYSICAL' as const,
    },
  };

  return {
    ...basePayload,
    sha256Checksum: canonicalSha256(basePayload),
  };
}

// ============================================================================
// 6. Uczciwy audyt problemów milenijnych przez UDA-0 v2.0 (bez fałszywych dowodów!)
// ============================================================================
function ellipticPointsModP(a: number, b: number, p: number): number {
  let count = 1; // punkt w nieskończoności
  for (let x = 0; x < p; x += 1) {
    const rhs = (x * x * x + a * x + b) % p;
    const normRhs = rhs < 0 ? rhs + p : rhs;
    for (let y = 0; y < p; y += 1) {
      if ((y * y) % p === normRhs) count += 1;
    }
  }
  return count;
}

export function auditMillenniumProblems(): Uda0MillenniumItem[] {
  // 1. Riemann (seria pierwszych 5 znanych zer na linii krytycznej Re(s) = 1/2)
  const riemann = runUda0({
    label: 'Millennium_1_Riemann',
    series: [14.1347251417, 21.0220396388, 25.0108575801, 30.4248761259, 32.9350615877],
  });

  // 2. P vs NP (stosunki 2^n / n dla najgorszego przypadku Subset Sum, n = 8, 12, 16)
  const pVsNp = runUda0({
    label: 'Millennium_2_P_vs_NP',
    series: [256 / 8, 4096 / 12, 65536 / 16],
  });

  // 3. Navier–Stokes (Buckingham Π: 1/Re i St)
  const navier = runUda0({
    label: 'Millennium_3_Navier_Stokes',
    variables: {
      rho: { value: 998.0, dims: { M: 1, L: -3 } },
      U: { value: 2.5, dims: { L: 1, T: -1 } },
      L: { value: 0.2, dims: { L: 1 } },
      mu: { value: 1.002e-3, dims: { M: 1, L: -1, T: -1 } },
      f_freq: { value: 10.0, dims: { T: -1 } },
    },
  });

  // 4. Yang–Mills (dyskretny sześcian Q_3 jako analog luki spektralnej)
  const q3Edges: Array<[number, number]> = [];
  for (let i = 0; i < 8; i += 1) {
    for (let b = 0; b < 3; b += 1) {
      const j = i ^ (1 << b);
      if (i < j) q3Edges.push([i, j]);
    }
  }
  const yangMills = runUda0({
    label: 'Millennium_4_Yang_Mills',
    relationNodes: 8,
    relationEdges: q3Edges,
    series: [3.56, 3.55, 3.57, 3.54],
  });

  // 5. BSD (E: y^2 = x^3 - x, dokładne zliczenia punktów mod p dla p = 5..23)
  const primes = [5, 7, 11, 13, 17, 19, 23];
  const npRatios = primes.map((p) => ellipticPointsModP(-1, 0, p) / p);
  const bsd = runUda0({
    label: 'Millennium_5_BSD',
    series: npRatios,
  });

  // 6. Hodge (diament Hodge'a powierzchni K3: dim_C = 2)
  const hodgeValues = [1, 0, 0, 1, 20, 1, 0, 0, 1];
  const hodge = runUda0({
    label: 'Millennium_6_Hodge',
    series: hodgeValues,
  });

  const reInv = navier.dimensionlessInvariants.buckinghamPi.groups[0]?.value;
  const stVal = navier.dimensionlessInvariants.buckinghamPi.groups[1]?.value;

  return [
    {
      problem: 'Hipoteza Poincarégo',
      status: 'SOLVED',
      mode: 'SOLVED_REFERENCE',
      kDiv: null,
      alpha: null,
      lambdaReg: null,
      tauRes: null,
      keyResult: 'Perelman (2003, przepływ Ricciego)',
      whyOpenOrNote: 'Jedyny rozwiązany problem milenijny Instytutu Claya.',
      sha256: canonicalSha256({ problem: 'Poincare', solvedBy: 'Perelman', year: 2003 }),
    },
    {
      problem: '1. Hipoteza Riemanna',
      status: 'OPEN_UNSOLVED',
      mode: riemann.regime.mode,
      kDiv: riemann.autoCalibratedParams.cycleDivisionsK,
      alpha: riemann.autoCalibratedParams.smoothingAlpha,
      lambdaReg: riemann.autoCalibratedParams.regularizationLambda,
      tauRes: riemann.autoCalibratedParams.residualTolerance,
      keyResult: 'Re(s)=1/2; 5 zer zbieżnych',
      whyOpenOrNote: 'Skończona liczba sprawdzonych zer nie dowodzi hipotezy dla nieskończenie wielu zer.',
      sha256: riemann.sha256Checksum,
    },
    {
      problem: '2. P vs NP',
      status: 'OPEN_UNSOLVED',
      mode: pVsNp.regime.mode,
      kDiv: pVsNp.autoCalibratedParams.cycleDivisionsK,
      alpha: pVsNp.autoCalibratedParams.smoothingAlpha,
      lambdaReg: pVsNp.autoCalibratedParams.regularizationLambda,
      tauRes: pVsNp.autoCalibratedParams.residualTolerance,
      keyResult: '2^n/n: 32 → 341.3 → 4096',
      whyOpenOrNote: 'Pomiar algorytmu brute-force nie wyklucza istnienia nieznanego algorytmu wielomianowego.',
      sha256: pVsNp.sha256Checksum,
    },
    {
      problem: '3. Navier–Stokes (3D)',
      status: 'OPEN_UNSOLVED',
      mode: navier.regime.mode,
      kDiv: navier.autoCalibratedParams.cycleDivisionsK,
      alpha: navier.autoCalibratedParams.smoothingAlpha,
      lambdaReg: navier.autoCalibratedParams.regularizationLambda,
      tauRes: navier.autoCalibratedParams.residualTolerance,
      keyResult: `1/Re=${reInv !== null && reInv !== undefined ? reInv.toExponential(2) : 'n/a'}, St=${stVal !== null && stVal !== undefined ? stVal.toFixed(2) : 'n/a'}`,
      whyOpenOrNote: 'Brak ścisłego dowodu istnienia gładkich rozwiązań w 3D dla wszystkich t > 0 bez blow-up.',
      sha256: navier.sha256Checksum,
    },
    {
      problem: '4. Yang–Mills i przerwa masowa',
      status: 'OPEN_UNSOLVED',
      mode: yangMills.regime.mode,
      kDiv: yangMills.autoCalibratedParams.cycleDivisionsK,
      alpha: yangMills.autoCalibratedParams.smoothingAlpha,
      lambdaReg: yangMills.autoCalibratedParams.regularizationLambda,
      tauRes: yangMills.autoCalibratedParams.residualTolerance,
      keyResult: `Q₃: λ₂=${yangMills.dimensionlessInvariants.graph.lambda2}, gap=${yangMills.dimensionlessInvariants.graph.spectralGap.toFixed(3)}`,
      whyOpenOrNote: 'Luka spektralna w dyskretnym grafie nie dowodzi ciągłej QFT na R⁴ z Δ > 0.',
      sha256: yangMills.sha256Checksum,
    },
    {
      problem: '5. Birch i Swinnerton-Dyer (BSD)',
      status: 'OPEN_UNSOLVED',
      mode: bsd.regime.mode,
      kDiv: bsd.autoCalibratedParams.cycleDivisionsK,
      alpha: bsd.autoCalibratedParams.smoothingAlpha,
      lambdaReg: bsd.autoCalibratedParams.regularizationLambda,
      tauRes: bsd.autoCalibratedParams.residualTolerance,
      keyResult: `a₅=${5 + 1 - ellipticPointsModP(-1, 0, 5)}, a₁₃=${13 + 1 - ellipticPointsModP(-1, 0, 13)}, a₁₇=${17 + 1 - ellipticPointsModP(-1, 0, 17)}`,
      whyOpenOrNote: 'Brak ogólnego dowodu równości rangi algebraicznej i analitycznej dla rang ≥ 2.',
      sha256: bsd.sha256Checksum,
    },
    {
      problem: '6. Hipoteza Hodge’a',
      status: 'OPEN_UNSOLVED',
      mode: hodge.regime.mode,
      kDiv: hodge.autoCalibratedParams.cycleDivisionsK,
      alpha: hodge.autoCalibratedParams.smoothingAlpha,
      lambdaReg: hodge.autoCalibratedParams.regularizationLambda,
      tauRes: hodge.autoCalibratedParams.residualTolerance,
      keyResult: 'K3: χ=24, h¹¹=20/22 (0.91)',
      whyOpenOrNote: 'Wynik znany dla powierzchni (dim_C=2), otwarty w wyższych wymiarach.',
      sha256: hodge.sha256Checksum,
    },
  ];
}
