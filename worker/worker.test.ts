import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { System2810CoordinatorDO, handleWorkerFetch } from './index';
import { WORKER_MCP_TOOLS, WORKER_SUPPORTED_MCP_PROTOCOLS } from './mcpServer';
import { validateSafeExternalHttpsUrl } from './security';
import type { CfDurableObjectNamespace, CfDurableObjectState, CfSqlStorage, System2810Env } from './types';

function createSqliteDoHarness(env: System2810Env) {
  const sqlite = new DatabaseSync(':memory:');
  const kv = new Map<string, unknown>();

  const sql: CfSqlStorage = {
    exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]) {
      const trimmed = query.trim();
      const upper = trimmed.toUpperCase();
      if (upper.startsWith('SELECT') || upper.includes('RETURNING')) {
        const rows = sqlite.prepare(trimmed).all(...(bindings as Array<string | number | null>)) as T[];
        return { toArray: () => rows };
      }
      if (bindings.length === 0 && trimmed.includes(';')) {
        sqlite.exec(trimmed);
        return { toArray: () => [] as T[] };
      }
      sqlite.prepare(trimmed).run(...(bindings as Array<string | number | null>));
      return { toArray: () => [] as T[] };
    },
  };

  const state: CfDurableObjectState = {
    id: { toString: () => 'do-system-2810-test-id' },
    storage: {
      async get<T = unknown>(key: string) {
        return kv.get(key) as T | undefined;
      },
      async put<T = unknown>(key: string, value: T) {
        kv.set(key, structuredClone(value));
      },
      async delete(key: string) {
        return kv.delete(key);
      },
      async setAlarm() {},
      sql,
    },
  };

  const doInstance = new System2810CoordinatorDO(state, env);

  const ns: CfDurableObjectNamespace = {
    idFromName: () => ({ toString: () => 'do-system-2810-test-id' }),
    get: () => ({
      fetch: (input, init) => {
        const req = input instanceof Request ? input : new Request(String(input), init);
        return doInstance.fetch(req);
      },
    }),
  };

  return { doInstance, ns, sqlite, close: () => sqlite.close() };
}

function makeEnv(overrides: Partial<System2810Env> = {}): {
  env: System2810Env;
  tokens: {
    operator: string;
    mcpRead: string;
    mcpWrite: string;
    relayAgent: string;
    chatgpt: string;
  };
  close: () => void;
} {
  const tokens = {
    operator: crypto.randomBytes(24).toString('hex'),
    mcpRead: crypto.randomBytes(24).toString('hex'),
    mcpWrite: crypto.randomBytes(24).toString('hex'),
    relayAgent: crypto.randomBytes(24).toString('hex'),
    chatgpt: crypto.randomBytes(24).toString('hex'),
  };
  const baseEnv: System2810Env = {
    CLOUDFLARE_WORKER_NAME: 'system-2810',
    GITHUB_REPOSITORY: 'u6930438163-code/2809',
    GITHUB_BRANCH: 'main',
    LEGACY_WORKER_URL: 'https://ship-2809-edge.bastilla-u6930438163.workers.dev',
    OPERATOR_TOKEN: tokens.operator,
    MCP_AUTH_TOKEN: tokens.mcpRead,
    MCP_WRITE_TOKEN: tokens.mcpWrite,
    RELAY_AGENT_TOKEN: tokens.relayAgent,
    RELAY_CHATGPT_TOKEN: tokens.chatgpt,
    ...overrides,
  };
  const harness = createSqliteDoHarness(baseEnv);
  baseEnv.SYSTEM_2810_DO = harness.ns;
  baseEnv.ASSETS = {
    fetch: async () =>
      new Response('<!doctype html><html><title>SYSTEM 2810</title></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
  };
  return { env: baseEnv, tokens, close: harness.close };
}

test('Cloudflare Worker /mcp handles Streamable HTTP JSON-RPC 2.0 (initialize, notifications, ping, tools/list, tools/call, resources/list, resources/read, DELETE, errors)', async (t) => {
  const { env, tokens, close } = makeEnv();
  t.after(close);

  const workerUrl = 'https://system-2810.bastilla-u6930438163.workers.dev/mcp';

  // Unauthenticated /mcp rejects cleanly with WWW-Authenticate: Bearer
  const unauthResp = await handleWorkerFetch(
    new Request(workerUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    }),
    env
  );
  assert.equal(unauthResp.status, 401);
  assert.match(unauthResp.headers.get('WWW-Authenticate') || '', /Bearer/);

  // 1. initialize (2025-03-26) -> issues Mcp-Session-Id
  const initResp = await handleWorkerFetch(
    new Request(workerUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokens.mcpRead}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      }),
    }),
    env
  );
  assert.equal(initResp.status, 200);
  const sid = initResp.headers.get('Mcp-Session-Id') || '';
  assert.ok(sid.startsWith('s2810_'));
  assert.equal(initResp.headers.get('Mcp-Protocol-Version'), '2025-03-26');
  const initJson = (await initResp.json()) as {
    result: { protocolVersion: string; supportedProtocolVersions: string[]; workerName: string };
  };
  assert.equal(initJson.result.protocolVersion, '2025-03-26');
  assert.deepEqual(initJson.result.supportedProtocolVersions, [...WORKER_SUPPORTED_MCP_PROTOCOLS]);
  assert.equal(initJson.result.workerName, 'system-2810');

  // 2. notifications/initialized -> 202 Accepted
  const notifResp = await handleWorkerFetch(
    new Request(workerUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokens.mcpRead}`,
        'Content-Type': 'application/json',
        'Mcp-Session-Id': sid,
      },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    }),
    env
  );
  assert.equal(notifResp.status, 202);

  // 3. ping + tools/list
  const pingJson = (await (
    await handleWorkerFetch(
      new Request(workerUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.mcpRead}`,
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sid,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'p1', method: 'ping' }),
      }),
      env
    )
  ).json()) as { result: { pong: boolean; worker: string } };
  assert.equal(pingJson.result.pong, true);
  assert.equal(pingJson.result.worker, 'system-2810');

  const toolsJson = (await (
    await handleWorkerFetch(
      new Request(workerUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.mcpRead}`,
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sid,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'tl', method: 'tools/list' }),
      }),
      env
    )
  ).json()) as { result: { tools: Array<{ name: string }> } };
  assert.equal(toolsJson.result.tools.length, WORKER_MCP_TOOLS.length);

  // 4. tools/call -> arsdns_verify, wal_checkpoint, system_2810_status
  const arsdnsCall = (await (
    await handleWorkerFetch(
      new Request(workerUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.mcpWrite}`,
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sid,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'av1',
          method: 'tools/call',
          params: { name: 'arsdns_verify', arguments: { syncHeadSha: 'abc123def456' } },
        }),
      }),
      env
    )
  ).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  assert.equal(arsdnsCall.result.isError, false);
  const arsdnsOut = JSON.parse(arsdnsCall.result.content[0].text) as {
    ok: boolean;
    chain: { valid: boolean; headSeq: number };
    wal: { walMode: string; checkpointCount: number; lastSyncHeadSha: string };
  };
  assert.equal(arsdnsOut.ok, true);
  assert.equal(arsdnsOut.chain.valid, true);
  assert.equal(arsdnsOut.chain.headSeq, 1);
  assert.equal(arsdnsOut.wal.walMode, 'DO_SQLITE_WAL');
  assert.equal(arsdnsOut.wal.lastSyncHeadSha, 'abc123def456');

  const statusCall = (await (
    await handleWorkerFetch(
      new Request(workerUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.mcpRead}`,
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sid,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'st1',
          method: 'tools/call',
          params: { name: 'system_2810_status', arguments: {} },
        }),
      }),
      env
    )
  ).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  assert.equal(statusCall.result.isError, false);
  const statusOut = JSON.parse(statusCall.result.content[0].text) as {
    workerName: string;
    newMcpEndpoint: string;
    legacyWorkerUrl: string;
    independentFallbackSupported: boolean;
    paidServicesEnabled: boolean;
  };
  assert.equal(statusOut.workerName, 'system-2810');
  assert.equal(statusOut.newMcpEndpoint, 'https://system-2810.bastilla-u6930438163.workers.dev/mcp');
  assert.equal(statusOut.legacyWorkerUrl, 'https://ship-2809-edge.bastilla-u6930438163.workers.dev');
  assert.equal(statusOut.independentFallbackSupported, false);
  assert.equal(statusOut.paidServicesEnabled, false);

  // 5. resources/list & resources/read
  const resList = (await (
    await handleWorkerFetch(
      new Request(workerUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.mcpRead}`,
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sid,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'rl', method: 'resources/list' }),
      }),
      env
    )
  ).json()) as { result: { resources: Array<{ uri: string }> } };
  assert.ok(resList.result.resources.some((r) => r.uri === 'system2810://arsdns/state'));

  const resRead = (await (
    await handleWorkerFetch(
      new Request(workerUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.mcpRead}`,
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sid,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'rr',
          method: 'resources/read',
          params: { uri: 'system2810://arsdns/state' },
        }),
      }),
      env
    )
  ).json()) as { result: { contents: Array<{ text: string }> } };
  const arsdnsRead = JSON.parse(resRead.result.contents[0].text) as { valid: boolean; headSeq: number };
  assert.equal(arsdnsRead.valid, true);
  assert.equal(arsdnsRead.headSeq, 1);

  // 6. Error codes (-32600, -32601, -32602) + DELETE session revocation
  const unknownMethod = (await (
    await handleWorkerFetch(
      new Request(workerUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.mcpRead}`,
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sid,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'err1', method: 'nope/method' }),
      }),
      env
    )
  ).json()) as { error: { code: number } };
  assert.equal(unknownMethod.error.code, -32601);

  const delResp = await handleWorkerFetch(
    new Request(workerUrl, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${tokens.mcpRead}`,
        'Mcp-Session-Id': sid,
      },
    }),
    env
  );
  assert.equal(delResp.status, 204);

  const staleAfterDelete = await handleWorkerFetch(
    new Request(workerUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokens.mcpRead}`,
        'Content-Type': 'application/json',
        'Mcp-Session-Id': sid,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'p2', method: 'ping' }),
    }),
    env
  );
  assert.equal(staleAfterDelete.status, 404);
});

test('Cloudflare Worker enforces credential scope isolation, WebCrypto operator session, DO relay round-trip, SSRF checks, and honest fallback errors', async (t) => {
  const { env, tokens, close } = makeEnv();
  t.after(close);

  const base = 'https://system-2810.bastilla-u6930438163.workers.dev';

  // Scope isolation: RELAY_AGENT_TOKEN denied on /mcp and /api/relay/status
  const agentOnMcp = await handleWorkerFetch(
    new Request(`${base}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.relayAgent}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    }),
    env
  );
  assert.equal(agentOnMcp.status, 403);
  assert.equal(((await agentOnMcp.json()) as { code: string }).code, 'AGENT_TOKEN_SCOPE_MISMATCH');

  const clientOnAgentPoll = await handleWorkerFetch(
    new Request(`${base}/api/relay/agent/poll`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.mcpRead}`, 'Content-Type': 'application/json' },
      body: '{}',
    }),
    env
  );
  assert.equal(clientOnAgentPoll.status, 401);

  // DO Relay full round-trip: offline -> poll -> ask -> poll -> complete -> result
  const offlineAsk = await handleWorkerFetch(
    new Request(`${base}/api/relay/ask`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.chatgpt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'req-system2810-offline-1', question: 'Status?' }),
    }),
    env
  );
  assert.equal(offlineAsk.status, 503);

  const poll1 = await handleWorkerFetch(
    new Request(`${base}/api/relay/agent/poll`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.relayAgent}`, 'Content-Type': 'application/json' },
      body: '{}',
    }),
    env
  );
  assert.equal(poll1.status, 200);

  const queuedAsk = await handleWorkerFetch(
    new Request(`${base}/api/relay/ask`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.chatgpt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'req-system2810-roundtrip-1', question: 'Podaj status Bastilli' }),
    }),
    env
  );
  assert.equal(queuedAsk.status, 202);

  const poll2 = (await (
    await handleWorkerFetch(
      new Request(`${base}/api/relay/agent/poll`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.relayAgent}`, 'Content-Type': 'application/json' },
        body: '{}',
      }),
      env
    )
  ).json()) as { job: { requestId: string; claim: string; question: string } };
  assert.equal(poll2.job.requestId, 'req-system2810-roundtrip-1');

  const complete = await handleWorkerFetch(
    new Request(`${base}/api/relay/agent/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.relayAgent}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestId: poll2.job.requestId,
        claim: poll2.job.claim,
        success: true,
        result: {
          reply: 'Bastilla Mitek operacyjna w trybie system-2810',
          model: 'openai/gpt-oss-20b',
          provider: 'vLLM (ebon_hawk_28)',
        },
      }),
    }),
    env
  );
  assert.equal(complete.status, 200);

  const finalRes = (await (
    await handleWorkerFetch(
      new Request(`${base}/api/relay/result`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.chatgpt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: 'req-system2810-roundtrip-1' }),
      }),
      env
    )
  ).json()) as { state: string; result: { reply: string } };
  assert.equal(finalRes.state, 'done');
  assert.match(finalRes.result.reply, /system-2810/);

  // Operator WebCrypto HMAC login cookie + WAL checkpoint endpoint
  const loginResp = await handleWorkerFetch(
    new Request(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: tokens.operator }),
    }),
    env
  );
  assert.equal(loginResp.status, 200);
  const cookiePair = (loginResp.headers.get('Set-Cookie') || '').split(';')[0];
  assert.ok(cookiePair.startsWith('__Host-bastilla=s2810.'));

  const walResp = await handleWorkerFetch(
    new Request(`${base}/api/system/wal-checkpoint`, {
      method: 'POST',
      headers: { Cookie: cookiePair, 'Content-Type': 'application/json' },
      body: JSON.stringify({ syncHeadSha: '9fd2cb2' }),
    }),
    env
  );
  assert.equal(walResp.status, 200);
  const walJson = (await walResp.json()) as { ok: boolean; walMode: string; checkpointCount: number };
  assert.equal(walJson.ok, true);
  assert.equal(walJson.walMode, 'DO_SQLITE_WAL');
  assert.ok(walJson.checkpointCount >= 1);

  // SSRF validation blocks private metadata & loopback endpoints
  assert.equal(validateSafeExternalHttpsUrl('http://127.0.0.1:3000').ok, false);
  assert.equal(validateSafeExternalHttpsUrl('https://169.254.169.254/latest').ok, false);
  assert.equal(validateSafeExternalHttpsUrl('https://evil.example', ['origin.bastilla.pl']).ok, false);
  assert.equal(validateSafeExternalHttpsUrl('https://origin.bastilla.pl', ['origin.bastilla.pl']).ok, true);

  // Static ASSETS fallback includes security headers
  const spaResp = await handleWorkerFetch(new Request(`${base}/`), env);
  assert.equal(spaResp.status, 200);
  assert.equal(spaResp.headers.get('X-Content-Type-Options'), 'nosniff');
});

test('Cloudflare transport integrates KV, D1 and authenticated relay, ignoring even a legacy AI binding', async (t) => {
  const kvStore = new Map<string, string>();
  const d1Sqlite = new DatabaseSync(':memory:');
  d1Sqlite.exec(`
    CREATE TABLE service_registry (service_key TEXT PRIMARY KEY, status TEXT NOT NULL, detail_json TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE asdns_snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT, head_seq INTEGER NOT NULL, head_hash TEXT NOT NULL, valid INTEGER NOT NULL, sync_head_sha TEXT, recorded_at TEXT NOT NULL);
    CREATE TABLE mcp_audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, method TEXT NOT NULL, tool_name TEXT, principal TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT, ts TEXT NOT NULL);
    CREATE TABLE wal_checkpoints (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, head_seq INTEGER NOT NULL, head_hash TEXT NOT NULL, sync_head_sha TEXT, ts TEXT NOT NULL);
  `);

  const { env, tokens, close } = makeEnv({
    SYSTEM_2810_KV: {
      async get(key: string) {
        return kvStore.has(key) ? kvStore.get(key) ?? null : null;
      },
      async put(key: string, value: string) {
        kvStore.set(key, value);
      },
      async delete(key: string) {
        kvStore.delete(key);
      },
      async list(opts?: { prefix?: string; limit?: number }) {
        const prefix = opts?.prefix || '';
        const keys = Array.from(kvStore.keys())
          .filter((k) => k.startsWith(prefix))
          .slice(0, opts?.limit || 50)
          .map((name) => ({ name }));
        return { keys };
      },
    },
    SYSTEM_2810_DB: {
      prepare(query: string) {
        const stmt = d1Sqlite.prepare(query);
        let args: unknown[] = [];
        const bound = {
          bind(...values: unknown[]) {
            args = values;
            return bound;
          },
          async all<T = Record<string, unknown>>() {
            return { success: true, results: stmt.all(...(args as Array<string | number | null>)) as T[] };
          },
          async first<T = Record<string, unknown>>() {
            const row = stmt.get(...(args as Array<string | number | null>)) as T | undefined;
            return row ?? null;
          },
          async run() {
            stmt.run(...(args as Array<string | number | null>));
            return { success: true };
          },
        };
        return bound;
      },
    },
  });
  let workersAiCalls = 0;
  Object.assign(env, { AI: { async run() { workersAiCalls++; throw Error('Workers AI must never be invoked'); } } });
  t.after(() => {
    d1Sqlite.close();
    close();
  });

  const base = 'https://system-2810.bastilla-u6930438163.workers.dev';

  // Read-only MCP token is blocked from writing to KV
  const deniedWrite = (await (
    await handleWorkerFetch(
      new Request(`${base}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.mcpRead}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'kv-deny',
          method: 'tools/call',
          params: { name: 'kv_state', arguments: { action: 'put', key: 'cfg:test', value: { ok: true } } },
        }),
      }),
      env
    )
  ).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  assert.equal(deniedWrite.result.isError, true);
  assert.match(deniedWrite.result.content[0].text, /INSUFFICIENT_MCP_SCOPE/);

  // Write token can persist to KV and read back
  const kvPut = (await (
    await handleWorkerFetch(
      new Request(`${base}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.mcpWrite}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'kv-put',
          method: 'tools/call',
          params: { name: 'kv_state', arguments: { action: 'put', key: 'cfg:test', value: { mode: 'system-2810' } } },
        }),
      }),
      env
    )
  ).json()) as { result: { isError: boolean } };
  assert.equal(kvPut.result.isError, false);

  // No configured backend or heartbeat: no inference or false success.
  const aiResp = (await (
    await handleWorkerFetch(
      new Request(`${base}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.operator}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'ai-1',
          method: 'tools/call',
          params: { name: 'si_ask', arguments: { question: 'Potwierdź gotowość' } },
        }),
      }),
      env
    )
  ).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  assert.equal(aiResp.result.isError, true);
  assert.match(aiResp.result.content[0].text, /PREVIEW_OFFLINE/);
  assert.equal(workersAiCalls, 0);

  // arsdns_verify persists to DO + D1 + KV and audit log captures tool calls
  const verifyResp = (await (
    await handleWorkerFetch(
      new Request(`${base}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.operator}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'av-d1',
          method: 'tools/call',
          params: { name: 'arsdns_verify', arguments: { syncHeadSha: 'd211a7c' } },
        }),
      }),
      env
    )
  ).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  assert.equal(verifyResp.result.isError, false);
  const verifyOut = JSON.parse(verifyResp.result.content[0].text) as { persistedTo: string[] };
  assert.deepEqual(verifyOut.persistedTo, ['SYSTEM_2810_DO', 'SYSTEM_2810_DB', 'SYSTEM_2810_KV']);

  const servicesResp = await handleWorkerFetch(
    new Request(`${base}/api/cloudflare/services`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokens.operator}` },
    }),
    env
  );
  assert.equal(servicesResp.status, 200);
  const servicesJson = (await servicesResp.json()) as {
    services: {
      durableObjectSqlite: { active: boolean };
      workersKv: { active: boolean; keyCount: number };
      d1Database: { active: boolean; tables: string[] };
      workersAi: { active: boolean; model: string };
    };
  };
  assert.equal(servicesJson.services.durableObjectSqlite.active, true);
  assert.equal(servicesJson.services.workersKv.active, true);
  assert.ok(servicesJson.services.workersKv.keyCount >= 2);
  assert.equal(servicesJson.services.d1Database.active, true);
  assert.ok(servicesJson.services.d1Database.tables.includes('mcp_audit_log'));
  assert.equal(servicesJson.services.workersAi.active, false);
  assert.equal(servicesJson.services.workersAi.model, null);

  const auditResp = await handleWorkerFetch(
    new Request(`${base}/api/d1/audit`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokens.operator}` },
    }),
    env
  );
  assert.equal(auditResp.status, 200);
  const auditJson = (await auditResp.json()) as { rows: Array<{ tool_name: string }> };
  assert.ok(auditJson.rows.length >= 4);

  // No fake inference readiness while relay has no authenticated heartbeat.
  const stResp = (await (
    await handleWorkerFetch(
      new Request(`${base}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.mcpRead}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'si2809-st',
          method: 'tools/call',
          params: { name: 'si2809_status', arguments: {} },
        }),
      }),
      env
    )
  ).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  assert.equal(stResp.result.isError, false);
  const stOut = JSON.parse(stResp.result.content[0].text) as {
    agentOnline: boolean;
    previewIndependent: boolean;
    agentName: string;
    model: string;
    mcpAuthTokenConfigured: boolean;
  };
  assert.equal(stOut.agentOnline, false);
  assert.equal(stOut.previewIndependent, false);
  assert.equal(stOut.agentName, 'Bastilla Mitek');
  assert.equal(stOut.model, null);
  assert.equal(stOut.mcpAuthTokenConfigured, true);
  const poll = () => handleWorkerFetch(new Request(`${base}/api/relay/agent/poll`, {
    method: 'POST', headers: { Authorization: `Bearer ${tokens.relayAgent}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  }), env);
  assert.equal((await poll()).status, 200);

  const askResp = (await (
    await handleWorkerFetch(
      new Request(`${base}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.mcpRead}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'si2809-ask',
          method: 'tools/call',
          params: { name: 'si2809_ask', arguments: { requestId: 'req_edge_gpt_2810', question: 'Zgłoś status Bastilla Mitek' } },
        }),
      }),
      env
    )
  ).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  assert.equal(askResp.result.isError, false);
  const askOut = JSON.parse(askResp.result.content[0].text) as {
    ok: boolean;
    requestId: string;
    state: string;
    previewIndependent: boolean;
    result: { reply: string; model: string; provider: string };
  };
  assert.equal(askOut.ok, true);
  assert.equal(askOut.requestId, 'req_edge_gpt_2810');
  assert.equal(askOut.state, 'queued');
  assert.equal(askOut.result, undefined);
  const claimed = await (await poll()).json() as { job: { requestId: string; claim: string } };
  assert.equal(claimed.job.requestId, 'req_edge_gpt_2810');
  const complete = await handleWorkerFetch(new Request(`${base}/api/relay/agent/complete`, {
    method: 'POST', headers: { Authorization: `Bearer ${tokens.relayAgent}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: claimed.job.requestId, claim: claimed.job.claim, success: true,
      result: { reply: 'Bastilla relay test', model: 'gemini-3.5-flash-lite', provider: 'gemini' } }),
  }), env);
  assert.equal(complete.status, 200);

  const resResp = (await (
    await handleWorkerFetch(
      new Request(`${base}/mcp`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.mcpRead}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'si2809-res',
          method: 'tools/call',
          params: { name: 'si2809_result', arguments: { requestId: 'req_edge_gpt_2810' } },
        }),
      }),
      env
    )
  ).json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
  assert.equal(resResp.result.isError, false);
  const resOut = JSON.parse(resResp.result.content[0].text) as {
    ok: boolean;
    state: string;
    result: { reply: string; model: string };
  };
  assert.equal(resOut.ok, true);
  assert.equal(resOut.state, 'done');
  assert.equal(resOut.result.model, 'gemini-3.5-flash-lite');
  assert.match(resOut.result.reply, /Bastilla relay test/i);
  assert.equal(workersAiCalls, 0);
});

test('Worker direct mode uses only explicit external vLLM and validates model-list and actual returned model', async (t) => {
  const { env, tokens, close } = makeEnv({
    VLLM_BASE_URL: 'https://trusted-vllm.example/v1',
    VLLM_MODEL: 'openai/gpt-oss-20b',
    VLLM_API_KEY: 'external-test-only',
  });
  t.after(close);
  let calls = 0;
  Object.assign(env, { AI: { async run() { throw Error('Must never call Workers AI'); } } });
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    calls++;
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer external-test-only');
    assert.equal(init?.redirect, 'error');
    if (input === 'https://trusted-vllm.example/v1/models') return Response.json({ data: [{ id: 'openai/gpt-oss-20b' }] });
    assert.equal(input, 'https://trusted-vllm.example/v1/chat/completions');
    return Response.json({ model: 'openai/gpt-oss-20b', choices: [{ message: { content: '42' } }] });
  });
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await handleWorkerFetch(new Request('https://system-2810.bastilla-u6930438163.workers.dev/mcp', {
      method: 'POST', headers: { Authorization: `Bearer ${tokens.mcpRead}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: args } }),
    }), env);
    const rpc = await response.json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    return { error: rpc.result.isError, out: JSON.parse(rpc.result.content[0].text) };
  };
  const status = await call('si2809_status');
  assert.equal(status.error, false);
  assert.equal(status.out.directModelReachable, true);
  assert.equal(status.out.inferenceVerified, false);
  const answer = await call('si2809_ask', { requestId: 'external_inference1', question: '17+25' });
  assert.equal(answer.error, false);
  assert.equal(answer.out.state, 'done');
  assert.equal(answer.out.result.provider, 'vllm-edge-direct');
  assert.equal(answer.out.result.model, 'openai/gpt-oss-20b');
  assert.equal(answer.out.result.reply, '42');
  const repeated = await call('si2809_ask', { requestId: 'external_inference1', question: '17+25' });
  assert.equal(repeated.error, true);
  assert.equal(calls, 2);
});

test('authenticated image transport returns true PNG only, validates the relay image and emits native MCP image content', async (t) => {
  const { makeRelayTestImage, validateRelayImage } = await import('../src/lib/relayMedia');
  const { env, tokens, close } = makeEnv({
    // image_test must never call a direct model even when one is configured.
    VLLM_BASE_URL: 'https://trusted-vllm.example/v1',
    VLLM_MODEL: 'openai/gpt-oss-20b',
  });
  t.after(close);
  let externalCalls = 0;
  t.mock.method(globalThis, 'fetch', async () => { externalCalls++; throw Error('unexpected network or model call'); });
  const base = 'https://system-2810.bastilla-u6930438163.workers.dev';
  const client = tokens.chatgpt;
  const agent = tokens.relayAgent;
  const req = (path: string, method: 'GET' | 'POST', token?: string, body?: unknown) => handleWorkerFetch(new Request(base + path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }), env);
  const post = (path: string, token: string, body: unknown) => req('/api/relay/' + path, 'POST', token, body);
  const expected = await makeRelayTestImage();

  // A private diagnostic verifies only the Worker transport, no backend heartbeat required.
  assert.equal((await req('/api/relay/media-test', 'GET')).status, 401);
  assert.equal((await req('/api/relay/media-test', 'GET', agent)).status, 403);
  const savedDo = env.SYSTEM_2810_DO;
  delete env.SYSTEM_2810_DO;
  const mediaResponse = await req('/api/relay/media-test', 'GET', client);
  env.SYSTEM_2810_DO = savedDo;
  assert.equal(mediaResponse.status, 200);
  assert.equal(mediaResponse.headers.get('Cache-Control'), 'no-store');
  const media = await mediaResponse.json() as { ok: boolean; source: string; agent: string; inferenceUsed: boolean; image: unknown };
  assert.equal(media.ok, true);
  assert.equal(media.source, 'system-2810 worker transport only');
  assert.equal(media.agent, 'system-2810-worker');
  assert.equal(media.inferenceUsed, false);
  assert.deepEqual(await validateRelayImage(media.image), expected);
  assert.equal((await req('/api/relay/media-test', 'POST', client, {})).status, 405);

  const requestId = 'image_test_req_2809';
  const question = 'Wygeneruj diagnostyczny PNG';
  const ask = { requestId, question, kind: 'image_test' };
  const offline = await post('ask', client, ask);
  assert.equal(offline.status, 503);
  assert.equal((await offline.json() as { code: string }).code, 'PREVIEW_OFFLINE');
  assert.equal((await post('agent/poll', client, {})).status, 401);
  assert.equal((await post('agent/poll', agent, {})).status, 200);
  assert.equal((await post('ask', client, { ...ask, kind: 'other' })).status, 400);
  const queued = await post('ask', client, ask);
  assert.equal(queued.status, 202);
  assert.equal((await queued.json() as { kind: string }).kind, 'image_test');
  // Different kind with same request ID is a conflict, not a second job.
  assert.equal((await post('ask', client, { requestId, question, kind: 'text' })).status, 409);
  assert.equal((await post('store-direct', client, { requestId, question, result: { image: expected } })).status, 404);

  // The MCP ask also bypasses the configured direct inference endpoint.
  const callMcp = async (name: string, args: Record<string, unknown>) => {
    const response = await req('/mcp', 'POST', tokens.mcpRead, {
      jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: args },
    });
    return (await response.json()) as { result: { isError: boolean; content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> } };
  };
  const duplicate = await callMcp('si2809_ask', ask);
  assert.equal(duplicate.result.isError, false);
  assert.equal(JSON.parse(duplicate.result.content[0].text || '').state, 'queued');

  const polled = await (await post('agent/poll', agent, {})).json() as { job: { requestId: string; claim: string; kind: string } };
  assert.equal(polled.job.kind, 'image_test');
  assert.equal(polled.job.requestId, requestId);
  const completionBase = { requestId, claim: polled.job.claim, success: true };
  const result = { reply: 'Test diagnostyczny PNG bez inferencji', model: 'none', provider: 'bastilla-local-diagnostic', image: expected };
  // Clients and fabricated provider claims cannot complete jobs, even with image bytes.
  assert.equal((await post('agent/complete', client, { ...completionBase, result })).status, 401);
  const falselyLabeled = await post('agent/complete', agent, { ...completionBase, result: { ...result, provider: 'gemini', model: 'gemini-3.5-flash-lite' } });
  assert.equal(falselyLabeled.status, 400);
  assert.equal((await falselyLabeled.json() as { code: string }).code, 'INVALID_IMAGE_TEST_PROVENANCE');
  const corrupted = await post('agent/complete', agent, { ...completionBase, result: { ...result, image: { ...expected, sha256: '0'.repeat(64) } } });
  assert.equal(corrupted.status, 400);
  assert.equal((await corrupted.json() as { code: string }).code, 'INVALID_IMAGE_RESULT');
  assert.equal((await post('agent/complete', agent, { ...completionBase, result })).status, 200);

  const received = await (await post('result', client, { requestId })).json() as {
    kind: string; state: string; result: { image: unknown; provider: string; model: string; source: string };
  };
  assert.equal(received.kind, 'image_test');
  assert.equal(received.state, 'done');
  assert.equal(received.result.model, 'none');
  assert.equal(received.result.provider, 'bastilla-local-diagnostic');
  assert.match(received.result.source, /no inference/);
  assert.deepEqual(await validateRelayImage(received.result.image), expected);

  const mcp = await callMcp('si2809_result', { requestId });
  assert.equal(mcp.result.isError, false);
  assert.equal(mcp.result.content.length, 2);
  assert.deepEqual(mcp.result.content[1], { type: 'image', data: expected.data, mimeType: 'image/png' });
  assert.equal(JSON.parse(mcp.result.content[0].text || '').result.image.sha256, expected.sha256);
  assert.ok(!mcp.result.content[0].text?.includes(expected.data));

  // Existing text jobs cannot smuggle an image; a correct text completion still works.
  const textId = 'normal_text_req_2809';
  assert.equal((await post('ask', client, { requestId: textId, question: '17+25' })).status, 202);
  const textJob = await (await post('agent/poll', agent, {})).json() as { job: { requestId: string; claim: string; kind?: string } };
  assert.equal(textJob.job.kind, undefined);
  const textResult = { reply: '42', provider: 'gemini', model: 'gemini-3.5-flash-lite' };
  const finishText = { requestId: textId, claim: textJob.job.claim, success: true };
  const unexpectedImage = await post('agent/complete', agent, { ...finishText, result: { ...textResult, image: expected } });
  assert.equal(unexpectedImage.status, 400);
  assert.equal((await unexpectedImage.json() as { code: string }).code, 'UNEXPECTED_IMAGE_RESULT');
  assert.equal((await post('agent/complete', agent, { ...finishText, result: textResult })).status, 200);
  const textMcp = await callMcp('si2809_result', { requestId: textId });
  assert.deepEqual(textMcp.result.content.map(c => c.type), ['text']);
  assert.equal(JSON.parse(textMcp.result.content[0].text || '').result.reply, '42');
  assert.equal(externalCalls, 0);

  // The prior content-retention limit also applies to the private image bytes.
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 11 * 60_000);
  const expired = await post('result', client, { requestId });
  assert.equal(expired.status, 410);
  assert.equal((await expired.json() as { code: string }).code, 'RESULT_EXPIRED');
});

test('Worker MCP supports 2025-06-18, prompts/list, prompts/get, research engine persistence, relay history, long replies, and DO session revocation', async () => {
  const { env, tokens, close } = makeEnv();
  try {
    const base = 'https://system-2810.bastilla-u6930438163.workers.dev';
    const mcp = (body: unknown, token = tokens.mcpRead, headers: Record<string, string> = {}) =>
      handleWorkerFetch(new Request(`${base}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...headers,
        },
        body: JSON.stringify(body),
      }), env);

    // 1. Negotiate 2025-06-18 and confirm capabilities.prompts
    const initResp = await mcp({
      jsonrpc: '2.0',
      id: 'init-2025-06',
      method: 'initialize',
      params: { protocolVersion: '2025-06-18' },
    });
    assert.equal(initResp.status, 200);
    assert.equal(initResp.headers.get('Mcp-Protocol-Version'), '2025-06-18');
    const sid = initResp.headers.get('Mcp-Session-Id');
    assert.ok(sid && sid.startsWith('s2810_'));
    const initJson = await initResp.json() as { result: { protocolVersion: string; capabilities: { prompts?: { listChanged: boolean } } } };
    assert.equal(initJson.result.protocolVersion, '2025-06-18');
    assert.equal(initJson.result.capabilities.prompts?.listChanged, false);

    // 2. prompts/list & prompts/get (and Mcp-Protocol-Version echoed on subsequent calls)
    const promptsResp = await mcp({ jsonrpc: '2.0', id: 'pl', method: 'prompts/list' }, tokens.mcpRead, { 'Mcp-Session-Id': sid });
    assert.equal(promptsResp.headers.get('Mcp-Protocol-Version'), '2025-06-18');
    const promptsJson = await promptsResp.json() as { result: { prompts: Array<{ name: string }> } };
    assert.ok(promptsJson.result.prompts.some((p) => p.name === 'bastilla_research_experiment'));

    const promptGet = await (await mcp({
      jsonrpc: '2.0',
      id: 'pg',
      method: 'prompts/get',
      params: { name: 'bastilla_research_experiment', arguments: { projectId: 'algebra97' } },
    })).json() as { result: { messages: Array<{ content: { text: string } }> } };
    assert.match(promptGet.result.messages[0].content.text, /algebra97/);

    // 3. Research catalog resource + research_run + research_results persistence in DO SQLite
    const catRes = await (await mcp({
      jsonrpc: '2.0',
      id: 'rc',
      method: 'resources/read',
      params: { uri: 'system2810://research/catalog' },
    })).json() as { result: { contents: Array<{ text: string }> } };
    assert.equal(JSON.parse(catRes.result.contents[0].text).totalProjects, 9);

    const runRes = await (await mcp({
      jsonrpc: '2.0',
      id: 'rr',
      method: 'tools/call',
      params: { name: 'research_run', arguments: { projectId: 'sphere-antisphere', params: { vector: [1, -2, 3] } } },
    })).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    assert.equal(runRes.result.isError, false);
    const runData = JSON.parse(runRes.result.content[0].text) as { runId: string; persisted: boolean; measurements: { invariantVerified: boolean } };
    assert.equal(runData.persisted, true);
    assert.equal(runData.measurements.invariantVerified, true);

    const savedRes = await (await mcp({
      jsonrpc: '2.0',
      id: 'rl',
      method: 'tools/call',
      params: { name: 'research_results', arguments: { projectId: 'sphere-antisphere', limit: 5 } },
    })).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    assert.equal(savedRes.result.isError, false);
    const savedData = JSON.parse(savedRes.result.content[0].text) as { results: Array<{ runId: string }> };
    assert.ok(savedData.results.some((r) => r.runId === runData.runId));

    // 4. Long reply (> 20k chars) transported intact via relay + sanitized si2809_history
    const longReply = 'B'.repeat(22_000);
    const agentHeaders = { Authorization: `Bearer ${tokens.relayAgent}`, 'Content-Type': 'application/json' };
    const clientHeaders = { Authorization: `Bearer ${tokens.chatgpt}`, 'Content-Type': 'application/json' };
    await handleWorkerFetch(new Request(`${base}/api/relay/agent/poll`, { method: 'POST', headers: agentHeaders, body: '{}' }), env);
    const askId = 'long_reply_test_2810';
    const askResp = await handleWorkerFetch(new Request(`${base}/api/relay/ask`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({ requestId: askId, question: 'Wygeneruj długą odpowiedź testową' }),
    }), env);
    assert.equal(askResp.status, 202);
    const polled = await (await handleWorkerFetch(new Request(`${base}/api/relay/agent/poll`, {
      method: 'POST',
      headers: agentHeaders,
      body: '{}',
    }), env)).json() as { job: { requestId: string; claim: string } };
    const completeResp = await handleWorkerFetch(new Request(`${base}/api/relay/agent/complete`, {
      method: 'POST',
      headers: agentHeaders,
      body: JSON.stringify({
        requestId: polled.job.requestId,
        claim: polled.job.claim,
        success: true,
        result: { reply: longReply, model: 'test-model', provider: 'test-provider' },
      }),
    }), env);
    assert.equal(completeResp.status, 200);
    const resultJson = await (await handleWorkerFetch(new Request(`${base}/api/relay/result`, {
      method: 'POST',
      headers: clientHeaders,
      body: JSON.stringify({ requestId: askId }),
    }), env)).json() as { state: string; result: { reply: string } };
    assert.equal(resultJson.state, 'done');
    assert.equal(resultJson.result.reply.length, 22_000);

    const histJson = await (await mcp({
      jsonrpc: '2.0',
      id: 'hist',
      method: 'tools/call',
      params: { name: 'si2809_history', arguments: { limit: 5 } },
    })).json() as { result: { isError: boolean; content: Array<{ text: string }> } };
    assert.equal(histJson.result.isError, false);
    const histRaw = histJson.result.content[0].text;
    assert.ok(!histRaw.includes('BBBBBB'), 'History must not leak raw reply text');
    const histData = JSON.parse(histRaw) as { entries: Array<{ requestId: string; resultLength: number }> };
    assert.ok(histData.entries.some((e) => e.requestId === askId && e.resultLength === 22_000));

    // 5. CORS preflight headers include Last-Event-ID and expose Retry-After
    const optResp = await handleWorkerFetch(new Request(`${base}/mcp`, {
      method: 'OPTIONS',
      headers: { Origin: base },
    }), env);
    assert.equal(optResp.status, 204);
    assert.match(optResp.headers.get('Access-Control-Allow-Headers') || '', /Last-Event-ID/);
    assert.match(optResp.headers.get('Access-Control-Expose-Headers') || '', /Retry-After/);

    // 6. DELETE /mcp revokes session durably in DO
    const delResp = await handleWorkerFetch(new Request(`${base}/mcp`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokens.mcpRead}`, 'Mcp-Session-Id': sid },
    }), env);
    assert.equal(delResp.status, 204);
    const afterDel = await mcp({ jsonrpc: '2.0', id: 'after-del', method: 'ping' }, tokens.mcpRead, { 'Mcp-Session-Id': sid });
    assert.equal(afterDel.status, 404);
  } finally {
    close();
  }
});

test('Cloudflare Worker enforces strict Firebase Hosting CORS/CORP headers and protects /ws/terminal upgrades', async (t) => {
  const { env, tokens, close } = makeEnv();
  t.after(close);

  const base = 'https://system-2810.bastilla-u6930438163.workers.dev';
  const fbOrigin = 'https://gen-lang-client-0695096289.web.app';

  // Preflight for Firebase Hosting origin returns 204 with exact origin (no wildcard)
  const okOptions = await handleWorkerFetch(
    new Request(`${base}/api/auth/login`, {
      method: 'OPTIONS',
      headers: { Origin: fbOrigin },
    }),
    env
  );
  assert.equal(okOptions.status, 204);
  assert.equal(okOptions.headers.get('Access-Control-Allow-Origin'), fbOrigin);
  assert.equal(okOptions.headers.get('Cross-Origin-Resource-Policy'), 'cross-origin');

  // Untrusted origin denied on preflight and authenticated API
  const evilOptions = await handleWorkerFetch(
    new Request(`${base}/api/auth/login`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    }),
    env
  );
  assert.equal(evilOptions.status, 403);
  assert.equal(evilOptions.headers.get('Access-Control-Allow-Origin'), null);

  // Authenticated cross-origin API request from Firebase Hosting succeeds with CORS & CORP headers
  const servicesResp = await handleWorkerFetch(
    new Request(`${base}/api/cloudflare/services`, {
      method: 'GET',
      headers: {
        Origin: fbOrigin,
        Authorization: `Bearer ${tokens.operator}`,
        'X-Requested-With': 'Bastilla-UI',
      },
    }),
    env
  );
  assert.equal(servicesResp.status, 200);
  assert.equal(servicesResp.headers.get('Access-Control-Allow-Origin'), fbOrigin);
  assert.equal(servicesResp.headers.get('Cross-Origin-Resource-Policy'), 'cross-origin');

  // WebSocket upgrade with ticket from allowlisted origin returns honest 503 when ORIGIN_2809_URL is unset, and 403 for evil origin
  const evilWs = await handleWorkerFetch(
    new Request(`${base}/ws/terminal?cols=100&rows=28&ticket=${'a'.repeat(48)}`, {
      headers: { Origin: 'https://evil.example', Upgrade: 'websocket' },
    }),
    env
  );
  assert.equal(evilWs.status, 403);

  const validOriginWs = await handleWorkerFetch(
    new Request(`${base}/ws/terminal?cols=100&rows=28&ticket=${'a'.repeat(48)}`, {
      headers: { Origin: fbOrigin, Upgrade: 'websocket' },
    }),
    env
  );
  assert.equal(validOriginWs.status, 503);
  assert.equal(((await validOriginWs.json()) as { code: string }).code, 'ORIGIN_2809_UNCONFIGURED');
});


