import { System2810CoordinatorDO } from './durableObject';
import { collectCloudflareServicesStatus, handleWorkerMcpHttp } from './mcpServer';
import { handleWorkerPreviewRelay } from './previewRelay';
import {
  buildWorkerCorsHeaders,
  buildWorkerSecurityHeaders,
  constantTimeSecretEquals,
  isWorkerJsonContentType,
  isWorkerRequestOriginAllowed,
  readBoundedRequestText,
  sha256Hex,
  signEdgeSessionToken,
  validateSafeExternalHttpsUrl,
  verifyWorkerApiAuth,
} from './security';
import type { CfExecutionContext, System2810Env } from './types';

export { System2810CoordinatorDO };

const memoryCaptchas = new Map<string, { hash: string; exp: number }>();

function generateEdgeCaptchaChallenge(): { id: string; digits: string; image: string } {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const digits = Array.from(bytes, (b) => String(b % 10)).join('');
  const id = `cfcap_${crypto.randomUUID().replace(/-/g, '')}`;
  const noiseBytes = new Uint8Array(12);
  crypto.getRandomValues(noiseBytes);
  const chars = digits
    .split('')
    .map((ch, i) => {
      const x = 18 + i * 26 + (noiseBytes[i] % 5) - 2;
      const y = 34 + (noiseBytes[i + 6] % 9) - 4;
      const rot = (noiseBytes[i] % 25) - 12;
      return `<text x="${x}" y="${y}" font-family="monospace" font-size="24" font-weight="700" fill="#e2e8f0" transform="rotate(${rot} ${x} ${y})">${ch}</text>`;
    })
    .join('');
  const l1 = 10 + (noiseBytes[0] % 26);
  const l2 = 16 + (noiseBytes[1] % 26);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="52" viewBox="0 0 180 52"><rect width="180" height="52" fill="#0f172a"/><line x1="6" y1="${l1}" x2="174" y2="${52 - l1}" stroke="#22d3ee" stroke-opacity="0.35" stroke-width="1.5"/><line x1="6" y1="${l2}" x2="174" y2="${l1}" stroke="#94a3b8" stroke-opacity="0.3" stroke-width="1"/>${chars}</svg>`;
  const image = `data:image/svg+xml;base64,${btoa(svg)}`;
  return { id, digits, image };
}

function jsonResponse(
  request: Request,
  env: System2810Env,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...buildWorkerCorsHeaders(request, env),
      ...extraHeaders,
    },
  });
}

function getCoordinatorStub(env: System2810Env) {
  if (!env.SYSTEM_2810_DO) return null;
  const id = env.SYSTEM_2810_DO.idFromName('system-2810-primary');
  return env.SYSTEM_2810_DO.get(id);
}

async function proxyToOriginIfConfigured(
  request: Request,
  env: System2810Env
): Promise<Response | null> {
  const rawOrigin = (env.ORIGIN_2809_URL || '').trim();
  if (!rawOrigin) return null;

  const allow = (env.ORIGIN_2809_ALLOWED_HOST || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const validated = validateSafeExternalHttpsUrl(rawOrigin, allow);
  if (!validated.ok) {
    return jsonResponse(request, env, 502, {
      ok: false,
      code: 'ORIGIN_2809_INVALID',
      error: validated.reason,
    });
  }

  const reqUrl = new URL(request.url);
  const targetUrl = new URL(reqUrl.pathname + reqUrl.search, validated.url.origin);
  const headers = new Headers(request.headers);
  headers.delete('host');

  const originToken = (env.ORIGIN_2809_TOKEN || '').trim();
  if (originToken) {
    headers.set('Authorization', `Bearer ${originToken}`);
  }
  if (env.CF_ORIGIN_ACCESS_CLIENT_ID && env.CF_ORIGIN_ACCESS_CLIENT_SECRET) {
    headers.set('CF-Access-Client-Id', env.CF_ORIGIN_ACCESS_CLIENT_ID);
    headers.set('CF-Access-Client-Secret', env.CF_ORIGIN_ACCESS_CLIENT_SECRET);
  }

  try {
    const resp = await fetch(targetUrl.toString(), {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
      redirect: 'manual',
    });
    if (resp.status === 101 || Boolean((resp as { webSocket?: unknown }).webSocket)) {
      return resp;
    }
    const outHeaders = new Headers(resp.headers);
    for (const [k, v] of Object.entries(buildWorkerCorsHeaders(request, env))) {
      outHeaders.set(k, v);
    }
    return new Response(resp.body, {
      status: resp.status,
      statusText: resp.statusText,
      headers: outHeaders,
    });
  } catch (err) {
    return jsonResponse(request, env, 502, {
      ok: false,
      code: 'ORIGIN_2809_UNREACHABLE',
      error: err instanceof Error ? err.message : 'Tunnel origin unreachable',
    });
  }
}

export async function handleWorkerFetch(
  request: Request,
  env: System2810Env,
  _ctx?: CfExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const workerName = (env.CLOUDFLARE_WORKER_NAME || 'system-2810').trim();

  // 1. Streamable HTTP MCP Endpoint (/mcp & legacy alias /api/mcp)
  if (path === '/mcp' || path === '/api/mcp') {
    return handleWorkerMcpHttp(request, env);
  }

  // 2. Outbound-Preview Relay (/api/relay/*)
  if (path.startsWith('/api/relay/')) {
    return handleWorkerPreviewRelay(request, env);
  }

  // 3. Public Liveness Health Probe (zero secrets / internal metadata leaked unauthenticated)
  if (path === '/api/health' && request.method === 'GET') {
    const auth = await verifyWorkerApiAuth(request, env, 'api');
    const basePayload = {
      ok: true,
      service: workerName,
      worker: workerName,
      mcpEndpoint: '/mcp',
      repository: env.GITHUB_REPOSITORY || 'u6930438163-code/2809',
      branch: env.GITHUB_BRANCH || 'main',
      independentFallbackSupported: Boolean((env.VLLM_BASE_URL || env.GPT_OSS_BASE_URL || env.ORIGIN_2809_URL || '').trim()),
      inferenceHostedAtEdge: false,
      services: {
        staticAssets: Boolean(env.ASSETS),
        durableObjectSqlite: Boolean(env.SYSTEM_2810_DO),
        kv: Boolean(env.SYSTEM_2810_KV),
        d1: Boolean(env.SYSTEM_2810_DB),
        workersAi: false,
        mcp: true,
      },
      timestamp: new Date().toISOString(),
    };
    if (!auth.authorized) {
      return jsonResponse(request, env, 200, basePayload);
    }
    const stub = getCoordinatorStub(env);
    const [arsdns, relay, cfServices] = await Promise.all([
      stub ? stub.fetch('https://do.internal/do/arsdns/status').then((r) => r.json()).catch(() => null) : Promise.resolve(null),
      stub ? stub.fetch('https://do.internal/do/relay/status').then((r) => r.json()).catch(() => null) : Promise.resolve(null),
      collectCloudflareServicesStatus(env, request.url).catch(() => null),
    ]);
    return jsonResponse(request, env, 200, {
      ...basePayload,
      legacyWorkerUrl: env.LEGACY_WORKER_URL || 'https://ship-2809-edge.bastilla-u6930438163.workers.dev',
      origin2809Configured: Boolean((env.ORIGIN_2809_URL || '').trim()),
      arsdns,
      relay,
      cloudflareServices: cfServices,
    });
  }

  // 4. Worker Operator Auth (/api/auth/captcha, /api/auth/status, /api/auth/login, /api/auth/logout)
  if (path === '/api/auth/captcha' && request.method === 'GET') {
    const stub = getCoordinatorStub(env);
    if (stub) {
      const ip = request.headers.get('cf-connecting-ip') || 'edge';
      const rl = (await stub
        .fetch('https://do.internal/do/rate-limit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: `captcha:${ip}`, windowMs: 60_000, maxRequests: 30 }),
        })
        .then((r) => r.json())
        .catch(() => ({ allowed: true }))) as { allowed?: boolean };
      if (rl.allowed === false) {
        return jsonResponse(request, env, 429, { ok: false, error: 'Too many CAPTCHA requests.' });
      }
    }
    const ch = generateEdgeCaptchaChallenge();
    const answerHash = await sha256Hex(`${ch.id}:${ch.digits}`);
    const exp = Date.now() + 180_000;
    if (env.SYSTEM_2810_KV) {
      await env.SYSTEM_2810_KV.put(`captcha:${ch.id}`, JSON.stringify({ hash: answerHash, exp }), {
        expirationTtl: 180,
      }).catch(() => {});
    } else {
      if (memoryCaptchas.size >= 256) {
        const oldest = memoryCaptchas.keys().next().value;
        if (oldest) memoryCaptchas.delete(oldest);
      }
      memoryCaptchas.set(ch.id, { hash: answerHash, exp });
    }
    return jsonResponse(request, env, 200, { captchaId: ch.id, image: ch.image });
  }

  if (path === '/api/auth/status' && request.method === 'GET') {
    const auth = await verifyWorkerApiAuth(request, env, 'api');
    const operatorConfigured = (env.OPERATOR_TOKEN || '').trim().length >= 32;
    const mode = operatorConfigured ? 'env_token' : 'setup_required';
    return jsonResponse(request, env, 200, {
      authenticated: auth.authorized,
      transport: auth.authorized ? 'bearer' : null,
      mode,
      configured: operatorConfigured,
      minLength: operatorConfigured ? 32 : 12,
      needsSetup: !operatorConfigured,
      worker: workerName,
      edgeAuth: true,
      originConfigured: Boolean((env.ORIGIN_2809_URL || '').trim()),
    });
  }

  if (path === '/api/auth/login' && request.method === 'POST') {
    const stub = getCoordinatorStub(env);
    if (stub) {
      const ip = request.headers.get('cf-connecting-ip') || 'edge';
      const rl = (await stub
        .fetch('https://do.internal/do/rate-limit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: `login:${ip}`, windowMs: 60_000, maxRequests: 15 }),
        })
        .then((r) => r.json())
        .catch(() => ({ allowed: true }))) as { allowed?: boolean };
      if (rl.allowed === false) {
        return jsonResponse(request, env, 429, {
          ok: false,
          error: 'Zbyt wiele prób logowania. Odczekaj minutę i spróbuj ponownie.',
        });
      }
    }
    if (!isWorkerRequestOriginAllowed(request, env)) {
      return jsonResponse(request, env, 403, { ok: false, error: 'Origin denied' });
    }
    if (!isWorkerJsonContentType(request)) {
      return jsonResponse(request, env, 415, { ok: false, error: 'Content-Type application/json required' });
    }
    const operatorSecret = (env.OPERATOR_TOKEN || '').trim();
    if (operatorSecret.length < 32) {
      const originProxy = await proxyToOriginIfConfigured(request, env);
      if (originProxy) return originProxy;
      return jsonResponse(request, env, 503, {
        ok: false,
        code: 'OPERATOR_TOKEN_UNCONFIGURED',
        error: 'Ustaw sekret OPERATOR_TOKEN (>= 32 znaki) w Cloudflare Workerze system-2810 lub skonfiguruj ORIGIN_2809_URL.',
      });
    }
    const bounded = await readBoundedRequestText(request, 8192);
    if (!bounded.ok) {
      return jsonResponse(request, env, bounded.status, { ok: false, error: bounded.error });
    }
    const body = JSON.parse(bounded.text || '{}') as {
      token?: string;
      password?: string;
      captchaId?: string;
      captcha?: string;
      pin?: string;
    };
    if (typeof body.captchaId === 'string' && body.captchaId.trim()) {
      const cid = body.captchaId.trim();
      const enteredCaptcha = typeof body.captcha === 'string' ? body.captcha.trim() : '';
      const enteredPin = typeof body.pin === 'string' ? body.pin.trim() : '';
      let stored: { hash: string; exp: number } | null = null;
      if (env.SYSTEM_2810_KV) {
        const raw = await env.SYSTEM_2810_KV.get(`captcha:${cid}`, 'text').catch(() => null);
        await env.SYSTEM_2810_KV.delete(`captcha:${cid}`).catch(() => {});
        if (typeof raw === 'string') {
          try {
            stored = JSON.parse(raw) as { hash: string; exp: number };
          } catch {
            stored = null;
          }
        }
      } else {
        stored = memoryCaptchas.get(cid) ?? null;
        memoryCaptchas.delete(cid);
      }
      const expectedHash = await sha256Hex(`${cid}:${enteredCaptcha}`);
      if (!stored || stored.exp <= Date.now() || stored.hash !== expectedHash || enteredPin !== '2809') {
        return jsonResponse(request, env, 401, {
          ok: false,
          error: 'Błędny kod lub CAPTCHA. Przepisz nowy obrazek i wpisz kod ponownie.',
        });
      }
    }
    const candidate = (body.token || body.password || '').trim();
    if (!(await constantTimeSecretEquals(candidate, operatorSecret))) {
      return jsonResponse(request, env, 401, { ok: false, error: 'Nieprawidłowy token operatora SYSTEM 2810.' });
    }
    const exp = Date.now() + 12 * 3600_000;
    const sessionToken = await signEdgeSessionToken(operatorSecret, exp);
    const cookieName = url.protocol === 'https:' ? '__Host-bastilla' : 'bastilla_session';
    const secureFlag = url.protocol === 'https:' ? '; Secure; SameSite=None; Partitioned' : '; SameSite=Lax';
    return jsonResponse(
      request,
      env,
      200,
      {
        ok: true,
        sessionToken,
        mode: 'env_token',
        worker: workerName,
        expiresAt: new Date(exp).toISOString(),
      },
      {
        'Set-Cookie': `${cookieName}=${sessionToken}; Path=/; HttpOnly; Max-Age=43200${secureFlag}`,
      }
    );
  }

  if (path === '/api/auth/logout' && request.method === 'POST') {
    const cookieName = url.protocol === 'https:' ? '__Host-bastilla' : 'bastilla_session';
    const secureFlag = url.protocol === 'https:' ? '; Secure; SameSite=None; Partitioned' : '; SameSite=Lax';
    return jsonResponse(
      request,
      env,
      200,
      { ok: true },
      {
        'Set-Cookie': `${cookieName}=; Path=/; HttpOnly; Max-Age=0${secureFlag}`,
      }
    );
  }

  // 5. All other /api/* and /ws/* routes require authentication on Edge
  if (path.startsWith('/api/') || path.startsWith('/ws/')) {
    if (request.method === 'OPTIONS') {
      if (!isWorkerRequestOriginAllowed(request, env)) {
        return jsonResponse(request, env, 403, { ok: false, code: 'ORIGIN_DENIED' });
      }
      return new Response(null, { status: 204, headers: buildWorkerCorsHeaders(request, env) });
    }

    const isWsUpgrade =
      path === '/ws/terminal' && request.headers.get('upgrade')?.toLowerCase() === 'websocket';
    const wsTicket = isWsUpgrade ? (url.searchParams.get('ticket') || '').trim() : '';

    if (isWsUpgrade && wsTicket.length >= 32) {
      if (!isWorkerRequestOriginAllowed(request, env)) {
        return jsonResponse(request, env, 403, { ok: false, code: 'ORIGIN_DENIED' });
      }
      const proxiedWs = await proxyToOriginIfConfigured(request, env);
      if (proxiedWs) return proxiedWs;
      return jsonResponse(request, env, 503, {
        ok: false,
        code: 'ORIGIN_2809_UNCONFIGURED',
        worker: workerName,
        error:
          'Terminal WebSocket wymaga skonfigurowania tunelu ORIGIN_2809_URL lub bezpośredniego VITE_WS_BASE_URL.',
      });
    }

    const auth = await verifyWorkerApiAuth(request, env, 'api');
    if (!auth.authorized) {
      return jsonResponse(request, env, auth.status, { ok: false, code: auth.code, error: auth.error });
    }

    const stub = getCoordinatorStub(env);

    // Local Edge DO endpoints for ASDNS & WAL Deterministic Sync
    if (path === '/api/arsdns/status' && request.method === 'GET' && stub) {
      const data = await stub.fetch('https://do.internal/do/arsdns/status').then((r) => r.json());
      return jsonResponse(request, env, 200, data);
    }

    if (path === '/api/arsdns/verify' && request.method === 'POST' && stub) {
      const raw = await readBoundedRequestText(request, 32 * 1024);
      if (!raw.ok) return jsonResponse(request, env, raw.status, { ok: false, error: raw.error });
      const data = await stub
        .fetch('https://do.internal/do/arsdns/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: raw.text || '{}',
        })
        .then((r) => r.json());
      return jsonResponse(request, env, 200, data);
    }

    if (path === '/api/system/wal-checkpoint' && request.method === 'POST' && stub) {
      const raw = await readBoundedRequestText(request, 16 * 1024);
      if (!raw.ok) return jsonResponse(request, env, raw.status, { ok: false, error: raw.error });
      const data = await stub
        .fetch('https://do.internal/do/wal/checkpoint', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: raw.text || '{}',
        })
        .then((r) => r.json());
      return jsonResponse(request, env, 200, data);
    }

    if (path === '/api/cloudflare/services' && request.method === 'GET') {
      const report = await collectCloudflareServicesStatus(env, request.url);
      return jsonResponse(request, env, 200, { ok: true, ...report });
    }

    if (path === '/api/d1/audit' && request.method === 'GET') {
      if (!env.SYSTEM_2810_DB) {
        return jsonResponse(request, env, 503, { ok: false, code: 'D1_UNBOUND' });
      }
      const rows = await env.SYSTEM_2810_DB.prepare(
        'SELECT id, method, tool_name, principal, ok, detail, ts FROM mcp_audit_log ORDER BY id DESC LIMIT ?'
      )
        .bind(25)
        .all();
      return jsonResponse(request, env, 200, { ok: true, rows: rows.results || [] });
    }

    // Forward full-stack OS routes (chat, SSH terminal, PDF, local files) to optional Origin Tunnel
    const proxied = await proxyToOriginIfConfigured(request, env);
    if (proxied) return proxied;

    return jsonResponse(request, env, 503, {
      ok: false,
      code: 'ORIGIN_2809_UNCONFIGURED',
      worker: workerName,
      error:
        'Ten endpoint wymaga połączenia Cloudflare Tunnel z niezależnym backendem Node SYSTEM 2810 (ORIGIN_2809_URL) lub uruchomienia w trybie fallback Node.',
    });
  }

  // 6. Serve built React/Vite SPA static assets from Cloudflare Static Assets (ASSETS)
  if (env.ASSETS) {
    const assetResp = await env.ASSETS.fetch(request);
    const headers = new Headers(assetResp.headers);
    for (const [k, v] of Object.entries(buildWorkerSecurityHeaders(false))) {
      headers.set(k, v);
    }
    return new Response(assetResp.body, {
      status: assetResp.status,
      statusText: assetResp.statusText,
      headers,
    });
  }

  return new Response('SYSTEM 2810 Edge Worker active. Static ASSETS binding missing in test harness.', {
    status: 200,
    headers: buildWorkerSecurityHeaders(false),
  });
}

export default {
  fetch: handleWorkerFetch,
};
