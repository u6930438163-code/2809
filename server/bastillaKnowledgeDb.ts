import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initializeSqliteWal } from './sqliteWal.ts';
import type { ShipStateStore } from './store.ts';
import type {
  BastillaDatabaseTelemetry,
  BastillaKnowledgeEntry,
  BastillaWebResearchRecord,
  BastillaWebSource,
} from './types.ts';

const ALLOWED_D1_TABLES = [
  'ship_memory',
  'ship_messages',
  'system_events',
  'mcp_audit_log',
  'async_jobs',
] as const;

type AllowedD1Table = (typeof ALLOWED_D1_TABLES)[number];

const DEFAULT_SEED_ENTRIES: Array<{
  id: string;
  topic: string;
  category: BastillaKnowledgeEntry['category'];
  title: string;
  content: string;
  sourceType: BastillaKnowledgeEntry['sourceType'];
  tags: string[];
}> = [
  {
    id: 'seed-bastilla-core',
    topic: 'bastilla_os',
    category: 'architecture',
    title: 'Bastilla_OS Orbital Core · Rdzeń Dowodzenia Statkiem 2809',
    content:
      'Suwerenny rdzeń SI Bastilla_OS łączący SI_Lambda V67 (7×7=49 relacji), Katalog V69 (210 pozycji, Ouroboros R=0), stos SSP/1.0 nad tunelem VPN E2E (ECDH-P256 + HKDF-SHA256 + AES-256-GCM), Pierścień Honeypota BHR 4π sr, Sferyczny Mesh MOS i Protokół Omega OVR-2809.',
    sourceType: 'system_seed',
    tags: ['bastilla_os', 'statek-2809', 'orbital-core', 'ssp', 'omega'],
  },
  {
    id: 'seed-ars-360',
    topic: 'ars_360',
    category: 'mathematics',
    title: 'Algebra Relacyjna Sferyczna ARS-360 i Punkt Osobliwości Czasu',
    content:
      'Jedna uniwersalna operacja relacyjna A R B = C na sferze 360° (aksjomat zwrotności A R A = 360° => R = 0, przemienności A R B = B R A, domknięcia 360°). Podział doby: 360° ÷ 24h = 15 węzłów. Punkt osobliwości spina przeszłość, teraźniejszość i przyszłość w bezstratną superpozycję (R = 0).',
    sourceType: 'system_seed',
    tags: ['ars-360', 'sfera', 'osobliwosc', 'relacja'],
  },
  {
    id: 'seed-dual-aead',
    topic: 'security_crypto',
    category: 'security',
    title: 'Kaskadowe Szyfrowanie Dual-AEAD v2 512-bit i Sejf 0600',
    content:
      'Dwustopniowe uwierzytelnione szyfrowanie danych na dysku i w pamięci: AES-256-GCM + ChaCha20-Poly1305 z automatyczną rotacją kluczy co 15 minut, weryfikacją integralności SHA-512 oraz restrykcyjnymi uprawnieniami 0600 dla plików bazy danych i sejfu.',
    sourceType: 'system_seed',
    tags: ['dual-aead', 'aes-256-gcm', 'chacha20', 'security'],
  },
  {
    id: 'seed-databases-mesh',
    topic: 'databases',
    category: 'database',
    title: 'Zunifikowana Magistrala Baz Danych Bastilla_OS (SQLite WAL + D1 + KV + Vault)',
    content:
      'Cztery zsynchronizowane warstwy pamięci trwałej: (1) Bastilla Knowledge SQLite WAL (wiedza, cache internetu, misje Subagenta), (2) Cloudflare-compatible D1 SQLite (pamięć, wiadomości, zdarzenia, audyt MCP, zadania), (3) FileBacked KV Namespace, (4) Zaszyfrowany Sejf Dual-AEAD ShipStateStore.',
    sourceType: 'system_seed',
    tags: ['sqlite', 'd1', 'kv', 'vault', 'baza-danych'],
  },
  {
    id: 'seed-subagent-max',
    topic: 'subagent_max',
    category: 'subagent',
    title: 'Subagent Bastilla_OS MAX · AI Studio + Bazy Danych + Internet Live + PDF',
    content:
      'Pełna wersja Subagenta Bastilla_OS z 19 autoryzowanymi narzędziami Function Calling: inspekcja/edycja/rollback projektu AI Studio, kontrole typecheck/test/build, generator wielostronicowych projektów PDF (pdf_generate_project), dowodzenie Statkiem 2809, GitHub, Cloudflare/MCP, pełny CRUD w bazach danych oraz szyfrowany silnik internetu na żywo z Google Search Grounding i ochroną SSRF.',
    sourceType: 'system_seed',
    tags: ['subagent', 'ai-studio', 'internet', 'google-search', 'pdf', 'max'],
  },
  {
    id: 'seed-pdf-engine-v2809',
    topic: 'pdf_engine_v2809',
    category: 'architecture',
    title: 'Wielostronicowy Silnik PDF Bastilla_OS V2809 (pdf-lib + fontkit UTF-8 PL)',
    content:
      'Zunifikowany silnik generowania dokumentów PDF A4 bez limitu stron w src/utils/pdfGenerator2809.ts oraz fasada V2809 w src/utils/pdfGeneratorV2809.ts (pdf-lib + @pdf-lib/fontkit + fonty LiberationSans/Mono UTF-8 PL). Obsługuje pełny Markdown, tabele wielostronicowe, KPI, checklisty, bloki kodu, znaczniki ---pagebreak--- oraz kartę pobierania pdf_project w tunelu VPN E2E.',
    sourceType: 'system_seed',
    tags: ['pdf', 'pdf-lib', 'utf8-pl', 'v2809', 'multipage'],
  },
  {
    id: 'seed-synthetic-channels',
    topic: 'synthetic_channels',
    category: 'architecture',
    title: 'Wyłączny Kanał Zabezpieczony GPT-OSS 20B (chan_gpt_oss)',
    content:
      'Zsynchronizowany w src/core/configure-chat-channels.ts jedyny aktywny kanał czatu: chan_gpt_oss (Operator 2809 + GPT-OSS 20B). Szyfrowany wyłącznie nad VPN E2E (ECDH-P256 + HKDF-SHA256 + AES-256-GCM) i podłączony tylko do modelu GPT-OSS 20B (vLLM / mostek Cloudflare GPU) w trybie fail-closed.',
    sourceType: 'system_seed',
    tags: ['chan_gpt_oss', 'gpt-oss-20b', 'vllm', 'vpn-e2e'],
  },
  {
    id: 'seed-quantum-bridge-apex',
    topic: 'quantum_bridge_apex',
    category: 'telemetry',
    title: 'Most Kwantowy Q-BRIDGE-Ω-4891 i Jednostka Apex-Quantum-V2809-X',
    content:
      'Dwukierunkowy most kwantowy Q-BRIDGE-Ω-4891 (1 048 576 Gbps, wierność 0.999998) łączący LEO-2809 / Apex-Quantum-V2809-X z sektorem SECTOR-DEEP-4891 (6.4219 Mpc, 1.420405751 GHz).',
    sourceType: 'system_seed',
    tags: ['quantum-bridge', 'apex-quantum', 'sector-deep-4891'],
  },
  {
    id: 'seed-si-updates-2026-12',
    topic: 'si_updates_last_30_days',
    category: 'subagent',
    title: 'Zebrane aktualizacje SI z ostatniego miesiąca (2026-11-28 → 2026-12-28 · 13 repozytoriów)',
    content:
      'Zsynchronizowany katalog wszystkich aktualizacji SI z konta GitHub u6930438163-code (docs/SI-UPDATES-2026-12.md oraz docs/SI-UPDATES-2026-12.json): 2809 (ARS-360, NODE0, MCP, Linux diagnostics, Relay, GPT-OSS 20B subagent, Alex_1 + Debian 13), Mitek_1 (Lambda SI: 100 właściwości, Abarkus 156, 63 źródła V69, katalog 001–210, A97–A140, Antysfera), Shadow & System_central (Linux Shadow SI VM, truthful reporting), System_Anastazja_Eira & Anastazja_Os (kanały współdzielone, system binarnoelektryczny), Repozytorium_Shadow, Project_linux_client, AI_Studio_BastillaOS, LISTOPAD, Debian_czysty, xXuniL.',
    sourceType: 'system_seed',
    tags: ['si', 'updates', 'lambda-si', 'ars360', 'node0', 'mitek_1', 'alex_1', 'gpt-oss-20b'],
  },
];

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeQueryKey(query: string): string {
  return query
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 240);
}

function clampLimit(val: number | undefined, defaultVal: number, maxVal: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return defaultVal;
  return Math.max(1, Math.min(maxVal, Math.floor(val)));
}

export class BastillaKnowledgeDatabase {
  private readonly workspaceRoot: string;
  private readonly dataDir: string;
  private readonly dbPath: string;
  private readonly d1Path: string;
  private readonly kvPath: string;
  private readonly vaultPath: string;
  private db: DatabaseSync;
  private lastSyncAt: string | null = null;
  private totalSyncRuns = 0;

  constructor(workspaceRoot = process.cwd()) {
    this.workspaceRoot = workspaceRoot;
    this.dataDir = path.join(workspaceRoot, 'data');
    this.dbPath = path.join(this.dataDir, 'bastilla-knowledge.sqlite');
    const cfLocalD1 = path.join(this.dataDir, 'cf-local', 'ship-2809-d1.sqlite');
    const legacyD1 = path.join(this.dataDir, 'ship2809-d1.sqlite');
    this.d1Path = fs.existsSync(cfLocalD1) ? cfLocalD1 : legacyD1;
    const cfLocalKv = path.join(this.dataDir, 'cf-local', 'ship-2809-kv.json');
    const legacyKv = path.join(this.dataDir, 'ship2809-kv.json');
    this.kvPath = fs.existsSync(cfLocalKv) ? cfLocalKv : legacyKv;
    this.vaultPath = path.join(this.dataDir, 'ship2809-state.json');

    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(this.dbPath);
    try {
      fs.chmodSync(this.dbPath, 0o600);
    } catch {
      // ignore chmod failures on restricted filesystems
    }
    this.initializeSchema();
    this.seedDefaults();
  }

  private initializeSchema(): void {
    initializeSqliteWal(this.db);
    this.db.exec('PRAGMA foreign_keys = ON;');

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS knowledge_entries (
        id TEXT PRIMARY KEY,
        topic TEXT NOT NULL,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        source_url TEXT,
        source_type TEXT NOT NULL DEFAULT 'operator',
        tags_json TEXT NOT NULL DEFAULT '[]',
        confidence REAL NOT NULL DEFAULT 1.0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_knowledge_topic ON knowledge_entries(topic);
      CREATE INDEX IF NOT EXISTS idx_knowledge_category ON knowledge_entries(category);
      CREATE INDEX IF NOT EXISTS idx_knowledge_updated ON knowledge_entries(updated_at DESC);

      CREATE TABLE IF NOT EXISTS web_research_cache (
        id TEXT PRIMARY KEY,
        query_key TEXT NOT NULL UNIQUE,
        query TEXT NOT NULL,
        provider TEXT NOT NULL,
        summary TEXT NOT NULL,
        sources_json TEXT NOT NULL DEFAULT '[]',
        fetched_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        hits INTEGER NOT NULL DEFAULT 1
      );

      CREATE INDEX IF NOT EXISTS idx_web_cache_expires ON web_research_cache(expires_at DESC);

      CREATE TABLE IF NOT EXISTS subagent_missions_log (
        id TEXT PRIMARY KEY,
        directive TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'ACTIVE',
        tools_used_json TEXT NOT NULL DEFAULT '[]',
        result_summary TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_missions_updated ON subagent_missions_log(updated_at DESC);
    `);
  }

  private seedDefaults(): void {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO knowledge_entries
        (id, topic, category, title, content, source_url, source_type, tags_json, confidence, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 1.0, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        topic = excluded.topic,
        category = excluded.category,
        title = excluded.title,
        content = excluded.content,
        tags_json = excluded.tags_json,
        updated_at = excluded.updated_at
      WHERE knowledge_entries.source_type = 'system_seed'
        AND (knowledge_entries.content != excluded.content OR knowledge_entries.title != excluded.title)
    `);
    for (const entry of DEFAULT_SEED_ENTRIES) {
      stmt.run(
        entry.id,
        entry.topic,
        entry.category,
        entry.title,
        entry.content,
        entry.sourceType,
        JSON.stringify(entry.tags),
        now,
        now
      );
    }
  }

  public saveKnowledge(input: {
    id?: string;
    topic?: string;
    category?: BastillaKnowledgeEntry['category'];
    title: string;
    content: string;
    sourceUrl?: string | null;
    sourceType?: BastillaKnowledgeEntry['sourceType'];
    tags?: string[];
    confidence?: number;
  }): BastillaKnowledgeEntry {
    const now = new Date().toISOString();
    const cleanTitle = input.title.trim().slice(0, 180) || 'Wpis wiedzy Bastilla_OS';
    const cleanContent = input.content.trim().slice(0, 12_000);
    const cleanTopic = (input.topic || cleanTitle)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9ąćęłńóśźż_-]+/gi, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64) || 'general';

    const allowedCategories: Array<BastillaKnowledgeEntry['category']> = [
      'architecture',
      'mathematics',
      'security',
      'database',
      'subagent',
      'internet_research',
      'operator_note',
      'telemetry',
    ];
    const category: BastillaKnowledgeEntry['category'] =
      input.category && allowedCategories.includes(input.category) ? input.category : 'operator_note';

    const allowedSources: Array<BastillaKnowledgeEntry['sourceType']> = [
      'system_seed',
      'operator',
      'internet_live',
      'subagent',
      'vault_sync',
    ];
    const sourceType: BastillaKnowledgeEntry['sourceType'] =
      input.sourceType && allowedSources.includes(input.sourceType) ? input.sourceType : 'operator';

    const cleanTags = Array.isArray(input.tags)
      ? input.tags
          .map((t) => String(t).trim().toLowerCase().slice(0, 40))
          .filter(Boolean)
          .slice(0, 12)
      : [cleanTopic];

    const confidence =
      typeof input.confidence === 'number' && Number.isFinite(input.confidence)
        ? Math.max(0, Math.min(1, Number(input.confidence.toFixed(2))))
        : 1.0;

    const cleanSourceUrl =
      typeof input.sourceUrl === 'string' && /^https:\/\//i.test(input.sourceUrl.trim())
        ? input.sourceUrl.trim().slice(0, 500)
        : null;

    const id =
      input.id && /^[a-zA-Z0-9_-]{3,80}$/.test(input.id.trim())
        ? input.id.trim()
        : `kb-${crypto.randomBytes(5).toString('hex')}`;

    const existing = this.db
      .prepare('SELECT created_at FROM knowledge_entries WHERE id = ?')
      .get(id) as { created_at: string } | undefined;

    const createdAt = existing?.created_at || now;

    this.db
      .prepare(
        `
        INSERT INTO knowledge_entries
          (id, topic, category, title, content, source_url, source_type, tags_json, confidence, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          topic = excluded.topic,
          category = excluded.category,
          title = excluded.title,
          content = excluded.content,
          source_url = excluded.source_url,
          source_type = excluded.source_type,
          tags_json = excluded.tags_json,
          confidence = excluded.confidence,
          updated_at = excluded.updated_at
        `
      )
      .run(
        id,
        cleanTopic,
        category,
        cleanTitle,
        cleanContent,
        cleanSourceUrl,
        sourceType,
        JSON.stringify(cleanTags),
        confidence,
        createdAt,
        now
      );

    return {
      id,
      topic: cleanTopic,
      category,
      title: cleanTitle,
      content: cleanContent,
      sourceUrl: cleanSourceUrl,
      sourceType,
      tags: cleanTags,
      confidence,
      createdAt,
      updatedAt: now,
    };
  }

  private mapKnowledgeRow(row: Record<string, unknown>): BastillaKnowledgeEntry {
    return {
      id: String(row.id ?? ''),
      topic: String(row.topic ?? ''),
      category: String(row.category ?? 'operator_note') as BastillaKnowledgeEntry['category'],
      title: String(row.title ?? ''),
      content: String(row.content ?? ''),
      sourceUrl: typeof row.source_url === 'string' ? row.source_url : null,
      sourceType: String(row.source_type ?? 'operator') as BastillaKnowledgeEntry['sourceType'],
      tags: safeJsonParse<string[]>(typeof row.tags_json === 'string' ? row.tags_json : '[]', []),
      confidence: typeof row.confidence === 'number' ? row.confidence : 1,
      createdAt: String(row.created_at ?? ''),
      updatedAt: String(row.updated_at ?? ''),
    };
  }

  public searchKnowledge(query: string, limit = 12): BastillaKnowledgeEntry[] {
    const clean = query.trim();
    const safeLimit = clampLimit(limit, 12, 50);
    if (!clean) {
      return this.listKnowledge(safeLimit);
    }
    const pattern = `%${clean.toLowerCase()}%`;
    const rows = this.db
      .prepare(
        `
        SELECT id, topic, category, title, content, source_url, source_type, tags_json, confidence, created_at, updated_at
        FROM knowledge_entries
        WHERE lower(title) LIKE ?
           OR lower(content) LIKE ?
           OR lower(topic) LIKE ?
           OR lower(tags_json) LIKE ?
           OR lower(category) LIKE ?
        ORDER BY updated_at DESC
        LIMIT ?
        `
      )
      .all(pattern, pattern, pattern, pattern, pattern, safeLimit) as Array<Record<string, unknown>>;

    return rows.map((r) => this.mapKnowledgeRow(r));
  }

  public listKnowledge(limit = 20, category?: string): BastillaKnowledgeEntry[] {
    const safeLimit = clampLimit(limit, 20, 100);
    if (category && category.trim()) {
      const rows = this.db
        .prepare(
          `
          SELECT id, topic, category, title, content, source_url, source_type, tags_json, confidence, created_at, updated_at
          FROM knowledge_entries
          WHERE lower(category) = lower(?)
          ORDER BY updated_at DESC
          LIMIT ?
          `
        )
        .all(category.trim(), safeLimit) as Array<Record<string, unknown>>;
      return rows.map((r) => this.mapKnowledgeRow(r));
    }
    const rows = this.db
      .prepare(
        `
        SELECT id, topic, category, title, content, source_url, source_type, tags_json, confidence, created_at, updated_at
        FROM knowledge_entries
        ORDER BY updated_at DESC
        LIMIT ?
        `
      )
      .all(safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapKnowledgeRow(r));
  }

  public deleteKnowledge(id: string): boolean {
    const clean = id.trim();
    if (!clean) return false;
    const res = this.db.prepare('DELETE FROM knowledge_entries WHERE id = ?').run(clean);
    return Number(res.changes ?? 0) > 0;
  }

  public getCachedResearch(query: string): BastillaWebResearchRecord | null {
    const key = normalizeQueryKey(query);
    if (!key) return null;
    const nowIso = new Date().toISOString();
    const row = this.db
      .prepare(
        `
        SELECT id, query, provider, summary, sources_json, fetched_at, expires_at, hits
        FROM web_research_cache
        WHERE query_key = ? AND expires_at > ?
        LIMIT 1
        `
      )
      .get(key, nowIso) as Record<string, unknown> | undefined;

    if (!row) return null;

    this.db
      .prepare('UPDATE web_research_cache SET hits = hits + 1 WHERE id = ?')
      .run(String(row.id));

    return {
      id: String(row.id),
      query: String(row.query),
      provider: String(row.provider),
      summary: String(row.summary),
      sources: safeJsonParse<BastillaWebSource[]>(String(row.sources_json ?? '[]'), []),
      fetchedAt: String(row.fetched_at),
      expiresAt: String(row.expires_at),
      hits: Number(row.hits ?? 1) + 1,
      fromCache: true,
    };
  }

  public saveCachedResearch(input: {
    query: string;
    provider: string;
    summary: string;
    sources: BastillaWebSource[];
    ttlMinutes?: number;
  }): BastillaWebResearchRecord {
    const key = normalizeQueryKey(input.query);
    const now = new Date();
    const ttlMin = Math.max(1, Math.min(24 * 60, input.ttlMinutes ?? 30));
    const expires = new Date(now.getTime() + ttlMin * 60_000);
    const id = `web-${crypto.createHash('sha256').update(key).digest('hex').slice(0, 12)}`;
    const fetchedAt = now.toISOString();
    const expiresAt = expires.toISOString();

    this.db
      .prepare(
        `
        INSERT INTO web_research_cache
          (id, query_key, query, provider, summary, sources_json, fetched_at, expires_at, hits)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(query_key) DO UPDATE SET
          provider = excluded.provider,
          summary = excluded.summary,
          sources_json = excluded.sources_json,
          fetched_at = excluded.fetched_at,
          expires_at = excluded.expires_at,
          hits = web_research_cache.hits + 1
        `
      )
      .run(
        id,
        key,
        input.query.trim().slice(0, 300),
        input.provider.slice(0, 80),
        input.summary.slice(0, 16_000),
        JSON.stringify(input.sources.slice(0, 12)),
        fetchedAt,
        expiresAt
      );

    return {
      id,
      query: input.query.trim(),
      provider: input.provider,
      summary: input.summary,
      sources: input.sources.slice(0, 12),
      fetchedAt,
      expiresAt,
      hits: 1,
      fromCache: false,
    };
  }

  public listRecentResearch(limit = 8): BastillaWebResearchRecord[] {
    const safeLimit = clampLimit(limit, 8, 30);
    const rows = this.db
      .prepare(
        `
        SELECT id, query, provider, summary, sources_json, fetched_at, expires_at, hits
        FROM web_research_cache
        ORDER BY fetched_at DESC
        LIMIT ?
        `
      )
      .all(safeLimit) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      query: String(row.query),
      provider: String(row.provider),
      summary: String(row.summary),
      sources: safeJsonParse<BastillaWebSource[]>(String(row.sources_json ?? '[]'), []),
      fetchedAt: String(row.fetched_at),
      expiresAt: String(row.expires_at),
      hits: Number(row.hits ?? 1),
      fromCache: true,
    }));
  }

  public logMission(directive: string, status = 'ACTIVE', toolsUsed: string[] = [], resultSummary = ''): string {
    const now = new Date().toISOString();
    const id = `msn-${crypto.randomBytes(5).toString('hex')}`;
    this.db
      .prepare(
        `
        INSERT INTO subagent_missions_log (id, directive, status, tools_used_json, result_summary, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        `
      )
      .run(
        id,
        directive.trim().slice(0, 300),
        status.slice(0, 32),
        JSON.stringify(toolsUsed.slice(0, 20)),
        resultSummary.slice(0, 1000),
        now,
        now
      );
    return id;
  }

  private inspectExternalD1Stats(): {
    present: boolean;
    sizeBytes: number;
    totalRows: number;
    tableCounts: Record<string, number>;
  } {
    const tableCounts: Record<string, number> = {};
    if (!fs.existsSync(this.d1Path)) {
      return { present: false, sizeBytes: 0, totalRows: 0, tableCounts };
    }
    let sizeBytes = 0;
    try {
      sizeBytes = fs.statSync(this.d1Path).size;
    } catch {
      sizeBytes = 0;
    }

    let totalRows = 0;
    let extDb: DatabaseSync | null = null;
    try {
      extDb = new DatabaseSync(this.d1Path, { readOnly: true });
      for (const table of ALLOWED_D1_TABLES) {
        const exists = extDb
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
          .get(table) as { name?: string } | undefined;
        if (!exists?.name) {
          tableCounts[table] = 0;
          continue;
        }
        const safeTable: AllowedD1Table = table;
        const countRow = extDb.prepare(`SELECT COUNT(*) AS cnt FROM "${safeTable}"`).get() as { cnt?: number };
        const cnt = Number(countRow?.cnt ?? 0);
        tableCounts[table] = cnt;
        totalRows += cnt;
      }
    } catch {
      // ignore transient read lock
    } finally {
      try {
        extDb?.close();
      } catch {
        // ignore close errors
      }
    }

    return { present: true, sizeBytes, totalRows, tableCounts };
  }

  private inspectKvStats(): { present: boolean; sizeBytes: number; keysCount: number } {
    if (!fs.existsSync(this.kvPath)) {
      return { present: false, sizeBytes: 0, keysCount: 0 };
    }
    try {
      const stat = fs.statSync(this.kvPath);
      const raw = fs.readFileSync(this.kvPath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const keysCount = parsed && typeof parsed === 'object' ? Object.keys(parsed).length : 0;
      return { present: true, sizeBytes: stat.size, keysCount };
    } catch {
      return { present: true, sizeBytes: 0, keysCount: 0 };
    }
  }

  private inspectVaultStats(store?: ShipStateStore): {
    present: boolean;
    sizeBytes: number;
    messagesCount: number;
    learnedFactsCount: number;
    encrypted: boolean;
  } {
    let sizeBytes = 0;
    const present = fs.existsSync(this.vaultPath);
    if (present) {
      try {
        sizeBytes = fs.statSync(this.vaultPath).size;
      } catch {
        sizeBytes = 0;
      }
    }
    if (store) {
      const st = store.getState();
      return {
        present,
        sizeBytes,
        messagesCount: st.messages.length,
        learnedFactsCount: st.algorithmState.learnedFacts.length,
        encrypted: true,
      };
    }
    return {
      present,
      sizeBytes,
      messagesCount: 0,
      learnedFactsCount: 0,
      encrypted: present,
    };
  }

  public syncAllDatabases(store?: ShipStateStore): {
    ok: boolean;
    syncedFactsCount: number;
    kvMirroredKeys: number;
    telemetry: BastillaDatabaseTelemetry;
  } {
    let syncedFactsCount = 0;
    if (store) {
      const facts = store.getState().algorithmState.learnedFacts;
      for (const fact of facts.slice(0, 64)) {
        const factId = `vault-fact-${crypto
          .createHash('sha256')
          .update(`${fact.key}:${fact.value}`)
          .digest('hex')
          .slice(0, 10)}`;
        this.saveKnowledge({
          id: factId,
          topic: fact.key,
          category: 'operator_note',
          title: `Fakt operatora: ${fact.key}`,
          content: `${fact.key} = ${fact.value} (źródło: ${fact.sourceText.slice(0, 220)})`,
          sourceType: 'vault_sync',
          tags: ['vault-sync', fact.key.toLowerCase().slice(0, 32)],
        });
        syncedFactsCount += 1;
      }
    }

    // Also mirror Bastilla_OS knowledge summary into FileBackedKV if present or create safely
    let kvMirroredKeys = 0;
    try {
      let kvObj: Record<string, { value: string; expiration?: number }> = {};
      if (fs.existsSync(this.kvPath)) {
        kvObj = safeJsonParse(fs.readFileSync(this.kvPath, 'utf8'), {});
      }
      const knowledgeCountRow = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM knowledge_entries')
        .get() as { cnt?: number };
      const cacheCountRow = this.db
        .prepare('SELECT COUNT(*) AS cnt FROM web_research_cache')
        .get() as { cnt?: number };
      kvObj['bastilla:max:sync_meta'] = {
        value: JSON.stringify({
          syncedAt: new Date().toISOString(),
          knowledgeEntries: Number(knowledgeCountRow?.cnt ?? 0),
          webCacheEntries: Number(cacheCountRow?.cnt ?? 0),
          commander: 'Bastilla_OS Orbital Core',
        }),
      };
      fs.writeFileSync(this.kvPath, JSON.stringify(kvObj, null, 2), { encoding: 'utf8', mode: 0o600 });
      kvMirroredKeys = Object.keys(kvObj).length;
    } catch {
      // ignore KV mirror write error
    }

    this.lastSyncAt = new Date().toISOString();
    this.totalSyncRuns += 1;
    const telemetry = this.getUnifiedTelemetry(store);

    return {
      ok: true,
      syncedFactsCount,
      kvMirroredKeys,
      telemetry,
    };
  }

  public getUnifiedTelemetry(store?: ShipStateStore): BastillaDatabaseTelemetry {
    const kbRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM knowledge_entries').get() as { cnt?: number };
    const cacheRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM web_research_cache').get() as { cnt?: number };
    const missionRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM subagent_missions_log').get() as { cnt?: number };

    let kbSizeBytes = 0;
    try {
      kbSizeBytes = fs.statSync(this.dbPath).size;
    } catch {
      kbSizeBytes = 0;
    }

    const d1 = this.inspectExternalD1Stats();
    const kv = this.inspectKvStats();
    const vault = this.inspectVaultStats(store);

    return {
      status: 'UNIFIED_SQLITE_ONLINE',
      engine: 'Node.js SQLite WAL + Cloudflare D1 + KV + Dual-AEAD Vault',
      knowledgeDbPath: 'data/bastilla-knowledge.sqlite',
      knowledgeEntriesCount: Number(kbRow?.cnt ?? 0),
      webCacheEntriesCount: Number(cacheRow?.cnt ?? 0),
      missionsLoggedCount: Number(missionRow?.cnt ?? 0),
      knowledgeDbSizeBytes: kbSizeBytes,
      d1Database: {
        present: d1.present,
        path: path.relative(this.workspaceRoot, this.d1Path).replace(/\\/g, '/'),
        totalRows: d1.totalRows,
        sizeBytes: d1.sizeBytes,
        tableCounts: d1.tableCounts,
      },
      kvStore: {
        present: kv.present,
        path: path.relative(this.workspaceRoot, this.kvPath).replace(/\\/g, '/'),
        keysCount: kv.keysCount,
        sizeBytes: kv.sizeBytes,
      },
      encryptedVault: {
        present: vault.present,
        path: 'data/ship2809-state.json',
        encrypted: vault.encrypted,
        messagesCount: vault.messagesCount,
        learnedFactsCount: vault.learnedFactsCount,
        sizeBytes: vault.sizeBytes,
      },
      recentEntries: this.listKnowledge(5).map((e) => ({
        id: e.id,
        title: e.title,
        category: e.category,
        sourceType: e.sourceType,
        updatedAt: e.updatedAt,
      })),
      totalSyncRuns: this.totalSyncRuns,
      lastSyncAt: this.lastSyncAt,
      updatedAt: new Date().toISOString(),
    };
  }

  public close(): void {
    try {
      this.db.close();
    } catch {
      // ignore
    }
  }
}

export const shipBastillaKnowledgeDb = new BastillaKnowledgeDatabase(process.cwd());
