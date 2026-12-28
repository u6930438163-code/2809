import type { ShipWorkerEnv } from './types';

export interface AuthVerificationResult {
  authorized: boolean;
  status: 200 | 401 | 403 | 503;
  code: string;
  error?: string;
  principal?: string;
}

/**
 * Constant-time UTF-8 string comparison using subtle SHA-256 digests so lengths never leak via early return.
 */
export async function constantTimeSecretEquals(provided: string, expected: string): Promise<boolean> {
  if (!provided || !expected) return false;
  const enc = new TextEncoder();
  const [aHash, bHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(provided)),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ]);
  const a = new Uint8Array(aHash);
  const b = new Uint8Array(bHash);
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function extractBearerToken(request: Request): string {
  const auth = request.headers.get('authorization') || '';
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

export function parseAllowedOrigins(env: ShipWorkerEnv, requestUrl: URL): Set<string> {
  const origins = new Set<string>([requestUrl.origin]);
  const raw = (env.ALLOWED_ORIGINS || '').trim();
  if (raw) {
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (!trimmed || trimmed === '*') continue;
      try {
        const u = new URL(trimmed);
        if (u.protocol === 'https:' || u.protocol === 'http:') {
          origins.add(u.origin);
        }
      } catch {
        // ignore invalid origin config entry
      }
    }
  }
  return origins;
}

export function isWorkerRequestOriginAllowed(request: Request, env: ShipWorkerEnv): boolean {
  const originHeader = request.headers.get('origin');
  if (!originHeader) {
    // Non-browser API clients (curl, server-to-server MCP, GitHub Actions) omit Origin; require explicit Bearer auth.
    return true;
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
    if (parsedOrigin.origin !== originHeader || parsedOrigin.username || parsedOrigin.password) return false;
  } catch {
    return false;
  }
  const reqUrl = new URL(request.url);
  const allowed = parseAllowedOrigins(env, reqUrl);
  if (allowed.has(parsedOrigin.origin)) {
    return true;
  }
  // Allow HTTPS workers.dev subdomain of same worker if explicitly matching host
  return parsedOrigin.host === reqUrl.host && parsedOrigin.protocol === reqUrl.protocol;
}

export function buildWorkerSecurityHeaders(cacheNoStore = false): Record<string, string> {
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Referrer-Policy': 'no-referrer',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self' https://apis.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://lh3.googleusercontent.com https://www.google.com; connect-src 'self' ws: wss: https://firestore.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://firebase.googleapis.com https://firebaseinstallations.googleapis.com; frame-src https://gen-lang-client-0695096289.firebaseapp.com https://accounts.google.com; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; worker-src 'self' blob:",
    ...(cacheNoStore ? { 'Cache-Control': 'no-store' } : {}),
  };
}

export function buildWorkerCorsHeaders(request: Request, env: ShipWorkerEnv, cacheNoStore = true): Record<string, string> {
  const originHeader = request.headers.get('origin');
  const reqUrl = new URL(request.url);
  const allowed = parseAllowedOrigins(env, reqUrl);
  const headers: Record<string, string> = {
    Vary: 'Origin',
    ...buildWorkerSecurityHeaders(cacheNoStore),
  };

  if (originHeader) {
    try {
      const parsed = new URL(originHeader);
      if (allowed.has(parsed.origin)) {
        headers['Access-Control-Allow-Origin'] = parsed.origin;
        headers['Access-Control-Allow-Methods'] = 'GET, POST, PUT, DELETE, OPTIONS';
        headers['Access-Control-Allow-Headers'] =
          'Authorization, Content-Type, Idempotency-Key, Mcp-Session-Id, Mcp-Protocol-Version, CF-Access-Client-Id, CF-Access-Client-Secret, X-Requested-With';
        headers['Access-Control-Expose-Headers'] = 'Mcp-Session-Id';
      }
    } catch {
      // deny CORS reflection on malformed origin
    }
  }
  return headers;
}

export function isWorkerJsonContentType(request: Request): boolean {
  const ct = request.headers.get('content-type') || '';
  const mime = ct.split(';')[0].trim().toLowerCase();
  return mime === 'application/json' || mime.endsWith('+json');
}

export async function readBoundedRequestText(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; text: string } | { ok: false; status: 413; error: string }> {
  const declaredLen = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    return { ok: false, status: 413, error: `Rozmiar żądania przekracza limit ${Math.round(maxBytes / 1024)} KB.` };
  }
  const reader = request.body?.getReader();
  if (!reader) return { ok: true, text: '' };
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return { ok: false, status: 413, error: `Rozmiar żądania przekracza limit ${Math.round(maxBytes / 1024)} KB.` };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { ok: true, text };
  } finally {
    reader.releaseLock();
  }
}

export async function verifyWorkerApiAuth(
  request: Request,
  env: ShipWorkerEnv,
  scope: 'api' | 'mcp'
): Promise<AuthVerificationResult> {
  if (!isWorkerRequestOriginAllowed(request, env)) {
    return {
      authorized: false,
      status: 403,
      code: 'CORS_ORIGIN_DENIED',
      error: 'Niedozwolony nagłówek Origin dla żądania Cloudflare Worker.',
    };
  }

  const expectedToken =
    scope === 'mcp'
      ? (env.MCP_AUTH_TOKEN || '').trim()
      : (env.BACKEND_AUTH_TOKEN || '').trim();

  if (expectedToken.length < 32) {
    return {
      authorized: false,
      status: 503,
      code: scope === 'mcp' ? 'MCP_AUTH_TOKEN_UNCONFIGURED' : 'BACKEND_AUTH_TOKEN_UNCONFIGURED',
      error: `Brak skonfigurowanego sekretu ${scope === 'mcp' ? 'MCP_AUTH_TOKEN' : 'BACKEND_AUTH_TOKEN'} w Cloudflare Worker Secrets.`,
    };
  }

  const providedBearer = extractBearerToken(request);
  if (!providedBearer) {
    return {
      authorized: false,
      status: 401,
      code: 'AUTH_BEARER_MISSING',
      error: 'Wymagany nagłówek Authorization: Bearer <token>.',
    };
  }

  const writeToken = (env.MCP_WRITE_TOKEN || '').trim();
  const writeAllowed =
    scope === 'mcp' &&
    env.MCP_ALLOW_WRITES === 'true' &&
    writeToken.length >= 32 &&
    writeToken !== expectedToken &&
    writeToken !== (env.BACKEND_AUTH_TOKEN || '').trim();
  const [bearerMatches, writerMatches] = await Promise.all([
    constantTimeSecretEquals(providedBearer, expectedToken),
    writeAllowed ? constantTimeSecretEquals(providedBearer, writeToken) : Promise.resolve(false),
  ]);
  if (!bearerMatches && !writerMatches) {
    return {
      authorized: false,
      status: 403,
      code: 'AUTH_BEARER_INVALID',
      error: 'Nieprawidłowy token uwierzytelniania.',
    };
  }

  // Enforce Cloudflare Access Service Token pair whenever configured on Worker
  const expectedAccessId = (env.CF_ACCESS_CLIENT_ID || '').trim();
  const expectedAccessSecret = (env.CF_ACCESS_CLIENT_SECRET || '').trim();
  if (Boolean(expectedAccessId) !== Boolean(expectedAccessSecret)) {
    return {
      authorized: false,
      status: 503,
      code: 'CF_ACCESS_PAIR_INCOMPLETE',
      error: 'Niekompletna konfiguracja Cloudflare Access.',
    };
  }
  if (expectedAccessId && expectedAccessSecret) {
    const providedId = (request.headers.get('cf-access-client-id') || '').trim();
    const providedSecret = (request.headers.get('cf-access-client-secret') || '').trim();
    const [idOk, secOk] = await Promise.all([
      constantTimeSecretEquals(providedId, expectedAccessId),
      constantTimeSecretEquals(providedSecret, expectedAccessSecret),
    ]);
    if (!idOk || !secOk) {
      return {
        authorized: false,
        status: 403,
        code: 'CF_ACCESS_SERVICE_TOKEN_INVALID',
        error: 'Wymagane poprawne nagłówki Cloudflare Access (CF-Access-Client-Id / Secret).',
      };
    }
  }

  return {
    authorized: true,
    status: 200,
    code: 'AUTHORIZED',
    principal: scope === 'mcp' ? (writerMatches ? 'mcp-write-client' : 'mcp-authorized-client') : 'ship-2809-backend',
  };
}

export function validateSafeExternalHttpsUrl(
  rawUrl: string,
  allowedHosts: readonly string[]
): { ok: true; url: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: 'Nieprawidłowy format adresu URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Dozwolony wyłącznie szyfrowany protokół HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'URL nie może zawierać poświadczeń userinfo.' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, reason: 'Dozwolony wyłącznie standardowy port HTTPS (443).' };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host === '[::]' ||
    host.startsWith('[::ffff:') ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80') ||
    host === '169.254.169.254' ||
    host.startsWith('10.') ||
    host.startsWith('127.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host) ||
    host.endsWith('.internal') ||
    host.endsWith('.local') ||
    host.endsWith('.localhost')
  ) {
    return { ok: false, reason: 'Zablokowano adres wewnętrzny lub metadata host (ochrona SSRF).' };
  }
  if (!allowedHosts.includes(host)) {
    return { ok: false, reason: `Host ${host} nie znajduje się na liście zaufanych domen.` };
  }
  return { ok: true, url: parsed };
}

export function sanitizeStorageKey(rawKey: string): string | null {
  const key = rawKey.trim().replace(/^\/+/, '');
  if (!key || key.length > 160) return null;
  if (key.includes('..') || key.includes('\\') || !/^[a-zA-Z0-9._/-]+$/.test(key)) {
    return null;
  }
  return key;
}
