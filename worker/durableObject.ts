import {explicitVerifiedQuestion} from '../ars28/verified';
import { sha256Hex } from './security';
import { validateRelayImage, type RelayImage } from '../src/lib/relayMedia';
import type { CfDurableObjectState, System2810Env } from './types';
import { AISTUDIO_HOST, DEBIAN_HOST, RELAY_HOSTS, RELAY_HOST_HEADER, RELAY_CREDENTIAL_HEADER, RELAY_LEGACY_HEADER, relayHostConfiguration, isRelayHost, type RelayHostId, type RelayProtocol } from '../src/lib/relayHosts';

export interface AsdnsEdgeEntry {
  seq: number;
  prevHash: string;
  stateHash: string;
  nodeId: string;
  agentId: string;
  stateKey: string;
  stateValueJson: string;
  ts: string;
}

interface RelayJob {
  id: string;
  digest: string;
  created: number;
  state: 'queued' | 'claimed' | 'done' | 'failed' | 'expired';
  question?: string;
  context?: string;
  kind?: 'image_test';
  claim?: string;
  claimed?: number;
  claimHost?: RelayHostId | 'external-direct';
  claimCredential?: string; // internal fingerprint only; never returned
  claimMarked?: boolean; // durable hashed execution marker persisted before dispatch
  claimProtocol?: RelayProtocol;
  fence?: string;
  failureCode?: string;
  result?: unknown;
  resultMeta?: { model: string; provider: string; length: number };
  finished?: number;
}

interface RelayHeartbeat { at: number; credential: string; protocol: RelayProtocol; }
interface RelayState {
  lastPoll: number; // legacy storage; never infer a current authenticated heartbeat from this alone
  hosts?: Partial<Record<RelayHostId, RelayHeartbeat>>;
  lastRequest: number;
  windowStart: number;
  windowCount: number;
  jobs: RelayJob[];
}

interface WalStatus {
  walMode: 'DO_SQLITE_WAL' | 'DO_KV_FALLBACK';
  lastCheckpointAt: string | null;
  checkpointCount: number;
  lastSyncHeadSha: string | null;
}

const RELAY_KEY = 'preview_relay_v1';
// Store each image separately, not inside the aggregate queue storage value.
const relayImageKey = (id: string) => 'preview_relay_image_v1:' + id;
// Privacy-preserving lifetime dedupe: only the hashed opaque request ID; no
// payload, identity, result, token or timestamps. Never auto-retry a spent ID.
const relayExecutionKey = async (id: string) => 'preview_relay_execution_v1:' + await sha256Hex(id);
const ASDNS_KEY = 'asdns_ledger_v1';
const WAL_KEY = 'wal_status_v1';
const REVOKED_SESSIONS_KEY = 'mcp_revoked_sessions_v1';
const RESEARCH_KEY = 'research_results_v1';
const MAX_JOBS = 128;
const MAX_RESEARCH_RESULTS = 50;
const RETENTION_MS = 24 * 3600_000;
const CONTENT_TTL_MS = 10 * 60_000;
const ACTIVE_TTL_MS = 90_000;
const ONLINE_TTL_MS = 50_000;
const GENESIS_HASH = '0'.repeat(64);

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function validId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(v);
}

function bounded(v: unknown, maxLen: number): v is string {
  return typeof v === 'string' && v.length <= maxLen;
}
function activeDeadline(j: RelayJob): number { return (j.state === 'claimed' ? j.claimed ?? j.created : j.created) + ACTIVE_TTL_MS; }
// Read-only capacity diagnostics. Preserve existing per-minute, active, and
// retention budgets; never discard history or authorize extra inference.
function relayCapacity(s: RelayState, now: number, archiveEnabled = false) {
  const active = s.jobs.filter(j => j.state === 'queued' || j.state === 'claimed');
  const rateUsed = now - s.windowStart >= 60_000 ? 0 : s.windowCount;
  const blockers: { reason: string; availableBy: number }[] = [];
  if (rateUsed >= 6) blockers.push({ reason: 'MINUTE_RATE_LIMIT', availableBy: s.windowStart + 60_000 });
  if (active.length >= 6) {
    const dates = active.map(activeDeadline).sort((a,b) => a-b);
    blockers.push({ reason: 'ACTIVE_QUEUE_LIMIT', availableBy: dates[active.length - 6] });
  }
  if (s.jobs.length >= MAX_JOBS) {
    const dates = s.jobs.map(j => archiveEnabled && j.finished !== undefined && j.state !== 'queued' && j.state !== 'claimed' ? Math.min(j.created + RETENTION_MS, j.finished + CONTENT_TTL_MS) : j.created + RETENTION_MS).sort((a,b) => a-b);
    blockers.push({ reason: 'RETAINED_HISTORY_LIMIT', availableBy: dates[s.jobs.length - MAX_JOBS] });
  }
  const retryAfterMs = blockers.length ? Math.max(1000, ...blockers.map(b => b.availableBy - now)) : 0;
  return { rateUsed, rateLimit: 6, active: active.length, activeLimit: 6, retained: s.jobs.length,
    retainedLimit: MAX_JOBS, canAccept: blockers.length === 0, blockers: blockers.map(b => b.reason),
    retryAfterMs, retryAt: retryAfterMs ? new Date(now + retryAfterMs).toISOString() : null };
}
function relayLimitResponse(s: RelayState, now: number, archiveEnabled = false) {
  const capacity = relayCapacity(s, now, archiveEnabled);
  return Response.json({ ok: false, code: 'RELAY_LIMIT', ...capacity }, {
    status: 429, headers: { 'Retry-After': String(Math.max(1, Math.ceil(capacity.retryAfterMs / 1000))) },
  });
}
function claimHost(j: RelayJob): RelayHostId | 'external-direct' | undefined {
  return j.claimHost ?? (j.claim || j.claimed ? AISTUDIO_HOST : undefined);
}

export class System2810CoordinatorDO {
  private readonly state: CfDurableObjectState;
  private readonly env: System2810Env;
  private tail: Promise<unknown> = Promise.resolve();
  private sqlInitialized = false;
  private readonly rateHits = new Map<string, number[]>();

  constructor(state: CfDurableObjectState, env: System2810Env) {
    this.state = state;
    this.env = env;
  }

  private serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn, fn);
    this.tail = run.catch(() => {});
    return run;
  }

  private ensureSqlSchema(): void {
    if (this.sqlInitialized || !this.state.storage.sql) return;
    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS asdns_ledger (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        prev_hash TEXT NOT NULL,
        state_hash TEXT NOT NULL UNIQUE,
        node_id TEXT NOT NULL,
        agent_id TEXT NOT NULL,
        state_key TEXT NOT NULL,
        state_value_json TEXT NOT NULL,
        ts TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS wal_checkpoints (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        head_seq INTEGER NOT NULL,
        head_hash TEXT NOT NULL,
        sync_head_sha TEXT
      );
      CREATE TABLE IF NOT EXISTS research_results (
        run_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        executed_at TEXT NOT NULL
      );
    `);
    this.sqlInitialized = true;
  }

  private async loadAsdnsEntries(): Promise<AsdnsEdgeEntry[]> {
    this.ensureSqlSchema();
    if (this.state.storage.sql) {
      const rows = this.state.storage.sql
        .exec<{
          seq: number;
          prev_hash: string;
          state_hash: string;
          node_id: string;
          agent_id: string;
          state_key: string;
          state_value_json: string;
          ts: string;
        }>(
          'SELECT seq, prev_hash, state_hash, node_id, agent_id, state_key, state_value_json, ts FROM asdns_ledger ORDER BY seq ASC'
        )
        .toArray();
      return rows.map((r) => ({
        seq: r.seq,
        prevHash: r.prev_hash,
        stateHash: r.state_hash,
        nodeId: r.node_id,
        agentId: r.agent_id,
        stateKey: r.state_key,
        stateValueJson: r.state_value_json,
        ts: r.ts,
      }));
    }
    return (await this.state.storage.get<AsdnsEdgeEntry[]>(ASDNS_KEY)) ?? [];
  }

  private async verifyAsdnsChain(): Promise<{
    valid: boolean;
    entriesCount: number;
    headSeq: number;
    headHash: string;
    activeState: Record<string, unknown>;
    brokenAtSeq: number | null;
  }> {
    const entries = await this.loadAsdnsEntries();
    let expectedPrev = GENESIS_HASH;
    const activeState: Record<string, unknown> = {};
    for (const e of entries) {
      if (e.prevHash !== expectedPrev) {
        return {
          valid: false,
          entriesCount: entries.length,
          headSeq: entries.at(-1)?.seq ?? 0,
          headHash: entries.at(-1)?.stateHash ?? GENESIS_HASH,
          activeState,
          brokenAtSeq: e.seq,
        };
      }
      const computed = await sha256Hex(
        JSON.stringify({
          prevHash: e.prevHash,
          nodeId: e.nodeId,
          agentId: e.agentId,
          stateKey: e.stateKey,
          stateValueJson: e.stateValueJson,
          ts: e.ts,
        })
      );
      if (computed !== e.stateHash) {
        return {
          valid: false,
          entriesCount: entries.length,
          headSeq: entries.at(-1)?.seq ?? 0,
          headHash: entries.at(-1)?.stateHash ?? GENESIS_HASH,
          activeState,
          brokenAtSeq: e.seq,
        };
      }
      expectedPrev = e.stateHash;
      try {
        activeState[e.stateKey] = JSON.parse(e.stateValueJson);
      } catch {
        activeState[e.stateKey] = e.stateValueJson;
      }
    }
    return {
      valid: true,
      entriesCount: entries.length,
      headSeq: entries.at(-1)?.seq ?? 0,
      headHash: expectedPrev,
      activeState,
      brokenAtSeq: null,
    };
  }

  private async appendAsdnsEntry(input: {
    nodeId: string;
    agentId: string;
    stateKey: string;
    stateValue: unknown;
  }): Promise<AsdnsEdgeEntry> {
    const entries = await this.loadAsdnsEntries();
    const prevHash = entries.at(-1)?.stateHash ?? GENESIS_HASH;
    const ts = new Date().toISOString();
    const stateValueJson = JSON.stringify(input.stateValue ?? null);
    const stateHash = await sha256Hex(
      JSON.stringify({
        prevHash,
        nodeId: input.nodeId,
        agentId: input.agentId,
        stateKey: input.stateKey,
        stateValueJson,
        ts,
      })
    );

    if (this.state.storage.sql) {
      this.state.storage.sql.exec(
        'INSERT INTO asdns_ledger (prev_hash, state_hash, node_id, agent_id, state_key, state_value_json, ts) VALUES (?, ?, ?, ?, ?, ?, ?)',
        prevHash,
        stateHash,
        input.nodeId,
        input.agentId,
        input.stateKey,
        stateValueJson,
        ts
      );
      const inserted = this.state.storage.sql
        .exec<{ seq: number }>('SELECT seq FROM asdns_ledger WHERE state_hash = ?', stateHash)
        .toArray();
      return {
        seq: inserted[0]?.seq ?? entries.length + 1,
        prevHash,
        stateHash,
        nodeId: input.nodeId,
        agentId: input.agentId,
        stateKey: input.stateKey,
        stateValueJson,
        ts,
      };
    }

    const next: AsdnsEdgeEntry = {
      seq: (entries.at(-1)?.seq ?? 0) + 1,
      prevHash,
      stateHash,
      nodeId: input.nodeId,
      agentId: input.agentId,
      stateKey: input.stateKey,
      stateValueJson,
      ts,
    };
    const boundedList = [...entries.slice(-199), next];
    await this.state.storage.put(ASDNS_KEY, boundedList);
    return next;
  }

  private async runWalCheckpoint(syncHeadSha?: string | null): Promise<WalStatus & { headSeq: number; headHash: string }> {
    this.ensureSqlSchema();
    const chain = await this.verifyAsdnsChain();
    const now = new Date().toISOString();
    const prevWal = (await this.state.storage.get<WalStatus>(WAL_KEY)) ?? {
      walMode: this.state.storage.sql ? 'DO_SQLITE_WAL' : 'DO_KV_FALLBACK',
      lastCheckpointAt: null,
      checkpointCount: 0,
      lastSyncHeadSha: null,
    };
    const nextWal: WalStatus = {
      walMode: this.state.storage.sql ? 'DO_SQLITE_WAL' : 'DO_KV_FALLBACK',
      lastCheckpointAt: now,
      checkpointCount: prevWal.checkpointCount + 1,
      lastSyncHeadSha: syncHeadSha ?? prevWal.lastSyncHeadSha,
    };
    if (this.state.storage.sql) {
      this.state.storage.sql.exec(
        'INSERT INTO wal_checkpoints (ts, head_seq, head_hash, sync_head_sha) VALUES (?, ?, ?, ?)',
        now,
        chain.headSeq,
        chain.headHash,
        nextWal.lastSyncHeadSha
      );
    }
    await this.state.storage.put(WAL_KEY, nextWal);
    return { ...nextWal, headSeq: chain.headSeq, headHash: chain.headHash };
  }

  private async loadRelay(): Promise<RelayState> {
    const now = Date.now();
    const s = (await this.state.storage.get<RelayState>(RELAY_KEY)) ?? {
      lastPoll: 0,
      lastRequest: 0,
      windowStart: 0,
      windowCount: 0,
      jobs: [],
    };
    for (const job of s.jobs) {
      // Migrate old execution records before removing content/retired jobs.
      if (!job.claimMarked && (job.claimed !== undefined || job.state === 'claimed' || job.state === 'done' || job.state === 'failed')) {
        await this.state.storage.put(await relayExecutionKey(job.id), true);
        job.claimMarked = true;
      }
      if (now - job.created >= RETENTION_MS && job.kind === 'image_test') await this.state.storage.delete(relayImageKey(job.id));
    }
    s.jobs = s.jobs.filter((j) => now - j.created < RETENTION_MS);
    for (const j of s.jobs) {
      if ((j.state === 'queued' || j.state === 'claimed') && now >= activeDeadline(j)) {
        j.state = 'expired';
        j.finished = now;
        delete j.question;
        delete j.context;
        delete j.claim;
        delete j.fence;
        delete j.claimCredential;
      }
      if (j.finished && now - j.finished >= CONTENT_TTL_MS) {
        if (j.kind === 'image_test' && j.result !== undefined) await this.state.storage.delete(relayImageKey(j.id));
        delete j.result;
        delete j.question;
        delete j.context;
        delete j.claim;
        delete j.fence;
        delete j.claimCredential;
      }
    }
    // Separate expired result metadata from the bounded live queue.
    // The existing 24-hour retention, execution markers and rate limits remain.
    // If SQLite is unavailable or archival fails, never discard queue entries.
    if (this.state.storage.sql && now - this.lastArchiveCleanup >= 60_000) {
      this.ensureRelayArchive();
      this.state.storage.sql.exec('DELETE FROM relay_archive_v1 WHERE created <= ?', now - RETENTION_MS);
      this.lastArchiveCleanup = now;
    }
    if (s.jobs.length >= MAX_JOBS && this.state.storage.sql) {
      this.ensureRelayArchive();
      const removable = s.jobs.filter(j =>
        j.state !== 'queued' && j.state !== 'claimed' && j.finished !== undefined &&
        now - j.finished >= CONTENT_TTL_MS && j.result === undefined);
      for (const j of removable) {
        this.state.storage.sql.exec(
          'INSERT OR IGNORE INTO relay_archive_v1 (id, created, payload) VALUES (?, ?, ?)',
          j.id, j.created, JSON.stringify(j));
      }
      const ids = new Set(removable.map(j => j.id));
      s.jobs = s.jobs.filter(j => !ids.has(j.id));
    }
    return s;
  }

  private relayArchiveInitialized = false;
  private lastArchiveCleanup = 0;
  private ensureRelayArchive(): void {
    if (this.relayArchiveInitialized || !this.state.storage.sql) return;
    this.state.storage.sql.exec('CREATE TABLE IF NOT EXISTS relay_archive_v1 (id TEXT PRIMARY KEY, created INTEGER NOT NULL, payload TEXT NOT NULL)');
    this.state.storage.sql.exec('CREATE INDEX IF NOT EXISTS relay_archive_created_v1 ON relay_archive_v1(created)');
    this.relayArchiveInitialized = true;
  }
  private readArchived(id: string, now: number): RelayJob | undefined {
    if (!this.state.storage.sql) return undefined;
    this.ensureRelayArchive();
    const row = this.state.storage.sql.exec<{payload:string}>(
      'SELECT payload FROM relay_archive_v1 WHERE id = ? AND created > ?', id, now - RETENTION_MS).toArray()[0];
    return row ? JSON.parse(row.payload) as RelayJob : undefined;
  }
  private archivedHistory(now: number, limit: number): { jobs: RelayJob[]; count: number } {
    if (!this.state.storage.sql) return { jobs: [], count: 0 };
    this.ensureRelayArchive();
    const db = this.state.storage.sql;
    db.exec('DELETE FROM relay_archive_v1 WHERE created <= ?', now - RETENTION_MS);
    const jobs = db.exec<{payload:string}>(
      'SELECT payload FROM relay_archive_v1 ORDER BY created DESC, id LIMIT ?', limit).toArray()
      .map(row => JSON.parse(row.payload) as RelayJob);
    const count = db.exec<{count:number}>('SELECT COUNT(*) AS count FROM relay_archive_v1').toArray()[0]?.count ?? 0;
    return { jobs, count };
  }

  private async routingSnapshot(s: RelayState, now: number) {
    const config = relayHostConfiguration(this.env);
    const current = await Promise.all(config.credentials.map(async c => ({ ...c, fingerprint: await sha256Hex(c.token) })));
    const hosts = RELAY_HOSTS.map(hostId => {
      const heartbeat = s.hosts?.[hostId];
      const authenticated = heartbeat && Number.isFinite(heartbeat.at) && heartbeat.at > 0 && heartbeat.at <= now &&
        current.some(c => c.hostId === hostId && c.fingerprint === heartbeat.credential);
      const lastContactAt = authenticated ? new Date(heartbeat!.at).toISOString() : null;
      return { hostId, configured: config.configured(hostId), eligible: config.eligible(hostId),
        online: Boolean(authenticated && now - heartbeat!.at < ONLINE_TTL_MS), lastContactAt,
        protocol: authenticated ? heartbeat!.protocol : null };
    });
    const selected = hosts.find(host => host.hostId === config.primaryHost && host.eligible && host.online)
      ?? hosts.find(host => host.hostId === AISTUDIO_HOST && host.eligible && host.online);
    const mostRecent = hosts.filter(host => host.eligible && host.lastContactAt).map(host => host.lastContactAt!).sort().at(-1) ?? null;
    const active = s.jobs.find(j => j.state === 'claimed');
    return { hosts, primaryHost: config.primaryHost, selectedHost: selected?.hostId ?? null,
      configError: config.error, agentOnline: Boolean(selected), lastContactAt: selected?.lastContactAt ?? mostRecent,
      activeClaimHost: active ? claimHost(active) ?? null : null, inferenceVerified: false };
  }

  private async authenticatedHost(request: Request) {
    const host = request.headers.get(RELAY_HOST_HEADER);
    const fingerprint = request.headers.get(RELAY_CREDENTIAL_HEADER);
    const legacy = request.headers.get(RELAY_LEGACY_HEADER);
    if (!isRelayHost(host) || !fingerprint || !/^[0-9a-f]{64}$/.test(fingerprint) || (legacy !== 'true' && legacy !== 'false')) return null;
    const config = relayHostConfiguration(this.env);
    for (const candidate of config.credentials) {
      if (candidate.hostId === host && candidate.legacy === (legacy === 'true') && await sha256Hex(candidate.token) === fingerprint) {
        return { hostId: host, fingerprint, legacy: candidate.legacy };
      }
    }
    return null;
  }

  private async saveRelay(s: RelayState): Promise<void> {
    await this.state.storage.put(RELAY_KEY, s);
    if (this.state.storage.setAlarm && (s.jobs.length > 0 || this.state.storage.sql)) {
      const now = Date.now();
      this.ensureRelayArchive();
      const archivedOldest = this.state.storage.sql?.exec<{created:number}>('SELECT MIN(created) AS created FROM relay_archive_v1').toArray()[0]?.created;
      const next = Math.min(
        typeof archivedOldest === 'number' ? archivedOldest + RETENTION_MS : Infinity,
        ...s.jobs.map((j) =>
          j.state === 'queued' || j.state === 'claimed'
            ? activeDeadline(j)
            : j.result !== undefined
              ? (j.finished ?? j.created) + CONTENT_TTL_MS
              : j.created + RETENTION_MS
        )
      );
      if (Number.isFinite(next)) await this.state.storage.setAlarm(Math.max(now + 1000, next));
    }
  }

  public async alarm(): Promise<void> {
    await this.serialized(async () => {
      this.lastArchiveCleanup = 0;
      const s = await this.loadRelay();
      await this.saveRelay(s);
    });
  }

  public async fetch(request: Request): Promise<Response> {
    return this.serialized(async () => {
      const url = new URL(request.url);
      const path = url.pathname;

      if (path === '/do/rate-limit' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          key?: string;
          windowMs?: number;
          maxRequests?: number;
        };
        const key = String(body.key || 'default');
        const windowMs = Math.max(1000, Number(body.windowMs || 60_000));
        const maxRequests = Math.max(1, Number(body.maxRequests || 120));
        const now = Date.now();
        const hits = (this.rateHits.get(key) || []).filter((ts) => now - ts < windowMs);
        if (hits.length >= maxRequests) {
          this.rateHits.set(key, hits);
          const oldest = hits[0] ?? now;
          return Response.json({
            allowed: false,
            retryAfterSeconds: Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000)),
          });
        }
        hits.push(now);
        this.rateHits.set(key, hits);
        return Response.json({ allowed: true, retryAfterSeconds: 0 });
      }

      if (path === '/do/arsdns/status' && request.method === 'GET') {
        const chain = await this.verifyAsdnsChain();
        const wal = (await this.state.storage.get<WalStatus>(WAL_KEY)) ?? {
          walMode: this.state.storage.sql ? 'DO_SQLITE_WAL' : 'DO_KV_FALLBACK',
          lastCheckpointAt: null,
          checkpointCount: 0,
          lastSyncHeadSha: null,
        };
        return Response.json({ ok: true, worker: this.env.CLOUDFLARE_WORKER_NAME || 'system-2810', ...chain, wal });
      }

      if (path === '/do/arsdns/verify' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          stateKey?: string;
          stateValue?: unknown;
          syncHeadSha?: string | null;
        };
        const entry = await this.appendAsdnsEntry({
          nodeId: 'system-2810-edge-verify',
          agentId: 'bastilla-mitek',
          stateKey: typeof body.stateKey === 'string' && body.stateKey.trim() ? body.stateKey.trim() : 'system2810.edge.attestation',
          stateValue: body.stateValue ?? {
            worker: this.env.CLOUDFLARE_WORKER_NAME || 'system-2810',
            repository: this.env.GITHUB_REPOSITORY || 'u6930438163-code/2809',
            branch: this.env.GITHUB_BRANCH || 'main',
            verifiedAt: new Date().toISOString(),
          },
        });
        const wal = await this.runWalCheckpoint(typeof body.syncHeadSha === 'string' ? body.syncHeadSha : null);
        const chain = await this.verifyAsdnsChain();
        return Response.json({ ok: chain.valid, entry, chain, wal });
      }

      if (path === '/do/wal/checkpoint' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { syncHeadSha?: string | null };
        const wal = await this.runWalCheckpoint(typeof body.syncHeadSha === 'string' ? body.syncHeadSha : null);
        return Response.json({ ok: true, ...wal });
      }

      if (path === '/do/mcp/revoke' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { sessionHash?: string; expiresAtMs?: number };
        const hash = typeof body.sessionHash === 'string' ? body.sessionHash.trim() : '';
        if (!/^[0-9a-f]{64}$/.test(hash)) {
          return Response.json({ ok: false, code: 'INVALID_SESSION_HASH' }, { status: 400 });
        }
        const now = Date.now();
        const exp = typeof body.expiresAtMs === 'number' && Number.isFinite(body.expiresAtMs)
          ? Math.max(now + 60_000, Math.min(now + 2 * 3600_000, Math.round(body.expiresAtMs)))
          : now + 30 * 60_000;
        const map = (await this.state.storage.get<Record<string, number>>(REVOKED_SESSIONS_KEY)) ?? {};
        for (const [k, v] of Object.entries(map)) {
          if (v <= now) delete map[k];
        }
        map[hash] = exp;
        const keys = Object.keys(map);
        if (keys.length > 256) {
          keys.sort((a, b) => map[a] - map[b]).slice(0, keys.length - 256).forEach((k) => delete map[k]);
        }
        await this.state.storage.put(REVOKED_SESSIONS_KEY, map);
        return Response.json({ ok: true });
      }

      if (path === '/do/mcp/is-revoked' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { sessionHash?: string };
        const hash = typeof body.sessionHash === 'string' ? body.sessionHash.trim() : '';
        if (!/^[0-9a-f]{64}$/.test(hash)) {
          return Response.json({ revoked: false });
        }
        const map = (await this.state.storage.get<Record<string, number>>(REVOKED_SESSIONS_KEY)) ?? {};
        const exp = map[hash];
        return Response.json({ revoked: typeof exp === 'number' && exp > Date.now() });
      }

      if (path === '/do/research/save' && request.method === 'POST') {
        const body = (await request.json().catch(() => null)) as {
          runId?: string;
          projectId?: string;
          sha256?: string;
          executedAt?: string;
          payload?: unknown;
        } | null;
        if (
          !body ||
          typeof body.runId !== 'string' ||
          !/^[A-Za-z0-9_-]{8,80}$/.test(body.runId) ||
          typeof body.projectId !== 'string' ||
          !/^[a-z0-9-]{2,40}$/.test(body.projectId) ||
          typeof body.sha256 !== 'string' ||
          !/^[0-9a-f]{64}$/.test(body.sha256)
        ) {
          return Response.json({ ok: false, code: 'INVALID_RESEARCH_RECORD' }, { status: 400 });
        }
        const executedAt = typeof body.executedAt === 'string' ? body.executedAt : new Date().toISOString();
        const payloadJson = JSON.stringify(body.payload ?? {});
        if (payloadJson.length > 32 * 1024) {
          return Response.json({ ok: false, code: 'RESEARCH_PAYLOAD_TOO_LARGE' }, { status: 413 });
        }
        this.ensureSqlSchema();
        if (this.state.storage.sql) {
          this.state.storage.sql.exec(
            'INSERT OR REPLACE INTO research_results (run_id, project_id, payload_json, sha256, executed_at) VALUES (?, ?, ?, ?, ?)',
            body.runId,
            body.projectId,
            payloadJson,
            body.sha256,
            executedAt
          );
          this.state.storage.sql.exec(
            'DELETE FROM research_results WHERE run_id NOT IN (SELECT run_id FROM research_results ORDER BY executed_at DESC LIMIT ?)',
            MAX_RESEARCH_RESULTS
          );
        } else {
          const list = (await this.state.storage.get<Array<{ runId: string; projectId: string; payloadJson: string; sha256: string; executedAt: string }>>(RESEARCH_KEY)) ?? [];
          const filtered = list.filter((item) => item.runId !== body.runId);
          filtered.unshift({ runId: body.runId, projectId: body.projectId, payloadJson, sha256: body.sha256, executedAt });
          await this.state.storage.put(RESEARCH_KEY, filtered.slice(0, MAX_RESEARCH_RESULTS));
        }
        return Response.json({ ok: true, runId: body.runId });
      }

      if (path === '/do/research/list' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { projectId?: string; limit?: number };
        const limit = Math.max(1, Math.min(MAX_RESEARCH_RESULTS, Number(body.limit || 20) || 20));
        const projectId = typeof body.projectId === 'string' && body.projectId.trim() ? body.projectId.trim().toLowerCase() : null;
        this.ensureSqlSchema();
        if (this.state.storage.sql) {
          const rows = projectId
            ? this.state.storage.sql
                .exec<{ run_id: string; project_id: string; payload_json: string; sha256: string; executed_at: string }>(
                  'SELECT run_id, project_id, payload_json, sha256, executed_at FROM research_results WHERE project_id = ? ORDER BY executed_at DESC LIMIT ?',
                  projectId,
                  limit
                )
                .toArray()
            : this.state.storage.sql
                .exec<{ run_id: string; project_id: string; payload_json: string; sha256: string; executed_at: string }>(
                  'SELECT run_id, project_id, payload_json, sha256, executed_at FROM research_results ORDER BY executed_at DESC LIMIT ?',
                  limit
                )
                .toArray();
          return Response.json({
            ok: true,
            results: rows.map((r) => {
              let parsed: unknown = null;
              try { parsed = JSON.parse(r.payload_json); } catch { parsed = null; }
              return { runId: r.run_id, projectId: r.project_id, sha256: r.sha256, executedAt: r.executed_at, result: parsed };
            }),
          });
        }
        const list = (await this.state.storage.get<Array<{ runId: string; projectId: string; payloadJson: string; sha256: string; executedAt: string }>>(RESEARCH_KEY)) ?? [];
        const filtered = (projectId ? list.filter((item) => item.projectId === projectId) : list).slice(0, limit);
        return Response.json({
          ok: true,
          results: filtered.map((r) => {
            let parsed: unknown = null;
            try { parsed = JSON.parse(r.payloadJson); } catch { parsed = null; }
            return { runId: r.runId, projectId: r.projectId, sha256: r.sha256, executedAt: r.executedAt, result: parsed };
          }),
        });
      }

      if (path.startsWith('/do/relay/')) {
        const sub = path.slice('/do/relay/'.length);
        const now = Date.now();
        const s = await this.loadRelay();
        const reply = (status: number, code: string) => Response.json({ ok: false, code }, { status });

        if (sub === 'status' && request.method === 'GET') {
          await this.saveRelay(s);
          return Response.json({
            ok: true,
            mode: 'outbound-preview',
            worker: this.env.CLOUDFLARE_WORKER_NAME || 'system-2810',
            ...await this.routingSnapshot(s, now),
            capacity: relayCapacity(s, now, !!this.state.storage.sql),
          });
        }
        if (sub === 'history' && request.method === 'POST') {
          const hBody = await request.json().catch(() => ({})) as { limit?: number };
          const limit = Math.max(1, Math.min(50, Number(hBody?.limit || 20) || 20));
          await this.saveRelay(s);
          const archived = this.archivedHistory(now, limit);
          const entries = [...s.jobs, ...archived.jobs.filter(j => !s.jobs.some(x => x.id === j.id))]
            .sort((a, b) => b.created - a.created)
            .slice(0, limit)
            .map((j) => ({
              requestId: j.id,
              state: j.state,
              kind: j.kind ?? 'text',
              hostId: claimHost(j) ?? null,
              createdAt: new Date(j.created).toISOString(),
              claimedAt: j.claimed ? new Date(j.claimed).toISOString() : null,
              finishedAt: j.finished ? new Date(j.finished).toISOString() : null,
              failureCode: j.failureCode ?? null,
              hasResult: j.state === 'done' && j.result !== undefined,
              model: j.resultMeta?.model ?? null,
              provider: j.resultMeta?.provider ?? null,
              resultLength: j.resultMeta?.length ?? null,
            }));
          return Response.json({ ok: true, count: entries.length, totalRetained: s.jobs.length + archived.count, entries });
        }
        if (request.method !== 'POST') return reply(405, 'METHOD_NOT_ALLOWED');
        const b = await request.json().catch(() => null);
        if (!isRecord(b)) return reply(400, 'INVALID_REQUEST');

        if (sub === 'ask') {
          if (!validId(b.requestId) || !bounded(b.question, 2000) || !b.question.trim() || !(b.context === undefined || bounded(b.context, 8000))) {
            return reply(400, 'INVALID_QUESTION');
          }
          if (b.kind !== undefined && b.kind !== 'text' && b.kind !== 'image_test') return reply(400, 'INVALID_RELAY_KIND');
          const imageTest = b.kind === 'image_test';
          if (b.image !== undefined) return reply(400, 'UNEXPECTED_IMAGE_UPLOAD');
          if (/^\/2809(?:\s|$)/i.test(b.question.trim())) return reply(400, 'TEXT_ONLY_RELAY');
          const hash = await sha256Hex(JSON.stringify(imageTest ? ['image_test', b.question, String(b.context ?? '')] : [b.question, String(b.context ?? '')]));
          const old = s.jobs.find((j) => j.id === b.requestId) ?? this.readArchived(b.requestId, now);
          if (old) {
            await this.saveRelay(s);
            return old.digest !== hash
              ? reply(409, 'REQUEST_ID_CONFLICT')
              : Response.json({ ok: true, requestId: old.id, state: old.state, ...(old.kind ? { kind: old.kind } : {}) }, { status: old.state === 'done' ? 200 : 202 });
          }
          if (await this.state.storage.get(await relayExecutionKey(b.requestId))) return reply(409, 'REQUEST_ID_ALREADY_EXECUTED');
          const routing = await this.routingSnapshot(s, now);
          if (!routing.agentOnline) return reply(503, 'PREVIEW_OFFLINE');
          if (now - s.windowStart >= 60_000) {
            s.windowStart = now;
            s.windowCount = 0;
          }
          if (!relayCapacity(s, now, !!this.state.storage.sql).canAccept) {
            await this.saveRelay(s);
            return relayLimitResponse(s, now, !!this.state.storage.sql);
          }
          s.windowCount++;
          s.lastRequest = now;
          // Authorized explicit typed ARS28 command uses the same quota,
          // idempotency, archival and result lifecycle as a normal relay job.
          // No context, model-generated command, or arbitrary shell is executed.
          const verified = !imageTest ? explicitVerifiedQuestion(b.question) : null;
          if (verified !== null) {
            const result = {reply:JSON.stringify(verified),model:'none (deterministic computation)',provider:'Local ARS28 verified reasoning engine',source:'system-2810 typed exact solver'};
            await this.state.storage.put(await relayExecutionKey(b.requestId), true);
            s.jobs.push({id:b.requestId,digest:hash,created:now,finished:now,state:'done',claimMarked:true,result,resultMeta:{model:result.model,provider:result.provider,length:result.reply.length}});
            await this.saveRelay(s);
            return Response.json({ok:true,requestId:b.requestId,state:'done'});
          }
          s.jobs.push({ id: b.requestId, digest: hash, created: now, state: 'queued', question: b.question, context: String(b.context ?? ''), ...(imageTest ? { kind: 'image_test' as const } : {}) });
          await this.saveRelay(s);
          return Response.json({ ok: true, requestId: b.requestId, state: 'queued', ...(imageTest ? { kind: 'image_test' } : {}) }, { status: 202 });
        }

        if (sub === 'reserve-direct') {
          if (relayHostConfiguration(this.env).explicitRouting) return reply(409, 'DIRECT_ROUTING_DISABLED');
          if (!validId(b.requestId) || !bounded(b.question, 2000) || !b.question.trim() || !(b.context === undefined || bounded(b.context, 8000))) {
            return reply(400, 'INVALID_QUESTION');
          }
          if (/^\/2809(?:\s|$)/i.test(b.question.trim())) return reply(400, 'TEXT_ONLY_RELAY');
          const hash = await sha256Hex(JSON.stringify([b.question, String(b.context ?? '')]));
          const old = s.jobs.find(j => j.id === b.requestId) ?? this.readArchived(b.requestId, now);
          if (old) { await this.saveRelay(s); return reply(409, old.digest !== hash ? 'REQUEST_ID_CONFLICT' : 'REQUEST_ID_ALREADY_USED_USE_RESULT'); }
          const marker = await relayExecutionKey(b.requestId);
          if (await this.state.storage.get(marker)) return reply(409, 'REQUEST_ID_ALREADY_EXECUTED');
          if (s.jobs.some(j => j.state === 'queued' || j.state === 'claimed')) return reply(409, 'RELAY_BUSY');
          if (now - s.windowStart >= 60_000) { s.windowStart = now; s.windowCount = 0; }
          if (!relayCapacity(s, now, !!this.state.storage.sql).canAccept) {
            await this.saveRelay(s);
            return relayLimitResponse(s, now, !!this.state.storage.sql);
          }
          const claim = crypto.randomUUID();
          s.windowCount++;
          s.lastRequest = now;
          // Marker first: on a partial storage failure no provider is contacted,
          // and any subsequent use of this request ID is denied.
          await this.state.storage.put(marker, true);
          s.jobs.push({ id: b.requestId, digest: hash, created: now, claimed: now, state: 'claimed', claim, claimHost: 'external-direct', claimMarked: true });
          await this.saveRelay(s);
          return Response.json({ ok: true, requestId: b.requestId, claim });
        }

        if (sub === 'store-direct') {
          if (!validId(b.requestId) || !bounded(b.claim, 100) || typeof b.success !== 'boolean') return reply(400, 'INVALID_COMPLETION');
          const j = s.jobs.find(job => job.id === b.requestId);
          if (!j || j.claimHost !== 'external-direct' || j.claim !== b.claim || !['claimed', 'done', 'failed'].includes(j.state)) {
            return reply(409, 'STALE_CLAIM');
          }
          if (j.state === 'done' || j.state === 'failed') {
            return Response.json({ ok: j.state === 'done', requestId: j.id, state: j.state, ...(j.state === 'done' ? { result: j.result } : { code: j.failureCode ?? 'MODEL_UNAVAILABLE' }) });
          }
          if (b.success && (!isRecord(b.result) || !bounded(b.result.reply,48000) || !bounded(b.result.model,200) || !bounded(b.result.provider,100) || b.result.image !== undefined)) {
            return reply(400, 'INVALID_RESULT');
          }
          j.state = b.success ? 'done' : 'failed';
          j.finished = now;
          if (b.success && isRecord(b.result)) {
            j.result = { reply: b.result.reply, model: b.result.model, provider: b.result.provider,
              source: 'system-2810 authenticated external backend', hostId: 'external-direct' };
            j.resultMeta = { model: String(b.result.model), provider: String(b.result.provider), length: String(b.result.reply).length };
          } else {
            j.failureCode = typeof b.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(b.code) ? b.code : 'DIRECT_MODEL_UNAVAILABLE_NO_RETRY';
          }
          await this.saveRelay(s);
          return Response.json({ ok: b.success, requestId: j.id, state: j.state,
            ...(b.success ? { result: j.result } : { code: j.failureCode }) });
        }

        if (sub === 'result') {
          if (!validId(b.requestId)) return reply(400, 'INVALID_ID');
          const j = s.jobs.find((x) => x.id === b.requestId) ?? this.readArchived(b.requestId, now);
          await this.saveRelay(s);
          if (!j) return reply(404, 'UNKNOWN_REQUEST');
          if (j.state === 'done' && j.result === undefined) return reply(410, 'RESULT_EXPIRED');
          let storedResult = j.result;
          if (j.kind === 'image_test' && j.state === 'done') {
            if (!isRecord(storedResult)) return reply(500, 'IMAGE_RESULT_UNAVAILABLE');
            const image = await validateRelayImage(await this.state.storage.get<RelayImage>(relayImageKey(j.id)));
            if (!image || image.sha256 !== storedResult.imageSha256) return reply(500, 'IMAGE_INTEGRITY_FAILURE');
            const { imageSha256: _hash, ...fields } = storedResult;
            storedResult = { ...fields, image };
          }
          return Response.json(
            {
              ok: j.state !== 'failed' && j.state !== 'expired',
              requestId: j.id,
              state: j.state,
              ...(j.kind ? { kind: j.kind } : {}),
              ...(claimHost(j) ? { hostId: claimHost(j) } : {}),
              ...(j.state === 'done' ? { result: storedResult } : j.state === 'failed' ? { code: j.failureCode ?? (j.kind === 'image_test' ? 'IMAGE_TEST_FAILED' : 'MODEL_UNAVAILABLE') } : j.state === 'expired' ? { code: 'REQUEST_EXPIRED' } : {}),
            },
            { status: ['queued', 'claimed'].includes(j.state) ? 202 : 200 }
          );
        }

        if (sub === 'agent/poll') {
          const authenticated = await this.authenticatedHost(request);
          if (!authenticated) return reply(403, 'AUTHENTICATED_HOST_REQUIRED');
          if (b.hostId !== undefined && b.hostId !== authenticated.hostId) return reply(403, 'HOST_ID_MISMATCH');
          const protocol: RelayProtocol = b.hostId === undefined ? 'legacy' : 'fenced-v1';
          if (protocol === 'legacy' && !authenticated.legacy) return reply(400, 'EXPLICIT_HOST_ID_REQUIRED');
          s.hosts ??= {};
          s.hosts[authenticated.hostId] = { at: now, credential: authenticated.fingerprint, protocol };
          // Preserve the old scalar for safe rollback only for the old AI Studio host.
          if (authenticated.hostId === AISTUDIO_HOST) s.lastPoll = now;
          const routing = await this.routingSnapshot(s, now);
          const j = routing.selectedHost === authenticated.hostId && !s.jobs.some(x => x.state === 'claimed')
            ? s.jobs.find(x => x.state === 'queued') : undefined;
          if (!j) {
            await this.saveRelay(s);
            return Response.json({ ok: true, hostId: authenticated.hostId, selectedHost: routing.selectedHost, job: null });
          }
          const marker = await relayExecutionKey(j.id);
          if (await this.state.storage.get(marker)) {
            // A previous attempt persisted its marker but failed to save the
            // claim. Its outcome is ambiguous; consume it without dispatch.
            j.state = 'expired'; j.finished = now; j.claimMarked = true;
            delete j.question; delete j.context;
            await this.saveRelay(s);
            return Response.json({ ok: true, hostId: authenticated.hostId, selectedHost: routing.selectedHost, job: null });
          }
          await this.state.storage.put(marker, true);
          j.claimMarked = true;
          j.state = 'claimed';
          j.claim = crypto.randomUUID();
          j.claimed = now;
          j.claimHost = authenticated.hostId;
          j.claimCredential = authenticated.fingerprint;
          j.claimProtocol = protocol;
          j.fence = protocol === 'legacy' ? j.claim : crypto.randomUUID();
          const job = { requestId: j.id, claim: j.claim, hostId: j.claimHost,
            ...(protocol === 'fenced-v1' ? { fence: j.fence } : {}),
            question: j.question, context: j.context, ...(j.kind ? { kind: j.kind } : {}) };
          delete j.question;
          delete j.context;
          await this.saveRelay(s);
          return Response.json({ ok: true, hostId: authenticated.hostId, selectedHost: routing.selectedHost, job });
        }

        if (sub === 'agent/complete') {
          const authenticated = await this.authenticatedHost(request);
          if (!authenticated) return reply(403, 'AUTHENTICATED_HOST_REQUIRED');
          if (b.hostId !== undefined && b.hostId !== authenticated.hostId) return reply(403, 'HOST_ID_MISMATCH');
          if (!validId(b.requestId) || !bounded(b.claim, 100) || typeof b.success !== 'boolean') {
            return reply(400, 'INVALID_COMPLETION');
          }
          const j = s.jobs.find((x) => x.id === b.requestId);
          if (!j || claimHost(j) !== authenticated.hostId || j.claim !== b.claim ||
              (j.claimCredential !== undefined && j.claimCredential !== authenticated.fingerprint) ||
              (j.state !== 'claimed' && j.state !== 'done' && j.state !== 'failed')) {
            return reply(409, 'STALE_CLAIM');
          }
          if ((j.claimProtocol ?? 'legacy') === 'fenced-v1') {
            if (b.hostId !== authenticated.hostId || !bounded(b.fence, 100) || b.fence !== j.fence) return reply(409, 'STALE_FENCE');
          } else if (!authenticated.legacy || b.hostId !== undefined || b.fence !== undefined) {
            return reply(409, 'LEGACY_CLAIM_REQUIRED');
          }
          if (j.state === 'done' || j.state === 'failed') return Response.json({ ok: true, state: j.state });
          if (b.success && (!isRecord(b.result) || !bounded(b.result.reply, 48000) || !bounded(b.result.model, 200) || !bounded(b.result.provider, 100))) {
            return reply(400, 'INVALID_RESULT');
          }
          let image: RelayImage | null = null;
          if (j.kind === 'image_test' && b.success && isRecord(b.result)) {
            // A deterministic image transport test is not a model response.
            if (b.result.model !== 'none' || b.result.provider !== 'bastilla-local-diagnostic') {
              return reply(400, 'INVALID_IMAGE_TEST_PROVENANCE');
            }
            image = await validateRelayImage(b.result.image);
            if (!image) return reply(400, 'INVALID_IMAGE_RESULT');
          } else if (isRecord(b.result) && b.result.image !== undefined) {
            return reply(400, 'UNEXPECTED_IMAGE_RESULT');
          }
          j.state = b.success ? 'done' : 'failed';
          j.finished = now;
          if (b.success && isRecord(b.result)) {
            j.result = {
              reply: b.result.reply,
              model: b.result.model,
              provider: b.result.provider,
              hostId: authenticated.hostId,
              source: j.kind === 'image_test' ? 'system-2810 Bastilla outbound-preview local diagnostic (no inference)' : 'system-2810 outbound-preview relay',
              ...(image ? { imageSha256: image.sha256 } : {}),
            };
            j.resultMeta = { model: String(b.result.model), provider: String(b.result.provider), length: String(b.result.reply).length };
          }
          if (image) await this.state.storage.put(relayImageKey(j.id), image);
          try {
            await this.saveRelay(s);
          } catch (error) {
            // Prevent an orphaned private image if the job record could not persist.
            if (image) await this.state.storage.delete(relayImageKey(j.id)).catch(() => undefined);
            throw error;
          }
          return Response.json({ ok: true, state: j.state });
        }

        return reply(404, 'UNKNOWN_RELAY_PATH');
      }

      return Response.json({ ok: false, code: 'UNKNOWN_DO_PATH' }, { status: 404 });
    });
  }
}
