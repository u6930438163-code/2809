import { challenges } from './captcha';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import express from 'express';
import {
  claimOperatorHashOnce,
  deleteOperatorSession,
  getClaimedOperatorHash,
  hasValidOperatorSession,
  pruneExpiredOperatorSessions,
  saveOperatorSession,
} from './store';

const HOST_COOKIE_NAME = '__Host-bastilla';
const DEV_COOKIE_NAME = 'bastilla_session';
const SESSION_LIFETIME_MS = 8 * 3600 * 1000;
const WS_TICKET_LIFETIME_MS = 30 * 1000;
const MIN_SETUP_PASSCODE_LENGTH = 12;

export type OperatorAuthMode = 'env_token' | 'claimed_passcode' | 'setup_required';

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function hashPasscode(passcode: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(passcode, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPasscodeHash(passcode: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = scryptSync(passcode, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function matchesSecret(value: unknown, key: string): boolean {
  if (typeof value !== 'string' || key.length < 32 || value.length > 1024) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  const a = Buffer.from(trimmed, 'utf8');
  const b = Buffer.from(key, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function isSecureRequest(req: IncomingMessage): boolean {
  const xfProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (xfProto === 'https') return true;
  if (xfProto === 'http') return false;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim();
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) {
    return false;
  }
  return Boolean((req.socket as { encrypted?: boolean }).encrypted || host.includes('.run.app'));
}

function extractAllowedOrigins(req: IncomingMessage, env: NodeJS.ProcessEnv): Set<string> {
  const allowed = new Set<string>();
  const addOrigin = (raw: string | undefined) => {
    const v = (raw || '').trim();
    if (!v) return;
    try {
      const u = new URL(v);
      allowed.add(u.origin);
      // Support AI Studio paired dev/shared Cloud Run origins (ais-dev-* <-> ais-pre-*)
      if (u.hostname.startsWith('ais-dev-')) {
        allowed.add(`${u.protocol}//${u.hostname.replace(/^ais-dev-/, 'ais-pre-')}${u.port ? `:${u.port}` : ''}`);
      } else if (u.hostname.startsWith('ais-pre-')) {
        allowed.add(`${u.protocol}//${u.hostname.replace(/^ais-pre-/, 'ais-dev-')}${u.port ? `:${u.port}` : ''}`);
      }
    } catch {
      // Ignore malformed origin env
    }
  };
  addOrigin('https://gen-lang-client-0695096289.web.app');
  addOrigin('https://gen-lang-client-0695096289.firebaseapp.com');
  addOrigin(env.OPERATOR_ORIGIN);
  addOrigin(env.APP_URL);
  for (const extra of `${env.FIREBASE_HOSTING_ORIGIN || ''},${env.CORS_ALLOWED_ORIGINS || ''}`.split(',')) {
    addOrigin(extra);
  }

  const xfProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const hosts = [
    String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim(),
    String(req.headers.host || '').trim(),
  ].filter(Boolean);

  for (const host of hosts) {
    const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
    if (xfProto === 'https' || xfProto === 'http') {
      allowed.add(`${xfProto}://${host}`);
    }
    allowed.add(`${isLocal ? 'http' : 'https'}://${host}`);
    if (isLocal) {
      allowed.add(`https://${host}`);
    }
  }
  return allowed;
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const raw = req.headers.cookie;
  if (!raw) return {};
  const map: Record<string, string> = {};
  for (const part of raw.split(/;\s*/)) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (name && val) map[name] = val;
  }
  return map;
}

function extractBearerToken(req: IncomingMessage): string {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string' || !auth.startsWith('Bearer ')) return '';
  return auth.slice(7).trim();
}

export interface SecureOperatorOptions {
  /** Override SQLite session/passcode persistence (used in isolated unit tests). */
  ephemeralStore?: boolean;
  renderChallenge?: (answer: string) => string;
}

export function secureOperator(
  app: express.Express,
  env: NodeJS.ProcessEnv = process.env,
  options: SecureOperatorOptions = {}
) {
  const captcha = challenges(options.renderChallenge);
  const isCustomEnv = env !== process.env;
  const useEphemeral = options.ephemeralStore ?? isCustomEnv;
  const envKey = env.OPERATOR_TOKEN?.trim() || '';
  const mcpToken = env.MCP_WRITE_TOKEN?.trim() || '';
  const mcpAuthToken = env.MCP_AUTH_TOKEN?.trim() || '';

  let ephemeralClaimedHash: string | null = null;
  const memorySessions = new Map<string, number>();
  const wsTickets = new Map<string, { sessionHash: string; expiresAt: number }>();
  const buckets = new Map<string, { until: number; count: number }>();

  function getAuthMode(): OperatorAuthMode {
    if (envKey.length >= 32) return 'env_token';
    const claimed = useEphemeral ? ephemeralClaimedHash : getClaimedOperatorHash();
    return claimed ? 'claimed_passcode' : 'setup_required';
  }

  function verifyOperatorCredential(candidate: unknown): boolean {
    if (typeof candidate !== 'string') return false;
    const trimmed = candidate.trim();
    if (!trimmed || trimmed.length > 1024) return false;

    if (envKey.length >= 32) {
      return matchesSecret(trimmed, envKey);
    }
    const claimed = useEphemeral ? ephemeralClaimedHash : getClaimedOperatorHash();
    if (!claimed) return false;
    return verifyPasscodeHash(trimmed, claimed);
  }

  function createSession(): { rawToken: string; tokenHash: string; expiresAt: number } {
    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = Date.now() + SESSION_LIFETIME_MS;
    if (memorySessions.size >= 64) {
      const oldest = memorySessions.keys().next().value;
      if (oldest) memorySessions.delete(oldest);
    }
    memorySessions.set(tokenHash, expiresAt);
    if (!useEphemeral) {
      pruneExpiredOperatorSessions();
      saveOperatorSession(tokenHash, expiresAt);
    }
    return { rawToken, tokenHash, expiresAt };
  }

  function isValidSessionToken(rawToken: string): boolean {
    if (!rawToken || rawToken.length < 32 || rawToken.length > 256) return false;
    const tokenHash = sha256Hex(rawToken);
    const now = Date.now();
    const memExp = memorySessions.get(tokenHash);
    if (typeof memExp === 'number') {
      if (memExp > now) return true;
      memorySessions.delete(tokenHash);
    }
    if (!useEphemeral && hasValidOperatorSession(tokenHash, now)) {
      memorySessions.set(tokenHash, now + 60_000);
      return true;
    }
    return false;
  }

  function revokeSessionToken(rawToken: string): void {
    if (!rawToken) return;
    const tokenHash = sha256Hex(rawToken);
    memorySessions.delete(tokenHash);
    for (const [ticket, entry] of wsTickets) {
      if (entry.sessionHash === tokenHash) wsTickets.delete(ticket);
    }
    if (!useEphemeral) {
      deleteOperatorSession(tokenHash);
    }
  }

  function resolveAuthenticatedToken(req: IncomingMessage): {
    token: string;
    transport: 'bearer' | 'cookie' | null;
  } {
    const bearer = extractBearerToken(req);
    if (
      bearer &&
      (isValidSessionToken(bearer) || (envKey.length >= 32 && matchesSecret(bearer, envKey)))
    ) {
      return { token: bearer, transport: 'bearer' };
    }
    const cookies = parseCookies(req);
    const hostCookie = cookies[HOST_COOKIE_NAME];
    if (hostCookie && isValidSessionToken(hostCookie)) {
      return { token: hostCookie, transport: 'cookie' };
    }
    const devCookie = cookies[DEV_COOKIE_NAME];
    if (devCookie && isValidSessionToken(devCookie)) {
      return { token: devCookie, transport: 'cookie' };
    }
    return { token: '', transport: null };
  }

  function setSessionCookies(req: IncomingMessage, res: express.Response, rawToken: string): void {
    const secure = isSecureRequest(req);
    const maxAgeSec = Math.floor(SESSION_LIFETIME_MS / 1000);
    if (secure) {
      res.setHeader('Set-Cookie', [
        `${HOST_COOKIE_NAME}=${rawToken}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAgeSec}`,
      ]);
    } else {
      res.setHeader('Set-Cookie', [
        `${DEV_COOKIE_NAME}=${rawToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`,
      ]);
    }
  }

  function clearSessionCookies(req: IncomingMessage, res: express.Response): void {
    const secure = isSecureRequest(req);
    const cookiesToClear = [
      `${DEV_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    ];
    if (secure) {
      cookiesToClear.unshift(
        `${HOST_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
      );
    }
    res.setHeader('Set-Cookie', cookiesToClear);
  }

  function limited(req: IncomingMessage, kind: string, max: number): boolean {
    const id = kind + ':' + (req.socket.remoteAddress || 'unknown');
    const now = Date.now();
    let b = buckets.get(id);
    if (!b || b.until <= now) {
      if (buckets.size >= 4096) {
        for (const [k, v] of buckets) if (v.until <= now) buckets.delete(k);
        if (buckets.size >= 4096) return true;
      }
      b = { until: now + 60_000, count: 0 };
      buckets.set(id, b);
    }
    return ++b.count > max;
  }

  function isSameOrigin(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin) return false;
    const allowed = extractAllowedOrigins(req, env);
    return allowed.has(origin);
  }

  function hasCustomUiHeader(req: IncomingMessage): boolean {
    const requestedWith = String(req.headers['x-requested-with'] || '').trim();
    return requestedWith === 'Bastilla-UI' || requestedWith === 'XMLHttpRequest';
  }

  function isAllowedMutationOrigin(req: IncomingMessage, hasValidBearer: boolean): boolean {
    // 1. Valid Authorization: Bearer <sessionToken> is immune to ambient cookie CSRF
    // (and works behind any reverse proxy even if Host is rewritten to localhost:3000).
    if (hasValidBearer) return true;
    // 2. Custom header + JSON content-type cannot be sent cross-origin without CORS preflight
    // (and we emit zero Access-Control-Allow-Origin headers), so same-origin browser SPA calls
    // remain protected even behind reverse proxies that rewrite Host without X-Forwarded-Host.
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (
      hasCustomUiHeader(req) &&
      (contentType.includes('application/json') || req.method === 'GET' || req.method === 'HEAD')
    ) {
      return true;
    }
    // 3. Otherwise require strict Origin match against Host / X-Forwarded-Host / APP_URL / OPERATOR_ORIGIN.
    if (req.headers.origin) {
      return isSameOrigin(req);
    }
    return hasCustomUiHeader(req);
  }

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers + rate limiting + auth boundary
  app.use((req, res, next) => {
    res
      .set('X-Content-Type-Options', 'nosniff')
      .set('Referrer-Policy', 'no-referrer')
      .set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()')
      .set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');

    const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const allowedCrossOrigin = Boolean(requestOrigin && isSameOrigin(req));
    const isApiOrMcp = req.path.startsWith('/api/') || req.path === '/mcp';

    if (limited(req, 'all', 2400)) return res.sendStatus(429);
    if (isApiOrMcp || req.path === '/login' || req.path === '/logout') {
      res
        .set('Cache-Control', 'no-store')
        .set('Pragma', 'no-cache')
        .set('Expires', '0')
        .set('Cross-Origin-Resource-Policy', allowedCrossOrigin ? 'cross-origin' : 'same-origin');

      if (isApiOrMcp && allowedCrossOrigin) {
        res
          .set('Access-Control-Allow-Origin', requestOrigin)
          .set('Access-Control-Allow-Credentials', 'true')
          .set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
          .set(
            'Access-Control-Allow-Headers',
            'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID, Cache-Control, X-Requested-With'
          )
          .set('Access-Control-Expose-Headers', 'Mcp-Session-Id, Mcp-Protocol-Version, Retry-After')
          .set('Vary', 'Origin');
      }
    }

    // 1. GitHub Webhook (dedicated HMAC-SHA256 verification before JSON parsing)
    if (req.method === 'POST' && req.path === '/api/github/webhook') {
      if (limited(req, 'hook', 60)) return res.sendStatus(429);
      return next();
    }

    // 2. CORS preflight + Machine-to-machine MCP endpoints (/api/mcp and Streamable HTTP /mcp)
    if (req.method === 'OPTIONS' && isApiOrMcp) {
      if (requestOrigin && !allowedCrossOrigin) {
        return res.sendStatus(403);
      }
      return res.status(204).end();
    }
    const bearer = extractBearerToken(req);
    if (
      (req.path === '/api/mcp' || req.path === '/mcp') &&
      !req.headers.origin &&
      (matchesSecret(bearer, mcpToken) || matchesSecret(bearer, mcpAuthToken))
    ) {
      if (limited(req, 'mcp', 120)) return res.sendStatus(429);
      // A token shared with the read scope must never elevate to write.
      res.locals.mcpScope = matchesSecret(bearer, mcpAuthToken) ? 'read' : 'write';
      return next();
    }

    // 3. Public health & auth endpoints
    if (req.method === 'GET' && req.path === '/api/health') {
      const auth = resolveAuthenticatedToken(req);
      if (!auth.transport) {
        return res.json({ ok: true });
      }
      return next();
    }

    if (req.method === 'GET' && req.path === '/api/auth/captcha') {
      if (limited(req, 'captcha', 30)) return res.sendStatus(429);
      const challenge = captcha.issue();
      return challenge ? res.json(challenge) : res.sendStatus(429);
    }

    if (req.method === 'GET' && req.path === '/api/auth/status') {
      const auth = resolveAuthenticatedToken(req);
      const mode = getAuthMode();
      return res.json({
        authenticated: Boolean(auth.transport),
        transport: auth.transport,
        mode,
        configured: mode !== 'setup_required',
        minLength: mode === 'env_token' ? 32 : MIN_SETUP_PASSCODE_LENGTH,
      });
    }

    if (
      req.method === 'POST' &&
      (req.path === '/login' || req.path === '/api/auth/login' || req.path === '/api/auth/setup')
    ) {
      if (limited(req, 'login', 10)) {
        if (req.path.startsWith('/api/')) {
          return res.status(429).json({
            ok: false,
            error: 'Zbyt wiele prób logowania. Odczekaj minutę i spróbuj ponownie.',
          });
        }
        return res.sendStatus(429);
      }
      if (!isAllowedMutationOrigin(req, false)) {
        return res.sendStatus(403);
      }
      return next();
    }

    if (req.method === 'POST' && (req.path === '/logout' || req.path === '/api/auth/logout')) {
      const auth = resolveAuthenticatedToken(req);
      if (!isAllowedMutationOrigin(req, auth.transport === 'bearer')) {
        return res.sendStatus(403);
      }
      if (auth.token) {
        revokeSessionToken(auth.token);
      }
      clearSessionCookies(req, res);
      if (req.path.startsWith('/api/')) {
        return res.json({ ok: true });
      }
      return res.redirect(303, '/');
    }

    // 4. All /api/* and /mcp endpoints strictly require an authenticated operator session (unless machine-to-machine Bearer passed above)
    if (req.path.toLowerCase().startsWith('/api/') || req.path === '/mcp') {
      const auth = resolveAuthenticatedToken(req);
      if (req.path === '/mcp' && !req.headers.origin && !auth.transport) {
        res.set('WWW-Authenticate', 'Bearer');
        return res.status(401).json({
          ok: false,
          code: 'UNAUTHORIZED',
          error: 'Wymagane uwierzytelnienie operatora SYSTEM 2810.',
        });
      }
      if (
        (req.headers.origin || !['HEAD', 'GET'].includes(req.method)) &&
        !isAllowedMutationOrigin(req, auth.transport === 'bearer')
      ) {
        return res.sendStatus(403);
      }
      if (!auth.transport) {
        if (req.path === '/mcp') {
          res.set('WWW-Authenticate', 'Bearer');
        }
        return res.status(401).json({
          ok: false,
          code: 'UNAUTHORIZED',
          error: 'Wymagane uwierzytelnienie operatora SYSTEM 2810.',
        });
      }
      if (limited(req, 'api', 360)) return res.sendStatus(429);
      if (req.method !== 'GET' && limited(req, 'write', 90)) return res.sendStatus(429);
      return next();
    }

    // 5. Non-API paths (SPA static bundle, Vite dev modules, assets):
    // Only public client code is served here; zero secrets or backend data are ever exposed
    // without passing the /api/* auth gate above. Read-only GET/HEAD asset & ES module requests
    // must never be blocked by proxy/iframe Origin headers (which would cause a blank black screen).
    if (!['GET', 'HEAD'].includes(req.method) && req.headers.origin && !isSameOrigin(req)) {
      return res.sendStatus(403);
    }
    return next();
  });

  // Legacy form POST /login (kept compatible with tests & direct form clients)
  app.post('/login', express.urlencoded({ extended: false, limit: '2kb' }), (req, res) => {
    if (!captcha.consume(req.body)) {
      return res.status(401).json({ ok:false, error:'Błędny kod lub CAPTCHA. Przepisz nowy obrazek i wpisz kod ponownie.' });
    }
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!verifyOperatorCredential(token)) {
      return res.sendStatus(401);
    }
    const { rawToken } = createSession();
    setSessionCookies(req, res, rawToken);
    return res.redirect(303, '/');
  });

  // Modern JSON Auth API (100% iframe & third-party-cookie-blocking safe via memory Bearer + cookie)
  app.post('/api/auth/login', express.json({ limit: '4kb' }), (req, res) => {
    if (!captcha.consume(req.body)) {
      return res.status(401).json({ ok:false, error:'Błędny kod lub CAPTCHA. Przepisz nowy obrazek i wpisz kod ponownie.' });
    }
    const mode = getAuthMode();
    if (mode === 'setup_required') {
      return res.status(409).json({
        ok: false,
        code: 'SETUP_REQUIRED',
        error: 'Najpierw ustaw początkowe hasło operatora lub skonfiguruj OPERATOR_TOKEN w Secrets.',
      });
    }
    const rawCandidate = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!rawCandidate) {
      return res.status(400).json({
        ok: false,
        code: 'EMPTY_TOKEN',
        error: 'Wpisz token lub hasło operatora.',
      });
    }
    if (!verifyOperatorCredential(rawCandidate)) {
      return res.status(401).json({
        ok: false,
        code: 'INVALID_TOKEN',
        error:
          mode === 'env_token'
            ? 'Nieprawidłowy OPERATOR_TOKEN. Sprawdź dokładną wartość w AI Studio Secrets (bez dodatkowych znaków).'
            : 'Nieprawidłowe hasło operatora. Spróbuj ponownie.',
      });
    }

    const { rawToken, expiresAt } = createSession();
    setSessionCookies(req, res, rawToken);
    return res.json({
      ok: true,
      sessionToken: rawToken,
      expiresAt,
      mode,
    });
  });

  // One-time atomic first-run operator passcode claim when OPERATOR_TOKEN env var is not configured
  app.post('/api/auth/setup', express.json({ limit: '4kb' }), (req, res) => {
    if (!captcha.consume(req.body)) {
      return res.status(401).json({ ok:false, error:'Błędny kod lub CAPTCHA. Przepisz nowy obrazek i wpisz kod ponownie.' });
    }
    const mode = getAuthMode();
    if (mode !== 'setup_required') {
      return res.status(409).json({
        ok: false,
        code: 'ALREADY_CONFIGURED',
        error:
          mode === 'env_token'
            ? 'OPERATOR_TOKEN jest już ustawiony w zmiennych środowiskowych serwera — zaloguj się nim.'
            : 'Hasło operatora zostało już skonfigurowane — użyj formularza logowania.',
      });
    }
    if (!matchesSecret(req.body?.setupKey, env.OPERATOR_SETUP_KEY?.trim() || '')) {
      return res.status(403).json({ ok:false, error:'Wymagany klucz pierwszej konfiguracji OPERATOR_SETUP_KEY (min. 32 znaki) lub ustaw OPERATOR_TOKEN w Secrets i uruchom ponownie.' });
    }
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < MIN_SETUP_PASSCODE_LENGTH || passcode.length > 256) {
      return res.status(400).json({
        ok: false,
        code: 'WEAK_PASSCODE',
        error: `Hasło operatora musi mieć co najmniej ${MIN_SETUP_PASSCODE_LENGTH} znaków.`,
      });
    }

    const hashed = hashPasscode(passcode);
    let claimed = false;
    if (useEphemeral) {
      if (!ephemeralClaimedHash) {
        ephemeralClaimedHash = hashed;
        claimed = true;
      }
    } else {
      claimed = claimOperatorHashOnce(hashed);
    }

    if (!claimed) {
      return res.status(409).json({
        ok: false,
        code: 'ALREADY_CLAIMED',
        error: 'Hasło operatora zostało już wcześniej ustawione.',
      });
    }

    const { rawToken, expiresAt } = createSession();
    setSessionCookies(req, res, rawToken);
    return res.status(201).json({
      ok: true,
      sessionToken: rawToken,
      expiresAt,
      mode: 'claimed_passcode' as const,
    });
  });

  // Single-use short-lived ticket for authenticated WebSocket terminal connections in cookie-blocked iframes
  app.post('/api/auth/ws-ticket', (req, res) => {
    const auth = resolveAuthenticatedToken(req);
    if (!auth.token) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    const now = Date.now();
    for (const [k, v] of wsTickets) {
      if (v.expiresAt <= now) wsTickets.delete(k);
    }
    const ticket = randomBytes(24).toString('hex');
    const sessionHash = sha256Hex(auth.token);
    wsTickets.set(ticket, { sessionHash, expiresAt: now + WS_TICKET_LIFETIME_MS });
    return res.json({ ok: true, ticket, expiresInMs: WS_TICKET_LIFETIME_MS });
  });

  // WebSocket upgrade authorization (supports valid cookie with same-origin OR single-use ?ticket= from Bearer session)
  return (req: IncomingMessage) => {
    if (limited(req, 'ws', 20)) return null;
    if (req.headers.origin && !isSameOrigin(req)) return null;

    // 1. Single-use cryptographic ticket issued by authenticated POST /api/auth/ws-ticket
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const ticket = parsed.searchParams.get('ticket') || '';
      if (ticket) {
        const entry = wsTickets.get(ticket);
        wsTickets.delete(ticket); // strictly single-use
        if (entry && entry.expiresAt > Date.now()) {
          const sessionHash = entry.sessionHash;
          return () => {
            const now = Date.now();
            const memExp = memorySessions.get(sessionHash);
            if (typeof memExp === 'number' && memExp > now) return true;
            return !useEphemeral && hasValidOperatorSession(sessionHash, now);
          };
        }
        return null;
      }
    } catch {
      return null;
    }

    // 2. Cookie-authenticated WebSocket upgrade strictly requires same-origin
    if (!isSameOrigin(req)) return null;
    const auth = resolveAuthenticatedToken(req);
    if (auth.token) {
      const tokenCopy = auth.token;
      return () => isValidSessionToken(tokenCopy);
    }

    return null;
  };
}
