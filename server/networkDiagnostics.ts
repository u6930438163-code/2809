import { execFile } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { isIP, isIPv4 } from 'node:net';
import { hostname } from 'node:os';
import { promisify } from 'node:util';
import type { ExecutionDetail } from '../src/lib/types';

const runFile = promisify(execFile);

export interface WebFetchResult {
  ok: boolean;
  requestedUrl: string;
  finalUrl: string | null;
  status: number | null;
  contentType: string | null;
  title: string | null;
  excerpt: string;
  links: Array<{ href: string; text: string }>;
  durationMs: number;
  error?: string;
}

export interface WebSearchHit {
  title: string;
  url: string;
  source: string;
  snippet: string;
}

export interface WebSearchResult {
  ok: boolean;
  query: string;
  results: WebSearchHit[];
  fetchedPages: WebFetchResult[];
  durationMs: number;
  error?: string;
}

type DnsLookupFn = (
  host: string,
  options: { all: true }
) => Promise<Array<{ address: string; family: number }>>;

const defaultDnsLookup: DnsLookupFn = (host, options) => lookup(host, options);

// Harmless diagnostic / connector lead-ins before an action verb (never strips semantic questions like "Czym jest...")
const HARMLESS_COMMAND_PREFIX_RE =
  /^(?:\[konektor\s*2809[^\]]*\]\s*|(?:diagnostyka|test(?:\s+diagnostyczny(?:\s+od\s+[^:\r\n]+)?)?|polecenie|komenda|zapytanie|pro[śs]ba|prosz[eę]|prosze)\s*:\s*)+/i;

export function stripHarmlessCommandPrefix(message: string): string {
  return String(message || '').trim().replace(HARMLESS_COMMAND_PREFIX_RE, '').trim();
}

// A single explicit, read-only ICMP probe. No arbitrary shell, DNS lookups, ranges,
// background jobs, or private/reserved destinations from the text connector.
export function isPublicIPv4(ip: string): boolean {
  if (!isIPv4(ip)) return false;
  const [a, b, c] = ip.split('.').map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}

export function isPublicIPAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isPublicIPv4(ip);
  if (family !== 6) return false;
  const normalized = ip.toLowerCase();
  if (normalized === '::' || normalized === '::1') return false;
  if (normalized.startsWith('::ffff:')) {
    const v4 = normalized.slice(7);
    return isPublicIPv4(v4);
  }
  // Block ULA (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
  if (/^(?:fc|fd|fe[89ab]|ff)/i.test(normalized)) return false;
  return true;
}

export async function assertPublicHostnameResolvesCleanly(
  host: string,
  dnsLookup: DnsLookupFn = defaultDnsLookup
): Promise<string[]> {
  if (isIP(host)) {
    throw new Error('SSRF_POLICY_BLOCKED: literal IP hostnames are rejected for web requests');
  }
  const records = await Promise.race([
    dnsLookup(host, { all: true }),
    new Promise<never>((_resolve, reject) => {
      const t = setTimeout(() => reject(new Error('DNS_LOOKUP_TIMEOUT')), 4000);
      t.unref?.();
    }),
  ]);
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`DNS_RESOLUTION_EMPTY: ${host}`);
  }
  const ips: string[] = [];
  for (const rec of records) {
    const addr = String(rec?.address || '').trim();
    if (!addr || !isPublicIPAddress(addr)) {
      throw new Error(`SSRF_PRIVATE_IP_BLOCKED: ${host} resolved to non-public IP`);
    }
    ips.push(addr);
  }
  return ips;
}

export function parsePingRequest(message: string): { target: string | null } | null {
  const text = stripHarmlessCommandPrefix(message);
  if (!/\bping\b/i.test(text)) return null;
  if (
    !/^(?:ping\b|(?:proszę\s+|prosze\s+)?(?:pu[śs][ćc]|wykonaj|uruchom|zrób|zrob|sprawd[źz]|przetestuj)(?:\s+(?:rzeczywiste\s+|prawdziwe\s+)?(?:polecenie|komend[eę]|test))?(?=\s|:))/i.test(
      text
    )
  ) {
    return null;
  }
  if (/[;&|`$<>\r\n]/.test(text)) return { target: null };
  const addresses = text.match(/(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w]|\.\d)/g) || [];
  if (addresses.length !== 1 || /\d\/\d/.test(text) || !isPublicIPv4(addresses[0])) {
    return { target: null };
  }
  return { target: addresses[0] };
}

type Runner = (bin: string, args: string[]) => Promise<{ stdout: string; stderr: string }>;
const defaultRunner: Runner = (bin, args) =>
  runFile(bin, args, {
    timeout: 5000,
    maxBuffer: 8 * 1024,
    encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin', LANG: 'C', LC_ALL: 'C' },
    shell: false,
  });

let lastProbe = 0;
let running = false;

export async function executePublicPing(
  target: string | null,
  runner: Runner = defaultRunner
): Promise<{ content: string; detail: ExecutionDetail }> {
  const start = Date.now();
  const hostId = 'local-sandbox (' + hostname() + ')';
  const command = target && isPublicIPv4(target) ? 'ping -n -4 -c 1 -W 2 ' + target : 'ping (odrzucony cel)';
  const result = (exitCode: number, output: string, label: string) => ({
    content: 'Diagnostyka ICMP: ' + label + '\nHost: ' + hostId + '\nPolecenie: ' + command + '\nKod: ' + exitCode + '\n' + output,
    detail: { tool: 'network_ping', command, hostId, exitCode, durationMs: Date.now() - start, output },
  });
  if (!target || !isPublicIPv4(target)) {
    return result(
      126,
      'Podaj jeden publiczny adres IPv4; zakresy, adresy prywatne i dodatkowe polecenia są niedozwolone.',
      'ODRZUCONE (polityka)'
    );
  }
  if (runner === defaultRunner && (running || start - lastProbe < 5000)) {
    return result(75, 'Odczekaj 5 sekund przed następnym testem.', 'OGRANICZENIE CZĘSTOTLIWOŚCI');
  }
  if (runner === defaultRunner) {
    running = true;
    lastProbe = start;
  }
  try {
    const { stdout, stderr } = await runner('ping', ['-n', '-4', '-c', '1', '-W', '2', target]);
    return result(0, [stdout, stderr].filter(Boolean).join('\n').slice(0, 8000), 'PROCES ZAKOŃCZONY KODEM 0');
  } catch (e) {
    const err = e as { code?: number | string; killed?: boolean; stdout?: string; stderr?: string };
    const output = [err.stdout, err.stderr].filter(Boolean).join('\n').slice(0, 8000);
    if (err.code === 'ENOENT') {
      return result(127, 'Brak programu ping na tym hoście. Nie wykonano pomiaru ICMP.', 'NIEDOSTĘPNE');
    }
    if (err.killed) return result(124, output || 'Przekroczono limit czasu procesu.', 'TIMEOUT');
    if (typeof err.code === 'number') {
      return result(err.code, output || 'Proces zakończył się błędem bez dodatkowych danych.', 'BŁĄD PROCESU');
    }
    return result(125, output || 'Nie udało się uruchomić procesu: ' + (err.code || 'UNKNOWN'), 'NIE URUCHOMIONO');
  } finally {
    if (runner === defaultRunner) running = false;
  }
}

export function publicWebUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    // Public HTTPS URL policy: never send credentials, query secrets, local names, IP literals, or tunnel hosts.
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      u.port ||
      u.search ||
      !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(host) ||
      isIPv4(host) ||
      /\.(?:local|localhost|internal|test|invalid|onion|lan|home)$/.test(host) ||
      /(?:ngrok|pinggy|trycloudflare|loca\.lt)/i.test(host)
    ) {
      return null;
    }
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

function cleanExtractedSearchQuery(rawQuery: string): string {
  return rawQuery
    .replace(/^(?:oficjaln[aąe]\s+(?:stron[eę]|witryn[eę]|dokumentacj[eę])(?:\s+internetow[aąe])?\s+|aktualn[aąe]\s+(?:stron[eę]|informacj[eę]|tre[śs][ćc])(?:\s+(?:o|na\s+temat))?\s+|informacj[ei]\s+(?:o|na\s+temat)\s+)/i, '')
    .replace(/(?:\s+(?:i|oraz)\s+(?:podaj|wypisz|zwr[oó][ćc]|poka[żz])\b.*|(?:\.\s*|\s*,\s*)(?:u[żz]yj|nie\s+pami[eę]ci|korzystaj)\b.*)/i, '')
    .replace(/[.?!"'\s]+$/g, '')
    .slice(0, 180)
    .trim();
}

export function parseWebRead(
  message: string
): { urls: string[]; kind: 'page' | 'encyclopedia'; query?: string } | null {
  const text = stripHarmlessCommandPrefix(message);
  if (
    !/^(?:proszę\s+|prosze\s+)?(?:odczytaj|otw[oó]rz|pobierz|przeanalizuj|sprawd[źz]|wyszukaj|poszukaj|znajd[źz]|przeszukaj)(?=\s|:)/i.test(
      text
    )
  ) {
    return null;
  }
  const raw = text.match(/https?:\/\/[^\s<>"']+/gi) || [];
  if (raw.length) {
    const urls = raw
      .map((x) => publicWebUrl(x.replace(/[),.;:!?]+$/, '')))
      .filter((x): x is string => x !== null);
    return { urls: urls.length === raw.length && urls.length <= 3 ? [...new Set(urls)] : [], kind: 'page' };
  }
  const search = text.match(
    /^(?:proszę\s+|prosze\s+)?(?:wyszukaj|poszukaj|znajd[źz]|przeszukaj|sprawd[źz])\s+(?:w\s+(?:internecie|sieci)|online|internet)\s+(.+)$/i
  );
  if (!search) return null;
  const query = cleanExtractedSearchQuery(search[1]);
  if (!query || /(?:token|has[łl]o|api.?key|password|secret|@|https?:)/i.test(query)) {
    return { urls: [], kind: 'encyclopedia' };
  }
  const u = new URL('https://pl.wikipedia.org/w/api.php');
  u.search = new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: query,
    srlimit: '5',
    format: 'json',
  }).toString();
  return { urls: [u.href], kind: 'encyclopedia', query };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&bdquo;/gi, '„')
    .replace(/&rdquo;/gi, '”')
    .replace(/&ldquo;/gi, '“')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&hellip;/gi, '…')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    });
}

export function extractHtmlSummary(
  html: string,
  baseUrl: string
): { title: string | null; excerpt: string; links: Array<{ href: string; text: string }> } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch
    ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, ' ').trim()).slice(0, 200) || null
    : null;

  const links: Array<{ href: string; text: string }> = [];
  const seenHref = new Set<string>();
  const linkRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRegex.exec(html)) !== null && links.length < 400) {
    try {
      const resolved = new URL(decodeHtmlEntities(m[1].trim()), baseUrl);
      const safe = publicWebUrl(resolved.href);
      if (!safe || seenHref.has(safe)) continue;
      const label = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 120);
      if (!label) continue;
      seenHref.add(safe);
      links.push({ href: safe, text: label });
    } catch {
      // Ignore malformed hrefs
    }
  }

  const stripped = html
    .replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/?(?:p|div|li|h[1-6]|tr|br|section|article|blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const cleaned = decodeHtmlEntities(stripped)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .slice(0, 4000);

  return { title, excerpt: cleaned, links };
}

export async function fetchPublicWebPage(
  rawUrl: string,
  options: {
    fetchFn?: typeof fetch;
    dnsLookup?: DnsLookupFn;
    timeoutMs?: number;
    maxBytes?: number;
  } = {}
): Promise<WebFetchResult> {
  const started = Date.now();
  const fetchFn = options.fetchFn ?? fetch;
  const dnsLookup = options.dnsLookup ?? defaultDnsLookup;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxBytes = options.maxBytes ?? 256 * 1024;

  const initialSafe = publicWebUrl(rawUrl);
  if (!initialSafe) {
    return {
      ok: false,
      requestedUrl: rawUrl,
      finalUrl: null,
      status: null,
      contentType: null,
      title: null,
      excerpt: '',
      links: [],
      durationMs: Date.now() - started,
      error: 'URL_REJECTED_BY_POLICY: Wymagany publiczny adres HTTPS bez parametrów query i bez haseł/IP/tuneli.',
    };
  }

  let currentUrl = initialSafe;
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const parsed = new URL(currentUrl);
      await assertPublicHostnameResolvesCleanly(parsed.hostname, dnsLookup);

      const resp = await fetchFn(currentUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'Bastilla-System-2810/1.0 (+https://system-2810.bastilla-u6930438163.workers.dev)',
          Accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.5',
          'Accept-Language': 'pl,en;q=0.8',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location || hop === 3) {
          return {
            ok: false,
            requestedUrl: rawUrl,
            finalUrl: currentUrl,
            status: resp.status,
            contentType: null,
            title: null,
            excerpt: '',
            links: [],
            durationMs: Date.now() - started,
            error: `REDIRECT_LIMIT_OR_MISSING (${resp.status})`,
          };
        }
        const nextResolved = new URL(location, currentUrl).href;
        const nextSafe = publicWebUrl(nextResolved);
        if (!nextSafe) {
          return {
            ok: false,
            requestedUrl: rawUrl,
            finalUrl: currentUrl,
            status: resp.status,
            contentType: null,
            title: null,
            excerpt: '',
            links: [],
            durationMs: Date.now() - started,
            error: 'REDIRECT_BLOCKED_BY_SSRF_POLICY',
          };
        }
        currentUrl = nextSafe;
        continue;
      }

      const contentType = resp.headers.get('content-type') || '';
      const rawText = (await resp.text()).slice(0, maxBytes);
      if (!resp.ok) {
        return {
          ok: false,
          requestedUrl: rawUrl,
          finalUrl: currentUrl,
          status: resp.status,
          contentType,
          title: null,
          excerpt: rawText.slice(0, 600),
          links: [],
          durationMs: Date.now() - started,
          error: `HTTP_${resp.status}`,
        };
      }

      if (/text\/html/i.test(contentType) || /<html[\s>]/i.test(rawText.slice(0, 400))) {
        const parsedHtml = extractHtmlSummary(rawText, currentUrl);
        return {
          ok: true,
          requestedUrl: rawUrl,
          finalUrl: currentUrl,
          status: resp.status,
          contentType,
          title: parsedHtml.title,
          excerpt: parsedHtml.excerpt,
          links: parsedHtml.links,
          durationMs: Date.now() - started,
        };
      }

      return {
        ok: true,
        requestedUrl: rawUrl,
        finalUrl: currentUrl,
        status: resp.status,
        contentType,
        title: null,
        excerpt: rawText.replace(/\s+/g, ' ').trim().slice(0, 4000),
        links: [],
        durationMs: Date.now() - started,
      };
    }

    return {
      ok: false,
      requestedUrl: rawUrl,
      finalUrl: currentUrl,
      status: null,
      contentType: null,
      title: null,
      excerpt: '',
      links: [],
      durationMs: Date.now() - started,
      error: 'TOO_MANY_REDIRECTS',
    };
  } catch (err: unknown) {
    return {
      ok: false,
      requestedUrl: rawUrl,
      finalUrl: currentUrl,
      status: null,
      contentType: null,
      title: null,
      excerpt: '',
      links: [],
      durationMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function queryTokensForRanking(query: string): string[] {
  return query
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

function scoreCandidateUrl(url: string, title: string, tokens: string[]): number {
  const lowerUrl = url.toLowerCase();
  const hay = `${lowerUrl} ${title.toLowerCase()}`;
  let score = 0;
  for (const t of tokens) {
    if (lowerUrl.includes(t)) score += 3;
    else if (title.toLowerCase().includes(t)) score += 2;
    else if (hay.includes(t)) score += 1;
  }
  if (!/wikipedia\.org/i.test(url)) score += 2; // Prefer primary/official domains over mirror encyclopedias
  if (/^https:\/\/(?:www\.)?[^/]+\/(?:releases?|docs?|wiki)?/i.test(url)) score += 1;
  // Deprioritize historical mailing-list/news archives unless the user explicitly asked for that year
  if (/web\.archive\.org/i.test(lowerUrl)) score -= 10;
  const archiveYear = lowerUrl.match(/\/(199\d|200\d|201\d)\//);
  if (archiveYear && !tokens.includes(archiveYear[1])) score -= 4;
  if (/\/lists\.|chronicles\./i.test(lowerUrl)) score -= 2;
  return score;
}

async function fetchJsonWithSafety(
  url: string,
  fetchFn: typeof fetch,
  dnsLookup: DnsLookupFn,
  timeoutMs: number
): Promise<Record<string, unknown> | null> {
  try {
    const parsed = new URL(url);
    await assertPublicHostnameResolvesCleanly(parsed.hostname, dnsLookup);
    const resp = await fetchFn(url, {
      method: 'GET',
      headers: {
        'User-Agent': 'Bastilla-System-2810/1.0',
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as unknown;
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function searchPublicInternet(
  rawQuery: string,
  options: {
    fetchFn?: typeof fetch;
    dnsLookup?: DnsLookupFn;
    timeoutMs?: number;
  } = {}
): Promise<WebSearchResult> {
  const started = Date.now();
  const fetchFn = options.fetchFn ?? fetch;
  const dnsLookup = options.dnsLookup ?? defaultDnsLookup;
  const timeoutMs = options.timeoutMs ?? 8000;
  const query = cleanExtractedSearchQuery(String(rawQuery || '').trim());

  if (!query || query.length < 2 || /(?:token|has[łl]o|api.?key|password|secret)/i.test(query)) {
    return {
      ok: false,
      query,
      results: [],
      fetchedPages: [],
      durationMs: Date.now() - started,
      error: 'INVALID_OR_SENSITIVE_QUERY',
    };
  }

  const tokens = queryTokensForRanking(query);
  const plSearchUrl = `https://pl.wikipedia.org/w/api.php?${new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: query,
    srlimit: '4',
    format: 'json',
  }).toString()}`;
  const enSearchUrl = `https://en.wikipedia.org/w/api.php?${new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: query,
    srlimit: '4',
    format: 'json',
  }).toString()}`;
  const ddgUrl = `https://api.duckduckgo.com/?${new URLSearchParams({
    q: query,
    format: 'json',
    no_html: '1',
    skip_disambig: '1',
  }).toString()}`;

  const [plData, enData, ddgData] = await Promise.all([
    fetchJsonWithSafety(plSearchUrl, fetchFn, dnsLookup, timeoutMs),
    fetchJsonWithSafety(enSearchUrl, fetchFn, dnsLookup, timeoutMs),
    fetchJsonWithSafety(ddgUrl, fetchFn, dnsLookup, timeoutMs),
  ]);

  const results: WebSearchHit[] = [];
  const candidateUrls: Array<{ url: string; title: string; score: number }> = [];
  const seenUrls = new Set<string>();

  const pushHit = (hit: WebSearchHit) => {
    const safe = publicWebUrl(hit.url);
    if (!safe || seenUrls.has(safe)) return;
    seenUrls.add(safe);
    results.push({ ...hit, url: safe });
    candidateUrls.push({
      url: safe,
      title: hit.title,
      score: scoreCandidateUrl(safe, hit.title, tokens),
    });
  };

  // Parse DuckDuckGo Instant Answer JSON
  if (ddgData) {
    if (typeof ddgData.AbstractURL === 'string' && ddgData.AbstractURL) {
      pushHit({
        title: String(ddgData.Heading || query),
        url: ddgData.AbstractURL,
        source: 'duckduckgo-instant',
        snippet: String(ddgData.AbstractText || '').slice(0, 500),
      });
    }
    if (Array.isArray(ddgData.Results)) {
      for (const item of ddgData.Results) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        if (typeof rec.FirstURL === 'string') {
          pushHit({
            title: String(rec.Text || query),
            url: rec.FirstURL,
            source: 'duckduckgo-official',
            snippet: String(rec.Text || '').slice(0, 400),
          });
        }
      }
    }
    if (Array.isArray(ddgData.RelatedTopics)) {
      for (const item of ddgData.RelatedTopics.slice(0, 5)) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        if (typeof rec.FirstURL === 'string') {
          pushHit({
            title: String(rec.Text || query).slice(0, 120),
            url: rec.FirstURL,
            source: 'duckduckgo-related',
            snippet: String(rec.Text || '').slice(0, 300),
          });
        }
      }
    }
  }

  // Enrich top Wikipedia pages with extracts & official extlinks
  const wikiTitleQueries: Array<{ host: string; title: string; snippet: string }> = [];
  for (const [host, data] of [
    ['en.wikipedia.org', enData],
    ['pl.wikipedia.org', plData],
  ] as const) {
    const qObj = data?.query as { search?: Array<{ title?: string; snippet?: string }> } | undefined;
    const hits = Array.isArray(qObj?.search) ? qObj.search : [];
    for (const h of hits.slice(0, 2)) {
      if (typeof h?.title === 'string' && h.title.trim()) {
        wikiTitleQueries.push({
          host,
          title: h.title.trim(),
          snippet: String(h.snippet || '').replace(/<[^>]+>/g, ''),
        });
      }
    }
  }

  const wikiDetails = await Promise.all(
    wikiTitleQueries.slice(0, 3).map(async (item) => {
      const detailUrl = `https://${item.host}/w/api.php?${new URLSearchParams({
        action: 'query',
        titles: item.title,
        prop: 'info|extracts|extlinks',
        inprop: 'url',
        exintro: '1',
        explaintext: '1',
        elprotocol: 'https',
        ellimit: '100',
        format: 'json',
      }).toString()}`;
      const json = await fetchJsonWithSafety(detailUrl, fetchFn, dnsLookup, timeoutMs);
      return { ...item, json };
    })
  );

  for (const detail of wikiDetails) {
    const pages = (detail.json?.query as { pages?: Record<string, Record<string, unknown>> } | undefined)?.pages;
    if (!pages) continue;
    for (const page of Object.values(pages)) {
      const fullurl = typeof page.fullurl === 'string' ? page.fullurl : '';
      const extract = typeof page.extract === 'string' ? page.extract.slice(0, 600) : detail.snippet;
      if (fullurl) {
        pushHit({
          title: String(page.title || detail.title),
          url: fullurl,
          source: detail.host,
          snippet: extract,
        });
      }
      const extlinks = Array.isArray(page.extlinks) ? page.extlinks : [];
      for (const el of extlinks) {
        const href =
          el && typeof el === 'object' && '*' in el && typeof (el as { '*': unknown })['*'] === 'string'
            ? String((el as { '*': string })['*'])
            : '';
        if (!href) continue;
        const linkScore = scoreCandidateUrl(href, detail.title, tokens);
        if (linkScore >= 2) {
          pushHit({
            title: `${String(page.title || detail.title)} — oficjalne źródło zewnętrzne`,
            url: href,
            source: 'wikipedia-extlink',
            snippet: extract.slice(0, 260),
          });
        }
      }
    }
  }

  // Sort candidate URLs by best token match and fetch top live pages over HTTPS
  const scoredHits = results.map((hit) => ({
    hit,
    score: scoreCandidateUrl(hit.url, `${hit.title} ${hit.snippet}`, tokens),
  }));
  scoredHits.sort((a, b) => b.score - a.score);
  const sortedResults = scoredHits.map((s) => s.hit);

  candidateUrls.sort((a, b) => b.score - a.score);
  const nonWiki = candidateUrls.filter((c) => !/wikipedia\.org/i.test(c.url));
  const wiki = candidateUrls.filter((c) => /wikipedia\.org/i.test(c.url));
  const probeOrder = [...nonWiki.slice(0, 3), ...wiki.slice(0, 1)];

  const fetchedPages: WebFetchResult[] = [];
  let basePage: WebFetchResult | null = null;
  for (const cand of probeOrder) {
    const res = await fetchPublicWebPage(cand.url, { fetchFn, dnsLookup, timeoutMs: Math.min(timeoutMs, 6000) });
    if (res.ok) {
      basePage = res;
      fetchedPages.push(res);
      break;
    }
  }

  if (basePage) {
    // Discover deeper matching link on the fetched page (e.g., debian.org or wiki links -> /releases/trixie/)
    let bestFollowUrl: string | null = null;
    let bestFollowScore = scoreCandidateUrl(basePage.finalUrl || basePage.requestedUrl, basePage.title || '', tokens);
    const currentOrigin = basePage.finalUrl ? new URL(basePage.finalUrl).origin : '';
    const isWikiBase = /wikipedia\.org/i.test(currentOrigin);
    for (const link of basePage.links) {
      if (!isWikiBase && currentOrigin && !link.href.startsWith(currentOrigin)) continue;
      if (link.href === basePage.finalUrl) continue;
      const ls = scoreCandidateUrl(link.href, link.text, tokens);
      if (ls > bestFollowScore) {
        bestFollowScore = ls;
        bestFollowUrl = link.href;
      }
    }
    if (bestFollowUrl) {
      const subPage = await fetchPublicWebPage(bestFollowUrl, {
        fetchFn,
        dnsLookup,
        timeoutMs: Math.min(timeoutMs, 6000),
      });
      if (subPage.ok) {
        fetchedPages.unshift(subPage);
      }
    }
  }

  return {
    ok: sortedResults.length > 0 || fetchedPages.some((p) => p.ok),
    query,
    results: sortedResults.slice(0, 8),
    fetchedPages,
    durationMs: Date.now() - started,
    ...(sortedResults.length === 0 && fetchedPages.length === 0 ? { error: 'NO_PUBLIC_RESULTS_FOUND' } : {}),
  };
}
