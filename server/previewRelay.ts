import { sanitizeOutput } from './config';
import { makeRelayTestImage, RELAY_IMAGE_MODEL, RELAY_IMAGE_PROVIDER } from '../src/lib/relayMedia';
import { AISTUDIO_HOST, isRelayHost, localRelayIdentity, relayHostConfiguration, type RelayHostId } from '../src/lib/relayHosts';

import { PREVIEW_EDGE, SYSTEM_2810_EDGE, resolvePreviewEdgeUrl } from './relayEndpoint';
export { PREVIEW_EDGE, SYSTEM_2810_EDGE, resolvePreviewEdgeUrl } from './relayEndpoint';

const PRIVATE_OR_LOOPBACK_HOST =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|169\.254\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|\[?fe80:.*\]?)$/i;

function sanitizeEdgeCandidate(raw: string, fallback: string): string {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return fallback;
    if (PRIVATE_OR_LOOPBACK_HOST.test(parsed.hostname)) return fallback;
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

export function resolveSystem2810WorkerUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = (env.SYSTEM_2810_WORKER_URL || env.CLOUDFLARE_WORKER_URL || SYSTEM_2810_EDGE)
    .trim()
    .replace(/\/+$/, '');
  return sanitizeEdgeCandidate(raw, SYSTEM_2810_EDGE);
}

export interface PreviewRelayCredentials {
  hostId: RelayHostId;
  explicitHost: boolean;
  agent: string;
  client: string;
  backend: string;
  chatgptSite: string;
}

/**
 * Enforces strict credential isolation matching worker/previewRelay.ts in 2809:
 * - RELAY_AGENT_TOKEN (>= 32 chars) is mandatory and never derived from client/backend/ChatGPT tokens.
 * - If client/edge MCP tokens are configured locally, they must be >= 32 chars and distinct from agent token.
 */
export function previewRelayCredentials(
  env: NodeJS.ProcessEnv = process.env
): PreviewRelayCredentials | null {
  const host = (env.MCP_AUTH_TOKEN || env.EBON_HAWK_28_MCP_TOKEN || env.ALEX_1_MCP_TOKEN || '').trim();
  const client = (env.CF_EDGE_MCP_TOKEN || host).trim();
  const backend = (env.CF_EDGE_BACKEND_TOKEN || env.BACKEND_AUTH_TOKEN || '').trim();
  const identity = localRelayIdentity(env);
  const agent = identity.agentToken;
  if (!identity.hostId || relayHostConfiguration(env).error || (identity.explicit && resolvePreviewEdgeUrl(env) !== SYSTEM_2810_EDGE)) return null;
  const mcpWrite = (env.MCP_WRITE_TOKEN || '').trim();
  const chatgptSite = (env.RELAY_CHATGPT_TOKEN || '').trim();
  const gemini = (env.GEMINI_API_KEY || '').trim();
  const gptOss = (env.GPT_OSS_API_KEY || '').trim();

  if (agent.length < 32) return null;
  if (client && client.length < 32) return null;

  const reserved = [client, host, backend, mcpWrite, chatgptSite, gemini, gptOss,
    env.OPERATOR_TOKEN?.trim(), env.OPERATOR_SETUP_KEY?.trim(), env.GITHUB_TOKEN?.trim()].filter(Boolean);
  if (reserved.includes(agent)) {
    return null;
  }

  return { hostId: identity.hostId, explicitHost: identity.explicit, agent, client, backend, chatgptSite };
}

const rec = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const validJobId = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(v);

const boundedStr = (v: unknown, maxLen: number): v is string =>
  typeof v === 'string' && v.length <= maxLen;

function scrubEnvSecrets(value: string, env: NodeJS.ProcessEnv = process.env): string {
  let result = sanitizeOutput(value);
  for (const [k, v] of Object.entries(env)) {
    if (/KEY|TOKEN|PASSWORD|SECRET|CREDENTIAL/i.test(k) && v && v.length >= 8) {
      result = result.split(v).join('[REDACTED]');
    }
  }
  return result;
}

export interface PreviewRelayStatus {
  mode: 'outbound-preview';
  edgeUrl: string;
  hostId: RelayHostId | null;
  selectedHost: RelayHostId | null;
  enabled: boolean;
  configured: boolean;
  running: boolean;
  watchdogActive: boolean;
  online: boolean;
  agentOnline: boolean;
  lastSuccessAt: string | null;
  lastHeartbeatAt: string | null;
  lastWatchdogAt: string | null;
  lastErrorAt: string | null;
  lastErrorCode: string | null;
  consecutiveFailures: number;
  reconnectAttempts: number;
  pollIntervalMs: number;
  jobsCompleted: number;
  jobsFailed: number;
  lastRequestId: string | null;
  lastModel: string | null;
  lastProvider: string | null;
}

export type PreviewRelayAskFn = (
  question: string,
  context: string
) => Promise<{
  reply: string;
  model: string;
  provider: string;
  toolsInvoked?: Array<{ name: string; ok: boolean }>;
}>;

const HEALTHY_POLL_MS = 12_000;
const DRAIN_POLL_MS = 400;
const MIN_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 30_000;
const ONLINE_TTL_MS = 50_000;

function backoffDelay(failures: number): number {
  const exp = Math.min(MAX_BACKOFF_MS, MIN_BACKOFF_MS * 2 ** Math.max(0, failures - 1));
  const jitter = Math.floor(Math.random() * 500);
  return Math.min(MAX_BACKOFF_MS, exp + jitter);
}

let activePreviewRelayAgent: ReturnType<typeof createPreviewRelayAgent> | null = null;

export function createPreviewRelayAgent(
  ask: PreviewRelayAskFn,
  transport: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env
) {
  const edgeUrl = resolvePreviewEdgeUrl(env);
  let enabled = (env.RELAY_ENABLED || '').trim() !== 'false';
  let creds = edgeUrl ? previewRelayCredentials(env) : null;

  let stopped = false;
  let running = false;
  let busy = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let watchdogTimer: ReturnType<typeof setInterval> | undefined;
  let lastSuccessAt: string | null = null;
  let lastHeartbeatAt: string | null = null;
  let lastWatchdogAt: string | null = null;
  let lastPollAttemptAt = 0;
  let lastErrorAt: string | null = null;
  let lastErrorCode: string | null = null;
  let consecutiveFailures = 0;
  let reconnectAttempts = 0;
  let nextIntervalMs = HEALTHY_POLL_MS;
  let jobsCompleted = 0;
  let jobsFailed = 0;
  let lastRequestId: string | null = null;
  let lastModel: string | null = null;
  let lastProvider: string | null = null;
  let selectedHost: RelayHostId | null = null;

  function configurationError() {
    if (!enabled) return 'RELAY_DISABLED';
    if (!edgeUrl) return 'RELAY_EDGE_URL_INVALID';
    const identity = localRelayIdentity(env);
    if (!identity.hostId) return 'RELAY_HOST_ID_INVALID';
    if (identity.explicit && edgeUrl !== SYSTEM_2810_EDGE) return 'RELAY_HOST_REQUIRES_SYSTEM_2810';
    const token = identity.agentToken;
    if (!token) return 'RELAY_AGENT_TOKEN_MISSING';
    if (token.length < 32) return 'RELAY_AGENT_TOKEN_TOO_SHORT';
    if (!creds) {
      const client = (env.CF_EDGE_MCP_TOKEN || env.MCP_AUTH_TOKEN || env.EBON_HAWK_28_MCP_TOKEN || env.ALEX_1_MCP_TOKEN || '').trim();
      return client && client.length < 32 ? 'RELAY_CLIENT_TOKEN_TOO_SHORT' : 'RELAY_TOKEN_SCOPE_COLLISION';
    }
    return null;
  }

  function reloadCredentials() {
    const next = previewRelayCredentials(env);
    enabled = env.RELAY_ENABLED?.trim() !== 'false';
    if (!enabled || next?.agent !== creds?.agent || next?.hostId !== creds?.hostId || next?.explicitHost !== creds?.explicitHost) {
      lastSuccessAt = null; lastHeartbeatAt = null; selectedHost = null;
    }
    creds = edgeUrl ? next : null;
  }

  function recordSuccess(heartbeat = true) {
    const nowIso = new Date().toISOString();
    lastSuccessAt = nowIso;
    if (heartbeat) lastHeartbeatAt = nowIso;
    consecutiveFailures = 0;
    lastErrorCode = null;
  }

  function recordError(code: string) {
    lastErrorAt = new Date().toISOString();
    selectedHost = null;
    lastErrorCode = scrubEnvSecrets(code, env).slice(0, 64);
    consecutiveFailures++;
  }

  async function post(endpoint: 'poll' | 'complete', body: unknown, credential: PreviewRelayCredentials) {
    const res = await transport(`${edgeUrl}/api/relay/agent/${endpoint}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${credential.agent}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) {
      throw new Error(`RELAY_HTTP_${res.status}`);
    }
    const parsed = await res.json();
    if (!rec(parsed) || parsed.ok !== true) {
      throw new Error('RELAY_INVALID_RESPONSE');
    }
    return parsed;
  }

  async function sleep(ms: number) {
    if (stopped) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      t.unref?.();
    });
  }

  type Outcome = { ok: boolean; hadJob: boolean };
  let pending: Promise<Outcome> | undefined;
  function tickWithOutcome(): Promise<Outcome> {
    if (!pending) pending = pollOnce().finally(() => { pending = undefined; });
    return pending;
  }

  async function pollOnce(): Promise<{ ok: boolean; hadJob: boolean }> {
    if (stopped || busy || !creds || !enabled) {
      return { ok: false, hadJob: false };
    }
    const credential = creds; // pin credential/identity until completion; do not switch mid-request
    busy = true;
    lastPollAttemptAt = Date.now();
    try {
      const response = await post('poll', credential.explicitHost ? { hostId: credential.hostId } : {}, credential);
      if (credential.explicitHost && (response.hostId !== credential.hostId || !(response.selectedHost === null || isRelayHost(response.selectedHost)))) {
        throw new Error('RELAY_HOST_PROTOCOL_MISMATCH');
      }
      selectedHost = isRelayHost(response.selectedHost) ? response.selectedHost : null;
      if (!Object.hasOwn(response, 'job')) throw new Error('RELAY_INVALID_RESPONSE');
      const job = response.job;
      if (job === null) {
        recordSuccess();
        return { ok: true, hadJob: false };
      }

      if (
        !rec(job) ||
        !validJobId(job.requestId) ||
        !boundedStr(job.claim, 100) || !job.claim ||
        (credential.explicitHost && (job.hostId !== credential.hostId || selectedHost !== credential.hostId || !boundedStr(job.fence, 100) || !job.fence)) ||
        (!credential.explicitHost && job.hostId !== undefined && job.hostId !== AISTUDIO_HOST) ||
        !boundedStr(job.question, 2000) ||
        !job.question.trim() ||
        !(job.context === undefined || boundedStr(job.context, 8000))
      ) {
        recordError('RELAY_INVALID_JOB');
        return { ok: false, hadJob: false };
      }

      recordSuccess();
      const question = job.question;
      const context = typeof job.context === 'string' ? job.context : '';
      lastRequestId = job.requestId;

      let completion: Record<string, unknown> = {
        requestId: job.requestId,
        claim: job.claim,
        ...(credential.explicitHost ? { hostId: credential.hostId, fence: job.fence } : {}),
        success: false,
      };
      let succeeded = false;

      try {
        if (job.kind !== undefined && job.kind !== 'text' && job.kind !== 'image_test') {
          throw new Error('RELAY_UNSUPPORTED_KIND');
        }
        if (job.kind === 'image_test') {
          // Explicit authenticated diagnostic only; never infer or execute a user prompt here.
          const image = await makeRelayTestImage();
          const result = {
            reply: 'Backend 2809 wygenerował lokalny obraz testowy PNG 32 × 24. To diagnostyka transmisji, nie odpowiedź modelu AI.',
            model: RELAY_IMAGE_MODEL,
            provider: RELAY_IMAGE_PROVIDER,
            toolsInvoked: [],
            image,
          };
          lastModel = result.model;
          lastProvider = result.provider;
          completion = { ...completion, success: true, result };
          succeeded = true;
        } else {
          // Text relay rejects legacy /2809 host commands cleanly.
          if (/^\/2809(?:\s|$)/i.test(question.trim())) {
            throw new Error('TEXT_ONLY_RELAY');
          }

          const answer = await ask(question, context);
          if (
            rec(answer) &&
            typeof answer.reply === 'string' &&
            boundedStr(answer.model, 200) &&
            boundedStr(answer.provider, 100) &&
            !['host-diagnostics', 'bridge-2809', RELAY_IMAGE_PROVIDER].includes(answer.provider)
          ) {
            const clean = scrubEnvSecrets(answer.reply, env);
            const marker = '\n\n[Odpowiedź skrócona przez limit mostu 2809; poproś o dalszą część.]';
            let limit = Math.min(clean.length, 48_000);
            const clipped = () =>
              limit < clean.length
                ? clean
                    .slice(0, Math.max(0, limit - marker.length))
                    .replace(/[\uD800-\uDBFF]$/, '') + marker
                : clean;

            const toolsInvoked = Array.isArray(answer.toolsInvoked)
              ? answer.toolsInvoked
                  .slice(0, 32)
                  .flatMap((t) =>
                    rec(t) && typeof t.name === 'string' && typeof t.ok === 'boolean'
                      ? [{ name: t.name.slice(0, 64), ok: t.ok }]
                      : []
                  )
              : [];

            const result = {
              reply: clipped(),
              model: scrubEnvSecrets(answer.model, env).slice(0, 200),
              provider: scrubEnvSecrets(answer.provider, env).slice(0, 100),
              toolsInvoked,
            };

            // Reserve headroom under worker's 128 KB completion limit.
            while (Buffer.byteLength(JSON.stringify(result), 'utf8') > 120 * 1024 && limit > marker.length) {
              limit = Math.floor(limit * 0.8);
              result.reply = clipped();
            }

            lastModel = result.model;
            lastProvider = result.provider;
            completion = { ...completion, success: true, result };
            succeeded = true;
          }
        }
      } catch (err: unknown) {
        recordError(err instanceof Error ? err.message : 'RELAY_ASK_ERROR');
      }

      // Retry only completion receipt; never re-run model inference for a claimed job.
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const receipt = await post('complete', completion, credential);
          if (receipt.state !== (succeeded ? 'done' : 'failed')) throw new Error('RELAY_COMPLETION_STATE_MISMATCH');
          recordSuccess(false);
          if (succeeded) jobsCompleted++;
          else jobsFailed++;
          return { ok: true, hadJob: true };
        } catch (err: unknown) {
          recordError(err instanceof Error ? err.message : 'RELAY_COMPLETE_ERROR');
          if (stopped) break;
          if (attempt < 2) await sleep(500 * (attempt + 1));
        }
      }

      jobsFailed++;
      return { ok: false, hadJob: true };
    } catch (err: unknown) {
      recordError(err instanceof Error ? err.message : 'RELAY_POLL_ERROR');
      return { ok: false, hadJob: false };
    } finally {
      busy = false;
    }
  }

  async function tick(): Promise<boolean> {
    return (await tickWithOutcome()).ok;
  }

  function scheduleNext(delayMs: number) {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(run, delayMs);
    timer.unref?.();
  }

  const run = async () => {
    const outcome = await tickWithOutcome();
    if (!stopped && running) {
      nextIntervalMs = outcome.ok
        ? outcome.hadJob
          ? DRAIN_POLL_MS
          : HEALTHY_POLL_MS
        : backoffDelay(consecutiveFailures);
      scheduleNext(nextIntervalMs);
    }
  };

  const instance = {
    get configured() { return Boolean(creds); },
    get enabled() { return enabled; },
    edgeUrl,
    tick,
    tickWithOutcome,
    getStatus(): PreviewRelayStatus {
      const lastOkMs = lastHeartbeatAt ? Date.parse(lastHeartbeatAt) : 0;
      const online = Boolean(creds && enabled && running && consecutiveFailures === 0 && lastOkMs > 0 && Date.now() - lastOkMs >= 0 && Date.now() - lastOkMs < ONLINE_TTL_MS);
      return {
        mode: 'outbound-preview',
        edgeUrl,
        hostId: creds?.hostId ?? localRelayIdentity(env).hostId,
        selectedHost: online ? selectedHost : null,
        enabled,
        configured: Boolean(creds),
        running,
        watchdogActive: Boolean(watchdogTimer),
        online,
        agentOnline: online,
        lastSuccessAt,
        lastHeartbeatAt,
        lastWatchdogAt,
        lastErrorAt,
        lastErrorCode: configurationError() ?? lastErrorCode,
        consecutiveFailures,
        reconnectAttempts,
        pollIntervalMs: nextIntervalMs,
        jobsCompleted,
        jobsFailed,
        lastRequestId,
        lastModel,
        lastProvider,
      };
    },
    start() {
      stopped = false;
      reloadCredentials();
      if (enabled && !watchdogTimer) {
        watchdogTimer = setInterval(() => {
          if (stopped) return;
          lastWatchdogAt = new Date().toISOString();
          if (!creds) {
            reloadCredentials();
            if (creds && enabled && !running) {
              running = true;
              scheduleNext(0);
            }
            return;
          }
          if (running && lastPollAttemptAt > 0 && Date.now() - lastPollAttemptAt > 45_000) {
            busy = false;
            reconnectAttempts += 1;
            scheduleNext(0);
          }
        }, 30_000);
        watchdogTimer.unref?.();
      }
      if (running) return;
      if (!creds || !enabled) return;
      running = true;
      scheduleNext(0);
    },
    async reconnect(): Promise<boolean> {
      // Share an authenticated poll with the scheduler. Never claim a job twice.
      reconnectAttempts += 1;
      if (timer) { clearTimeout(timer); timer = undefined; }
      if (!pending) reloadCredentials();
      if (!creds || !enabled) {
        running = false;
        return false;
      }
      stopped = false;
      running = true;
      await run();
      return instance.getStatus().online;
    },
    stop() {
      stopped = true;
      running = false;
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (watchdogTimer) {
        clearInterval(watchdogTimer);
        watchdogTimer = undefined;
      }
    },
  };

  activePreviewRelayAgent = instance;
  return instance;
}

export function getActivePreviewRelayAgent() {
  return activePreviewRelayAgent;
}

export function getActivePreviewRelayStatus(env: NodeJS.ProcessEnv = process.env): PreviewRelayStatus {
  if (activePreviewRelayAgent) {
    return activePreviewRelayAgent.getStatus();
  }
  const edgeUrl = resolvePreviewEdgeUrl(env);
  const enabled = (env.RELAY_ENABLED || '').trim() !== 'false';
  const configured = Boolean(edgeUrl && previewRelayCredentials(env));
  return {
    mode: 'outbound-preview',
    edgeUrl,
    hostId: localRelayIdentity(env).hostId,
    selectedHost: null,
    enabled,
    configured,
    running: false,
    watchdogActive: false,
    online: false,
    agentOnline: false,
    lastSuccessAt: null,
    lastHeartbeatAt: null,
    lastWatchdogAt: null,
    lastErrorAt: null,
    lastErrorCode: !edgeUrl ? 'RELAY_EDGE_URL_INVALID' : configured ? null : 'RELAY_UNCONFIGURED',
    consecutiveFailures: 0,
    reconnectAttempts: 0,
    pollIntervalMs: HEALTHY_POLL_MS,
    jobsCompleted: 0,
    jobsFailed: 0,
    lastRequestId: null,
    lastModel: null,
    lastProvider: null,
  };
}

export async function probePreviewRelayEdgeStatus(
  transport: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env
): Promise<{
  checked: boolean;
  reachable: boolean;
  httpStatus: number | null;
  agentOnline: boolean | null;
  lastContactAt: string | null;
  errorCode: string | null;
  selectedHost?: RelayHostId | null;
  primaryHost?: RelayHostId | null;
  relayHosts?: Array<{hostId: RelayHostId; online: boolean; configured: boolean; eligible: boolean; lastContactAt: string | null}>;
}> {
  const edgeUrl = resolvePreviewEdgeUrl(env);
  if (!edgeUrl) return { checked: false, reachable: false, httpStatus: null, agentOnline: null, lastContactAt: null, errorCode: 'RELAY_EDGE_URL_INVALID' };
  const creds = previewRelayCredentials(env);
  const clientBearer =
    creds?.client ||
    creds?.chatgptSite ||
    (env.CF_EDGE_MCP_TOKEN || env.MCP_AUTH_TOKEN || env.RELAY_CHATGPT_TOKEN || '').trim();

  if (!clientBearer) {
    // Still check unauthenticated reachability cleanly (expected 401 AUTH_BEARER_MISSING if edge is up)
    try {
      const resp = await transport(`${edgeUrl}/api/relay/status`, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      return {
        checked: true,
        reachable: resp.status === 401,
        httpStatus: resp.status,
        agentOnline: null,
        lastContactAt: null,
        errorCode: 'CLIENT_TOKEN_NOT_SET_LOCALLY',
      };
    } catch (err: unknown) {
      return {
        checked: true,
        reachable: false,
        httpStatus: null,
        agentOnline: null,
        lastContactAt: null,
        errorCode: scrubEnvSecrets(err instanceof Error ? err.message : 'EDGE_UNREACHABLE', env),
      };
    }
  }

  try {
    const resp = await transport(`${edgeUrl}/api/relay/status`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${clientBearer}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    const body: unknown = await resp.json().catch(() => null);
    const valid = resp.ok && rec(body) && body.ok === true &&
      typeof body.agentOnline === 'boolean' &&
      (body.lastContactAt === null || (typeof body.lastContactAt === 'string' && Number.isFinite(Date.parse(body.lastContactAt))));
    const lastContactAt = valid && typeof body.lastContactAt === 'string' ? body.lastContactAt : null;
    const age = lastContactAt ? Date.now() - Date.parse(lastContactAt) : Infinity;
    return {
      checked: true,
      reachable: Boolean(valid),
      httpStatus: resp.status,
      agentOnline: valid ? body.agentOnline === true && age >= 0 && age < ONLINE_TTL_MS : null,
      lastContactAt,
      ...(valid ? {
        selectedHost: body.agentOnline === true && age >= 0 && age < ONLINE_TTL_MS && isRelayHost(body.selectedHost) ? body.selectedHost : null,
        primaryHost: isRelayHost(body.primaryHost) ? body.primaryHost : null,
        relayHosts: Array.isArray(body.hosts) ? body.hosts.flatMap((host) => rec(host) && isRelayHost(host.hostId) &&
          typeof host.online === 'boolean' && typeof host.configured === 'boolean' && typeof host.eligible === 'boolean' ? [{
          hostId: host.hostId, online: host.online && host.configured && typeof host.lastContactAt === 'string' &&
            Date.now() - Date.parse(host.lastContactAt) >= 0 && Date.now() - Date.parse(host.lastContactAt) < ONLINE_TTL_MS, configured: host.configured, eligible: host.eligible,
          lastContactAt: typeof host.lastContactAt === 'string' && Number.isFinite(Date.parse(host.lastContactAt)) ? host.lastContactAt : null,
        }] : []).slice(0, 2) : [],
      } : {}),
      errorCode: valid ? null : resp.ok ? 'RELAY_INVALID_RESPONSE' : rec(body) && typeof body.code === 'string' ? scrubEnvSecrets(body.code, env).slice(0, 64) : `HTTP_${resp.status}`,
    };
  } catch (err: unknown) {
    return {
      checked: true,
      reachable: false,
      httpStatus: null,
      agentOnline: null,
      lastContactAt: null,
      errorCode: scrubEnvSecrets(err instanceof Error ? err.message : 'EDGE_UNREACHABLE', env),
    };
  }
}
