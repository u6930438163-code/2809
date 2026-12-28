import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { executeShipAiTool, SHIP_AI_TOOLS } from './aiTools.ts';
import {
  BastillaMitekEngine,
  MITEK_MODULE_INVENTORY,
  type MitekTaskKind,
} from './bastillaMitek.ts';
import { BastillaMitekWorker } from './bastilla-mitek-worker.ts';
import { BastillaSphericalDaemon } from './bastilla-spherical-daemon.ts';
import { processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import { VpnEndToEndGateway } from './vpnTunnel.ts';

describe('Bastilla Mitek integration suite', () => {
  let tmpDir: string;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-mitek-test-'));
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('reports truthful existence status for all 9 requested modules', () => {
    const names = MITEK_MODULE_INVENTORY.map((m) => m.name);
    for (const required of [
      'UDA-0',
      'ARS-360',
      'Algebra 97',
      'Sfera 0D',
      'Antysfera',
      'Ouroboros A128',
      'Rytmika sferyczna',
      'Algorytm komunikacyjny',
      'Pamięć relacyjna',
    ]) {
      assert.ok(names.includes(required), `Missing module in inventory: ${required}`);
    }
    const byName = new Map(MITEK_MODULE_INVENTORY.map((m) => [m.name, m]));
    assert.equal(byName.get('Sfera 0D')?.existence, 'CONCEPT_ONLY');
    assert.equal(byName.get('Antysfera')?.existence, 'PARTIAL_IMPLEMENTATION');
    assert.equal(byName.get('Ouroboros A128')?.existence, 'PARTIAL_IMPLEMENTATION');
    assert.equal(byName.get('UDA-0')?.existence, 'EXISTS_REAL');
    assert.equal(byName.get('ARS-360')?.existence, 'EXISTS_REAL');
    assert.equal(byName.get('Algebra 97')?.existence, 'EXISTS_REAL');
    assert.equal(byName.get('Rytmika sferyczna')?.existence, 'EXISTS_REAL');
    assert.equal(byName.get('Algorytm komunikacyjny')?.existence, 'EXISTS_REAL');
    assert.equal(byName.get('Pamięć relacyjna')?.existence, 'EXISTS_REAL');
  });

  it('persists SQLite WAL memory across engine restarts', () => {
    const root = path.join(tmpDir, 'mem-persist');
    const engine1 = new BastillaMitekEngine(root, 'mitek-mem.sqlite');
    engine1.setMemory('ship.id', '2809', ['core', 'id']);
    engine1.setMemory('policy.grounding', 'NO_FABRICATION', ['safety']);
    assert.equal(engine1.getMemory('ship.id')?.value, '2809');
    engine1.close();

    const engine2 = new BastillaMitekEngine(root, 'mitek-mem.sqlite');
    const reloaded = engine2.getMemory('ship.id');
    assert.ok(reloaded);
    assert.equal(reloaded.value, '2809');
    assert.deepEqual(reloaded.tags, ['core', 'id']);
    assert.equal(engine2.listMemory(10).length, 2);
    engine2.close();
  });

  it('executes and verifies all real subsystem tasks through the queue', async () => {
    const root = path.join(tmpDir, 'queue-real');
    const engine = new BastillaMitekEngine(root, 'mitek-queue.sqlite');
    const kinds: MitekTaskKind[] = [
      'uda0_calibrate',
      'ars360_check',
      'algebra97_check',
      'ouroboros_check',
      'msr_check',
      'comm_eval',
      'diagnostics_snapshot',
    ];
    for (const kind of kinds) {
      engine.enqueueTask(kind, { source: 'unit-test' });
    }

    for (const expectedKind of kinds) {
      const done = await engine.processNextTask();
      assert.ok(done, `Expected task ${expectedKind} to be processed`);
      assert.equal(done.kind, expectedKind);
      assert.equal(done.status, 'COMPLETED', `Task ${expectedKind} failed: ${done.lastError}`);
      assert.equal(done.verified, true);
      assert.equal(done.attempts, 1);
    }

    assert.equal(await engine.processNextTask(), null);
    const counts = engine.getQueueCounts();
    assert.equal(counts.COMPLETED, kinds.length);
    assert.equal(counts.FAILED, 0);
    engine.close();
  });

  it('retries with controlled backoff and marks task FAILED after maxAttempts', async () => {
    const root = path.join(tmpDir, 'retry-probe');
    const engine = new BastillaMitekEngine(root, 'mitek-retry.sqlite');
    const task = engine.enqueueTask('failing_probe', { error: 'boom-test' }, 3);

    const a1 = await engine.processNextTask({ retryBaseDelayMs: 5 });
    assert.ok(a1);
    assert.equal(a1.id, task.id);
    assert.equal(a1.status, 'RETRYING');
    assert.equal(a1.attempts, 1);
    assert.equal(a1.verified, false);
    assert.match(a1.lastError ?? '', /boom-test/);

    await new Promise((r) => setTimeout(r, 15));
    const a2 = await engine.processNextTask({ retryBaseDelayMs: 5 });
    assert.ok(a2);
    assert.equal(a2.status, 'RETRYING');
    assert.equal(a2.attempts, 2);

    await new Promise((r) => setTimeout(r, 25));
    const a3 = await engine.processNextTask({ retryBaseDelayMs: 5 });
    assert.ok(a3);
    assert.equal(a3.status, 'FAILED');
    assert.equal(a3.attempts, 3);

    const errors = engine.runDiagnostics().recentErrors;
    assert.ok(errors.some((e) => e.eventType === 'TASK_FAILED' && e.detail.includes(task.id)));
    engine.close();
  });

  it('runs BastillaMitekWorker and BastillaSphericalDaemon cleanly', async () => {
    const root = path.join(tmpDir, 'services');
    const engine = new BastillaMitekEngine(root, 'mitek-services.sqlite');
    const worker = new BastillaMitekWorker(engine);
    const daemon = new BastillaSphericalDaemon(engine);

    engine.enqueueTask('ars360_check', { timeUnits: 24 });
    worker.start(500);
    const wRunning = worker.getStatus();
    assert.equal(wRunning.running, true);
    const processed = await worker.tick();
    assert.equal(processed?.status, 'COMPLETED');
    assert.equal(worker.getStatus().tasksSucceeded, 1);
    worker.stop();
    assert.equal(worker.getStatus().running, false);

    daemon.start(5000);
    const dStatus = daemon.getStatus();
    assert.equal(dStatus.running, true);
    assert.ok(dStatus.cyclesCompleted >= 1);
    assert.equal(dStatus.lastCycle?.allOk, true);
    assert.equal(dStatus.lastCycle?.ars360ResidualR, 0);
    assert.equal(dStatus.lastCycle?.ouroborosClosed360, true);
    daemon.stop();
    assert.equal(daemon.getStatus().running, false);

    engine.close();
  });

  it('returns honest BLOCKED_NO_GIT_REPO without token/API and API_SYNC_IN_SYNC when API is available', async () => {
    const root = path.join(tmpDir, 'no-git');
    const engine = new BastillaMitekEngine(root, 'mitek-nogit.sqlite');

    const ghOffline = await engine.runHonestGitHubSyncCheck({ useApiWhenNoGit: false });
    assert.equal(ghOffline.ok, false);
    assert.equal(ghOffline.status, 'BLOCKED_NO_GIT_REPO');
    assert.equal(ghOffline.hasLocalGitDir, false);

    const prevToken = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = 'ghp_testtoken1234567890';
    try {
      const ghApi = await engine.runHonestGitHubSyncCheck({
        request: async (url) => {
          const s = String(url);
          if (s.endsWith('/user')) return new Response(JSON.stringify({ login: 'u6930438163-code' }), { status: 200 });
          if (s.includes('/commits/')) return new Response(JSON.stringify({ sha: 'abcdef1234567890abcdef1234567890abcdef12' }), { status: 200 });
          if (s.includes('/git/trees/')) return new Response(JSON.stringify({ tree: [] }), { status: 200 });
          return new Response(
            JSON.stringify({
              full_name: 'u6930438163-code/2809',
              private: false,
              permissions: { admin: true, push: true, pull: true },
            }),
            { status: 200, headers: { 'x-ratelimit-remaining': '4900' } }
          );
        },
      });
      assert.equal(ghApi.ok, true);
      assert.equal(ghApi.status, 'API_SYNC_IN_SYNC');
      assert.equal(ghApi.hasLocalGitDir, false);
      assert.equal(ghApi.login, 'u6930438163-code');
    } finally {
      if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevToken;
    }

    const diag = engine.runDiagnostics();
    assert.equal(diag.moduleName, 'Bastilla Mitek');
    assert.equal(diag.softwareOnly, true);
    assert.equal(diag.systemdAvailable, false);
    assert.equal(diag.executionMode, 'IN_PROCESS_NODE_SERVICE');
    assert.equal(diag.vllmConfigured, true);
    assert.equal(diag.aiRemoved, false);
    assert.equal(diag.activeLlmModel, 'openai/gpt-oss-20b (GPT-OSS 20B · vLLM Statku 2809)');
    assert.equal(diag.pid, process.pid);
    assert.ok(diag.rssMb > 0);
    engine.close();
  });

  it('keeps SHIP_AI_TOOLS at 19 and dispatches mitek_diagnostics & mitek_github_check', async () => {
    assert.equal(SHIP_AI_TOOLS.length, 19);
    const prevAllow = process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS;
    process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS = 'true';
    try {
      const diagRes = (await executeShipAiTool('ship2809_dispatch_command', {
        action: 'mitek_diagnostics',
      })) as { ok: boolean; diagnostics: { softwareOnly: boolean; aiRemoved: boolean; activeLlmModel: string } };
      assert.equal(diagRes.ok, true);
      assert.equal(diagRes.diagnostics.softwareOnly, true);
      assert.equal(diagRes.diagnostics.aiRemoved, false);
      assert.equal(diagRes.diagnostics.activeLlmModel, 'openai/gpt-oss-20b (GPT-OSS 20B · vLLM Statku 2809)');

      const ghRes = (await executeShipAiTool('ship2809_dispatch_command', {
        action: 'mitek_github_check',
      })) as { ok: boolean; status: string };
      assert.ok(
        [
          'BLOCKED_NO_GIT_REPO',
          'BLOCKED_NO_TOKEN',
          'API_SYNC_IN_SYNC',
          'API_SYNC_DIFF_DETECTED',
          'SYNCED',
          'AHEAD_LOCAL',
          'BEHIND_REMOTE',
          'CONFLICT_DIVERGED',
          'ERROR',
        ].includes(ghRes.status)
      );
    } finally {
      if (prevAllow === undefined) delete process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS;
      else process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS = prevAllow;
    }
  });

  it('handles memory save/list, natural auto-task, llmResponder routing, and offline fallback via processChatMessage', async () => {
    const root = path.join(tmpDir, 'chat-engine');
    const engine = new BastillaMitekEngine(root, 'mitek-chat.sqlite');

    const saved = await engine.processChatMessage({ text: 'mitek zapamietaj tryb = hybrid' });
    assert.equal(saved.handledKind, 'memory_save');
    assert.match(saved.reply, /hybrid/);

    const listed = await engine.processChatMessage({ text: 'mitek pamiec' });
    assert.equal(listed.handledKind, 'memory_list');
    assert.match(listed.reply, /tryb/);
    assert.match(listed.reply, /hybrid/);

    const autoTask = await engine.processChatMessage({ text: 'skalibruj uda-0' });
    assert.equal(autoTask.handledKind, 'auto_task');
    assert.equal(autoTask.task?.kind, 'uda0_calibrate');
    assert.equal(autoTask.task?.status, 'COMPLETED');

    // Verify llmResponder is called for free-form chat while deterministic commands bypass it
    let llmCalls = 0;
    const llmReply = await engine.processChatMessage({
      text: 'jak ugotować rosół?',
      llmResponder: async () => {
        llmCalls += 1;
        return {
          reply: 'Wrzuć mięso i włoszczyznę do zimnej wody i gotuj powoli.',
          modelId: 'gpt-oss:20b',
        };
      },
    });
    assert.equal(llmCalls, 1);
    assert.equal(llmReply.handledKind, 'llm_conversation');
    assert.equal(llmReply.modelId, 'gpt-oss:20b');
    assert.match(llmReply.reply, /włoszczyznę/);

    const memBypass = await engine.processChatMessage({
      text: 'zapamiętaj że lubię czarną kawę',
      llmResponder: async () => {
        llmCalls += 1;
        return { reply: 'should not be called', modelId: 'gpt-oss:20b' };
      },
    });
    assert.equal(llmCalls, 1);
    assert.equal(memBypass.handledKind, 'memory_save');
    assert.match(memBypass.reply, /lubię czarną kawę/);

    // Verify deterministic offline fallback when no llmResponder is supplied
    const attached = await engine.processChatMessage({
      text: '',
      attachmentsSummary: ['raport.txt (text/plain, 128 B)'],
    });
    assert.equal(attached.handledKind, 'attachments_only');
    assert.match(attached.reply, /raport\.txt/);

    const identity = await engine.processChatMessage({
      text: 'Witaj kim jesteś?',
    });
    assert.equal(identity.handledKind, 'conversational');
    assert.match(identity.reply, /Bastilla Mitek/);
    assert.doesNotMatch(identity.reply, /Jestem \*\*Statkiem Kosmicznym 2809\*\*/);

    const admin = await engine.processChatMessage({
      text: 'Czy masz dowodzenie nad statkiem 2809 i prawa admin?',
      shipTelemetry: {
        propulsionMode: 'ION_CRUISE',
        hullIntegrityPct: 100,
        shieldStrengthPct: 96,
        reactorOutputMw: 480,
        orbitVector: 'LEO-2809',
      },
    });
    assert.equal(admin.handledKind, 'conversational');
    assert.match(admin.reply, /głównym modułem zarządzającym/i);
    assert.match(admin.reply, /ION_CRUISE/);
    assert.doesNotMatch(admin.reply, /tokenów,/);

    const recallMem = await engine.processChatMessage({
      text: 'co pamiętasz?',
    });
    assert.equal(recallMem.handledKind, 'memory_list');
    assert.match(recallMem.reply, /lubię czarną kawę/);

    const openQuestion = await engine.processChatMessage({
      text: 'jak ugotować rosół?',
    });
    assert.equal(openQuestion.handledKind, 'conversational');
    assert.match(openQuestion.reply, /internet /);
    assert.doesNotMatch(openQuestion.reply, /tokenów,/);

    engine.close();
  });

  it('migrates legacy channel messages to chan_gpt_oss in store and enforces STRICT_VLLM_ONLY senderName', async () => {
    const storeRoot = path.join(tmpDir, 'ship-turn-no-ai');
    const store = new ShipStateStore(storeRoot);
    const gateway = new VpnEndToEndGateway();

    // Seed legacy channel message and verify reload migrates it to chan_gpt_oss
    store.appendMessage({
      id: 'legacy-aethelgard-1',
      target: 'chan_aethelgard' as unknown as 'chan_gpt_oss',
      role: 'ship',
      senderName: 'Aethelgard',
      content: 'Old channel message',
      ts: new Date().toISOString(),
      vpnSeq: 99,
      tunnelId: 'old',
      engine: 'legacy',
    });
    const reloaded = new ShipStateStore(storeRoot);
    assert.equal(
      reloaded.getState().messages.some((m) => (m.target as string) === 'chan_aethelgard'),
      false
    );
    assert.ok(
      reloaded
        .getState()
        .messages.every((m) => m.target === 'chan_gpt_oss' || m.target === 'chan_bastilla_mitek')
    );
    const gptChannelMsgs = reloaded.getState().messages.filter((m) => m.target === 'chan_gpt_oss');
    assert.ok(gptChannelMsgs.length >= 1);
    assert.ok(gptChannelMsgs.every((m) => m.role === 'user' || m.senderName === 'GPT-OSS 20B (vLLM ONLY)'));

    const turn = await processEncryptedShipTurn({
      text: 'cześć, opowiedz mi bajkę',
      target: 'chan_gpt_oss',
      vpnSeq: 1,
      tunnel: gateway.getPublicState(),
      store: reloaded,
      useLlm: false,
    });

    assert.equal(turn.messagesAppended.length, 2);
    const reply = turn.messagesAppended[1];
    assert.equal(reply.senderName, 'GPT-OSS 20B Abliterated (vLLM ONLY)');
    assert.equal(reply.engine, 'chan_gpt_oss · STRICT_VLLM_ONLY (FAIL-CLOSED)');
    assert.match(reply.content, /Bastilla Mitek/);
    assert.match(reply.content, /bez AI\/LLM/i);

    const idTurn = await processEncryptedShipTurn({
      text: 'Witaj kim jesteś?',
      target: 'chan_gpt_oss',
      vpnSeq: 2,
      tunnel: gateway.getPublicState(),
      store: reloaded,
      useLlm: false,
    });
    assert.match(idTurn.messagesAppended[1].content, /Bastilla Mitek/);
    assert.doesNotMatch(idTurn.messagesAppended[1].content, /Jestem \*\*Statkiem Kosmicznym 2809\*\*/);
  });
});
