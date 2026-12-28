import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { ensureLocalVmEnvFiles } from './envLoader.ts';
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
import { processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import { VpnEndToEndGateway } from './vpnTunnel.ts';

function makeBaseReq(text: string): MitekConversationRequest {
  return {
    text,
    target: 'chan_gpt_oss',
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
    assert.equal(resolveLocalVllmBaseUrl('http://127.0.0.1:8100'), 'http://127.0.0.1:8100');
    assert.equal(resolveLocalVllmBaseUrl('http://localhost:8100'), 'http://localhost:8100');
    assert.throws(() => resolveLocalVllmBaseUrl('https://api.example.com'), MitekLlmError);
    assert.throws(() => resolveLocalVllmBaseUrl('http://192.168.1.50:8100'), MitekLlmError);

    assert.equal(resolveConfiguredVllmModel('openai/gpt-oss-20b'), 'openai/gpt-oss-20b');
    assert.equal(resolveConfiguredVllmModel('gpt-oss:20b'), 'gpt-oss:20b');
    assert.throws(() => resolveConfiguredVllmModel('gemini-2.5-flash'), MitekLlmError);
  });

  it('reports honest READY / MISSING_MODEL / OFFLINE statuses via /v1/models', async () => {
    const svc = new MitekLlmService();

    const ready = await svc.checkAvailability(async (url) => {
      assert.equal(String(url), 'http://127.0.0.1:8100/v1/models');
      return new Response(JSON.stringify({ data: [{ id: 'openai/gpt-oss-20b' }] }), { status: 200 });
    }, 'http://127.0.0.1:8100');
    assert.equal(ready.status, 'READY');
    assert.equal(ready.provider, 'vllm-local');
    assert.equal(ready.modelId, 'openai/gpt-oss-20b');

    const missing = await svc.checkAvailability(
      async () => new Response(JSON.stringify({ data: [{ id: 'meta-llama/Llama-3-8B' }] }), { status: 200 }),
      'http://127.0.0.1:8100'
    );
    assert.equal(missing.status, 'MISSING_MODEL');
    assert.match(missing.lastError ?? '', /vllm serve openai\/gpt-oss-20b/);

    const offline = await svc.checkAvailability(async () => {
      throw new Error('fetch failed ECONNREFUSED');
    }, 'http://127.0.0.1:8100');
    assert.equal(offline.status, 'OFFLINE');
    assert.match(offline.lastError ?? '', /OFFLINE|niedostępny|Brak aktywnego serwera/i);
  });

  it('calls Ship 2809 vLLM /v1/chat/completions with openai/gpt-oss-20b and measured tok/s', async () => {
    const captured: VllmChatRequest[] = [];
    const svc = new MitekLlmService();

    const res = await svc.generateReply({
      ...makeBaseReq('Jaką kawę lubię?'),
      baseUrlOverride: 'http://127.0.0.1:8100',
      history: [
        {
          id: 'u1',
          target: 'chan_gpt_oss',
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
          target: 'chan_gpt_oss',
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
        assert.equal(String(url), 'http://127.0.0.1:8100/v1/chat/completions');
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
    assert.match(String(captured[0].messages[0].content), /2809-ui/);
    assert.match(String(captured[0].messages[0].content), /"type":"checklist"/);
    assert.match(String(captured[0].messages[0].content), /Nie skracaj złożonych odpowiedzi/);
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

    let refusedAttempts = 0;
    await assert.rejects(
      () =>
        svc.generateReply({
          ...makeBaseReq('Hello'),
          transport: async () => {
            refusedAttempts += 1;
            throw new Error('fetch failed ECONNREFUSED');
          },
        }),
      (err: unknown) => err instanceof MitekLlmError && err.statusCode === 503 && err.code === 'VLLM_OFFLINE'
    );
    assert.equal(refusedAttempts, 1);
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
      target: 'chan_gpt_oss',
      history: [
        {
          id: 'other-chan-1',
          target: 'ship_2809' as unknown as 'chan_gpt_oss',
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
          target: 'chan_gpt_oss',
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

  it('migrates colliding legacy port 8000 to 8100 in envLoader and routes free-form chat end-to-end over loopback HTTP', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mitek-vllm-e2e-'));
    const prevBase = process.env.VLLM_BASE_URL;
    try {
      fs.writeFileSync(path.join(tmpRoot, '.env'), 'VLLM_BASE_URL=http://127.0.0.1:8000\n', { mode: 0o600 });
      delete process.env.VLLM_BASE_URL;
      ensureLocalVmEnvFiles(tmpRoot);
      assert.equal(process.env.VLLM_BASE_URL, 'http://127.0.0.1:8100');
      assert.match(fs.readFileSync(path.join(tmpRoot, '.env'), 'utf8'), /VLLM_BASE_URL=http:\/\/127\.0\.0\.1:8100/);

      const receivedPayloads: VllmChatRequest[] = [];
      const mockLoopbackServer = http.createServer((req, res) => {
        if (req.method === 'GET' && req.url === '/v1/models') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data: [{ id: 'openai/gpt-oss-20b' }] }));
          return;
        }
        if (req.method === 'POST' && req.url === '/v1/chat/completions') {
          const chunks: Buffer[] = [];
          req.on('data', (c) => chunks.push(Buffer.from(c)));
          req.on('end', () => {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as VllmChatRequest;
            receivedPayloads.push(parsed);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                model: 'openai/gpt-oss-20b',
                choices: [
                  {
                    index: 0,
                    message: {
                      role: 'assistant',
                      content: 'Napęd ION_CRUISE działa stabilnie, reaktor generuje 480 MW.',
                    },
                    finish_reason: 'stop',
                  },
                ],
                usage: { prompt_tokens: 90, completion_tokens: 18, total_tokens: 108 },
              })
            );
          });
          return;
        }
        res.writeHead(404).end();
      });

      await new Promise<void>((resolve) => mockLoopbackServer.listen(0, '127.0.0.1', () => resolve()));
      const addr = mockLoopbackServer.address();
      if (!addr || typeof addr === 'string') throw new Error('Expected ephemeral TCP port');
      process.env.VLLM_BASE_URL = `http://127.0.0.1:${addr.port}`;

      try {
        const store = new ShipStateStore(tmpRoot);
        const gateway = new VpnEndToEndGateway();
        const turn = await processEncryptedShipTurn({
          text: 'Cześć Bastilla, jak tam dzisiaj nasz napęd i o czym możemy porozmawiać?',
          target: 'chan_gpt_oss',
          vpnSeq: 1,
          tunnel: gateway.getPublicState(),
          store,
          useLlm: true,
        });
        assert.equal(receivedPayloads.length, 1);
        assert.equal(turn.messagesAppended.length, 2);
        assert.equal(turn.messagesAppended[1].engine, 'vLLM LIVE · openai/gpt-oss-20b (LOCKED)');
        assert.match(turn.messagesAppended[1].content, /ION_CRUISE/);
      } finally {
        await new Promise<void>((resolve) => mockLoopbackServer.close(() => resolve()));
      }
    } finally {
      if (prevBase === undefined) delete process.env.VLLM_BASE_URL;
      else process.env.VLLM_BASE_URL = prevBase;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('automatically retries without tools when vLLM rejects tool_choice with HTTP 400, recovers reasoning_content, and forwards operator name in multi-turn GPT-OSS 20B freeform chat', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mitek-vllm-freeform-'));
    const prevBase = process.env.VLLM_BASE_URL;
    try {
      const seenRequests: VllmChatRequest[] = [];
      let callIdx = 0;

      const mockLoopbackServer = http.createServer((req, res) => {
        if (req.method === 'GET' && req.url === '/v1/models') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data: [{ id: 'openai/gpt-oss-20b' }] }));
          return;
        }
        if (req.method === 'POST' && req.url === '/v1/chat/completions') {
          const chunks: Buffer[] = [];
          req.on('data', (c) => chunks.push(Buffer.from(c)));
          req.on('end', () => {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as VllmChatRequest;
            seenRequests.push(parsed);
            callIdx += 1;

            // Simulate vLLM launched without --enable-auto-tool-choice rejecting tools on first attempt
            if (Array.isArray(parsed.tools) && parsed.tools.length > 0 && callIdx === 1) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  error: {
                    message: '"auto" tool choice requires --enable-auto-tool-choice and --tool-call-parser to be set',
                  },
                })
              );
              return;
            }

            // Simulate Harmony reasoning_content fallback on turn 2
            const lastUser = [...parsed.messages].reverse().find((m) => m.role === 'user')?.content || '';
            if (String(lastUser).includes('pogadajmy o gwiazdach')) {
              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  model: 'openai/gpt-oss-20b',
                  choices: [
                    {
                      index: 0,
                      message: {
                        role: 'assistant',
                        content: '',
                        reasoning_content:
                          '<|channel|>analysis<|message|>planowanie odpowiedzi<|end|><|start|>assistant<|channel|>final<|message|>Z przyjemnością, Marku! Z naszej orbity najlepiej widać dziś Oriona i Plejady.',
                      },
                      finish_reason: 'stop',
                    },
                  ],
                  usage: { prompt_tokens: 180, completion_tokens: 28, total_tokens: 208 },
                })
              );
              return;
            }

            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                model: 'openai/gpt-oss-20b',
                choices: [
                  {
                    index: 0,
                    message: {
                      role: 'assistant',
                      content: 'Cześć Marku! Kanał GPT-OSS 20B jest otwarty — rozmawiajmy swobodnie.',
                    },
                    finish_reason: 'stop',
                  },
                ],
                usage: { prompt_tokens: 140, completion_tokens: 20, total_tokens: 160 },
              })
            );
          });
          return;
        }
        res.writeHead(404).end();
      });

      await new Promise<void>((resolve) => mockLoopbackServer.listen(0, '127.0.0.1', () => resolve()));
      const addr = mockLoopbackServer.address();
      if (!addr || typeof addr === 'string') throw new Error('Expected ephemeral TCP port');
      process.env.VLLM_BASE_URL = `http://127.0.0.1:${addr.port}`;

      try {
        const store = new ShipStateStore(tmpRoot);
        const gateway = new VpnEndToEndGateway();
        const tunnel = gateway.getPublicState();

        // Turn 1: Teach operator name + freeform chat (hits HTTP 400 with tools -> retries cleanly without tools)
        const t1 = await processEncryptedShipTurn({
          text: 'Nazywam się Marek, sprawdźmy swobodną rozmowę!',
          target: 'chan_gpt_oss',
          vpnSeq: 1,
          tunnel,
          store,
          useLlm: true,
        });
        assert.equal(t1.messagesAppended.length, 2);
        assert.equal(t1.messagesAppended[1].engine, 'vLLM LIVE · openai/gpt-oss-20b (LOCKED)');
        assert.match(t1.messagesAppended[1].content, /Marku/);
        // First call had tools (400), automatic retry omitted tools (200)
        assert.ok(Array.isArray(seenRequests[0].tools) && seenRequests[0].tools.length > 0);
        assert.equal(seenRequests[1].tools, undefined);
        // Operator name was properly extracted from learnedFacts ('operator') and passed to system prompt
        assert.match(String(seenRequests[1].messages[0].content), /Marek/);

        // Turn 2: Multi-turn follow-up verifying history continuity and reasoning_content Harmony extraction
        const t2 = await processEncryptedShipTurn({
          text: 'Super, pogadajmy o gwiazdach na naszej orbicie.',
          target: 'chan_gpt_oss',
          vpnSeq: 2,
          tunnel,
          store,
          useLlm: true,
        });
        assert.equal(t2.messagesAppended.length, 2);
        assert.equal(t2.messagesAppended[1].engine, 'vLLM LIVE · openai/gpt-oss-20b (LOCKED)');
        assert.equal(
          t2.messagesAppended[1].content,
          'Z przyjemnością, Marku! Z naszej orbity najlepiej widać dziś Oriona i Plejady.'
        );
        const lastReq = seenRequests[seenRequests.length - 1];
        assert.ok(
          lastReq.messages.some((m) => String(m.content || '').includes('Cześć Marku!')),
          'Expected previous GPT-OSS 20B assistant turn in multi-turn history'
        );
      } finally {
        await new Promise<void>((resolve) => mockLoopbackServer.close(() => resolve()));
      }
    } finally {
      if (prevBase === undefined) delete process.env.VLLM_BASE_URL;
      else process.env.VLLM_BASE_URL = prevBase;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});


it('reports token-limit truncation instead of treating a partial answer as complete', async () => {
  const svc = new MitekLlmService();
  const result = await svc.generateReply({
    ...makeBaseReq('Napisz obszerny raport'),
    clientOverride: {chat: async () => ({
      model: MITEK_LLM_MODEL,
      choices: [{message: {role: 'assistant', content: 'Częściowy raport.'}, finish_reason: 'length'}],
    })},
  });
  assert.match(result.reply, /^Częściowy raport\./);
  assert.match(result.reply, /model osiągnął limit generowania/);
});

it('one tool-free presentation pass expands a short explicit report; widgets survive parsing',async()=>{
  const svc=new MitekLlmService();let calls=0;
  const res=await svc.generateReply({...makeBaseReq('Napisz pełny raport o architekturze'),clientOverride:{chat:async(params,options)=>{
    calls++;
    if(calls===2){assert.equal(options?.finalizationOnly,true);assert.equal(params.tools,undefined);}
    return {model:MITEK_LLM_MODEL,choices:[{message:{role:'assistant',content:calls===1?'System ma dwie warstwy.':'## Architektura\nWarstwa serwera obsługuje żądania i waliduje dane. Warstwa prezentacji renderuje wynik w interfejsie.\n\n## Ograniczenia\nDo potwierdzenia działania trzeba przeprowadzić test konfiguracji, transportu i renderowania.'},finish_reason:'stop'}]};
  }}});
  assert.equal(calls,2);assert.match(res.reply,/2809-ui/);assert.match(res.reply,/Ograniczenia/);
});
it('keeps the original successful draft when optional expansion fails',async()=>{
  const svc=new MitekLlmService();let calls=0;
  const res=await svc.generateReply({...makeBaseReq('Napisz pełny raport'),clientOverride:{chat:async()=>{
    if(++calls===2)throw new Error('test timeout');
    return {model:MITEK_LLM_MODEL,choices:[{message:{role:'assistant',content:'Wstęp do raportu.'},finish_reason:'stop'}]};
  }}});
  assert.equal(calls,2);assert.equal(res.reply,'Wstęp do raportu.');
});
