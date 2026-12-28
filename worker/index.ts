import { forwardPreviewRelay, isPreviewRelayPath } from './previewRelay';
import { forwardOriginApi, isOriginApiPath } from './originApi';
import { ShipAgentCoordinatorDO } from './durableObject';
import { executeMcpTool, handleMcpStreamableHttpRequest } from './mcpServer';
import {
  buildWorkerCorsHeaders,
  buildWorkerSecurityHeaders,
  isWorkerJsonContentType,
  isWorkerRequestOriginAllowed,
  readBoundedRequestText,
  sanitizeStorageKey,
  validateSafeExternalHttpsUrl,
  verifyWorkerApiAuth,
} from './security';
import type {
  CfExecutionContext,
  CfMessageBatch,
  CfScheduledController,
  ShipWorkerEnv,
} from './types';

export { ShipAgentCoordinatorDO };

async function checkDoRateLimit(
  env: ShipWorkerEnv,
  clientKey: string
): Promise<{ allowed: boolean; retryAfterSeconds: number; unavailable?: boolean }> {
  if (!env.SHIP_AGENT_DO) {
    return { allowed: false, retryAfterSeconds: 1, unavailable: true };
  }
  try {
    const id = env.SHIP_AGENT_DO.idFromName('ship-2809-primary');
    const stub = env.SHIP_AGENT_DO.get(id);
    const res = await stub.fetch('https://do.internal/do/rate-limit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: clientKey, windowMs: 60_000, maxRequests: 120 }),
    });
    if (!res.ok) return { allowed: false, retryAfterSeconds: 1, unavailable: true };
    const data = (await res.json()) as { allowed?: boolean; retryAfterSeconds?: number };
    return {
      allowed: data.allowed === true,
      retryAfterSeconds: Number(data.retryAfterSeconds || 0),
    };
  } catch {
    return { allowed: false, retryAfterSeconds: 1, unavailable: true };
  }
}

export default {
  async fetch(request: Request, env: ShipWorkerEnv, _ctx: CfExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const corsHeaders = buildWorkerCorsHeaders(request, env);

    if (request.method === 'TRACE' || request.method === 'TRACK') {
      return Response.json(
        { ok: false, error: 'Method Not Allowed' },
        { status: 405, headers: corsHeaders }
      );
    }

    if (isPreviewRelayPath(url.pathname)) return forwardPreviewRelay(request, env);

    if (isOriginApiPath(url.pathname)) {
      if (request.method === 'OPTIONS') return forwardOriginApi(request, env);
      const auth = await verifyWorkerApiAuth(request, env, 'mcp');
      if (!auth.authorized) {
        return Response.json({ ok: false, code: auth.code }, { status: auth.status, headers: corsHeaders });
      }
      const rate = await checkDoRateLimit(env, `origin:${request.headers.get('cf-connecting-ip') || 'edge'}`);
      if (!rate.allowed) {
        return Response.json(
          { ok: false, code: rate.unavailable ? 'RATE_LIMIT_UNAVAILABLE' : 'RATE_LIMITED' },
          {
            status: rate.unavailable ? 503 : 429,
            headers: { ...corsHeaders, 'Retry-After': String(Math.max(1, rate.retryAfterSeconds)) },
          }
        );
      }
      return forwardOriginApi(request, env);
    }

    // 0. Minimal public edge health & fail-closed VPN-only guards
    if (url.pathname === '/api/health') {
      return Response.json(
        {
          ok: true,
          status: 'edge-fail-closed',
          onlyVpnAllowed: true,
          cleartextBlocked: true,
          channelLocked: 'chan_gpt_oss',
          modelLocked: 'openai/gpt-oss-20b',
          revision: 'edge-8e0da9ee',
        },
        { status: 200, headers: corsHeaders }
      );
    }

    if (url.pathname === '/api/vpn/status' || url.pathname === '/api/telemetry') {
      const auth = await verifyWorkerApiAuth(request, env, 'api');
      if (!auth.authorized) {
        return Response.json(
          { ok: false, code: auth.code, error: auth.error || 'Autoryzacja wymagana.' },
          { status: auth.status, headers: corsHeaders }
        );
      }
      if (url.pathname === '/api/vpn/status' && url.searchParams.get('revision') === '1') {
        return Response.json(
          { revision: 'edge-8e0da9ee' },
          { status: 200, headers: { ...corsHeaders, 'Cache-Control': 'no-store' } }
        );
      }
      return Response.json(
        {
          ok: true,
          status: 'edge-authenticated',
          onlyVpnAllowed: true,
          cleartextBlocked: true,
          channelLocked: 'chan_gpt_oss',
          modelLocked: 'openai/gpt-oss-20b',
          revision: 'edge-8e0da9ee',
          tunnel: {
            status: 'disconnected',
            tunnelId: 'edge-fail-closed',
            onlyVpnAllowed: true,
            cleartextBlocked: true,
            clientVpnIp: '10.28.9.10',
            peerVpnIp: '10.28.9.1',
            connectedAt: null,
            rxPackets: 0,
            txPackets: 0,
            blockedAttempts: 0,
            externalWireGuard: { configured: false, endpoint: null },
          },
          shipTelemetry: {
            hullIntegrityPct: 100,
            shieldStrengthPct: 98,
            propulsionMode: 'ION_CRUISE',
            reactorOutputMw: 480,
          },
          computerTelemetry: {
            defenseState: {
              cloakMode: 'PHANTOM_ZERO_TRACE',
              armedTrapsCount: 6,
              totalTrappedCount: 0,
              antiSphereShield: {
                phaseInversionPct: 100,
                cloakMode: 'PHANTOM_ZERO_TRACE',
                steradiansMasked: '4π sr',
                radarCrossSectionSqM: 0,
                stealthAttenuationDb: -99.4,
              },
            },
            chatModel: {
              status: 'OFFLINE',
              modelId: 'openai/gpt-oss-20b',
              contextWindowTokens: 32768,
              totalCalls: 0,
            },
          },
        },
        { status: 200, headers: corsHeaders }
      );
    }

    if (
      url.pathname === '/api/vpn/handshake' ||
      url.pathname === '/api/chat' ||
      url.pathname.startsWith('/api/chat/') ||
      url.pathname === '/api/factory-reset'
    ) {
      return Response.json(
        {
          ok: false,
          code: 'VPN_E2E_REQUIRED',
          error:
            'Zablokowano (403 fail-closed): jedyną dozwoloną drogą komunikacji jest szyfrowany tunel VPN E2E (chan_gpt_oss / GPT-OSS 20B) na hoście origin 2809.',
        },
        { status: 403, headers: corsHeaders }
      );
    }

    // 1. MCP Streamable HTTP endpoint (protected by DO rate limiting as well)
    if (url.pathname === '/mcp') {
      if (request.method !== 'OPTIONS') {
        const auth = await verifyWorkerApiAuth(request, env, 'mcp');
        if (!auth.authorized) {
          return Response.json({ ok: false, code: auth.code }, { status: auth.status, headers: corsHeaders });
        }
        const clientIp = request.headers.get('cf-connecting-ip') || 'edge-mcp';
        const rate = await checkDoRateLimit(env, `mcp:${clientIp}`);
        if (!rate.allowed) {
          return Response.json(
            { ok: false, code: 'RATE_LIMITED', error: 'Przekroczono limit żądań MCP.' },
            {
              status: rate.unavailable ? 503 : 429,
              headers: { ...corsHeaders, 'Retry-After': String(Math.max(1, rate.retryAfterSeconds)) },
            }
          );
        }
      }
      return handleMcpStreamableHttpRequest(request, env);
    }

    // 2. WebSocket endpoint routed via Durable Object (ShipAgentCoordinatorDO)
    if (url.pathname === '/ws') {
      const auth = await verifyWorkerApiAuth(request, env, 'api');
      if (!auth.authorized) {
        return Response.json({ ok: false, code: auth.code }, { status: auth.status, headers: corsHeaders });
      }
      if (!isWorkerRequestOriginAllowed(request, env)) {
        return Response.json(
          { ok: false, code: 'CORS_ORIGIN_DENIED', error: 'Niedozwolony Origin dla WebSocket.' },
          { status: 403, headers: corsHeaders }
        );
      }
      if (!env.SHIP_AGENT_DO) {
        return Response.json(
          { ok: false, code: 'DO_UNBOUND', error: 'Durable Object SHIP_AGENT_DO nie jest powiązany.' },
          { status: 503, headers: corsHeaders }
        );
      }
      const id = env.SHIP_AGENT_DO.idFromName('ship-2809-primary');
      return env.SHIP_AGENT_DO.get(id).fetch(request);
    }

    // 3. Public minimal Cloudflare Edge Health Check (reflects true binding availability only)
    if (url.pathname === '/api/cf/health' && request.method === 'GET') {
      return Response.json(
        {
          ok: true,
          worker: env.CLOUDFLARE_WORKER_NAME || 'ship-2809-edge',
          accountIdConfigured: Boolean((env.CLOUDFLARE_ACCOUNT_ID || '').trim()),
          bindings: {
            kv: Boolean(env.SHIP_KV),
            d1: Boolean(env.SHIP_DB),
            durableObject: Boolean(env.SHIP_AGENT_DO),
            r2: Boolean(env.SHIP_R2),
            queue: Boolean(env.SHIP_QUEUE),
            aiGatewayConfigured: Boolean((env.CF_AI_GATEWAY_URL || '').trim()),
          },
          ts: new Date().toISOString(),
        },
        { status: 200, headers: { ...corsHeaders, 'Cache-Control': 'no-store' } }
      );
    }

    // 4. Protected Cloudflare Worker REST API
    if (url.pathname.startsWith('/api/cf/')) {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders });
      }

      const auth = await verifyWorkerApiAuth(request, env, 'api');
      if (!auth.authorized) {
        return Response.json(
          { ok: false, code: auth.code, error: auth.error },
          { status: auth.status, headers: corsHeaders }
        );
      }

      const clientIp = request.headers.get('cf-connecting-ip') || 'edge-client';
      const rate = await checkDoRateLimit(env, clientIp);
      if (!rate.allowed) {
        return Response.json(
          { ok: false, code: 'RATE_LIMITED', error: 'Przekroczono limit żądań do Cloudflare Worker.' },
          {
            status: rate.unavailable ? 503 : 429,
            headers: { ...corsHeaders, 'Retry-After': String(Math.max(1, rate.retryAfterSeconds)) },
          }
        );
      }

      if (url.pathname === '/api/cf/diagnostics' && request.method === 'GET') {
        const diag = await executeMcpTool('ship_diagnostics', {}, env);
        let doState: unknown = null;
        if (env.SHIP_AGENT_DO) {
          const stub = env.SHIP_AGENT_DO.get(env.SHIP_AGENT_DO.idFromName('ship-2809-primary'));
          const doRes = await stub.fetch('https://do.internal/do/state');
          doState = await doRes.json().catch(() => null);
        }
        return Response.json(
          { ok: !diag.isError, diagnostics: diag.data, durableObject: doState },
          { status: diag.isError ? 500 : 200, headers: { ...corsHeaders, 'Cache-Control': 'no-store' } }
        );
      }

      if (url.pathname === '/api/cf/memory') {
        if (request.method === 'GET') {
          const key = url.searchParams.get('key') || undefined;
          const res = await executeMcpTool('ship_memory_read', key ? { key } : {}, env);
          return Response.json(
            { ok: !res.isError, result: res.data },
            { status: res.isError ? 404 : 200, headers: corsHeaders }
          );
        }
        if (request.method === 'POST') {
          if (!isWorkerJsonContentType(request)) {
            return Response.json(
              { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE', error: 'Wymagany nagłówek Content-Type: application/json.' },
              { status: 415, headers: corsHeaders }
            );
          }
          const bounded = await readBoundedRequestText(request, 128 * 1024);
          if (!bounded.ok) {
            return Response.json({ ok: false, code: 'PAYLOAD_TOO_LARGE', error: bounded.error }, { status: bounded.status, headers: corsHeaders });
          }
          let body: Record<string, unknown> | null = null;
          try {
            body = JSON.parse(bounded.text) as Record<string, unknown>;
          } catch {
            body = null;
          }
          if (!body || typeof body.key !== 'string') {
            return Response.json({ ok: false, error: 'Wymagane pola key oraz value.' }, { status: 400, headers: corsHeaders });
          }
          const res = await executeMcpTool(
            'ship_memory_write',
            { key: body.key, value: body.value, scope: body.scope },
            env
          );
          return Response.json(
            { ok: !res.isError, result: res.data },
            { status: res.isError ? 400 : 200, headers: corsHeaders }
          );
        }
      }

      if (url.pathname === '/api/cf/files' && request.method === 'GET') {
        const prefix = url.searchParams.get('prefix') || '';
        const res = await executeMcpTool('ship_files_list', { prefix }, env);
        const errData = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>;
        return Response.json(
          res.isError
            ? {
                ok: false,
                code: errData.code || 'R2_ERROR',
                error: errData.error || 'R2 niedostępne.',
                result: res.data,
              }
            : { ok: true, result: res.data },
          { status: res.isError ? 503 : 200, headers: corsHeaders }
        );
      }

      if (url.pathname.startsWith('/api/cf/files/')) {
        if (!env.SHIP_R2) {
          return Response.json(
            {
              ok: false,
              code: 'R2_UNAVAILABLE_BILLING_OR_BINDING',
              error: 'R2 Storage nie jest powiązane lub wymaga aktywnego billingu na koncie Cloudflare.',
            },
            { status: 503, headers: corsHeaders }
          );
        }
        const rawKey = decodeURIComponent(url.pathname.slice('/api/cf/files/'.length));
        const safeKey = sanitizeStorageKey(rawKey);
        if (!safeKey) {
          return Response.json({ ok: false, error: 'Nieprawidłowa ścieżka pliku R2.' }, { status: 400, headers: corsHeaders });
        }
        if (request.method === 'GET') {
          const obj = await env.SHIP_R2.get(safeKey);
          if (!obj) {
            return Response.json({ ok: false, error: 'Nie znaleziono pliku w R2.' }, { status: 404, headers: corsHeaders });
          }
          const text = await obj.text();
          return Response.json(
            { ok: true, key: safeKey, size: obj.size, etag: obj.etag, content: text },
            { status: 200, headers: corsHeaders }
          );
        }
        if (request.method === 'PUT') {
          const bounded = await readBoundedRequestText(request, 512 * 1024);
          if (!bounded.ok) {
            return Response.json({ ok: false, code: 'PAYLOAD_TOO_LARGE', error: bounded.error }, { status: bounded.status, headers: corsHeaders });
          }
          const res = await executeMcpTool('ship_file_write', { key: safeKey, content: bounded.text }, env);
          return Response.json(
            { ok: !res.isError, result: res.data },
            { status: res.isError ? 400 : 200, headers: corsHeaders }
          );
        }
      }

      if (url.pathname === '/api/cf/jobs') {
        if (request.method === 'GET') {
          if (!env.SHIP_DB) {
            return Response.json({ ok: false, error: 'Powiązanie D1 (SHIP_DB) jest niedostępne.' }, { status: 503, headers: corsHeaders });
          }
          const rows = await env.SHIP_DB.prepare(
            'SELECT id, kind, status, created_at, updated_at FROM async_jobs ORDER BY created_at DESC LIMIT 25'
          ).all();
          return Response.json({ ok: true, jobs: rows.results }, { status: 200, headers: corsHeaders });
        }
        if (request.method === 'POST') {
          if (!isWorkerJsonContentType(request)) {
            return Response.json(
              { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE', error: 'Wymagany nagłówek Content-Type: application/json.' },
              { status: 415, headers: corsHeaders }
            );
          }
          const bounded = await readBoundedRequestText(request, 128 * 1024);
          if (!bounded.ok) {
            return Response.json({ ok: false, code: 'PAYLOAD_TOO_LARGE', error: bounded.error }, { status: bounded.status, headers: corsHeaders });
          }
          let body: Record<string, unknown> | null = null;
          try {
            body = JSON.parse(bounded.text) as Record<string, unknown>;
          } catch {
            body = null;
          }
          if (!body || typeof body.kind !== 'string') {
            return Response.json({ ok: false, error: 'Wymagane pole kind.' }, { status: 400, headers: corsHeaders });
          }
          const res = await executeMcpTool('ship_job_enqueue', body, env);
          return Response.json(
            { ok: !res.isError, result: res.data },
            { status: res.isError ? 400 : 202, headers: corsHeaders }
          );
        }
      }

      if (url.pathname === '/api/cf/ai-gateway/probe' && request.method === 'POST') {
        const gatewayUrl = (env.CF_AI_GATEWAY_URL || '').trim();
        if (!gatewayUrl) {
          return Response.json(
            { ok: false, code: 'AI_GATEWAY_UNCONFIGURED', error: 'Brak zmiennej CF_AI_GATEWAY_URL.' },
            { status: 503, headers: corsHeaders }
          );
        }
        const safeUrl = validateSafeExternalHttpsUrl(gatewayUrl, ['gateway.ai.cloudflare.com']);
        if (!safeUrl.ok) {
          return Response.json(
            { ok: false, code: 'SSRF_BLOCKED', error: safeUrl.reason },
            { status: 400, headers: corsHeaders }
          );
        }
        return Response.json(
          {
            ok: true,
            mode: 'diagnostics_only_preserve_existing_ai',
            gatewayHost: safeUrl.url.host,
            gatewayPathPrefix: safeUrl.url.pathname,
            note: 'AI Gateway służy wyłącznie opcjonalnej diagnostyce — istniejący silnik SI Statku 2809 pozostaje nienaruszony.',
          },
          { status: 200, headers: corsHeaders }
        );
      }

      return Response.json({ ok: false, error: 'Nieznany endpoint Cloudflare Worker API.' }, { status: 404, headers: corsHeaders });
    }

    // 5. Static frontend assets (Cloudflare Workers Assets)
    if (env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(request);
      const patchedHeaders = new Headers(assetRes.headers);
      for (const [k, v] of Object.entries(buildWorkerSecurityHeaders(false))) {
        patchedHeaders.set(k, v);
      }
      return new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers: patchedHeaders,
      });
    }

    return Response.json(
      {
        ok: true,
        service: env.CLOUDFLARE_WORKER_NAME || 'ship-2809-edge',
        endpoints: ['/api/cf/health', '/api/cf/diagnostics', '/api/cf/memory', '/api/cf/files', '/api/cf/jobs', '/mcp', '/ws'],
      },
      { status: 200, headers: corsHeaders }
    );
  },

  async scheduled(controller: CfScheduledController, env: ShipWorkerEnv, _ctx: CfExecutionContext): Promise<void> {
    const now = new Date().toISOString();
    const id = `cron-${crypto.randomUUID()}`;
    if (env.SHIP_KV) {
      await env.SHIP_KV.put('cron:last_heartbeat', now, { expirationTtl: 86_400 });
    }
    if (env.SHIP_DB) {
      await env.SHIP_DB.prepare(
        'INSERT INTO system_events (id, source, level, summary, payload_json, ts) VALUES (?, ?, ?, ?, ?, ?)'
      )
        .bind(id, 'cron-trigger', 'INFO', `Cron ${controller.cron} wykonał przegląd Statku 2809.`, JSON.stringify({ scheduledTime: controller.scheduledTime }), now)
        .run();
    }
  },

  async queue(batch: CfMessageBatch<Record<string, unknown>>, env: ShipWorkerEnv, _ctx: CfExecutionContext): Promise<void> {
    const now = new Date().toISOString();
    for (const msg of batch.messages) {
      const jobId = typeof msg.body?.jobId === 'string' ? msg.body.jobId : null;
      if (jobId && env.SHIP_DB) {
        await env.SHIP_DB.prepare(
          'UPDATE async_jobs SET status = ?, result_json = ?, updated_at = ? WHERE id = ?'
        )
          .bind('COMPLETED', JSON.stringify({ processedBy: batch.queue, completedAt: now }), now, jobId)
          .run();
      }
      msg.ack();
    }
  },
};
