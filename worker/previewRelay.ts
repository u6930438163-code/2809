import {
  buildWorkerCorsHeaders,
  constantTimeSecretEquals,
  extractBearerToken,
  isWorkerJsonContentType,
  isWorkerRequestOriginAllowed,
  readBoundedRequestText,
  sha256Hex,
} from './security';
import type { System2810Env } from './types';
import { makeRelayTestImage } from '../src/lib/relayMedia';
import { rawRelayAgentSecrets, relayHostConfiguration, RELAY_HOST_HEADER, RELAY_CREDENTIAL_HEADER, RELAY_LEGACY_HEADER, type RelayCredential } from '../src/lib/relayHosts';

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

type RelayAuth = { ok: boolean; status: number; code: string; hostCredential?: RelayCredential };
async function isValidRelayAgentToken(token: string, env: System2810Env): Promise<RelayAuth> {
  const config = relayHostConfiguration(env);
  if (config.error) return { ok: false, status: 503, code: config.error };
  if (!config.credentials.length) return { ok: false, status: 503, code: 'RELAY_AGENT_TOKEN_UNCONFIGURED' };
  if (!token) return { ok: false, status: 401, code: 'AUTH_BEARER_MISSING' };
  let credential: RelayCredential | undefined;
  for (const candidate of config.credentials) {
    if (await constantTimeSecretEquals(token, candidate.token)) credential = candidate;
  }
  return credential ? { ok: true, status: 200, code: 'OK', hostCredential: credential }
    : { ok: false, status: 401, code: 'INVALID_RELAY_AGENT_TOKEN' };
}

async function isValidRelayClientToken(token: string, env: System2810Env): Promise<{ ok: boolean; status: number; code: string }> {
  if (!token) {
    return { ok: false, status: 401, code: 'AUTH_BEARER_MISSING' };
  }

  for (const agentSecret of rawRelayAgentSecrets(env)) {
    if (await constantTimeSecretEquals(token, agentSecret)) return { ok: false, status: 403, code: 'AGENT_TOKEN_SCOPE_MISMATCH' };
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

  const auth: RelayAuth = isAgentRoute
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
    const maxBytes = subPath === 'agent/complete' ? 128 * 1024 : 32 * 1024;
    const bounded = await readBoundedRequestText(request, maxBytes);
    if (!bounded.ok) {
      return jsonWithCors(request, env, bounded.status, { ok: false, code: 'PAYLOAD_TOO_LARGE', error: bounded.error });
    }
    forwardedBody = bounded.text;
  }

  const internalHeaders = new Headers(request.method === 'POST' ? { 'Content-Type': 'application/json' } : undefined);
  // Administer identity only after bearer auth; caller-supplied identity headers are never forwarded.
  if (auth.hostCredential) {
    internalHeaders.set(RELAY_HOST_HEADER, auth.hostCredential.hostId);
    internalHeaders.set(RELAY_CREDENTIAL_HEADER, await sha256Hex(auth.hostCredential.token));
    internalHeaders.set(RELAY_LEGACY_HEADER, auth.hostCredential.legacy ? 'true' : 'false');
  }

  const doResp = await stub.fetch(`https://do.internal/do/relay/${subPath}`, {
    method: request.method,
    headers: internalHeaders,
    body: forwardedBody,
  });

  const text = await doResp.text();
  return new Response(text, {
    status: doResp.status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(doResp.headers.get('Retry-After') ? { 'Retry-After': doResp.headers.get('Retry-After')! } : {}),
      ...buildWorkerCorsHeaders(request, env),
    },
  });
}
