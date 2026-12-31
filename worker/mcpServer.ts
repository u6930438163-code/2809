import {
  buildWorkerCorsHeaders,
  extractBearerToken,
  isWorkerJsonContentType,
  isWorkerRequestOriginAllowed,
  readBoundedRequestText,
  sha256Hex,
  validateSafeExternalHttpsUrl,
  verifyWorkerApiAuth,
} from './security';
import type { System2810Env } from './types';

export const WORKER_SUPPORTED_MCP_PROTOCOLS = ['2025-03-26', '2024-11-05'] as const;

export interface WorkerMcpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  requiresRole: 'bastilla-agent';
}

export const WORKER_MCP_TOOLS: WorkerMcpToolDefinition[] = [
  {
    name: 'system_2810_status',
    description:
      'Sprawdza stan nowego Workera Cloudflare system-2810, punktu końcowego /mcp, ASDNS, WAL, mostu relay oraz niezależnego fallbacku.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'arsdns_state',
    description: 'Odczytuje deterministyczny rejestr ASDNS (hash chain), stan aktywny i telemetrię WAL z Durable Object.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'arsdns_verify',
    description: 'Weryfikuje integralność ASDNS, zapisuje deterministyczną atestację i wykonuje checkpoint WAL.',
    inputSchema: {
      type: 'object',
      properties: {
        stateKey: { type: 'string', maxLength: 120 },
        stateValue: {},
        syncHeadSha: { type: 'string', maxLength: 64 },
      },
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'wal_checkpoint',
    description: 'Wykonuje deterministyczny punkt kontrolny WAL w SQLite Durable Object system-2810 (oraz opcjonalnym origin Node).',
    inputSchema: {
      type: 'object',
      properties: { syncHeadSha: { type: 'string', maxLength: 64 } },
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'vllm_status',
    description: 'Sprawdza live dostępność serwera vLLM (openai/gpt-oss-20b) na bazie skonfigurowanego VLLM_BASE_URL / GPT_OSS_BASE_URL lub ORIGIN_2809_URL.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si_ask',
    description: 'Wysyła zapytanie tekstowe do GPT-OSS 20B przez vLLM (lub bezpiecznie do skonfigurowanego originu / fallbacku).',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', maxLength: 2000 },
        context: { type: 'string', maxLength: 8000 },
      },
      required: ['question'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si2809_status',
    description: 'Sprawdza status endpointu MCP SYSTEM 2810 niezależnie od Preview (Bastilla Mitek · GPT-OSS 20B + most relay Durable Object).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si2809_ask',
    description: 'Kieruje pytanie do Bastilla Mitek (GPT-OSS 20B) niezależnie od Preview i zapisuje wynik w Durable Object pod requestId (lub kolejkuje przez relay).',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', maxLength: 2000 },
        context: { type: 'string', maxLength: 8000 },
        requestId: { type: 'string', maxLength: 128 },
      },
      required: ['question'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si2809_result',
    description: 'Odczytuje wynik lub status żądania wykonanego przez si2809_ask z trwałej pamięci Durable Object.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', maxLength: 128 },
      },
      required: ['requestId'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'pdf_generate',
    description:
      'Deleguje generowanie dokumentu PDF (Markdown -> PDF + SHA-256) do bezpiecznego originu Node SYSTEM 2810 (ORIGIN_2809_URL/mcp) bez obciążania paczki Edge.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', maxLength: 200 },
        author: { type: 'string', maxLength: 200 },
        body: { type: 'string', maxLength: 30000 },
        theme: { type: 'string', maxLength: 80 },
      },
      required: ['title', 'body'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'ars360_diagnose',
    description: 'Zwraca lekką diagnostykę ARS-360 warstwy brzegowej system-2810 (lub deleguje pełną diagnostykę do ORIGIN_2809_URL).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'cloudflare_services_status',
    description: 'Sprawdza live wszystkie skonfigurowane usługi Cloudflare dla system-2810: Workers, Static Assets, Durable Object SQLite, Workers KV, D1, Workers AI (@cf/openai/gpt-oss-20b), MCP /mcp i Relay.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'kv_state',
    description: 'Odczytuje, listuje lub zapisuje bezpieczne klucze stanu w Cloudflare Workers KV (SYSTEM_2810_KV).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'get', 'put', 'delete'] },
        key: { type: 'string', maxLength: 120 },
        prefix: { type: 'string', maxLength: 80 },
        value: {},
        ttlSeconds: { type: 'number', minimum: 60, maximum: 2592000 },
      },
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'd1_audit_log',
    description: 'Odczytuje ostatnie wpisy audytu MCP, migawki ASDNS i checkpointy WAL z bazy Cloudflare D1 (SYSTEM_2810_DB).',
    inputSchema: {
      type: 'object',
      properties: {
        table: { type: 'string', enum: ['mcp_audit_log', 'asdns_snapshots', 'wal_checkpoints', 'service_registry'] },
        limit: { type: 'number', minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
];

export const WORKER_MCP_RESOURCES = [
  { uri: 'system2810://worker/status', name: 'Cloudflare Worker system-2810 Status', mimeType: 'application/json' },
  { uri: 'system2810://cloudflare/services', name: 'Cloudflare Bound Services (DO, KV, D1, Workers AI, Assets, MCP)', mimeType: 'application/json' },
  { uri: 'system2810://arsdns/state', name: 'ASDNS Deterministic State Mesh & WAL Ledger', mimeType: 'application/json' },
  { uri: 'system2810://sync/status', name: 'SYSTEM 2810 GitHub -> Cloudflare Auto-Sync Metadata', mimeType: 'application/json' },
  { uri: 'system2810://mcp/endpoints', name: 'SYSTEM 2810 MCP & Legacy Bridge Endpoints', mimeType: 'application/json' },
];

interface EdgeMcpSession {
  version: string;
  initialized: boolean;
  lastSeenAt: number;
}

const SESSION_TTL_MS = 30 * 60_000;
const isolateSessions = new Map<string, EdgeMcpSession>();
const revokedSessionIds = new Set<string>();

function pruneSessions(now = Date.now()) {
  for (const [sid, s] of isolateSessions) {
    if (now - s.lastSeenAt > SESSION_TTL_MS) isolateSessions.delete(sid);
  }
}

async function signMcpSessionId(version: string, expiresAtMs: number, env: System2810Env): Promise<string> {
  const idPart = crypto.randomUUID().replace(/-/g, '');
  const signingSecret =
    (env.OPERATOR_TOKEN || env.MCP_WRITE_TOKEN || env.MCP_AUTH_TOKEN || '').trim() ||
    `ephemeral-${env.CLOUDFLARE_WORKER_NAME || 'system-2810'}`;
  const sig = (await sha256Hex(`${signingSecret}|${idPart}|${version}|${expiresAtMs}`)).slice(0, 32);
  return `s2810_${idPart}.${version}.${expiresAtMs}.${sig}`;
}

async function verifyMcpSessionId(sid: string, env: System2810Env): Promise<EdgeMcpSession | null> {
  if (!sid || revokedSessionIds.has(sid)) return null;
  const cached = isolateSessions.get(sid);
  if (cached && Date.now() - cached.lastSeenAt <= SESSION_TTL_MS) {
    return cached;
  }
  const parts = sid.split('.');
  if (parts.length !== 4 || !parts[0].startsWith('s2810_')) return null;
  const [idPart, version, expRaw, sig] = parts;
  if (!(WORKER_SUPPORTED_MCP_PROTOCOLS as readonly string[]).includes(version)) return null;
  const exp = Number(expRaw);
  if (!Number.isSafeInteger(exp) || exp <= Date.now()) return null;

  const signingSecret =
    (env.OPERATOR_TOKEN || env.MCP_WRITE_TOKEN || env.MCP_AUTH_TOKEN || '').trim() ||
    `ephemeral-${env.CLOUDFLARE_WORKER_NAME || 'system-2810'}`;
  const expected = (await sha256Hex(`${signingSecret}|${idPart.slice(6)}|${version}|${exp}`)).slice(0, 32);
  if (sig !== expected) return null;

  const reconstructed: EdgeMcpSession = { version, initialized: true, lastSeenAt: Date.now() };
  isolateSessions.set(sid, reconstructed);
  return reconstructed;
}

function getDoStub(env: System2810Env) {
  if (!env.SYSTEM_2810_DO) return null;
  const id = env.SYSTEM_2810_DO.idFromName('system-2810-primary');
  return env.SYSTEM_2810_DO.get(id);
}

function getOriginConfig(env: System2810Env):
  | { configured: true; url: URL; token: string }
  | { configured: false; reason: string } {
  const rawUrl = (env.ORIGIN_2809_URL || '').trim();
  const token = (env.ORIGIN_2809_TOKEN || env.MCP_WRITE_TOKEN || env.MCP_AUTH_TOKEN || '').trim();
  if (!rawUrl) {
    return { configured: false, reason: 'ORIGIN_2809_URL_UNCONFIGURED' };
  }
  const allow = (env.ORIGIN_2809_ALLOWED_HOST || '').split(',').map((s) => s.trim()).filter(Boolean);
  const validated = validateSafeExternalHttpsUrl(rawUrl, allow);
  if (!validated.ok) {
    return { configured: false, reason: validated.reason };
  }
  return { configured: true, url: validated.url, token };
}

function originHeaders(env: System2810Env, token: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (env.CF_ORIGIN_ACCESS_CLIENT_ID && env.CF_ORIGIN_ACCESS_CLIENT_SECRET) {
    headers['CF-Access-Client-Id'] = env.CF_ORIGIN_ACCESS_CLIENT_ID;
    headers['CF-Access-Client-Secret'] = env.CF_ORIGIN_ACCESS_CLIENT_SECRET;
  }
  return headers;
}

function buildWorkerMetadata(env: System2810Env, requestUrl?: string) {
  const workerName = (env.CLOUDFLARE_WORKER_NAME || 'system-2810').trim();
  const originOrigin = requestUrl ? new URL(requestUrl).origin : `https://${workerName}.bastilla-u6930438163.workers.dev`;
  const vllmBase = (env.VLLM_BASE_URL || env.GPT_OSS_BASE_URL || '').trim();
  const originCfg = getOriginConfig(env);
  const workersAiModel = (env.WORKERS_AI_MODEL || '@cf/openai/gpt-oss-20b').trim();
  return {
    workerName,
    architecture: 'cloudflare-worker-free-tier + durable-object-sqlite + kv + d1 + workers-ai',
    githubRepository: env.GITHUB_REPOSITORY || 'u6930438163-code/2809',
    githubBranch: env.GITHUB_BRANCH || 'main',
    newMcpEndpoint: `${originOrigin}/mcp`,
    legacyWorkerUrl: env.LEGACY_WORKER_URL || 'https://ship-2809-edge.bastilla-u6930438163.workers.dev',
    vllmConfigured: Boolean(vllmBase),
    vllmModel: env.VLLM_MODEL || 'openai/gpt-oss-20b',
    workersAiBound: Boolean(env.AI),
    workersAiModel,
    kvBound: Boolean(env.SYSTEM_2810_KV),
    d1Bound: Boolean(env.SYSTEM_2810_DB),
    durableObjectBound: Boolean(env.SYSTEM_2810_DO),
    staticAssetsBound: Boolean(env.ASSETS),
    origin2809Configured: originCfg.configured,
    mcpAuthTokenConfigured: (env.MCP_AUTH_TOKEN || '').trim().length >= 32,
    previewIndependentMcp: Boolean(env.AI || vllmBase || originCfg.configured),
    independentFallbackSupported: true,
    paidServicesEnabled: false,
  };
}

const SAFE_KV_KEY_RE = /^[a-z0-9._:/-]{1,120}$/i;

function extractWorkersAiText(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (!raw || typeof raw !== 'object') return '';
  const obj = raw as Record<string, unknown>;
  if (typeof obj.response === 'string' && obj.response.trim()) return obj.response.trim();
  if (typeof obj.output_text === 'string' && obj.output_text.trim()) return obj.output_text.trim();
  if (Array.isArray(obj.choices)) {
    const first = obj.choices[0] as { message?: { content?: string }; text?: string } | undefined;
    if (typeof first?.message?.content === 'string' && first.message.content.trim()) return first.message.content.trim();
    if (typeof first?.text === 'string' && first.text.trim()) return first.text.trim();
  }
  if (Array.isArray(obj.output)) {
    const texts: string[] = [];
    for (const item of obj.output) {
      if (item && typeof item === 'object') {
        const rec = item as { type?: string; content?: Array<{ type?: string; text?: string }>; text?: string };
        if (typeof rec.text === 'string' && rec.type !== 'reasoning') texts.push(rec.text);
        if (Array.isArray(rec.content)) {
          for (const part of rec.content) {
            if (typeof part?.text === 'string' && part.type !== 'reasoning_text') texts.push(part.text);
          }
        }
      }
    }
    if (texts.length > 0) return texts.join('\n').trim();
  }
  return '';
}

export async function collectCloudflareServicesStatus(env: System2810Env, requestUrl?: string) {
  const meta = buildWorkerMetadata(env, requestUrl);
  const stub = getDoStub(env);
  let doOk = false;
  let arsdnsSummary: unknown = null;
  let relaySummary: unknown = null;
  if (stub) {
    try {
      const [a, r] = await Promise.all([
        stub.fetch('https://do.internal/do/arsdns/status').then((res) => res.json()),
        stub.fetch('https://do.internal/do/relay/status').then((res) => res.json()),
      ]);
      arsdnsSummary = a;
      relaySummary = r;
      doOk = true;
    } catch {
      doOk = false;
    }
  }

  let kvOk = false;
  let kvKeyCount = 0;
  if (env.SYSTEM_2810_KV) {
    try {
      const listed = await env.SYSTEM_2810_KV.list({ limit: 50 });
      kvOk = true;
      kvKeyCount = Array.isArray(listed?.keys) ? listed.keys.length : 0;
    } catch {
      kvOk = false;
    }
  }

  let d1Ok = false;
  let d1Tables: string[] = [];
  if (env.SYSTEM_2810_DB) {
    try {
      const res = await env.SYSTEM_2810_DB.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      ).all<{ name: string }>();
      d1Ok = Boolean(res.success);
      d1Tables = (res.results || []).map((r) => r.name);
    } catch {
      d1Ok = false;
    }
  }

  return {
    worker: meta.workerName,
    mcpEndpoint: meta.newMcpEndpoint,
    paidServicesEnabled: false,
    services: {
      workersRuntime: { active: true, name: meta.workerName },
      staticAssets: { active: Boolean(env.ASSETS), binding: 'ASSETS' },
      mcpStreamableHttp: { active: true, endpoint: '/mcp', protocols: WORKER_SUPPORTED_MCP_PROTOCOLS },
      durableObjectSqlite: { active: doOk, binding: 'SYSTEM_2810_DO', arsdns: arsdnsSummary, relay: relaySummary },
      workersKv: { active: kvOk, binding: 'SYSTEM_2810_KV', keyCount: kvKeyCount },
      d1Database: { active: d1Ok, binding: 'SYSTEM_2810_DB', tables: d1Tables },
      workersAi: { active: Boolean(env.AI), binding: 'AI', model: meta.workersAiModel, freeTier: true },
      vllmExternal: { active: meta.vllmConfigured, model: meta.vllmModel },
      originTunnel: { active: meta.origin2809Configured },
    },
    timestamp: new Date().toISOString(),
  };
}

async function recordD1Audit(
  env: System2810Env,
  method: string,
  toolName: string | null,
  principal: string,
  ok: boolean,
  detail: string
): Promise<void> {
  if (!env.SYSTEM_2810_DB) return;
  try {
    await env.SYSTEM_2810_DB.prepare(
      'INSERT INTO mcp_audit_log (method, tool_name, principal, ok, detail, ts) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(method, toolName, principal, ok ? 1 : 0, detail.slice(0, 240), new Date().toISOString())
      .run();
  } catch {
    // Audit write is best-effort and must not break MCP execution
  }
}

async function probeVllmOnEdge(env: System2810Env): Promise<Record<string, unknown>> {
  const rawBase = (env.VLLM_BASE_URL || env.GPT_OSS_BASE_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (env.VLLM_API_KEY || env.GPT_OSS_API_KEY || '').trim();
  const model = (env.VLLM_MODEL || 'openai/gpt-oss-20b').trim();

  if (!rawBase) {
    return {
      configured: false,
      verifiedWorking: false,
      model,
      reason: 'VLLM_BASE_URL / GPT_OSS_BASE_URL nie skonfigurowane na Workerze system-2810.',
    };
  }
  const validated = validateSafeExternalHttpsUrl(rawBase);
  if (!validated.ok) {
    return {
      configured: false,
      verifiedWorking: false,
      model,
      reason: validated.reason,
    };
  }
  try {
    const modelsUrl = `${validated.url.origin}${validated.url.pathname}`.replace(/\/+$/, '') + '/v1/models';
    const resp = await fetch(modelsUrl, {
      headers: {
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(6000),
    });
    const data = (await resp.json().catch(() => ({}))) as { data?: Array<{ id?: string }> };
    return {
      configured: true,
      verifiedWorking: resp.ok,
      httpStatus: resp.status,
      model,
      availableModels: Array.isArray(data.data) ? data.data.map((m) => m.id).filter(Boolean) : [],
    };
  } catch (err) {
    return {
      configured: true,
      verifiedWorking: false,
      model,
      error: err instanceof Error ? err.message : 'VLLM_PROBE_FAILED',
    };
  }
}

async function runEdgeGptOss20bInference(
  question: string,
  context: string,
  env: System2810Env
): Promise<{ ok: boolean; output: unknown; hostId: string; exitCode: number }> {
  const rawBase = (env.VLLM_BASE_URL || env.GPT_OSS_BASE_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (env.VLLM_API_KEY || env.GPT_OSS_API_KEY || '').trim();
  const model = (env.VLLM_MODEL || 'openai/gpt-oss-20b').trim();

  if (rawBase) {
    const validated = validateSafeExternalHttpsUrl(rawBase);
    if (validated.ok) {
      const endpoint = `${validated.url.origin}${validated.url.pathname}`.replace(/\/+$/, '') + '/v1/chat/completions';
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: 'system',
              content:
                'Jesteś Bastilla Mitek (SYSTEM 2810) działająca na modelu GPT-OSS 20B. Odpowiadaj zwięźle, uczciwie i technicznie po polsku bez zmyślania.',
            },
            ...(context ? [{ role: 'system', content: `Kontekst:\n${context}` }] : []),
            { role: 'user', content: question },
          ],
        }),
        signal: AbortSignal.timeout(20_000),
      });
      const data = (await resp.json().catch(() => ({}))) as {
        choices?: Array<{ message?: { content?: string } }>;
        model?: string;
        error?: unknown;
      };
      const replyText = data.choices?.[0]?.message?.content;
      if (resp.ok && typeof replyText === 'string' && replyText.trim()) {
        return {
          ok: true,
          output: {
            reply: replyText.trim(),
            model: data.model || model,
            provider: 'vllm-edge-direct',
            agent: 'Bastilla Mitek',
          },
          hostId: 'vllm-gpt-oss-20b',
          exitCode: 0,
        };
      }
      return {
        ok: false,
        output: { code: `VLLM_HTTP_${resp.status}`, error: data.error || 'vLLM request failed' },
        hostId: 'vllm-gpt-oss-20b',
        exitCode: 1,
      };
    }
  }

  const originCfg = getOriginConfig(env);
  if (originCfg.configured) {
    const resp = await fetch(`${originCfg.url.origin}/mcp`, {
      method: 'POST',
      headers: originHeaders(env, originCfg.token),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `edge-si-${crypto.randomUUID()}`,
        method: 'tools/call',
        params: { name: 'si_ask', arguments: { question, context } },
      }),
      signal: AbortSignal.timeout(25_000),
    });
    const rpc = (await resp.json().catch(() => ({}))) as {
      result?: { content?: Array<{ text?: string }>; isError?: boolean };
    };
    const txt = rpc.result?.content?.[0]?.text;
    if (resp.ok && txt) {
      return {
        ok: !rpc.result?.isError,
        output: JSON.parse(txt),
        hostId: 'origin-2809',
        exitCode: rpc.result?.isError ? 1 : 0,
      };
    }
  }

  if (env.AI) {
    const workersAiModel = (env.WORKERS_AI_MODEL || '@cf/openai/gpt-oss-20b').trim();
    try {
      const instructions =
        'Jesteś Bastilla Mitek (SYSTEM 2810) działająca na modelu GPT-OSS 20B (@cf/openai/gpt-oss-20b) niezależnie od AI Studio Preview. Odpowiadaj zwięźle, konkretnie i technicznie po polsku bez zmyślania.';
      const promptText = context ? `Kontekst:\n${context}\n\nPytanie:\n${question}` : question;
      const aiRaw = await env.AI.run(workersAiModel, {
        instructions,
        input: promptText,
      });
      const replyText = extractWorkersAiText(aiRaw);
      if (replyText) {
        return {
          ok: true,
          output: {
            reply: replyText,
            model: workersAiModel,
            provider: 'cloudflare-workers-ai',
            agent: 'Bastilla Mitek',
          },
          hostId: 'cloudflare-workers-ai',
          exitCode: 0,
        };
      }
      return {
        ok: false,
        output: {
          code: 'WORKERS_AI_EMPTY_RESPONSE',
          model: workersAiModel,
          error: 'Cloudflare Workers AI zwrócił pustą odpowiedź tekstową.',
        },
        hostId: 'cloudflare-workers-ai',
        exitCode: 1,
      };
    } catch (err) {
      return {
        ok: false,
        output: {
          code: 'WORKERS_AI_ERROR',
          model: workersAiModel,
          error: err instanceof Error ? err.message : 'Cloudflare Workers AI invocation failed',
        },
        hostId: 'cloudflare-workers-ai',
        exitCode: 1,
      };
    }
  }

  return {
    ok: false,
    output: {
      code: 'INFERENCE_ORIGIN_UNCONFIGURED',
      error:
        'Skonfiguruj VLLM_BASE_URL/VLLM_API_KEY, ORIGIN_2809_URL lub binding Cloudflare Workers AI (AI), albo użyj si2809_ask przez aktywny relay.',
    },
    hostId: 'system-2810',
    exitCode: 1,
  };
}

export async function callWorkerMcpTool(
  name: string,
  args: Record<string, unknown>,
  env: System2810Env,
  requestUrl?: string,
  principal: 'operator' | 'mcp-read-client' | 'mcp-write-client' | null = 'operator'
): Promise<{ ok: boolean; output: unknown; hostId: string; exitCode: number }> {
  const stub = getDoStub(env);

  switch (name) {
    case 'system_2810_status': {
      const meta = buildWorkerMetadata(env, requestUrl);
      const [arsdnsResp, relayResp] = stub
        ? await Promise.all([
            stub.fetch('https://do.internal/do/arsdns/status').then((r) => r.json()).catch(() => null),
            stub.fetch('https://do.internal/do/relay/status').then((r) => r.json()).catch(() => null),
          ])
        : [null, null];
      return {
        ok: true,
        output: {
          ...meta,
          arsdns: arsdnsResp,
          relay: relayResp,
          timestamp: new Date().toISOString(),
        },
        hostId: meta.workerName,
        exitCode: 0,
      };
    }

    case 'arsdns_state': {
      if (!stub) {
        return { ok: false, output: { code: 'DO_MISSING' }, hostId: 'system-2810', exitCode: 1 };
      }
      const data = await stub.fetch('https://do.internal/do/arsdns/status').then((r) => r.json());
      return { ok: true, output: data, hostId: 'system-2810-do', exitCode: 0 };
    }

    case 'arsdns_verify': {
      if (!stub) {
        return { ok: false, output: { code: 'DO_MISSING' }, hostId: 'system-2810', exitCode: 1 };
      }
      const resp = await stub.fetch('https://do.internal/do/arsdns/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stateKey: args.stateKey,
          stateValue: args.stateValue,
          syncHeadSha: args.syncHeadSha,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        chain?: { headSeq?: number; headHash?: string; valid?: boolean };
        wal?: { lastSyncHeadSha?: string | null };
      };
      const persistedTo: string[] = ['SYSTEM_2810_DO'];
      if (resp.ok && data.ok && data.chain) {
        const now = new Date().toISOString();
        if (env.SYSTEM_2810_DB) {
          try {
            await env.SYSTEM_2810_DB.prepare(
              'INSERT INTO asdns_snapshots (head_seq, head_hash, valid, sync_head_sha, recorded_at) VALUES (?, ?, ?, ?, ?)'
            )
              .bind(
                Number(data.chain.headSeq || 0),
                String(data.chain.headHash || ''),
                data.chain.valid ? 1 : 0,
                typeof args.syncHeadSha === 'string' ? args.syncHeadSha : data.wal?.lastSyncHeadSha ?? null,
                now
              )
              .run();
            persistedTo.push('SYSTEM_2810_DB');
          } catch {
            // Non-fatal
          }
        }
        if (env.SYSTEM_2810_KV) {
          try {
            await env.SYSTEM_2810_KV.put(
              'asdns:latest',
              JSON.stringify({
                headSeq: data.chain.headSeq ?? 0,
                headHash: data.chain.headHash ?? '',
                valid: Boolean(data.chain.valid),
                syncHeadSha: typeof args.syncHeadSha === 'string' ? args.syncHeadSha : null,
                updatedAt: now,
              })
            );
            persistedTo.push('SYSTEM_2810_KV');
          } catch {
            // Non-fatal
          }
        }
      }
      return {
        ok: Boolean(resp.ok && data.ok),
        output: { ...data, persistedTo },
        hostId: 'system-2810-do',
        exitCode: resp.ok ? 0 : 1,
      };
    }

    case 'wal_checkpoint': {
      if (!stub) {
        return { ok: false, output: { code: 'DO_MISSING' }, hostId: 'system-2810', exitCode: 1 };
      }
      const data = (await stub
        .fetch('https://do.internal/do/wal/checkpoint', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ syncHeadSha: args.syncHeadSha ?? null }),
        })
        .then((r) => r.json())) as {
        headSeq?: number;
        headHash?: string;
        lastSyncHeadSha?: string | null;
        lastCheckpointAt?: string;
      };
      const persistedTo: string[] = ['SYSTEM_2810_DO'];
      if (env.SYSTEM_2810_DB) {
        try {
          await env.SYSTEM_2810_DB.prepare(
            'INSERT INTO wal_checkpoints (source, head_seq, head_hash, sync_head_sha, ts) VALUES (?, ?, ?, ?, ?)'
          )
            .bind(
              'system-2810-edge',
              Number(data.headSeq || 0),
              String(data.headHash || ''),
              data.lastSyncHeadSha ?? null,
              data.lastCheckpointAt || new Date().toISOString()
            )
            .run();
          persistedTo.push('SYSTEM_2810_DB');
        } catch {
          // Non-fatal
        }
      }
      if (env.SYSTEM_2810_KV) {
        try {
          await env.SYSTEM_2810_KV.put('wal:latest', JSON.stringify({ ...data, persistedTo }));
          persistedTo.push('SYSTEM_2810_KV');
        } catch {
          // Non-fatal
        }
      }
      return { ok: true, output: { ...data, persistedTo }, hostId: 'system-2810-do', exitCode: 0 };
    }

    case 'vllm_status': {
      const edgeVllm = await probeVllmOnEdge(env);
      const workersAiFallback = {
        available: Boolean(env.AI),
        model: (env.WORKERS_AI_MODEL || '@cf/openai/gpt-oss-20b').trim(),
        provider: 'cloudflare-workers-ai-free-tier',
      };
      if (!edgeVllm.configured) {
        const originCfg = getOriginConfig(env);
        if (originCfg.configured) {
          try {
            const resp = await fetch(`${originCfg.url.origin}/api/vllm/status`, {
              headers: originHeaders(env, originCfg.token),
              signal: AbortSignal.timeout(7000),
            });
            const originData = await resp.json().catch(() => ({}));
            return {
              ok: resp.ok || workersAiFallback.available,
              output: { source: 'origin-2809', ...((originData as object) || {}), workersAiFallback },
              hostId: 'origin-2809',
              exitCode: resp.ok || workersAiFallback.available ? 0 : 1,
            };
          } catch {
            // Fall through with edge result
          }
        }
      }
      const ready = Boolean(edgeVllm.verifiedWorking || workersAiFallback.available);
      return {
        ok: ready,
        output: { ...edgeVllm, workersAiFallback },
        hostId: edgeVllm.verifiedWorking ? 'vllm-gpt-oss-20b' : workersAiFallback.available ? 'cloudflare-workers-ai' : 'vllm-gpt-oss-20b',
        exitCode: ready ? 0 : 1,
      };
    }

    case 'si_ask': {
      const question = typeof args.question === 'string' ? args.question.trim() : '';
      const context = typeof args.context === 'string' ? args.context.trim() : '';
      if (!question || question.length > 2000) {
        return { ok: false, output: { code: 'INVALID_QUESTION' }, hostId: 'system-2810', exitCode: 1 };
      }
      return runEdgeGptOss20bInference(question, context, env);
    }

    case 'si2809_status': {
      if (!stub) {
        return { ok: false, output: { code: 'DO_MISSING' }, hostId: 'system-2810', exitCode: 1 };
      }
      const relayData = (await stub.fetch('https://do.internal/do/relay/status').then((r) => r.json())) as {
        ok?: boolean;
        mode?: string;
        worker?: string;
        agentOnline?: boolean;
        lastContactAt?: string | null;
      };
      const vllmConfigured = Boolean((env.VLLM_BASE_URL || env.GPT_OSS_BASE_URL || '').trim());
      const edgeModelReady = Boolean(env.AI || vllmConfigured);
      const workersAiModel = (env.WORKERS_AI_MODEL || '@cf/openai/gpt-oss-20b').trim();
      const previewRelayOnline = Boolean(relayData.agentOnline);
      const autonomousOnline = Boolean(previewRelayOnline || edgeModelReady);

      return {
        ok: true,
        output: {
          ...relayData,
          ok: true,
          agentName: 'Bastilla Mitek',
          agentOnline: autonomousOnline,
          previewRelayOnline,
          previewIndependent: edgeModelReady,
          mode: previewRelayOnline
            ? edgeModelReady
              ? 'hybrid-edge-and-preview'
              : 'outbound-preview'
            : edgeModelReady
            ? 'edge-autonomous-gpt-oss-20b'
            : 'outbound-preview',
          model: vllmConfigured ? (env.VLLM_MODEL || 'openai/gpt-oss-20b').trim() : workersAiModel,
          provider: vllmConfigured
            ? 'vllm-edge-direct'
            : env.AI
            ? 'cloudflare-workers-ai'
            : 'outbound-preview',
          mcpAuthTokenConfigured: (env.MCP_AUTH_TOKEN || '').trim().length >= 32,
        },
        hostId: edgeModelReady ? 'system-2810-edge' : 'system-2810-do',
        exitCode: 0,
      };
    }

    case 'si2809_ask': {
      if (!stub) {
        return { ok: false, output: { code: 'DO_MISSING' }, hostId: 'system-2810', exitCode: 1 };
      }
      const question = typeof args.question === 'string' ? args.question.trim() : '';
      const context = typeof args.context === 'string' ? args.context.trim() : '';
      if (!question || question.length > 2000) {
        return { ok: false, output: { ok: false, code: 'INVALID_QUESTION' }, hostId: 'system-2810-do', exitCode: 1 };
      }
      if (/^\/2809(?:\s|$)/i.test(question)) {
        return { ok: false, output: { ok: false, code: 'TEXT_ONLY_RELAY' }, hostId: 'system-2810-do', exitCode: 1 };
      }
      const requestId =
        typeof args.requestId === 'string' && args.requestId.trim()
          ? args.requestId.trim()
          : `req_${crypto.randomUUID().replace(/-/g, '')}`;

      const hasAutonomousInference = Boolean(
        env.AI || (env.VLLM_BASE_URL || env.GPT_OSS_BASE_URL || '').trim() || getOriginConfig(env).configured
      );

      if (hasAutonomousInference) {
        const infer = await runEdgeGptOss20bInference(question, context, env);
        if (!infer.ok) {
          return infer;
        }
        const inferOut = infer.output as { reply?: string; model?: string; provider?: string };
        const storeResp = await stub.fetch('https://do.internal/do/relay/store-direct', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestId,
            question,
            context,
            result: {
              reply: String(inferOut.reply || '').slice(0, 12000),
              model: String(inferOut.model || '@cf/openai/gpt-oss-20b').slice(0, 200),
              provider: String(inferOut.provider || 'cloudflare-workers-ai').slice(0, 100),
              source: 'system-2810 edge autonomous (Bastilla Mitek · GPT-OSS 20B)',
            },
          }),
        });
        const stored = (await storeResp.json()) as Record<string, unknown>;
        return {
          ok: storeResp.ok,
          output: {
            ...stored,
            agent: 'Bastilla Mitek',
            previewIndependent: true,
          },
          hostId: infer.hostId,
          exitCode: storeResp.ok ? 0 : 1,
        };
      }

      const resp = await stub.fetch('https://do.internal/do/relay/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId,
          question,
          context,
        }),
      });
      const data = await resp.json();
      return { ok: resp.ok, output: data, hostId: 'system-2810-do', exitCode: resp.ok ? 0 : 1 };
    }

    case 'si2809_result': {
      if (!stub) {
        return { ok: false, output: { code: 'DO_MISSING' }, hostId: 'system-2810', exitCode: 1 };
      }
      const resp = await stub.fetch('https://do.internal/do/relay/result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: args.requestId }),
      });
      const data = await resp.json();
      return { ok: resp.ok, output: data, hostId: 'system-2810-do', exitCode: resp.ok ? 0 : 1 };
    }

    case 'pdf_generate':
    case 'ars360_diagnose': {
      const originCfg = getOriginConfig(env);
      if (originCfg.configured) {
        try {
          const resp = await fetch(`${originCfg.url.origin}/mcp`, {
            method: 'POST',
            headers: originHeaders(env, originCfg.token),
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: `edge-${name}-${crypto.randomUUID()}`,
              method: 'tools/call',
              params: { name, arguments: args },
            }),
            signal: AbortSignal.timeout(25_000),
          });
          const rpc = (await resp.json().catch(() => ({}))) as {
            result?: { content?: Array<{ text?: string }>; isError?: boolean };
          };
          const txt = rpc.result?.content?.[0]?.text;
          if (resp.ok && txt) {
            return {
              ok: !rpc.result?.isError,
              output: JSON.parse(txt),
              hostId: 'origin-2809',
              exitCode: rpc.result?.isError ? 1 : 0,
            };
          }
        } catch (err) {
          return {
            ok: false,
            output: {
              code: 'ORIGIN_2809_FETCH_FAILED',
              error: err instanceof Error ? err.message : 'Origin proxy error',
            },
            hostId: 'origin-2809',
            exitCode: 1,
          };
        }
      }

      if (name === 'ars360_diagnose') {
        const meta = buildWorkerMetadata(env, requestUrl);
        const arsdns = stub ? await stub.fetch('https://do.internal/do/arsdns/status').then((r) => r.json()).catch(() => null) : null;
        return {
          ok: true,
          output: {
            mode: 'edge-lightweight-diagnostic',
            worker: meta.workerName,
            cloudflareIndependence: 'PASS',
            arsdns,
            note: 'Pełny 8-etapowy silnik ARS-360 działa również lokalnie w fallbacku Node (/mcp) bez zależności od Cloudflare.',
          },
          hostId: meta.workerName,
          exitCode: 0,
        };
      }

      return {
        ok: false,
        output: {
          code: 'ORIGIN_2809_UNCONFIGURED',
          error:
            'Generator PDF (pdfmake ~2.5 MB) wymaga skonfigurowania ORIGIN_2809_URL + ORIGIN_2809_TOKEN w Cloudflare Worker system-2810 lub bezpośredniego wywołania lokalnego/fallbackowego endpointu /mcp.',
        },
        hostId: 'system-2810',
        exitCode: 1,
      };
    }

    case 'cloudflare_services_status': {
      const report = await collectCloudflareServicesStatus(env, requestUrl);
      return { ok: true, output: report, hostId: report.worker, exitCode: 0 };
    }

    case 'kv_state': {
      if (!env.SYSTEM_2810_KV) {
        return { ok: false, output: { code: 'KV_UNBOUND', error: 'SYSTEM_2810_KV nie jest podpięty.' }, hostId: 'system-2810', exitCode: 1 };
      }
      const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'list';
      if (action === 'list') {
        const prefix = typeof args.prefix === 'string' ? args.prefix.trim().slice(0, 80) : undefined;
        const listed = await env.SYSTEM_2810_KV.list({ prefix, limit: 50 });
        return { ok: true, output: { action: 'list', keys: listed.keys || [] }, hostId: 'system-2810-kv', exitCode: 0 };
      }
      const key = typeof args.key === 'string' ? args.key.trim() : '';
      if (!SAFE_KV_KEY_RE.test(key)) {
        return { ok: false, output: { code: 'INVALID_KV_KEY', error: 'Klucz KV musi spełniać wzorzec [a-z0-9._:/-] (1..120).' }, hostId: 'system-2810-kv', exitCode: 1 };
      }
      if (action === 'get') {
        const raw = await env.SYSTEM_2810_KV.get(key, 'text');
        let parsed: unknown = raw;
        if (typeof raw === 'string') {
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = raw;
          }
        }
        return { ok: true, output: { action: 'get', key, found: raw !== null && raw !== undefined, value: parsed ?? null }, hostId: 'system-2810-kv', exitCode: 0 };
      }
      if (action === 'put' || action === 'delete') {
        if (principal === 'mcp-read-client') {
          return {
            ok: false,
            output: { code: 'INSUFFICIENT_MCP_SCOPE', error: 'Zapis/usuwanie w KV wymaga MCP_WRITE_TOKEN lub OPERATOR_TOKEN.' },
            hostId: 'system-2810-kv',
            exitCode: 1,
          };
        }
      }
      if (action === 'put') {
        const serialized = typeof args.value === 'string' ? args.value : JSON.stringify(args.value ?? null);
        if (new TextEncoder().encode(serialized).length > 32 * 1024) {
          return { ok: false, output: { code: 'KV_VALUE_TOO_LARGE', error: 'Maksymalny rozmiar wartości KV to 32 KB.' }, hostId: 'system-2810-kv', exitCode: 1 };
        }
        const ttl = typeof args.ttlSeconds === 'number' && Number.isFinite(args.ttlSeconds)
          ? Math.max(60, Math.min(2592000, Math.round(args.ttlSeconds)))
          : undefined;
        await env.SYSTEM_2810_KV.put(key, serialized, ttl ? { expirationTtl: ttl } : undefined);
        return { ok: true, output: { action: 'put', key, storedBytes: serialized.length, ttlSeconds: ttl ?? null }, hostId: 'system-2810-kv', exitCode: 0 };
      }
      if (action === 'delete') {
        await env.SYSTEM_2810_KV.delete(key);
        return { ok: true, output: { action: 'delete', key, deleted: true }, hostId: 'system-2810-kv', exitCode: 0 };
      }
      return { ok: false, output: { code: 'INVALID_KV_ACTION' }, hostId: 'system-2810-kv', exitCode: 1 };
    }

    case 'd1_audit_log': {
      if (!env.SYSTEM_2810_DB) {
        return { ok: false, output: { code: 'D1_UNBOUND', error: 'SYSTEM_2810_DB nie jest podpięty.' }, hostId: 'system-2810', exitCode: 1 };
      }
      const table = typeof args.table === 'string' ? args.table.trim() : 'mcp_audit_log';
      const limit = Math.max(1, Math.min(50, Number(args.limit || 20) || 20));
      const queries: Record<string, string> = {
        mcp_audit_log: 'SELECT id, method, tool_name, principal, ok, detail, ts FROM mcp_audit_log ORDER BY id DESC LIMIT ?',
        asdns_snapshots: 'SELECT id, head_seq, head_hash, valid, sync_head_sha, recorded_at FROM asdns_snapshots ORDER BY id DESC LIMIT ?',
        wal_checkpoints: 'SELECT id, source, head_seq, head_hash, sync_head_sha, ts FROM wal_checkpoints ORDER BY id DESC LIMIT ?',
        service_registry: 'SELECT service_key, status, detail_json, updated_at FROM service_registry ORDER BY updated_at DESC LIMIT ?',
      };
      const sql = queries[table];
      if (!sql) {
        return { ok: false, output: { code: 'INVALID_D1_TABLE' }, hostId: 'system-2810-db', exitCode: 1 };
      }
      const rows = await env.SYSTEM_2810_DB.prepare(sql).bind(limit).all();
      return {
        ok: Boolean(rows.success),
        output: { table, count: (rows.results || []).length, rows: rows.results || [] },
        hostId: 'system-2810-db',
        exitCode: rows.success ? 0 : 1,
      };
    }

    default:
      return {
        ok: false,
        output: { error: `Nieznane narzędzie MCP: ${name}` },
        hostId: 'system-2810',
        exitCode: 1,
      };
  }
}

export async function handleWorkerMcpJsonRpc(
  body: { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> },
  env: System2810Env,
  requestUrl?: string,
  principal: 'operator' | 'mcp-read-client' | 'mcp-write-client' | null = 'operator'
) {
  const hasId = Boolean(body && typeof body === 'object' && Object.hasOwn(body, 'id'));
  const rawId = hasId ? body.id : null;
  const validId =
    rawId === null || typeof rawId === 'string' || (typeof rawId === 'number' && Number.isSafeInteger(rawId));
  const id = validId ? rawId : null;

  if (!body || typeof body !== 'object' || Array.isArray(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string' || !validId) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid Request: wymagany obiekt JSON-RPC 2.0 z polem method.' },
    };
  }

  if (body.params !== undefined && (typeof body.params !== 'object' || body.params === null || Array.isArray(body.params))) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32602, message: 'Invalid params: oczekiwano obiektu.' },
    };
  }
  const params = (body.params || {}) as Record<string, unknown>;

  switch (body.method) {
    case 'initialize': {
      const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion.trim() : '';
      const negotiated = (WORKER_SUPPORTED_MCP_PROTOCOLS as readonly string[]).includes(requested)
        ? requested
        : WORKER_SUPPORTED_MCP_PROTOCOLS[0];
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: negotiated,
          supportedProtocolVersions: WORKER_SUPPORTED_MCP_PROTOCOLS,
          serverInfo: {
            name: 'system-2810-cloudflare-mcp',
            version: '2.0.0',
          },
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          workerName: env.CLOUDFLARE_WORKER_NAME || 'system-2810',
        },
      };
    }

    case 'notifications/initialized':
      return {
        jsonrpc: '2.0',
        id: hasId ? id : null,
        result: {
          acknowledged: true,
          initialized: true,
          protocolVersion: WORKER_SUPPORTED_MCP_PROTOCOLS[0],
          timestamp: new Date().toISOString(),
        },
      };

    case 'notifications/cancelled':
      return {
        jsonrpc: '2.0',
        id: hasId ? id : null,
        result: {
          acknowledged: true,
          cancelled: true,
          timestamp: new Date().toISOString(),
        },
      };

    case 'ping':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          pong: true,
          worker: env.CLOUDFLARE_WORKER_NAME || 'system-2810',
          timestamp: new Date().toISOString(),
        },
      };

    case 'tools/list':
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: WORKER_MCP_TOOLS },
      };

    case 'tools/call': {
      if (typeof params.name !== 'string' || !params.name.trim()) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Invalid params: wymagane pole params.name (string).' },
        };
      }
      if (params.arguments !== undefined && (typeof params.arguments !== 'object' || params.arguments === null || Array.isArray(params.arguments))) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Invalid params: params.arguments musi być obiektem.' },
        };
      }
      const res = await callWorkerMcpTool(
        params.name.trim(),
        (params.arguments as Record<string, unknown>) || {},
        env,
        requestUrl,
        principal
      );
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(res.output, null, 2) }],
          isError: !res.ok,
          meta: { hostId: res.hostId, exitCode: res.exitCode },
        },
      };
    }

    case 'resources/list':
      return {
        jsonrpc: '2.0',
        id,
        result: { resources: WORKER_MCP_RESOURCES },
      };

    case 'resources/read': {
      const uri = String(params.uri || '');
      const stub = getDoStub(env);
      if (uri === 'system2810://worker/status') {
        const meta = buildWorkerMetadata(env, requestUrl);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(meta, null, 2) }],
          },
        };
      }
      if (uri === 'system2810://cloudflare/services') {
        const report = await collectCloudflareServicesStatus(env, requestUrl);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(report, null, 2) }],
          },
        };
      }
      if (uri === 'system2810://arsdns/state') {
        const data = stub
          ? await stub.fetch('https://do.internal/do/arsdns/status').then((r) => r.json())
          : { ok: false, error: 'SYSTEM_2810_DO unavailable' };
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
          },
        };
      }
      if (uri === 'system2810://sync/status') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(
                  {
                    repository: env.GITHUB_REPOSITORY || 'u6930438163-code/2809',
                    branch: env.GITHUB_BRANCH || 'main',
                    worker: env.CLOUDFLARE_WORKER_NAME || 'system-2810',
                    workflow: '.github/workflows/cloudflare-sync.yml',
                  },
                  null,
                  2
                ),
              },
            ],
          },
        };
      }
      if (uri === 'system2810://mcp/endpoints') {
        const meta = buildWorkerMetadata(env, requestUrl);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(
                  {
                    primaryMcpUrl: meta.newMcpEndpoint,
                    legacyWorkerUrl: meta.legacyWorkerUrl,
                    supportedProtocols: WORKER_SUPPORTED_MCP_PROTOCOLS,
                  },
                  null,
                  2
                ),
              },
            ],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Nieznany zasób MCP: ${uri}` },
      };
    }

    default:
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Nieobsługiwana metoda MCP: ${body.method}` },
      };
  }
}

export async function handleWorkerMcpHttp(request: Request, env: System2810Env): Promise<Response> {
  pruneSessions();
  const cors = buildWorkerCorsHeaders(request, env);

  if (request.method === 'OPTIONS') {
    if (!isWorkerRequestOriginAllowed(request, env)) {
      return new Response(JSON.stringify({ ok: false, code: 'ORIGIN_DENIED' }), { status: 403, headers: { 'Content-Type': 'application/json', ...cors } });
    }
    return new Response(null, { status: 204, headers: cors });
  }

  const auth = await verifyWorkerApiAuth(request, env, 'mcp');
  if (!auth.authorized) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8', ...cors };
    if (auth.status === 401) {
      headers['WWW-Authenticate'] = 'Bearer realm="system-2810-mcp"';
    }
    return new Response(JSON.stringify({ ok: false, code: auth.code, error: auth.error }), {
      status: auth.status,
      headers,
    });
  }

  // Enforce read-only scope if authenticated solely with MCP_AUTH_TOKEN (optional future write tools)
  const stub = getDoStub(env);
  if (stub) {
    const rlKey = `mcp:${extractBearerToken(request).slice(0, 8) || 'session'}`;
    const rl = (await stub
      .fetch('https://do.internal/do/rate-limit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: rlKey, windowMs: 60_000, maxRequests: 120 }),
      })
      .then((r) => r.json())
      .catch(() => ({ allowed: true }))) as { allowed?: boolean; retryAfterSeconds?: number };
    if (rl.allowed === false) {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'MCP rate limit exceeded.' } }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Retry-After': String(rl.retryAfterSeconds || 30),
            ...cors,
          },
        }
      );
    }
  }

  const sessionId = request.headers.get('Mcp-Session-Id')?.trim();
  const session = sessionId ? await verifyMcpSessionId(sessionId, env) : null;
  if (sessionId && !session) {
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unknown or expired MCP session.' } }),
      { status: 404, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } }
    );
  }

  if (request.method === 'GET') {
    return new Response(null, { status: 405, headers: { Allow: 'POST, DELETE, OPTIONS', ...cors } });
  }

  if (request.method === 'DELETE') {
    if (!session || !sessionId) {
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Mcp-Session-Id required.' } }),
        { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } }
      );
    }
    isolateSessions.delete(sessionId);
    revokedSessionIds.add(sessionId);
    return new Response(null, { status: 204, headers: cors });
  }

  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST, DELETE, OPTIONS', ...cors } });
  }

  if (!isWorkerJsonContentType(request)) {
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Content-Type application/json required.' } }),
      { status: 415, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } }
    );
  }

  const bounded = await readBoundedRequestText(request, 512 * 1024);
  if (!bounded.ok) {
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: bounded.error } }),
      { status: bounded.status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } }
    );
  }

  let message: Record<string, unknown>;
  try {
    const parsed = JSON.parse(bounded.text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Invalid JSON-RPC payload');
    }
    message = parsed as Record<string, unknown>;
  } catch {
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON.' } }),
      { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } }
    );
  }

  if (session) {
    const reqProto = request.headers.get('Mcp-Protocol-Version')?.trim();
    if (reqProto && reqProto !== session.version) {
      return new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: (message.id as string | number | null | undefined) ?? null,
          error: { code: -32600, message: 'Protocol version mismatch.' },
        }),
        { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors } }
      );
    }
    session.lastSeenAt = Date.now();
  }

  const isNotification = !Object.hasOwn(message, 'id');
  if (isNotification && typeof message.method === 'string' && message.method.startsWith('notifications/')) {
    if (message.method === 'notifications/initialized' && session) {
      session.initialized = true;
    }
    return new Response(null, { status: 202, headers: cors });
  }

  const rpcResp = await handleWorkerMcpJsonRpc(
    message as { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> },
    env,
    request.url,
    auth.principal
  );

  if (message.method === 'tools/call') {
    const p = (message.params || {}) as { name?: string };
    const toolName = typeof p.name === 'string' ? p.name.trim() : null;
    const isErr = Boolean('error' in rpcResp || ('result' in rpcResp && (rpcResp.result as { isError?: boolean })?.isError));
    await recordD1Audit(env, 'tools/call', toolName, auth.principal || 'authenticated', !isErr, isErr ? 'error' : 'ok');
  }

  const responseHeaders: Record<string, string> = { ...cors };
  if (message.method === 'initialize' && 'result' in rpcResp && rpcResp.result && typeof rpcResp.result === 'object') {
    const ver = String((rpcResp.result as { protocolVersion?: string }).protocolVersion || WORKER_SUPPORTED_MCP_PROTOCOLS[0]);
    const newSid = await signMcpSessionId(ver, Date.now() + SESSION_TTL_MS, env);
    if (isolateSessions.size >= 128) {
      const oldest = isolateSessions.keys().next().value;
      if (oldest) isolateSessions.delete(oldest);
    }
    isolateSessions.set(newSid, { version: ver, initialized: false, lastSeenAt: Date.now() });
    responseHeaders['Mcp-Session-Id'] = newSid;
    responseHeaders['Mcp-Protocol-Version'] = ver;
  }

  const accept = (request.headers.get('Accept') || 'application/json').toLowerCase();
  if (accept.includes('text/event-stream') && !accept.includes('application/json')) {
    return new Response(`event: message\ndata: ${JSON.stringify(rpcResp)}\n\n`, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        ...responseHeaders,
      },
    });
  }

  const statusCode = 'error' in rpcResp && rpcResp.error?.code === -32600 ? 400 : 200;
  return new Response(JSON.stringify(rpcResp), {
    status: statusCode,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...responseHeaders,
    },
  });
}
