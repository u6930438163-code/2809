/**
 * Client-side Operator Session Manager (in-memory only — never localStorage/sessionStorage).
 * Uses an explicit apiFetch wrapper (never mutating global window.fetch, which is read-only /
 * getter-only inside AI Studio Preview iframes) so every /api/* request transparently attaches:
 *   - Authorization: Bearer <sessionToken> (immune to third-party iframe cookie blocking)
 *   - X-Requested-With: Bastilla-UI (CSRF defense-in-depth)
 *   - credentials: 'same-origin'
 */

import { resolveFirebaseApiTarget } from './firebaseHostingBackend';

let inMemorySessionToken: string | null = null;
const unauthorizedListeners = new Set<() => void>();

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

function isSameOriginApiRequest(input: RequestInfo | URL): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.href
        : input.url;
    const resolved = new URL(rawUrl, window.location.origin);
    return resolved.origin === window.location.origin && resolved.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

function isPublicAuthPath(input: RequestInfo | URL): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
        ? input.href
        : input.url;
    const resolved = new URL(rawUrl, window.location.origin);
    return (
      resolved.pathname === '/api/auth/status' ||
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
  if (!isSameOriginApiRequest(input)) {
    return fetchImpl(input, init);
  }

  const headers = new Headers(
    init?.headers || (input instanceof Request ? input.headers : undefined)
  );
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'Bastilla-UI');
  }
  if (inMemorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
  }

  const hostedTarget = resolveFirebaseApiTarget(
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    window.location.origin,
  );
  if (hostedTarget && input instanceof Request) {
    throw new Error('Firebase Hosting API calls must use a string or URL with explicit request options.');
  }
  // Cross-origin transport only to our fixed Worker. No cookies or redirect-following
  // on that path; the existing short-lived in-memory access token is the credential.
  const resp = await fetchImpl(hostedTarget || input, {
    ...init,
    headers,
    ...(hostedTarget ? { credentials: 'omit', redirect: 'error' } : { credentials: init?.credentials ?? 'same-origin' }),
  });

  if (resp.status === 401 && !isPublicAuthPath(input)) {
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
