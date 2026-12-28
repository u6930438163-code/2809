import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  formatGeminiError,
  GEMINI_CHAT_MODEL,
  ShipGeminiChatEngine,
  shipGeminiChatEngine,
  type GeminiInteractionsClientLike,
} from './geminiChatEngine.ts';
import type { MitekConversationRequest } from './mitekLlm.ts';
import { processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import { VpnEndToEndGateway } from './vpnTunnel.ts';

const tmpDirs: string[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop()!;
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      // ignore cleanup
    }
  }
});

function makeBaseRequest(text: string): MitekConversationRequest {
  return {
    text,
    target: 'chan_gpt_oss',
    history: [
      {
        id: 'u-1',
        target: 'chan_gpt_oss',
        role: 'user',
        senderName: 'Ty',
        content: 'Cześć, jestem Marek.',
        ts: new Date().toISOString(),
        vpnSeq: 1,
        tunnelId: 't-gem',
        engine: 'vpn-e2e',
      },
      {
        id: 'a-1',
        target: 'chan_gpt_oss',
        role: 'ship',
        senderName: 'GPT-OSS 20B Abliterated (vLLM ONLY)',
        content: 'Cześć Marku! Gotowy na swobodną rozmowę.',
        ts: new Date().toISOString(),
        vpnSeq: 1,
        tunnelId: 't-gem',
        engine: 'vLLM LIVE · openai/gpt-oss-20b (LOCKED)',
      },
    ],
    diagnostics: {
      moduleName: 'Bastilla Mitek',
      softwareOnly: true,
      aiRemoved: false,
      pid: process.pid,
      nodeVersion: process.version,
      uptimeSec: 15,
      rssMb: 72,
      activeLlmModel: GEMINI_CHAT_MODEL,
      vllmConfigured: true,
      githubTokenConfigured: false,
      hasLocalGitRepo: false,
      systemdAvailable: false,
      executionMode: 'IN_PROCESS_NODE_SERVICE',
      sqlitePath: '/tmp/test.sqlite',
      queueCounts: { PENDING: 0, RUNNING: 0, RETRYING: 0, COMPLETED: 1, FAILED: 0 },
      memoryEntriesCount: 1,
      auditEntriesCount: 2,
      recentErrors: [],
      moduleInventory: [],
      checkedAt: new Date().toISOString(),
    },
    memoryEntries: [{ key: 'ulubiony_jezyk', value: 'TypeScript', tags: ['pref'], updatedAt: new Date().toISOString() }],
    workerRunning: true,
    workerSucceeded: 1,
    daemonRunning: true,
    daemonCycles: 3,
    operatorName: 'Marek',
    shipTelemetry: {
      propulsionMode: 'ION_CRUISE',
      hullIntegrityPct: 100,
      shieldStrengthPct: 96,
      reactorOutputMw: 480,
      orbitVector: 'LEO-2809',
    },
  };
}

describe('ShipGeminiChatEngine (permanently disabled · GPT-OSS 20B ONLY)', () => {
  it('blocks generateReply even when a mock Gemini client or API key is supplied', async () => {
    const engine = new ShipGeminiChatEngine();
    let clientCalled = false;
    const mockClient: GeminiInteractionsClientLike = {
      interactions: {
        create: async () => {
          clientCalled = true;
          return { id: 'never', status: 'completed', output_text: 'blocked' };
        },
      },
    };

    await assert.rejects(
      () => engine.generateReply(makeBaseRequest('Jak masz się dzisiaj?'), mockClient),
      (err: unknown) =>
        err instanceof Error &&
        (err as { code?: string; statusCode?: number }).code === 'GEMINI_DISABLED' &&
        (err as { statusCode?: number }).statusCode === 403
    );
    assert.equal(clientCalled, false);
    assert.equal(engine.isConfigured(), false);
    assert.equal(engine.getChatEngineMode(), 'LOCAL_VLLM_ONLY');
    const telemetry = engine.getTelemetry();
    assert.equal(telemetry.sdk, 'DISABLED (STRICT GPT-OSS 20B ONLY)');
    assert.equal(telemetry.configured, false);
    assert.equal(telemetry.status, 'LOCAL_ONLY');
    assert.equal(telemetry.totalCalls, 0);
  });

  it('rejects any attempt to switch away from LOCAL_VLLM_ONLY and formats errors as 403 GEMINI_DISABLED', async () => {
    const engine = new ShipGeminiChatEngine();
    assert.equal(engine.setChatEngineMode('LOCAL_VLLM_ONLY'), 'LOCAL_VLLM_ONLY');
    assert.throws(
      () => engine.setChatEngineMode('GEMINI_VLLM_HYBRID' as never),
      (err: unknown) => (err as { code?: string; statusCode?: number }).code === 'GEMINI_DISABLED'
    );

    const formatted = formatGeminiError({ status: 429, message: 'RESOURCE_EXHAUSTED' });
    assert.equal(formatted.statusCode, 403);
    assert.equal(formatted.code, 'GEMINI_DISABLED');
    assert.match(formatted.message, /GPT-OSS 20B/);
  });

  it('keeps engine vllm / gemini status locked on LOCAL_VLLM_ONLY and rejects engine gemini in chat', async () => {
    const ws = makeTmpDir('gemini-cmds-');
    const store = new ShipStateStore(ws);
    const tunnel = new VpnEndToEndGateway().getPublicState();

    const offTurn = await processEncryptedShipTurn({
      text: 'engine vllm',
      target: 'chan_gpt_oss',
      vpnSeq: 1,
      tunnel,
      store,
      useLlm: false,
    });
    assert.equal(shipGeminiChatEngine.getChatEngineMode(), 'LOCAL_VLLM_ONLY');
    assert.match(offTurn.messagesAppended[1].content, /LOCAL_VLLM_ONLY/);

    const onTurn = await processEncryptedShipTurn({
      text: 'engine gemini',
      target: 'chan_gpt_oss',
      vpnSeq: 2,
      tunnel,
      store,
      useLlm: false,
    });
    assert.equal(shipGeminiChatEngine.getChatEngineMode(), 'LOCAL_VLLM_ONLY');
    assert.match(onTurn.messagesAppended[1].content, /403 GEMINI_DISABLED/);

    const statusTurn = await processEncryptedShipTurn({
      text: 'gemini status',
      target: 'chan_gpt_oss',
      vpnSeq: 3,
      tunnel,
      store,
      useLlm: false,
    });
    assert.match(statusTurn.messagesAppended[1].content, /WYŁĄCZONY|DISABLED/i);
    assert.equal(statusTurn.computerTelemetry.geminiEngine?.configured, false);
    assert.equal(statusTurn.computerTelemetry.geminiEngine?.chatEngineMode, 'LOCAL_VLLM_ONLY');
  });
});

