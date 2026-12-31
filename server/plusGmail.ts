/** Private, read-only Gmail metadata connector. No messages can be sent, modified or deleted. */
const SCOPE = 'https://www.googleapis.com/auth/gmail.metadata';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';

type Options = { env?: NodeJS.ProcessEnv; transport?: typeof fetch };
type GmailConfig = { account: string; clientId: string; clientSecret: string; refreshToken: string };
class GmailFailure extends Error { constructor(readonly code: string) { super(code); } }
function config(env: NodeJS.ProcessEnv): GmailConfig | null {
  const account = env.GMAIL_ACCOUNT?.trim().toLowerCase() || '';
  const clientId = env.GMAIL_CLIENT_ID?.trim() || '';
  const clientSecret = env.GMAIL_CLIENT_SECRET?.trim() || '';
  const refreshToken = env.GMAIL_REFRESH_TOKEN?.trim() || '';
  return env.GMAIL_ENABLED === 'true' && /^[a-z0-9._%+-]+@gmail\.com$/.test(account) &&
    clientId.length > 10 && clientSecret.length > 10 && refreshToken.length > 20
    ? { account, clientId, clientSecret, refreshToken } : null;
}
export function plusGmailConfiguration(env: NodeJS.ProcessEnv = process.env) {
  return { enabled: env.GMAIL_ENABLED === 'true', configured: Boolean(config(env)), scope: 'metadata-read-only', sending: false, connected: false };
}
async function json(transport: typeof fetch, url: string, init: RequestInit) {
  const res = await transport(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new GmailFailure(res.status === 429 ? 'GMAIL_RATE_LIMIT' : res.status === 401 || res.status === 403 ? 'GMAIL_AUTH_REQUIRED' : 'GMAIL_HTTP_ERROR');
  const bytes = await res.text();
  if (bytes.length > 200_000) throw new GmailFailure('GMAIL_RESPONSE_TOO_LARGE');
  try { return JSON.parse(bytes) as Record<string, unknown>; } catch { throw new GmailFailure('GMAIL_INVALID_RESPONSE'); }
}
async function authorized(options: Options) {
  const cfg = config(options.env ?? process.env);
  if (!cfg) throw new GmailFailure('GMAIL_NOT_CONFIGURED');
  const transport = options.transport ?? fetch;
  const tokenResult = await json(transport, TOKEN_ENDPOINT, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: cfg.refreshToken, grant_type: 'refresh_token', scope: SCOPE }),
  });
  const token = tokenResult.access_token;
  if (typeof token !== 'string' || token.length < 16 || token.length > 4096) throw new GmailFailure('GMAIL_INVALID_TOKEN');
  if (typeof tokenResult.scope === 'string' && !tokenResult.scope.split(/\s+/).includes(SCOPE)) throw new GmailFailure('GMAIL_SCOPE_REQUIRED');
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/json' };
  const profile = await json(transport, GMAIL + '/profile', { headers });
  if (typeof profile.emailAddress !== 'string' || profile.emailAddress.toLowerCase() !== cfg.account) throw new GmailFailure('GMAIL_ACCOUNT_MISMATCH');
  return { account: cfg.account, transport, headers };
}
export async function inspectPlusGmail(options: Options = {}, unread = false) {
  try {
    const { account, transport, headers } = await authorized(options);
    if (!unread) return { ok: true, connected: true, account, scope: 'metadata-read-only' };
    const list = await json(transport, GMAIL + '/messages?labelIds=INBOX&labelIds=UNREAD&maxResults=5', { headers });
    const ids = Array.isArray(list.messages) ? list.messages.slice(0, 5).flatMap((m: unknown) => m && typeof m === 'object' && 'id' in m && typeof m.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(m.id) ? [m.id] : []) : [];
    if ('messages' in list && !Array.isArray(list.messages)) throw new GmailFailure('GMAIL_INVALID_RESPONSE');
    const messages = await Promise.all(ids.map(async id => {
      const m = await json(transport, GMAIL + '/messages/' + encodeURIComponent(id) + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date', { headers });
      const payload = m.payload && typeof m.payload === 'object' ? m.payload as { headers?: unknown[] } : {};
      const values: Record<string, string> = {};
      for (const header of Array.isArray(payload.headers) ? payload.headers.slice(0, 40) : []) {
        if (!header || typeof header !== 'object' || !('name' in header) || !('value' in header) || typeof header.name !== 'string' || typeof header.value !== 'string') continue;
        const name = header.name.toLowerCase();
        if (['from', 'subject', 'date'].includes(name)) values[name] = header.value.slice(0, 500);
      }
      return { id, ...values };
    }));
    return { ok: true, account, connected: true, scope: 'metadata-read-only', messages };
  } catch (error) {
    return { ok: false, connected: false, code: error instanceof GmailFailure ? error.code : 'GMAIL_UNAVAILABLE' };
  }
}
