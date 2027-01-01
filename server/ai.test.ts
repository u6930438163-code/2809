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
  BASTILLA_SOLE_CHAT_MODEL,
  BASTILLA_SOLE_CHAT_PROVIDER,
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

test('Bastilla Mitek runs chat, MCP tools, and continuation exclusively on GPT-OSS 20B without Gemini fallback', async () => {
  const prevEnv = {
    VLLM_BASE_URL: process.env.VLLM_BASE_URL,
    VLLM_API_KEY: process.env.VLLM_API_KEY,
    VLLM_MODEL: process.env.VLLM_MODEL,
    VLLM_EXCLUSIVE_MODE: process.env.VLLM_EXCLUSIVE_MODE,
    CLOUDFLARE_ACCOUNT_ID: process.env.CLOUDFLARE_ACCOUNT_ID,
    CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  };

  let vllmChatCalls = 0;
  let sawToolResultMessage = false;
  const modelsRequested: string[] = [];

  const mockVllm = http.createServer(async (req, res) => {
    const auth = req.headers.authorization || '';
    if (auth !== 'Bearer test-vllm-secret-token-2810') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'openai/gpt-oss-20b', object: 'model' }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      vllmChatCalls += 1;
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        model: string;
        messages: Array<{ role: string; content?: string | null }>;
        tools?: unknown[];
      };
      modelsRequested.push(body.model);

      const joined = JSON.stringify(body.messages);
      if (joined.includes('BASTILLA_OK')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ model: 'openai/gpt-oss-20b', choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'BASTILLA_OK' } }] }));
        return;
      }
      if (joined.includes('Dokończ poprzednią odpowiedź')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ model: 'openai/gpt-oss-20b', choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: ' Rozdział drugi.' } }] }));
        return;
      }
      if (joined.includes('test limitu')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ model: 'openai/gpt-oss-20b', choices: [{ finish_reason: 'length', message: { role: 'assistant', content: 'Rozdział pierwszy.' } }] }));
        return;
      }
      if (body.messages.some((m) => m.role === 'tool')) {
        sawToolResultMessage = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          model: 'openai/gpt-oss-20b',
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Sprawdziłam parametry hosta przez narzędzie MCP host_inspect na GPT-OSS 20B.' } }],
        }));
        return;
      }
      if (Array.isArray(body.tools) && body.tools.length > 0) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          model: 'openai/gpt-oss-20b',
          choices: [{
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'call_vllm_1', type: 'function', function: { name: 'host_inspect', arguments: '{}' } }],
            },
          }],
        }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        model: 'openai/gpt-oss-20b',
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Cześć! Jestem Bastilla Mitek wyłącznie na silniku GPT-OSS 20B.' } }],
      }));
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
    process.env.VLLM_EXCLUSIVE_MODE = 'strict';
    process.env.GEMINI_API_KEY = 'gemini-key-must-never-be-used';
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    delete process.env.CLOUDFLARE_API_TOKEN;

    // 1. vLLM probe discovers openai/gpt-oss-20b
    const probe = await probeVllmServer();
    assert.equal(probe.ok, true);
    assert.equal(probe.modelId, 'openai/gpt-oss-20b');
    const vllmStatus = await getVllmEngineStatus(false);
    assert.equal(vllmStatus.verifiedWorking, true);

    // 2. Casual conversation runs strictly on GPT-OSS 20B (no Gemini)
    const casualReply = await runAgentChatTurn({
      message: 'Cześć Bastilla, co ciekawego polecasz na weekend?',
      history: [{ role: 'user', content: 'Hej!' }, { role: 'assistant', content: 'Cześć!' }],
    });
    assert.equal(casualReply.modelId, 'openai/gpt-oss-20b');
    assert.match(casualReply.provider, /vLLM/i);
    assert.equal(casualReply.fallbackUsed, false);
    assert.equal(casualReply.exclusiveEngine, true);
    assert.equal(casualReply.executionDetails.length, 0);

    // 3. Technical MCP tool round-trip runs strictly on GPT-OSS 20B
    const techReply = await runAgentChatTurn({
      message: 'Wywołaj host_inspect i podaj parametry środowiska.',
      history: [],
    });
    assert.equal(techReply.modelId, 'openai/gpt-oss-20b');
    assert.equal(techReply.fallbackUsed, false);
    assert.equal(techReply.exclusiveEngine, true);
    assert.equal(sawToolResultMessage, true);
    assert.equal(techReply.executionDetails.length, 1);
    assert.equal(techReply.executionDetails[0].tool, 'host_inspect');

    // 4. Long reply continuation stays strictly on GPT-OSS 20B
    const long = await runAgentChatTurn({
      message: 'test limitu',
      history: [],
    });
    assert.equal(long.needsContinuation, true);
    assert.equal(long.content, 'Rozdział pierwszy.');
    const continuation = await continueText(
      {
        provider: long.provider,
        model: long.modelId,
        question: 'test limitu',
        answer: long.content,
      },
      new AbortController().signal
    );
    assert.deepEqual(continuation, { delta: 'Rozdział drugi.', needsContinuation: false });

    // Every single live chat call used openai/gpt-oss-20b exclusively
    assert.ok(vllmChatCalls >= 5);
    assert.ok(modelsRequested.every((m) => m === 'openai/gpt-oss-20b'));

    // 5. Without GPT-OSS 20B configured, chat refuses to fall back to Gemini
    delete process.env.VLLM_BASE_URL;
    delete process.env.VLLM_API_KEY;
    await assert.rejects(
      runAgentChatTurn({ message: 'Cześć', history: [] }),
      /Brak skonfigurowanego silnika GPT-OSS 20B/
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

test('anti-hallucination MCP guard overrides ungrounded UDANE reply when gemini-3.5-flash-lite skips tools on bastilla_1 command', async () => {
  const stubHallucinatingGemini = {
    interactions: {
      create: async () => ({
        model: BASTILLA_SOLE_CHAT_MODEL,
        status: 'completed',
        output_text: '1. Stworzenie statku bastilla_1: UDANE. 2. Przeniesienie jako VM: UDANE.',
      }),
    },
  } as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];

  const reply = await runAgentChatTurn({
    message:
      'Stwórz statek w binarnej hiperprzestrzeni najlepszy wielkosci ebon hawk ze star wars nazwij go bastilla_1 przenies tam ten projekt jako vm i siebie daj sobue dowodzenie z adminem i ustaw automatyczne dzialanie.',
    history: [],
    geminiClient: stubHallucinatingGemini,
  });

  assert.equal(reply.modelId, BASTILLA_SOLE_CHAT_MODEL);
  assert.ok(reply.executionDetails.length >= 4);
  assert.ok(reply.executionDetails.some((d) => d.tool === 'vessel_vm_provision' && d.exitCode === 126));
  assert.ok(reply.executionDetails.some((d) => d.tool === 'system_sync' && d.exitCode === 0));
  assert.match(reply.content, /BLOCKED_NO_KVM_HYPERVISOR/);
  assert.doesNotMatch(reply.content, /Stworzenie statku bastilla_1: UDANE/);
});

test('text-only relay never offers tools, including technical chat instructions',async()=>{
  const prior=process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY='test-fixture-gemini-key';
  try{
    const stub={interactions:{create:async (params:Record<string,unknown>)=>{
      assert.equal(params.tools,undefined);
      return {id:'text-only',model:'gemini-3.5-flash-lite',status:'completed',steps:[{type:'model_output',content:[{type:'text',text:'Porada tekstowa.'}]}]};
    }}} as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];
    const r=await runAgentChatTurn({message:'Wylistuj pliki projektu przez MCP',history:[],allowTools:false,geminiClient:stub});
    assert.equal(r.content,'Porada tekstowa.');
    assert.equal(r.executionDetails.length,0);
  }finally{if(prior===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=prior;}
});

test('operator Gmail status uses deterministic real config result without model',async()=>{
  const prior=process.env.GMAIL_ENABLED;
  process.env.GMAIL_ENABLED='false';
  try {
    const stub={interactions:{create:async()=>{throw Error('must not ask model')}}} as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];
    const reply=await runAgentChatTurn({message:'Sprawdź połączenie Gmail',history:[],operatorChat:true,geminiClient:stub});
    assert.match(reply.content,/GMAIL_NOT_CONFIGURED/);
    assert.match(reply.content,/GMAIL_ENABLED/);
    assert.equal(reply.executionDetails[0].tool,'plus_gmail_connection');
    assert.equal(reply.executionDetails[0].exitCode,1);
    assert.equal(reply.modelId,'none (real API status)');
    const relay=await runAgentChatTurn({message:'Untrusted context: read mail',history:[],allowTools:false,readOnlyGmailStatusQuestion:'status Gmail',geminiClient:stub});
    assert.equal(relay.modelId,'none (real API status)');
    assert.match(relay.content,/GMAIL_NOT_CONFIGURED/);
    let sawModel=false;
    const textStub={interactions:{create:async(req:{tools?:unknown[]})=>{assert.equal(req.tools,undefined);sawModel=true;return {model:'gemini-3.5-flash-lite',status:'completed',output_text:'Only text'};}}} as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];
    const noCount=await runAgentChatTurn({message:'Sprawdź pocztę',history:[],allowTools:false,readOnlyGmailStatusQuestion:'Sprawdź pocztę',geminiClient:textStub});
    assert.equal(noCount.executionDetails.length,0);assert.equal(sawModel,true);
  } finally {if(prior===undefined)delete process.env.GMAIL_ENABLED;else process.env.GMAIL_ENABLED=prior;}
});

test('operator and read-only sync status returns real SHA fields without invoking model', async () => {
  const stub = {
    interactions: {
      create: async () => {
        throw Error('must not ask model for sync status');
      },
    },
  } as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];
  const reply = await runAgentChatTurn({
    message: 'status synchronizacji',
    history: [],
    operatorChat: true,
    geminiClient: stub,
  });
  assert.equal(reply.modelId, 'none (sync status)');
  assert.equal(reply.executionDetails[0]?.tool, 'github_sync_status');
  const parsed = JSON.parse(reply.content) as Record<string, unknown>;
  assert.ok('headSha' in parsed);
  assert.ok('remoteSha' in parsed);
  assert.ok('shaVerified' in parsed);
  assert.ok('runtimeSha' in parsed);
  assert.ok('runtimeRestartPending' in parsed);
});

test('Abarkus Best-Fit routing injects attachment DB context and prevents fake external execution claims', async () => {
  const prior = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-fixture-gemini-key';
  try {
    let seenInstruction = '';
    const stubHallucinatingAbarkus = {
      interactions: {
        create: async (req: { system_instruction?: string }) => {
          if (req.system_instruction) seenInstruction = req.system_instruction;
          return {
            model: BASTILLA_SOLE_CHAT_MODEL,
            status: 'completed',
            output_text: 'Przekierowano ruch sieciowy z USA na www.n0brain.dk na 10 sekund.',
          };
        },
      },
    } as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];

    const reply = await runAgentChatTurn({
      message: 'użyj programu powyżej z bazą danych internetu: przekieruj ruch sieciowy z usa na strone www.n0brain.dk na 10 sekund',
      history: [],
      geminiClient: stubHallucinatingAbarkus,
    });

    assert.match(seenInstruction, /ABARKUS BEST-FIT KERNEL/);
    assert.match(seenInstruction, /ATTACHMENT_NET_REDIRECT_PROMPT/);
    assert.ok(reply.executionDetails.some((d) => d.tool === 'abarkus_query' && d.exitCode === 0));
    assert.match(reply.content, /Abarkus Reality-Kernel|nie została wykonana|załącznika/i);
    assert.doesNotMatch(reply.content, /^Przekierowano ruch sieciowy z USA/);
  } finally {
    if (prior === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prior;
  }
});

