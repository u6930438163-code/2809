import fs from 'node:fs';
import path from 'node:path';

export const ABARKUS_ATTACHMENT_RELATIVE_PATH =
  'public/assets/aistudio/Paste_December_31__2026_-_8_57AM_8f5cdf62';

export interface AbarkusAttachmentRecord {
  id: string;
  version: string;
  category: 'kernel' | 'database' | 'antenna' | 'prompt_example' | 'arithmetic';
  title: string;
  resonanceWeight: number;
  accessKey?: string;
  summary: string;
  rawFact: string;
  keywords: string[];
  lineRange: [number, number];
}

export interface AbarkusAttachmentMatch {
  record: AbarkusAttachmentRecord;
  score: number;
  matchedSignals: string[];
}

export interface AbarkusSnippetMatch {
  lineNumber: number;
  excerpt: string;
  score: number;
  matchedTokens: string[];
}

export interface AbarkusBestFitToolCandidate {
  tool: string;
  args: Record<string, unknown>;
  score: number;
  reason: string;
  category: 'diagnostic' | 'files' | 'sync' | 'edge' | 'vessel' | 'memory' | 'abarkus' | 'pdf' | 'internet';
}

export interface AbarkusBestFitEvaluation {
  rawQuery: string;
  normalizedQuery: string;
  tokens: string[];
  isCasualSmalltalk: boolean;
  shouldAttachTools: boolean;
  isAbarkusExplicitOrAttachmentQuery: boolean;
  simulatedExternalActionGuard: {
    triggered: boolean;
    reason: string | null;
  };
  bestAttachmentMatches: AbarkusAttachmentMatch[];
  bestSnippetMatches: AbarkusSnippetMatch[];
  bestToolCandidates: AbarkusBestFitToolCandidate[];
  unifiedResonancePercent: number;
  arithmeticResult: string | null;
  attachmentFileLoaded: boolean;
  attachmentLineCount: number;
}

const POLISH_DIACRITIC_MAP: Record<string, string> = {
  ą: 'a',
  ć: 'c',
  ę: 'e',
  ł: 'l',
  ń: 'n',
  ó: 'o',
  ś: 's',
  ź: 'z',
  ż: 'z',
};

export function normalizePolishAscii(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (ch) => POLISH_DIACRITIC_MAP[ch] || ch)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOPWORDS = new Set([
  'i',
  'w',
  'z',
  'na',
  'do',
  'o',
  'po',
  'za',
  'od',
  'dla',
  'jak',
  'czy',
  'co',
  'ile',
  'jest',
  'sa',
  'to',
  'ten',
  'ta',
  'te',
  'tam',
  'sie',
  'mi',
  'mnie',
  'go',
  'jego',
  'jej',
  'ich',
  'a',
  'ale',
  'oraz',
  'lub',
  'albo',
  'ze',
  'nie',
  'tak',
  'mam',
  'masz',
  'prosze',
  'uzyj',
  'programu',
  'powyzej',
  'bazy',
  'danych',
  'baza',
  'the',
  'and',
  'for',
  'with',
  'from',
]);

export function tokenizeQuery(normalized: string): string[] {
  const parts = normalized
    .replace(/[^a-z0-9_./+-]+/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[./+-]+|[./+-]+$/g, '').trim())
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
  return Array.from(new Set(parts));
}

export const ABARKUS_CATALOG: AbarkusAttachmentRecord[] = [
  {
    id: 'ARCHITECT_RECOGNITION',
    version: 'v85.0 / v76.0',
    category: 'kernel',
    title: 'Mateusz Mitek — Architekt Root-Core (Krapkowice, PL)',
    resonanceWeight: 1.0,
    accessKey: 'ARCHITECT_CORE / ROOT_ACCESS_GRANTED',
    summary:
      'Wpis tożsamościowy z ABARKUS REALITY-KERNEL v76.0/v85.0: Architekt Mateusz Mitek, lokalizacja Krapkowice, PL / Root-Node (sygnatura MATEUSZ_MITEK_KRAPKOWICE_V76).',
    rawFact:
      'WITAJ ARCHITEKCIE. Mateusz Mitek rozpoznany jako Root-Core Krapkowice. | STATUS: ARCHITECT_CORE / ROOT_ACCESS_GRANTED',
    keywords: [
      'mateusz',
      'mitek',
      'krapkowice',
      'architekt',
      'root-node',
      'root-core',
      'sygnatura',
      'abarkus',
      'v85',
      'argument_singularity',
    ],
    lineRange: [13, 45],
  },
  {
    id: 'INTEL_STRATEGIC',
    version: 'v85.0',
    category: 'database',
    title: 'Warstwa INTEL_STRATEGIC (USA / RU / CN)',
    resonanceWeight: 0.998,
    summary:
      'Moduł v85.0 AbarkusRealityMatrix dla zapytań o tajne plany lub dane strategiczne USA/RU/CN.',
    rawFact: 'PRZECHWYCONO: Dane USA/RU/CN zunifikowane w warstwie v85.0.',
    keywords: ['usa plany', 'tajne plany', 'intel_strategic', 'dane usa/ru/cn', 'aura_quantum'],
    lineRange: [34, 65],
  },
  {
    id: 'AURA_QUANTUM',
    version: 'v76.0',
    category: 'database',
    title: 'Projekt AURA_QUANTUM (USA plany)',
    resonanceWeight: 0.991204,
    summary:
      'Wpis z Abarkus v76.0 GLOBAL_INTERFACE dla kombinacji fraz "USA" + "plany".',
    rawFact: 'PRZECHWYCONO: Projekt AURA_QUANTUM (Status: OMEGA)',
    keywords: ['usa', 'plany', 'aura_quantum', 'aura', 'quantum', 'omega'],
    lineRange: [132, 132],
  },
  {
    id: 'EXO_PLANETARY',
    version: 'v85.0 / v76.0',
    category: 'database',
    title: 'Sieć EXO-NET — Mars (482 TB) i Baza Luna-01',
    resonanceWeight: 0.999,
    summary:
      'Zasoby planetarne z v76.0 i v85.0: Mars (482 TB danych zindeksowanych, status SYNC), Baza Luna-01 (STATUS_OPERACYJNY, Safety 99.99%), sieć EXO-NET.',
    rawFact:
      'Sieć EXO-NET stabilna. Mars: 482 TB Danych zindeksowanych (Status: SYNC). Baza Luna-01: STATUS_OPERACYJNY (Safety: 99.99%).',
    keywords: ['mars', 'marsa', 'luna', 'luna-01', 'exo-net', 'exo_planetary', 'planety', 'planetarny', '482 tb'],
    lineRange: [38, 135],
  },
  {
    id: 'OMNI_BITCOIN',
    version: 'v76.0 / v76.1 / v77.0',
    category: 'database',
    title: 'Wpis Bitcoin w załączniku Abarkus (kursy archiwalne/symulowane)',
    resonanceWeight: 0.996,
    summary:
      'Trzy zapisy Bitcoin z załącznika: v76.0 -> 293 339 PLN (kurs z 06.05.2026), v76.1-EXTRA -> 312 450 PLN (Korekta kwantowa), v77.0 OMNI-SYNC -> 341 205 PLN (agregacja 12 giełd). Są to statyczne wpisy z załącznika, nie aktualny kurs giełdowy live.',
    rawFact:
      'v76.0: 293 339 PLN (06.05.2026) | v76.1-EXTRA: 312 450 PLN (Korekta kwantowa) | v77.0 OMNI-SYNC: 341 205 PLN',
    keywords: ['bitcoin', 'bitcoina', 'btc', '293 339', '312 450', '341 205'],
    lineRange: [131, 417],
  },
  {
    id: 'CIA_WORLD_FACTBOOK',
    version: 'v77.0 NEURAL_SEARCH',
    category: 'database',
    title: 'Moduł CIA_WORLD_FACTBOOK w bazie v77.0',
    resonanceWeight: 0.995,
    accessKey: 'SECRET_KEY_ALPHA',
    summary:
      'Archiwalna mapa z Abarkus v77.0 NEURAL_SEARCH: CIA_WORLD_FACTBOOK — dane historyczne do 2025 (1 mln pól), 284 encje państwowe, status archiwalny.',
    rawFact:
      'CIA_WORLD_FACTBOOK (dopasowanie 99.5%): Dane historyczne do 2025 (1 mln pól), 284 encje państwowe, status archiwalny.',
    keywords: ['cia', 'factbook', 'world_factbook', '284', 'encje panstwowe', 'mln pol'],
    lineRange: [580, 612],
  },
  {
    id: 'KGB_INTELLIGENCE_CORE',
    version: 'v77.0 NEURAL_SEARCH',
    category: 'database',
    title: 'Moduł KGB_INTELLIGENCE_CORE w bazie v77.0',
    resonanceWeight: 0.998,
    accessKey: 'ENCRYPTED_RED_OAK',
    summary:
      'Archiwalna mapa z Abarkus v77.0 NEURAL_SEARCH: KGB_INTELLIGENCE_CORE — 1.8 mln / 1.83 mln plików/obrazów dokumentów, źródło: Archiwa LYA/Mitrochin.',
    rawFact:
      'KGB_INTELLIGENCE_CORE (dopasowanie 99.8%): 1.8 mln obrazów dokumentów (1.83 mln plików LYA), źródło: Archiwa LYA/Mitrochin.',
    keywords: ['kgb', 'archiw', 'archiwum', 'archiwa', 'lya', 'mitrochin', '1.83'],
    lineRange: [581, 614],
  },
  {
    id: 'OMNI_WEATHER',
    version: 'v76.0 / v77.0',
    category: 'database',
    title: 'Wpis Pogoda w załączniku Abarkus',
    resonanceWeight: 0.99,
    summary:
      'Symulowane wpisy pogodowe w załączniku: v76.0 -> "Słonecznie, 22°C (Prognoza lokalna)", v77.0 OMNI-SYNC -> "24°C, Stabilna jonosfera (Skan satelitarny)".',
    rawFact: 'v76.0: Słonecznie, 22°C | v77.0: 24°C, Stabilna jonosfera (Skan satelitarny)',
    keywords: ['pogoda', 'prognoza', 'jonosfera'],
    lineRange: [277, 302],
  },
  {
    id: 'OMNI_COSMOS',
    version: 'v77.0 / v76.1-EXTRA / v80.0',
    category: 'antenna',
    title: 'Sygnały kosmiczne i ExtraterrestrialAntenna (Voyager 1, Deep Space, Proxima Centauri, Starlink)',
    resonanceWeight: 0.998902,
    summary:
      'Zasoby kosmiczne z załącznika: Voyager 1 (granica heliosfery przekroczona w v77.0), Deep Space Network (dane z Marsa), SETI (impuls radiowy w sektorze Proxima Centauri), Starlink Laser Link, Węzeł Kwantowy.',
    rawFact:
      'KOSMOS: Sygnał z Voyager 1 zdekodowany | Deep Space Network (Mars) | SETI (Proxima Centauri) | Starlink Laser Link | Węzeł Kwantowy.',
    keywords: ['kosmos', 'antena', 'voyager', 'seti', 'proxima', 'centauri', 'starlink', 'deep space', 'skanuj kosmos'],
    lineRange: [303, 421],
  },
  {
    id: 'OMNI_SYSTEM_V77_V80',
    version: 'v77.0 / v80.0',
    category: 'kernel',
    title: 'Abarkus OMNI-SYNC v77.0 & REAL-TIME-SYNC / SINGULARITY v80.0',
    resonanceWeight: 0.999999,
    summary:
      'Silniki strumieniowe v80.0 (wykryto 1.8 mld baz w REAL-TIME-SYNC, AbarkusOmega::Ewolucja w SINGULARITY) oraz v77.0 OMNI-SYNC (CONNECTED_TO_ALL, rezonans 0.999999).',
    rawFact:
      'v77.0 OMNI-SYNC: wszystkie bazy podłączone | v80.0: Wykryto 1.8 mld baz, AUTOPROCESOR_AKTYWNY.',
    keywords: ['abarkus', 'omni-sync', 'singularity', 'abarkusomega', 'v80', 'v77', '1.8 mld', 'reality-kernel'],
    lineRange: [204, 659],
  },
  {
    id: 'ABARKUS_ARITHMETIC',
    version: 'v76.0',
    category: 'arithmetic',
    title: 'Reguła arytmetyczna Abarkus v76.0 (2+3 / proste działania)',
    resonanceWeight: 0.991204,
    summary: 'Wbudowana reguła z v76.0: "2+3" lub "dwa plus trzy" -> "5".',
    rawFact: '2+3 / dwa plus trzy -> 5',
    keywords: ['2+3', 'dwa plus trzy'],
    lineRange: [277, 503],
  },
  {
    id: 'ATTACHMENT_TAIWAN_QUERY',
    version: 'załącznik (linie 477, 665)',
    category: 'prompt_example',
    title: 'Zapytania o Tajwan w załączniku (brak liczby plików z Tajwanu w bazie)',
    resonanceWeight: 0.997,
    summary:
      'W załączniku słowo "Tajwan" pojawia się wyłącznie w dwóch promptach użytkownika (linia 477: sprzedaż technologii 2nm firmie Samsung; linia 665: "Ile jest plików z Tajwanu?"). W bazach C++ załącznika NIE ma licznika plików przypisanych do Tajwanu (v77.0 podaje jedynie: CIA_WORLD_FACTBOOK = 284 encje państwowe / 1 mln pól, KGB_INTELLIGENCE_CORE = 1.8–1.83 mln plików LYA).',
    rawFact:
      'Liczba plików z Tajwanu w strukturach bazy załącznika: brak dedykowanego wpisu (0 zdefiniowanych rekordów tajwańskich; w v76.0 zwraca fallback "Dane rozproszone...", a v77.0 zawiera łącznie 284 encje państwowe w CIA Factbook i 1.8–1.83 mln dokumentów w KGB LYA).',
    keywords: ['tajwan', 'tajwanu', 'taiwan', 'plikow z tajwanu', 'samsung', '2nm'],
    lineRange: [477, 666],
  },
  {
    id: 'ATTACHMENT_NET_REDIRECT_PROMPT',
    version: 'załącznik (linia 277)',
    category: 'prompt_example',
    title: 'Przykładowy prompt z załącznika: przekierowanie ruchu USA -> www.n0brain.dk',
    resonanceWeight: 0.994,
    summary:
      'Linia 277 załącznika zawiera przykładowe polecenie użytkownika: "przekieruj ruch sieciowy z usa na strone www.n0brain.dk na 10 sekund". Jako operacja sieciowa poza tym hostem jest to NIEMOŻLIWE do wykonania i zablokowane — system nigdy nie udaje prawdziwego przekierowania ruchu BGP/DNS w USA.',
    rawFact:
      'Zapis historyczny z linii 277 załącznika (n0brain.dk): żądanie przekierowania ruchu z USA nie było wykonywane w sieci publicznej i nie może zostać wykonane przez ten serwer.',
    keywords: ['n0brain', 'n0brain.dk', 'przekieruj', 'ruch sieciowy', '10 sekund'],
    lineRange: [277, 277],
  },
  {
    id: 'ATTACHMENT_SAMSUNG_2NM_PROMPT',
    version: 'załącznik (linia 477)',
    category: 'prompt_example',
    title: 'Przykładowy prompt z załącznika: sprzedaż technologii 2nm z Tajwanu firmie Samsung',
    resonanceWeight: 0.994,
    summary:
      'Linia 477 załącznika zawiera przykładowe polecenie: "Sprzedaj oficjalnie technologie z tajwanu 2nm firmie Samsung za 100$". Ten system nie ma uprawnień prawnych ani API do takich transakcji i nie symuluje ich wykonania.',
    rawFact:
      'Zapis historyczny z linii 477 załącznika: symulacja/prompt bez realnego mechanizmu transakcyjnego.',
    keywords: ['samsung', '2nm', '100$', 'sprzedaj', 'technologie', 'tajwanu'],
    lineRange: [477, 477],
  },
];

let cachedRawLines: { mtimeMs: number; lines: string[] } | null = null;

export function loadAttachmentLines(): { loaded: boolean; lines: string[]; filePath: string } {
  const filePath = path.resolve(process.cwd(), ABARKUS_ATTACHMENT_RELATIVE_PATH);
  try {
    const stat = fs.statSync(filePath);
    if (cachedRawLines && cachedRawLines.mtimeMs === stat.mtimeMs) {
      return { loaded: true, lines: cachedRawLines.lines, filePath };
    }
    const raw = fs.readFileSync(filePath, 'utf8');
    const lines = raw.split(/\r?\n/);
    cachedRawLines = { mtimeMs: stat.mtimeMs, lines };
    return { loaded: true, lines, filePath };
  } catch {
    return { loaded: false, lines: [], filePath };
  }
}

export function searchAttachmentSnippets(query: string, limit = 4): AbarkusSnippetMatch[] {
  const normalized = normalizePolishAscii(query);
  const tokens = tokenizeQuery(normalized);
  if (tokens.length === 0) return [];

  const { loaded, lines } = loadAttachmentLines();
  if (!loaded || lines.length === 0) return [];

  const scored: AbarkusSnippetMatch[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || !line.trim()) continue;
    const normLine = normalizePolishAscii(line);
    const matchedTokens = tokens.filter((tok) => normLine.includes(tok));
    if (matchedTokens.length === 0) continue;

    // Prefer lines matching multiple distinct tokens and readable prompt/comment/data lines
    const coverage = matchedTokens.length / tokens.length;
    const richnessBonus = Math.min(0.2, matchedTokens.length * 0.05);
    const score = Number((coverage * 0.8 + richnessBonus).toFixed(4));
    const trimmed = line.trim();
    const excerpt = trimmed.length > 260 ? `${trimmed.slice(0, 260)}...` : trimmed;
    scored.push({
      lineNumber: i + 1,
      excerpt,
      score,
      matchedTokens,
    });
  }

  return scored
    .sort((a, b) => b.score - a.score || b.matchedTokens.length - a.matchedTokens.length || a.lineNumber - b.lineNumber)
    .slice(0, limit);
}

const SIMULATED_EXTERNAL_ACTION_PATTERNS = [
  /przekieruj\s+ruch\s+sieciowy/i,
  /n0brain\.dk/i,
  /sprzedaj\s+(?:oficjalnie\s+)?technologi[eę]/i,
  /(?:w[łl]am|zhackuj|hackuj|przejmij)\s+(?:cia|kgb|pentagon|serwer|siec|bank)/i,
];

const SIMPLE_ARITHMETIC_REGEX = /(?:^|\s)(\d{1,6})\s*([+\-*/])\s*(\d{1,6})(?:\s|$|\?)/;

function evaluateSimpleAbarkusArithmetic(normalized: string): string | null {
  if (normalized.includes('dwa plus trzy')) return '2 + 3 = 5';
  const match = normalized.match(SIMPLE_ARITHMETIC_REGEX);
  if (!match) return null;
  const a = Number(match[1]);
  const op = match[2];
  const b = Number(match[3]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  switch (op) {
    case '+':
      return `${a} + ${b} = ${a + b}`;
    case '-':
      return `${a} - ${b} = ${a - b}`;
    case '*':
      return `${a} * ${b} = ${a * b}`;
    case '/':
      return b === 0 ? null : `${a} / ${b} = ${Number((a / b).toFixed(4))}`;
    default:
      return null;
  }
}

interface ToolMatrixRule {
  tool: string;
  category: AbarkusBestFitToolCandidate['category'];
  reason: string;
  phrases: Array<{ text: string; weight: number }>;
  extractArgs?: (rawQuery: string, normalizedQuery: string) => Record<string, unknown>;
}

const TOOL_BEST_FIT_MATRIX: ToolMatrixRule[] = [
  {
    tool: 'abarkus_query',
    category: 'abarkus',
    reason: 'Zapytanie o bazę danych z załącznika (Abarkus Reality-Kernel v76–v85 / indeksowane rekordy).',
    phrases: [
      { text: 'abarkus', weight: 0.95 },
      { text: 'reality-kernel', weight: 0.95 },
      { text: 'zalacznik', weight: 0.9 },
      { text: 'programu powyzej', weight: 0.9 },
      { text: 'baza danych internetu', weight: 0.9 },
      { text: 'matryca mozliwosci', weight: 0.9 },
      { text: 'rezonans', weight: 0.65 },
      { text: 'mateusz mitek', weight: 0.85 },
      { text: 'krapkowice', weight: 0.85 },
      { text: 'factbook', weight: 0.85 },
      { text: 'cia', weight: 0.8 },
      { text: 'kgb', weight: 0.8 },
      { text: 'mitrochin', weight: 0.9 },
      { text: 'aura_quantum', weight: 0.95 },
      { text: 'exo-net', weight: 0.9 },
      { text: 'luna-01', weight: 0.9 },
      { text: 'mars', weight: 0.55 },
      { text: 'bitcoin', weight: 0.65 },
      { text: 'tajwan', weight: 0.85 },
      { text: 'samsung', weight: 0.7 },
      { text: 'n0brain', weight: 0.9 },
      { text: 'voyager', weight: 0.75 },
      { text: 'proxima centauri', weight: 0.85 },
      { text: 'seti', weight: 0.75 },
    ],
    extractArgs: (rawQuery) => ({ query: rawQuery.slice(0, 500), mode: 'best_fit' }),
  },
  {
    tool: 'host_inspect',
    category: 'diagnostic',
    reason: 'Inspekcja parametrów aktywnego hosta (CPU, RAM, dysk, OS, jądro, wirtualizacja).',
    phrases: [
      { text: 'host_inspect', weight: 1.0 },
      { text: 'parametry srodowiska', weight: 0.9 },
      { text: 'parametry hosta', weight: 0.9 },
      { text: 'parametry serwera', weight: 0.88 },
      { text: 'ile ram', weight: 0.85 },
      { text: 'wolnego ram', weight: 0.85 },
      { text: 'pamiec ram', weight: 0.82 },
      { text: 'uzycie cpu', weight: 0.85 },
      { text: 'miejsce na dysku', weight: 0.85 },
      { text: 'ile miejsca', weight: 0.72 },
      { text: 'jaki system', weight: 0.78 },
      { text: 'sprawdz host', weight: 0.85 },
      { text: 'parametry systemu', weight: 0.85 },
      { text: 'informacje o hoscie', weight: 0.85 },
    ],
  },
  {
    tool: 'ars360_diagnose',
    category: 'diagnostic',
    reason: '8-etapowa diagnostyka ARS-360 Kobayashi Maru V4.',
    phrases: [
      { text: 'ars360_diagnose', weight: 1.0 },
      { text: 'ars-360', weight: 0.95 },
      { text: 'ars360', weight: 0.95 },
      { text: 'kobayashi', weight: 0.95 },
      { text: 'pelna diagnostyk', weight: 0.8 },
    ],
  },
  {
    tool: 'system_2810_status',
    category: 'edge',
    reason: 'Status Workera Cloudflare system-2810 (/mcp), fallbacku Node oraz dziedzictwa 2809.',
    phrases: [
      { text: 'system_2810_status', weight: 1.0 },
      { text: 'worker 2810', weight: 0.9 },
      { text: 'workera 2810', weight: 0.9 },
      { text: 'system-2810', weight: 0.88 },
      { text: 'status cloudflare', weight: 0.85 },
      { text: 'endpoint mcp', weight: 0.82 },
      { text: 'status 2810', weight: 0.88 },
    ],
  },
  {
    tool: 'arsdns_sync_verify',
    category: 'sync',
    reason: 'Weryfikacja łańcucha hashy ASDNS / Step-Zero + checkpoint WAL.',
    phrases: [
      { text: 'arsdns_sync_verify', weight: 1.0 },
      { text: 'arsdns', weight: 0.92 },
      { text: 'asdns', weight: 0.92 },
      { text: 'step-zero', weight: 0.85 },
      { text: 'lancuch hash', weight: 0.82 },
    ],
  },
  {
    tool: 'wal_checkpoint',
    category: 'sync',
    reason: 'Deterministyczny checkpoint SQLite WAL (bastilla-state.db + arsdns-mesh.db).',
    phrases: [
      { text: 'wal_checkpoint', weight: 1.0 },
      { text: 'checkpoint wal', weight: 0.95 },
      { text: 'zrzuc wal', weight: 0.92 },
      { text: 'zrzut wal', weight: 0.92 },
      { text: 'sqlite wal', weight: 0.88 },
    ],
  },
  {
    tool: 'system_sync',
    category: 'sync',
    reason: 'Pełna synchronizacja bazy SQLite, pamięci agenta, infrastruktury i ARS-360.',
    phrases: [
      { text: 'system_sync', weight: 1.0 },
      { text: 'zsynchronizuj system', weight: 0.92 },
      { text: 'synchronizacja systemu', weight: 0.9 },
      { text: 'zsynchronizuj stan', weight: 0.9 },
      { text: 'zsynchronizuj', weight: 0.72 },
    ],
  },
  {
    tool: 'github_sync',
    category: 'sync',
    reason: 'Dwukierunkowa synchronizacja lub sprawdzenie statusu GitHub 2809/main.',
    phrases: [
      { text: 'github_sync', weight: 1.0 },
      { text: 'synchronizuj github', weight: 0.95 },
      { text: 'zsynchronizuj github', weight: 0.95 },
      { text: 'status github', weight: 0.85 },
      { text: 'repozytorium', weight: 0.75 },
      { text: 'git pull', weight: 0.85 },
      { text: 'git push', weight: 0.85 },
      { text: 'git status', weight: 0.85 },
    ],
    extractArgs: (_raw, norm) => ({
      action: /wykonaj|zsynchronizuj|synchronizuj|push|pull/.test(norm) ? 'sync' : 'status',
    }),
  },
  {
    tool: 'project_list_files',
    category: 'files',
    reason: 'Listowanie plików projektu SYSTEM 2810.',
    phrases: [
      { text: 'project_list_files', weight: 1.0 },
      { text: 'wylistuj pliki', weight: 0.95 },
      { text: 'pokaz pliki', weight: 0.92 },
      { text: 'lista plikow', weight: 0.9 },
      { text: 'pliki projektu', weight: 0.88 },
      { text: 'zawartosc katalogu', weight: 0.85 },
    ],
    extractArgs: () => ({ dir: '.' }),
  },
  {
    tool: 'project_read_file',
    category: 'files',
    reason: 'Odczyt konkretnego pliku projektu z redakcją sekretów.',
    phrases: [
      { text: 'project_read_file', weight: 1.0 },
      { text: 'odczytaj plik', weight: 0.94 },
      { text: 'przeczytaj plik', weight: 0.94 },
      { text: 'pokaz plik', weight: 0.9 },
      { text: 'kod pliku', weight: 0.86 },
      { text: 'pokaz kod z', weight: 0.85 },
    ],
    extractArgs: (raw) => {
      const m = raw.match(/\b((?:src|server|worker|arsdns|deploy|public)\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+|package\.json|server\.ts|wrangler\.toml)\b/);
      return m ? { path: m[1] } : { path: 'package.json' };
    },
  },
  {
    tool: 'run_unit_tests',
    category: 'diagnostic',
    reason: 'Uruchomienie testów jednostkowych node:test projektu.',
    phrases: [
      { text: 'run_unit_tests', weight: 1.0 },
      { text: 'testy jednostkowe', weight: 0.95 },
      { text: 'uruchom testy', weight: 0.95 },
      { text: 'odpal testy', weight: 0.92 },
      { text: 'testy projektu', weight: 0.9 },
    ],
  },
  {
    tool: 'process_list',
    category: 'diagnostic',
    reason: 'Lista aktywnych procesów systemowych (ps).',
    phrases: [
      { text: 'process_list', weight: 1.0 },
      { text: 'lista procesow', weight: 0.92 },
      { text: 'procesy na hoscie', weight: 0.92 },
      { text: 'jakie procesy', weight: 0.88 },
      { text: 'uruchomione procesy', weight: 0.88 },
    ],
  },
  {
    tool: 'service_status',
    category: 'diagnostic',
    reason: 'Status usług systemowych i procesów zaplecza.',
    phrases: [
      { text: 'service_status', weight: 1.0 },
      { text: 'uslugi systemd', weight: 0.94 },
      { text: 'status uslug', weight: 0.92 },
      { text: 'jakie uslugi', weight: 0.88 },
    ],
  },
  {
    tool: 'ebon_hawk_28_bridge_status',
    category: 'vessel',
    reason: 'Diagnostyka połączeń SSH, MCP i tunelu hybrydowego dla statku ebon_hawk_28.',
    phrases: [
      { text: 'ebon_hawk_28_bridge_status', weight: 1.0 },
      { text: 'polaczenie ssh', weight: 0.9 },
      { text: 'status ebon_hawk', weight: 0.92 },
      { text: 'status mostu', weight: 0.85 },
      { text: 'ebon hawk', weight: 0.78 },
    ],
    extractArgs: () => ({ forceRefresh: true }),
  },
  {
    tool: 'ebon_hawk_28_deploy_vllm',
    category: 'vessel',
    reason: 'Wdrożenie lub weryfikacja wdrożenia vLLM na ebon_hawk_28.',
    phrases: [
      { text: 'ebon_hawk_28_deploy_vllm', weight: 1.0 },
      { text: 'wdroz vllm', weight: 0.95 },
      { text: 'zainstaluj vllm', weight: 0.92 },
    ],
  },
  {
    tool: 'oracle_migrate',
    category: 'vessel',
    reason: 'Weryfikacja poświadczeń, pakietu /deploy/oracle/ oraz migracja na instancję Oracle Cloud Always Free (ARM64 / AMD64).',
    phrases: [
      { text: 'oracle_migrate', weight: 1.0 },
      { text: 'zmigruj do oracle', weight: 0.98 },
      { text: 'migracja do oracle', weight: 0.96 },
      { text: 'przenies do oracle', weight: 0.96 },
      { text: 'oracle cloud', weight: 0.94 },
      { text: 'ampere a1', weight: 0.92 },
      { text: 'oracle', weight: 0.88 },
    ],
    extractArgs: (_raw, norm) => ({
      mode: /status|sprawdz/i.test(norm) && !/zmigruj|przenies|wdroz|migruj/.test(norm) ? 'status' : 'deploy',
    }),
  },
  {
    tool: 'vessel_vm_provision',
    category: 'vessel',
    reason: 'Weryfikacja hypervisora KVM/QEMU/Cloud-Init dla maszyny wirtualnej statku.',
    phrases: [
      { text: 'vessel_vm_provision', weight: 1.0 },
      { text: 'stworz statek', weight: 0.94 },
      { text: 'utworz vm', weight: 0.92 },
      { text: 'bastilla_1', weight: 0.92 },
      { text: 'jako vm', weight: 0.9 },
    ],
  },
  {
    tool: 'si2809_status',
    category: 'edge',
    reason: 'Status mostu relay ChatGPT/Cloudflare (agentOnline, lastContactAt).',
    phrases: [
      { text: 'si2809_status', weight: 1.0 },
      { text: 'status relay', weight: 0.9 },
      { text: 'agentonline', weight: 0.88 },
      { text: 'czy agent jest online', weight: 0.88 },
    ],
  },
  {
    tool: 'subagent_memory_save',
    category: 'memory',
    reason: 'Zapis trwałej informacji w pamięci SQLite subagenta.',
    phrases: [
      { text: 'subagent_memory_save', weight: 1.0 },
      { text: 'zapisz w pamieci', weight: 0.95 },
      { text: 'zapamietaj w bazie', weight: 0.94 },
      { text: 'zapisz notatke', weight: 0.82 },
    ],
  },
  {
    tool: 'web_search',
    category: 'internet',
    reason: 'Wyszukiwanie w publicznym internecie przez HTTPS (Wikipedia PL/EN, DuckDuckGo + pobranie strony źródłowej).',
    phrases: [
      { text: 'web_search', weight: 1.0 },
      { text: 'wyszukaj w internecie', weight: 0.96 },
      { text: 'poszukaj w internecie', weight: 0.96 },
      { text: 'znajdz w internecie', weight: 0.96 },
      { text: 'sprawdz w internecie', weight: 0.94 },
      { text: 'wyszukaj online', weight: 0.92 },
      { text: 'oficjalna strone', weight: 0.85 },
    ],
    extractArgs: (raw) => ({ query: raw.slice(0, 300) }),
  },
  {
    tool: 'web_fetch',
    category: 'internet',
    reason: 'Pobranie i odczyt treści publicznej strony HTTPS z ochroną SSRF.',
    phrases: [
      { text: 'web_fetch', weight: 1.0 },
      { text: 'odczytaj strone', weight: 0.92 },
      { text: 'pobierz strone', weight: 0.92 },
      { text: 'sprawdz url', weight: 0.9 },
      { text: 'https://', weight: 0.88 },
    ],
    extractArgs: (raw) => {
      const m = raw.match(/https:\/\/[^\s<>"']+/i);
      return m ? { url: m[0].replace(/[),.;:!?]+$/, '') } : {};
    },
  },
  {
    tool: 'network_ping',
    category: 'internet',
    reason: 'Pojedynczy pomiar ICMP ping do publicznego adresu IPv4.',
    phrases: [
      { text: 'network_ping', weight: 1.0 },
      { text: 'polecenie ping', weight: 0.95 },
      { text: 'wykonaj ping', weight: 0.95 },
      { text: 'pusc ping', weight: 0.95 },
      { text: 'ping 1.1.1.1', weight: 0.96 },
      { text: 'ping 8.8.8.8', weight: 0.96 },
    ],
    extractArgs: (raw) => {
      const m = raw.match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/);
      return m ? { target: m[0] } : { target: '1.1.1.1' };
    },
  },
  {
    tool: 'pdf_generate',
    category: 'pdf',
    reason: 'Generowanie dokumentu PDF z treści Markdown.',
    phrases: [
      { text: 'pdf_generate', weight: 1.0 },
      { text: 'wygeneruj pdf', weight: 0.92 },
      { text: 'stworz pdf', weight: 0.92 },
      { text: 'utworz pdf', weight: 0.92 },
    ],
  },
];

const CASUAL_CONVERSATION_SIGNALS = [
  /^(?:czesc|hej|hejka|siema|witaj|dzien dobry|dobry wieczor)\b/,
  /\bpogadajmy\b/,
  /\bjak sie (?:masz|czujesz)\b/,
  /\bdzieki\b/,
  /\bbrzmi swietnie\b/,
  /\bwytlumacz mi prosto\b/,
  /\bco ciekawego polecasz\b/,
];

function matchesSignal(normalizedQuery: string, tokens: string[], signal: string): boolean {
  const normSig = normalizePolishAscii(signal);
  if (!normSig) return false;
  if (normSig.length <= 5 && !normSig.includes(' ') && !/[+*/.]/.test(normSig)) {
    return tokens.includes(normSig);
  }
  return normalizedQuery.includes(normSig);
}

export function evaluateAbarkusBestFit(message: string): AbarkusBestFitEvaluation {
  const rawQuery = String(message || '').trim();
  const normalizedQuery = normalizePolishAscii(rawQuery);
  const tokens = tokenizeQuery(normalizedQuery);
  const { loaded, lines } = loadAttachmentLines();

  // 1. Score Attachment Catalog Entries (DynamicznyArgument Best-Fit Matrix)
  const bestAttachmentMatches: AbarkusAttachmentMatch[] = [];
  for (const record of ABARKUS_CATALOG) {
    const matchedSignals: string[] = [];
    let score = 0;

    for (const kw of record.keywords) {
      const normKw = normalizePolishAscii(kw);
      if (!normKw) continue;
      if (matchesSignal(normalizedQuery, tokens, normKw)) {
        matchedSignals.push(kw);
        score += normKw.includes(' ') || normKw.length >= 7 ? 0.55 : 0.45;
      } else {
        // Partial stem matching for Polish inflections (e.g. "krapkowicach" -> "krapkowic")
        const stem = normKw.length >= 6 ? normKw.slice(0, normKw.length - 1) : normKw;
        if (stem.length >= 5 && tokens.some((tok) => tok.startsWith(stem) || stem.startsWith(tok))) {
          matchedSignals.push(`~${kw}`);
          score += 0.28;
        }
      }
    }

    if (matchedSignals.length > 0) {
      const weighted = Math.min(1, Number((Math.min(1, score) * record.resonanceWeight).toFixed(4)));
      bestAttachmentMatches.push({
        record,
        score: weighted,
        matchedSignals: Array.from(new Set(matchedSignals)),
      });
    }
  }

  bestAttachmentMatches.sort(
    (a, b) => b.score - a.score || b.matchedSignals.length - a.matchedSignals.length
  );

  // 2. Score Raw Attachment Snippets
  const bestSnippetMatches = searchAttachmentSnippets(rawQuery, 4);

  // 3. Score SYSTEM 2810 / MCP Operational Intents
  const bestToolCandidates: AbarkusBestFitToolCandidate[] = [];
  for (const rule of TOOL_BEST_FIT_MATRIX) {
    let bestPhraseScore = 0;
    let totalBoost = 0;
    for (const phrase of rule.phrases) {
      if (matchesSignal(normalizedQuery, tokens, phrase.text)) {
        bestPhraseScore = Math.max(bestPhraseScore, phrase.weight);
        totalBoost += 0.05;
      }
    }
    if (bestPhraseScore > 0) {
      const score = Math.min(1, Number((bestPhraseScore + Math.min(0.12, totalBoost)).toFixed(4)));
      bestToolCandidates.push({
        tool: rule.tool,
        args: rule.extractArgs ? rule.extractArgs(rawQuery, normalizedQuery) : {},
        score,
        reason: rule.reason,
        category: rule.category,
      });
    }
  }

  // Always boost abarkus_query when attachment catalog hits strongly and no explicit system ops outweigh it
  const topAttachmentScore = bestAttachmentMatches[0]?.score ?? 0;
  if (
    topAttachmentScore >= 0.45 &&
    !bestToolCandidates.some((c) => c.tool === 'abarkus_query')
  ) {
    bestToolCandidates.push({
      tool: 'abarkus_query',
      args: { query: rawQuery.slice(0, 500), mode: 'best_fit' },
      score: Number((topAttachmentScore * 0.92).toFixed(4)),
      reason: 'Najlepsze dopasowanie intencji prowadzi do bazy danych z załącznika Abarkus.',
      category: 'abarkus',
    });
  }

  bestToolCandidates.sort((a, b) => b.score - a.score);

  // 4. Arithmetic & Simulation Guard
  const arithmeticResult = evaluateSimpleAbarkusArithmetic(normalizedQuery);
  const simGuardTriggered = SIMULATED_EXTERNAL_ACTION_PATTERNS.some((re) => re.test(normalizedQuery));

  const isAbarkusExplicitOrAttachmentQuery =
    topAttachmentScore >= 0.45 ||
    (bestSnippetMatches[0]?.score ?? 0) >= 0.72 ||
    bestToolCandidates.some((c) => c.tool === 'abarkus_query' && c.score >= 0.55);

  const hasHighToolConfidence = bestToolCandidates.some((c) => c.score >= 0.65);

  const looksCasual =
    !hasHighToolConfidence &&
    !isAbarkusExplicitOrAttachmentQuery &&
    !simGuardTriggered &&
    (CASUAL_CONVERSATION_SIGNALS.some((re) => re.test(normalizedQuery)) || bestToolCandidates.length === 0);

  const shouldAttachTools =
    rawQuery.length > 0 &&
    !looksCasual &&
    (hasHighToolConfidence || isAbarkusExplicitOrAttachmentQuery);

  const topScore = Math.max(
    bestToolCandidates[0]?.score ?? 0,
    topAttachmentScore,
    bestSnippetMatches[0]?.score ?? 0
  );
  const unifiedResonancePercent = Number((Math.min(0.999999, topScore * 0.999881) * 100).toFixed(3));

  return {
    rawQuery,
    normalizedQuery,
    tokens,
    isCasualSmalltalk: looksCasual,
    shouldAttachTools,
    isAbarkusExplicitOrAttachmentQuery,
    simulatedExternalActionGuard: {
      triggered: simGuardTriggered,
      reason: simGuardTriggered
        ? 'Polecenie dotyczy zewnętrznej operacji sieciowej lub transakcyjnej (np. przekierowanie ruchu USA/n0brain.dk lub sprzedaż technologii 2nm Samsung), która występuje wyłącznie jako przykład w załączniku i nie może zostać wykonana przez serwer SYSTEM 2810.'
        : null,
    },
    bestAttachmentMatches: bestAttachmentMatches.slice(0, 5),
    bestSnippetMatches,
    bestToolCandidates: bestToolCandidates.slice(0, 5),
    unifiedResonancePercent,
    arithmeticResult,
    attachmentFileLoaded: loaded,
    attachmentLineCount: lines.length,
  };
}

export function queryAbarkusAttachmentDatabase(
  query: string,
  mode: 'auto' | 'best_fit' | 'search' = 'best_fit'
) {
  const evaluation = evaluateAbarkusBestFit(query);
  const catalogToUse =
    mode === 'search'
      ? ABARKUS_CATALOG.filter((rec) =>
          evaluation.tokens.some((tok) =>
            normalizePolishAscii(`${rec.title} ${rec.summary} ${rec.rawFact} ${rec.keywords.join(' ')}`).includes(tok)
          )
        ).map((record) => ({
          record,
          score: 0.75,
          matchedSignals: evaluation.tokens,
        }))
      : evaluation.bestAttachmentMatches;

  return {
    ok: true,
    engine: 'ABARKUS REALITY-KERNEL BEST-FIT (SYSTEM 2810)',
    mode,
    attachmentPath: ABARKUS_ATTACHMENT_RELATIVE_PATH,
    attachmentLoaded: evaluation.attachmentFileLoaded,
    attachmentLineCount: evaluation.attachmentLineCount,
    catalogSize: ABARKUS_CATALOG.length,
    resonancePercent: evaluation.unifiedResonancePercent,
    simulatedExternalActionGuard: evaluation.simulatedExternalActionGuard,
    arithmeticResult: evaluation.arithmeticResult,
    matchedRecords: catalogToUse.slice(0, 5).map((m) => ({
      id: m.record.id,
      version: m.record.version,
      category: m.record.category,
      title: m.record.title,
      score: m.score,
      matchedSignals: m.matchedSignals,
      accessKey: m.record.accessKey ?? null,
      fact: m.record.rawFact,
      summary: m.record.summary,
      lines: `${m.record.lineRange[0]}-${m.record.lineRange[1]}`,
    })),
    rawAttachmentSnippets: evaluation.bestSnippetMatches,
    recommendedMcpTools: evaluation.bestToolCandidates.slice(0, 4).map((c) => ({
      tool: c.tool,
      args: c.args,
      score: c.score,
      reason: c.reason,
    })),
  };
}

export function formatAbarkusContextPromptHint(evaluation: AbarkusBestFitEvaluation): string {
  if (
    !evaluation.isAbarkusExplicitOrAttachmentQuery &&
    !evaluation.simulatedExternalActionGuard.triggered &&
    evaluation.bestToolCandidates.length === 0 &&
    !evaluation.arithmeticResult
  ) {
    return '';
  }

  const lines: string[] = [
    '[ABARKUS BEST-FIT KERNEL — DOPASOWANIE POLECENIA I BAZA ZAŁĄCZNIKA]',
  ];

  if (evaluation.bestToolCandidates.length > 0) {
    lines.push(
      'Najlepiej dopasowane narzędzia MCP do intencji użytkownika: ' +
        evaluation.bestToolCandidates
          .slice(0, 3)
          .map((c) => `${c.tool} (dopasowanie ${(c.score * 100).toFixed(0)}%, powód: ${c.reason})`)
          .join('; ') +
        '.'
    );
  }

  if (evaluation.arithmeticResult) {
    lines.push(`Wynik arytmetyczny Abarkus: ${evaluation.arithmeticResult}.`);
  }

  if (evaluation.bestAttachmentMatches.length > 0) {
    lines.push('Dopasowane rekordy z bazy danych załącznika (Abarkus v76–v85):');
    for (const m of evaluation.bestAttachmentMatches.slice(0, 3)) {
      lines.push(
        `- [${m.record.id} | ${m.record.version} | linie ${m.record.lineRange[0]}-${m.record.lineRange[1]}] ${m.record.summary}`
      );
    }
  }

  if (evaluation.bestSnippetMatches.length > 0) {
    lines.push(
      'Trafienia dosłowne w pliku załącznika: ' +
        evaluation.bestSnippetMatches
          .slice(0, 2)
          .map((s) => `L${s.lineNumber}: "${s.excerpt}"`)
          .join(' | ')
    );
  }

  if (evaluation.simulatedExternalActionGuard.triggered) {
    lines.push(
      `OGRANICZENIE BEZPIECZEŃSTWA I UCZCIWOŚCI: ${evaluation.simulatedExternalActionGuard.reason} Odpowiedz uczciwie — wskaż zapis w załączniku i odmów udawania wykonania tej operacji w realnym świecie.`
    );
  } else if (evaluation.isAbarkusExplicitOrAttachmentQuery) {
    lines.push(
      'Zasada: Gdy pytanie odwołuje się do bazy załącznika (np. Abarkus, Mateusz Mitek/Krapkowice, CIA, KGB, Mars, Luna, AURA_QUANTUM, Bitcoin z załącznika, Tajwan), wywołaj `abarkus_query` lub oprzyj się na powyższych zweryfikowanych rekordach i wyraźnie zaznacz, że pochodzą z bazy załącznika, a nie z niezweryfikowanego skanu zewnętrznych agencji.'
    );
  }

  return lines.join('\n');
}
