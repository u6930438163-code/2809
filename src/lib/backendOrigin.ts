export const DEFAULT_CLOUDFLARE_BACKEND_ORIGIN =
  'https://system-2810.bastilla-u6930438163.workers.dev';

export const FIREBASE_PROJECT_HOSTING_ORIGINS = [
  'https://gen-lang-client-0695096289.web.app',
  'https://gen-lang-client-0695096289.firebaseapp.com',
] as const;

const LOOPBACK_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])$/i;

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOST_RE.test(hostname.trim());
}

export function isFirebaseHostingOrigin(origin: string): boolean {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host.endsWith('.web.app') || host.endsWith('.firebaseapp.com');
  } catch {
    return false;
  }
}

export function validateBackendOrigin(rawUrl: string | undefined | null): string | null {
  const value = (rawUrl || '').trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.username || parsed.password) return null;
    const allowHttp = isLoopbackHostname(parsed.hostname);
    if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function validateWebSocketBaseOrigin(rawUrl: string | undefined | null): string | null {
  const value = (rawUrl || '').trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.username || parsed.password) return null;
    const isLocal = isLoopbackHostname(parsed.hostname);
    if (parsed.protocol === 'wss:' || parsed.protocol === 'https:') {
      return `wss://${parsed.host}`;
    }
    if ((parsed.protocol === 'ws:' || parsed.protocol === 'http:') && isLocal) {
      return `ws://${parsed.host}`;
    }
    return null;
  } catch {
    return null;
  }
}

export interface BackendOriginOptions {
  currentOrigin?: string;
  configuredApiBaseUrl?: string | null;
  configuredWsBaseUrl?: string | null;
}

export function resolveApiOrigin(options: BackendOriginOptions = {}): string {
  const explicitOrigin = validateBackendOrigin(options.configuredApiBaseUrl);
  if (explicitOrigin) return explicitOrigin;

  const currentOrigin = (options.currentOrigin || '').trim();
  if (isFirebaseHostingOrigin(currentOrigin)) {
    return DEFAULT_CLOUDFLARE_BACKEND_ORIGIN;
  }
  return validateBackendOrigin(currentOrigin) || '';
}

export function resolveWsOrigin(options: BackendOriginOptions = {}): string {
  const explicitWs = validateWebSocketBaseOrigin(options.configuredWsBaseUrl);
  if (explicitWs) return explicitWs;

  const apiOrigin = resolveApiOrigin(options);
  const derivedWs = validateWebSocketBaseOrigin(apiOrigin);
  if (derivedWs) return derivedWs;

  const currentOrigin = (options.currentOrigin || '').trim();
  return validateWebSocketBaseOrigin(currentOrigin) || '';
}

export function isBackendPath(pathname: string): boolean {
  return pathname.startsWith('/api/') || pathname === '/mcp';
}

export function resolveApiRequestUrl(
  rawUrl: string,
  options: BackendOriginOptions = {}
): string {
  const currentOrigin = (options.currentOrigin || '').trim();
  const baseOrigin = resolveApiOrigin(options) || currentOrigin;
  if (!baseOrigin) return rawUrl;

  if (rawUrl.startsWith('/api/') || rawUrl === '/mcp' || rawUrl.startsWith('/mcp?')) {
    return new URL(rawUrl, baseOrigin).toString();
  }
  return rawUrl;
}

export function isOperatorBackendUrl(
  rawUrl: string,
  options: BackendOriginOptions = {}
): boolean {
  const currentOrigin = validateBackendOrigin(options.currentOrigin);
  const targetOrigin = resolveApiOrigin(options);
  const baseForRelative = targetOrigin || currentOrigin;
  if (!baseForRelative) return false;

  try {
    const resolved = new URL(rawUrl, baseForRelative);
    if (!isBackendPath(resolved.pathname)) return false;
    return (
      (Boolean(currentOrigin) && resolved.origin === currentOrigin) ||
      (Boolean(targetOrigin) && resolved.origin === targetOrigin)
    );
  } catch {
    return false;
  }
}

export function buildTerminalWebSocketUrl(
  cols: number,
  rows: number,
  ticket: string | null | undefined,
  options: BackendOriginOptions = {}
): string {
  const wsOrigin = resolveWsOrigin(options);
  const ticketQuery = ticket ? `&ticket=${encodeURIComponent(ticket)}` : '';
  const safeCols = Math.max(20, Math.min(300, Math.trunc(cols) || 100));
  const safeRows = Math.max(10, Math.min(120, Math.trunc(rows) || 28));
  return `${wsOrigin}/ws/terminal?cols=${safeCols}&rows=${safeRows}${ticketQuery}`;
}
