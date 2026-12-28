import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { persistVllmConfigToEnv } from './envLoader.ts';
import {
  buildRootReportFromGptOssResult,
  parseGptOssCommandDirective,
} from './gptOssCommandRouter.ts';
import { MitekLlmError, resolveConfiguredVllmModel, resolveLocalVllmBaseUrl, type VllmChatRequest } from './mitekLlm.ts';
import { processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import { VpnEndToEndGateway } from './vpnTunnel.ts';

describe('GPT-OSS 20B Command Processor Router & End-to-End Execution', () => {
  it('classifies explicit /ai, /gpt, gpt-oss, commandMode, and natural AI Studio project commands cleanly', () => {
    const slashAi = parseGptOssCommandDirective('/ai sprawdź pliki w server i uruchom testy');
    assert.equal(slashAi.isExplicitAiPrefix, true);
    assert.equal(slashAi.forceGptOss, true);
    assert.equal(slashAi.isEmptyDirective, false);
    assert.equal(slashAi.cleanedCommand, 'sprawdź pliki w server i uruchom testy');
    assert.equal(slashAi.routeReason, 'explicit_ai_prefix');

    const emptyAi = parseGptOssCommandDirective('/ai');
    assert.equal(emptyAi.isExplicitAiPrefix, true);
    assert.equal(emptyAi.isEmptyDirective, true);
    assert.equal(emptyAi.forceGptOss, false);

    const gptOss = parseGptOssCommandDirective('gpt-oss ustaw osłony na 91%');
    assert.equal(gptOss.forceGptOss, true);
    assert.equal(gptOss.cleanedCommand, 'ustaw osłony na 91%');

    const naturalCode = parseGptOssCommandDirective('przeczytaj plik server/mitekLlm.ts');
    assert.equal(naturalCode.forceGptOss, true);
    assert.equal(naturalCode.routeReason, 'natural_ai_project_command');

    const explicitMode = parseGptOssCommandDirective('diag', 'gpt_oss_20b');
    assert.equal(explicitMode.forceGptOss, true);
    assert.equal(explicitMode.routeReason, 'explicit_command_mode');

    const fastDiag = parseGptOssCommandDirective('diag', 'auto');
    assert.equal(fastDiag.forceGptOss, false);
    assert.equal(fastDiag.routeReason, 'deterministic_or_chat');
  });

  it('persists loopback vLLM URL & GPT-OSS 20B model atomically while rejecting remote hosts or non-GPT-OSS models', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gpt-oss-env-'));
    const prevUrl = process.env.VLLM_BASE_URL;
    const prevModel = process.env.VLLM_MODEL;
    try {
      const validUrl = resolveLocalVllmBaseUrl('http://127.0.0.1:11434');
      const validModel = resolveConfiguredVllmModel('gpt-oss:20b');
      const saved = persistVllmConfigToEnv(tmpRoot, { baseUrl: validUrl, modelId: validModel });
      assert.equal(saved.baseUrl, 'http://127.0.0.1:11434');
      assert.equal(saved.modelId, 'gpt-oss:20b');
      assert.equal(process.env.VLLM_BASE_URL, 'http://127.0.0.1:11434');
      assert.equal(process.env.VLLM_MODEL, 'gpt-oss:20b');

      const envRaw = fs.readFileSync(path.join(tmpRoot, '.env'), 'utf8');
      assert.match(envRaw, /VLLM_BASE_URL=http:\/\/127\.0\.0\.1:11434/);
      assert.match(envRaw, /VLLM_MODEL=gpt-oss:20b/);

      assert.throws(() => resolveLocalVllmBaseUrl('http://10.0.0.5:8100'), MitekLlmError);
      assert.throws(() => resolveConfiguredVllmModel('gpt-4o'), MitekLlmError);
    } finally {
      if (prevUrl === undefined) delete process.env.VLLM_BASE_URL;
      else process.env.VLLM_BASE_URL = prevUrl;
      if (prevModel === undefined) delete process.env.VLLM_MODEL;
      else process.env.VLLM_MODEL = prevModel;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('executes /ai and commandMode=gpt_oss_20b commands with real AI Studio tool calls via loopback vLLM', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gpt-oss-cmd-e2e-'));
    const prevUrl = process.env.VLLM_BASE_URL;
    const prevModel = process.env.VLLM_MODEL;
    const capturedRequests: VllmChatRequest[] = [];
    let callIdx = 0;

    const server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'gpt-oss:20b' }] }));
        return;
      }
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(Buffer.from(c)));
        req.on('end', () => {
          const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as VllmChatRequest;
          capturedRequests.push(parsed);
          callIdx += 1;

          if (callIdx === 1) {
            // Round 1: GPT-OSS 20B calls ship_set_telemetry and workspace_list_files
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                model: 'gpt-oss:20b',
                choices: [
                  {
                    index: 0,
                    message: {
                      role: 'assistant',
                      content: null,
                      tool_calls: [
                        {
                          id: 'call_cmd_tel',
                          type: 'function',
                          function: {
                            name: 'ship_set_telemetry',
                            arguments: JSON.stringify({ shieldStrengthPct: 91, propulsionMode: 'VECTOR_THRUST' }),
                          },
                        },
                        {
                          id: 'call_cmd_ws',
                          type: 'function',
                          function: {
                            name: 'workspace_list_files',
                            arguments: JSON.stringify({ path: 'server' }),
                          },
                        },
                      ],
                    },
                    finish_reason: 'tool_calls',
                  },
                ],
              })
            );
            return;
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              model: 'gpt-oss:20b',
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content:
                      'Ustawiłem osłony Statku 2809 na 91%, przełączyłem napęd na VECTOR_THRUST i wylistowałem pliki katalogu server.',
                  },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 180, completion_tokens: 32, total_tokens: 212 },
            })
          );
        });
        return;
      }
      res.writeHead(404).end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected ephemeral TCP port');

    const prevAllowMutating = process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS;
    try {
      process.env.VLLM_BASE_URL = `http://127.0.0.1:${addr.port}`;
      process.env.VLLM_MODEL = 'gpt-oss:20b';
      process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS = 'true';
      const store = new ShipStateStore(tmpRoot);
      const gateway = new VpnEndToEndGateway();

      const turn = await processEncryptedShipTurn({
        text: '/ai ustaw osłony na 91%, włącz VECTOR_THRUST i sprawdź pliki w server',
        target: 'chan_gpt_oss',
        vpnSeq: 1,
        tunnel: gateway.getPublicState(),
        store,
        sourceSurface: 'computer',
      });

      assert.equal(turn.messagesAppended.length, 2);
      const replyMsg = turn.messagesAppended[1];
      assert.equal(replyMsg.engine, 'vLLM LIVE · gpt-oss:20b (LOCKED)');
      assert.ok(replyMsg.toolTraces && replyMsg.toolTraces.length === 2);
      assert.equal(replyMsg.toolTraces[0].name, 'ship_set_telemetry');
      assert.equal(replyMsg.toolTraces[0].ok, true);
      assert.equal(replyMsg.toolTraces[1].name, 'workspace_list_files');
      assert.equal(replyMsg.toolTraces[1].ok, true);

      assert.equal(store.getState().shipTelemetry.shieldStrengthPct, 91);
      assert.equal(store.getState().shipTelemetry.propulsionMode, 'VECTOR_THRUST');

      assert.equal(capturedRequests.length, 2);
      assert.equal(capturedRequests[0].tools?.length, 36);
      assert.match(String(capturedRequests[0].messages[0].content), /TRYB PRZETWARZANIA POLECEŃ GPT-OSS 20B/);

      const report = buildRootReportFromGptOssResult({
        command: '/ai diag',
        reply: replyMsg.content,
        modelId: 'gpt-oss:20b',
        latencyMs: 42,
        toolTraces: replyMsg.toolTraces,
      });
      assert.equal(report.classification, 'AI_SUBAGENT');
      assert.equal(report.actions.length, 2);
      assert.ok(report.affectedSubsystems.includes('aistudio-workspace'));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevUrl === undefined) delete process.env.VLLM_BASE_URL;
      else process.env.VLLM_BASE_URL = prevUrl;
      if (prevModel === undefined) delete process.env.VLLM_MODEL;
      else process.env.VLLM_MODEL = prevModel;
      if (prevAllowMutating === undefined) delete process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS;
      else process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS = prevAllowMutating;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
