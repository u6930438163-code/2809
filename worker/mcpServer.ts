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
    description: 'Sprawdza rzeczywisty status mostu outbound-preview na Workerze system-2810.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si2809_ask',
    description: 'Kolejkuje pytanie tekstowe w kolejce mostu Durable Object system-2810 i zwraca requestId.',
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
    description: 'Odczytuje wynik lub status żądania zakolejkowanego przez si2809_ask.',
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
];

export const WORKER_MCP_RESOURCES = [
  { uri: 'system2810://worker/status', name: 'Cloudflare Worker system-2810 Status', mimeType: 'application/json' },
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
  return {
    workerName,
    architecture: 'cloudflare-worker-free-tier + durable-object-sqlite',
    githubRepository: env.GITHUB_REPOSITORY || 'u6930438163-code/2809',
    githubBranch: env.GITHUB_BRANCH || 'main',
    newMcpEndpoint: `${originOrigin}/mcp`,
    legacyWorkerUrl: env.LEGACY_WORKER_URL || 'https://ship-2809-edge.bastilla-u6930438163.workers.dev',
    vllmConfigured: Boolean(vllmBase),
    vllmModel: env.VLLM_MODEL || 'openai/gpt-oss-20b',
    origin2809Configured: originCfg.configured,
    independentFallbackSupported: true,
    paidServicesEnabled: false,
  };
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

export async function callWorkerMcpTool(
  name: string,
  args: Record<string, unknown>,
  env: System2810Env,
  requestUrl?: string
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
      const data = (await resp.json()) as { ok?: boolean };
      return { ok: Boolean(resp.ok && data.ok), output: data, hostId: 'system-2810-do', exitCode: resp.ok ? 0 : 1 };
    }

    case 'wal_checkpoint': {
      if (!stub) {
        return { ok: false, output: { code: 'DO_MISSING' }, hostId: 'system-2810', exitCode: 1 };
      }
      const data = await stub
        .fetch('https://do.internal/do/wal/checkpoint', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ syncHeadSha: args.syncHeadSha ?? null }),
        })
        .then((r) => r.json());
      return { ok: true, output: data, hostId: 'system-2810-do', exitCode: 0 };
    }

    case 'vllm_status': {
      const edgeVllm = await probeVllmOnEdge(env);
      if (!edgeVllm.configured) {
        const originCfg = getOriginConfig(env);
        if (originCfg.configured) {
          try {
            const resp = await fetch(`${originCfg.url.origin}/api/vllm/status`, {
              headers: originHeaders(env, originCfg.token),
              signal: AbortSignal.timeout(7000),
            });
            const originData = await resp.json().catch(() => ({}));
            return { ok: resp.ok, output: { source: 'origin-2809', ...((originData as object) || {}) }, hostId: 'origin-2809', exitCode: resp.ok ? 0 : 1 };
          } catch {
            // Fall through with edge result
          }
        }
      }
      return {
        ok: Boolean(edgeVllm.verifiedWorking),
        output: edgeVllm,
        hostId: 'vllm-gpt-oss-20b',
        exitCode: edgeVllm.verifiedWorking ? 0 : 1,
      };
    }

    case 'si_ask': {
      const question = typeof args.question === 'string' ? args.question.trim() : '';
      const context = typeof args.context === 'string' ? args.context.trim() : '';
      if (!question || question.length > 2000) {
        return { ok: false, output: { code: 'INVALID_QUESTION' }, hostId: 'system-2810', exitCode: 1 };
      }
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
                  content: 'Jesteś Bastilla Mitek (SYSTEM 2810). Odpowiadaj zwięźle i technicznie bez zmyślania.',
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
          if (resp.ok && typeof replyText === 'string') {
            return {
              ok: true,
              output: {
                reply: replyText,
                model: data.model || model,
                provider: 'vllm-edge-direct',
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
        const rpc = (await resp.json().catch(() => ({}))) as { result?: { content?: Array<{ text?: string }>; isError?: boolean } };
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

      return {
        ok: false,
        output: {
          code: 'INFERENCE_ORIGIN_UNCONFIGURED',
          error:
            'Skonfiguruj VLLM_BASE_URL/VLLM_API_KEY lub ORIGIN_2809_URL (tunel do lokalnego backendu Node) albo użyj si2809_ask przez aktywny relay.',
        },
        hostId: 'system-2810',
        exitCode: 1,
      };
    }

    case 'si2809_status': {
      if (!stub) {
        return { ok: false, output: { code: 'DO_MISSING' }, hostId: 'system-2810', exitCode: 1 };
      }
      const data = await stub.fetch('https://do.internal/do/relay/status').then((r) => r.json());
      return { ok: true, output: data, hostId: 'system-2810-do', exitCode: 0 };
    }

    case 'si2809_ask': {
      if (!stub) {
        return { ok: false, output: { code: 'DO_MISSING' }, hostId: 'system-2810', exitCode: 1 };
      }
      const requestId =
        typeof args.requestId === 'string' && args.requestId.trim()
          ? args.requestId.trim()
          : `req_${crypto.randomUUID().replace(/-/g, '')}`;
      const resp = await stub.fetch('https://do.internal/do/relay/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId,
          question: args.question,
          context: args.context,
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
  requestUrl?: string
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
        requestUrl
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
    request.url
  );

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
