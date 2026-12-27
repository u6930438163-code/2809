import {
  buildWorkerCorsHeaders,
  isWorkerJsonContentType,
  readBoundedRequestText,
  sanitizeStorageKey,
  verifyWorkerApiAuth,
} from './security';
import type { ShipWorkerEnv } from './types';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const SHIP_MCP_TOOLS: McpToolDescriptor[] = [
  {
    name: 'ship_diagnostics',
    description:
      'Zwraca rzeczywisty stan powiązań Cloudflare Worker (KV, D1, Durable Objects, R2, Queues, AI Gateway) i statystyki D1.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'ship_memory_read',
    description: 'Odczytuje trwałą pamięć Statku 2809 z bazy Cloudflare D1 (z cache Workers KV).',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Opcjonalny klucz pamięci. Jeśli pominięty, zwraca listę ostatnich wpisów.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ship_memory_write',
    description: 'Zapisuje wartość JSON w trwałej pamięci D1 (parametryzowany SQL) oraz synchronizuje Workers KV.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Bezpieczny klucz (a-z, A-Z, 0-9, ., _, /, -).' },
        value: { description: 'Dowolna wartość JSON do zapisania.' },
        scope: { type: 'string', description: 'Zakres pamięci (domyślnie ship).' },
      },
      required: ['key', 'value'],
      additionalProperties: false,
    },
  },
  {
    name: 'ship_kv_get',
    description: 'Odczytuje konfigurację pomocniczą z Cloudflare Workers KV.',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string' },
      },
      required: ['key'],
      additionalProperties: false,
    },
  },
  {
    name: 'ship_kv_set',
    description: 'Zapisuje konfigurację pomocniczą w Cloudflare Workers KV (opcjonalny TTL w sekundach).',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string' },
        value: { type: 'string' },
        ttlSeconds: { type: 'number' },
      },
      required: ['key', 'value'],
      additionalProperties: false,
    },
  },
  {
    name: 'ship_files_list',
    description: 'Lista plików w R2 Storage (jeśli R2 jest powiązane i aktywne bez naruszania zasad billingu).',
    inputSchema: {
      type: 'object',
      properties: {
        prefix: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'ship_file_write',
    description: 'Zapisuje plik tekstowy/JSON w Cloudflare R2 Storage (jeśli R2 jest powiązane).',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string' },
        content: { type: 'string' },
        contentType: { type: 'string' },
      },
      required: ['key', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'ship_job_enqueue',
    description: 'Rejestruje zadanie asynchroniczne w D1 oraz wysyła je do Cloudflare Queue, jeśli kolejka jest powiązana.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string' },
        payload: { type: 'object' },
      },
      required: ['kind'],
      additionalProperties: false,
    },
  },
  {
    name: 'ship_events_recent',
    description: 'Pobiera ostatnie zdarzenia systemowe i audyt MCP z bazy Cloudflare D1.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'si2809_status',
    description:
      'Sprawdza rzeczywisty status połączenia wychodzącego mostu AI Studio 2809 (czy agent relay jest online i czas ostatniego kontaktu).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'si2809_ask',
    description:
      'Wysyła tekstowe pytanie do aktywnego modelu Statku 2809 przez kolejkowany most relay i zwraca identyfikator żądania (requestId) do odczytu przez si2809_result.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'Pytanie tekstowe do modelu (1–2000 znaków).' },
        context: { type: 'string', description: 'Opcjonalny jawny kontekst (maks. 8000 znaków).' },
        requestId: {
          type: 'string',
          description: 'Opcjonalny unikalny identyfikator żądania (16–128 znaków: A-Z, a-z, 0-9, _, -).',
        },
      },
      required: ['question'],
      additionalProperties: false,
    },
  },
  {
    name: 'si2809_result',
    description:
      'Pobiera status lub rzeczywistą odpowiedź modelu dla żądania wysłanego wcześniej przez si2809_ask.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', description: 'Identyfikator requestId zwrócony przez si2809_ask.' },
      },
      required: ['requestId'],
      additionalProperties: false,
    },
  },
];

async function recordMcpAudit(
  env: ShipWorkerEnv,
  entry: { sessionId: string; method: string; toolName?: string; status: string; latencyMs: number }
): Promise<void> {
  if (!env.SHIP_DB) return;
  try {
    const id = `mcp-${crypto.randomUUID()}`;
    await env.SHIP_DB.prepare(
      'INSERT INTO mcp_audit_log (id, session_id, method, tool_name, status, latency_ms, ts) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(id, entry.sessionId, entry.method, entry.toolName ?? null, entry.status, entry.latencyMs, new Date().toISOString())
      .run();
  } catch {
    // non-fatal if D1 table not migrated yet
  }
}

export async function executeMcpTool(
  name: string,
  args: Record<string, unknown>,
  env: ShipWorkerEnv
): Promise<{ isError?: boolean; data: unknown }> {
  if (name === 'ship_diagnostics') {
    let d1Tables: Record<string, number> | null = null;
    if (env.SHIP_DB) {
      try {
        const [memCount, msgCount, evtCount, jobCount] = await Promise.all([
          env.SHIP_DB.prepare('SELECT COUNT(*) AS cnt FROM ship_memory').first<{ cnt: number }>(),
          env.SHIP_DB.prepare('SELECT COUNT(*) AS cnt FROM ship_messages').first<{ cnt: number }>(),
          env.SHIP_DB.prepare('SELECT COUNT(*) AS cnt FROM system_events').first<{ cnt: number }>(),
          env.SHIP_DB.prepare('SELECT COUNT(*) AS cnt FROM async_jobs').first<{ cnt: number }>(),
        ]);
        d1Tables = {
          ship_memory: Number(memCount?.cnt ?? 0),
          ship_messages: Number(msgCount?.cnt ?? 0),
          system_events: Number(evtCount?.cnt ?? 0),
          async_jobs: Number(jobCount?.cnt ?? 0),
        };
      } catch (err) {
        return {
          isError: true,
          data: {
            error: 'D1 query failed (check migrations/0001_init.sql).',
            detail: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }

    return {
      data: {
        workerName: env.CLOUDFLARE_WORKER_NAME || 'ship-2809-edge',
        accountId: env.CLOUDFLARE_ACCOUNT_ID || '8b4fc8cc0b4ff64c37b130683d86face',
        bindings: {
          kv: Boolean(env.SHIP_KV),
          d1: Boolean(env.SHIP_DB),
          durableObject: Boolean(env.SHIP_AGENT_DO),
          r2: Boolean(env.SHIP_R2),
          queue: Boolean(env.SHIP_QUEUE),
          aiGatewayConfigured: Boolean((env.CF_AI_GATEWAY_URL || '').trim()),
        },
        d1Tables,
        timestamp: new Date().toISOString(),
      },
    };
  }

  if (name === 'ship_memory_read') {
    const rawKey = typeof args.key === 'string' ? sanitizeStorageKey(args.key) : null;
    if (args.key !== undefined && !rawKey) {
      return { isError: true, data: { error: 'Nieprawidłowy format klucza pamięci.' } };
    }
    if (rawKey) {
      if (env.SHIP_DB) {
        const row = await env.SHIP_DB.prepare(
          'SELECT key, value_json, scope, updated_at, updated_by FROM ship_memory WHERE key = ?'
        )
          .bind(rawKey)
          .first<{ key: string; value_json: string; scope: string; updated_at: string; updated_by: string }>();
        if (row) {
          let parsed: unknown = row.value_json;
          try {
            parsed = JSON.parse(row.value_json);
          } catch {
            // keep string
          }
          return { data: { source: 'd1', ...row, value: parsed } };
        }
      }
      if (env.SHIP_KV) {
        const kvVal = await env.SHIP_KV.get(`mem:${rawKey}`);
        if (kvVal !== null) {
          return { data: { source: 'kv', key: rawKey, value: kvVal } };
        }
      }
      return { isError: true, data: { error: `Brak wpisu pamięci dla klucza "${rawKey}".` } };
    }

    if (!env.SHIP_DB) {
      return { isError: true, data: { error: 'Powiązanie D1 (SHIP_DB) jest niedostępne.' } };
    }
    const list = await env.SHIP_DB.prepare(
      'SELECT key, scope, updated_at, updated_by FROM ship_memory ORDER BY updated_at DESC LIMIT 25'
    ).all();
    return { data: { source: 'd1', items: list.results } };
  }

  if (name === 'ship_memory_write') {
    const key = typeof args.key === 'string' ? sanitizeStorageKey(args.key) : null;
    if (!key) {
      return { isError: true, data: { error: 'Nieprawidłowy lub brakujący klucz pamięci.' } };
    }
    const scope = typeof args.scope === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(args.scope) ? args.scope : 'ship';
    const serialized = JSON.stringify(args.value ?? null);
    if (serialized.length > 64_000) {
      return { isError: true, data: { error: 'Rozmiar wartości przekracza limit 64 KB.' } };
    }
    const now = new Date().toISOString();

    if (!env.SHIP_DB && !env.SHIP_KV) {
      return { isError: true, data: { error: 'Brak powiązań D1 ani KV do trwałego zapisu.' } };
    }

    if (env.SHIP_DB) {
      await env.SHIP_DB.prepare(
        `INSERT INTO ship_memory (key, value_json, scope, updated_at, updated_by)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           scope = excluded.scope,
           updated_at = excluded.updated_at,
           updated_by = excluded.updated_by`
      )
        .bind(key, serialized, scope, now, 'mcp')
        .run();
    }
    if (env.SHIP_KV) {
      await env.SHIP_KV.put(`mem:${key}`, serialized);
    }
    return { data: { ok: true, key, scope, updatedAt: now, storedIn: { d1: Boolean(env.SHIP_DB), kv: Boolean(env.SHIP_KV) } } };
  }

  if (name === 'ship_kv_get') {
    if (!env.SHIP_KV) {
      return { isError: true, data: { error: 'Powiązanie Workers KV (SHIP_KV) nie jest skonfigurowane.' } };
    }
    const key = typeof args.key === 'string' ? sanitizeStorageKey(args.key) : null;
    if (!key) return { isError: true, data: { error: 'Nieprawidłowy klucz KV.' } };
    const value = await env.SHIP_KV.get(key);
    return { data: { key, exists: value !== null, value } };
  }

  if (name === 'ship_kv_set') {
    if (!env.SHIP_KV) {
      return { isError: true, data: { error: 'Powiązanie Workers KV (SHIP_KV) nie jest skonfigurowane.' } };
    }
    const key = typeof args.key === 'string' ? sanitizeStorageKey(args.key) : null;
    if (!key) return { isError: true, data: { error: 'Nieprawidłowy klucz KV.' } };
    const value = typeof args.value === 'string' ? args.value : JSON.stringify(args.value ?? '');
    const ttl = typeof args.ttlSeconds === 'number' && args.ttlSeconds >= 60 ? Math.floor(args.ttlSeconds) : undefined;
    await env.SHIP_KV.put(key, value, ttl ? { expirationTtl: ttl } : undefined);
    return { data: { ok: true, key, ttlSeconds: ttl ?? null } };
  }

  if (name === 'ship_files_list') {
    if (!env.SHIP_R2) {
      return {
        isError: true,
        data: {
          code: 'R2_UNAVAILABLE_BILLING_OR_BINDING',
          error: 'R2 Storage nie jest powiązane lub wymaga aktywnego billingu na koncie Cloudflare.',
        },
      };
    }
    const prefix = typeof args.prefix === 'string' ? sanitizeStorageKey(args.prefix) ?? '' : '';
    const listing = await env.SHIP_R2.list({ prefix, limit: 50 });
    return {
      data: {
        objects: listing.objects.map((o) => ({
          key: o.key,
          size: o.size,
          etag: o.etag,
          uploaded: o.uploaded ? o.uploaded.toISOString() : null,
        })),
        truncated: listing.truncated,
      },
    };
  }

  if (name === 'ship_file_write') {
    if (!env.SHIP_R2) {
      return {
        isError: true,
        data: {
          code: 'R2_UNAVAILABLE_BILLING_OR_BINDING',
          error: 'R2 Storage nie jest powiązane lub wymaga aktywnego billingu na koncie Cloudflare.',
        },
      };
    }
    const key = typeof args.key === 'string' ? sanitizeStorageKey(args.key) : null;
    if (!key) return { isError: true, data: { error: 'Nieprawidłowa ścieżka pliku R2.' } };
    const content = typeof args.content === 'string' ? args.content : '';
    if (content.length > 512_000) return { isError: true, data: { error: 'Plik przekracza limit 512 KB dla MCP.' } };
    const putRes = await env.SHIP_R2.put(key, content, {
      httpMetadata: {
        contentType: typeof args.contentType === 'string' ? args.contentType : 'text/plain; charset=utf-8',
      },
    });
    return { data: { ok: true, key: putRes.key, size: putRes.size, etag: putRes.etag } };
  }

  if (name === 'ship_job_enqueue') {
    const kind = typeof args.kind === 'string' && /^[a-zA-Z0-9_.-]{1,64}$/.test(args.kind) ? args.kind : null;
    if (!kind) return { isError: true, data: { error: 'Nieprawidłowy typ zadania.' } };
    const jobId = `job-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const payloadJson = JSON.stringify(args.payload ?? {});
    const queueAvailable = Boolean(env.SHIP_QUEUE);
    const status = queueAvailable ? 'QUEUED' : 'DEFERRED_PAID_QUEUE_UNAVAILABLE';

    if (env.SHIP_QUEUE) {
      await env.SHIP_QUEUE.send({ jobId, kind, payload: args.payload ?? {}, createdAt: now });
    }
    if (env.SHIP_DB) {
      await env.SHIP_DB.prepare(
        'INSERT INTO async_jobs (id, kind, status, payload_json, result_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
        .bind(jobId, kind, status, payloadJson, null, now, now)
        .run();
    }
    return {
      data: {
        ok: true,
        jobId,
        kind,
        status,
        queueDispatched: queueAvailable,
        note: queueAvailable
          ? 'Zadanie wysłane do Cloudflare Queue i zapisane w D1.'
          : 'Zadanie zapisane w D1. Kolejka Cloudflare Queues wymaga płatnego planu Workers Paid.',
      },
    };
  }

  if (name === 'ship_events_recent') {
    if (!env.SHIP_DB) {
      return { isError: true, data: { error: 'Powiązanie D1 (SHIP_DB) jest niedostępne.' } };
    }
    const limit = Math.max(1, Math.min(50, Number(args.limit || 15)));
    const [events, mcpLogs] = await Promise.all([
      env.SHIP_DB.prepare('SELECT id, source, level, summary, ts FROM system_events ORDER BY ts DESC LIMIT ?')
        .bind(limit)
        .all(),
      env.SHIP_DB.prepare('SELECT id, session_id, method, tool_name, status, latency_ms, ts FROM mcp_audit_log ORDER BY ts DESC LIMIT ?')
        .bind(limit)
        .all(),
    ]);
    return { data: { systemEvents: events.results, mcpAudit: mcpLogs.results } };
  }

  if (name === 'si2809_status' || name === 'si2809_ask' || name === 'si2809_result') {
    const agentToken = (env.RELAY_AGENT_TOKEN || '').trim();
    const clientToken = (env.MCP_AUTH_TOKEN || '').trim();
    if (
      agentToken.length < 32 ||
      clientToken.length < 32 ||
      agentToken === clientToken ||
      agentToken === (env.BACKEND_AUTH_TOKEN || '').trim() ||
      agentToken === (env.MCP_WRITE_TOKEN || '').trim()
    ) {
      return {
        isError: true,
        data: { ok: false, code: 'RELAY_UNCONFIGURED', error: 'Konfiguracja tokenów relay jest niekompletna lub nieseparowana.' },
      };
    }
    if (!env.SHIP_AGENT_DO) {
      return {
        isError: true,
        data: { ok: false, code: 'RELAY_STORAGE_UNAVAILABLE', error: 'Durable Object SHIP_AGENT_DO jest niedostępny.' },
      };
    }
    const stub = env.SHIP_AGENT_DO.get(env.SHIP_AGENT_DO.idFromName('ship-2809-preview-relay-v1'));

    if (name === 'si2809_status') {
      const res = await stub.fetch('https://do.internal/do/relay/status', { method: 'GET' });
      const data = await res.json().catch(() => ({ ok: false, code: 'RELAY_INVALID_RESPONSE' }));
      return { isError: !res.ok, data };
    }

    if (name === 'si2809_ask') {
      const question = typeof args.question === 'string' ? args.question : '';
      if (!question.trim() || question.length > 2000) {
        return {
          isError: true,
          data: { ok: false, code: 'INVALID_QUESTION', error: 'Pole question musi mieć długość 1–2000 znaków.' },
        };
      }
      const context = args.context === undefined ? '' : typeof args.context === 'string' ? args.context : null;
      if (context === null || context.length > 8000) {
        return {
          isError: true,
          data: { ok: false, code: 'INVALID_CONTEXT', error: 'Pole context musi być tekstem maks. 8000 znaków.' },
        };
      }
      const rawId = args.requestId;
      const requestId =
        rawId === undefined
          ? `req_${crypto.randomUUID().replace(/-/g, '')}`
          : typeof rawId === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(rawId)
            ? rawId
            : null;
      if (!requestId) {
        return {
          isError: true,
          data: { ok: false, code: 'INVALID_REQUEST_ID', error: 'Nieprawidłowy format requestId (16–128 znaków [A-Za-z0-9_-]).' },
        };
      }
      const res = await stub.fetch('https://do.internal/do/relay/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, question, context }),
      });
      const data = await res.json().catch(() => ({ ok: false, code: 'RELAY_INVALID_RESPONSE' }));
      return { isError: !res.ok, data };
    }

    const requestId = typeof args.requestId === 'string' ? args.requestId.trim() : '';
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(requestId)) {
      return {
        isError: true,
        data: { ok: false, code: 'INVALID_ID', error: 'Wymagany poprawny identyfikator requestId (16–128 znaków [A-Za-z0-9_-]).' },
      };
    }
    const res = await stub.fetch('https://do.internal/do/relay/result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId }),
    });
    const data = await res.json().catch(() => ({ ok: false, code: 'RELAY_INVALID_RESPONSE' }));
    return { isError: !res.ok, data };
  }

  return { isError: true, data: { error: `Nieznane narzędzie MCP: ${name}` } };
}

const WRITE_TOOLS = new Set(['ship_memory_write', 'ship_kv_set', 'ship_file_write', 'ship_job_enqueue']);
function toolsForRole(writeAllowed: boolean) {
  return SHIP_MCP_TOOLS.filter((t) => writeAllowed || !WRITE_TOOLS.has(t.name));
}

async function handleRpcCall(
  req: JsonRpcRequest,
  env: ShipWorkerEnv,
  sessionId: string,
  writeAllowed: boolean
): Promise<JsonRpcResponse | null> {
  const id = req.id ?? null;
  const method = req.method || '';
  const t0 = Date.now();

  // Notifications have no id and expect no JSON-RPC response body
  if (req.id === undefined && method.startsWith('notifications/')) {
    return null;
  }

  if (req.jsonrpc !== '2.0' || !method) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 Request' },
    };
  }

  if (method === 'initialize') {
    await recordMcpAudit(env, {
      sessionId,
      method,
      status: 'ok',
      latencyMs: Date.now() - t0,
    });
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
          logging: {},
        },
        serverInfo: {
          name: 'ship-2809-cloudflare-mcp',
          version: '1.0.0',
        },
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    await recordMcpAudit(env, {
      sessionId,
      method,
      status: 'ok',
      latencyMs: Date.now() - t0,
    });
    return {
      jsonrpc: '2.0',
      id,
      result: { tools: toolsForRole(writeAllowed) },
    };
  }

  if (method === 'tools/call') {
    const params = req.params || {};
    const toolName = typeof params.name === 'string' ? params.name : '';
    const args =
      params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};
    if (!toolName) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: 'Missing tool name in tools/call' },
      };
    }
    if (!toolsForRole(writeAllowed).some((tool) => tool.name === toolName)) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: 'Tool unavailable or write permission denied' },
      };
    }
    const exec = await executeMcpTool(toolName, args, env);
    await recordMcpAudit(env, {
      sessionId,
      method,
      toolName,
      status: exec.isError ? 'error' : 'ok',
      latencyMs: Date.now() - t0,
    });
    return {
      jsonrpc: '2.0',
      id,
      result: {
        content: [
          {
            type: 'text',
            text: JSON.stringify(exec.data, null, 2),
          },
        ],
        isError: Boolean(exec.isError),
      },
    };
  }

  return {
    jsonrpc: '2.0',
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

export async function handleMcpStreamableHttpRequest(
  request: Request,
  env: ShipWorkerEnv
): Promise<Response> {
  const corsHeaders = buildWorkerCorsHeaders(request, env);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const auth = await verifyWorkerApiAuth(request, env, 'mcp');
  if (!auth.authorized) {
    return Response.json(
      { ok: false, code: auth.code, error: auth.error },
      { status: auth.status, headers: corsHeaders }
    );
  }

  const writeAllowed = auth.principal === 'mcp-write-client';
  const rawSessionHeader = (request.headers.get('mcp-session-id') || '').trim();
  const sessionId = /^[a-zA-Z0-9._-]{8,96}$/.test(rawSessionHeader)
    ? rawSessionHeader
    : `mcp-sess-${crypto.randomUUID()}`;

  if (request.method === 'DELETE') {
    if (env.SHIP_KV) {
      await env.SHIP_KV.delete(`mcp-session:${sessionId}`);
    }
    return Response.json(
      { ok: true, terminated: true, sessionId },
      { status: 200, headers: { ...corsHeaders, 'Mcp-Session-Id': sessionId } }
    );
  }

  if (request.method === 'GET') {
    const accept = request.headers.get('accept') || '';
    if (accept.includes('text/event-stream')) {
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        start(controller) {
          const hello = JSON.stringify({
            jsonrpc: '2.0',
            method: 'notifications/ship2809/ready',
            params: {
              sessionId,
              protocolVersion: MCP_PROTOCOL_VERSION,
              toolsCount: toolsForRole(writeAllowed).length,
              ts: new Date().toISOString(),
            },
          });
          controller.enqueue(encoder.encode(`event: message\ndata: ${hello}\n\n`));
          controller.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: {
          ...corsHeaders,
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Mcp-Session-Id': sessionId,
        },
      });
    }

    return Response.json(
      {
        ok: true,
        transport: 'streamable-http',
        protocolVersion: MCP_PROTOCOL_VERSION,
        sessionId,
        toolsCount: toolsForRole(writeAllowed).length,
      },
      { status: 200, headers: { ...corsHeaders, 'Mcp-Session-Id': sessionId } }
    );
  }

  if (request.method !== 'POST') {
    return Response.json(
      { ok: false, error: 'Method Not Allowed for MCP endpoint' },
      { status: 405, headers: corsHeaders }
    );
  }

  if (!isWorkerJsonContentType(request)) {
    return Response.json(
      { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE', error: 'Wymagany nagłówek Content-Type: application/json dla MCP POST.' },
      { status: 415, headers: corsHeaders }
    );
  }

  const bounded = await readBoundedRequestText(request, 512 * 1024);
  if (!bounded.ok) {
    return Response.json(
      { ok: false, code: 'PAYLOAD_TOO_LARGE', error: bounded.error },
      { status: bounded.status, headers: corsHeaders }
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(bounded.text);
  } catch {
    return Response.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON payload' },
      },
      { status: 400, headers: corsHeaders }
    );
  }

  if (env.SHIP_KV) {
    await env.SHIP_KV.put(`mcp-session:${sessionId}`, new Date().toISOString(), { expirationTtl: 3600 });
  }

  const responseHeaders = {
    ...corsHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Mcp-Session-Id': sessionId,
  };

  if (Array.isArray(parsedBody)) {
    if (parsedBody.length > 20) {
      return Response.json(
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Batch limit exceeded (max 20 requests).' },
        },
        { status: 400, headers: responseHeaders }
      );
    }
    const responses: JsonRpcResponse[] = [];
    for (const item of parsedBody) {
      if (item && typeof item === 'object') {
        const res = await handleRpcCall(item as JsonRpcRequest, env, sessionId, writeAllowed);
        if (res) responses.push(res);
      }
    }
    if (responses.length === 0) {
      return new Response(null, { status: 202, headers: responseHeaders });
    }
    return new Response(JSON.stringify(responses), { status: 200, headers: responseHeaders });
  }

  if (!parsedBody || typeof parsedBody !== 'object') {
    return Response.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC Request' },
      },
      { status: 400, headers: corsHeaders }
    );
  }

  const single = await handleRpcCall(parsedBody as JsonRpcRequest, env, sessionId, writeAllowed);
  if (!single) {
    return new Response(null, { status: 202, headers: responseHeaders });
  }

  return new Response(JSON.stringify(single), { status: 200, headers: responseHeaders });
}
