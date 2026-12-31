import { sha256Hex } from './security';
import { validateRelayImage, type RelayImage } from '../src/lib/relayMedia';
import type { CfDurableObjectState, System2810Env } from './types';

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
  result?: unknown;
  finished?: number;
}

interface RelayState {
  lastPoll: number;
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
const ASDNS_KEY = 'asdns_ledger_v1';
const WAL_KEY = 'wal_status_v1';
const MAX_JOBS = 128;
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
      if (now - job.created >= RETENTION_MS && job.kind === 'image_test') await this.state.storage.delete(relayImageKey(job.id));
    }
    s.jobs = s.jobs.filter((j) => now - j.created < RETENTION_MS);
    for (const j of s.jobs) {
      if ((j.state === 'queued' || j.state === 'claimed') && now - j.created >= ACTIVE_TTL_MS) {
        j.state = 'expired';
        j.finished = now;
        delete j.question;
        delete j.context;
        delete j.claim;
      }
      if (j.finished && now - j.finished >= CONTENT_TTL_MS) {
        if (j.kind === 'image_test' && j.result !== undefined) await this.state.storage.delete(relayImageKey(j.id));
        delete j.result;
        delete j.question;
        delete j.context;
        delete j.claim;
      }
    }
    return s;
  }

  private async saveRelay(s: RelayState): Promise<void> {
    await this.state.storage.put(RELAY_KEY, s);
    if (this.state.storage.setAlarm && s.jobs.length > 0) {
      const now = Date.now();
      const next = Math.min(
        ...s.jobs.map((j) =>
          j.state === 'queued' || j.state === 'claimed'
            ? j.created + ACTIVE_TTL_MS
            : j.result !== undefined
              ? (j.finished ?? j.created) + CONTENT_TTL_MS
              : j.created + RETENTION_MS
        )
      );
      await this.state.storage.setAlarm(Math.max(now + 1000, next));
    }
  }

  public async alarm(): Promise<void> {
    await this.serialized(async () => {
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
            agentOnline: s.lastPoll > 0 && now - s.lastPoll < ONLINE_TTL_MS,
            lastContactAt: s.lastPoll ? new Date(s.lastPoll).toISOString() : null,
          });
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
          const old = s.jobs.find((j) => j.id === b.requestId);
          if (old) {
            await this.saveRelay(s);
            return old.digest !== hash
              ? reply(409, 'REQUEST_ID_CONFLICT')
              : Response.json({ ok: true, requestId: old.id, state: old.state, ...(old.kind ? { kind: old.kind } : {}) }, { status: old.state === 'done' ? 200 : 202 });
          }
          if (!s.lastPoll || now - s.lastPoll >= ONLINE_TTL_MS) return reply(503, 'PREVIEW_OFFLINE');
          if (now - s.windowStart >= 60_000) {
            s.windowStart = now;
            s.windowCount = 0;
          }
          if (s.windowCount >= 6 || s.jobs.length >= MAX_JOBS || s.jobs.filter((j) => ['queued', 'claimed'].includes(j.state)).length >= 6) {
            return reply(429, 'RELAY_LIMIT');
          }
          s.windowCount++;
          s.lastRequest = now;
          s.jobs.push({ id: b.requestId, digest: hash, created: now, state: 'queued', question: b.question, context: String(b.context ?? ''), ...(imageTest ? { kind: 'image_test' as const } : {}) });
          await this.saveRelay(s);
          return Response.json({ ok: true, requestId: b.requestId, state: 'queued', ...(imageTest ? { kind: 'image_test' } : {}) }, { status: 202 });
        }

        if (sub === 'store-direct') {
          if (!validId(b.requestId) || !bounded(b.question, 2000) || !b.question.trim() || !(b.context === undefined || bounded(b.context, 8000))) {
            return reply(400, 'INVALID_QUESTION');
          }
          if (/^\/2809(?:\s|$)/i.test(b.question.trim())) return reply(400, 'TEXT_ONLY_RELAY');
          if (!isRecord(b.result) || !bounded(b.result.reply, 12000) || !bounded(b.result.model, 200) || !bounded(b.result.provider, 100)) {
            return reply(400, 'INVALID_RESULT');
          }
          if (b.result.image !== undefined || b.kind === 'image_test') return reply(400, 'UNEXPECTED_IMAGE_RESULT');
          const hash = await sha256Hex(JSON.stringify([b.question, String(b.context ?? '')]));
          const old = s.jobs.find((j) => j.id === b.requestId);
          if (old) {
            await this.saveRelay(s);
            return old.digest !== hash
              ? reply(409, 'REQUEST_ID_CONFLICT')
              : Response.json({ ok: true, requestId: old.id, state: old.state, result: old.result }, { status: 200 });
          }
          if (s.jobs.length >= MAX_JOBS) {
            const removed = s.jobs.shift();
            if (removed?.kind === 'image_test') await this.state.storage.delete(relayImageKey(removed.id));
          }
          const storedResult = {
            reply: b.result.reply,
            model: b.result.model,
            provider: b.result.provider,
            source: typeof b.result.source === 'string' && b.result.source.trim()
              ? b.result.source.trim().slice(0, 120)
              : 'system-2810 edge autonomous (Bastilla Mitek · GPT-OSS 20B)',
          };
          s.lastRequest = now;
          s.jobs.push({
            id: b.requestId,
            digest: hash,
            created: now,
            finished: now,
            state: 'done',
            result: storedResult,
          });
          await this.saveRelay(s);
          return Response.json(
            { ok: true, requestId: b.requestId, state: 'done', result: storedResult },
            { status: 200 }
          );
        }

        if (sub === 'result') {
          if (!validId(b.requestId)) return reply(400, 'INVALID_ID');
          const j = s.jobs.find((x) => x.id === b.requestId);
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
              ...(j.state === 'done' ? { result: storedResult } : j.state === 'failed' ? { code: j.kind === 'image_test' ? 'IMAGE_TEST_FAILED' : 'MODEL_UNAVAILABLE' } : j.state === 'expired' ? { code: 'REQUEST_EXPIRED' } : {}),
            },
            { status: ['queued', 'claimed'].includes(j.state) ? 202 : 200 }
          );
        }

        if (sub === 'agent/poll') {
          s.lastPoll = now;
          const j = s.jobs.some((x) => x.state === 'claimed') ? undefined : s.jobs.find((x) => x.state === 'queued');
          if (!j) {
            await this.saveRelay(s);
            return Response.json({ ok: true, job: null });
          }
          j.state = 'claimed';
          j.claim = crypto.randomUUID();
          j.claimed = now;
          const job = { requestId: j.id, claim: j.claim, question: j.question, context: j.context, ...(j.kind ? { kind: j.kind } : {}) };
          delete j.question;
          delete j.context;
          await this.saveRelay(s);
          return Response.json({ ok: true, job });
        }

        if (sub === 'agent/complete') {
          if (!validId(b.requestId) || !bounded(b.claim, 100) || typeof b.success !== 'boolean') {
            return reply(400, 'INVALID_COMPLETION');
          }
          const j = s.jobs.find((x) => x.id === b.requestId);
          if (!j || j.claim !== b.claim || (j.state !== 'claimed' && j.state !== 'done' && j.state !== 'failed')) {
            return reply(409, 'STALE_CLAIM');
          }
          if (j.state === 'done' || j.state === 'failed') return Response.json({ ok: true, state: j.state });
          if (b.success && (!isRecord(b.result) || !bounded(b.result.reply, 12000) || !bounded(b.result.model, 200) || !bounded(b.result.provider, 100))) {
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
              source: j.kind === 'image_test' ? 'system-2810 Bastilla outbound-preview local diagnostic (no inference)' : 'system-2810 outbound-preview relay',
              ...(image ? { imageSha256: image.sha256 } : {}),
            };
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
