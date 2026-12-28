/**
 * ARS-360 / Countable Infinity — staircase enumeration.
 * Exact BigInt indexing, no eager expansion of an infinite set.
 * Only explicitly enumerable families are supported.
 */

export type CountableFamily =
  | 'naturals'
  | 'integers'
  | 'pairs'
  | 'decimal-bytes'
  | 'binary-bytes'
  | 'multiples';

export const COUNTABLE_FAMILIES = [
  'naturals',
  'integers',
  'pairs',
  'decimal-bytes',
  'binary-bytes',
  'multiples',
] as const;

export interface CountableUniverse {
  set: string;
  indexRule: string;
  inverseRule: string;
  cardinality: 'aleph_0';
  representation: 'ENTIRE_SET_SYMBOLIC';
  materialized: false;
  hasLastElement: false;
  domain: string;
}

export type CountableItem =
  | { index: string; value: string }
  | { index: string; value: { x: string; y: string } }
  | {
      index: string;
      value: string | null;
      expression: string;
      symbol: string | null;
      standardName: boolean;
    };

export interface CountablePageResult {
  engine: 'ARS-360 COUNTABLE INFINITY';
  family: CountableFamily;
  cardinality: 'aleph_0';
  universe: CountableUniverse;
  firstIndex: string;
  previousIndex: string | null;
  nextIndex: string;
  hasMore: true;
  items: CountableItem[];
  limitation: string;
}

const SI = ['B', 'kB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB', 'RB', 'QB'];
const IEC = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB', 'ZiB', 'YiB', 'RiB', 'QiB'];

function natural(v: unknown, digits = 257): bigint {
  if (typeof v !== 'string' || v.length > digits || !/^(0|[1-9][0-9]*)$/.test(v)) {
    throw new Error(
      'Indeks musi być nieujemną liczbą całkowitą w postaci tekstu (maks. ' + digits + ' cyfr).'
    );
  }
  return BigInt(v);
}

function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = 1n << BigInt(Math.ceil(n.toString(2).length / 2));
  for (;;) {
    const y = (x + n / x) / 2n;
    if (y >= x) return x;
    x = y;
  }
}

const triangular = (s: bigint): bigint => (s * (s + 1n)) / 2n;

/** Number each anti-diagonal, then each position in that diagonal. */
export function pair(x: string, y: string): string {
  const a = natural(x, 128);
  const b = natural(y, 128);
  return (triangular(a + b) + a).toString();
}

export function unpair(index: string): { x: string; y: string } {
  const k = natural(index);
  const s = (isqrt(8n * k + 1n) - 1n) / 2n;
  const x = k - triangular(s);
  return { x: x.toString(), y: (s - x).toString() };
}

function integerAt(n: bigint): bigint {
  return n === 0n ? 0n : n % 2n === 1n ? (n + 1n) / 2n : -n / 2n;
}

export function integerIndex(value: string): string {
  if (typeof value !== 'string' || value.length > 129 || !/^(0|-?[1-9][0-9]*)$/.test(value)) {
    throw new Error('Oczekiwano liczby całkowitej (maks. 128 cyfr).');
  }
  const z = BigInt(value);
  return (z > 0n ? 2n * z - 1n : -2n * z).toString();
}

function term(family: CountableFamily, n: bigint, step: bigint): CountableItem {
  const index = n.toString();
  switch (family) {
    case 'naturals':
      return { index, value: index };
    case 'integers':
      return { index, value: integerAt(n).toString() };
    case 'pairs': {
      const coordinates = unpair(index);
      return { index, value: coordinates };
    }
    case 'multiples':
      return { index, value: (n * step).toString() };
    default: {
      const decimal = family === 'decimal-bytes';
      const exp = (decimal ? 3n : 10n) * n;
      const symbol = n <= 10n ? (decimal ? SI : IEC)[Number(n)] : null;
      // Huge values remain exact symbolic expressions. Avoid unbounded allocation.
      return {
        index,
        value: exp <= 3000n ? ((decimal ? 10n : 2n) ** exp).toString() : null,
        expression: (decimal ? '10' : '2') + '^' + exp.toString() + ' B',
        symbol,
        standardName: symbol !== null,
      };
    }
  }
}

/** Represent the ENTIRE infinite set symbolically, not just its visible page. */
function universe(family: CountableFamily, step: bigint): CountableUniverse {
  const definitions: Record<
    CountableFamily,
    { set: string; indexRule: string; inverseRule: string }
  > = {
    naturals: { set: '{n | n ∈ N₀}', indexRule: 'f(n)=n', inverseRule: 'index(v)=v' },
    integers: {
      set: 'Z',
      indexRule: 'f(0)=0; f(2k-1)=k; f(2k)=-k (k>=1)',
      inverseRule: 'index(z)=2z-1 if z>0; -2z otherwise',
    },
    pairs: {
      set: 'N₀ × N₀',
      indexRule: 'unpair(n): s=floor((sqrt(8n+1)-1)/2); x=n-s(s+1)/2; y=s-x',
      inverseRule: 'R(x,y)=(x+y)(x+y+1)/2+x',
    },
    'decimal-bytes': {
      set: '{10^(3n) B | n ∈ N₀}',
      indexRule: 'f(n)=10^(3n) B',
      inverseRule: 'n=log₁₀(v/B)/3, only if v/B is an exact power of 1000',
    },
    'binary-bytes': {
      set: '{2^(10n) B | n ∈ N₀}',
      indexRule: 'f(n)=2^(10n) B',
      inverseRule: 'n=log₂(v/B)/10, only if v/B is an exact power of 1024',
    },
    multiples: {
      set: '{' + step + 'n | n ∈ N₀}',
      indexRule: 'f(n)=' + step + 'n',
      inverseRule: 'n=v/' + step + ' for nonnegative exact multiples',
    },
  };
  return {
    ...definitions[family],
    cardinality: 'aleph_0',
    representation: 'ENTIRE_SET_SYMBOLIC',
    materialized: false,
    hasLastElement: false,
    domain: 'N₀ (all nonnegative integers; mathematical domain unbounded)',
  };
}

export function countablePage(input: unknown = {}): CountablePageResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Oczekiwano obiektu JSON.');
  }
  const raw = input as Record<string, unknown>;
  if (Object.keys(raw).some((k) => !['family', 'index', 'count', 'step'].includes(k))) {
    throw new Error('Nieznane pole.');
  }
  const family = raw.family === undefined ? 'pairs' : raw.family;
  if (!COUNTABLE_FAMILIES.includes(family as CountableFamily)) {
    throw new Error('Nieobsługiwana rodzina; brak dowodu przeliczalności dla dowolnego zbioru.');
  }
  const start = natural(raw.index === undefined ? '0' : raw.index, 256);
  const count = raw.count === undefined ? 13 : raw.count;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 100) {
    throw new Error('Liczba wyników: 1–100.');
  }
  if (family !== 'multiples' && raw.step !== undefined) {
    throw new Error('step tylko dla multiples.');
  }
  const step = natural(raw.step === undefined ? '1' : raw.step, 128);
  if (step === 0n) {
    throw new Error('Krok musi być dodatni, aby rodzina była nieskończona i indeks jednoznaczny.');
  }

  const typedFamily = family as CountableFamily;
  const items = Array.from({ length: count }, (_, i) => term(typedFamily, start + BigInt(i), step));
  return {
    engine: 'ARS-360 COUNTABLE INFINITY',
    family: typedFamily,
    cardinality: 'aleph_0',
    universe: universe(typedFamily, step),
    firstIndex: start.toString(),
    previousIndex:
      start === 0n ? null : (start > BigInt(count) ? start - BigInt(count) : 0n).toString(),
    nextIndex: (start + BigInt(count)).toString(),
    hasMore: true,
    items,
    limitation:
      'Przeliczalność dotyczy obsługiwanej rodziny, nie dowolnej nieskończoności. Limit wejścia 256 cyfr i 100 elementów na stronę. Poza limitem rozwinięcia potęgi zwracana jest dokładna postać symboliczna.',
  };
}

export function tryCountableCommand(text: string): string | null {
  const m = /^\/?ars\s+(?:nieskonczonosc|nieskończoność|infinity)(?:\s+([\s\S]*))?$/i.exec(
    text.trim()
  );
  if (!m) return null;
  try {
    if ((m[1] ?? '').length > 16000) throw new Error('Dane JSON do 16000 znaków.');
    const r = countablePage(m[1] ? JSON.parse(m[1]) : {});
    return [
      '### ARS-360 · Nieskończoność przeliczalna',
      'Rodzina: ' + r.family + ' | liczność: ℵ₀',
      'Cały zbiór: ' +
        r.universe.set +
        '; ' +
        r.universe.indexRule +
        '; ' +
        r.universe.inverseRule +
        '.',
      ...r.items.map(
        (item) =>
          item.index +
          ' → ' +
          (typeof item.value === 'object' && item.value !== null
            ? JSON.stringify(item.value)
            : item.value ?? ('expression' in item ? item.expression : '?')) +
          ('symbol' in item && item.symbol ? ' ' + item.symbol : '')
      ),
      'Następna strona od indeksu ' + r.nextIndex + '.',
      r.limitation,
    ].join('\n\n');
  } catch (e) {
    return '**ARS-360:** ' + (e instanceof Error ? e.message : 'Nieprawidłowe dane.');
  }
}
