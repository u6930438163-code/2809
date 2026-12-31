/** Shared host identities; labels are never accepted as authentication. */
export const AISTUDIO_HOST = 'aistudio-2810' as const;
export const DEBIAN_HOST = 'debian-2810' as const;
export const RELAY_HOSTS = [AISTUDIO_HOST, DEBIAN_HOST] as const;
export type RelayHostId = typeof RELAY_HOSTS[number];
export type RelayProtocol = 'legacy' | 'fenced-v1';
export const RELAY_HOST_HEADER = 'x-system2810-authenticated-relay-host';
export const RELAY_CREDENTIAL_HEADER = 'x-system2810-authenticated-relay-credential';
export const RELAY_LEGACY_HEADER = 'x-system2810-authenticated-relay-legacy';
export function isRelayHost(value: unknown): value is RelayHostId { return value === AISTUDIO_HOST || value === DEBIAN_HOST; }
const agentKeys = ['RELAY_AGENT_TOKEN', 'RELAY_AISTUDIO_AGENT_TOKEN', 'RELAY_DEBIAN_AGENT_TOKEN'] as const;
const reservedKeys = ['OPERATOR_TOKEN','OPERATOR_SETUP_KEY','MCP_AUTH_TOKEN','MCP_WRITE_TOKEN','RELAY_CHATGPT_TOKEN',
  'CF_EDGE_MCP_TOKEN','BACKEND_AUTH_TOKEN','CF_EDGE_BACKEND_TOKEN','ORIGIN_2809_TOKEN', 'CF_ORIGIN_ACCESS_CLIENT_SECRET',
  'GEMINI_API_KEY','VLLM_API_KEY','VLLM_FALLBACK_API_KEY','GPT_OSS_API_KEY','GITHUB_TOKEN','CLOUDFLARE_API_TOKEN',
  'EBON_HAWK_28_MCP_TOKEN','ALEX_1_MCP_TOKEN','GMAIL_REFRESH_TOKEN','GMAIL_CLIENT_SECRET','OPENAI_API_KEY'] as const;
function flag(env: object, key: string): string {
  const value = (env as Record<string, unknown>)[key];
  return typeof value === 'string' ? value.trim() : '';
}
export function rawRelayAgentSecrets(env: object): string[] { return agentKeys.map(key => flag(env, key)).filter(Boolean); }
export function relayReservedSecrets(env: object): string[] { return reservedKeys.map(key => flag(env, key)).filter(Boolean); }
export interface RelayCredential { hostId: RelayHostId; token: string; legacy: boolean; }
/** Internal credential configuration; NEVER serialize this object in an API response. */
export function relayHostConfiguration(env: object) {
  const legacy = flag(env, 'RELAY_AGENT_TOKEN');
  const ai = flag(env, 'RELAY_AISTUDIO_AGENT_TOKEN');
  const debian = flag(env, 'RELAY_DEBIAN_AGENT_TOKEN');
  const primaryRaw = flag(env, 'RELAY_PRIMARY_HOST');
  const primaryHost: RelayHostId | null = !primaryRaw ? AISTUDIO_HOST : isRelayHost(primaryRaw) ? primaryRaw : null;
  const agents = rawRelayAgentSecrets(env);
  const collision = (Boolean(debian) && (debian === legacy || debian === ai)) || agents.some(token => relayReservedSecrets(env).includes(token));
  const error = collision ? 'RELAY_TOKEN_SCOPE_COLLISION' : !primaryHost ? 'RELAY_PRIMARY_HOST_INVALID' : null;
  const credentials: RelayCredential[] = error ? [] : [
    ...(legacy.length >= 32 ? [{ hostId: AISTUDIO_HOST, token: legacy, legacy: true } as const] : []),
    ...(ai.length >= 32 && ai !== legacy ? [{ hostId: AISTUDIO_HOST, token: ai, legacy: false } as const] : []),
    ...(debian.length >= 32 ? [{ hostId: DEBIAN_HOST, token: debian, legacy: false } as const] : []),
  ];
  const eligible = (host: RelayHostId) => !error && (host === AISTUDIO_HOST || primaryHost === DEBIAN_HOST);
  return { primaryHost, credentials, explicitRouting: Boolean(primaryRaw), error, eligible,
    configured: (host: RelayHostId) => credentials.some(c => c.hostId === host) };
}

/** Node side chooses one credential. It must not import or try another host's token. */
export function localRelayIdentity(env: object) {
  const raw = flag(env, 'RELAY_HOST_ID');
  const hostId: RelayHostId | null = !raw ? AISTUDIO_HOST : isRelayHost(raw) ? raw : null;
  const explicit = Boolean(raw);
  const agentToken = hostId === DEBIAN_HOST ? flag(env, 'RELAY_DEBIAN_AGENT_TOKEN') : hostId === AISTUDIO_HOST
    ? (explicit ? flag(env, 'RELAY_AISTUDIO_AGENT_TOKEN') || flag(env, 'RELAY_AGENT_TOKEN') : flag(env, 'RELAY_AGENT_TOKEN')) : '';
  return { hostId, explicit, agentToken };
}
