// Explicit trusted hosting origins. Never derive a backend from URL input or Remote Config.
const HOSTING_ORIGINS = new Set([
  'https://gen-lang-client-0695096289.web.app',
  'https://gen-lang-client-0695096289.firebaseapp.com',
]);
const EDGE_ORIGIN = 'https://system-2810.bastilla-u6930438163.workers.dev';

export function isFirebaseHosted(origin: string): boolean {
  return HOSTING_ORIGINS.has(origin);
}

export function resolveFirebaseApiTarget(rawUrl: string, pageOrigin: string): URL | null {
  if (!isFirebaseHosted(pageOrigin)) return null;
  try {
    const url = new URL(rawUrl, pageOrigin);
    if (url.origin !== pageOrigin || !url.pathname.startsWith('/api/')) return null;
    return new URL(url.pathname + url.search, EDGE_ORIGIN);
  } catch {
    return null;
  }
}
