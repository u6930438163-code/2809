import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { afterEach, describe, it } from 'node:test';
import {
  CF_BRIDGE_SERVED_MODEL,
  CF_GPT_OSS_UPSTREAM_MODEL,
  cfGptOssBridge,
  CloudflareGptOssBridge,
} from './cfGptOssBridge.ts';
import { MitekLlmService } from './mitekLlm.ts';

async function getFreeLoopbackPort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not acquire ephemeral port')));
        return;
      }
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

const envSnapshot = {
  CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
  CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
  VLLM_API_KEY: process.env.VLLM_API_KEY,
  GEMINI_FALLBACK_ENABLED: process.env.GEMINI_FALLBACK_ENABLED,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  VLLM_FALLBACK_ENABLED: process.env.VLLM_FALLBACK_ENABLED,
  VLLM_FALLBACK_BASE_URL: process.env.VLLM_FALLBACK_BASE_URL,
  VLLM_FALLBACK_MODEL: process.env.VLLM_FALLBACK_MODEL,
  VLLM_FALLBACK_API_KEY: process.env.VLLM_FALLBACK_API_KEY,
};
const originalFetch = globalThis.fetch;

afterEach(async () => {
  await cfGptOssBridge.stop();
  globalThis.fetch = originalFetch;
  for (const [k, v] of Object.entries(envSnapshot)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe('Cloudflare GPT-OSS 20B loopback bridge', () => {
  it('yields cleanly when an external OpenAI-compatible vLLM server is already serving /v1/models', async () => {
    const existingSrv = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ object: 'list', data: [{ id: 'openai/gpt-oss-20b' }] }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => existingSrv.listen(0, '127.0.0.1', resolve));
    const port = (existingSrv.address() as { port: number }).port;

    try {
      const status = await cfGptOssBridge.startIfNeeded({ host: '127.0.0.1', port });
      assert.equal(status.active, false);
      assert.equal(status.listeningUrl, `http://127.0.0.1:${port}`);
    } finally {
      await new Promise<void>((resolve) => existingSrv.close(() => resolve()));
    }
  });

  it('serves /v1/models, enforces VLLM_API_KEY, forwards /v1/chat/completions, and feeds MitekLlmService', async () => {
    const port = await getFreeLoopbackPort();
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-account-test';
    process.env.CLOUDFLARE_API_TOKEN = 'cf-token-test';
    process.env.VLLM_API_KEY = 'secret-vllm-key';

    const upstreamPayloads: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://api.cloudflare.com/')) {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        upstreamPayloads.push(body);
        return new Response(
          JSON.stringify({
            id: 'cf-resp-1',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: 'Cześć! Działam przez most Cloudflare GPT-OSS 20B.',
                  reasoning: 'myśl testowa',
                },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 40, completion_tokens: 16, total_tokens: 56 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const status = await cfGptOssBridge.startIfNeeded({ host: '127.0.0.1', port });
    assert.equal(status.active, true);
    assert.equal(status.upstreamProvider, 'cloudflare-workers-ai');
    assert.equal(status.upstreamModel, CF_GPT_OSS_UPSTREAM_MODEL);
    assert.equal(status.servedModelId, CF_BRIDGE_SERVED_MODEL);

    // Unauthorized request rejected when VLLM_API_KEY is set
    const unauth = await originalFetch(`http://127.0.0.1:${port}/v1/models`);
    assert.equal(unauth.status, 401);

    // MitekLlmService probe detects READY + Cloudflare metadata
    const llm = new MitekLlmService();
    const telemetry = await llm.checkAvailability(originalFetch, `http://127.0.0.1:${port}`);
    assert.equal(telemetry.status, 'READY');
    assert.equal(telemetry.modelId, 'openai/gpt-oss-20b');
    assert.equal(telemetry.upstreamProvider, 'cloudflare-workers-ai');
    assert.equal(telemetry.upstreamModel, '@cf/openai/gpt-oss-20b');

    // Chat completion forwards developer -> system, clamps max_tokens >= 1024, and returns reply
    const chatRes = await originalFetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer secret-vllm-key',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'openai/gpt-oss-20b',
        max_tokens: 200,
        messages: [
          { role: 'developer', content: 'Instrukcja systemowa' },
          { role: 'user', content: 'Witaj!' },
        ],
      }),
    });
    assert.equal(chatRes.status, 200);
    const chatJson = (await chatRes.json()) as {
      model: string;
      upstream_model: string;
      choices: Array<{ message: { content: string; reasoning_content?: string } }>;
    };
    assert.equal(chatJson.model, 'openai/gpt-oss-20b');
    assert.equal(chatJson.upstream_model, '@cf/openai/gpt-oss-20b');
    assert.match(chatJson.choices[0].message.content, /Cloudflare GPT-OSS 20B/);
    assert.equal(upstreamPayloads.length, 1);
    assert.equal(upstreamPayloads[0].max_tokens, 1024);
    assert.equal(
      (upstreamPayloads[0].messages as Array<{ role: string }>)[0].role,
      'system'
    );
  });

  it('uses an explicitly configured independent GPT-OSS backend when Cloudflare Workers AI returns HTTP 429 (neurons quota exceeded)', async () => {
    const port = await getFreeLoopbackPort();
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-account-test';
    process.env.CLOUDFLARE_API_TOKEN = 'cf-token-test';
    process.env.VLLM_API_KEY = 'secret-vllm-key';

    process.env.VLLM_FALLBACK_ENABLED = 'true';
    process.env.VLLM_FALLBACK_BASE_URL = 'https://api.groq.com/openai/v1';
    process.env.VLLM_FALLBACK_MODEL = 'openai/gpt-oss-20b';
    process.env.VLLM_FALLBACK_API_KEY = 'test-only-fallback-token';
    let cfCalls = 0;
    let independentCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://api.groq.com/')) {
        independentCalls++;
        assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-only-fallback-token');
        assert.equal(init?.redirect, 'error');
        return new Response(JSON.stringify({model: 'openai/gpt-oss-20b', choices: [{message: {role: 'assistant', content: 'Test independent'}, finish_reason: 'stop'}]}), {status:200});
      }
      if (url.startsWith('https://api.cloudflare.com/')) {
        cfCalls++;
        return new Response(
          JSON.stringify({
            errors: [
              {
                message:
                  'AiError: AiError: you have used up your daily free allocation of 10,000 neurons, please upgrade to Cloudflare\'s Workers Paid plan if you would like to continue usage.',
                code: 4006,
              },
            ],
            success: false,
            result: {},
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const status = await cfGptOssBridge.startIfNeeded({ host: '127.0.0.1', port });
    assert.equal(status.active, true);

    const chatRes = await originalFetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer secret-vllm-key',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'openai/gpt-oss-20b',
        messages: [{ role: 'user', content: 'Test odporności mostka' }],
      }),
    });

    assert.equal(chatRes.status, 200);
    const chatJson = (await chatRes.json()) as {
      model: string;
      upstream_provider: string;
      choices: Array<{ message: { content: string } }>;
    };
    assert.equal(chatJson.model, 'openai/gpt-oss-20b');
    assert.ok(typeof chatJson.choices?.[0]?.message?.content === 'string');
    assert.equal(chatJson.upstream_provider, 'groq');
    assert.equal(cfCalls, 1);
    assert.equal(independentCalls, 1);
    const second = await originalFetch(`http://127.0.0.1:${port}/v1/chat/completions`, {method: 'POST', headers: {Authorization:'Bearer secret-vllm-key','Content-Type':'application/json'}, body: JSON.stringify({model:'openai/gpt-oss-20b',messages:[{role:'user',content:'Second'}]})});
    assert.equal(second.status, 200);
    assert.equal(cfCalls, 1, 'daily quota must not be retried before reset');
    assert.equal(independentCalls, 2);
  });
  it('does not silently substitute Gemini when independent fallback is disabled', async () => {
    const port = await getFreeLoopbackPort();
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-account-test';
    process.env.CLOUDFLARE_API_TOKEN = 'cf-token-test';
    process.env.VLLM_API_KEY = 'secret-vllm-key';
    process.env.VLLM_FALLBACK_ENABLED = 'false';
    process.env.GEMINI_FALLBACK_ENABLED = 'false';
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.startsWith('https://api.cloudflare.com/')) return new Response('daily free allocation of 10,000 neurons', {status:429});
      assert.ok(url.startsWith('http://127.0.0.1:'), 'no other provider may be contacted');
      return originalFetch(input, init);
    }) as typeof fetch;
    await cfGptOssBridge.startIfNeeded({host:'127.0.0.1',port});
    const res = await originalFetch(`http://127.0.0.1:${port}/v1/chat/completions`, {method:'POST', headers:{Authorization:'Bearer secret-vllm-key','Content-Type':'application/json'},body:JSON.stringify({model:'openai/gpt-oss-20b',messages:[{role:'user',content:'test'}]})});
    assert.equal(res.status,429);
    const models = await originalFetch(`http://127.0.0.1:${port}/v1/models`, {headers:{Authorization:'Bearer secret-vllm-key'}});
    assert.equal(models.status,429);
  });

  it('switches to explicitly enabled Gemini after Cloudflare daily quota, with truthful model metadata', async () => {
    const port = await getFreeLoopbackPort();
    process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-account-test';
    process.env.CLOUDFLARE_API_TOKEN = 'cf-token-test';
    process.env.VLLM_API_KEY = 'secret-vllm-key';
    process.env.VLLM_FALLBACK_ENABLED = 'false';
    process.env.GEMINI_FALLBACK_ENABLED = 'true';
    process.env.GEMINI_API_KEY = 'test-fixture-key';
    let cfCalls = 0, geminiCalls = 0;
    const bridge = new CloudflareGptOssBridge((key) => {
      assert.equal(key, 'test-fixture-key');
      return {models:{generateContent: async (req: any) => {
        geminiCalls++;
        assert.ok(!req.config.tools, 'no tool permissions on Gemini fallback');
        assert.match(JSON.stringify(req.contents), /previous answer/);
        return {modelVersion:'gemini-3.5-flash-lite',text:'Gemini test response',candidates:[{finishReason:'STOP'}]};
      }}} as any;
    });
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.startsWith('https://api.cloudflare.com/')) {cfCalls++;return new Response('daily free allocation of 10,000 neurons', {status:429});}
      return originalFetch(input, init);
    }) as typeof fetch;
    try {
      await bridge.startIfNeeded({host:'127.0.0.1',port});
      const payload = {model:'openai/gpt-oss-20b',messages:[{role:'user',content:'old question'},{role:'assistant',content:'previous answer'},{role:'user',content:'test'}],tools:[{type:'function',function:{name:'example',parameters:{type:'object'}}}]};
      for(let i=0;i<2;i++) {
        const res = await originalFetch(`http://127.0.0.1:${port}/v1/chat/completions`,{method:'POST',headers:{Authorization:'Bearer secret-vllm-key','Content-Type':'application/json'},body:JSON.stringify(payload)});
        assert.equal(res.status,200);const json=await res.json() as any;
        assert.equal(json.model,'gemini-3.5-flash-lite');assert.equal(json.upstream_model,json.model);assert.equal(json.upstream_provider,'gemini');assert.equal(json.choices[0].message.content,'Gemini test response');
      }
      assert.equal(cfCalls,1);assert.equal(geminiCalls,2);
      const models = await originalFetch(`http://127.0.0.1:${port}/v1/models`,{headers:{Authorization:'Bearer secret-vllm-key'}});
      const m = (await models.json() as any).data[0];assert.equal(m.owned_by,'gemini');assert.equal(m.upstream_model,'gemini-3.5-flash-lite');
    } finally {await bridge.stop();}
  });

});

