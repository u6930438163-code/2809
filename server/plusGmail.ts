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
  // Names only; never return credential values or even the configured email address.
  const missing: string[] = [];
  if (env.GMAIL_ENABLED !== 'true') missing.push('GMAIL_ENABLED');
  if (!/^[a-z0-9._%+-]+@gmail\.com$/i.test(env.GMAIL_ACCOUNT?.trim() || '')) missing.push('GMAIL_ACCOUNT');
  if ((env.GMAIL_CLIENT_ID?.trim().length || 0) <= 10) missing.push('GMAIL_CLIENT_ID');
  if ((env.GMAIL_CLIENT_SECRET?.trim().length || 0) <= 10) missing.push('GMAIL_CLIENT_SECRET');
  if ((env.GMAIL_REFRESH_TOKEN?.trim().length || 0) <= 20) missing.push('GMAIL_REFRESH_TOKEN');
  return { enabled: env.GMAIL_ENABLED === 'true', configured: Boolean(config(env)), missing,
    scope: 'metadata-read-only', sending: false, connected: false };
}
async function json(transport: typeof fetch, url: string, init: RequestInit) {
  const res = await transport(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  // Limit provider responses before parsing, including OAuth error bodies.
  const reader = res.body?.getReader();
  if (!reader) throw new GmailFailure('GMAIL_INVALID_RESPONSE');
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 200_000) { await reader.cancel(); throw new GmailFailure('GMAIL_RESPONSE_TOO_LARGE'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  let body: Record<string,unknown> = {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) body = value;
    else if (res.ok) throw new Error('shape');
  } catch { if (res.ok) throw new GmailFailure('GMAIL_INVALID_RESPONSE'); }
  if (!res.ok) {
    // OAuth token errors often use HTTP 400, not 401. Never expose error descriptions.
    if (url === TOKEN_ENDPOINT) {
      if (body.error === 'invalid_grant') throw new GmailFailure('GMAIL_REAUTHORIZE_REQUIRED');
      if (body.error === 'invalid_client' || body.error === 'unauthorized_client') throw new GmailFailure('GMAIL_CLIENT_INVALID');
      if (body.error === 'invalid_scope') throw new GmailFailure('GMAIL_SCOPE_REQUIRED');
    }
    const error = body.error && typeof body.error === 'object' ? body.error as {errors?: Array<{reason?:string}>} : undefined;
    if (res.status === 403 && error?.errors?.some(e => e?.reason === 'accessNotConfigured' || e?.reason === 'serviceDisabled')) throw new GmailFailure('GMAIL_API_DISABLED');
    throw new GmailFailure(res.status === 429 ? 'GMAIL_RATE_LIMIT' : res.status === 401 || res.status === 403 ? 'GMAIL_AUTH_REQUIRED' : 'GMAIL_HTTP_ERROR');
  }
  return body;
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
export async function inspectPlusGmail(options: Options = {}, unread: boolean | 'count' = false) {
  try {
    const { account, transport, headers } = await authorized(options);
    if (!unread) return { ok: true, connected: true, account, scope: 'metadata-read-only' };
    const list = await json(transport, GMAIL + '/messages?labelIds=INBOX&labelIds=UNREAD&maxResults=5', { headers });
    const ids = Array.isArray(list.messages) ? list.messages.slice(0, 5).flatMap((m: unknown) => m && typeof m === 'object' && 'id' in m && typeof m.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(m.id) ? [m.id] : []) : [];
    if ('messages' in list && !Array.isArray(list.messages)) throw new GmailFailure('GMAIL_INVALID_RESPONSE');
    if (unread === 'count') return { ok:true,account,connected:true,scope:'metadata-read-only',unreadFoundUpToFive:ids.length };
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

/** Match explicit status/count requests only. Relay never receives mailbox data.
 * This is deterministic and does not ask a language model to guess status.
 */
export function parseGmailDiagnostic(question:string, allowCount=false): 'status'|'count'|null {
  const normalized=question.trim().toLowerCase().normalize('NFD').replace(/\p{Mark}/gu,'').replace(/ł/g,'l').replace(/[.!?]+$/,'').trim();
  if (/^(?:status gmail|gmail status|plus_gmail_connection|sprawdz (?:polaczenie |autoryzacje |status )?gmail|zweryfikuj (?:polaczenie |autoryzacje )?gmail)$/.test(normalized)) return 'status';
  if (allowCount && /^(?:sprawdz (?:nieprzeczytane(?: maile)?(?: w gmail)?|poczte)|ile (?:mam )?nieprzeczytanych(?: maili| wiadomosci)?(?: w gmail)?|plus_gmail_unread_summary)$/.test(normalized)) return 'count';
  return null;
}
export async function diagnosePlusGmail(options:Options={}, mode:'status'|'count'='status') {
  const cfg=plusGmailConfiguration(options.env ?? process.env);
  if (!cfg.configured) return {ok:false,connected:false,code:'GMAIL_NOT_CONFIGURED',missing:cfg.missing,scope:cfg.scope,sending:false};
  const r=await inspectPlusGmail(options,mode==='count'?'count':false);
  if (!r.ok) return {ok:false,connected:false,code:r.code,missing:[],scope:cfg.scope,sending:false};
  return {ok:true,connected:true,code:'GMAIL_CONNECTED',missing:[],scope:cfg.scope,sending:false,
    ...(mode==='count'?{unreadFoundUpToFive:r.unreadFoundUpToFive??0}:{})};
}
