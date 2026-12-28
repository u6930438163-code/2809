import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WebSocketServer, type WebSocket as WsSocket } from 'ws';
import worker, { ShipAgentCoordinatorDO } from '../worker/index.ts';
import { isWorkerRequestOriginAllowed, verifyWorkerApiAuth } from '../worker/security.ts';
import type {
  CfD1Database,
  CfD1PreparedStatement,
  CfDurableObjectNamespace,
  CfDurableObjectState,
  CfExecutionContext,
  CfFetcher,
  CfKVNamespace,
  CfWebSocket,
  ShipWorkerEnv,
} from '../worker/types.ts';
import { DEFAULT_LOCAL_CF_WORKER_PORT } from './envLoader.ts';

export interface LocalCfRuntimeMetrics {
  active: boolean;
  url: string | null;
  mcpEndpoint: string | null;
  wsEndpoint: string | null;
  runtime: string;
  workerBundleBuilt: boolean;
  workerBundleBytes: number;
  assetsBuilt: boolean;
  d1SqlitePath: string;
  d1Stats: {
    ship_memory: number;
    ship_messages: number;
    system_events: number;
    mcp_audit_log: number;
    async_jobs: number;
  };
  kvKeysCount: number;
  cronLastHeartbeat: string | null;
  durableObjectLastHeartbeat: string | null;
  workerdGvisorNote: string;
}

type SqlParam = null | number | bigint | string | Uint8Array;

function normalizeSqlParam(value: unknown): SqlParam {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') {
    return value;
  }
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Uint8Array) return value;
  return JSON.stringify(value);
}

function normalizeRow<T>(row: unknown): T {
  if (!row || typeof row !== 'object') return row as T;
  return { ...(row as Record<string, unknown>) } as T;
}

export class SqliteD1Database implements CfD1Database {
  private readonly db: DatabaseSync;

  constructor(sqlitePath: string, migrationSqlPath?: string) {
    fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });
    this.db = new DatabaseSync(sqlitePath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    try {
      fs.chmodSync(sqlitePath, 0o600);
    } catch {
      // ignore chmod errors on special filesystems
    }
    if (migrationSqlPath && fs.existsSync(migrationSqlPath)) {
      const sql = fs.readFileSync(migrationSqlPath, 'utf8');
      this.db.exec(sql);
    }
  }

  public prepare(query: string): CfD1PreparedStatement {
    return this.buildStatement(query, []);
  }

  private buildStatement(query: string, bound: SqlParam[]): CfD1PreparedStatement {
    const db = this.db;
    const makeStmt = (q: string, params: SqlParam[]): CfD1PreparedStatement => ({
      bind: (...values: unknown[]) => makeStmt(q, values.map(normalizeSqlParam)),
      first: async <T = Record<string, unknown>>(colName?: string) => {
        const stmt = db.prepare(q);
        const row = stmt.get(...params) as Record<string, unknown> | undefined;
        if (!row) return null;
        const normalized = normalizeRow<Record<string, unknown>>(row);
        if (colName) {
          return (normalized[colName] ?? null) as T | null;
        }
        return normalized as T;
      },
      all: async <T = Record<string, unknown>>() => {
        const stmt = db.prepare(q);
        const rows = stmt.all(...params).map((r) => normalizeRow<T>(r));
        return { success: true, results: rows, meta: { changes: 0 } };
      },
      run: async () => {
        const stmt = db.prepare(q);
        const res = stmt.run(...params);
        return {
          success: true,
          meta: {
            changes: Number(res.changes ?? 0),
            last_row_id: Number(res.lastInsertRowid ?? 0),
          },
        };
      },
    });
    return makeStmt(query, bound);
  }

  public async batch<T = unknown>(
    statements: CfD1PreparedStatement[]
  ): Promise<Array<{ success: boolean; results?: T[] }>> {
    const out: Array<{ success: boolean; results?: T[] }> = [];
    for (const stmt of statements) {
      const res = await stmt.all<T>();
      out.push({ success: res.success, results: res.results });
    }
    return out;
  }

  public getStats(): LocalCfRuntimeMetrics['d1Stats'] {
    const countTable = (table: string): number => {
      try {
        const row = this.db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as
          | { cnt?: number }
          | undefined;
        return Number(row?.cnt ?? 0);
      } catch {
        return 0;
      }
    };
    return {
      ship_memory: countTable('ship_memory'),
      ship_messages: countTable('ship_messages'),
      system_events: countTable('system_events'),
      mcp_audit_log: countTable('mcp_audit_log'),
      async_jobs: countTable('async_jobs'),
    };
  }

  public close(): void {
    try {
      this.db.close();
    } catch {
      // ignore close errors
    }
  }
}

interface StoredKvEntry {
  value: string;
  expiresAtMs: number | null;
  metadata?: Record<string, unknown>;
}

export class FileBackedKVNamespace implements CfKVNamespace {
  private readonly filePath: string;
  private entries = new Map<string, StoredKvEntry>();

  constructor(filePath: string) {
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.load();
  }

  private load(): void {
    if (!fs.existsSync(this.filePath)) {
      this.persist();
      return;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Record<string, StoredKvEntry>;
      const now = Date.now();
      for (const [k, v] of Object.entries(parsed || {})) {
        if (v && typeof v.value === 'string') {
          if (v.expiresAtMs !== null && v.expiresAtMs <= now) continue;
          this.entries.set(k, v);
        }
      }
    } catch {
      this.entries.clear();
    }
  }

  private persist(): void {
    const out: Record<string, StoredKvEntry> = {};
    const now = Date.now();
    for (const [k, v] of this.entries.entries()) {
      if (v.expiresAtMs !== null && v.expiresAtMs <= now) {
        this.entries.delete(k);
        continue;
      }
      out[k] = v;
    }
    fs.writeFileSync(this.filePath, JSON.stringify(out, null, 2), { mode: 0o600 });
    try {
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      // ignore
    }
  }

  public async get(key: string, options?: { type?: 'text' | 'json' }): Promise<string | unknown | null> {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs !== null && entry.expiresAtMs <= Date.now()) {
      this.entries.delete(key);
      this.persist();
      return null;
    }
    if (options?.type === 'json') {
      try {
        return JSON.parse(entry.value) as unknown;
      } catch {
        return null;
      }
    }
    return entry.value;
  }

  public async put(
    key: string,
    value: string,
    options?: { expirationTtl?: number; metadata?: Record<string, unknown> }
  ): Promise<void> {
    const ttl =
      typeof options?.expirationTtl === 'number' && options.expirationTtl > 0
        ? Math.floor(options.expirationTtl)
        : null;
    this.entries.set(key, {
      value,
      expiresAtMs: ttl ? Date.now() + ttl * 1000 : null,
      metadata: options?.metadata,
    });
    this.persist();
  }

  public async delete(key: string): Promise<void> {
    if (this.entries.delete(key)) {
      this.persist();
    }
  }

  public async list(options?: {
    prefix?: string;
    limit?: number;
  }): Promise<{ keys: Array<{ name: string; expiration?: number }> }> {
    const prefix = options?.prefix ?? '';
    const limit = Math.max(1, Math.min(1000, options?.limit ?? 100));
    const now = Date.now();
    const keys: Array<{ name: string; expiration?: number }> = [];
    for (const [name, entry] of this.entries.entries()) {
      if (entry.expiresAtMs !== null && entry.expiresAtMs <= now) {
        this.entries.delete(name);
        continue;
      }
      if (prefix && !name.startsWith(prefix)) continue;
      keys.push({
        name,
        ...(entry.expiresAtMs ? { expiration: Math.floor(entry.expiresAtMs / 1000) } : {}),
      });
      if (keys.length >= limit) break;
    }
    return { keys };
  }

  public countActiveKeys(): number {
    const now = Date.now();
    let count = 0;
    for (const [name, entry] of this.entries.entries()) {
      if (entry.expiresAtMs !== null && entry.expiresAtMs <= now) {
        this.entries.delete(name);
        continue;
      }
      count += 1;
    }
    return count;
  }
}

function createDiskBackedDoAdapter(
  filePath: string,
  envRef: ShipWorkerEnv
): {
  namespace: CfDurableObjectNamespace;
  getPrimaryInstance: () => ShipAgentCoordinatorDO;
  getSockets: () => Set<CfWebSocket>;
  readLastHeartbeat: () => string | null;
} {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const storageMap = new Map<string, unknown>();
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
      for (const [k, v] of Object.entries(parsed || {})) {
        storageMap.set(k, v);
      }
    } catch {
      // start clean
    }
  }

  const persist = () => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of storageMap.entries()) {
      out[k] = v;
    }
    fs.writeFileSync(filePath, JSON.stringify(out, null, 2), { mode: 0o600 });
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // ignore
    }
  };

  if (!fs.existsSync(filePath)) {
    persist();
  }

  const connectedSockets = new Set<CfWebSocket>();
  const doState: CfDurableObjectState = {
    id: { toString: () => 'vm-local-do-ship-2809-primary' },
    storage: {
      async get<T = unknown>(key: string) {
        return storageMap.get(key) as T | undefined;
      },
      async put(key: string, value: unknown) {
        storageMap.set(key, value);
        persist();
      },
      async delete(key: string) {
        const deleted = storageMap.delete(key);
        if (deleted) persist();
        return deleted;
      },
      async list<T = unknown>(options?: { prefix?: string; limit?: number }) {
        const prefix = options?.prefix ?? '';
        const limit = options?.limit ?? 1000;
        const result = new Map<string, T>();
        for (const [k, v] of storageMap.entries()) {
          if (prefix && !k.startsWith(prefix)) continue;
          result.set(k, v as T);
          if (result.size >= limit) break;
        }
        return result;
      },
    },
    getWebSockets: () => Array.from(connectedSockets),
  };

  const primary = new ShipAgentCoordinatorDO(doState, envRef);

  return {
    namespace: {
      idFromName: () => doState.id,
      get: () => ({
        fetch: (input: RequestInfo | URL, init?: RequestInit) =>
          primary.fetch(input instanceof Request ? input : new Request(input, init)),
      }),
    },
    getPrimaryInstance: () => primary,
    getSockets: () => connectedSockets,
    readLastHeartbeat: () => {
      const snap = storageMap.get('coordinator_snapshot') as { lastHeartbeatAt?: string } | undefined;
      return typeof snap?.lastHeartbeatAt === 'string' ? snap.lastHeartbeatAt : null;
    },
  };
}

function createStaticAssetsFetcher(distDir: string): CfFetcher | undefined {
  if (!fs.existsSync(distDir)) return undefined;
  const resolvedBase = path.resolve(distDir);
  const mimeByExt: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
  };

  return {
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      let reqPath = decodeURIComponent(url.pathname);
      if (reqPath === '/') reqPath = '/index.html';
      const rel = reqPath.replace(/^\/+/, '');
      let candidate = path.resolve(resolvedBase, rel);
      if (!candidate.startsWith(resolvedBase + path.sep) && candidate !== resolvedBase) {
        return new Response('Forbidden', { status: 403 });
      }
      if (!fs.existsSync(candidate) || fs.statSync(candidate).isDirectory()) {
        candidate = path.join(resolvedBase, 'index.html');
      }
      if (!fs.existsSync(candidate)) {
        return new Response('Not Found', { status: 404 });
      }
      const ext = path.extname(candidate).toLowerCase();
      const body = fs.readFileSync(candidate);
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': mimeByExt[ext] || 'application/octet-stream' },
      });
    },
  };
}

async function readNodeRequestBody(req: http.IncomingMessage, maxBytes = 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

export class LocalCfWorkerHost {
  private readonly workspaceRoot: string;
  private readonly requestedPort: number;
  private readonly dataDir: string;
  private readonly sqliteD1: SqliteD1Database;
  private readonly kvStore: FileBackedKVNamespace;
  private readonly doAdapter: ReturnType<typeof createDiskBackedDoAdapter>;
  private readonly server: http.Server;
  private readonly wss: WebSocketServer;
  private cronTimer: NodeJS.Timeout | null = null;
  private boundPort: number | null = null;
  private active = false;
  private cronLastHeartbeat: string | null = null;

  constructor(options?: { workspaceRoot?: string; port?: number }) {
    this.workspaceRoot = options?.workspaceRoot ?? process.cwd();
    this.requestedPort =
      options?.port ?? (Number(process.env.LOCAL_CF_WORKER_PORT || DEFAULT_LOCAL_CF_WORKER_PORT) || DEFAULT_LOCAL_CF_WORKER_PORT);
    this.dataDir = path.join(this.workspaceRoot, 'data', 'cf-local');
    fs.mkdirSync(this.dataDir, { recursive: true });

    const migrationPath = path.join(this.workspaceRoot, 'migrations', '0001_init.sql');
    this.sqliteD1 = new SqliteD1Database(path.join(this.dataDir, 'ship-2809-d1.sqlite'), migrationPath);
    this.kvStore = new FileBackedKVNamespace(path.join(this.dataDir, 'ship-2809-kv.json'));

    const envProxy = this.buildWorkerEnv();
    this.doAdapter = createDiskBackedDoAdapter(path.join(this.dataDir, 'ship-2809-do.json'), envProxy);

    this.wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
    this.server = http.createServer((req, res) => {
      void this.handleHttp(req, res);
    });

    this.server.on('upgrade', async (req, socket, head) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath !== '/ws') {
        socket.destroy();
        return;
      }
      const env = this.buildWorkerEnv();
      const baseOrigin = `http://127.0.0.1:${this.boundPort ?? this.requestedPort}`;
      const webReq = new Request(`${baseOrigin}${req.url || '/ws'}`, {
        headers: this.headersFromNode(req.headers),
      });
      if (!isWorkerRequestOriginAllowed(webReq, env)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      const auth = await verifyWorkerApiAuth(webReq, env, 'api');
      if (!auth.authorized) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        void this.attachDoWebSocket(ws);
      });
    });
  }

  private headersFromNode(rawHeaders: http.IncomingHttpHeaders): Headers {
    const h = new Headers();
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) {
        for (const item of v) h.append(k, item);
      } else {
        h.set(k, v);
      }
    }
    return h;
  }

  private buildWorkerEnv(): ShipWorkerEnv {
    const rawAcct = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const accountId = rawAcct.match(/[a-f0-9]{32}/i)?.[0]?.toLowerCase() || '';
    const rawWorker = (process.env.CLOUDFLARE_WORKER_NAME || '').trim().replace(/^CLOUDFLARE_WORKER_NAME=/i, '').trim();
    const workerName =
      !rawWorker || rawWorker === 'aistudio-new-backend' || !/^[a-z0-9-]+$/i.test(rawWorker)
        ? 'ship-2809-edge'
        : rawWorker;

    const env: ShipWorkerEnv = {
      CLOUDFLARE_ACCOUNT_ID: accountId,
      CLOUDFLARE_WORKER_NAME: workerName,
      BACKEND_AUTH_TOKEN: (process.env.BACKEND_AUTH_TOKEN || '').trim(),
      MCP_AUTH_TOKEN: (process.env.MCP_AUTH_TOKEN || '').trim(),
      MCP_ALLOW_WRITES: (process.env.MCP_ALLOW_WRITES || 'false').trim(),
      MCP_WRITE_TOKEN: (process.env.MCP_WRITE_TOKEN || '').trim(),
      CF_ACCESS_CLIENT_ID: (process.env.CF_ACCESS_CLIENT_ID || '').trim(),
      CF_ACCESS_CLIENT_SECRET: (process.env.CF_ACCESS_CLIENT_SECRET || '').trim(),
      CF_AI_GATEWAY_URL: (process.env.CF_AI_GATEWAY_URL || '').trim(),
      ALLOWED_ORIGINS: (process.env.ALLOWED_ORIGINS || '').trim(),
      GITHUB_REPOSITORY: (process.env.GITHUB_REPOSITORY || '').trim() || 'u6930438163-code/2809',
      GITHUB_BRANCH: (process.env.GITHUB_BRANCH || '').trim() || 'main',
      SHIP_KV: this.kvStore,
      SHIP_DB: this.sqliteD1,
      ASSETS: createStaticAssetsFetcher(path.join(this.workspaceRoot, 'dist')),
      // Intentionally leave SHIP_R2 and SHIP_QUEUE unbound to enforce parity with Free Cloudflare plan
    };
    if (this.doAdapter) {
      env.SHIP_AGENT_DO = this.doAdapter.namespace;
    }
    return env;
  }

  private async attachDoWebSocket(ws: WsSocket): Promise<void> {
    const wrapped = {
      readyState: 1,
      send: (data: string | ArrayBufferLike | Blob | ArrayBufferView) => {
        if (ws.readyState === ws.OPEN) {
          ws.send(typeof data === 'string' ? data : Buffer.from(data as ArrayBuffer));
        }
      },
      close: (code?: number, reason?: string) => ws.close(code, reason),
    } as unknown as CfWebSocket;

    const sockets = this.doAdapter.getSockets();
    sockets.add(wrapped);
    const primary = this.doAdapter.getPrimaryInstance();

    wrapped.send(
      JSON.stringify({
        type: 'cf_do_connected',
        ts: new Date().toISOString(),
        coordinatorId: 'vm-local-do-ship-2809-primary',
        connectedWebSockets: sockets.size,
      })
    );

    ws.on('message', (data) => {
      const msg = typeof data === 'string' ? data : Buffer.from(data as Buffer).toString('utf8');
      void primary.webSocketMessage(wrapped, msg);
    });

    const cleanup = () => {
      sockets.delete(wrapped);
      void primary.webSocketClose(wrapped);
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const method = (req.method || 'GET').toUpperCase();
    const port = this.boundPort ?? this.requestedPort;
    const baseUrl = `http://127.0.0.1:${port}`;
    const fullUrl = new URL(req.url || '/', baseUrl).toString();

    let bodyBuf: Buffer | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      try {
        const read = await readNodeRequestBody(req);
        if (read.length > 0) bodyBuf = read;
      } catch {
        res.statusCode = 413;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: false, code: 'PAYLOAD_TOO_LARGE', error: 'Żądanie przekracza limit 1 MB.' }));
        return;
      }
    }

    const webReq = new Request(fullUrl, {
      method,
      headers: this.headersFromNode(req.headers),
      ...(bodyBuf ? { body: new Uint8Array(bodyBuf) } : {}),
    });

    const ctx: CfExecutionContext = {
      waitUntil: (p) => {
        void p.catch(() => {});
      },
      passThroughOnException: () => {},
    };

    try {
      const webRes = await worker.fetch(webReq, this.buildWorkerEnv(), ctx);
      res.statusCode = webRes.status;
      webRes.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      const arrBuf = await webRes.arrayBuffer();
      res.end(Buffer.from(arrBuf));
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : 'Local Worker Runtime Error',
        })
      );
    }
  }

  public async runCronCycle(): Promise<string> {
    const env = this.buildWorkerEnv();
    const ctx: CfExecutionContext = {
      waitUntil: (p) => {
        void p.catch(() => {});
      },
      passThroughOnException: () => {},
    };
    await worker.scheduled({ cron: '*/15 * * * *', scheduledTime: Date.now() }, env, ctx);
    const hb = (await this.kvStore.get('cron:last_heartbeat')) as string | null;
    this.cronLastHeartbeat = hb || new Date().toISOString();
    return this.cronLastHeartbeat;
  }

  public async start(options?: { enableCronTimer?: boolean }): Promise<{ ok: boolean; port: number; url: string }> {
    if (this.active && this.boundPort !== null) {
      return { ok: true, port: this.boundPort, url: `http://127.0.0.1:${this.boundPort}` };
    }

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        this.server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        this.server.off('error', onError);
        const addr = this.server.address();
        this.boundPort = typeof addr === 'object' && addr ? addr.port : this.requestedPort;
        this.active = true;
        resolve();
      };
      this.server.once('error', onError);
      this.server.once('listening', onListening);
      this.server.listen(this.requestedPort, '127.0.0.1');
    });

    const existingHb = (await this.kvStore.get('cron:last_heartbeat')) as string | null;
    if (existingHb) {
      this.cronLastHeartbeat = existingHb;
    } else {
      await this.runCronCycle().catch(() => {});
    }

    if (options?.enableCronTimer !== false && !this.cronTimer) {
      this.cronTimer = setInterval(() => {
        void this.runCronCycle().catch(() => {});
      }, 15 * 60_000);
      this.cronTimer.unref();
    }

    const url = `http://127.0.0.1:${this.boundPort}`;
    return { ok: true, port: this.boundPort ?? this.requestedPort, url };
  }

  public getMetrics(): LocalCfRuntimeMetrics {
    const bundlePath = path.join(this.workspaceRoot, '.wrangler', 'dist-worker', 'index.js');
    const distIndexPath = path.join(this.workspaceRoot, 'dist', 'index.html');
    let workerBundleBuilt = false;
    let workerBundleBytes = 0;
    if (fs.existsSync(bundlePath)) {
      workerBundleBuilt = true;
      workerBundleBytes = fs.statSync(bundlePath).size;
    }

    const url = this.active && this.boundPort !== null ? `http://127.0.0.1:${this.boundPort}` : null;
    return {
      active: this.active,
      url,
      mcpEndpoint: url ? `${url}/mcp` : null,
      wsEndpoint: url ? `ws://127.0.0.1:${this.boundPort}/ws` : null,
      runtime: 'Node 22 + node:sqlite D1 + Disk KV + ShipAgentCoordinatorDO',
      workerBundleBuilt,
      workerBundleBytes,
      assetsBuilt: fs.existsSync(distIndexPath),
      d1SqlitePath: path.relative(this.workspaceRoot, path.join(this.dataDir, 'ship-2809-d1.sqlite')),
      d1Stats: this.sqliteD1.getStats(),
      kvKeysCount: this.kvStore.countActiveKeys(),
      cronLastHeartbeat: this.cronLastHeartbeat,
      durableObjectLastHeartbeat: this.doAdapter.readLastHeartbeat(),
      workerdGvisorNote:
        'Jądro 4.19.0-gvisor zgłasza SIGILL dla binarki workerd; Worker + DO + MCP + SQLite D1 działają natywnie na runtime VM (127.0.0.1).',
    };
  }

  public async close(): Promise<void> {
    if (this.cronTimer) {
      clearInterval(this.cronTimer);
      this.cronTimer = null;
    }
    this.active = false;
    await new Promise<void>((resolve) => {
      this.wss.close(() => {
        if (!this.server.listening) {
          resolve();
          return;
        }
        this.server.close(() => resolve());
      });
    });
    this.sqliteD1.close();
  }
}

let activeHost: LocalCfWorkerHost | null = null;

export async function startGlobalLocalCfHost(workspaceRoot = process.cwd()): Promise<LocalCfWorkerHost | null> {
  if (process.env.SHIP_2809_LOCAL_CF_HOST === 'false') {
    return null;
  }
  if (activeHost) {
    return activeHost;
  }
  const host = new LocalCfWorkerHost({ workspaceRoot });
  try {
    await host.start();
    activeHost = host;
    return host;
  } catch (err) {
    console.warn(
      `[2809 Local CF Host] Nie udało się uruchomić lokalnego Edge Workera (${err instanceof Error ? err.message : String(err)}).`
    );
    await host.close().catch(() => {});
    return null;
  }
}

export function getActiveLocalCfHost(): LocalCfWorkerHost | null {
  return activeHost;
}
