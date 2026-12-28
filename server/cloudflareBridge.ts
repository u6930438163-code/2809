import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { verifyGitHubToken } from './github.ts';
import { getActiveLocalCfHost } from './localCfWorkerHost.ts';

export const DEFAULT_CLOUDFLARE_ACCOUNT_ID = '';
export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';
export const DEFAULT_CLOUDFLARE_WORKER_NAME = 'ship-2809-edge';

export type RealComponentStatus =
  | 'CONNECTED'
  | 'CONFIGURED_READY'
  | 'UNCONFIGURED'
  | 'UNAVAILABLE_PAID_OR_UNPROVISIONED'
  | 'AUTH_ERROR'
  | 'UNREACHABLE';

export interface CloudflareComponentProbe {
  id:
    | 'api_token'
    | 'worker'
    | 'kv'
    | 'd1'
    | 'durable_objects'
    | 'websocket'
    | 'mcp'
    | 'r2'
    | 'tunnel'
    | 'queues_workflows'
    | 'cron'
    | 'ai_gateway'
    | 'workers_logs'
    | 'github_sync';
  name: string;
  status: RealComponentStatus;
  detail: string;
  billingNote?: string;
  checkedAt: string;
}

export interface CloudflareEnvSummary {
  accountId: string;
  workerName: string;
  workerUrl: string | null;
  mcpServerUrl: string | null;
  kvNamespaceId: string | null;
  d1DatabaseId: string | null;
  r2Bucket: string | null;
  aiGatewayUrl: string | null;
  githubRepository: string;
  githubBranch: string;
  secretsPresence: {
    CLOUDFLARE_API_TOKEN: boolean;
    CLOUDFLARE_TUNNEL_TOKEN: boolean;
    CF_ACCESS_CLIENT_ID: boolean;
    CF_ACCESS_CLIENT_SECRET: boolean;
    MCP_AUTH_TOKEN: boolean;
    BACKEND_AUTH_TOKEN: boolean;
    GITHUB_TOKEN: boolean;
  };
  ephemeralAppTokenFingerprints: {
    backendAuthToken: string;
    mcpAuthToken: string;
    usingEphemeralBackendToken: boolean;
    usingEphemeralMcpToken: boolean;
  };
}

export interface CloudflareLocalVmRuntimeStatus {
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
  healthOk: boolean;
  mcpHandshakeOk: boolean;
  mcpToolsCount: number;
  mcpTools: string[];
  bindings: Record<string, boolean> | null;
  workerdGvisorNote: string;
}

export interface CloudflareLiveReport {
  checkedAt: string;
  accountId: string;
  workerName: string;
  workerUrl: string | null;
  mcpEndpoint: string | null;
  apiReachable: boolean;
  tokenVerified: boolean;
  mcpHandshakeOk: boolean;
  mcpToolsCount: number;
  mcpTools: string[];
  workerHealthBindings: Record<string, boolean> | null;
  components: CloudflareComponentProbe[];
  missingSecrets: string[];
  missingPermissionsOrBilling: string[];
  envSummary: CloudflareEnvSummary;
  localVmRuntime?: CloudflareLocalVmRuntimeStatus;
}

function sha256Fingerprint(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 12);
}

function isPrivateOrMetadataHost(host: string): boolean {
  const h = host.toLowerCase();
  if (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '::1' ||
    h === '[::1]' ||
    h === '0.0.0.0' ||
    h === '169.254.169.254' ||
    h.startsWith('10.') ||
    h.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(h) ||
    h.endsWith('.internal') ||
    h.endsWith('.local')
  ) {
    return true;
  }
  return false;
}

export function validateConfiguredRemoteUrl(
  rawUrl: string | undefined,
  options?: { allowedHosts?: string[]; allowLocalDevLoopback?: boolean }
): { ok: true; url: URL } | { ok: false; reason: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'Adres URL nie jest skonfigurowany.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Nieprawidłowy format adresu URL.' };
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return { ok: false, reason: 'URL nie może zawierać poświadczeń.' };
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === '127.0.0.1' || host === 'localhost';
  if (options?.allowLocalDevLoopback && isLoopback && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
    return { ok: true, url: parsed };
  }

  if (parsed.protocol !== 'https:' || (parsed.port && parsed.port !== '443')) {
    return { ok: false, reason: 'Wymagany szyfrowany protokół HTTPS.' };
  }

  if (isPrivateOrMetadataHost(host)) {
    return { ok: false, reason: 'Zablokowano prywatny lub wewnętrzny adres sieciowy (ochrona przed SSRF).' };
  }

  if (options?.allowedHosts && options.allowedHosts.length > 0 && !options.allowedHosts.includes(host)) {
    return { ok: false, reason: `Host ${host} spoza listy dozwolonych domen.` };
  }

  return { ok: true, url: parsed };
}

function readNormalizedEnv(key: string): string {
  const raw = (process.env[key] || '').trim();
  if (!raw) return '';
  const prefix = `${key}=`;
  const withoutPrefix = raw.startsWith(prefix) ? raw.slice(prefix.length).trim() : raw;
  return withoutPrefix.replace(/^Bearer\s+/i, '').trim();
}

function normalizeAccountId(raw: string): string {
  const match = raw.match(/[a-f0-9]{32}/i);
  return match ? match[0].toLowerCase() : DEFAULT_CLOUDFLARE_ACCOUNT_ID;
}

function resolveIndependentWorkerName(rawName: string): string {
  const cleaned = rawName.trim();
  // Never reuse or overwrite shared/unrelated platform workers on the same Cloudflare account
  if (!cleaned || cleaned === 'aistudio-new-backend' || !/^[a-z0-9-]+$/i.test(cleaned)) {
    return DEFAULT_CLOUDFLARE_WORKER_NAME;
  }
  return cleaned;
}

export class ShipCloudflareBridge {
  private readonly ephemeralBackendToken = crypto.randomBytes(32).toString('base64url');
  private readonly ephemeralMcpToken = crypto.randomBytes(32).toString('base64url');
  private lastReport: CloudflareLiveReport | null = null;

  public getRuntimeBackendToken(local = false): { token: string; ephemeral: boolean } {
    const envTok = (!local ? readNormalizedEnv('CF_EDGE_BACKEND_TOKEN') : '') || readNormalizedEnv('BACKEND_AUTH_TOKEN');
    return envTok
      ? { token: envTok, ephemeral: false }
      : { token: this.ephemeralBackendToken, ephemeral: true };
  }

  public getRuntimeMcpToken(local = false): { token: string; ephemeral: boolean } {
    const envTok = (!local ? readNormalizedEnv('CF_EDGE_MCP_TOKEN') : '') || readNormalizedEnv('MCP_AUTH_TOKEN');
    if (envTok) return { token: envTok, ephemeral: false };
    return { token: this.ephemeralMcpToken, ephemeral: true };
  }

  public getEnvSummary(): CloudflareEnvSummary {
    const accountId = normalizeAccountId(readNormalizedEnv('CLOUDFLARE_ACCOUNT_ID'));
    const workerName = resolveIndependentWorkerName(readNormalizedEnv('CLOUDFLARE_WORKER_NAME'));
    const workerUrl = readNormalizedEnv('CLOUDFLARE_WORKER_URL') || null;
    const explicitMcp = readNormalizedEnv('MCP_SERVER_URL') || null;
    const mcpServerUrl = explicitMcp || (workerUrl ? `${workerUrl.replace(/\/+$/, '')}/mcp` : null);
    const backend = this.getRuntimeBackendToken();
    const mcp = this.getRuntimeMcpToken();

    return {
      accountId,
      workerName,
      workerUrl,
      mcpServerUrl,
      kvNamespaceId: readNormalizedEnv('CLOUDFLARE_KV_NAMESPACE_ID') || null,
      d1DatabaseId: readNormalizedEnv('CLOUDFLARE_D1_DATABASE_ID') || null,
      r2Bucket: readNormalizedEnv('CLOUDFLARE_R2_BUCKET') || null,
      aiGatewayUrl: readNormalizedEnv('CF_AI_GATEWAY_URL') || null,
      githubRepository: readNormalizedEnv('GITHUB_REPOSITORY') || 'u6930438163-code/2809',
      githubBranch: readNormalizedEnv('GITHUB_BRANCH') || 'main',
      secretsPresence: {
        CLOUDFLARE_API_TOKEN: Boolean(readNormalizedEnv('CLOUDFLARE_API_TOKEN')),
        CLOUDFLARE_TUNNEL_TOKEN: Boolean(readNormalizedEnv('CLOUDFLARE_TUNNEL_TOKEN')),
        CF_ACCESS_CLIENT_ID: Boolean(readNormalizedEnv('CF_ACCESS_CLIENT_ID')),
        CF_ACCESS_CLIENT_SECRET: Boolean(readNormalizedEnv('CF_ACCESS_CLIENT_SECRET')),
        MCP_AUTH_TOKEN: Boolean(readNormalizedEnv('CF_EDGE_MCP_TOKEN') || readNormalizedEnv('MCP_AUTH_TOKEN')),
        BACKEND_AUTH_TOKEN: Boolean(readNormalizedEnv('CF_EDGE_BACKEND_TOKEN') || readNormalizedEnv('BACKEND_AUTH_TOKEN')),
        GITHUB_TOKEN: Boolean(readNormalizedEnv('GITHUB_TOKEN')),
      },
      ephemeralAppTokenFingerprints: {
        backendAuthToken: sha256Fingerprint(backend.token),
        mcpAuthToken: sha256Fingerprint(mcp.token),
        usingEphemeralBackendToken: backend.ephemeral,
        usingEphemeralMcpToken: mcp.ephemeral,
      },
    };
  }

  public getMissingSecretsList(summary: CloudflareEnvSummary = this.getEnvSummary()): string[] {
    const missing: string[] = [];
    if (!summary.secretsPresence.CLOUDFLARE_API_TOKEN) missing.push('CLOUDFLARE_API_TOKEN');
    if (!summary.workerUrl) missing.push('CLOUDFLARE_WORKER_URL');
    if (!summary.kvNamespaceId) missing.push('CLOUDFLARE_KV_NAMESPACE_ID');
    if (!summary.d1DatabaseId) missing.push('CLOUDFLARE_D1_DATABASE_ID');
    if (!summary.secretsPresence.BACKEND_AUTH_TOKEN) missing.push('BACKEND_AUTH_TOKEN');
    if (!summary.secretsPresence.MCP_AUTH_TOKEN) missing.push('MCP_AUTH_TOKEN');
    if (!summary.secretsPresence.CLOUDFLARE_TUNNEL_TOKEN) missing.push('CLOUDFLARE_TUNNEL_TOKEN (opcjonalnie dla Debian 12 Linux host)');
    if (!summary.secretsPresence.CF_ACCESS_CLIENT_ID || !summary.secretsPresence.CF_ACCESS_CLIENT_SECRET) {
      missing.push('CF_ACCESS_CLIENT_ID / CF_ACCESS_CLIENT_SECRET (opcjonalnie dla Zero Trust)');
    }
    if (!summary.secretsPresence.GITHUB_TOKEN) missing.push('GITHUB_TOKEN (dla dwukierunkowej synchronizacji GitHub)');
    return missing;
  }

  public getLastReport(): CloudflareLiveReport | null {
    return this.lastReport;
  }

  private buildLocalSnapshotFromHost(): CloudflareLocalVmRuntimeStatus | undefined {
    const localHost = getActiveLocalCfHost();
    if (!localHost) return undefined;
    const m = localHost.getMetrics();
    return {
      ...m,
      healthOk: m.active,
      mcpHandshakeOk: this.lastReport?.localVmRuntime?.mcpHandshakeOk ?? false,
      mcpToolsCount: this.lastReport?.localVmRuntime?.mcpToolsCount ?? 0,
      mcpTools: this.lastReport?.localVmRuntime?.mcpTools ?? [],
      bindings: this.lastReport?.localVmRuntime?.bindings ?? {
        kv: m.active,
        d1: m.active,
        durableObject: m.active,
        r2: false,
        queue: false,
      },
    };
  }

  public getSnapshotReport(): CloudflareLiveReport {
    if (this.lastReport) {
      const freshLocal = this.buildLocalSnapshotFromHost();
      return freshLocal ? { ...this.lastReport, localVmRuntime: freshLocal } : this.lastReport;
    }
    const summary = this.getEnvSummary();
    const checkedAt = new Date().toISOString();
    const syncWorkflowExists = fs.existsSync(path.join(process.cwd(), '.github', 'workflows', 'cloudflare-sync.yml'));
    const syncScriptExists = fs.existsSync(path.join(process.cwd(), 'scripts', 'sync-2809.mjs'));
    const localVmRuntime = this.buildLocalSnapshotFromHost();

    return {
      checkedAt,
      accountId: summary.accountId,
      workerName: summary.workerName,
      workerUrl: summary.workerUrl,
      mcpEndpoint: summary.mcpServerUrl,
      apiReachable: false,
      tokenVerified: false,
      mcpHandshakeOk: false,
      mcpToolsCount: 0,
      mcpTools: [],
      workerHealthBindings: null,
      components: [
        {
          id: 'api_token',
          name: 'Cloudflare API v4 & Account Token',
          status: summary.secretsPresence.CLOUDFLARE_API_TOKEN ? 'CONFIGURED_READY' : 'UNCONFIGURED',
          detail: summary.secretsPresence.CLOUDFLARE_API_TOKEN
            ? 'Token obecny w środowisku — kliknij "Zweryfikuj połączenia", aby potwierdzić przez /user/tokens/verify.'
            : 'Brak CLOUDFLARE_API_TOKEN w zmiennych środowiskowych serwera.',
          checkedAt,
        },
        {
          id: 'worker',
          name: `Cloudflare Worker (${summary.workerName})`,
          status: summary.workerUrl ? 'CONFIGURED_READY' : 'UNCONFIGURED',
          detail: summary.workerUrl
            ? `URL skonfigurowany: ${summary.workerUrl} (oczekuje na weryfikację HTTP).`
            : 'Brak CLOUDFLARE_WORKER_URL (Worker nieopublikowany lub URL niepodany).',
          checkedAt,
        },
        {
          id: 'kv',
          name: 'Workers KV (konfiguracja i pamięć pomocnicza)',
          status: summary.kvNamespaceId ? 'CONFIGURED_READY' : 'UNCONFIGURED',
          detail: summary.kvNamespaceId
            ? `Namespace ID ${summary.kvNamespaceId} skonfigurowane.`
            : 'Brak CLOUDFLARE_KV_NAMESPACE_ID.',
          checkedAt,
        },
        {
          id: 'd1',
          name: 'D1 Database (trwała pamięć i historia SQL)',
          status: summary.d1DatabaseId ? 'CONFIGURED_READY' : 'UNCONFIGURED',
          detail: summary.d1DatabaseId
            ? `Baza D1 ${summary.d1DatabaseId} skonfigurowana (schemat migrations/0001_init.sql).`
            : 'Brak CLOUDFLARE_D1_DATABASE_ID.',
          checkedAt,
        },
        {
          id: 'durable_objects',
          name: 'Durable Objects (ShipAgentCoordinatorDO)',
          status: 'CONFIGURED_READY',
          detail: 'Klasa ShipAgentCoordinatorDO zdefiniowana w worker/durableObject.ts (oczekuje na deploy Workera).',
          checkedAt,
        },
        {
          id: 'websocket',
          name: 'WebSocket (dwukierunkowy kanał Edge / DO)',
          status: 'CONFIGURED_READY',
          detail: 'Lokalny WebSocket /ws działa na serwerze 2809; Edge WebSocket /ws gotowy w Workerze.',
          checkedAt,
        },
        {
          id: 'mcp',
          name: 'MCP Streamable HTTP (/mcp)',
          status: summary.mcpServerUrl ? 'CONFIGURED_READY' : 'UNCONFIGURED',
          detail: summary.mcpServerUrl
            ? `Endpoint ${summary.mcpServerUrl} skonfigurowany (oczekuje na weryfikację handshake).`
            : 'Brak MCP_SERVER_URL / CLOUDFLARE_WORKER_URL.',
          checkedAt,
        },
        {
          id: 'r2',
          name: 'R2 Storage (pliki i załączniki)',
          status: 'UNAVAILABLE_PAID_OR_UNPROVISIONED',
          detail: 'Niedostępne — usługa R2 wymaga włączenia billingu na koncie Cloudflare; nieaktywowana bez zgody użytkownika.',
          billingNote: 'Wymaga aktywnego billingu R2.',
          checkedAt,
        },
        {
          id: 'queues_workflows',
          name: 'Queues i Workflows (zadania asynchroniczne)',
          status: 'UNAVAILABLE_PAID_OR_UNPROVISIONED',
          detail: 'Niedostępne — Queues i Workflows wymagają planu Workers Paid; zadania zapisywane w D1.',
          billingNote: 'Wymaga planu Workers Paid ($5/mies.).',
          checkedAt,
        },
        {
          id: 'tunnel',
          name: 'Cloudflare Tunnel (połączenie z hostem Debian 12)',
          status: summary.secretsPresence.CLOUDFLARE_TUNNEL_TOKEN ? 'CONFIGURED_READY' : 'UNCONFIGURED',
          detail: summary.secretsPresence.CLOUDFLARE_TUNNEL_TOKEN
            ? 'Token tunelu skonfigurowany (cloudflared).'
            : 'Brak CLOUDFLARE_TUNNEL_TOKEN — szablon w infra/cloudflared-config.example.yml.',
          checkedAt,
        },
        {
          id: 'cron',
          name: 'Cron Triggers (*/15 * * * *)',
          status: 'CONFIGURED_READY',
          detail: 'Handler scheduled() i harmonogram */15 * * * * zdefiniowane w worker/index.ts + wrangler.jsonc.',
          checkedAt,
        },
        {
          id: 'ai_gateway',
          name: 'AI Gateway (opcjonalna diagnostyka)',
          status: summary.aiGatewayUrl ? 'CONFIGURED_READY' : 'UNCONFIGURED',
          detail: summary.aiGatewayUrl
            ? `Endpoint diagnostyczny ${summary.aiGatewayUrl} (istniejący silnik SI zachowany).`
            : 'Nie skonfigurowano (opcjonalne) — jedyny silnik GPT-OSS 20B (vLLM / Workers AI) pozostaje bez zmian.',
          checkedAt,
        },
        {
          id: 'workers_logs',
          name: 'Workers Logs (telemetria i diagnostyka)',
          status: 'CONFIGURED_READY',
          detail: 'Włączono observability.logs.enabled = true w wrangler.jsonc.',
          checkedAt,
        },
        {
          id: 'github_sync',
          name: 'Synchronizacja AI Studio ↔ GitHub ↔ Cloudflare',
          status:
            syncWorkflowExists && syncScriptExists && summary.secretsPresence.GITHUB_TOKEN
              ? 'CONFIGURED_READY'
              : 'UNCONFIGURED',
          detail: `Workflow cloudflare-sync.yml (${syncWorkflowExists ? 'OK' : 'BRAK'}), sync-2809.mjs (${syncScriptExists ? 'OK' : 'BRAK'}), GITHUB_TOKEN (${summary.secretsPresence.GITHUB_TOKEN ? 'USTAWIONY' : 'BRAK'}).`,
          checkedAt,
        },
      ],
      missingSecrets: this.getMissingSecretsList(summary),
      missingPermissionsOrBilling: [
        ...(!summary.secretsPresence.CLOUDFLARE_API_TOKEN
          ? ['Brak CLOUDFLARE_API_TOKEN — brak zdalnej autoryzacji do konta Cloudflare']
          : []),
        'R2 Storage (wymaga włączenia billingu w Cloudflare — nieaktywowane bez zgody)',
        'Queues i Workflows (wymagają planu Workers Paid — nieaktywowane bez zgody)',
      ],
      envSummary: summary,
      ...(localVmRuntime ? { localVmRuntime } : {}),
    };
  }

  private buildAccessHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = { ...(extra || {}) };
    const id = readNormalizedEnv('CF_ACCESS_CLIENT_ID');
    const sec = readNormalizedEnv('CF_ACCESS_CLIENT_SECRET');
    if (id && sec) {
      headers['CF-Access-Client-Id'] = id;
      headers['CF-Access-Client-Secret'] = sec;
    }
    return headers;
  }

  public async probeEcosystem(options?: {
    fetchImpl?: typeof fetch;
    allowLocalDevLoopback?: boolean;
  }): Promise<CloudflareLiveReport> {
    const reqFetch = options?.fetchImpl ?? fetch;
    const summary = this.getEnvSummary();
    const checkedAt = new Date().toISOString();
    const apiToken = readNormalizedEnv('CLOUDFLARE_API_TOKEN');

    let apiReachable = false;
    let tokenVerified = false;
    let tokenDetail = 'Brak CLOUDFLARE_API_TOKEN w zmiennych środowiskowych serwera.';
    let workerDeployedOnCf: boolean | null = null;
    let kvExistsOnCf: boolean | null = null;
    let d1ExistsOnCf: boolean | null = null;
    let r2AvailableOnCf = false;
    let queuesAvailableOnCf = false;
    let tunnelCountOnCf: number | null = null;
    const missingPermissionsOrBilling: string[] = [];

    // 1. Real Cloudflare v4 API verification (never faked)
    if (apiToken) {
      try {
        const verifyRes = await reqFetch(`${CLOUDFLARE_API_BASE}/user/tokens/verify`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${apiToken}` },
          redirect: 'error',
          signal: AbortSignal.timeout(7000),
        });
        apiReachable = true;
        const verifyJson = (await verifyRes.json().catch(() => null)) as {
          success?: boolean;
          result?: { status?: string };
          errors?: Array<{ message?: string }>;
        } | null;

        if (verifyRes.ok && verifyJson?.success && verifyJson.result?.status === 'active') {
          tokenVerified = true;
          tokenDetail = 'Token Cloudflare API zweryfikowany jako aktywny przez /client/v4/user/tokens/verify.';

          // Query account-scoped resources safely (read-only) when accountId is configured
          if (!summary.accountId) {
            missingPermissionsOrBilling.push('Brak CLOUDFLARE_ACCOUNT_ID — pominięto odczyt zasobów konta Cloudflare');
          }
          const headers = { Authorization: `Bearer ${apiToken}` };
          const baseAcct = summary.accountId
            ? `${CLOUDFLARE_API_BASE}/accounts/${encodeURIComponent(summary.accountId)}`
            : null;

          const [workerRes, kvRes, d1Res, r2Res, queueRes, tunnelRes] = baseAcct
            ? await Promise.all([
                reqFetch(`${baseAcct}/workers/scripts/${encodeURIComponent(summary.workerName)}`, {
                  headers,
                  redirect: 'error',
                  signal: AbortSignal.timeout(6000),
                }).catch(() => null),
                reqFetch(`${baseAcct}/storage/kv/namespaces?per_page=50`, {
                  headers,
                  redirect: 'error',
                  signal: AbortSignal.timeout(6000),
                }).catch(() => null),
                reqFetch(`${baseAcct}/d1/database?per_page=50`, {
                  headers,
                  redirect: 'error',
                  signal: AbortSignal.timeout(6000),
                }).catch(() => null),
                reqFetch(`${baseAcct}/r2/buckets`, {
                  headers,
                  redirect: 'error',
                  signal: AbortSignal.timeout(6000),
                }).catch(() => null),
                reqFetch(`${baseAcct}/queues`, {
                  headers,
                  redirect: 'error',
                  signal: AbortSignal.timeout(6000),
                }).catch(() => null),
                reqFetch(`${baseAcct}/cfd_tunnel?is_deleted=false`, {
                  headers,
                  redirect: 'error',
                  signal: AbortSignal.timeout(6000),
                }).catch(() => null),
              ])
            : [null, null, null, null, null, null];

          if (workerRes) workerDeployedOnCf = workerRes.ok;
          if (kvRes?.ok) {
            const kvJson = (await kvRes.json().catch(() => null)) as { result?: Array<{ id?: string; title?: string }> } | null;
            kvExistsOnCf = Boolean(
              kvJson?.result?.some((ns) => ns.id === summary.kvNamespaceId || ns.title === 'ship-2809-kv')
            );
          } else if (kvRes) {
            missingPermissionsOrBilling.push(`Workers KV API HTTP ${kvRes.status}`);
          }

          if (d1Res?.ok) {
            const d1Json = (await d1Res.json().catch(() => null)) as { result?: Array<{ uuid?: string; name?: string }> } | null;
            d1ExistsOnCf = Boolean(
              d1Json?.result?.some((db) => db.uuid === summary.d1DatabaseId || db.name === 'ship-2809-db')
            );
          } else if (d1Res) {
            missingPermissionsOrBilling.push(`D1 API HTTP ${d1Res.status}`);
          }

          if (r2Res) {
            r2AvailableOnCf = r2Res.ok;
            if (!r2Res.ok) {
              missingPermissionsOrBilling.push(
                `R2 Storage niedostępne (HTTP ${r2Res.status} — wymaga aktywnego billingu R2 w panelu Cloudflare)`
              );
            }
          }
          if (queueRes) {
            queuesAvailableOnCf = queueRes.ok;
            if (!queueRes.ok) {
              missingPermissionsOrBilling.push(
                `Queues / Workflows niedostępne (HTTP ${queueRes.status} — wymaga planu Workers Paid)`
              );
            }
          }
          if (tunnelRes?.ok) {
            const tJson = (await tunnelRes.json().catch(() => null)) as { result?: unknown[] } | null;
            tunnelCountOnCf = Array.isArray(tJson?.result) ? tJson.result.length : 0;
          }
        } else {
          tokenDetail = `Odrzucono token Cloudflare API (HTTP ${verifyRes.status}${verifyJson?.errors?.[0]?.message ? `: ${verifyJson.errors[0].message}` : ''}).`;
          missingPermissionsOrBilling.push('CLOUDFLARE_API_TOKEN nieaktywny lub nieprawidłowy');
        }
      } catch (err) {
        tokenDetail = `Błąd połączenia z api.cloudflare.com: ${err instanceof Error ? err.message : String(err)}`;
      }
    } else {
      missingPermissionsOrBilling.push('Brak CLOUDFLARE_API_TOKEN — brak zdalnej autoryzacji do konta Cloudflare');
      missingPermissionsOrBilling.push('R2 Storage (wymaga włączenia billingu w Cloudflare — nieaktywowane bez zgody)');
      missingPermissionsOrBilling.push('Queues i Workflows (wymagają planu Workers Paid — nieaktywowane bez zgody)');
    }

    // 2. Real Worker HTTP health & bindings probe
    let workerHealthBindings: Record<string, boolean> | null = null;
    let workerReachable = false;
    let workerProbeDetail = 'Brak CLOUDFLARE_WORKER_URL (Worker nieopublikowany lub URL niepodany).';

    if (summary.workerUrl) {
      const validUrl = validateConfiguredRemoteUrl(summary.workerUrl, {
        allowLocalDevLoopback: options?.allowLocalDevLoopback,
      });
      if (!validUrl.ok) {
        workerProbeDetail = `Odrzucono CLOUDFLARE_WORKER_URL: ${validUrl.reason}`;
      } else {
        try {
          const healthUrl = new URL('/api/cf/health', validUrl.url).toString();
          const hRes = await reqFetch(healthUrl, {
            method: 'GET',
            headers: this.buildAccessHeaders(),
            redirect: 'error',
            signal: AbortSignal.timeout(6000),
          });
          if (hRes.ok) {
            const hJson = (await hRes.json().catch(() => null)) as {
              ok?: boolean;
              bindings?: Record<string, boolean>;
            } | null;
            if (hJson?.ok) {
              workerReachable = true;
              workerHealthBindings = hJson.bindings ?? null;
              workerProbeDetail = `Worker odpowiedział HTTP ${hRes.status} (${healthUrl}).`;
            } else {
              workerProbeDetail = `Worker zwrócił nieoczekiwaną odpowiedź HTTP ${hRes.status}.`;
            }
          } else {
            workerProbeDetail = `Worker zwrócił HTTP ${hRes.status} na ${healthUrl}.`;
          }
        } catch (err) {
          workerProbeDetail = `Nie można połączyć z Workerem: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
    }

    // 3. Real MCP Streamable HTTP probe (initialize + tools/list)
    let mcpHandshakeOk = false;
    let mcpTools: string[] = [];
    let mcpDetail = 'Brak MCP_SERVER_URL / CLOUDFLARE_WORKER_URL.';

    if (summary.mcpServerUrl) {
      const validMcp = validateConfiguredRemoteUrl(summary.mcpServerUrl, {
        allowLocalDevLoopback: options?.allowLocalDevLoopback,
      });
      if (!validMcp.ok) {
        mcpDetail = `Odrzucono MCP_SERVER_URL: ${validMcp.reason}`;
      } else {
        try {
          const mcpTok = this.getRuntimeMcpToken();
          const baseHeaders = this.buildAccessHeaders({
            'Content-Type': 'application/json',
            Authorization: `Bearer ${mcpTok.token}`,
          });

          const initRes = await reqFetch(validMcp.url.toString(), {
            method: 'POST',
            headers: baseHeaders,
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'initialize',
              params: {
                protocolVersion: '2025-03-26',
                clientInfo: { name: 'ship-2809-bridge', version: '1.0.0' },
                capabilities: {},
              },
            }),
            redirect: 'error',
            signal: AbortSignal.timeout(7000),
          });

          if (initRes.ok) {
            const sessionId = initRes.headers.get('mcp-session-id') || '';
            const listHeaders = {
              ...baseHeaders,
              ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
            };
            const listRes = await reqFetch(validMcp.url.toString(), {
              method: 'POST',
              headers: listHeaders,
              body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
              redirect: 'error',
              signal: AbortSignal.timeout(7000),
            });
            const listJson = (await listRes.json().catch(() => null)) as {
              result?: { tools?: Array<{ name?: string }> };
            } | null;

            if (listRes.ok && Array.isArray(listJson?.result?.tools)) {
              mcpHandshakeOk = true;
              mcpTools = listJson.result.tools.map((t) => String(t.name || '')).filter(Boolean);
              mcpDetail = `MCP Streamable HTTP aktywny (${mcpTools.length} narzędzi, sesja ${sessionId || 'stateless'}).`;
            } else {
              mcpDetail = `MCP initialize OK, ale tools/list zwróciło HTTP ${listRes.status}.`;
            }
          } else {
            mcpDetail = `MCP endpoint odpowiedział HTTP ${initRes.status} (${mcpTok.ephemeral ? 'użyto lokalnego efemerycznego tokenu — ustaw MCP_AUTH_TOKEN na Workerze' : 'sprawdź MCP_AUTH_TOKEN'}).`;
          }
        } catch (err) {
          mcpDetail = `Błąd połączenia MCP: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
    }

    const syncWorkflowExists = fs.existsSync(path.join(process.cwd(), '.github', 'workflows', 'cloudflare-sync.yml'));
    const syncScriptExists = fs.existsSync(path.join(process.cwd(), 'scripts', 'sync-2809.mjs'));

    const githubProbe = summary.secretsPresence.GITHUB_TOKEN
      ? await verifyGitHubToken(reqFetch)
      : null;

    if (githubProbe && !githubProbe.ok) {
      missingPermissionsOrBilling.push(`GitHub API: ${githubProbe.detail}`);
    }

    const components: CloudflareComponentProbe[] = [
      {
        id: 'api_token',
        name: 'Cloudflare API v4 & Account Token',
        status: tokenVerified ? 'CONNECTED' : apiToken ? 'AUTH_ERROR' : 'UNCONFIGURED',
        detail: tokenDetail,
        checkedAt,
      },
      {
        id: 'worker',
        name: `Cloudflare Worker (${summary.workerName})`,
        status: workerReachable
          ? 'CONNECTED'
          : summary.workerUrl
            ? 'UNREACHABLE'
            : workerDeployedOnCf
              ? 'CONFIGURED_READY'
              : 'UNCONFIGURED',
        detail: workerProbeDetail,
        checkedAt,
      },
      {
        id: 'kv',
        name: 'Workers KV (konfiguracja i pamięć pomocnicza)',
        status: workerHealthBindings?.kv
          ? 'CONNECTED'
          : kvExistsOnCf || summary.kvNamespaceId
            ? 'CONFIGURED_READY'
            : 'UNCONFIGURED',
        detail: workerHealthBindings?.kv
          ? 'Powiązanie SHIP_KV aktywne i zweryfikowane przez Worker.'
          : summary.kvNamespaceId
            ? `Namespace ID ${summary.kvNamespaceId} skonfigurowane (oczekuje wdrożenia).`
            : 'Brak CLOUDFLARE_KV_NAMESPACE_ID — uruchom provision-cloudflare.mjs po ustawieniu tokenu.',
        checkedAt,
      },
      {
        id: 'd1',
        name: 'D1 Database (trwała pamięć i historia SQL)',
        status: workerHealthBindings?.d1
          ? 'CONNECTED'
          : d1ExistsOnCf || summary.d1DatabaseId
            ? 'CONFIGURED_READY'
            : 'UNCONFIGURED',
        detail: workerHealthBindings?.d1
          ? 'Powiązanie SHIP_DB aktywne i zweryfikowane przez Worker.'
          : summary.d1DatabaseId
            ? `Baza D1 ${summary.d1DatabaseId} skonfigurowana (schemat migrations/0001_init.sql).`
            : 'Brak CLOUDFLARE_D1_DATABASE_ID — uruchom provision-cloudflare.mjs po ustawieniu tokenu.',
        checkedAt,
      },
      {
        id: 'durable_objects',
        name: 'Durable Objects (ShipAgentCoordinatorDO)',
        status: workerHealthBindings?.durableObject ? 'CONNECTED' : 'CONFIGURED_READY',
        detail: workerHealthBindings?.durableObject
          ? 'Klasa ShipAgentCoordinatorDO powiązana i aktywna na Workerze.'
          : 'Klasa ShipAgentCoordinatorDO gotowa w worker/durableObject.ts i wrangler.jsonc (oczekuje na deploy).',
        checkedAt,
      },
      {
        id: 'websocket',
        name: 'WebSocket (dwukierunkowy kanał Edge / DO)',
        status: workerHealthBindings?.durableObject ? 'CONNECTED' : 'CONFIGURED_READY',
        detail: workerHealthBindings?.durableObject
          ? 'Hibernated WebSocket /ws aktywny przez Durable Object.'
          : 'Lokalny WebSocket /ws działa na serwerze 2809; Edge WebSocket /ws gotowy w Workerze.',
        checkedAt,
      },
      {
        id: 'mcp',
        name: 'MCP Streamable HTTP (/mcp)',
        status: mcpHandshakeOk ? 'CONNECTED' : summary.mcpServerUrl ? 'AUTH_ERROR' : 'UNCONFIGURED',
        detail: mcpDetail,
        checkedAt,
      },
      {
        id: 'r2',
        name: 'R2 Storage (pliki i załączniki)',
        status: workerHealthBindings?.r2 || r2AvailableOnCf ? 'CONNECTED' : 'UNAVAILABLE_PAID_OR_UNPROVISIONED',
        detail:
          workerHealthBindings?.r2
            ? `Bucket R2 (${summary.r2Bucket || 'SHIP_R2'}) aktywny.`
            : 'Niedostępne — usługa R2 wymaga włączenia billingu na koncie Cloudflare; nieaktywowana bez zgody użytkownika.',
        billingNote: 'Wymaga aktywnego billingu R2 (Free tier 10 GB po akceptacji warunków płatności w Cloudflare).',
        checkedAt,
      },
      {
        id: 'queues_workflows',
        name: 'Queues i Workflows (zadania asynchroniczne)',
        status:
          workerHealthBindings?.queue || queuesAvailableOnCf
            ? 'CONNECTED'
            : 'UNAVAILABLE_PAID_OR_UNPROVISIONED',
        detail: workerHealthBindings?.queue
          ? 'Kolejka Cloudflare Queues aktywna.'
          : 'Niedostępne — Cloudflare Queues i Workflows wymagają planu Workers Paid; zadania zapisywane są bezpiecznie w D1.',
        billingNote: 'Wymaga planu Workers Paid ($5/mies.) — nieaktywowane bez zgody użytkownika.',
        checkedAt,
      },
      {
        id: 'tunnel',
        name: 'Cloudflare Tunnel (połączenie z hostem Debian 12)',
        status: summary.secretsPresence.CLOUDFLARE_TUNNEL_TOKEN
          ? 'CONFIGURED_READY'
          : tunnelCountOnCf && tunnelCountOnCf > 0
            ? 'CONFIGURED_READY'
            : 'UNCONFIGURED',
        detail: summary.secretsPresence.CLOUDFLARE_TUNNEL_TOKEN
          ? 'Token tunelu skonfigurowany w środowisku (gotowy dla cloudflared / infra/cloudflared-config.example.yml).'
          : 'Brak CLOUDFLARE_TUNNEL_TOKEN — szablon gotowy w infra/cloudflared-config.example.yml.',
        checkedAt,
      },
      {
        id: 'cron',
        name: 'Cron Triggers (*/15 * * * *)',
        status: workerReachable ? 'CONNECTED' : 'CONFIGURED_READY',
        detail: workerReachable
          ? 'Harmonogram */15 * * * * aktywny na wdrożonym Workerze.'
          : 'Handler scheduled() i harmonogram */15 * * * * zdefiniowane w worker/index.ts + wrangler.jsonc.',
        checkedAt,
      },
      {
        id: 'ai_gateway',
        name: 'AI Gateway (opcjonalna diagnostyka)',
        status: summary.aiGatewayUrl ? 'CONFIGURED_READY' : 'UNCONFIGURED',
        detail: summary.aiGatewayUrl
          ? `Skonfigurowano opcjonalny endpoint diagnostyczny ${summary.aiGatewayUrl} (istniejący silnik SI zachowany bez zmian).`
          : 'Nie skonfigurowano (opcjonalne) — jedyny silnik czatu GPT-OSS 20B (vLLM / Cloudflare Workers AI) pozostaje bez zmian.',
        checkedAt,
      },
      {
        id: 'workers_logs',
        name: 'Workers Logs (telemetria i diagnostyka)',
        status: workerReachable ? 'CONNECTED' : 'CONFIGURED_READY',
        detail: 'Włączono observability.logs.enabled = true w wrangler.jsonc + audyt MCP/zdarzeń w D1.',
        checkedAt,
      },
      {
        id: 'github_sync',
        name: 'Synchronizacja AI Studio ↔ GitHub ↔ Cloudflare',
        status: githubProbe
          ? githubProbe.ok
            ? 'CONNECTED'
            : githubProbe.reachable
              ? 'AUTH_ERROR'
              : 'UNREACHABLE'
          : 'UNCONFIGURED',
        detail: githubProbe
          ? `${githubProbe.detail} · Workflow cloudflare-sync.yml (${syncWorkflowExists ? 'OK' : 'BRAK'}), sync-2809.mjs (${syncScriptExists ? 'OK' : 'BRAK'}).`
          : `Brak GITHUB_TOKEN w środowisku serwera · Workflow cloudflare-sync.yml (${syncWorkflowExists ? 'OK' : 'BRAK'}), sync-2809.mjs (${syncScriptExists ? 'OK' : 'BRAK'}).`,
        checkedAt,
      },
    ];

    // 4. Real Local VM Worker Edge Runtime probe (if running on this VM)
    let localVmRuntime: CloudflareLocalVmRuntimeStatus | undefined;
    const localHost = getActiveLocalCfHost();
    if (localHost) {
      const initialMetrics = localHost.getMetrics();
      let localHealthOk = false;
      let localBindings: Record<string, boolean> | null = null;
      let localMcpOk = false;
      let localMcpTools: string[] = [];

      if (initialMetrics.active && initialMetrics.url) {
        try {
          const lhRes = await reqFetch(`${initialMetrics.url}/api/cf/health`, {
            method: 'GET',
            redirect: 'error',
            signal: AbortSignal.timeout(4000),
          });
          if (lhRes.ok) {
            const lhJson = (await lhRes.json().catch(() => null)) as {
              ok?: boolean;
              bindings?: Record<string, boolean>;
            } | null;
            localHealthOk = Boolean(lhJson?.ok);
            localBindings = lhJson?.bindings ?? null;
          }
        } catch {
          // leave false
        }

        if (initialMetrics.mcpEndpoint) {
          try {
            const mcpTok = this.getRuntimeMcpToken(true);
            const lHeaders = this.buildAccessHeaders({
              'Content-Type': 'application/json',
              Authorization: `Bearer ${mcpTok.token}`,
            });
            const lInit = await reqFetch(initialMetrics.mcpEndpoint, {
              method: 'POST',
              headers: lHeaders,
              body: JSON.stringify({
                jsonrpc: '2.0',
                id: 101,
                method: 'initialize',
                params: {
                  protocolVersion: '2025-03-26',
                  clientInfo: { name: 'ship-2809-local-probe', version: '1.0.0' },
                  capabilities: {},
                },
              }),
              redirect: 'error',
              signal: AbortSignal.timeout(4000),
            });
            if (lInit.ok) {
              const sid = lInit.headers.get('mcp-session-id') || '';
              const lList = await reqFetch(initialMetrics.mcpEndpoint, {
                method: 'POST',
                headers: { ...lHeaders, ...(sid ? { 'Mcp-Session-Id': sid } : {}) },
                body: JSON.stringify({ jsonrpc: '2.0', id: 102, method: 'tools/list', params: {} }),
                redirect: 'error',
                signal: AbortSignal.timeout(4000),
              });
              const lJson = (await lList.json().catch(() => null)) as {
                result?: { tools?: Array<{ name?: string }> };
              } | null;
              if (lList.ok && Array.isArray(lJson?.result?.tools)) {
                localMcpOk = true;
                localMcpTools = lJson.result.tools.map((t) => String(t.name || '')).filter(Boolean);
              }
            }
          } catch {
            // leave false
          }
        }
      }

      const freshMetrics = localHost.getMetrics();
      localVmRuntime = {
        ...freshMetrics,
        healthOk: localHealthOk,
        mcpHandshakeOk: localMcpOk,
        mcpToolsCount: localMcpTools.length,
        mcpTools: localMcpTools,
        bindings: localBindings,
      };
    }

    const report: CloudflareLiveReport = {
      checkedAt,
      accountId: summary.accountId,
      workerName: summary.workerName,
      workerUrl: summary.workerUrl,
      mcpEndpoint: summary.mcpServerUrl,
      apiReachable,
      tokenVerified,
      mcpHandshakeOk,
      mcpToolsCount: mcpTools.length,
      mcpTools,
      workerHealthBindings,
      components,
      missingSecrets: this.getMissingSecretsList(summary),
      missingPermissionsOrBilling,
      envSummary: summary,
      ...(localVmRuntime ? { localVmRuntime } : {}),
    };

    this.lastReport = report;
    return report;
  }

  public async invokeMcpTool(
    toolName: string,
    args: Record<string, unknown> = {},
    options?: {
      mcpUrlOverride?: string;
      fetchImpl?: typeof fetch;
      allowLocalDevLoopback?: boolean;
      allowLocalVmFallback?: boolean;
    }
  ): Promise<{ ok: boolean; status: number; data: unknown; error?: string; endpointUsed?: string }> {
    const summary = this.getEnvSummary();
    const localMcpEndpoint = getActiveLocalCfHost()?.getMetrics().mcpEndpoint ?? null;
    const usingLocalVmFallback = Boolean(!options?.mcpUrlOverride && !summary.mcpServerUrl && options?.allowLocalVmFallback !== false && localMcpEndpoint);
    if (options?.mcpUrlOverride && options.mcpUrlOverride !== summary.mcpServerUrl && options.mcpUrlOverride !== localMcpEndpoint) {
      return { ok: false, status: 403, data: null, error: 'MCP URL override must match a verified configured endpoint' };
    }
    const targetRaw = options?.mcpUrlOverride || summary.mcpServerUrl || (usingLocalVmFallback ? localMcpEndpoint : '') || '';
    const valid = validateConfiguredRemoteUrl(targetRaw, {
      allowLocalDevLoopback: Boolean(options?.allowLocalDevLoopback || usingLocalVmFallback),
    });
    if (!valid.ok) {
      return { ok: false, status: 400, data: null, error: valid.reason };
    }

    const reqFetch = options?.fetchImpl ?? fetch;
    const mcpTok = this.getRuntimeMcpToken(usingLocalVmFallback || ['127.0.0.1', 'localhost'].includes(valid.url.hostname));
    try {
      const res = await reqFetch(valid.url.toString(), {
        method: 'POST',
        headers: this.buildAccessHeaders({
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mcpTok.token}`,
        }),
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: {
            name: toolName,
            arguments: args,
          },
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });

      const json = (await res.json().catch(() => null)) as {
        result?: { content?: Array<{ text?: string }>; isError?: boolean };
        error?: { message?: string };
      } | null;

      if (!res.ok || json?.error) {
        return {
          ok: false,
          status: res.status,
          data: json,
          error: json?.error?.message || `MCP HTTP ${res.status}`,
        };
      }

      const rawText = json?.result?.content?.[0]?.text || '';
      let parsed: unknown = rawText;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        // keep plain text
      }

      return {
        ok: !json?.result?.isError,
        status: res.status,
        data: parsed,
        endpointUsed: valid.url.toString(),
      };
    } catch (err) {
      return {
        ok: false,
        status: 502,
        data: null,
        error: err instanceof Error ? err.message : String(err),
        endpointUsed: valid.url.toString(),
      };
    }
  }
}

export const shipCloudflareBridge = new ShipCloudflareBridge();
