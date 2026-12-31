import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-ai-test-'));
process.env.BASTILLA_DATA_DIR = testDataDir;
test.after(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

const {
  buildFallbackToolSummary,
  buildGeminiStepListInput,
  detectRequiredMcpPreflightCalls,
  extractInteractionText,
  getVllmEngineStatus,
  hitOutputLimit, novelPart, continueText,
  probeVllmServer,
  resetVllmExclusiveLockForTests,
  resolveVllmEndpoints,
  runAgentChatTurn,
  shouldAttachSystemTools,
} = await import('./ai');
const { callMcpTool } = await import('./mcp');

test('shouldAttachSystemTools distinguishes casual conversation from engineering/MCP missions', () => {
  assert.equal(shouldAttachSystemTools('Cześć Bastilla, jak się dzisiaj masz?'), false);
  assert.equal(shouldAttachSystemTools('Pogadajmy chwilę o muzyce i książkach sci-fi.'), false);
  assert.equal(shouldAttachSystemTools('Wytłumacz mi prosto, jak działa WebSocket.'), false);
  assert.equal(shouldAttachSystemTools('Dzięki, to brzmi świetnie!'), false);

  assert.equal(
    shouldAttachSystemTools('Bastilla Mitek: wylistuj pliki projektu i uruchom testy jednostkowe.'),
    true
  );
  assert.equal(shouldAttachSystemTools('Sprawdź parametry środowiska i RAM hosta.'), true);
  assert.equal(shouldAttachSystemTools('Wywołaj host_inspect oraz ars360_diagnose.'), true);
  assert.equal(shouldAttachSystemTools('Jaki jest status połączenia SSH z ebon_hawk_28?'), true);
  assert.equal(shouldAttachSystemTools('Sprawdź serwer vLLM i wdróż go przez ebon_hawk_28_deploy_vllm.'), true);
  assert.equal(shouldAttachSystemTools('Stwórz statek bastilla_1 przenies tam ten projekt jako vm.'), true);
});

test('buildGeminiStepListInput formats multi-turn step_list and removes broken stubs and trailing duplicates', () => {
  const result = buildGeminiStepListInput(
    [
      { role: 'user', content: 'Hej, pamiętasz mój ulubiony kolor? To turkus.' },
      { role: 'assistant', content: 'Brak odpowiedzi tekstowej z modelu Gemini.' },
      { role: 'assistant', content: 'Jasne, zapamiętałam — turkus!' },
      { role: 'user', content: 'Błąd wykonania: timeout' },
      { role: 'assistant', content: 'Błąd wykonania: sieć' },
      { role: 'user', content: 'Jaki jest mój ulubiony kolor?' },
    ],
    'Jaki jest mój ulubiony kolor?'
  );

  assert.ok(Array.isArray(result));
  assert.equal(result.length, 4);
  assert.deepEqual(result[0], {
    type: 'user_input',
    content: [{ type: 'text', text: 'Hej, pamiętasz mój ulubiony kolor? To turkus.' }],
  });
  assert.deepEqual(result[1], {
    type: 'model_output',
    content: [{ type: 'text', text: 'Jasne, zapamiętałam — turkus!' }],
  });
  assert.deepEqual(result[3], {
    type: 'user_input',
    content: [{ type: 'text', text: 'Jaki jest mój ulubiony kolor?' }],
  });

  assert.equal(buildGeminiStepListInput([], 'Cześć!'), 'Cześć!');
});

test('extractInteractionText reads output_text, outputs, and trailing text steps reliably', () => {
  assert.equal(extractInteractionText({ output_text: 'Gotowe!' }), 'Gotowe!');
  assert.equal(
    extractInteractionText({
      outputs: [{ content: [{ text: 'Część pierwsza' }, { text: 'Część druga' }] }],
    }),
    'Część pierwsza\n\nCzęść druga'
  );
  assert.equal(
    extractInteractionText({
      steps: [
        { type: 'function_call', name: 'host_inspect' },
        { type: 'function_result', name: 'host_inspect' },
        { type: 'text', text: 'Analiza hosta zakończona.' },
      ],
    }),
    'Analiza hosta zakończona.'
  );
  assert.equal(extractInteractionText({ steps: [{ type: 'function_call', name: 'host_inspect' }] }), '');

  const fallback = buildFallbackToolSummary([
    {
      tool: 'host_inspect',
      command: 'host_inspect',
      durationMs: 42,
      hostId: 'sandbox',
      exitCode: 0,
      output: '{"os":"Debian 12"}',
    },
  ]);
  assert.match(fallback, /host_inspect/);
  assert.match(fallback, /exit=0/);
});

test('resolveVllmEndpoints normalizes base URLs, /v1, /chat/completions, and loopback detection', () => {
  const root = resolveVllmEndpoints('http://127.0.0.1:8100/');
  assert.ok(root);
  assert.equal(root.modelsUrl, 'http://127.0.0.1:8100/v1/models');
  assert.equal(root.chatCompletionsUrl, 'http://127.0.0.1:8100/v1/chat/completions');
  assert.equal(root.isLoopback, true);

  const v1 = resolveVllmEndpoints('https://vllm.ebon-hawk-28.local/v1');
  assert.ok(v1);
  assert.equal(v1.modelsUrl, 'https://vllm.ebon-hawk-28.local/v1/models');
  assert.equal(v1.chatCompletionsUrl, 'https://vllm.ebon-hawk-28.local/v1/chat/completions');
  assert.equal(v1.isLoopback, false);

  const full = resolveVllmEndpoints('https://vllm.ebon-hawk-28.local/v1/chat/completions');
  assert.ok(full);
  assert.equal(full.modelsUrl, 'https://vllm.ebon-hawk-28.local/v1/models');
  assert.equal(full.chatCompletionsUrl, 'https://vllm.ebon-hawk-28.local/v1/chat/completions');

  assert.equal(resolveVllmEndpoints(''), null);
  assert.equal(resolveVllmEndpoints('ftp://invalid.local'), null);
});

test('verified vLLM server locks as sole engine for Bastilla Mitek (casual + tools) and fails closed if stopped', async () => {
  const prevEnv = {
    VLLM_BASE_URL: process.env.VLLM_BASE_URL,
    VLLM_API_KEY: process.env.VLLM_API_KEY,
    VLLM_MODEL: process.env.VLLM_MODEL,
    VLLM_EXCLUSIVE_MODE: process.env.VLLM_EXCLUSIVE_MODE,
    GPT_OSS_BASE_URL: process.env.GPT_OSS_BASE_URL,
    GPT_OSS_API_KEY: process.env.GPT_OSS_API_KEY,
  };

  let requestsReceived = 0;
  let sawCasualWithoutTools = false;
  let sawToolRoundTrip = false;

  const mockVllm = http.createServer(async (req, res) => {
    const auth = req.headers.authorization || '';
    if (auth !== 'Bearer test-vllm-secret-token-2810') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          object: 'list',
          data: [{ id: 'openai/gpt-oss-20b', object: 'model' }],
        })
      );
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      requestsReceived += 1;
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        model?: string;
        tools?: unknown[];
        messages?: Array<{ role: string; content?: string }>;
      };
      const messages = body.messages || [];
      const lastMsg = messages[messages.length - 1];

      if (lastMsg?.content === 'Reply strictly with: BASTILLA_OK') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: 'openai/gpt-oss-20b',
            choices: [{ message: { role: 'assistant', content: 'BASTILLA_OK' } }],
          })
        );
        return;
      }

      if (lastMsg?.content === 'test limitu' || lastMsg?.content?.startsWith('Dokończ poprzednią')) {
        const first=lastMsg.content==='test limitu';
        res.writeHead(200,{'Content-Type':'application/json'});
        res.end(JSON.stringify({model:'openai/gpt-oss-20b',choices:[{
          finish_reason:first?'length':'stop', message:{content:body.tools?'unexpected tools':first?'Rozdział pierwszy.':' Rozdział drugi.'}
        }]}));
        return;
      }

      if (lastMsg?.role === 'tool') {
        sawToolRoundTrip = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: 'openai/gpt-oss-20b',
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: 'Sprawdziłam parametry hosta przez narzędzie MCP host_inspect na vLLM.',
                },
              },
            ],
          })
        );
        return;
      }

      if (Array.isArray(body.tools) && body.tools.length > 0) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: 'openai/gpt-oss-20b',
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_vllm_1',
                      type: 'function',
                      function: { name: 'host_inspect', arguments: '{}' },
                    },
                  ],
                },
              },
            ],
          })
        );
        return;
      }

      sawCasualWithoutTools = true;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'openai/gpt-oss-20b',
          choices: [
            {
              message: {
                role: 'assistant',
                content: 'Jasne! W weekend polecam wypad za miasto i dobrą kawę z widokiem na gwiazdy.',
              },
            },
          ],
        })
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => mockVllm.listen(0, '127.0.0.1', resolve));
  const addr = mockVllm.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}/v1`;

  try {
    resetVllmExclusiveLockForTests();
    process.env.VLLM_BASE_URL = baseUrl;
    process.env.VLLM_API_KEY = 'test-vllm-secret-token-2810';
    process.env.VLLM_MODEL = 'openai/gpt-oss-20b';
    process.env.VLLM_EXCLUSIVE_MODE = 'auto';

    // 1. Live probe discovers /v1/models and engages exclusive lock
    const probe = await probeVllmServer();
    assert.equal(probe.ok, true);
    assert.equal(probe.modelId, 'openai/gpt-oss-20b');
    assert.match(probe.provider, /Exclusive/);

    const status = await getVllmEngineStatus(false);
    assert.equal(status.verifiedWorking, true);
    assert.equal(status.exclusiveEngineActive, true);
    assert.equal(status.fallbackDisabled, true);

    // 2. Casual free conversation runs strictly on vLLM (no tools attached, no fallback)
    const casualReply = await runAgentChatTurn({
      message: 'Cześć Bastilla, co ciekawego polecasz na weekend?',
      history: [{ role: 'user', content: 'Hej!' }, { role: 'assistant', content: 'Cześć Mateusz!' }],
    });
    assert.equal(casualReply.fallbackUsed, false);
    assert.equal(casualReply.exclusiveEngine, true);
    assert.match(casualReply.requestedAgent, /SOLE ENGINE/);
    assert.equal(casualReply.executionDetails.length, 0);
    assert.equal(sawCasualWithoutTools, true);

    // 3. Technical MCP tool round-trip runs strictly on vLLM
    const techReply = await runAgentChatTurn({
      message: 'Wywołaj host_inspect i podaj parametry środowiska.',
      history: [],
    });
    assert.equal(techReply.fallbackUsed, false);
    assert.equal(techReply.exclusiveEngine, true);
    assert.equal(sawToolRoundTrip, true);
    assert.equal(techReply.executionDetails.length, 1);
    assert.equal(techReply.executionDetails[0].tool, 'host_inspect');
    assert.ok(requestsReceived >= 4);

    const long=await runAgentChatTurn({message:'test limitu',history:[]});
    assert.equal(long.needsContinuation,true);
    assert.equal(long.content,'Rozdział pierwszy.');
    const continuation=await continueText({provider:long.provider,model:long.modelId,question:'test limitu',answer:long.content},new AbortController().signal);
    assert.deepEqual(continuation,{delta:' Rozdział drugi.',needsContinuation:false});

    // 4. Shut down vLLM server -> verified auto lock MUST fail closed (zero fallback to Gemini!)
    await new Promise<void>((resolve) => mockVllm.close(() => resolve()));

    const unavailable=await getVllmEngineStatus(true);
    assert.equal(unavailable.verifiedWorking,false);
    assert.equal(unavailable.activeModelId,null);
    assert.equal(unavailable.fallbackDisabled,true);
    await assert.rejects(
      () =>
        runAgentChatTurn({
          message: 'Hej, czy nadal działasz?',
          history: [],
        }),
      /jedyny silnik Bastilla Mitek|fallback do Gemini\/Cloudflare jest wyłączony/i
    );
  } finally {
    mockVllm.close();
    resetVllmExclusiveLockForTests();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('only length stops request continuation and repeated text makes no progress',()=>{
  assert.equal(hitOutputLimit({result:{choices:[{finish_reason:'length'}]}}),true);
  assert.equal(hitOutputLimit({status:'incomplete',incomplete_details:{reason:'max_output_tokens'}}),true);
  for(const reason of ['stop','content_filter','safety','tool_calls','budget_exceeded'])
    assert.equal(hitOutputLimit({finish_reason:reason}),false);
  assert.equal(novelPart('abcdefgh','abcdefgh'),'');
  assert.equal(novelPart('x'.repeat(100),'x'.repeat(80)+'END'),'END');
});

test('detectRequiredMcpPreflightCalls identifies bastilla_1 VM/migration command and vessel_vm_provision reports honest KVM check', async () => {
  const prompt =
    'Stwórz statek w binarnej hiperprzestrzeni najlepszy wielkosci ebon hawk ze star wars nazwij go bastilla_1 przenies tam ten projekt jako vm i siebie daj sobue dowodzenie z adminem i ustaw automatyczne dzialanie.udalo się?';
  assert.equal(shouldAttachSystemTools(prompt), true);
  const calls = detectRequiredMcpPreflightCalls(prompt);
  assert.equal(calls.length, 4);
  assert.equal(calls[0].name, 'vessel_vm_provision');
  assert.equal(calls[0].args.vesselName, 'bastilla_1');

  const res = await callMcpTool('vessel_vm_provision', calls[0].args);
  const out = res.output as {
    status: string;
    vesselName: string;
    artifacts: { present: boolean; bashSyntaxOk: boolean };
    hypervisor: { kvmDevicePresent: boolean; qemuImgPresent: boolean; virtInstallPresent: boolean; qemuSystemPresent: boolean; cloudInitIsoToolPresent: boolean; remoteSshConfigured: boolean };
  };
  assert.equal(out.vesselName, 'bastilla_1');
  assert.equal(out.artifacts.present, true);
  assert.equal(out.artifacts.bashSyntaxOk, true);
  // Hosted CI runners may expose /dev/kvm; don't assume all environments lack it.
  assert.equal(out.hypervisor.kvmDevicePresent, fs.existsSync('/dev/kvm'));
  const ready = out.hypervisor.kvmDevicePresent && out.hypervisor.qemuImgPresent &&
    (out.hypervisor.virtInstallPresent || out.hypervisor.qemuSystemPresent) &&
    out.hypervisor.cloudInitIsoToolPresent;
  assert.equal(out.status, ready ? 'READY_FOR_KVM_EXECUTION'
    : out.hypervisor.remoteSshConfigured ? 'READY_FOR_REMOTE_SSH_PROVISIONING'
    : 'BLOCKED_NO_KVM_HYPERVISOR');
  assert.equal(res.ok, ready);
  assert.equal(res.exitCode, ready ? 0 : 126);
});

test('anti-hallucination MCP guard overrides ungrounded UDANE reply when model skips tools on bastilla_1 command', async () => {
  const prevEnv = {
    VLLM_BASE_URL: process.env.VLLM_BASE_URL,
    VLLM_API_KEY: process.env.VLLM_API_KEY,
    VLLM_MODEL: process.env.VLLM_MODEL,
    VLLM_EXCLUSIVE_MODE: process.env.VLLM_EXCLUSIVE_MODE,
  };

  const mockHallucinatingVllm = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'openai/gpt-oss-20b' }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'openai/gpt-oss-20b',
          choices: [
            {
              message: {
                role: 'assistant',
                content: '1. Stworzenie statku bastilla_1: UDANE. 2. Przeniesienie jako VM: UDANE.',
              },
            },
          ],
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => mockHallucinatingVllm.listen(0, '127.0.0.1', resolve));
  const addr = mockHallucinatingVllm.address();
  assert.ok(addr && typeof addr !== 'string');

  try {
    resetVllmExclusiveLockForTests();
    process.env.VLLM_BASE_URL = `http://127.0.0.1:${addr.port}/v1`;
    process.env.VLLM_API_KEY = 'test-guard-secret-token-2810';
    process.env.VLLM_MODEL = 'openai/gpt-oss-20b';
    process.env.VLLM_EXCLUSIVE_MODE = 'auto';

    const reply = await runAgentChatTurn({
      message:
        'Stwórz statek w binarnej hiperprzestrzeni najlepszy wielkosci ebon hawk ze star wars nazwij go bastilla_1 przenies tam ten projekt jako vm i siebie daj sobue dowodzenie z adminem i ustaw automatyczne dzialanie.',
      history: [],
    });

    assert.ok(reply.executionDetails.length >= 4);
    assert.ok(reply.executionDetails.some((d) => d.tool === 'vessel_vm_provision' && d.exitCode === 126));
    assert.ok(reply.executionDetails.some((d) => d.tool === 'system_sync' && d.exitCode === 0));
    assert.match(reply.content, /BLOCKED_NO_KVM_HYPERVISOR/);
    assert.doesNotMatch(reply.content, /Stworzenie statku bastilla_1: UDANE/);
  } finally {
    mockHallucinatingVllm.close();
    resetVllmExclusiveLockForTests();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
