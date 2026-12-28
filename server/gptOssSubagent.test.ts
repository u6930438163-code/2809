import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BastillaAiStudioSubagent } from './bastillaSubagent.ts';
import {
  GptOssSubagentEngine,
  isAllowedGptOss20bModel,
  resolveSafeLoopbackEndpoint,
  shipGptOssSubagent,
  stripGptOssReasoningTokens,
} from './gptOssSubagent.ts';
import { collectOnboardComputerTelemetry, processEncryptedShipTurn } from './shipComputer.ts';
import { maskPublicComputerTelemetry } from './stealthDefense.ts';
import { ShipStateStore } from './store.ts';
import { VpnEndToEndGateway } from './vpnTunnel.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('GptOssSubagentEngine executes full vLLM multi-round tool mission (read, patch, check, rollback) and persists in SQLite WAL', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gpt-oss-subagent-vllm-'));
  let engine: GptOssSubagentEngine | null = null;
  try {
    fs.writeFileSync(path.join(tmp, 'package.json'), '{"name":"mission-test-repo","scripts":{"test":"echo ok"}}\n');
    fs.writeFileSync(path.join(tmp, '.env'), 'GEMINI_API_KEY=AIzaSuperSecret123456789\n');
    fs.mkdirSync(path.join(tmp, 'src'));
    fs.writeFileSync(path.join(tmp, 'src', 'hello.ts'), 'export const GREETING = "old";\n');

    let chatRound = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === 'http://127.0.0.1:8100/v1/models') {
        return jsonResponse({ data: [{ id: 'openai/gpt-oss-20b' }] });
      }
      if (url === 'http://127.0.0.1:11434/api/tags') {
        throw new Error('ECONNREFUSED');
      }
      if (url === 'http://127.0.0.1:8100/v1/chat/completions') {
        chatRound += 1;
        const reqBody = JSON.parse(String(init?.body || '{}')) as { messages?: Array<{ role: string; content: string }> };
        assert.ok(Array.isArray(reqBody.messages));

        if (chatRound === 1) {
          return jsonResponse({
            model: 'openai/gpt-oss-20b',
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    { id: 'c1', type: 'function', function: { name: 'workspace_list_files', arguments: '{"path":"src"}' } },
                    { id: 'c2', type: 'function', function: { name: 'workspace_read_file', arguments: '{"path":"src/hello.ts"}' } },
                  ],
                },
              },
            ],
          });
        }
        if (chatRound === 2) {
          return jsonResponse({
            model: 'openai/gpt-oss-20b',
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      id: 'c3',
                      type: 'function',
                      function: {
                        name: 'workspace_patch_file',
                        arguments: JSON.stringify({
                          path: 'src/hello.ts',
                          searchText: 'GREETING = "old"',
                          replaceText: 'GREETING = "gpt-oss-20b"',
                        }),
                      },
                    },
                    { id: 'c4', type: 'function', function: { name: 'project_run_check', arguments: '{"check":"status"}' } },
                  ],
                },
              },
            ],
          });
        }
        return jsonResponse({
          model: 'openai/gpt-oss-20b',
          usage: { completion_tokens: 48 },
          choices: [
            {
              message: {
                role: 'assistant',
                content:
                  '<think>wewnetrzne rozumowanie</think><|channel|>analysis<|message|>ukryte<|channel|>final<|message|>Misja wykonana: zaktualizowano `src/hello.ts` i zweryfikowano status projektu.',
              },
            },
          ],
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const sub = new BastillaAiStudioSubagent(tmp);
    engine = new GptOssSubagentEngine({
      workspaceRoot: tmp,
      subagent: sub,
      transport: mockFetch,
      vllmBaseUrl: 'http://127.0.0.1:8100',
      ollamaBaseUrl: 'http://127.0.0.1:11434',
    });

    const availability = await engine.checkAvailability();
    assert.equal(availability.providerStatus, 'READY');
    assert.equal(availability.activeProvider, 'vllm');
    assert.equal(availability.modelId, 'openai/gpt-oss-20b');

    const created = engine.createMission({
      title: 'Aktualizacja powitania',
      directive: 'Zmień GREETING w src/hello.ts na gpt-oss-20b i sprawdź status projektu.',
      allowWrite: true,
    });
    assert.equal(created.status, 'QUEUED');

    const completed = await engine.executeMission(created.id);
    assert.equal(completed.status, 'COMPLETED');
    assert.equal(completed.provider, 'vllm');
    assert.equal(completed.modelId, 'openai/gpt-oss-20b');
    assert.equal(completed.roundsUsed, 3);
    assert.equal(completed.steps.length, 4);
    assert.equal(completed.changeIds.length, 1);
    assert.equal(completed.result?.includes('wewnetrzne rozumowanie'), false);
    assert.equal(completed.result?.includes('ukryte'), false);
    assert.match(completed.result || '', /Misja wykonana/);

    assert.equal(fs.readFileSync(path.join(tmp, 'src', 'hello.ts'), 'utf8'), 'export const GREETING = "gpt-oss-20b";\n');

    // SQLite file exists with 0600 permissions
    const dbStat = fs.statSync(path.join(tmp, 'data', 'gpt-oss-subagent.sqlite'));
    assert.equal(dbStat.mode & 0o777, 0o600);

    // Rollback restores original file content
    const rb = engine.rollbackChange(completed.changeIds[0]);
    assert.equal(rb.ok, true);
    assert.equal(rb.action, 'restored');
    assert.equal(fs.readFileSync(path.join(tmp, 'src', 'hello.ts'), 'utf8'), 'export const GREETING = "old";\n');
  } finally {
    engine?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('GptOssSubagentEngine falls back to local Ollama gpt-oss:20b and enforces read-only mission boundaries', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gpt-oss-subagent-ollama-'));
  let engine: GptOssSubagentEngine | null = null;
  try {
    fs.writeFileSync(path.join(tmp, 'README.md'), '# Repo 2809\n');

    let ollamaCalls = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url === 'http://127.0.0.1:8100/v1/models') {
        throw new Error('ECONNREFUSED');
      }
      if (url === 'http://127.0.0.1:11434/api/tags') {
        return jsonResponse({ models: [{ name: 'gpt-oss:20b' }] });
      }
      if (url === 'http://127.0.0.1:11434/api/chat') {
        ollamaCalls += 1;
        if (ollamaCalls === 1) {
          return jsonResponse({
            model: 'gpt-oss:20b',
            done: true,
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  id: 'ol1',
                  function: {
                    name: 'workspace_write_file',
                    arguments: { path: 'README.md', content: 'HACKED' },
                  },
                },
                {
                  id: 'ol2',
                  function: {
                    name: 'workspace_read_file',
                    arguments: { path: 'README.md' },
                  },
                },
              ],
            },
          });
        }
        return jsonResponse({
          model: 'gpt-oss:20b',
          done: true,
          eval_count: 60,
          eval_duration: 2_000_000_000,
          message: {
            role: 'assistant',
            content: 'Odczytano README.md w trybie tylko do odczytu; zapis został poprawnie zablokowany.',
          },
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const sub = new BastillaAiStudioSubagent(tmp);
    engine = new GptOssSubagentEngine({
      workspaceRoot: tmp,
      subagent: sub,
      transport: mockFetch,
      vllmBaseUrl: 'http://127.0.0.1:8100',
      ollamaBaseUrl: 'http://127.0.0.1:11434',
    });

    const mission = engine.createMission({
      directive: 'Sprawdź README.md w trybie tylko do odczytu.',
      allowWrite: false,
      providerMode: 'auto',
    });
    const done = await engine.executeMission(mission.id);

    assert.equal(done.status, 'COMPLETED');
    assert.equal(done.provider, 'ollama');
    assert.equal(done.modelId, 'gpt-oss:20b');
    assert.equal(done.tokensPerSecond, 30);
    assert.equal(done.steps.length, 2);
    assert.equal(done.steps[0].tool, 'workspace_write_file');
    assert.equal(done.steps[0].ok, false);
    assert.equal(done.steps[1].tool, 'workspace_read_file');
    assert.equal(done.steps[1].ok, true);
    assert.equal(fs.readFileSync(path.join(tmp, 'README.md'), 'utf8'), '# Repo 2809\n');
  } finally {
    engine?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('GptOssSubagentEngine fails honestly when both local providers are offline and validates loopback URLs and models', async () => {
  assert.throws(() => resolveSafeLoopbackEndpoint('https://api.openai.com', 'http://127.0.0.1:8100', 'VLLM_BASE_URL'));
  assert.throws(() => resolveSafeLoopbackEndpoint('http://10.0.0.5:8100', 'http://127.0.0.1:8100', 'VLLM_BASE_URL'));
  assert.equal(resolveSafeLoopbackEndpoint('http://127.0.0.1:8100/', 'http://127.0.0.1:8100', 'VLLM_BASE_URL'), 'http://127.0.0.1:8100');
  assert.equal(isAllowedGptOss20bModel('openai/gpt-oss-20b'), true);
  assert.equal(isAllowedGptOss20bModel('gpt-oss:20b'), true);
  assert.equal(isAllowedGptOss20bModel('gpt-4o'), false);
  assert.equal(stripGptOssReasoningTokens('<think>x</think>Final'), 'Final');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gpt-oss-subagent-offline-'));
  let engine: GptOssSubagentEngine | null = null;
  try {
    const offlineFetch: typeof fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    engine = new GptOssSubagentEngine({
      workspaceRoot: tmp,
      subagent: new BastillaAiStudioSubagent(tmp),
      transport: offlineFetch,
      vllmBaseUrl: 'http://127.0.0.1:8100',
      ollamaBaseUrl: 'http://127.0.0.1:11434',
    });

    const m = engine.createMission({ directive: 'Diagnostyka offline' });
    const failed = await engine.executeMission(m.id);
    assert.equal(failed.status, 'FAILED');
    assert.equal(failed.result, null);
    assert.match(failed.error || '', /GPT-OSS 20B/);

    const cancelled = engine.createMission({ directive: 'Do anulowania' });
    const cancelRes = engine.cancelMission(cancelled.id);
    assert.equal(cancelRes.ok, true);
    assert.equal(engine.getMission(cancelled.id)?.status, 'CANCELLED');

    const delRes = engine.deleteMission(cancelled.id);
    assert.equal(delRes.ok, true);
    assert.equal(engine.getMission(cancelled.id), null);
  } finally {
    engine?.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('GPT-OSS 20B subagent chat commands work end-to-end over VPN and public stealth mode masks private missions', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gpt-oss-subagent-chat-'));
  let createdMissionId: string | null = null;
  try {
    const store = new ShipStateStore(tmp);
    const gateway = new VpnEndToEndGateway();

    // 1. Subagent status command
    const statusTurn = await processEncryptedShipTurn({
      text: 'gpt-oss subagent',
      target: 'chan_gpt_oss',
      vpnSeq: 1,
      tunnel: gateway.getPublicState(),
      store,
    });
    assert.equal(statusTurn.messagesAppended.length, 2);
    assert.match(statusTurn.messagesAppended[1].content, /Subagent Misji · GPT-OSS 20B/);
    assert.match(statusTurn.messagesAppended[1].content, /```2809-ui/);

    // 2. Dispatch mission command from chat
    const dispatchTurn = await processEncryptedShipTurn({
      text: 'gpt-oss misja: [ro] Sprawdź strukturę repozytorium testowego',
      target: 'chan_gpt_oss',
      vpnSeq: 2,
      tunnel: gateway.getPublicState(),
      store,
    });
    const replyText = dispatchTurn.messagesAppended[1].content;
    const idMatch = replyText.match(/goss-[a-f0-9]{10}/);
    assert.ok(idMatch, `Expected mission ID in reply: ${replyText}`);
    createdMissionId = idMatch[0];

    // Cancel promptly so no lingering background task waits on localhost
    shipGptOssSubagent.cancelMission(createdMissionId);

    // 3. List & inspect mission commands
    const listTurn = await processEncryptedShipTurn({
      text: 'gpt-oss misje',
      target: 'chan_gpt_oss',
      vpnSeq: 3,
      tunnel: gateway.getPublicState(),
      store,
    });
    assert.match(listTurn.messagesAppended[1].content, new RegExp(createdMissionId));

    const inspectTurn = await processEncryptedShipTurn({
      text: `gpt-oss wynik ${createdMissionId}`,
      target: 'chan_gpt_oss',
      vpnSeq: 4,
      tunnel: gateway.getPublicState(),
      store,
    });
    assert.match(inspectTurn.messagesAppended[1].content, new RegExp(`Misja GPT-OSS 20B \`${createdMissionId}\``));

    // 4. Telemetry exposes gptOssSubagentState, and stealth cloak masks missions on public endpoints
    const rawComp = collectOnboardComputerTelemetry(store);
    assert.equal(rawComp.gptOssSubagentState?.agentId, 'GPT-OSS-20B-MISSION-SUBAGENT');
    assert.ok((rawComp.gptOssSubagentState?.missions.length ?? 0) >= 1);

    const maskedComp = maskPublicComputerTelemetry(rawComp, 'PHANTOM_ZERO_TRACE');
    assert.deepEqual(maskedComp.gptOssSubagentState?.missions, []);
    assert.deepEqual(maskedComp.gptOssSubagentState?.snapshots, []);
  } finally {
    if (createdMissionId) {
      shipGptOssSubagent.cancelMission(createdMissionId);
      shipGptOssSubagent.deleteMission(createdMissionId);
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
