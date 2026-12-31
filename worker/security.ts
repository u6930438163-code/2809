import type { System2810Env } from './types';
import { rawRelayAgentSecrets } from '../src/lib/relayHosts';

export const DEFAULT_FIREBASE_HOSTING_ORIGINS = [
  'https://gen-lang-client-0695096289.web.app',
  'https://gen-lang-client-0695096289.firebaseapp.com',
] as const;

export function buildWorkerSecurityHeaders(isApi = true): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  };
  if (isApi) {
    headers['Cache-Control'] = 'no-store';
    headers['Pragma'] = 'no-cache';
    headers['X-Frame-Options'] = 'DENY';
    headers['Cross-Origin-Resource-Policy'] = 'same-origin';
  }
  return headers;
}

export function getAllowedWorkerOrigins(request: Request, env: System2810Env): Set<string> {
  const reqOrigin = new URL(request.url).origin;
  const allowed = new Set<string>([reqOrigin, ...DEFAULT_FIREBASE_HOSTING_ORIGINS]);
  const rawExtras = [
    env.CLOUDFLARE_ALLOWED_ORIGINS || '',
    env.FIREBASE_HOSTING_ORIGIN || '',
  ]
    .join(',')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const item of rawExtras) {
    try {
      const parsed = new URL(item);
      const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(parsed.hostname);
      if (parsed.protocol === 'https:' || (isLocal && parsed.protocol === 'http:')) {
        allowed.add(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  }
  return allowed;
}

export function isWorkerRequestOriginAllowed(request: Request, env: System2810Env): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  return getAllowedWorkerOrigins(request, env).has(origin);
}

export function buildWorkerCorsHeaders(request: Request, env: System2810Env): Record<string, string> {
  const origin = request.headers.get('origin');
  const base = buildWorkerSecurityHeaders(true);
  if (!origin) return base;
  const reqOrigin = new URL(request.url).origin;
  const allowed = getAllowedWorkerOrigins(request, env);
  if (!allowed.has(origin)) return base;
  return {
    ...base,
    ...(origin !== reqOrigin ? { 'Cross-Origin-Resource-Policy': 'cross-origin' } : {}),
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID, Cache-Control, X-Requested-With',
    'Access-Control-Expose-Headers': 'Mcp-Session-Id, Mcp-Protocol-Version, Retry-After',
    Vary: 'Origin',
  };
}

export function extractBearerToken(request: Request): string {
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return '';
  return auth.slice(7).trim();
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function constantTimeSecretEquals(candidate: string, secret: string): Promise<boolean> {
  if (!candidate || !secret || secret.length < 32 || candidate.length > 1024) return false;
  const aHex = await sha256Hex(candidate);
  const bHex = await sha256Hex(secret);
  let diff = 0;
  for (let i = 0; i < aHex.length; i++) {
    diff |= aHex.charCodeAt(i) ^ bHex.charCodeAt(i);
  }
  return diff === 0;
}

export function isWorkerJsonContentType(request: Request): boolean {
  const ct = (request.headers.get('content-type') || '').toLowerCase();
  return ct.includes('application/json');
}

export async function readBoundedRequestText(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; text: string } | { ok: false; status: number; error: string }> {
  const cl = Number(request.headers.get('content-length') || '0');
  if (Number.isFinite(cl) && cl > maxBytes) {
    return { ok: false, status: 413, error: `Payload exceeds ${maxBytes} bytes.` };
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    return { ok: false, status: 413, error: `Payload exceeds ${maxBytes} bytes.` };
  }
  return { ok: true, text };
}

const PRIVATE_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|169\.254\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0|\[?::1\]?|\[?fe80:.*\]?)$/i;

export function validateSafeExternalHttpsUrl(
  rawUrl: string,
  allowedHosts: string[] = []
): { ok: true; url: URL } | { ok: false; reason: string } {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') {
      return { ok: false, reason: 'Only HTTPS origin URLs are permitted.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || PRIVATE_HOST_RE.test(host)) {
      return { ok: false, reason: 'Loopback or private network origin hosts are blocked.' };
    }
    const normalizedAllow = allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean);
    if (normalizedAllow.length > 0 && !normalizedAllow.includes(host)) {
      return { ok: false, reason: `Origin host ${host} is not in ORIGIN_2809_ALLOWED_HOST allowlist.` };
    }
    return { ok: true, url: parsed };
  } catch {
    return { ok: false, reason: 'Malformed external origin URL.' };
  }
}

export async function signEdgeSessionToken(secret: string, expiresAtMs: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const payload = `s2810.${expiresAtMs}`;
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const sigHex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${payload}.${sigHex}`;
}

export async function verifyEdgeSessionToken(token: string, secret: string): Promise<boolean> {
  if (!token || !secret || secret.length < 32) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 's2810') return false;
  const exp = Number(parts[1]);
  if (!Number.isSafeInteger(exp) || exp <= Date.now()) return false;
  const expected = await signEdgeSessionToken(secret, exp);
  return constantTimeSecretEquals(token, expected);
}

export async function verifyWorkerApiAuth(
  request: Request,
  env: System2810Env,
  scope: 'mcp' | 'api'
): Promise<{
  authorized: boolean;
  status: number;
  code: string;
  error?: string;
  principal: 'operator' | 'mcp-read-client' | 'mcp-write-client' | null;
}> {
  if (!isWorkerRequestOriginAllowed(request, env)) {
    return { authorized: false, status: 403, code: 'ORIGIN_DENIED', error: 'Origin denied.', principal: null };
  }

  const bearer = extractBearerToken(request);
  const cookieHeader = request.headers.get('cookie') || '';
  const cookieToken =
    cookieHeader
      .split(/;\s*/)
      .map((c) => c.split('='))
      .find(([k]) => k === '__Host-bastilla' || k === 'bastilla_session')?.[1] || '';

  const operatorSecret = (env.OPERATOR_TOKEN || '').trim();
  const mcpReadSecret = (env.MCP_AUTH_TOKEN || '').trim();
  const mcpWriteSecret = (env.MCP_WRITE_TOKEN || '').trim();
  let bearerIsAgent = false;
  for (const agentSecret of rawRelayAgentSecrets(env)) {
    if (bearer && (await constantTimeSecretEquals(bearer, agentSecret))) bearerIsAgent = true;
  }

  if (bearerIsAgent) {
    return {
      authorized: false,
      status: 403,
      code: 'AGENT_TOKEN_SCOPE_MISMATCH',
      error: 'Relay host credentials cannot be used for client API/MCP requests.',
      principal: null,
    };
  }

  if (scope === 'mcp') {
    if (bearer) {
      if (mcpWriteSecret && (await constantTimeSecretEquals(bearer, mcpWriteSecret))) {
        return { authorized: true, status: 200, code: 'OK', principal: 'mcp-write-client' };
      }
      if (mcpReadSecret && (await constantTimeSecretEquals(bearer, mcpReadSecret))) {
        return { authorized: true, status: 200, code: 'OK', principal: 'mcp-read-client' };
      }
    }
  }

  if (operatorSecret.length >= 32) {
    if (bearer && (await constantTimeSecretEquals(bearer, operatorSecret))) {
      return { authorized: true, status: 200, code: 'OK', principal: 'operator' };
    }
    if (bearer && (await verifyEdgeSessionToken(bearer, operatorSecret))) {
      return { authorized: true, status: 200, code: 'OK', principal: 'operator' };
    }
    if (cookieToken && (await verifyEdgeSessionToken(cookieToken, operatorSecret))) {
      return { authorized: true, status: 200, code: 'OK', principal: 'operator' };
    }
  }

  const anyConfigured = operatorSecret.length >= 32 || (scope === 'mcp' && (mcpReadSecret.length >= 32 || mcpWriteSecret.length >= 32));
  if (!anyConfigured) {
    return {
      authorized: false,
      status: 503,
      code: 'WORKER_AUTH_UNCONFIGURED',
      error: 'Skonfiguruj OPERATOR_TOKEN lub MCP_AUTH_TOKEN / MCP_WRITE_TOKEN w sekretach Workera system-2810.',
      principal: null,
    };
  }

  return {
    authorized: false,
    status: 401,
    code: 'UNAUTHORIZED',
    error: 'Wymagane uwierzytelnienie Bearer lub sesji operatora SYSTEM 2810.',
    principal: null,
  };
}
