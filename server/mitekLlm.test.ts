import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MITEK_LLM_MODEL,
  MitekLlmError,
  MitekLlmService,
  resolveConfiguredVllmModel,
  resolveLocalVllmBaseUrl,
  stripLeakedContextBlock,
  type MitekConversationRequest,
  type VllmChatRequest,
} from './mitekLlm.ts';

function makeBaseReq(text: string): MitekConversationRequest {
  return {
    text,
    target: 'ship_2809',
    history: [],
    diagnostics: {
      moduleName: 'Bastilla Mitek',
      softwareOnly: true,
      aiRemoved: false,
      pid: process.pid,
      nodeVersion: process.version,
      uptimeSec: 12,
      rssMb: 64,
      activeLlmModel: `${MITEK_LLM_MODEL} (GPT-OSS 20B · vLLM Statku 2809)`,
      vllmConfigured: true,
      githubTokenConfigured: false,
      hasLocalGitRepo: false,
      systemdAvailable: false,
      executionMode: 'IN_PROCESS_NODE_SERVICE',
      sqlitePath: '/tmp/test.sqlite',
      queueCounts: { PENDING: 0, RUNNING: 0, RETRYING: 0, COMPLETED: 2, FAILED: 0 },
      memoryEntriesCount: 1,
      auditEntriesCount: 5,
      recentErrors: [],
      moduleInventory: [],
      checkedAt: new Date().toISOString(),
    },
    memoryEntries: [{ key: 'kawa', value: 'czarna bez cukru', tags: ['chat'], updatedAt: new Date().toISOString() }],
    workerRunning: true,
    workerSucceeded: 2,
    daemonRunning: true,
    daemonCycles: 4,
    shipTelemetry: {
      propulsionMode: 'ION_CRUISE',
      hullIntegrityPct: 100,
      shieldStrengthPct: 96,
      reactorOutputMw: 480,
      orbitVector: 'LEO-2809',
    },
  };
}

describe('MitekLlmService (openai/gpt-oss-20b via Ship 2809 vLLM)', () => {
  it('enforces loopback HTTP VLLM_BASE_URL and sole GPT-OSS 20B model', () => {
    assert.equal(resolveLocalVllmBaseUrl('http://127.0.0.1:8000'), 'http://127.0.0.1:8000');
    assert.equal(resolveLocalVllmBaseUrl('http://localhost:8000'), 'http://localhost:8000');
    assert.throws(() => resolveLocalVllmBaseUrl('https://api.example.com'), MitekLlmError);
    assert.throws(() => resolveLocalVllmBaseUrl('http://192.168.1.50:8000'), MitekLlmError);

    assert.equal(resolveConfiguredVllmModel('openai/gpt-oss-20b'), 'openai/gpt-oss-20b');
    assert.equal(resolveConfiguredVllmModel('gpt-oss:20b'), 'gpt-oss:20b');
    assert.throws(() => resolveConfiguredVllmModel('gemini-2.5-flash'), MitekLlmError);
  });

  it('reports honest READY / MISSING_MODEL / OFFLINE statuses via /v1/models', async () => {
    const svc = new MitekLlmService();

    const ready = await svc.checkAvailability(async (url) => {
      assert.equal(String(url), 'http://127.0.0.1:8000/v1/models');
      return new Response(JSON.stringify({ data: [{ id: 'openai/gpt-oss-20b' }] }), { status: 200 });
    });
    assert.equal(ready.status, 'READY');
    assert.equal(ready.provider, 'vllm-local');
    assert.equal(ready.modelId, 'openai/gpt-oss-20b');

    const missing = await svc.checkAvailability(async () =>
      new Response(JSON.stringify({ data: [{ id: 'meta-llama/Llama-3-8B' }] }), { status: 200 })
    );
    assert.equal(missing.status, 'MISSING_MODEL');
    assert.match(missing.lastError ?? '', /vllm serve openai\/gpt-oss-20b/);

    const offline = await svc.checkAvailability(async () => {
      throw new Error('fetch failed ECONNREFUSED');
    });
    assert.equal(offline.status, 'OFFLINE');
    assert.match(offline.lastError ?? '', /OFFLINE|niedostępny/i);
  });

  it('calls Ship 2809 vLLM /v1/chat/completions with openai/gpt-oss-20b and measured tok/s', async () => {
    const captured: VllmChatRequest[] = [];
    const svc = new MitekLlmService();

    const res = await svc.generateReply({
      ...makeBaseReq('Jaką kawę lubię?'),
      history: [
        {
          id: 'u1',
          target: 'ship_2809',
          role: 'user',
          senderName: 'Ty',
          content: 'Cześć Bastilla!',
          ts: new Date().toISOString(),
          vpnSeq: 1,
          tunnelId: 't1',
          engine: 'vpn-e2e',
        },
        {
          id: 'a1',
          target: 'ship_2809',
          role: 'ship',
          senderName: 'Bastilla Mitek',
          content: 'Cześć! W czym mogę pomóc?',
          ts: new Date().toISOString(),
          vpnSeq: 1,
          tunnelId: 't1',
          engine: `Bastilla Mitek · ${MITEK_LLM_MODEL}`,
        },
      ],
      transport: async (url, init) => {
        assert.equal(String(url), 'http://127.0.0.1:8000/v1/chat/completions');
        captured.push(JSON.parse(String(init?.body)) as VllmChatRequest);
        return new Response(
          JSON.stringify({
            model: 'openai/gpt-oss-20b',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'Lubisz czarną kawę bez cukru.' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 120, completion_tokens: 24, total_tokens: 144 },
          }),
          { status: 200 }
        );
      },
    });

    assert.equal(MITEK_LLM_MODEL, 'openai/gpt-oss-20b');
    assert.equal(res.modelId, 'openai/gpt-oss-20b');
    assert.equal(res.reply, 'Lubisz czarną kawę bez cukru.');
    assert.ok(typeof res.tokensPerSecond === 'number' && res.tokensPerSecond > 0);
    assert.equal(captured.length, 1);
    assert.equal(captured[0].model, 'openai/gpt-oss-20b');
    assert.equal(captured[0].stream, false);
    assert.equal(captured[0].max_tokens, 8192);
    assert.equal(captured[0].messages[0].role, 'system');
    assert.match(String(captured[0].messages[0].content), /vLLM Statku 2809/);
    assert.match(String(captured[0].messages[0].content), /czarna bez cukru/);
    assert.match(String(captured[0].messages[0].content), /ION_CRUISE/);
    assert.match(String(captured[0].messages[1].content), /Cześć Bastilla!/);
    assert.equal(svc.getChatModelTelemetry().status, 'READY');
    assert.equal(svc.getChatModelTelemetry().provider, 'vllm-local');
  });

  it('strips leaked [KONTEKST BASTILLA MITEK] blocks from replies', async () => {
    assert.equal(
      stripLeakedContextBlock('[KONTEKST BASTILLA MITEK]\nfoo=bar\n[/KONTEKST BASTILLA MITEK]\nCzysta odpowiedź.'),
      'Czysta odpowiedź.'
    );
    const svc = new MitekLlmService();
    const res = await svc.generateReply({
      ...makeBaseReq('Test'),
      clientOverride: {
        chat: async () => ({
          model: 'openai/gpt-oss-20b',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: '[KONTEKST BASTILLA MITEK]\ntajne=1\n[/KONTEKST BASTILLA MITEK]\nOK.',
              },
              finish_reason: 'stop',
            },
          ],
        }),
      },
    });
    assert.equal(res.reply, 'OK.');
  });

  it('retries transient 503 errors and propagates VLLM_OFFLINE / 404 without fake fallback', async () => {
    let attempts = 0;
    const svc = new MitekLlmService();
    const res = await svc.generateReply({
      ...makeBaseReq('Test retry'),
      clientOverride: {
        chat: async () => {
          attempts += 1;
          if (attempts === 1) {
            const err = new Error('503 Service Unavailable');
            (err as Error & { status: number }).status = 503;
            throw err;
          }
          return {
            model: 'openai/gpt-oss-20b',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'OK po ponowieniu.' },
                finish_reason: 'stop',
              },
            ],
          };
        },
      },
    });
    assert.equal(attempts, 2);
    assert.equal(res.reply, 'OK po ponowieniu.');

    await assert.rejects(
      () =>
        svc.generateReply({
          ...makeBaseReq('Hello'),
          transport: async () => {
            throw new Error('fetch failed ECONNREFUSED');
          },
        }),
      (err: unknown) => err instanceof MitekLlmError && err.statusCode === 503 && err.code === 'VLLM_OFFLINE'
    );
    assert.equal(svc.getChatModelTelemetry().status, 'OFFLINE');

    await assert.rejects(
      () =>
        svc.generateReply({
          ...makeBaseReq('Hello'),
          transport: async () => new Response(JSON.stringify({ error: { message: 'model not found' } }), { status: 404 }),
        }),
      (err: unknown) => err instanceof MitekLlmError && err.statusCode === 404 && err.code === 'VLLM_MODEL_MISSING'
    );
    assert.equal(svc.getChatModelTelemetry().status, 'MISSING_MODEL');
  });

  it('isolates per-channel history, strips <think>/Harmony tokens, handles tool_call_id, and synthesizes empty post-tool reply', async () => {
    const captured: VllmChatRequest[] = [];
    let round = 0;
    const svc = new MitekLlmService();

    const res = await svc.generateReply({
      ...makeBaseReq('Co słychać na statku?'),
      target: 'ship_2809',
      history: [
        {
          id: 'other-chan-1',
          target: 'chan_8ball',
          role: 'user',
          senderName: 'Ty',
          content: 'Sekret z kanału 8Ball',
          ts: new Date().toISOString(),
          vpnSeq: 1,
          tunnelId: 't1',
          engine: 'vpn-e2e',
        },
        {
          id: 'same-chan-1',
          target: 'ship_2809',
          role: 'user',
          senderName: 'Ty',
          content: 'Wiadomość z głównego kanału',
          ts: new Date().toISOString(),
          vpnSeq: 2,
          tunnelId: 't1',
          engine: 'vpn-e2e',
        },
      ],
      tools: [
        {
          type: 'function',
          name: 'ship_status',
          description: 'Zwraca stan statku',
          parameters: { type: 'object', properties: {} },
        },
      ],
      executeTool: async () => ({ ok: true, reactorMw: 480 }),
      clientOverride: {
        chat: async (params) => {
          round += 1;
          captured.push(JSON.parse(JSON.stringify(params)) as VllmChatRequest);
          if (round === 1) {
            return {
              model: 'openai/gpt-oss-20b',
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [{ id: 'call_ship_1', type: 'function', function: { name: 'ship_status', arguments: '{}' } }],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
            };
          }
          if (round === 2) {
            return {
              model: 'openai/gpt-oss-20b',
              choices: [
                {
                  index: 0,
                  message: { role: 'assistant', content: '' },
                  finish_reason: 'stop',
                },
              ],
            };
          }
          return {
            model: 'openai/gpt-oss-20b',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: '<think>wewnętrzne rozważania</think><|channel|>final<|message|>Reaktor działa na 480 MW.',
                },
                finish_reason: 'stop',
              },
            ],
          };
        },
      },
    });

    assert.equal(round, 3);
    assert.equal(res.reply, 'Reaktor działa na 480 MW.');
    assert.deepEqual(res.toolsInvoked, ['ship_status']);
    // Kanał chan_8ball nie powinien wyciec do historii ship_2809
    assert.equal(
      captured[0].messages.some((m) => String(m.content || '').includes('Sekret z kanału 8Ball')),
      false
    );
    assert.equal(
      captured[0].messages.some((m) => String(m.content || '').includes('Wiadomość z głównego kanału')),
      true
    );
    // Runda 2 zawiera odpowiedź tool z tool_call_id
    const toolMsg = captured[1].messages.find((m) => m.role === 'tool');
    assert.equal(toolMsg?.tool_call_id, 'call_ship_1');
    assert.equal(toolMsg?.name, 'ship_status');
    // Runda syntezy musi być bez narzędzi
    assert.equal(captured[2].tools, undefined);
    assert.equal(captured[2].tool_choice, undefined);
  });
});
