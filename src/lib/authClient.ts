import {
  buildTerminalWebSocketUrl,
  isOperatorBackendUrl,
  resolveApiRequestUrl,
  type BackendOriginOptions,
} from './backendOrigin';

/**
 * Client-side Operator Session Manager (in-memory only — never localStorage/sessionStorage).
 * Uses an explicit apiFetch wrapper (never mutating global window.fetch, which is read-only /
 * getter-only inside AI Studio Preview iframes) so every /api/* request transparently attaches:
 *   - Authorization: Bearer <sessionToken> (immune to third-party iframe cookie blocking)
 *   - X-Requested-With: Bastilla-UI (CSRF defense-in-depth)
 *   - credentials: 'same-origin'
 */

let inMemorySessionToken: string | null = null;
const unauthorizedListeners = new Set<() => void>();

function getRuntimeBackendOptions(): BackendOriginOptions {
  return {
    currentOrigin: typeof window !== 'undefined' ? window.location.origin : '',
    configuredApiBaseUrl: import.meta.env.VITE_API_BASE_URL || '',
    configuredWsBaseUrl: import.meta.env.VITE_WS_BASE_URL || '',
  };
}

export function setOperatorSessionToken(token: string | null): void {
  inMemorySessionToken = token && token.trim().length >= 32 ? token.trim() : null;
}

export function getOperatorSessionToken(): string | null {
  return inMemorySessionToken;
}

export function onOperatorUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

function extractRawInputUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function isPublicAuthPath(rawUrl: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const resolved = new URL(resolveApiRequestUrl(rawUrl, getRuntimeBackendOptions()), window.location.origin);
    return (
      resolved.pathname === '/api/auth/status' ||
      resolved.pathname === '/api/auth/captcha' ||
      resolved.pathname === '/api/auth/login' ||
      resolved.pathname === '/api/auth/setup' ||
      resolved.pathname === '/api/auth/logout' ||
      resolved.pathname === '/api/health'
    );
  } catch {
    return false;
  }
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const fetchImpl = globalThis.fetch.bind(globalThis);
  const rawUrl = extractRawInputUrl(input);
  const options = getRuntimeBackendOptions();

  if (!isOperatorBackendUrl(rawUrl, options)) {
    return fetchImpl(input, init);
  }

  const targetUrl = resolveApiRequestUrl(rawUrl, options);
  const targetInput: RequestInfo | URL =
    input instanceof Request
      ? new Request(targetUrl, input)
      : input instanceof URL
      ? new URL(targetUrl)
      : targetUrl;

  const headers = new Headers(
    init?.headers || (input instanceof Request ? input.headers : undefined)
  );
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'Bastilla-UI');
  }
  if (inMemorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
  }

  const resp = await fetchImpl(targetInput, {
    ...init,
    headers,
    credentials: init?.credentials ?? 'same-origin',
  });

  if (resp.status === 401 && !isPublicAuthPath(rawUrl)) {
    inMemorySessionToken = null;
    for (const listener of unauthorizedListeners) {
      listener();
    }
  }

  return resp;
}

export async function requestWsTicket(): Promise<string | null> {
  try {
    const resp = await apiFetch('/api/auth/ws-ticket', { method: 'POST' });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { ok?: boolean; ticket?: string };
    return data.ok && typeof data.ticket === 'string' ? data.ticket : null;
  } catch {
    return null;
  }
}

export function getTerminalWebSocketUrl(
  cols: number,
  rows: number,
  ticket?: string | null
): string {
  return buildTerminalWebSocketUrl(cols, rows, ticket, getRuntimeBackendOptions());
}
