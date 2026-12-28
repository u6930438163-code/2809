/**
 * ARS-360 Digital Reasoner, Spherical Sequence Index, Virtual Repeated-Byte File,
 * Media Scale Geometry, and Adaptive Compression Heuristic (TypeScript port of monograph tools).
 * Exact BigInt rational arithmetic — zero binary floating-point rounding drift.
 */

// ---------------------------------------------------------------------------
// 1. Exact BigInt Rational Fraction
// ---------------------------------------------------------------------------

function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

export class ExactFraction {
  readonly num: bigint;
  readonly den: bigint;

  constructor(num: bigint, den: bigint = 1n) {
    if (den === 0n) throw new Error('Dzielenie przez zero.');
    const sign = den < 0n ? -1n : 1n;
    const n = num * sign;
    const d = den * sign;
    const g = gcdBigInt(n, d);
    this.num = n / g;
    this.den = d / g;
  }

  static parse(value: unknown): ExactFraction {
    if (typeof value === 'boolean' || (typeof value !== 'string' && typeof value !== 'number')) {
      throw new Error('Wejścia liczbowe muszą być liczbą całkowitą lub ciągiem dziesiętnym (bez binarnych floatów).');
    }
    if (typeof value === 'number' && !Number.isSafeInteger(value)) {
      throw new Error('Liczba zmiennoprzecinkowa nie jest dozwolona — podaj zapis dziesiętny jako tekst.');
    }
    const str = String(value).trim();
    if (str.length === 0 || str.length > 257 || !/^[0-9]+(?:\.[0-9]+)?$/.test(str)) {
      throw new Error('Oczekiwano ograniczonej nieujemnej notacji dziesiętnej.');
    }
    const dot = str.indexOf('.');
    if (dot === -1) return new ExactFraction(BigInt(str), 1n);
    const fracLen = str.length - dot - 1;
    const combined = BigInt(str.slice(0, dot) + str.slice(dot + 1));
    return new ExactFraction(combined, 10n ** BigInt(fracLen));
  }

  add(o: ExactFraction): ExactFraction {
    return new ExactFraction(this.num * o.den + o.num * this.den, this.den * o.den);
  }
  sub(o: ExactFraction): ExactFraction {
    return new ExactFraction(this.num * o.den - o.num * this.den, this.den * o.den);
  }
  mul(o: ExactFraction): ExactFraction {
    return new ExactFraction(this.num * o.num, this.den * o.den);
  }
  div(o: ExactFraction): ExactFraction {
    if (o.num === 0n) throw new Error('Dzielenie przez zero.');
    return new ExactFraction(this.num * o.den, this.den * o.num);
  }
  equals(o: ExactFraction): boolean {
    return this.num === o.num && this.den === o.den;
  }
  gt(o: ExactFraction): boolean {
    return this.num * o.den > o.num * this.den;
  }
  lteZero(): boolean {
    return this.num <= 0n;
  }
  isInteger(): boolean {
    return this.den === 1n;
  }
  toExactString(): string {
    return this.den === 1n ? this.num.toString() : `${this.num.toString()}/${this.den.toString()}`;
  }
}

// ---------------------------------------------------------------------------
// 2. ARS-360 Digital Reasoner (Forward-Chaining Rules + PRINCIPLES_ONLY)
// ---------------------------------------------------------------------------

interface DigitalRule {
  name: string;
  requires: readonly string[];
  target: string;
  calculate: (...args: ExactFraction[]) => ExactFraction;
  basis: string;
}

const EIGHT = new ExactFraction(8n);

export const DIGITAL_RULES: readonly DigitalRule[] = [
  { name: 'BYTE_TO_BIT', requires: ['bytes'], target: 'bits', calculate: (b) => b.mul(EIGHT), basis: '8 bitów na bajt' },
  { name: 'BITS_TO_BYTES', requires: ['bits'], target: 'bytes', calculate: (b) => b.div(EIGHT), basis: 'B = liczba bitów / 8' },
  { name: 'TRANSFER_TIME', requires: ['bytes', 'bytes_per_second'], target: 'transfer_seconds_lower_bound', calculate: (b, r) => b.div(r), basis: 'Czas = bajty / szybkość (dolna granica bez narzutu)' },
  { name: 'PIXELS', requires: ['width', 'height'], target: 'pixels', calculate: (w, h) => w.mul(h), basis: 'Raster zawiera width × height pikseli' },
  { name: 'TARGET_PIXELS', requires: ['target_width', 'target_height'], target: 'target_pixels', calculate: (w, h) => w.mul(h), basis: 'Powierzchnia docelowego rastra' },
  { name: 'PIXEL_RATIO', requires: ['pixels', 'target_pixels'], target: 'pixel_ratio', calculate: (p, t) => t.div(p), basis: 'Stosunek liczby pikseli docelowych do źródłowych' },
  { name: 'RASTER_BYTES', requires: ['pixels', 'bits_per_pixel'], target: 'uncompressed_raster_bytes', calculate: (p, b) => p.mul(b).div(EIGHT), basis: 'Nieskompresowany ładunek rastra (bez nagłówków/stride)' },
  { name: 'TARGET_RASTER_BYTES', requires: ['target_pixels', 'bits_per_pixel'], target: 'target_uncompressed_bytes', calculate: (p, b) => p.mul(b).div(EIGHT), basis: 'Nieskompresowany ładunek docelowy (bez nagłówków/stride)' },
  { name: 'FRAME_PAYLOAD', requires: ['target_uncompressed_bytes', 'frames'], target: 'target_frame_payload_bytes', calculate: (b, n) => b.mul(n), basis: 'Nieskompresowane bajty na klatkę × liczba klatek' },
  { name: 'HOLE_BYTES', requires: ['bytes', 'data_extent_bytes'], target: 'logical_hole_bytes', calculate: (n, d) => n.sub(d), basis: 'Deklarowana długość logiczna minus długość obszarów danych' },
  { name: 'SPARSE_RATIO', requires: ['bytes', 'data_extent_bytes'], target: 'logical_to_extent_ratio', calculate: (n, d) => n.div(d), basis: 'Proporcja logiczna/alokacja (nie prędkość fizycznego kopiowania)' },
  { name: 'ARCHIVE_RATIO', requires: ['bytes', 'archive_bytes'], target: 'compression_ratio', calculate: (n, a) => n.div(a), basis: 'Zmierzone bajty wejścia / bajty archiwum' },
  { name: 'MEASURED_RATE', requires: ['bytes', 'measured_seconds'], target: 'logical_bytes_per_second', calculate: (n, t) => n.div(t), basis: 'Przepustowość logiczna (może różnić się od fizycznie przeniesionych bajtów)' },
];

const POSITIVE_KEYS = new Set([
  'bytes_per_second',
  'width',
  'height',
  'target_width',
  'target_height',
  'bits_per_pixel',
  'archive_bytes',
  'measured_seconds',
]);

const WHOLE_KEYS = new Set([
  'bytes',
  'bits',
  'width',
  'height',
  'target_width',
  'target_height',
  'bits_per_pixel',
  'frames',
  'data_extent_bytes',
  'archive_bytes',
]);

const TARGET_KEYS = new Set(DIGITAL_RULES.map((r) => r.target));
const ALLOWED_KEYS = new Set([...WHOLE_KEYS, ...POSITIVE_KEYS, ...TARGET_KEYS]);

export interface DigitalFactProvenance {
  status: 'GIVEN' | 'DERIVED';
  value: string;
  rule?: string;
  inputs?: string[];
  basis?: string;
}

export interface DigitalConflict {
  target: string;
  rule: string;
  given_or_derived?: string;
  rule_result?: string;
}

export interface DigitalAnalysisResult {
  facts: Record<string, DigitalFactProvenance>;
  verdict: 'CONSISTENT' | 'CONFLICT';
  conflicts: DigitalConflict[];
  unknown_targets: string[];
  checks: Array<{ claim: string; status: 'HOLD'; test: string }>;
  scope: string;
}

export function analyzeDigitalFacts(raw: unknown = {}): DigitalAnalysisResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Oczekiwano obiektu JSON.');
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  for (const [k] of entries) {
    if (!ALLOWED_KEYS.has(k)) {
      throw new Error(`Nieznana właściwość: ${k}`);
    }
  }

  const facts = new Map<string, ExactFraction>();
  for (const [k, v] of entries) {
    const q = ExactFraction.parse(v);
    if (POSITIVE_KEYS.has(k) && q.lteZero()) {
      throw new Error(`${k} musi być dodatnie.`);
    }
    if (WHOLE_KEYS.has(k) && !q.isInteger()) {
      throw new Error(`${k} musi być liczbą całkowitą.`);
    }
    facts.set(k, q);
  }

  if (facts.has('bytes') && facts.has('data_extent_bytes')) {
    if (facts.get('data_extent_bytes')!.gt(facts.get('bytes')!)) {
      throw new Error('Bajty obszarów danych przekraczają długość logiczną.');
    }
  }

  const provenance: Record<string, DigitalFactProvenance> = {};
  for (const [k, v] of facts.entries()) {
    provenance[k] = { status: 'GIVEN', value: v.toExactString() };
  }

  const conflicts: DigitalConflict[] = [];
  const seen = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const r of DIGITAL_RULES) {
      if (seen.has(r.name) || !r.requires.every((k) => facts.has(k))) continue;
      seen.add(r.name);
      let value: ExactFraction;
      try {
        value = r.calculate(...r.requires.map((k) => facts.get(k)!));
      } catch {
        continue;
      }
      if (facts.has(r.target)) {
        const existing = facts.get(r.target)!;
        if (!existing.equals(value)) {
          conflicts.push({
            target: r.target,
            given_or_derived: existing.toExactString(),
            rule_result: value.toExactString(),
            rule: r.name,
          });
        }
        continue;
      }
      facts.set(r.target, value);
      provenance[r.target] = {
        status: 'DERIVED',
        value: value.toExactString(),
        rule: r.name,
        inputs: [...r.requires],
        basis: r.basis,
      };
      changed = true;
    }
  }

  if (facts.has('bytes') && facts.has('data_extent_bytes')) {
    if (facts.get('data_extent_bytes')!.gt(facts.get('bytes')!)) {
      conflicts.push({ target: 'data_extent_bytes', rule: 'EXTENT_NOT_ABOVE_LENGTH' });
    }
  }

  return {
    facts: provenance,
    verdict: conflicts.length > 0 ? 'CONFLICT' : 'CONSISTENT',
    conflicts,
    unknown_targets: [...TARGET_KEYS].filter((t) => !facts.has(t)).sort(),
    checks: [
      {
        claim: 'Dokładny bezstratny stopień kompresji przed pomiarem',
        status: 'HOLD',
        test: 'Zmierz archiwum utworzone wybranym kodekiem względem źródła i zweryfikuj rekonstrukcję SHA-256.',
      },
      {
        claim: 'Odzyskanie natywnych detali przez skalowanie obrazu 8K/16K',
        status: 'HOLD',
        test: 'Porównaj z niezależnie dostarczonym referencyjnym obrazem wysokiej rozdzielczości (PSNR/SSIM).',
      },
      {
        claim: 'Rzeczywista prędkość kopiowania lub instalacji',
        status: 'HOLD',
        test: 'Zmierz fizyczne I/O, stan pamięci podręcznej, alokację bloków, fsync i weryfikację integralności.',
      },
    ],
    scope:
      'Dokładne reguły warunkowe w obsługiwanych domenach cyfrowych; brak automatycznego odkrywania arbitralnych faktów empirycznych i brak wykonywania obcego kodu.',
  };
}

export type PrincipleTopic = 'all' | 'compression' | 'copy' | 'media' | 'virtual' | 'logic';

export interface DigitalPrincipleItem {
  rule: string;
  statement: string;
  implication: string;
}

export const DIGITAL_PRINCIPLES: Record<Exclude<PrincipleTopic, 'all'>, DigitalPrincipleItem[]> = {
  compression: [
    {
      rule: 'LOSSLESS_INVERSE',
      statement: 'D(C(x)) = x dla poprawnych wejść; C musi być iniekcją.',
      implication: 'Weryfikacja porównuje odtworzoną treść z oryginałem; funkcje odwrotne mogą mieć różny koszt obliczeniowy.',
    },
    {
      rule: 'COUNTING_BOUND',
      statement: 'Istnieje 2^n ciągów n-bitowych i tylko 2^n - 1 krótszych ciągów.',
      implication: 'Żaden bezstratny kompresor nie potrafi skrócić każdego wejścia n-bitowego.',
    },
    {
      rule: 'STRUCTURE',
      statement: 'Generator oraz wystarczające parametry mogą reprezentować ustrukturyzowaną rodzinę.',
      implication: 'Używaj znanej reguły, mapy obszarów sparse lub zweryfikowanego kodeka; nie zakładaj kompresowalności dowolnych danych.',
    },
  ],
  copy: [
    {
      rule: 'TRANSFER_BOUND',
      statement: 'T >= N / R przy maksymalnej utrzymywanej fizycznej przepustowości R.',
      implication: 'Kopiowanie wyłącznie obszarów danych (sparse) lub deskryptora omija materializację zer, nie transfer nieznanych bajtów.',
    },
  ],
  media: [
    {
      rule: 'RASTER',
      statement: 'P = w * h; nieskompresowany ładunek = P * b / 8.',
      implication: 'Większa liczba pikseli (8K/16K) nie oznacza odzyskania natywnych detali źródła.',
    },
  ],
  virtual: [
    {
      rule: 'GENERATOR',
      statement: 'Dla znanych b i N zachodzi f(i) = b dla 0 <= i < N.',
      implication: 'Skończony deskryptor (151–152 B) definiuje cały wirtualny plik powtarzanego bajtu; N jest metadaną.',
    },
  ],
  logic: [
    {
      rule: 'CONSEQUENCE',
      statement: 'Wniosek wynika logicznie, jeśli spełnia go każdy dopuszczalny model przesłanek.',
      implication: 'Bez wystarczających przesłanek oznacz twierdzenie jako HOLD; sprzeczność nie jest dowodem.',
    },
  ],
};

export function queryDigitalPrinciples(topic: PrincipleTopic = 'all') {
  if (topic !== 'all' && !(topic in DIGITAL_PRINCIPLES)) {
    throw new Error(`Nieobsługiwany temat zasad: ${topic}`);
  }
  return {
    mode: 'PRINCIPLES_ONLY' as const,
    observations_used: 0 as const,
    topics:
      topic === 'all'
        ? DIGITAL_PRINCIPLES
        : { [topic]: DIGITAL_PRINCIPLES[topic] },
    numeric_rules: DIGITAL_RULES.map((r) => ({
      rule: r.name,
      inputs: [...r.requires],
      target: r.target,
      basis: r.basis,
    })),
    scope:
      'Wnioskowanie warunkowe wyłącznie z zadeklarowanych zasad; brak odczytu plików, dostępu do sieci i benchmarku.',
  };
}

// ---------------------------------------------------------------------------
// 3. Spherical Sequence Index (ACBDEF non-alphabetical order + fragment stitching)
// ---------------------------------------------------------------------------

export interface SphericalIndexEntry {
  symbol: string;
  index: number;
  position: number; // 1-based
  angleDeg: number;
}

export interface SphericalIndexQueryResult {
  found: boolean;
  sequence: string[];
  target: string;
  occurrences: SphericalIndexEntry[];
  primary: SphericalIndexEntry | null;
  before: string[];
  backward: string[];
  forward: string[];
  cyclicForward: string[];
  cyclicBackward: string[];
}

export function querySphericalIndex(sequence: readonly string[], target: string): SphericalIndexQueryResult {
  const clean = sequence.map((s) => s.trim()).filter(Boolean);
  const n = clean.length;
  const occurrences: SphericalIndexEntry[] = [];
  for (let i = 0; i < n; i++) {
    if (clean[i] === target) {
      occurrences.push({
        symbol: target,
        index: i,
        position: i + 1,
        angleDeg: n > 0 ? Number(((360 * i) / n).toFixed(4)) : 0,
      });
    }
  }
  if (occurrences.length === 0) {
    return {
      found: false,
      sequence: clean,
      target,
      occurrences: [],
      primary: null,
      before: [],
      backward: [],
      forward: [],
      cyclicForward: [],
      cyclicBackward: [],
    };
  }
  const primary = occurrences[0];
  const idx = primary.index;
  const before = clean.slice(0, idx);
  const backward = [...before].reverse();
  const forward = clean.slice(idx + 1);
  const cyclicForward = [...forward, ...before];
  const cyclicBackward = [...backward, ...[...forward].reverse()];
  return {
    found: true,
    sequence: clean,
    target,
    occurrences,
    primary,
    before,
    backward,
    forward,
    cyclicForward,
    cyclicBackward,
  };
}

export interface FragmentStitchResult {
  status: 'RECONSTRUCTED' | 'CONFLICT' | 'HOLD';
  sequence: string[];
  reason: string;
}

/**
 * Stitches ordered fragments (e.g. ['A','C','B'], ['B','D','E'], ['E','F','G'])
 * into a single deterministic chain using Kahn topological sort with uniqueness check.
 */
export function reconstructOrderedFragments(fragments: readonly (readonly string[])[]): FragmentStitchResult {
  const nodes = new Set<string>();
  const adj = new Map<string, Set<string>>();
  const indeg = new Map<string, number>();

  for (const frag of fragments) {
    for (const s of frag) {
      if (!nodes.has(s)) {
        nodes.add(s);
        adj.set(s, new Set());
        indeg.set(s, 0);
      }
    }
    for (let i = 0; i + 1 < frag.length; i++) {
      const u = frag[i];
      const v = frag[i + 1];
      if (u === v) {
        return { status: 'CONFLICT', sequence: [], reason: `Wykryto pętlę własną dla symbolu ${u}.` };
      }
      if (!adj.get(u)!.has(v)) {
        adj.get(u)!.add(v);
        indeg.set(v, (indeg.get(v) ?? 0) + 1);
      }
    }
  }

  if (nodes.size === 0) {
    return { status: 'HOLD', sequence: [], reason: 'Brak symboli wejściowych.' };
  }

  const queue: string[] = [];
  for (const [node, deg] of indeg.entries()) {
    if (deg === 0) queue.push(node);
  }

  const order: string[] = [];
  let ambiguous = false;
  while (queue.length > 0) {
    if (queue.length > 1) ambiguous = true;
    queue.sort();
    const u = queue.shift()!;
    order.push(u);
    for (const v of adj.get(u)!) {
      const next = (indeg.get(v) ?? 0) - 1;
      indeg.set(v, next);
      if (next === 0) queue.push(v);
    }
  }

  if (order.length !== nodes.size) {
    return {
      status: 'CONFLICT',
      sequence: [],
      reason: 'Wykryto cykl lub sprzeczne krawędzie kolejności między fragmentami.',
    };
  }
  if (ambiguous) {
    return {
      status: 'HOLD',
      sequence: order,
      reason: 'Fragmenty nie wyznaczają jednego jednoznacznego porządku liniowego (istnieją rozgałęzienia lub rozłączne składowe).',
    };
  }
  return {
    status: 'RECONSTRUCTED',
    sequence: order,
    reason: `Zrekonstruowano jedną spójną sekwencję (${order.length} elementów).`,
  };
}

// ---------------------------------------------------------------------------
// 4. Virtual Repeated-Byte File (0 B / 1 B -> 1 QB = 10^30 B descriptor)
// ---------------------------------------------------------------------------

export const VIRTUAL_MAX_CHUNK = 1 << 20;

export interface VirtualByteDescriptor {
  schema: 'ARS360.virtual-byte.v1';
  logical_length_bytes: string;
  fill_byte: number;
  source_bytes: number;
  storage: 'symbolic_repeat';
}

export function createVirtualDescriptor(
  seedBytes: Uint8Array,
  logicalLength: bigint | string,
  emptyFill = 0
): VirtualByteDescriptor {
  if (seedBytes.length > 1) {
    throw new Error('Oczekiwano ziarna 0 lub 1 bajtu.');
  }
  if (!Number.isInteger(emptyFill) || emptyFill < 0 || emptyFill > 255) {
    throw new Error('Wartość emptyFill musi być w zakresie 0..255.');
  }
  const len = typeof logicalLength === 'bigint' ? logicalLength : BigInt(logicalLength);
  if (len < 0n) throw new Error('Długość logiczna musi być nieujemna.');
  return {
    schema: 'ARS360.virtual-byte.v1',
    logical_length_bytes: len.toString(),
    fill_byte: seedBytes.length === 1 ? seedBytes[0] : emptyFill,
    source_bytes: seedBytes.length,
    storage: 'symbolic_repeat',
  };
}

export function serializeVirtualDescriptor(descriptor: VirtualByteDescriptor): string {
  return JSON.stringify(descriptor);
}

export function readVirtualSlice(
  descriptor: VirtualByteDescriptor,
  offset: bigint | string,
  count: number
): Uint8Array {
  if (descriptor.schema !== 'ARS360.virtual-byte.v1') {
    throw new Error('Nieobsługiwany deskryptor.');
  }
  const n = BigInt(descriptor.logical_length_bytes);
  const off = typeof offset === 'bigint' ? offset : BigInt(offset);
  const b = descriptor.fill_byte;
  if (
    n < 0n ||
    !Number.isInteger(b) ||
    b < 0 ||
    b > 255 ||
    off < 0n ||
    !Number.isInteger(count) ||
    count < 0 ||
    count > VIRTUAL_MAX_CHUNK ||
    off > n
  ) {
    throw new Error('Nieprawidłowy zakres odczytu lub deskryptor.');
  }
  const remaining = n - off;
  const actualCount = remaining < BigInt(count) ? Number(remaining) : count;
  const out = new Uint8Array(actualCount);
  out.fill(b);
  return out;
}

// ---------------------------------------------------------------------------
// 5. Media Scale Target Geometry (8K / 16K) & Adaptive Compression Heuristic
// ---------------------------------------------------------------------------

export const MEDIA_TARGETS = {
  '8k': [7680, 4320] as const,
  '16k': [15360, 8640] as const,
};

export function computeMediaTargetSize(
  width: number,
  height: number,
  resolution: '8k' | '16k',
  fit: 'canvas' | 'long-edge'
): [number, number] {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('Nieprawidłowe wymiary źródłowe.');
  }
  const [tw, th] = MEDIA_TARGETS[resolution];
  if (fit === 'canvas') return [tw, th];
  if (width >= height) {
    return [tw, Math.max(2, 2 * Math.round((height * tw) / width / 2))];
  }
  return [Math.max(2, 2 * Math.round((width * tw) / height / 2)), tw];
}

/**
 * Pure TypeScript distributed-sample entropy heuristic mirroring ars360_sparse_archive.py.
 * Recommends STORE for high-entropy blocks and DEFLATE for repetitive/structured blocks.
 */
export function evaluateAdaptiveCompressionHeuristic(block: Uint8Array): {
  recommended: 'STORE' | 'DEFLATE';
  shannonEntropyBitsPerByte: number;
  uniqueBytes: number;
  sampleLength: number;
} {
  if (block.length === 0) {
    return { recommended: 'STORE', shannonEntropyBitsPerByte: 0, uniqueBytes: 0, sampleLength: 0 };
  }
  const k = Math.min(4096, block.length);
  const midStart = Math.max(0, Math.floor(block.length / 2) - Math.floor(k / 2));
  const slices = [
    block.subarray(0, k),
    block.subarray(midStart, Math.min(block.length, midStart + k)),
    block.subarray(Math.max(0, block.length - k)),
  ];
  const counts = new Uint32Array(256);
  let total = 0;
  for (const s of slices) {
    for (let i = 0; i < s.length; i++) {
      counts[s[i]]++;
      total++;
    }
  }
  let entropy = 0;
  let unique = 0;
  for (let i = 0; i < 256; i++) {
    if (counts[i] === 0) continue;
    unique++;
    const p = counts[i] / total;
    entropy -= p * Math.log2(p);
  }
  return {
    recommended: entropy >= 7.75 ? 'STORE' : 'DEFLATE',
    shannonEntropyBitsPerByte: Number(entropy.toFixed(4)),
    uniqueBytes: unique,
    sampleLength: total,
  };
}

// ---------------------------------------------------------------------------
// 6. Deterministic Chat Commands (Zero External API)
// ---------------------------------------------------------------------------

export function tryDigitalReasonerCommand(text: string): string | null {
  const m = /^\/?ars\s+(?:reasoner|zasady|prawa)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m) return null;
  const arg = (m[1] ?? '').trim();
  try {
    if (!arg || ['all', 'compression', 'copy', 'media', 'virtual', 'logic'].includes(arg.toLowerCase())) {
      const topic = (arg ? arg.toLowerCase() : 'all') as PrincipleTopic;
      const res = queryDigitalPrinciples(topic);
      const lines: string[] = [
        '### ARS-360 · Silnik Zasad Świata Cyfrowego (`PRINCIPLES_ONLY`)',
        `Tryb: **${res.mode}** | Obserwacje użyte: **${res.observations_used}** | Temat: \`${topic}\``,
      ];
      for (const [k, items] of Object.entries(res.topics)) {
        lines.push(`**Domena \`${k}\`:**`);
        for (const it of items) {
          lines.push(`- \`${it.rule}\`: ${it.statement} — *${it.implication}*`);
        }
      }
      lines.push(res.scope);
      return lines.join('\n\n');
    }
    if (arg.length > 16000) throw new Error('Dane JSON do 16000 znaków.');
    const res = analyzeDigitalFacts(JSON.parse(arg));
    const derived = Object.entries(res.facts)
      .filter(([, f]) => f.status === 'DERIVED')
      .map(([k, f]) => `- **${k}** = \`${f.value}\` (reguła \`${f.rule}\`: ${f.basis})`);
    const conflicts = res.conflicts.map(
      (c) => `- **CONFLICT \`${c.target}\`** (reguła \`${c.rule}\`: podano \`${c.given_or_derived}\`, reguła daje \`${c.rule_result}\`)`
    );
    return [
      '### ARS-360 · Digital Reasoner (Dokładna arytmetyka wymierna)',
      `Werdykt: **${res.verdict}** | Wyprowadzone fakty: **${derived.length}** | Konflikty: **${res.conflicts.length}**`,
      derived.length ? derived.join('\n') : 'Brak wyprowadzonych faktów dla podanych danych.',
      ...(conflicts.length ? ['**Wykryte sprzeczności:**\n' + conflicts.join('\n')] : []),
      res.scope,
    ].join('\n\n');
  } catch (e) {
    return '**ARS-360 Reasoner:** ' + (e instanceof Error ? e.message : 'Nieprawidłowe dane.');
  }
}

export function trySphericalIndexCommand(text: string): string | null {
  const m = /^\/?ars\s+(?:indeks|index)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m) return null;
  const raw = (m[1] ?? '').trim();
  if (!raw) {
    const res = querySphericalIndex(['A', 'C', 'B', 'D', 'E', 'F'], 'D');
    return [
      '### ARS-360 · Indeks Sferyczny (przykład niealfabetyczny `A C B D E F`)',
      `Punkt: **${res.target}** | Pozycja: **${res.primary?.position} z ${res.sequence.length}** | Kąt: **${res.primary?.angleDeg}°**`,
      `- Cała sekwencja: \`${res.sequence.join(' → ')}\``,
      `- Wstecz: \`${res.backward.join(' → ')}\` | W przód: \`${res.forward.join(' → ')}\``,
      `- Cyklicznie w przód (360°): \`${res.cyclicForward.join(' → ')}\``,
      `- Cyklicznie wstecz (360°): \`${res.cyclicBackward.join(' → ')}\``,
      'Użycie: `ars indeks ACBDEF D` lub `ars indeks B,kB,MB,GB,TB,PB,EB,ZB,YB,RB,QB GB`.',
    ].join('\n\n');
  }
  const parts = raw.split(/\s+/);
  const seqToken = parts[0];
  const target = parts[1] ?? seqToken[0];
  const seq = seqToken.includes(',') ? seqToken.split(',') : seqToken.split('');
  const res = querySphericalIndex(seq, target);
  if (!res.found || !res.primary) {
    return `**ARS-360 Indeks:** element \`${target}\` nie występuje w sekwencji \`${res.sequence.join(' → ')}\`.`;
  }
  return [
    '### ARS-360 · Indeks Sferyczny',
    `Punkt: **${res.target}** | Pozycja: **${res.primary.position} z ${res.sequence.length}** (wystąpień: ${res.occurrences.length}) | Kąt: **${res.primary.angleDeg}°**`,
    `- Cała sekwencja: \`${res.sequence.join(' → ')}\``,
    `- Wstecz: \`${res.backward.join(' → ') || 'brak'}\` | W przód: \`${res.forward.join(' → ') || 'brak'}\``,
    `- Cyklicznie w przód: \`${res.cyclicForward.join(' → ') || 'brak'}\``,
    `- Cyklicznie wstecz: \`${res.cyclicBackward.join(' → ') || 'brak'}\``,
  ].join('\n\n');
}
