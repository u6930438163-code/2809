import {verifyWorkerApiAuth} from './security';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { ShipAgentCoordinatorDO } from './index';
import type {
  CfD1Database,
  CfD1PreparedStatement,
  CfDurableObjectNamespace,
  CfDurableObjectState,
  CfExecutionContext,
  CfKVNamespace,
  CfScheduledController,
  ShipWorkerEnv,
} from './types';

function createInMemoryKv(): CfKVNamespace {
  const store = new Map<string, string>();
  return {
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
    async list(options) {
      const prefix = options?.prefix ?? '';
      const keys = Array.from(store.keys())
        .filter((k) => k.startsWith(prefix))
        .map((name) => ({ name }));
      return { keys };
    },
  };
}

function createInMemoryD1(): CfD1Database {
  const shipMemory = new Map<string, { key: string; value_json: string; scope: string; updated_at: string; updated_by: string }>();
  const systemEvents: Array<{ id: string; source: string; level: string; summary: string; payload_json: string | null; ts: string }> = [];
  const mcpAuditLog: Array<{ id: string; session_id: string; method: string; tool_name: string | null; status: string; latency_ms: number; ts: string }> = [];
  const asyncJobs = new Map<string, { id: string; kind: string; status: string; payload_json: string; result_json: string | null; created_at: string; updated_at: string }>();

  function buildStatement(query: string, bound: unknown[] = []): CfD1PreparedStatement {
    const q = query.trim().replace(/\s+/g, ' ');
    return {
      bind(...values: unknown[]) {
        return buildStatement(query, values);
      },
      async first<T = Record<string, unknown>>() {
        if (q.startsWith('SELECT COUNT(*) AS cnt FROM ship_memory')) {
          return { cnt: shipMemory.size } as T;
        }
        if (q.startsWith('SELECT COUNT(*) AS cnt FROM ship_messages')) {
          return { cnt: 0 } as T;
        }
        if (q.startsWith('SELECT COUNT(*) AS cnt FROM system_events')) {
          return { cnt: systemEvents.length } as T;
        }
        if (q.startsWith('SELECT COUNT(*) AS cnt FROM async_jobs')) {
          return { cnt: asyncJobs.size } as T;
        }
        if (q.startsWith('SELECT key, value_json, scope, updated_at, updated_by FROM ship_memory WHERE key = ?')) {
          const row = shipMemory.get(String(bound[0]));
          return (row ?? null) as T | null;
        }
        return null;
      },
      async all<T = Record<string, unknown>>() {
        if (q.startsWith('SELECT key, scope, updated_at, updated_by FROM ship_memory')) {
          return { success: true, results: Array.from(shipMemory.values()) as unknown as T[] };
        }
        if (q.startsWith('SELECT id, source, level, summary, ts FROM system_events')) {
          return { success: true, results: [...systemEvents].reverse() as unknown as T[] };
        }
        if (q.startsWith('SELECT id, session_id, method, tool_name, status, latency_ms, ts FROM mcp_audit_log')) {
          return { success: true, results: [...mcpAuditLog].reverse() as unknown as T[] };
        }
        if (q.startsWith('SELECT id, kind, status, created_at, updated_at FROM async_jobs')) {
          return { success: true, results: Array.from(asyncJobs.values()) as unknown as T[] };
        }
        return { success: true, results: [] };
      },
      async run() {
        if (q.startsWith('INSERT INTO ship_memory')) {
          const [key, value_json, scope, updated_at, updated_by] = bound as [string, string, string, string, string];
          shipMemory.set(key, { key, value_json, scope, updated_at, updated_by });
        } else if (q.startsWith('INSERT INTO system_events')) {
          const [id, source, level, summary, payload_json, ts] = bound as [string, string, string, string, string | null, string];
          systemEvents.push({ id, source, level, summary, payload_json, ts });
        } else if (q.startsWith('INSERT INTO mcp_audit_log')) {
          const [id, session_id, method, tool_name, status, latency_ms, ts] = bound as [
            string,
            string,
            string,
            string | null,
            string,
            number,
            string,
          ];
          mcpAuditLog.push({ id, session_id, method, tool_name, status, latency_ms, ts });
        } else if (q.startsWith('INSERT INTO async_jobs')) {
          const [id, kind, status, payload_json, result_json, created_at, updated_at] = bound as [
            string,
            string,
            string,
            string,
            string | null,
            string,
            string,
          ];
          asyncJobs.set(id, { id, kind, status, payload_json, result_json, created_at, updated_at });
        }
        return { success: true, meta: { changes: 1 } };
      },
    };
  }

  return {
    prepare(query: string) {
      return buildStatement(query);
    },
    async batch(statements) {
      const out = [];
      for (const s of statements) {
        await s.run();
        out.push({ success: true });
      }
      return out;
    },
  };
}

function createInMemoryDo(env: ShipWorkerEnv): CfDurableObjectNamespace {
  const mem = new Map<string, unknown>();
  const doState: CfDurableObjectState = {
    id: { toString: () => 'do-ship-2809-primary' },
    storage: {
      async get<T = unknown>(key: string) {
        return mem.get(key) as T | undefined;
      },
      async put(key: string, value: unknown) {
        mem.set(key, value);
      },
      async delete(key: string) {
        return mem.delete(key);
      },
      async list<T = unknown>() {
        return mem as unknown as Map<string, T>;
      },
    },
    getWebSockets: () => [],
  };
  const instance = new ShipAgentCoordinatorDO(doState, env);
  return {
    idFromName: () => doState.id,
    get: () => ({
      fetch: (input: RequestInfo | URL, init?: RequestInit) =>
        instance.fetch(input instanceof Request ? input : new Request(input, init)),
    }),
  };
}

function makeTestEnv(overrides?: Partial<ShipWorkerEnv>): ShipWorkerEnv {
  const env: ShipWorkerEnv = {
    CLOUDFLARE_ACCOUNT_ID: '8b4fc8cc0b4ff64c37b130683d86face',
    CLOUDFLARE_WORKER_NAME: 'ship-2809-edge',
    BACKEND_AUTH_TOKEN: 'test-backend-token-secret-2809-00000000',
    MCP_AUTH_TOKEN: 'test-mcp-token-secret-2809-00000000',
    SHIP_KV: createInMemoryKv(),
    SHIP_DB: createInMemoryD1(),
    ...overrides,
  };
  if (!env.SHIP_AGENT_DO) {
    env.SHIP_AGENT_DO = createInMemoryDo(env);
  }
  return env;
}

const dummyCtx: CfExecutionContext = {
  waitUntil: () => {},
  passThroughOnException: () => {},
};

test('Worker /api/cf/health reports exact bindings honestly without faking R2/Queue', async () => {
  const env = makeTestEnv();
  const res = await worker.fetch(new Request('https://ship-2809-edge.workers.dev/api/cf/health'), env, dummyCtx);
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    ok: boolean;
    bindings: Record<string, boolean>;
  };
  assert.equal(body.ok, true);
  assert.equal(body.bindings.kv, true);
  assert.equal(body.bindings.d1, true);
  assert.equal(body.bindings.durableObject, true);
  assert.equal(body.bindings.r2, false);
  assert.equal(body.bindings.queue, false);
});

test('Worker REST API and MCP reject unauthenticated, wrong-token, and untrusted-origin requests', async () => {
  const env = makeTestEnv();
  const noAuth = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/api/cf/diagnostics'),
    env,
    dummyCtx
  );
  assert.equal(noAuth.status, 401);

  const badAuth = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    }),
    env,
    dummyCtx
  );
  assert.equal(badAuth.status, 403);

  const badOrigin = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/mcp', {
      method: 'POST',
      headers: {
        Origin: 'https://evil.attacker.example',
        Authorization: `Bearer ${env.MCP_AUTH_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    }),
    env,
    dummyCtx
  );
  assert.equal(badOrigin.status, 403);
  assert.equal(badOrigin.headers.get('access-control-allow-origin'), null);
});

test('Worker R2 endpoints return honest 503 billing/binding error when R2 is unbound', async () => {
  const env = makeTestEnv();
  const res = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/api/cf/files', {
      headers: { Authorization: `Bearer ${env.BACKEND_AUTH_TOKEN}` },
    }),
    env,
    dummyCtx
  );
  assert.equal(res.status, 503);
  const body = (await res.json()) as { code: string };
  assert.equal(body.code, 'R2_UNAVAILABLE_BILLING_OR_BINDING');
});

test('Worker SSRF guard blocks non-HTTPS and private AI Gateway URLs', async () => {
  const env = makeTestEnv({ CF_AI_GATEWAY_URL: 'http://169.254.169.254/latest/meta-data' });
  const res = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/api/cf/ai-gateway/probe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.BACKEND_AUTH_TOKEN}` },
    }),
    env,
    dummyCtx
  );
  assert.equal(res.status, 400);
  const body = (await res.json()) as { code: string };
  assert.equal(body.code, 'SSRF_BLOCKED');
});

test('MCP Streamable HTTP full JSON-RPC lifecycle (initialize -> tools/list -> memory write/read -> job enqueue -> DELETE)', async () => {
  const env = makeTestEnv({
    MCP_ALLOW_WRITES:'true',
    MCP_WRITE_TOKEN:'test-mcp-write-secret-2809-00000000',
    CF_ACCESS_CLIENT_ID: 'access-id-2809',
    CF_ACCESS_CLIENT_SECRET: 'access-sec-2809',
  });
  const baseHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${env.MCP_WRITE_TOKEN}`,
    'CF-Access-Client-Id': 'access-id-2809',
    'CF-Access-Client-Secret': 'access-sec-2809',
  };

  const initRes = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/mcp', {
      method: 'POST',
      headers: baseHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    }),
    env,
    dummyCtx
  );
  assert.equal(initRes.status, 200);
  const sessionId = initRes.headers.get('mcp-session-id');
  assert.ok(sessionId && sessionId.startsWith('mcp-sess-'));

  const listRes = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/mcp', {
      method: 'POST',
      headers: { ...baseHeaders, 'Mcp-Session-Id': sessionId },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    }),
    env,
    dummyCtx
  );
  const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
  assert.ok(listJson.result.tools.some((t) => t.name === 'ship_memory_write'));
  assert.ok(listJson.result.tools.some((t) => t.name === 'ship_diagnostics'));

  const writeRes = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/mcp', {
      method: 'POST',
      headers: { ...baseHeaders, 'Mcp-Session-Id': sessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'ship_memory_write',
          arguments: { key: 'orbit/sector', value: { sector: '2809-Alpha', locked: true } },
        },
      }),
    }),
    env,
    dummyCtx
  );
  assert.equal(writeRes.status, 200);

  const readRes = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/mcp', {
      method: 'POST',
      headers: { ...baseHeaders, 'Mcp-Session-Id': sessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'ship_memory_read', arguments: { key: 'orbit/sector' } },
      }),
    }),
    env,
    dummyCtx
  );
  const readJson = (await readRes.json()) as { result: { content: Array<{ text: string }> } };
  const parsedRead = JSON.parse(readJson.result.content[0].text) as { value: { sector: string } };
  assert.equal(parsedRead.value.sector, '2809-Alpha');

  const jobRes = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/mcp', {
      method: 'POST',
      headers: { ...baseHeaders, 'Mcp-Session-Id': sessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'ship_job_enqueue', arguments: { kind: 'sphere_sync', payload: { R: 100 } } },
      }),
    }),
    env,
    dummyCtx
  );
  const jobJson = (await jobRes.json()) as { result: { content: Array<{ text: string }> } };
  const parsedJob = JSON.parse(jobJson.result.content[0].text) as { status: string; queueDispatched: boolean };
  assert.equal(parsedJob.queueDispatched, false);
  assert.equal(parsedJob.status, 'DEFERRED_PAID_QUEUE_UNAVAILABLE');

  const delRes = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/mcp', {
      method: 'DELETE',
      headers: { ...baseHeaders, 'Mcp-Session-Id': sessionId },
    }),
    env,
    dummyCtx
  );
  assert.equal(delRes.status, 200);
});

test('Worker Cron scheduled handler records heartbeat in KV and event in D1', async () => {
  const env = makeTestEnv();
  const controller: CfScheduledController = { cron: '*/15 * * * *', scheduledTime: Date.now() };
  await worker.scheduled(controller, env, dummyCtx);
  const hb = await env.SHIP_KV!.get('cron:last_heartbeat');
  assert.ok(typeof hb === 'string' && hb.length > 10);
  const events = await env.SHIP_DB!.prepare('SELECT id, source, level, summary, ts FROM system_events').all();
  assert.equal(events.results.length, 1);
});

test('Worker enforces strict JSON Content-Type (415), bounded payload sizes (413), SSRF port/IP blocking, and uniform security headers', async () => {
  const env = makeTestEnv();

  // Security headers present on responses
  const healthRes = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/api/cf/health', { method: 'GET' }),
    env,
    dummyCtx
  );
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(healthRes.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(healthRes.headers.get('cache-control'), 'no-store');

  // Form-encoded Content-Type blocked with 415 on MCP and Worker POST
  const nonJsonMcp = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.MCP_AUTH_TOKEN}`,
        'Content-Type': 'text/plain',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    }),
    env,
    dummyCtx
  );
  assert.equal(nonJsonMcp.status, 415);

  const oversizedMemory = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/api/cf/memory', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.BACKEND_AUTH_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ key: 'big', value: 'x'.repeat(150_000) }),
    }),
    env,
    dummyCtx
  );
  assert.equal(oversizedMemory.status, 413);

  // SSRF blocks custom non-443 ports and integer IP notations
  const envPort = makeTestEnv({ CF_AI_GATEWAY_URL: 'https://gateway.ai.cloudflare.com:8443/v1/abc' });
  const portRes = await worker.fetch(
    new Request('https://ship-2809-edge.workers.dev/api/cf/ai-gateway/probe', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.BACKEND_AUTH_TOKEN}` },
    }),
    envPort,
    dummyCtx
  );
  assert.equal(portRes.status, 400);
});

test('edge read token cannot write, partial Access configuration and missing rate limiter fail closed',async()=>{
  const env=makeTestEnv({MCP_ALLOW_WRITES:'false'});const url='https://ship-2809-edge.workers.dev/mcp';const headers={Authorization:`Bearer ${env.MCP_AUTH_TOKEN}`,'Content-Type':'application/json'};
  const list=await worker.fetch(new Request(url,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})}),env,dummyCtx);
  assert.ok(!(await list.json() as any).result.tools.some((x:any)=>x.name==='ship_memory_write'));
  const write=await worker.fetch(new Request(url,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'ship_memory_write',arguments:{key:'forbidden',value:1}}})}),env,dummyCtx);
  assert.equal((await write.json() as any).error.code,-32602);
  const broken=makeTestEnv({CF_ACCESS_CLIENT_ID:'partial'});assert.equal((await worker.fetch(new Request(url,{method:'POST',headers,body:'{}'}),broken,dummyCtx)).status,503);
  const noDo={...env,SHIP_AGENT_DO:undefined};assert.equal((await worker.fetch(new Request(url,{method:'POST',headers,body:'{}'}),noDo,dummyCtx)).status,503);
  assert.equal((await worker.fetch(new Request('https://ship-2809-edge.workers.dev/ws'),env,dummyCtx)).status,401);
});


// A credential shared across private relay and ordinary MCP cannot broaden its scope.
test('edge fails closed when private connector, agent or backend credentials overlap MCP',async()=>{
  for(const field of ['RELAY_CHATGPT_TOKEN','RELAY_AGENT_TOKEN','BACKEND_AUTH_TOKEN'] as const){
    const env=makeTestEnv();
    env[field]=env.MCP_AUTH_TOKEN;
    const request=new Request('https://ship-2809-edge.workers.dev/mcp',{method:'POST',headers:{Authorization:`Bearer ${env.MCP_AUTH_TOKEN}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'scope-test',version:'1'}}})});
    const result=await verifyWorkerApiAuth(request,env,'mcp');
    assert.equal(result.authorized,false);
    assert.equal(result.code,'AUTH_SCOPE_COLLISION');
  }
});
