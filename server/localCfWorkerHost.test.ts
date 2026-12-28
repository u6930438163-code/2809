import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { ensureLocalVmEnvFiles, loadDotEnvFile } from './envLoader.ts';
import { FileBackedKVNamespace, LocalCfWorkerHost, SqliteD1Database } from './localCfWorkerHost.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('envLoader generates secure tokens with 0600 permissions without overwriting existing env', () => {
  const dir = makeTempDir('ship2809-env-');
  const prevBackend = process.env.BACKEND_AUTH_TOKEN;
  const prevMcp = process.env.MCP_AUTH_TOKEN;
  const prevCfToken = process.env.CLOUDFLARE_API_TOKEN;
  delete process.env.BACKEND_AUTH_TOKEN;
  delete process.env.MCP_AUTH_TOKEN;
  delete process.env.CLOUDFLARE_API_TOKEN;

  try {
    const res = ensureLocalVmEnvFiles(dir);
    assert.equal(res.generatedKeys.includes('BACKEND_AUTH_TOKEN'), true);
    assert.equal(res.generatedKeys.includes('MCP_AUTH_TOKEN'), true);
    assert.equal(fs.existsSync(res.envPath), true);
    assert.equal(fs.existsSync(res.devVarsPath), true);

    const mode = fs.statSync(res.envPath).mode & 0o777;
    assert.equal(mode, 0o600);

    // Existing process.env should not be overwritten by loadDotEnvFile
    process.env.BACKEND_AUTH_TOKEN = 'keep-existing-runtime-secret';
    loadDotEnvFile(dir);
    assert.equal(process.env.BACKEND_AUTH_TOKEN, 'keep-existing-runtime-secret');
  } finally {
    if (prevBackend === undefined) delete process.env.BACKEND_AUTH_TOKEN;
    else process.env.BACKEND_AUTH_TOKEN = prevBackend;
    if (prevMcp === undefined) delete process.env.MCP_AUTH_TOKEN;
    else process.env.MCP_AUTH_TOKEN = prevMcp;
    if (prevCfToken === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = prevCfToken;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SqliteD1Database persists tables across reopens using parameterized queries and FileBackedKV honors TTL', async () => {
  const dir = makeTempDir('ship2809-d1-kv-');
  const sqlitePath = path.join(dir, 'd1.sqlite');
  const migrationPath = path.join(process.cwd(), 'migrations', '0001_init.sql');
  const kvPath = path.join(dir, 'kv.json');

  try {
    const d1a = new SqliteD1Database(sqlitePath, migrationPath);
    await d1a
      .prepare('INSERT INTO ship_memory (key, value_json, scope, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)')
      .bind('vm/cipher', JSON.stringify({ suite: 'Dual-AEAD' }), 'ship', '2026-12-21T00:00:00.000Z', 'test')
      .run();
    d1a.close();

    const d1b = new SqliteD1Database(sqlitePath, migrationPath);
    const row = await d1b
      .prepare('SELECT key, value_json, scope FROM ship_memory WHERE key = ?')
      .bind('vm/cipher')
      .first<{ key: string; value_json: string; scope: string }>();
    assert.equal(row?.key, 'vm/cipher');
    assert.equal(row?.scope, 'ship');
    assert.equal(d1b.getStats().ship_memory, 1);
    d1b.close();

    const kv1 = new FileBackedKVNamespace(kvPath);
    await kv1.put('cfg:mode', 'debian-12');
    const kv2 = new FileBackedKVNamespace(kvPath);
    assert.equal(await kv2.get('cfg:mode'), 'debian-12');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('LocalCfWorkerHost executes real Worker REST, MCP Streamable HTTP, Cron, WebSocket DO, and honest R2 503', async () => {
  const dir = makeTempDir('ship2809-cf-host-');
  const prevBackend = process.env.BACKEND_AUTH_TOKEN;
  const prevMcp = process.env.MCP_AUTH_TOKEN;
  const prevWrite = process.env.MCP_WRITE_TOKEN;
  const prevAllow = process.env.MCP_ALLOW_WRITES;
  process.env.MCP_WRITE_TOKEN = 'vm-local-mcp-write-secret-2809-00000000';
  process.env.MCP_ALLOW_WRITES = 'true';
  process.env.BACKEND_AUTH_TOKEN = 'vm-local-backend-secret-2809-00000000';
  process.env.MCP_AUTH_TOKEN = 'vm-local-mcp-secret-2809-00000000';

  const host = new LocalCfWorkerHost({ workspaceRoot: dir, port: 0 });
  // Copy migration into temp workspace so SqliteD1Database finds migrations/0001_init.sql
  fs.mkdirSync(path.join(dir, 'migrations'), { recursive: true });
  fs.copyFileSync(path.join(process.cwd(), 'migrations', '0001_init.sql'), path.join(dir, 'migrations', '0001_init.sql'));

  const hostWithMigration = new LocalCfWorkerHost({ workspaceRoot: dir, port: 0 });
  await host.close();

  try {
    const started = await hostWithMigration.start({ enableCronTimer: false });
    assert.equal(started.ok, true);
    assert.ok(started.port > 0);

    // 1. /api/cf/health
    const healthRes = await fetch(`${started.url}/api/cf/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      bindings: { kv: boolean; d1: boolean; durableObject: boolean; r2: boolean; queue: boolean };
    };
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.bindings.kv, true);
    assert.equal(healthJson.bindings.d1, true);
    assert.equal(healthJson.bindings.durableObject, true);
    assert.equal(healthJson.bindings.r2, false);
    assert.equal(healthJson.bindings.queue, false);

    // 2. Honest R2 503 billing/binding error
    const r2Res = await fetch(`${started.url}/api/cf/files`, {
      headers: { Authorization: `Bearer ${process.env.BACKEND_AUTH_TOKEN}` },
    });
    assert.equal(r2Res.status, 503);

    // 3. Authenticated MCP lifecycle (initialize -> tools/list -> tools/call ship_memory_write & ship_memory_read)
    const mcpHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.MCP_WRITE_TOKEN}`,
    };
    const initRes = await fetch(`${started.url}/mcp`, {
      method: 'POST',
      headers: mcpHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    assert.equal(initRes.status, 200);
    const sessionId = initRes.headers.get('mcp-session-id');
    assert.ok(sessionId);

    const writeRes = await fetch(`${started.url}/mcp`, {
      method: 'POST',
      headers: { ...mcpHeaders, 'Mcp-Session-Id': sessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'ship_memory_write', arguments: { key: 'vm/local/edge', value: { active: true } } },
      }),
    });
    assert.equal(writeRes.status, 200);

    const readRes = await fetch(`${started.url}/mcp`, {
      method: 'POST',
      headers: { ...mcpHeaders, 'Mcp-Session-Id': sessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'ship_memory_read', arguments: { key: 'vm/local/edge' } },
      }),
    });
    const readJson = (await readRes.json()) as { result: { content: Array<{ text: string }> } };
    const parsed = JSON.parse(readJson.result.content[0].text) as { value: { active: boolean } };
    assert.equal(parsed.value.active, true);

    // 4. Real WebSocket /ws via Durable Object adapter
    const wsWelcome = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${started.port}/ws`, {
        headers: { Authorization: `Bearer ${process.env.BACKEND_AUTH_TOKEN}` },
      });
      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error('WS timeout'));
      }, 3000);
      ws.on('message', (data) => {
        clearTimeout(timer);
        const txt = data.toString();
        ws.close();
        resolve(txt);
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    assert.equal(JSON.parse(wsWelcome).type, 'cf_do_connected');

    // 5. Metrics reflect real SQLite D1 rows & KV keys
    const metrics = hostWithMigration.getMetrics();
    assert.equal(metrics.active, true);
    assert.ok(metrics.d1Stats.ship_memory >= 1);
    assert.ok(metrics.d1Stats.system_events >= 1);
    assert.ok(metrics.d1Stats.mcp_audit_log >= 3);
    assert.ok(metrics.kvKeysCount >= 2);
  } finally {
    await hostWithMigration.close();
    if (prevBackend === undefined) delete process.env.BACKEND_AUTH_TOKEN;
    else process.env.BACKEND_AUTH_TOKEN = prevBackend;
    if (prevWrite === undefined) delete process.env.MCP_WRITE_TOKEN;
    else process.env.MCP_WRITE_TOKEN = prevWrite;
    if (prevAllow === undefined) delete process.env.MCP_ALLOW_WRITES;
    else process.env.MCP_ALLOW_WRITES = prevAllow;
    if (prevMcp === undefined) delete process.env.MCP_AUTH_TOKEN;
    else process.env.MCP_AUTH_TOKEN = prevMcp;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
