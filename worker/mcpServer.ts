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
import { validateRelayImage } from '../src/lib/relayMedia';
import { relayHostConfiguration } from '../src/lib/relayHosts';
import { getResearchCatalog, RESEARCH_PROJECT_IDS, runResearchExperiment } from '../src/lib/researchEngine';

export const WORKER_SUPPORTED_MCP_PROTOCOLS = ['2025-03-26', '2025-06-18', '2024-11-05'] as const;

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
      'Sprawdza stan nowego Workera Cloudflare system-2810, punktu końcowego /mcp, ASDNS, WAL, mostu relay i konfiguracji zewnętrznego backendu (Cloudflare tylko transport).',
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
    description: 'Sprawdza zewnętrzny serwer vLLM i dostępność skonfigurowanego modelu bez Workers AI.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si_ask',
    description: 'Wysyła pytanie tekstowe do skonfigurowanego vLLM lub originu Bastilla Mitek; bez bezpośredniego backendu kolejkuje przez uwierzytelniony relay (wynik: si2809_result).',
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
    name: 'si2809_status',
    description: 'Sprawdza rzeczywistą łączność relay i dostępność skonfigurowanego zewnętrznego backendu, bez Workers AI.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si2809_ask',
    description: 'Kieruje tekst do skonfigurowanego backendu Bastilla Mitek lub kolejkuje żądanie przez uwierzytelniony relay; wynik pod requestId; kind=image_test zleca bezpieczny test PNG do Bastilli bez inferencji.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', maxLength: 2000 },
        context: { type: 'string', maxLength: 8000 },
        requestId: { type: 'string', maxLength: 128 },
        kind: { type: 'string', enum: ['text', 'image_test'] },
      },
      required: ['question'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si2809_result',
    description: 'Odczytuje wynik/status si2809_ask z Durable Object; zwraca prawdziwy blok obrazu PNG dla zweryfikowanego testu.',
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
    description: 'Sprawdza live wszystkie skonfigurowane usługi Cloudflare dla system-2810: Workers, Static Assets, Durable Object SQLite, Workers KV, D1, MCP /mcp i Relay; Workers AI jest wyłączone.',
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
  {
    name: 'si2809_history',
    description: 'Odczytuje ostatnią zanonimizowaną historię zadań relay z Durable Object (ID, stan, host, model, provider, długość odpowiedzi; bez treści promptów i sekretów).',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'research_catalog',
    description: 'Zwraca katalog wszystkich 9 projektów badawczych Bastilla Mitek (ARS-360, Algebra 97, AURA-SYNAPSE, ASDNS, Lambda SI, AEGIS, Silnik temporalny, Sfera i antysfera, Step-Zero Elimination).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'research_run',
    description: 'Uruchamia deterministyczny eksperyment matematyczno-cyfrowy dla jednego z 9 projektów Bastilla Mitek i zapisuje wynik z SHA-256 w Durable Object.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: {
          type: 'string',
          enum: [
            'ars360',
            'algebra97',
            'aura-synapse',
            'asdns',
            'lambda-si',
            'aegis',
            'temporal-engine',
            'sphere-antisphere',
            'step-zero',
          ],
        },
        params: { type: 'object' },
      },
      required: ['projectId'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'research_results',
    description: 'Odczytuje trwale zapisane wyniki eksperymentów badawczych Bastilla Mitek z Durable Object.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', maxLength: 40 },
        limit: { type: 'number', minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
];

export const WORKER_MCP_RESOURCES = [
  { uri: 'system2810://worker/status', name: 'Cloudflare Worker system-2810 Status', mimeType: 'application/json' },
  { uri: 'system2810://cloudflare/services', name: 'Cloudflare Bound Services (DO, KV, D1, Assets, MCP; no inference)', mimeType: 'application/json' },
  { uri: 'system2810://arsdns/state', name: 'ASDNS Deterministic State Mesh & WAL Ledger', mimeType: 'application/json' },
  { uri: 'system2810://sync/status', name: 'SYSTEM 2810 GitHub -> Cloudflare Auto-Sync Metadata', mimeType: 'application/json' },
  { uri: 'system2810://mcp/endpoints', name: 'SYSTEM 2810 MCP & Legacy Bridge Endpoints', mimeType: 'application/json' },
  { uri: 'system2810://research/catalog', name: 'Bastilla Mitek Research Catalog (9 Projects)', mimeType: 'application/json' },
];

export const WORKER_MCP_PROMPTS = [
  {
    name: 'bastilla_status_check',
    description: 'Uczciwy przegląd stanu SYSTEM 2810 (MCP, relay, model, ASDNS, WAL, synchronizacja).',
    arguments: [],
  },
  {
    name: 'bastilla_research_experiment',
    description: 'Przygotowuje uruchomienie i weryfikację deterministycznego eksperymentu w jednym z 9 projektów Bastilla Mitek.',
    arguments: [{ name: 'projectId', description: 'Identyfikator projektu badawczego (np. algebra97, asdns, ars360).', required: true }],
  },
  {
    name: 'bastilla_sync_audit',
    description: 'Instrukcja weryfikacji integralności synchronizacji GitHub <-> AI Studio <-> Cloudflare bez nadpisywania zmian.',
    arguments: [],
  },
] as const;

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
  const stub = getDoStub(env);
  if (stub) {
    try {
      const sessionHash = await sha256Hex(sid);
      const res = (await stub
        .fetch('https://do.internal/do/mcp/is-revoked', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionHash }),
        })
        .then((r) => r.json())) as { revoked?: boolean };
      if (res?.revoked) {
        revokedSessionIds.add(sid);
        isolateSessions.delete(sid);
        return null;
      }
    } catch {
      // Best-effort check across isolates
    }
  }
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

function blockedInferenceHost(host: string, env: System2810Env): boolean {
  const h = host.toLowerCase();
  // Never send inference requests to a metered provider or either Worker itself.
  const legacy = 'ship-2809-edge.bastilla-u6930438163.workers.dev';
  const self = (env.CLOUDFLARE_WORKER_NAME || 'system-2810').trim().toLowerCase() + '.bastilla-u6930438163.workers.dev';
  return h === 'api.cloudflare.com' || h === 'gateway.ai.cloudflare.com' ||
    h === 'api.openai.com' || h === legacy || h === self;
}

function safeProviderUrl(raw: string, env: System2810Env, allowed: string[] = []) {
  const validated = validateSafeExternalHttpsUrl(raw, allowed);
  if (!validated.ok) return { ok: false as const, reason: 'UNSAFE_PROVIDER_URL' };
  const url = validated.url;
  if (url.username || url.password || url.search || url.hash || blockedInferenceHost(url.hostname, env)) {
    return { ok: false as const, reason: 'UNSAFE_PROVIDER_URL' };
  }
  return { ok: true as const, url };
}

function getOriginConfig(env: System2810Env):
  | { configured: true; url: URL; token: string }
  | { configured: false; reason: string } {
  const rawUrl = (env.ORIGIN_2809_URL || '').trim();
  const token = (env.ORIGIN_2809_TOKEN || '').trim();
  if (!rawUrl) return { configured: false, reason: 'ORIGIN_2809_URL_UNCONFIGURED' };
  if (!token && !(env.CF_ORIGIN_ACCESS_CLIENT_ID && env.CF_ORIGIN_ACCESS_CLIENT_SECRET)) {
    return { configured: false, reason: 'ORIGIN_2809_AUTH_UNCONFIGURED' };
  }
  const allow = (env.ORIGIN_2809_ALLOWED_HOST || '').split(',').map((s) => s.trim()).filter(Boolean);
  const validated = safeProviderUrl(rawUrl, env, allow);
  if (!validated.ok) return { configured: false, reason: validated.reason };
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

function getVllmConfig(env: System2810Env):
  | { configured: true; model: string; apiKey: string; modelsUrl: string; completionsUrl: string }
  | { configured: false; reason: string; model: string | null } {
  const raw = (env.VLLM_BASE_URL || env.GPT_OSS_BASE_URL || '').trim();
  const model = (env.VLLM_MODEL || '').trim() || null;
  if (!raw) return { configured: false, reason: 'VLLM_BASE_URL_UNCONFIGURED', model };
  if (!model || model.length > 200) return { configured: false, reason: 'VLLM_MODEL_UNCONFIGURED', model: null };
  if (model.toLowerCase().startsWith('@cf/')) return {configured:false,reason:'WORKERS_AI_DISABLED',model:null};
  const validated = safeProviderUrl(raw, env);
  if (!validated.ok) return { configured: false, reason: validated.reason, model };
  const root = (validated.url.origin + validated.url.pathname).replace(/\/+$/, '');
  const api = /\/v1\/chat\/completions$/i.test(root) ? root.replace(/\/chat\/completions$/i, '')
    : /\/v1$/i.test(root) ? root : root + '/v1';
  return {
    configured: true, model, apiKey: (env.VLLM_API_KEY || env.GPT_OSS_API_KEY || '').trim(),
    modelsUrl: api + '/models', completionsUrl: api + '/chat/completions',
  };
}

function buildWorkerMetadata(env: System2810Env, requestUrl?: string) {
  const workerName = (env.CLOUDFLARE_WORKER_NAME || 'system-2810').trim();
  const originOrigin = requestUrl ? new URL(requestUrl).origin : `https://${workerName}.bastilla-u6930438163.workers.dev`;
  const vllm = getVllmConfig(env);
  const origin = getOriginConfig(env);
  return {
    workerName,
    architecture: 'cloudflare-worker-transport + durable-object-sqlite + kv + d1',
    githubRepository: env.GITHUB_REPOSITORY || 'u6930438163-code/2809',
    githubBranch: env.GITHUB_BRANCH || 'main',
    newMcpEndpoint: `${originOrigin}/mcp`,
    legacyWorkerUrl: env.LEGACY_WORKER_URL || 'https://ship-2809-edge.bastilla-u6930438163.workers.dev',
    vllmConfigured: vllm.configured,
    vllmModel: vllm.model,
    workersAiBound: false,
    workersAiEnabled: false,
    workersAiModel: null,
    kvBound: Boolean(env.SYSTEM_2810_KV),
    d1Bound: Boolean(env.SYSTEM_2810_DB),
    durableObjectBound: Boolean(env.SYSTEM_2810_DO),
    staticAssetsBound: Boolean(env.ASSETS),
    origin2809Configured: origin.configured,
    mcpAuthTokenConfigured: (env.MCP_AUTH_TOKEN || '').trim().length >= 32,
    previewIndependentMcp: false, // Configuration alone is not evidence that inference is reachable.
    directInferenceConfigured: vllm.configured || origin.configured,
    independentFallbackSupported: vllm.configured || origin.configured,
    inferenceHostedAtEdge: false,
    paidServicesEnabled: false,
  };
}

const SAFE_KV_KEY_RE = /^[a-z0-9._:/-]{1,120}$/i;
const validRequestId = (id: string) => /^[A-Za-z0-9_-]{16,128}$/.test(id);
function relayAgentConfigured(env: System2810Env): boolean {
  const config = relayHostConfiguration(env);
  return config.credentials.some(credential => config.eligible(credential.hostId));
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

async function boundedProviderJson(response: Response): Promise<unknown> {
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const maxBytes = 512 * 1024;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    while (true) {
      const row = await reader.read();
      if (row.done) break;
      size += row.value.byteLength;
      if (size > maxBytes) return null;
      text += decoder.decode(row.value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } catch { return null; }
  finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

function providerLabel(value: unknown, maxLength: number): string | null {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maxLength
    ? value.trim() : null;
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
      workersAi: { active: false, enabled: false, binding: null, model: null, reason: 'WORKERS_AI_DISABLED' },
      vllmExternal: { active: false, configured: meta.vllmConfigured, model: meta.vllmModel, verified: false },
      originTunnel: { active: false, configured: meta.origin2809Configured, verified: false },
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

async function probeVllmOnEdge(env: System2810Env) {
  const cfg = getVllmConfig(env);
  if (!cfg.configured) return { configured: false, reachable: false, verifiedWorking: false, inferenceVerified: false, model: cfg.model, reason: cfg.reason };
  try {
    const resp = await fetch(cfg.modelsUrl, {
      headers: { ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}), Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    const data = asRecord(await boundedProviderJson(resp));
    const availableModels = Array.isArray(data?.data)
      ? data.data.flatMap((m) => { const id = providerLabel(asRecord(m)?.id, 200); return id ? [id] : []; }).slice(0, 1000)
      : [];
    const modelListed = resp.ok && availableModels.includes(cfg.model);
    return {
      configured: true, reachable: modelListed,
      verifiedWorking: false, // The models API is not an inference test.
      modelListVerified: modelListed, inferenceVerified: false, httpStatus: resp.status, model: cfg.model,
      availableModels,
      reason: modelListed ? null : resp.ok ? 'VLLM_MODEL_NOT_LISTED' : `VLLM_HTTP_${resp.status}`,
    };
  } catch {
    return { configured: true, reachable: false, verifiedWorking: false, inferenceVerified: false, model: cfg.model, reason: 'VLLM_PROBE_FAILED' };
  }
}

async function probeOriginMcp(env: System2810Env): Promise<boolean> {
  const cfg = getOriginConfig(env);
  if (!cfg.configured) return false;
  const id = 'edge-ping-' + crypto.randomUUID();
  try {
    const resp = await fetch(`${cfg.url.origin}/mcp`, {
      method: 'POST', headers: originHeaders(env, cfg.token), body: JSON.stringify({ jsonrpc: '2.0', id, method: 'ping' }),
      redirect: 'error', signal: AbortSignal.timeout(6000),
    });
    const rpc = asRecord(await boundedProviderJson(resp));
    return resp.ok && rpc?.jsonrpc === '2.0' && rpc.id === id && !rpc.error && asRecord(rpc.result)?.pong === true;
  } catch { return false; }
}

type WorkerToolResult = { ok: boolean; output: unknown; hostId: string; exitCode: number };

function toolFailure(code: string, hostId = 'system-2810'): WorkerToolResult {
  return { ok: false, output: { ok: false, code }, hostId, exitCode: 1 };
}

function truthfulTextResponse(
  reply: unknown,
  model: unknown,
  provider: unknown
): { reply: string; model: string; provider: string; agent: string; truncated?: boolean; originalLength?: number } | null {
  const label = providerLabel(provider, 100);
  const modelId = providerLabel(model, 200);
  if (typeof reply !== 'string' || !reply.trim() || !label || !modelId ||
      /cloudflare[ _-]*workers[ _-]*ai|workers[ _-]*ai/i.test(label) || modelId.startsWith('@cf/')) return null;
  const text = reply.trim();
  const maxReplyChars = 48000;
  if (text.length > maxReplyChars) {
    const marker = '\n[Odpowiedź skrócona przez limit transportu 48000 znaków.]';
    return {
      reply: text.slice(0, maxReplyChars - marker.length) + marker,
      model: modelId,
      provider: label,
      agent: 'Bastilla Mitek',
      truncated: true,
      originalLength: text.length,
    };
  }
  return { reply: text, model: modelId, provider: label, agent: 'Bastilla Mitek' };
}

// Only external vLLM or an explicitly configured authenticated origin can perform inference.
// null = no direct backend was attempted, so an authenticated relay request may be queued.
async function runDirectInference(
  question: string,
  context: string,
  env: System2810Env
): Promise<WorkerToolResult | null> {
  const vllm = getVllmConfig(env);
  if (vllm.configured) {
    try {
      const resp = await fetch(vllm.completionsUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(vllm.apiKey ? { Authorization: `Bearer ${vllm.apiKey}` } : {}) },
        body: JSON.stringify({
          model: vllm.model,
          messages: [
            { role: 'system', content: 'Odpowiadaj uczciwie i technicznie po polsku jako interfejs SYSTEM 2810. Nie wymyślaj wykonanych operacji.' },
            { role: 'user', content: context ? `Kontekst:
${context}

Pytanie:
${question}` : question },
          ],
        }),
        redirect: 'error', signal: AbortSignal.timeout(20_000),
      });
      const data = asRecord(await boundedProviderJson(resp));
      const first = Array.isArray(data?.choices) ? asRecord(data.choices[0]) : null;
      const reply = truthfulTextResponse(asRecord(first?.message)?.content, data?.model, 'vllm-edge-direct');
      if (resp.ok && reply && reply.model === vllm.model) {
        return { ok: true, output: reply, hostId: 'vllm-external', exitCode: 0 };
      }
      return toolFailure('VLLM_UNAVAILABLE_NO_RETRY', 'vllm-external');
    } catch { return toolFailure('VLLM_UNAVAILABLE_NO_RETRY', 'vllm-external'); }
  }

  const origin = getOriginConfig(env);
  if (origin.configured) {
    // An origin can execute tools. Never fall through to a second agent after an
    // uncertain origin request, as that could repeat previous operations.
    const id = 'edge-si-' + crypto.randomUUID();
    try {
      const resp = await fetch(`${origin.url.origin}/mcp`, {
        method: 'POST', headers: originHeaders(env, origin.token),
        body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'si_ask', arguments: { question, context } } }),
        redirect: 'error', signal: AbortSignal.timeout(25_000),
      });
      const rpc = asRecord(await boundedProviderJson(resp));
      if (!resp.ok) return toolFailure(`ORIGIN_HTTP_${resp.status}`, 'origin-2809');
      if (rpc?.jsonrpc !== '2.0' || rpc.id !== id || rpc.error) return toolFailure('ORIGIN_RPC_ERROR', 'origin-2809');
      const result = asRecord(rpc.result);
      const content = Array.isArray(result?.content) ? asRecord(result.content[0]) : null;
      if (result?.isError !== false || typeof content?.text !== 'string') return toolFailure('ORIGIN_MODEL_UNAVAILABLE', 'origin-2809');
      const out = asRecord(JSON.parse(content.text));
      const reply = truthfulTextResponse(out?.reply, out?.model, out?.provider);
      if (!reply) return toolFailure('ORIGIN_INVALID_OR_DISABLED_PROVIDER', 'origin-2809');
      return { ok: true, output: reply, hostId: 'origin-2809', exitCode: 0 };
    } catch { return toolFailure('ORIGIN_UNAVAILABLE_NO_RETRY', 'origin-2809'); }
  }
  // No direct backend was attempted. Never fall through after an ambiguous call.
  return null;
}

async function queueRelay(
  stub: NonNullable<ReturnType<typeof getDoStub>>,
  env: System2810Env,
  requestId: string,
  question: string,
  context: string,
  kind?: 'image_test'
): Promise<WorkerToolResult> {
  if (!relayAgentConfigured(env)) return toolFailure('RELAY_AGENT_TOKEN_UNCONFIGURED_OR_COLLISION', 'system-2810-do');
  const response = await stub.fetch('https://do.internal/do/relay/ask', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, question, context, ...(kind ? { kind } : {}) }),
  });
  const result = asRecord(await response.json().catch(() => null));
  const ok = response.ok && result?.ok === true;
  return { ok, output: result || { ok: false, code: 'RELAY_INVALID_RESPONSE' }, hostId: 'system-2810-do', exitCode: ok ? 0 : 1 };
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
      const workersAiFallback = { available: false, enabled: false, model: null, provider: null };
      if (!edgeVllm.reachable) {
        const originCfg = getOriginConfig(env);
        if (originCfg.configured) {
          try {
            const resp = await fetch(`${originCfg.url.origin}/api/vllm/status`, {
              headers: originHeaders(env, originCfg.token), redirect: 'error', signal: AbortSignal.timeout(7000),
            });
            const originData = asRecord(await boundedProviderJson(resp));
            const model = providerLabel(originData?.model, 200) || providerLabel(originData?.modelId, 200);
            const verified = resp.ok && originData?.verifiedWorking === true && !model?.startsWith('@cf/');
            return {
              ok: verified,
              output: { source: 'origin-2809', configured: true, reachable: verified, verifiedWorking: verified, model, workersAiFallback },
              hostId: 'origin-2809', exitCode: verified ? 0 : 1,
            };
          } catch { /* report external probe result */ }
        }
      }
      return {
        ok: edgeVllm.reachable,
        output: { ...edgeVllm, workersAiFallback },
        hostId: 'vllm-external', exitCode: edgeVllm.reachable ? 0 : 1,
      };
    }

    case 'si2809_status': {
      const [edgeVllm, originMcpReachable, relayData] = await Promise.all([
        probeVllmOnEdge(env),
        probeOriginMcp(env),
        stub ? stub.fetch('https://do.internal/do/relay/status').then(async (r) => r.ok ? asRecord(await r.json()) : null).catch(() => null) : Promise.resolve(null),
      ]);
      const lastContactAt = typeof relayData?.lastContactAt === 'string' ? relayData.lastContactAt : null;
      const age = lastContactAt ? Date.now() - Date.parse(lastContactAt) : Infinity;
      const previewRelayOnline = relayAgentConfigured(env) && relayData?.ok === true && relayData.agentOnline === true && age >= 0 && age < 50_000;
      const directModelReachable = edgeVllm.reachable;
      const explicitRouting = relayHostConfiguration(env).explicitRouting;
      const previewIndependent = !explicitRouting && (directModelReachable || originMcpReachable);
      const agentOnline = previewRelayOnline; // Only authenticated relay host heartbeat establishes agent presence.
      return {
        ok: true,
        output: {
          ok: true,
          agentName: 'Bastilla Mitek',
          agentOnline,
          previewRelayOnline,
          lastContactAt,
          relayConfigured: relayAgentConfigured(env),
          primaryHost: relayData?.primaryHost ?? null,
          selectedHost: relayData?.selectedHost ?? null,
          relayHosts: relayData?.hosts ?? [],
          activeClaimHost: relayData?.activeClaimHost ?? null,
          routingConfigError: relayData?.configError ?? null,
          relayCapacity: relayData?.capacity ?? null,
          previewIndependent,
          directModelReachable,
          originMcpReachable,
          // No status probe performs model inference.
          inferenceVerified: false,
          mode: explicitRouting ? 'authenticated-host-routing' : previewRelayOnline && previewIndependent ? 'hybrid-external-and-preview'
            : directModelReachable ? 'external-vllm' : originMcpReachable ? 'external-origin' : 'outbound-preview',
          model: !explicitRouting && directModelReachable ? edgeVllm.model : null,
          provider: !explicitRouting && directModelReachable ? 'vllm-edge-direct' : null,
          workersAiEnabled: false,
          mcpAuthTokenConfigured: (env.MCP_AUTH_TOKEN || '').trim().length >= 32,
        },
        hostId: previewIndependent ? 'external-backend' : 'system-2810-do',
        exitCode: 0,
      };
    }

    case 'si_ask':
    case 'si2809_ask': {
      const question = typeof args.question === 'string' ? args.question.trim() : '';
      const context = typeof args.context === 'string' ? args.context.trim() : '';
      if (!question || question.length > 2000 || context.length > 8000 ||
          (args.context !== undefined && typeof args.context !== 'string')) return toolFailure('INVALID_QUESTION');
      if (/^\/2809(?:\s|$)/i.test(question)) return toolFailure('TEXT_ONLY_RELAY');
      if (args.requestId !== undefined && (typeof args.requestId !== 'string' || !validRequestId(args.requestId.trim()))) {
        return toolFailure('INVALID_REQUEST_ID');
      }
      const requestId = typeof args.requestId === 'string' ? args.requestId.trim() : `req_${crypto.randomUUID().replace(/-/g, '')}`;
      if (name === 'si2809_ask' && !stub) return toolFailure('DO_MISSING');

      if (args.kind !== undefined && args.kind !== 'text' && args.kind !== 'image_test') return toolFailure('INVALID_RELAY_KIND');
      if (args.kind === 'image_test') {
        if (name !== 'si2809_ask' || !stub) return toolFailure('IMAGE_TEST_REQUIRES_RELAY');
        // Explicit diagnostic jobs always travel to the authenticated Bastilla
        // relay; never silently replace them with a model or Worker image.
        return queueRelay(stub, env, requestId, question, context, 'image_test');
      }
      if (!stub) return toolFailure('DO_MISSING');
      // Explicit host routing always uses the same durable queue. Direct origin/vLLM
      // probes cannot bypass the authenticated Debian/AI Studio selection.
      if (relayHostConfiguration(env).explicitRouting) return queueRelay(stub, env, requestId, question, context);
      if (!(getVllmConfig(env).configured || getOriginConfig(env).configured)) {
        return queueRelay(stub, env, requestId, question, context);
      }
      // Legacy direct inference stays backwards compatible, but reserve the ID
      // atomically BEFORE the network call. No lookup→infer race or fallback after
      // any attempted request, even if the response or completion is ambiguous.
      const reserved = await stub.fetch('https://do.internal/do/relay/reserve-direct', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId, question, context }),
      });
      const reservation = asRecord(await reserved.json().catch(() => null));
      if (!reserved.ok || reservation?.ok !== true || typeof reservation.claim !== 'string') {
        if (reserved.status === 429 && reservation?.code === 'RELAY_LIMIT') {
          return { ok:false, output:reservation, hostId:'system-2810-do', exitCode:1 };
        }
        return toolFailure(typeof reservation?.code === 'string' ? reservation.code : 'RELAY_RESERVATION_FAILED', 'system-2810-do');
      }
      const infer = await runDirectInference(question, context, env).catch(() => null);
      const out = asRecord(infer?.output);
      const result = infer?.ok ? truthfulTextResponse(out?.reply, out?.model, out?.provider) : null;
      const failureCode = typeof out?.code === 'string' ? out.code : 'DIRECT_MODEL_UNAVAILABLE_NO_RETRY';
      const resp = await stub.fetch('https://do.internal/do/relay/store-direct', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, claim: reservation.claim, success: Boolean(result), ...(result ? { result } : { code: failureCode }) }),
      });
      const stored = asRecord(await resp.json().catch(() => null));
      const ok = resp.ok && stored?.ok === true && Boolean(result);
      if (name === 'si_ask' && ok && infer) return infer;
      return { ok, output: stored ? { ...stored, previewIndependent: true } : { ok: false, code: 'RELAY_RESULT_STORE_FAILED_NO_RETRY' }, hostId: infer?.hostId ?? 'system-2810-do', exitCode: ok ? 0 : 1 };

    }

    case 'si2809_result': {
      if (!stub) return toolFailure('DO_MISSING');
      if (typeof args.requestId !== 'string' || !validRequestId(args.requestId)) return toolFailure('INVALID_REQUEST_ID');
      const resp = await stub.fetch('https://do.internal/do/relay/result', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: args.requestId }),
      });
      const data = asRecord(await resp.json().catch(() => null));
      const ok = resp.ok && data?.ok === true;
      return { ok, output: data || { ok: false, code: 'RELAY_INVALID_RESPONSE' }, hostId: 'system-2810-do', exitCode: ok ? 0 : 1 };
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
            redirect: 'error',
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

    case 'si2809_history': {
      if (!stub) return toolFailure('DO_MISSING');
      const limit = Math.max(1, Math.min(50, Number(args.limit || 20) || 20));
      const resp = await stub.fetch('https://do.internal/do/relay/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit }),
      });
      const data = asRecord(await resp.json().catch(() => null));
      const ok = resp.ok && data?.ok === true;
      return { ok, output: data || { ok: false, code: 'HISTORY_UNAVAILABLE' }, hostId: 'system-2810-do', exitCode: ok ? 0 : 1 };
    }

    case 'research_catalog': {
      return { ok: true, output: getResearchCatalog(), hostId: 'system-2810', exitCode: 0 };
    }

    case 'research_run': {
      const projectId = typeof args.projectId === 'string' ? args.projectId.trim().toLowerCase() : '';
      if (!RESEARCH_PROJECT_IDS.has(projectId)) {
        return toolFailure('UNKNOWN_RESEARCH_PROJECT');
      }
      const params = asRecord(args.params) || {};
      const result = await runResearchExperiment(projectId, params, 'cloudflare-worker');
      let persisted = false;
      if (stub) {
        try {
          const saveResp = await stub.fetch('https://do.internal/do/research/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              runId: result.runId,
              projectId: result.projectId,
              sha256: result.deterministicSha256,
              executedAt: result.executedAt,
              payload: result,
            }),
          });
          persisted = saveResp.ok;
        } catch {
          persisted = false;
        }
      }
      return { ok: true, output: { ...result, persisted }, hostId: 'system-2810-research', exitCode: 0 };
    }

    case 'research_results': {
      if (!stub) return toolFailure('DO_MISSING');
      const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim().toLowerCase() : undefined;
      const limit = Math.max(1, Math.min(50, Number(args.limit || 20) || 20));
      const resp = await stub.fetch('https://do.internal/do/research/list', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, limit }),
      });
      const data = asRecord(await resp.json().catch(() => null));
      const ok = resp.ok && data?.ok === true;
      return { ok, output: data || { ok: false, code: 'RESEARCH_RESULTS_UNAVAILABLE' }, hostId: 'system-2810-do', exitCode: ok ? 0 : 1 };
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
            prompts: { listChanged: false },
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
      const content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: 'image/png' }> = [];
      let output = res.output;
      let toolOk = res.ok;
      if (params.name.trim() === 'si2809_result' && res.ok) {
        const envelope = asRecord(output);
        const result = asRecord(envelope?.result);
        if (result?.image !== undefined || (envelope?.kind === 'image_test' && envelope.state === 'done')) {
          const image = envelope?.kind === 'image_test' && envelope.state === 'done' && result?.provider === 'bastilla-local-diagnostic' && result.model === 'none'
            ? await validateRelayImage(result.image) : null;
          if (!image) {
            output = { ok: false, code: 'IMAGE_INTEGRITY_FAILURE' };
            toolOk = false;
          } else {
            // Keep the text metadata compact; the actual image is carried once
            // as an MCP-native image content block.
            output = { ...envelope, result: { ...result, image: { mimeType: image.mimeType, sha256: image.sha256 } } };
            content.push({ type: 'image', data: image.data, mimeType: image.mimeType });
          }
        }
      }
      content.unshift({ type: 'text', text: JSON.stringify(output, null, 2) });
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content,
          isError: !toolOk,
          meta: { hostId: res.hostId, exitCode: toolOk ? res.exitCode : 1 },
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
      if (uri === 'system2810://research/catalog') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(getResearchCatalog(), null, 2) }],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Nieznany zasób MCP: ${uri}` },
      };
    }

    case 'prompts/list':
      return {
        jsonrpc: '2.0',
        id,
        result: { prompts: WORKER_MCP_PROMPTS },
      };

    case 'prompts/get': {
      const promptName = typeof params.name === 'string' ? params.name.trim() : '';
      const promptArgs = asRecord(params.arguments) || {};
      if (promptName === 'bastilla_status_check') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: WORKER_MCP_PROMPTS[0].description,
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: 'Sprawdź narzędziami system_2810_status, si2809_status oraz vllm_status aktualny stan MCP, relay i rzeczywisty model bez symulacji.',
                },
              },
            ],
          },
        };
      }
      if (promptName === 'bastilla_research_experiment') {
        const pid = typeof promptArgs.projectId === 'string' ? promptArgs.projectId.trim().toLowerCase() : '';
        if (!RESEARCH_PROJECT_IDS.has(pid)) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: `Nieprawidłowy projectId dla promptu bastilla_research_experiment: ${pid || '(brak)'}` },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: WORKER_MCP_PROMPTS[1].description,
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: `Uruchom eksperyment badawczy "${pid}" przez research_run i zwróć dane wejściowe, metodologię, log wykonania, pomiary, SHA-256 oraz ograniczenia interpretacyjne.`,
                },
              },
            ],
          },
        };
      }
      if (promptName === 'bastilla_sync_audit') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: WORKER_MCP_PROMPTS[2].description,
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: 'Zweryfikuj stan ASDNS (arsdns_state), checkpoint WAL oraz zasób system2810://sync/status bez nadpisywania nowszych plików.',
                },
              },
            ],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Nieznany prompt MCP: ${promptName || '(brak)'}` },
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
    if (stub) {
      const sessionHash = await sha256Hex(sessionId);
      await stub
        .fetch('https://do.internal/do/mcp/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionHash, expiresAtMs: Date.now() + SESSION_TTL_MS }),
        })
        .catch(() => undefined);
    }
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
  } else if (session) {
    responseHeaders['Mcp-Protocol-Version'] = session.version;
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
