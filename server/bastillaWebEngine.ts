import dns from 'node:dns/promises';
import net from 'node:net';
import { shipBastillaKnowledgeDb, type BastillaKnowledgeDatabase } from './bastillaKnowledgeDb.ts';
import { scrubSecretsFromText } from './bastillaSubagent.ts';
import type {
  BastillaInternetTelemetry,
  BastillaWebFetchResult,
  BastillaWebResearchRecord,
  BastillaWebSource,
} from './types.ts';

export const GEMINI_SEARCH_GROUNDING_MODEL = 'disabled-no-ai' as const;
const MAX_REDIRECTS = 3;
const MAX_FETCH_BYTES = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const oct = Number(part);
    if (oct < 0 || oct > 255) return null;
    num = (num << 8) | oct;
  }
  return num >>> 0;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);
  if (version === 4) {
    const n = ipv4ToInt(ip);
    if (n === null) return true;
    const inCidr = (base: string, maskBits: number): boolean => {
      const baseInt = ipv4ToInt(base);
      if (baseInt === null) return false;
      const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
      return (n & mask) === (baseInt & mask);
    };
    return (
      inCidr('0.0.0.0', 8) || // "this" network
      inCidr('10.0.0.0', 8) || // RFC1918
      inCidr('100.64.0.0', 10) || // CGNAT
      inCidr('127.0.0.0', 8) || // Loopback
      inCidr('169.254.0.0', 16) || // Link-local & cloud metadata (169.254.169.254)
      inCidr('172.16.0.0', 12) || // RFC1918
      inCidr('192.0.0.0', 24) || // IETF protocol
      inCidr('192.0.2.0', 24) || // TEST-NET-1
      inCidr('192.168.0.0', 16) || // RFC1918
      inCidr('198.18.0.0', 15) || // Benchmarking
      inCidr('198.51.100.0', 24) || // TEST-NET-2
      inCidr('203.0.113.0', 24) || // TEST-NET-3
      inCidr('224.0.0.0', 4) || // Multicast
      inCidr('240.0.0.0', 4) // Reserved / Broadcast
    );
  }

  if (version === 6) {
    // Check IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
    const v4Mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (v4Mapped) {
      return isPrivateOrReservedIp(v4Mapped[1]);
    }
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // ULA fc00::/7
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) return true; // fe80::/10
    if (ip.startsWith('ff')) return true; // Multicast
    if (ip.startsWith('2001:db8:')) return true; // Documentation
    return false;
  }

  return true;
}

export type DnsLookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  const res = await dns.lookup(hostname, { all: true });
  return res.map((r) => ({ address: r.address, family: r.family }));
};

export async function validatePublicHttpsUrl(
  rawUrl: string,
  options?: { dnsLookup?: DnsLookupFn; skipDnsForTests?: boolean }
): Promise<{ ok: true; url: URL } | { ok: false; error: string }> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'Pusty adres URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Nieprawidłowy format adresu URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: `Dozwolony jest wyłącznie szyfrowany protokół HTTPS (otrzymano: ${parsed.protocol}).` };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Adresy URL z osadzonymi poświadczeniami są zablokowane.' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, error: `Niestandardowy port (${parsed.port}) jest zablokowany przez politykę SSRF.` };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) {
    return { ok: false, error: `Host "${host}" jest zablokowany przez ochronę SSRF.` };
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, error: `Adres IP "${host}" należy do sieci prywatnej/lokalnej (ochrona SSRF).` };
    }
    return { ok: true, url: parsed };
  }

  if (!options?.skipDnsForTests) {
    const lookup = options?.dnsLookup ?? defaultDnsLookup;
    try {
      const records = await lookup(host);
      if (!records || records.length === 0) {
        return { ok: false, error: `Nie udało się rozwiązać DNS dla hosta "${host}".` };
      }
      for (const rec of records) {
        if (isPrivateOrReservedIp(rec.address)) {
          return {
            ok: false,
            error: `Host "${host}" rozwiązał się na adres prywatny/lokalny (${rec.address}) — połączenie zablokowane przez ochronę SSRF.`,
          };
        }
      }
    } catch {
      return { ok: false, error: `Błąd rozwiązywania DNS dla hosta "${host}".` };
    }
  }

  return { ok: true, url: parsed };
}

export function extractPlainTextFromHtml(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';

  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|canvas)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h1|h2|h3|h4|h5|h6|tr|section|article|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    title: rawTitle.slice(0, 200),
    text: stripped,
  };
}

async function readResponseWithLimit(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    return (await res.text()).slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.byteLength > maxBytes) {
        chunks.push(value.subarray(0, Math.max(0, maxBytes - total)));
        total = maxBytes;
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore
    }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

export interface WebEngineOptions {
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  skipDnsForTests?: boolean;
  db?: BastillaKnowledgeDatabase;
  skipGeminiGrounding?: boolean;
}

export class BastillaWebEngine {
  private readonly db: BastillaKnowledgeDatabase;
  private totalSearches = 0;
  private totalUrlFetches = 0;
  private cacheHits = 0;
  private geminiGroundedCalls = 0;
  private publicApiCalls = 0;
  private ssrfBlockedCount = 0;
  private lastQuery: string | null = null;
  private lastProvider: string | null = null;
  private lastFetchedAt: string | null = null;
  private recentSources: BastillaWebSource[] = [];

  constructor(db: BastillaKnowledgeDatabase = shipBastillaKnowledgeDb) {
    this.db = db;
  }

  public async safePublicFetch(
    rawUrl: string,
    options?: {
      fetchImpl?: typeof fetch;
      dnsLookup?: DnsLookupFn;
      skipDnsForTests?: boolean;
      accept?: string;
      timeoutMs?: number;
    }
  ): Promise<{ ok: true; finalUrl: string; status: number; contentType: string; body: string } | { ok: false; error: string }> {
    const reqFetch = options?.fetchImpl ?? fetch;
    const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let currentUrl = rawUrl;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const check = await validatePublicHttpsUrl(currentUrl, {
        dnsLookup: options?.dnsLookup,
        skipDnsForTests: options?.skipDnsForTests,
      });
      if (!check.ok) {
        this.ssrfBlockedCount += 1;
        return { ok: false, error: check.error };
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await reqFetch(check.url.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            Accept: options?.accept ?? 'application/json, text/html, text/plain;q=0.9',
            'User-Agent': 'Bastilla_OS-Orbital-Research/2.8 (https://bastilla-2809.local)',
          },
        });

        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          if (!location) {
            return { ok: false, error: `Przekierowanie HTTP ${res.status} bez nagłówka Location.` };
          }
          currentUrl = new URL(location, check.url).toString();
          continue;
        }

        const contentType = (res.headers.get('content-type') || 'text/plain').split(';')[0].trim().toLowerCase();
        const body = await readResponseWithLimit(res, MAX_FETCH_BYTES);
        if (!res.ok) {
          return { ok: false, error: `Serwer zwrócił HTTP ${res.status} dla ${check.url.hostname}.` };
        }
        return {
          ok: true,
          finalUrl: check.url.toString(),
          status: res.status,
          contentType,
          body: scrubSecretsFromText(body),
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: scrubSecretsFromText(`Błąd połączenia HTTPS: ${msg}`) };
      } finally {
        clearTimeout(timer);
      }
    }

    this.ssrfBlockedCount += 1;
    return { ok: false, error: 'Przekroczono limit bezpiecznych przekierowań (maks. 3).' };
  }

  private async searchViaWikipedia(
    lang: 'pl' | 'en',
    query: string,
    options?: WebEngineOptions
  ): Promise<{ snippets: string[]; sources: BastillaWebSource[] }> {
    const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&srlimit=3&utf8=1&format=json`;

    const fetched = await this.safePublicFetch(url, {
      fetchImpl: options?.fetchImpl,
      dnsLookup: options?.dnsLookup,
      skipDnsForTests: options?.skipDnsForTests,
      accept: 'application/json',
      timeoutMs: 8_000,
    });
    if (!fetched.ok) return { snippets: [], sources: [] };

    try {
      const data = JSON.parse(fetched.body) as {
        query?: { search?: Array<{ title?: string; snippet?: string }> };
      };
      const items = data.query?.search ?? [];
      const snippets: string[] = [];
      const sources: BastillaWebSource[] = [];

      for (const item of items) {
        const title = String(item.title || '').trim();
        if (!title) continue;
        const cleanSnippet = String(item.snippet || '')
          .replace(/<[^>]+>/g, '')
          .replace(/&quot;/g, '"')
          .replace(/&amp;/g, '&')
          .replace(/\s+/g, ' ')
          .trim();
        const pageUrl = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
        snippets.push(`**${title}** (${lang.toUpperCase()}): ${cleanSnippet}`);
        sources.push({
          title: `${title} — Wikipedia (${lang.toUpperCase()})`,
          url: pageUrl,
          snippet: cleanSnippet.slice(0, 220),
          provider: `Wikipedia ${lang.toUpperCase()}`,
        });
      }
      return { snippets, sources };
    } catch {
      return { snippets: [], sources: [] };
    }
  }

  private async searchViaDuckDuckGo(
    query: string,
    options?: WebEngineOptions
  ): Promise<{ snippets: string[]; sources: BastillaWebSource[] }> {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const fetched = await this.safePublicFetch(url, {
      fetchImpl: options?.fetchImpl,
      dnsLookup: options?.dnsLookup,
      skipDnsForTests: options?.skipDnsForTests,
      accept: 'application/json',
      timeoutMs: 8_000,
    });
    if (!fetched.ok) return { snippets: [], sources: [] };

    try {
      const data = JSON.parse(fetched.body) as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
      };
      const snippets: string[] = [];
      const sources: BastillaWebSource[] = [];
      if (data.AbstractText && data.AbstractText.trim()) {
        snippets.push(`**${data.Heading || query}**: ${data.AbstractText.trim()}`);
        if (data.AbstractURL && /^https:\/\//i.test(data.AbstractURL)) {
          sources.push({
            title: data.Heading || 'DuckDuckGo Instant Answer',
            url: data.AbstractURL,
            snippet: data.AbstractText.trim().slice(0, 220),
            provider: 'DuckDuckGo Instant',
          });
        }
      }
      for (const rel of (data.RelatedTopics ?? []).slice(0, 3)) {
        if (rel.Text && rel.FirstURL && /^https:\/\//i.test(rel.FirstURL)) {
          snippets.push(rel.Text.trim());
          sources.push({
            title: rel.Text.split(' - ')[0]?.slice(0, 90) || 'DuckDuckGo Result',
            url: rel.FirstURL,
            snippet: rel.Text.slice(0, 220),
            provider: 'DuckDuckGo',
          });
        }
      }
      return { snippets, sources };
    } catch {
      return { snippets: [], sources: [] };
    }
  }

  public async searchInternetLive(
    query: string,
    options?: WebEngineOptions & {
      forceRefresh?: boolean;
      saveToKnowledge?: boolean;
    }
  ): Promise<{
    ok: boolean;
    record?: BastillaWebResearchRecord;
    savedKnowledgeId?: string;
    error?: string;
  }> {
    const cleanQuery = query.trim().slice(0, 280);
    if (!cleanQuery) {
      return { ok: false, error: 'Podaj zapytanie do wyszukania w internecie.' };
    }

    const db = options?.db ?? this.db;
    this.totalSearches += 1;
    this.lastQuery = cleanQuery;

    if (!options?.forceRefresh) {
      const cached = db.getCachedResearch(cleanQuery);
      if (cached) {
        this.cacheHits += 1;
        this.lastProvider = `${cached.provider} (SQLite Cache)`;
        this.lastFetchedAt = cached.fetchedAt;
        return { ok: true, record: cached };
      }
    }

    // Live Public Knowledge APIs (Wikipedia PL/EN + DuckDuckGo Instant)
    let summary = '';
    let provider = '';
    const sources: BastillaWebSource[] = [];

    if (!summary || sources.length === 0) {
      const [wikiPl, wikiEn, ddg] = await Promise.all([
        this.searchViaWikipedia('pl', cleanQuery, options),
        this.searchViaWikipedia('en', cleanQuery, options),
        this.searchViaDuckDuckGo(cleanQuery, options),
      ]);
      this.publicApiCalls += 1;

      const combinedSources = [...sources, ...wikiPl.sources, ...ddg.sources, ...wikiEn.sources];
      const seenUrls = new Set<string>();
      const uniqueSources: BastillaWebSource[] = [];
      for (const s of combinedSources) {
        if (!seenUrls.has(s.url)) {
          seenUrls.add(s.url);
          uniqueSources.push(s);
        }
      }
      sources.length = 0;
      sources.push(...uniqueSources.slice(0, 8));

      if (!summary) {
        const allSnippets = [...wikiPl.snippets, ...ddg.snippets, ...wikiEn.snippets].slice(0, 5);
        if (allSnippets.length > 0) {
          summary = allSnippets.join('\n- ');
          if (!summary.startsWith('- ')) summary = `- ${summary}`;
          provider = 'Live HTTPS Public Research (Wikipedia PL/EN + DuckDuckGo)';
        }
      }
    }

    if (!summary && sources.length === 0) {
      return {
        ok: false,
        error: `Nie znaleziono aktualnych wyników w publicznym internecie dla zapytania „${cleanQuery}”.`,
      };
    }

    const record = db.saveCachedResearch({
      query: cleanQuery,
      provider: provider || 'Bastilla Live Internet',
      summary,
      sources,
      ttlMinutes: 30,
    });

    this.lastProvider = record.provider;
    this.lastFetchedAt = record.fetchedAt;
    this.recentSources = [...sources, ...this.recentSources].slice(0, 12);

    let savedKnowledgeId: string | undefined;
    if (options?.saveToKnowledge !== false) {
      const saved = db.saveKnowledge({
        topic: cleanQuery.slice(0, 60),
        category: 'internet_research',
        title: `Research Internet: ${cleanQuery.slice(0, 110)}`,
        content: summary.slice(0, 6000),
        sourceUrl: sources[0]?.url ?? null,
        sourceType: 'internet_live',
        tags: ['internet', 'live-research', ...cleanQuery.toLowerCase().split(/\s+/).slice(0, 4)],
      });
      savedKnowledgeId = saved.id;
    }

    return { ok: true, record, savedKnowledgeId };
  }

  public async fetchPublicWebPage(
    rawUrl: string,
    options?: WebEngineOptions & { saveToKnowledge?: boolean }
  ): Promise<BastillaWebFetchResult> {
    this.totalUrlFetches += 1;
    const fetched = await this.safePublicFetch(rawUrl, {
      fetchImpl: options?.fetchImpl,
      dnsLookup: options?.dnsLookup,
      skipDnsForTests: options?.skipDnsForTests,
    });
    if (!fetched.ok) {
      return { ok: false, url: rawUrl, error: fetched.error };
    }

    let title = new URL(fetched.finalUrl).hostname;
    let excerpt = fetched.body;

    if (fetched.contentType.includes('html')) {
      const parsed = extractPlainTextFromHtml(fetched.body);
      if (parsed.title) title = parsed.title;
      excerpt = parsed.text;
    }

    const cleanExcerpt = excerpt.slice(0, 6000);
    const truncated = excerpt.length > 6000;
    const db = options?.db ?? this.db;
    let savedKnowledgeId: string | undefined;

    if (options?.saveToKnowledge) {
      const entry = db.saveKnowledge({
        topic: new URL(fetched.finalUrl).hostname,
        category: 'internet_research',
        title: `Strona WWW: ${title.slice(0, 120)}`,
        content: cleanExcerpt.slice(0, 4000),
        sourceUrl: fetched.finalUrl,
        sourceType: 'internet_live',
        tags: ['url-fetch', new URL(fetched.finalUrl).hostname],
      });
      savedKnowledgeId = entry.id;
    }

    this.lastProvider = 'SSRF-Safe HTTPS Reader';
    this.lastFetchedAt = new Date().toISOString();
    this.recentSources = [
      { title, url: fetched.finalUrl, snippet: cleanExcerpt.slice(0, 180), provider: 'Direct HTTPS' },
      ...this.recentSources,
    ].slice(0, 12);

    return {
      ok: true,
      url: fetched.finalUrl,
      status: fetched.status,
      contentType: fetched.contentType,
      title,
      excerpt: cleanExcerpt,
      truncated,
      savedKnowledgeId,
    };
  }

  public getTelemetry(): BastillaInternetTelemetry {
    return {
      status: 'LIVE_INTERNET_READY',
      ssrfGuardEnabled: true,
      httpsOnlyEnforced: true,
      googleSearchGroundingReady: false,
      groundingModel: GEMINI_SEARCH_GROUNDING_MODEL,
      publicProviders: ['Wikipedia PL/EN', 'DuckDuckGo Instant', 'SSRF-Safe HTTPS Reader'],
      totalSearches: this.totalSearches,
      totalUrlFetches: this.totalUrlFetches,
      cacheHits: this.cacheHits,
      geminiGroundedCalls: 0,
      publicApiCalls: this.publicApiCalls,
      ssrfBlockedCount: this.ssrfBlockedCount,
      lastQuery: this.lastQuery,
      lastProvider: this.lastProvider,
      lastFetchedAt: this.lastFetchedAt,
      recentSources: this.recentSources.slice(0, 5),
      updatedAt: new Date().toISOString(),
    };
  }
}

export const shipBastillaWebEngine = new BastillaWebEngine(shipBastillaKnowledgeDb);
