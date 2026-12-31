import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRelayImage, RELAY_IMAGE_PROVIDER, RELAY_IMAGE_MODEL, type RelayImage } from '../src/lib/relayMedia';
import {
  createPreviewRelayAgent,
  PREVIEW_EDGE,
  SYSTEM_2810_EDGE,
  resolvePreviewEdgeUrl,
  probePreviewRelayEdgeStatus,
  previewRelayCredentials,
} from './previewRelay';

interface RelayJob {
  id: string;
  question?: string;
  context?: string;
  kind?: unknown;
  state: 'queued' | 'claimed' | 'done' | 'failed';
  claim?: string;
  result?: { reply: string; model: string; provider: string; source: string; image?: RelayImage };
}

function createBridge2809Fixture(tokens: {
  agentToken: string;
  clientToken: string;
  chatgptToken: string;
}) {
  let now = Date.now();
  let lastPoll = 0;
  let forceOutage = false;
  const jobs: RelayJob[] = [];
  const ONLINE_TTL = 50_000;

  const handleEdgeRequest = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (forceOutage) {
      return Response.json({ ok: false, code: 'RELAY_UNAVAILABLE' }, { status: 503 });
    }
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const auth = new Headers(init?.headers).get('Authorization') || '';
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';

    if (url.pathname === '/api/relay/status') {
      if (bearer !== tokens.clientToken && bearer !== tokens.chatgptToken) {
        return Response.json({ ok: false, code: 'READ_TOKEN_REQUIRED' }, { status: 403 });
      }
      return Response.json({
        ok: true,
        mode: 'outbound-preview',
        agentOnline: lastPoll > 0 && now - lastPoll < ONLINE_TTL,
        lastContactAt: lastPoll ? new Date(lastPoll).toISOString() : null,
      });
    }

    if (url.pathname === '/api/relay/ask') {
      if (bearer !== tokens.clientToken && bearer !== tokens.chatgptToken) {
        return Response.json({ ok: false, code: 'READ_TOKEN_REQUIRED' }, { status: 403 });
      }
      if (!lastPoll || now - lastPoll >= ONLINE_TTL) {
        return Response.json({ ok: false, code: 'PREVIEW_OFFLINE' }, { status: 503 });
      }
      const body = JSON.parse(String(init?.body || '{}')) as {
        requestId: string;
        question: string;
        context?: string;
        kind?: unknown;
      };
      jobs.push({
        id: body.requestId,
        question: body.question,
        context: body.context || '',
        kind: body.kind,
        state: 'queued',
      });
      return Response.json({ ok: true, requestId: body.requestId, state: 'queued' }, { status: 202 });
    }

    if (url.pathname === '/api/relay/result') {
      if (bearer !== tokens.clientToken && bearer !== tokens.chatgptToken) {
        return Response.json({ ok: false, code: 'READ_TOKEN_REQUIRED' }, { status: 403 });
      }
      const body = JSON.parse(String(init?.body || '{}')) as { requestId: string };
      const job = jobs.find((j) => j.id === body.requestId);
      if (!job) {
        return Response.json({ ok: false, code: 'UNKNOWN_REQUEST' }, { status: 404 });
      }
      return Response.json(
        {
          ok: job.state !== 'failed',
          requestId: job.id,
          state: job.state,
          ...(job.state === 'done' ? { result: job.result } : {}),
        },
        { status: job.state === 'done' || job.state === 'failed' ? 200 : 202 }
      );
    }

    if (url.pathname === '/api/relay/agent/poll') {
      if (bearer !== tokens.agentToken) {
        return Response.json({ ok: false, code: 'AGENT_AUTH_REQUIRED' }, { status: 401 });
      }
      lastPoll = now;
      const queued = jobs.find((j) => j.state === 'queued');
      if (!queued) {
        return Response.json({ ok: true, job: null });
      }
      queued.state = 'claimed';
      queued.claim = crypto.randomUUID();
      const jobPayload = {
        requestId: queued.id,
        claim: queued.claim,
        question: queued.question,
        context: queued.context,
        kind: queued.kind,
      };
      delete queued.question;
      delete queued.context;
      return Response.json({ ok: true, job: jobPayload });
    }

    if (url.pathname === '/api/relay/agent/complete') {
      if (bearer !== tokens.agentToken) {
        return Response.json({ ok: false, code: 'AGENT_AUTH_REQUIRED' }, { status: 401 });
      }
      const body = JSON.parse(String(init?.body || '{}')) as {
        requestId: string;
        claim: string;
        success: boolean;
        result?: { reply: string; model: string; provider: string; image?: RelayImage };
      };
      const job = jobs.find((j) => j.id === body.requestId);
      if (!job || job.claim !== body.claim) {
        return Response.json({ ok: false, code: 'STALE_CLAIM' }, { status: 409 });
      }
      job.state = body.success ? 'done' : 'failed';
      if (body.success && body.result) {
        job.result = {
          ...body.result,
          source: job.kind === 'image_test' ? 'backend-generated diagnostic image' : 'actual configured model response through preview relay',
        };
      }
      return Response.json({ ok: true, state: job.state });
    }

    return Response.json({ ok: false, code: 'UNKNOWN_RELAY_PATH' }, { status: 404 });
  };

  return {
    transport: handleEdgeRequest as typeof fetch,
    setOutage(value: boolean) {
      forceOutage = value;
    },
    advance(ms: number) {
      now += ms;
    },
  };
}

test('previewRelayCredentials enforces token isolation and never fabricates configured status', () => {
  const client = 'c'.repeat(40);
  const backend = 'b'.repeat(40);
  const chatgpt = 's'.repeat(40);
  const agent = 'a'.repeat(40);

  assert.equal(previewRelayCredentials({ MCP_AUTH_TOKEN: client, BACKEND_AUTH_TOKEN: backend }), null);
  assert.equal(
    previewRelayCredentials({ MCP_AUTH_TOKEN: client, RELAY_AGENT_TOKEN: 'too-short' }),
    null
  );
  assert.equal(
    previewRelayCredentials({ MCP_AUTH_TOKEN: client, RELAY_AGENT_TOKEN: client }),
    null
  );
  assert.equal(
    previewRelayCredentials({ BACKEND_AUTH_TOKEN: backend, RELAY_AGENT_TOKEN: backend }),
    null
  );
  assert.equal(
    previewRelayCredentials({ RELAY_CHATGPT_TOKEN: chatgpt, RELAY_AGENT_TOKEN: chatgpt }),
    null
  );

  const valid = previewRelayCredentials({
    MCP_AUTH_TOKEN: client,
    BACKEND_AUTH_TOKEN: backend,
    RELAY_CHATGPT_TOKEN: chatgpt,
    RELAY_AGENT_TOKEN: agent,
  });
  assert.equal(valid?.agent, agent);
  assert.equal(valid?.client, client);

  // Even when only RELAY_AGENT_TOKEN is provisioned in AI Studio Secrets, agent auth is valid
  const agentOnly = previewRelayCredentials({ RELAY_AGENT_TOKEN: agent });
  assert.equal(agentOnly?.agent, agent);
});

test('outbound-preview transitions bridge from PREVIEW_OFFLINE/agentOnline=false to online and completes two-way ChatGPT <-> Bastilla Mitek round-trip', async () => {
  const agentToken = 'a'.repeat(40);
  const clientToken = 'c'.repeat(40);
  const chatgptToken = 's'.repeat(40);
  const fixture = createBridge2809Fixture({ agentToken, clientToken, chatgptToken });

  const ask = async (question: string, context: string) => ({
    reply: `Bastilla Mitek: ${question} [ctx:${context}] [secret:${agentToken}]`,
    model: 'gemini-3.5-flash-lite',
    provider: 'Google Gemini API (Fallback)',
    toolsInvoked: [{ name: 'host_inspect', ok: true }],
  });

  const relay = createPreviewRelayAgent(ask, fixture.transport, {
    RELAY_ENABLED: 'true',
    RELAY_AGENT_TOKEN: agentToken,
    MCP_AUTH_TOKEN: clientToken,
    RELAY_CHATGPT_TOKEN: chatgptToken,
  });

  // Before polling: edge reports agentOnline=false, PREVIEW_OFFLINE, UNKNOWN_REQUEST
  const offlineStatus = (await (
    await fixture.transport(`${PREVIEW_EDGE}/api/relay/status`, {
      headers: { Authorization: `Bearer ${chatgptToken}` },
    })
  ).json()) as { agentOnline: boolean };
  assert.equal(offlineStatus.agentOnline, false);

  const offlineAsk = await fixture.transport(`${PREVIEW_EDGE}/api/relay/ask`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${chatgptToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'req-offline-check-0001', question: 'Status?' }),
  });
  assert.equal(offlineAsk.status, 503);
  assert.equal(((await offlineAsk.json()) as { code: string }).code, 'PREVIEW_OFFLINE');

  const missingResult = await fixture.transport(`${PREVIEW_EDGE}/api/relay/result`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${chatgptToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'req-offline-check-0001' }),
  });
  assert.equal(missingResult.status, 404);
  assert.equal(((await missingResult.json()) as { code: string }).code, 'UNKNOWN_REQUEST');

  // Heartbeat / poll tick brings bridge online
  assert.equal(await relay.tick(), true);
  const onlineStatus = (await (
    await fixture.transport(`${PREVIEW_EDGE}/api/relay/status`, {
      headers: { Authorization: `Bearer ${chatgptToken}` },
    })
  ).json()) as { agentOnline: boolean };
  assert.equal(onlineStatus.agentOnline, true);

  // Two-way round trip from ChatGPT token -> bridge -> Bastilla Mitek -> result
  const queued = await fixture.transport(`${PREVIEW_EDGE}/api/relay/ask`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${chatgptToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requestId: 'req-chatgpt-mitek-0001',
      question: 'Sprawdź stan statku',
      context: 'ebon_hawk_28',
    }),
  });
  assert.equal(queued.status, 202);

  assert.equal(await relay.tick(), true);

  const resultResp = await fixture.transport(`${PREVIEW_EDGE}/api/relay/result`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${chatgptToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'req-chatgpt-mitek-0001' }),
  });
  assert.equal(resultResp.status, 200);
  const body = (await resultResp.json()) as {
    state: string;
    result: { reply: string; model: string; provider: string };
  };
  assert.equal(body.state, 'done');
  assert.match(body.result.reply, /Bastilla Mitek: Sprawdź stan statku/);
  assert.equal(body.result.reply.includes(agentToken), false);
  assert.equal(body.result.model, 'gemini-3.5-flash-lite');
  assert.equal(relay.getStatus().jobsCompleted, 1);
  relay.stop();
});

test('outbound-preview auto-reconnects after transient edge outage and rejects legacy /2809 commands', async () => {
  const agentToken = 'a'.repeat(40);
  const clientToken = 'c'.repeat(40);
  const chatgptToken = 's'.repeat(40);
  const fixture = createBridge2809Fixture({ agentToken, clientToken, chatgptToken });

  let modelCalls = 0;
  const relay = createPreviewRelayAgent(
    async (question) => {
      modelCalls++;
      return {
        reply: question,
        model: 'gpt-oss-20b',
        provider: 'Cloudflare Workers AI',
      };
    },
    fixture.transport,
    {
      RELAY_ENABLED: 'true',
      RELAY_AGENT_TOKEN: agentToken,
      MCP_AUTH_TOKEN: clientToken,
      RELAY_CHATGPT_TOKEN: chatgptToken,
    }
  );

  // Outage triggers error tracking without crashing
  fixture.setOutage(true);
  assert.equal(await relay.tick(), false);
  assert.equal(relay.getStatus().consecutiveFailures, 1);
  assert.equal(relay.getStatus().lastErrorCode, 'RELAY_HTTP_503');
  assert.equal(relay.getStatus().online, false);

  // Edge recovers -> reconnect tick clears error counter and brings bridge back online
  fixture.setOutage(false);
  assert.equal(await relay.tick(), true);
  assert.equal(relay.getStatus().consecutiveFailures, 0);
  assert.equal(relay.getStatus().lastErrorCode, null);

  // Legacy /2809 slash command is rejected without calling model
  await fixture.transport(`${PREVIEW_EDGE}/api/relay/ask`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${chatgptToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'req-legacy-cmd-0001', question: '/2809 cpu' }),
  });
  assert.equal(await relay.tick(), true);
  assert.equal(modelCalls, 0);
  assert.equal(relay.getStatus().jobsFailed, 1);

  const failedResult = (await (
    await fixture.transport(`${PREVIEW_EDGE}/api/relay/result`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${chatgptToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: 'req-legacy-cmd-0001' }),
    })
  ).json()) as { state: string };
  assert.equal(failedResult.state, 'failed');
  relay.stop();
});

test('reconnect reloads credentials, shares one poll and clears stale online after rejection', async t => {
  const env: NodeJS.ProcessEnv = {};
  let calls = 0;
  let reject = false;
  const relay = createPreviewRelayAgent(async () => { throw Error('unexpected job'); }, async () => {
    calls++;
    return reject ? Response.json({ok:false},{status:401}) : Response.json({ok:true,job:null});
  }, env);
  t.after(() => relay.stop());
  assert.equal(await relay.reconnect(),false);
  assert.equal(relay.getStatus().lastErrorCode,'RELAY_AGENT_TOKEN_MISSING');
  assert.equal(calls,0);
  env.RELAY_AGENT_TOKEN = crypto.randomBytes(32).toString('hex');
  assert.deepEqual(await Promise.all([relay.reconnect(),relay.reconnect()]),[true,true]);
  assert.equal(calls,1);
  assert.equal(relay.getStatus().online,true);
  reject = true;
  assert.equal(await relay.reconnect(),false);
  assert.equal(relay.getStatus().lastErrorCode,'RELAY_HTTP_401');
  assert.equal(relay.getStatus().online,false);
  assert.ok(!JSON.stringify(relay.getStatus()).includes(env.RELAY_AGENT_TOKEN));
  env.RELAY_ENABLED='false';
  assert.equal(await relay.reconnect(),false);
  assert.equal(relay.getStatus().lastErrorCode,'RELAY_DISABLED');
  assert.equal(calls,2);
});

test('rejects shared operator credentials and incomplete poll acknowledgements', async t => {
  const token = crypto.randomBytes(32).toString('hex');
  assert.equal(previewRelayCredentials({RELAY_AGENT_TOKEN:token,OPERATOR_TOKEN:token}),null);
  const relay = createPreviewRelayAgent(async () => { throw Error('unexpected job'); },
    async () => Response.json({ok:true}), {RELAY_AGENT_TOKEN:token});
  t.after(() => relay.stop());
  assert.equal(await relay.reconnect(),false);
  assert.equal(relay.getStatus().lastErrorCode,'RELAY_INVALID_RESPONSE');
});

test('watchdog activates on start, tracks lastHeartbeatAt and reconnectAttempts, and auto-recovers once credentials appear', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_000_000 });
  const env: NodeJS.ProcessEnv = {};
  let polls = 0;
  const relay = createPreviewRelayAgent(
    async () => {
      throw Error('unexpected job');
    },
    async () => {
      polls++;
      return Response.json({ ok: true, job: null });
    },
    env
  );
  t.after(() => relay.stop());

  relay.start();
  const initialStatus = relay.getStatus();
  assert.equal(initialStatus.watchdogActive, true);
  assert.equal(initialStatus.running, false);
  assert.equal(initialStatus.lastErrorCode, 'RELAY_AGENT_TOKEN_MISSING');
  assert.equal(initialStatus.lastHeartbeatAt, null);

  // Provision agent token later; watchdog tick reloads credentials and brings relay online
  env.RELAY_AGENT_TOKEN = crypto.randomBytes(32).toString('hex');
  t.mock.timers.tick(30_000);
  t.mock.timers.tick(0);
  for (let i = 0; i < 6; i++) await new Promise<void>((r) => setImmediate(r));

  const recoveredStatus = relay.getStatus();
  assert.ok(recoveredStatus.lastWatchdogAt);
  assert.equal(recoveredStatus.configured, true);
  assert.equal(recoveredStatus.running, true);
  assert.ok(polls >= 1);
  assert.ok(recoveredStatus.lastHeartbeatAt);
  assert.equal(recoveredStatus.online, true);
});



test('private connector does not silently follow the generic SYSTEM 2810 hosting URL', async () => {
  const agent = crypto.randomBytes(32).toString('hex');
  assert.equal(resolvePreviewEdgeUrl({ CLOUDFLARE_WORKER_URL: SYSTEM_2810_EDGE }), PREVIEW_EDGE);
  assert.equal(resolvePreviewEdgeUrl({ PREVIEW_RELAY_EDGE_URL: SYSTEM_2810_EDGE + '/' }), SYSTEM_2810_EDGE);
  const hostile = 'https://example.invalid';
  let calls = 0;
  const transport: typeof fetch = async () => { calls++; throw Error('unexpected network call'); };
  const env = { PREVIEW_RELAY_EDGE_URL: hostile, RELAY_AGENT_TOKEN: agent, MCP_AUTH_TOKEN: crypto.randomBytes(32).toString('hex') };
  const relay = createPreviewRelayAgent(async () => { throw Error('unexpected job'); }, transport, env);
  try {
    assert.equal(await relay.reconnect(), false);
    assert.equal(relay.getStatus().lastErrorCode, 'RELAY_EDGE_URL_INVALID');
    assert.equal((await probePreviewRelayEdgeStatus(transport, env)).errorCode, 'RELAY_EDGE_URL_INVALID');
    assert.equal(calls, 0);
  } finally { relay.stop(); }
});

test('relay status requires valid authenticated JSON and a fresh heartbeat; redirects are disabled', async () => {
  const token = crypto.randomBytes(32).toString('hex');
  const env = { MCP_AUTH_TOKEN: token };
  const probe = (response: Response) => probePreviewRelayEdgeStatus(async (input, init) => {
    assert.equal(String(input), PREVIEW_EDGE + '/api/relay/status');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer ' + token);
    return response;
  }, env);
  const fake = await probe(new Response('<html>not a relay</html>'));
  assert.equal(fake.reachable, false);
  assert.equal(fake.agentOnline, null);
  assert.equal(fake.errorCode, 'RELAY_INVALID_RESPONSE');
  const rejected = await probe(Response.json({ ok: false, agentOnline: true, code: 'AUTH_REQUIRED' }, {status: 401}));
  assert.equal(rejected.agentOnline, null);
  const stale = await probe(Response.json({ ok: true, agentOnline: true, lastContactAt: new Date(Date.now() - 120000).toISOString() }));
  assert.equal(stale.agentOnline, false);
  const fresh = await probe(Response.json({ ok: true, agentOnline: true, lastContactAt: new Date().toISOString() }));
  assert.equal(fresh.agentOnline, true);
  assert.equal(fresh.reachable, true);
});


test('preview relay transports a real backend PNG only for explicit image_test jobs, without calling the model', async () => {
  const agentToken = 'a'.repeat(40), clientToken = 'c'.repeat(40), chatgptToken = 's'.repeat(40);
  const fixture = createBridge2809Fixture({agentToken, clientToken, chatgptToken});
  let modelCalls = 0;
  const relay = createPreviewRelayAgent(async (question) => {
    modelCalls++;
    return { reply: question, model:'gemini-test', provider:'gemini' };
  }, fixture.transport, { RELAY_AGENT_TOKEN: agentToken });
  const post = (path: string, body: unknown) => fixture.transport(PREVIEW_EDGE + '/api/relay/' + path, {
    method:'POST', headers:{ Authorization: 'Bearer '+chatgptToken, 'Content-Type': 'application/json' }, body:JSON.stringify(body),
  });
  await relay.tick();
  const imageId = 'image-diagnostic-request-001';
  assert.equal((await post('ask', { requestId:imageId, question:'Test obrazu', kind:'image_test' })).status, 202);
  assert.equal(await relay.tick(), true);
  const result = await (await post('result', {requestId:imageId})).json() as {state:string; result:{image:RelayImage; provider:string; model:string; reply:string}};
  assert.equal(result.state, 'done');
  assert.equal(result.result.provider, RELAY_IMAGE_PROVIDER);
  assert.equal(result.result.model, RELAY_IMAGE_MODEL);
  assert.ok(await validateRelayImage(result.result.image));
  assert.match(result.result.reply, /diagnostyka transmisji/);
  assert.equal(modelCalls, 0);
  const unsupportedId = 'unsupported-kind-request-01';
  await post('ask', {requestId:unsupportedId, question:'Wykonaj coś', kind:'arbitrary'});
  assert.equal(await relay.tick(), true);
  assert.equal((await (await post('result', {requestId:unsupportedId})).json() as {state:string}).state,'failed');
  assert.equal(modelCalls, 0);
  const normalId = 'normal-text-image-request-01';
  await post('ask', {requestId:normalId, question:'image_test'});
  assert.equal(await relay.tick(), true);
  const normal = await (await post('result', {requestId:normalId})).json() as {result: {image?:RelayImage; reply:string}};
  assert.equal(normal.result.reply,'image_test');
  assert.equal(normal.result.image, undefined);
  assert.equal(modelCalls, 1);
  assert.equal(relay.getStatus().jobsCompleted, 2);
  assert.equal(relay.getStatus().jobsFailed, 1);
  relay.stop();
});
