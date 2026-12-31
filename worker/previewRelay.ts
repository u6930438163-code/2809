import {
  buildWorkerCorsHeaders,
  constantTimeSecretEquals,
  extractBearerToken,
  isWorkerJsonContentType,
  isWorkerRequestOriginAllowed,
  readBoundedRequestText,
} from './security';
import type { System2810Env } from './types';
import { makeRelayTestImage } from '../src/lib/relayMedia';

function jsonWithCors(
  request: Request,
  env: System2810Env,
  status: number,
  body: unknown
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...buildWorkerCorsHeaders(request, env),
    },
  });
}

function getRelayStub(env: System2810Env) {
  if (!env.SYSTEM_2810_DO) return null;
  const id = env.SYSTEM_2810_DO.idFromName('system-2810-primary');
  return env.SYSTEM_2810_DO.get(id);
}

async function isValidRelayAgentToken(token: string, env: System2810Env): Promise<{ ok: boolean; status: number; code: string }> {
  const agentSecret = (env.RELAY_AGENT_TOKEN || '').trim();
  if (agentSecret.length < 32) {
    return { ok: false, status: 503, code: 'RELAY_AGENT_TOKEN_UNCONFIGURED' };
  }
  if (!token) {
    return { ok: false, status: 401, code: 'AUTH_BEARER_MISSING' };
  }

  // Enforce strict isolation: agent token must never match client/operator/LLM secrets
  const reserved = [
    env.OPERATOR_TOKEN,
    env.MCP_AUTH_TOKEN,
    env.MCP_WRITE_TOKEN,
    env.RELAY_CHATGPT_TOKEN,
    env.ORIGIN_2809_TOKEN,
    env.GEMINI_API_KEY,
    env.VLLM_API_KEY,
    env.GPT_OSS_API_KEY,
  ]
    .map((v) => (v || '').trim())
    .filter((v) => v.length >= 32);

  for (const r of reserved) {
    if (await constantTimeSecretEquals(agentSecret, r)) {
      return { ok: false, status: 503, code: 'RELAY_TOKEN_SCOPE_COLLISION' };
    }
  }

  const matches = await constantTimeSecretEquals(token, agentSecret);
  if (!matches) {
    return { ok: false, status: 401, code: 'INVALID_RELAY_AGENT_TOKEN' };
  }
  return { ok: true, status: 200, code: 'OK' };
}

async function isValidRelayClientToken(token: string, env: System2810Env): Promise<{ ok: boolean; status: number; code: string }> {
  if (!token) {
    return { ok: false, status: 401, code: 'AUTH_BEARER_MISSING' };
  }

  const agentSecret = (env.RELAY_AGENT_TOKEN || '').trim();
  if (agentSecret.length >= 32 && (await constantTimeSecretEquals(token, agentSecret))) {
    return { ok: false, status: 403, code: 'AGENT_TOKEN_SCOPE_MISMATCH' };
  }

  const allowedClientSecrets = [
    env.MCP_AUTH_TOKEN,
    env.MCP_WRITE_TOKEN,
    env.RELAY_CHATGPT_TOKEN,
    env.OPERATOR_TOKEN,
  ]
    .map((v) => (v || '').trim())
    .filter((v) => v.length >= 32);

  if (allowedClientSecrets.length === 0) {
    return { ok: false, status: 503, code: 'RELAY_CLIENT_TOKENS_UNCONFIGURED' };
  }

  for (const secret of allowedClientSecrets) {
    if (await constantTimeSecretEquals(token, secret)) {
      return { ok: true, status: 200, code: 'OK' };
    }
  }
  return { ok: false, status: 401, code: 'INVALID_RELAY_CLIENT_TOKEN' };
}

export async function handleWorkerPreviewRelay(request: Request, env: System2810Env): Promise<Response> {
  if (request.method === 'OPTIONS') {
    if (!isWorkerRequestOriginAllowed(request, env)) {
      return jsonWithCors(request, env, 403, { ok: false, code: 'ORIGIN_DENIED' });
    }
    return new Response(null, { status: 204, headers: buildWorkerCorsHeaders(request, env) });
  }

  if (!isWorkerRequestOriginAllowed(request, env)) {
    return jsonWithCors(request, env, 403, { ok: false, code: 'ORIGIN_DENIED' });
  }

  const url = new URL(request.url);
  const subPath = url.pathname.slice('/api/relay/'.length);
  // The DO's store-direct route is internal only; public clients cannot fabricate results.
  if (!['status','ask','result','agent/poll','agent/complete','media-test'].includes(subPath)) return jsonWithCors(request,env,404,{ok:false,code:'UNKNOWN_RELAY_PATH'});
  const token = extractBearerToken(request);
  const isAgentRoute = subPath === 'agent/poll' || subPath === 'agent/complete';

  const auth = isAgentRoute
    ? await isValidRelayAgentToken(token, env)
    : await isValidRelayClientToken(token, env);

  if (!auth.ok) {
    return jsonWithCors(request, env, auth.status, {
      ok: false,
      code: auth.code,
    });
  }

  if (subPath === 'media-test') {
    if (request.method !== 'GET') return jsonWithCors(request, env, 405, { ok: false, code: 'METHOD_NOT_ALLOWED' });
    // This verifies the Worker media transport, not availability of Bastilla or a model.
    const image = await makeRelayTestImage();
    return jsonWithCors(request, env, 200, {
      ok: true, source: 'system-2810 worker transport only', agent: 'system-2810-worker',
      inferenceUsed: false, image,
    });
  }

  const stub = getRelayStub(env);
  if (!stub) {
    return jsonWithCors(request, env, 503, {
      ok: false,
      code: 'DURABLE_OBJECT_UNCONFIGURED',
      error: 'SYSTEM_2810_DO Durable Object binding is missing.',
    });
  }

  let forwardedBody: string | undefined;
  if (request.method === 'POST') {
    if (!isWorkerJsonContentType(request)) {
      return jsonWithCors(request, env, 415, { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE' });
    }
    const maxBytes = subPath === 'agent/complete' ? 64 * 1024 : 32 * 1024;
    const bounded = await readBoundedRequestText(request, maxBytes);
    if (!bounded.ok) {
      return jsonWithCors(request, env, bounded.status, { ok: false, code: 'PAYLOAD_TOO_LARGE', error: bounded.error });
    }
    forwardedBody = bounded.text;
  }

  const doResp = await stub.fetch(`https://do.internal/do/relay/${subPath}`, {
    method: request.method,
    headers: request.method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
    body: forwardedBody,
  });

  const text = await doResp.text();
  return new Response(text, {
    status: doResp.status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...buildWorkerCorsHeaders(request, env),
    },
  });
}
