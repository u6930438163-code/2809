import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { shipAutonomyEngine } from './autonomy-engine.ts';
import { shipDebianOs } from './debianOsEngine.ts';
import {
  buildAbliteratedVllmLaunchCommand,
  DEFAULT_ABLITERATED_HF_REPO,
  formatMissionReportMarkdown,
  gptOssMissionControl,
  sanitizeAbliteratedQuant,
  sanitizeHfRepo,
} from './gptOssMissionControl.ts';
import { mitekLlmService } from './mitekLlm.ts';
import { ShipStateStore } from './store.ts';
import { shipVmHypervisor } from './vmMigrationEngine.ts';

const tmpDirs: string[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  shipDebianOs.stopBackgroundAutopilot();
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
});

describe('gptOssMissionControl', () => {
  it('sanitizes HF abliterated repos and builds safe loopback vllm serve launch commands', () => {
    assert.equal(sanitizeHfRepo('huihui-ai/Huihui-gpt-oss-20b-abliterated'), 'huihui-ai/Huihui-gpt-oss-20b-abliterated');
    assert.equal(sanitizeHfRepo('bad repo; rm -rf /'), DEFAULT_ABLITERATED_HF_REPO);
    assert.equal(sanitizeAbliteratedQuant('awq'), 'awq');
    assert.equal(sanitizeAbliteratedQuant('invalid'), 'fp8');

    const cmd = buildAbliteratedVllmLaunchCommand({
      hfWeightsRepo: 'Orion-zhen/gpt-oss-20b-abliterated',
      servedModelId: 'openai/gpt-oss-20b',
      baseUrl: 'http://127.0.0.1:8100',
      quantization: 'awq',
    });
    assert.match(cmd, /vllm serve Orion-zhen\/gpt-oss-20b-abliterated/);
    assert.match(cmd, /--served-model-name openai\/gpt-oss-20b/);
    assert.match(cmd, /--host 127\.0\.0\.1 --port 8100/);
    assert.match(cmd, /--quantization awq/);
    assert.match(cmd, /HF_HUB_DISABLE_TELEMETRY=1/);
  });

  it('executes full Ship 2809 mission: migrates VM/GPU, catches updates, grants command & configures abliterated vLLM honestly', async () => {
    const ws = makeTmpDir('gpt-oss-mission-');
    const store = new ShipStateStore(ws);

    const mockFetch: typeof fetch = async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:8100');
    };

    const { state, githubReport } = await gptOssMissionControl.executeFullShip2809Mission(
      {
        store,
        gpuProfileId: 'DUAL_H200_NVLINK_282GB',
        hfWeightsRepo: 'huihui-ai/Huihui-gpt-oss-20b-abliterated',
        quantization: 'fp8',
      },
      { fetchImpl: mockFetch }
    );

    assert.equal(state.status, 'ACTIVE_ON_SHIP_2809');
    assert.ok(state.executedCount >= 1);
    assert.equal(state.migration.stage, 'MIGRATED_ON_SHIP_2809');
    assert.equal(state.migration.gpuProfileId, 'DUAL_H200_NVLINK_282GB');
    assert.equal(shipVmHypervisor.getState().resources.policy, 'PERFORMANCE_BURST');
    assert.equal(state.commandActive, true);
    assert.equal(state.autonomousModeEnabled, true);
    assert.equal(shipAutonomyEngine.getState().mode, 'FREE_WILL_UNBOUND');
    assert.equal(shipAutonomyEngine.getState().autonomousInitiativeEnabled, true);
    assert.equal(shipDebianOs.getState().autopilot.enabled, true);
    assert.ok(state.spacetimeSync.modulesUpdated.length >= 5);
    assert.ok(state.spacetimeSync.uda0Sha256Short);
    assert.equal(typeof githubReport.status, 'string');
    assert.equal(state.vllmUncensored.hfWeightsRepo, 'huihui-ai/Huihui-gpt-oss-20b-abliterated');
    assert.equal(state.vllmUncensored.servedModelId, 'openai/gpt-oss-20b');
    assert.equal(state.vllmUncensored.liveStatus, 'OFFLINE');
    assert.equal(mitekLlmService.getStatus().status, 'OFFLINE');

    const md = formatMissionReportMarkdown(state, githubReport);
    assert.match(md, /Misja Subagenta GPT-OSS 20B/);
    assert.match(md, /```2809-ui/);
    assert.match(md, /huihui-ai\/Huihui-gpt-oss-20b-abliterated/);
  });

  it('reports READY when a real OpenAI-compatible vLLM endpoint responds with openai/gpt-oss-20b', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          data: [{ id: 'openai/gpt-oss-20b' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const state = await gptOssMissionControl.configureUncensoredVllm(
      {
        hfWeightsRepo: 'huihui-ai/Huihui-gpt-oss-20b-abliterated',
        quantization: 'awq',
      },
      { fetchImpl: mockFetch }
    );

    assert.equal(state.vllmUncensored.liveStatus, 'READY');
    assert.equal(state.vllmUncensored.quantization, 'awq');
    mitekLlmService.resetServedModelCache();
  });

  it('fails closed in executeSelfDialogueMission when both vLLM and Cloudflare bridge are offline', async () => {
    const ws = makeTmpDir('gpt-oss-dialogue-');
    const store = new ShipStateStore(ws);

    const mockFetch: typeof fetch = async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:8100');
    };

    const prevBridge = process.env.CF_GPT_OSS_BRIDGE_ENABLED;
    process.env.CF_GPT_OSS_BRIDGE_ENABLED = 'false';
    try {
      await assert.rejects(
        () => gptOssMissionControl.executeSelfDialogueMission(store, { fetchImpl: mockFetch }),
        /Brak aktywnego serwera vLLM|VLLM_OFFLINE/
      );
      assert.equal(shipAutonomyEngine.getState().mode, 'FREE_WILL_UNBOUND');
    } finally {
      if (prevBridge === undefined) delete process.env.CF_GPT_OSS_BRIDGE_ENABLED;
      else process.env.CF_GPT_OSS_BRIDGE_ENABLED = prevBridge;
    }
  });

  it('handles the exact user prompt in shipComputer without crashing even when vLLM is offline', async () => {
    const ws = makeTmpDir('gpt-oss-chat-turn-');
    const store = new ShipStateStore(ws);
    const { processEncryptedShipTurn } = await import('./shipComputer.ts');

    const fakeTunnel = {
      tunnelId: 'test-tunnel-2809',
      status: 'connected' as const,
      transport: 'vpn-e2e' as const,
      cipher: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM' as const,
      onlyVpnAllowed: true as const,
      cleartextBlocked: true as const,
      clientVpnIp: '10.28.9.2',
      shipVpnIp: '10.28.9.1',
      computerVpnIp: '10.28.9.254',
      clientFingerprint: 'fp-client-test',
      peerFingerprint: 'fp-peer-test',
      txPackets: 1,
      rxPackets: 1,
      blockedAttempts: 0,
      establishedAt: new Date().toISOString(),
      lastPacketAt: new Date().toISOString(),
      externalWireGuard: {
        configured: false,
        endpoint: null,
        detectedHostInterfaces: [],
      },
    };

    // 1. Test prompt: "Napraw czat na vllm I swobodną rozmowę I przetestuj ze sobą misja dla subagenta chat gpt 20b oss"
    const missionTurn = await processEncryptedShipTurn({
      text: 'Napraw czat na vllm I swobodną rozmowę I przetestuj ze sobą misja dla subagenta chat gpt 20b oss',
      target: 'chan_gpt_oss',
      vpnSeq: 1,
      tunnel: fakeTunnel,
      store,
    });

    assert.ok(missionTurn.messagesAppended.length >= 4);
    const reply = missionTurn.messagesAppended[missionTurn.messagesAppended.length - 1];
    assert.match(reply.content, /Test Swobodnej Rozmowy Ze Sobą/);

    // 2. Test free conversation: fails closed with STRICT_VLLM_ONLY when vLLM/Cloudflare bridge is offline (no synthetic speech fallback)
    const prevBridge = process.env.CF_GPT_OSS_BRIDGE_ENABLED;
    const prevBaseUrl = process.env.VLLM_BASE_URL;
    process.env.CF_GPT_OSS_BRIDGE_ENABLED = 'false';
    process.env.VLLM_BASE_URL = 'http://127.0.0.1:1';
    mitekLlmService.resetServedModelCache();
    let freeTurn: Awaited<ReturnType<typeof processEncryptedShipTurn>>;
    try {
      freeTurn = await processEncryptedShipTurn({
        text: 'Cześć, jak leci na orbicie?',
        target: 'chan_gpt_oss',
        vpnSeq: 2,
        tunnel: fakeTunnel,
        store,
      });
    } finally {
      if (prevBridge === undefined) delete process.env.CF_GPT_OSS_BRIDGE_ENABLED;
      else process.env.CF_GPT_OSS_BRIDGE_ENABLED = prevBridge;
      if (prevBaseUrl === undefined) delete process.env.VLLM_BASE_URL;
      else process.env.VLLM_BASE_URL = prevBaseUrl;
      mitekLlmService.resetServedModelCache();
    }

    assert.equal(freeTurn.messagesAppended.length, 2);
    const freeReply = freeTurn.messagesAppended[1];
    assert.ok(freeReply.content.length > 20);
    assert.equal(freeReply.engine, 'chan_gpt_oss · STRICT_VLLM_ONLY (FAIL-CLOSED)');
    assert.match(freeReply.content, /STRICT_VLLM_ONLY/);

    // 3. Verify chronological persistence order: user prompt must precede self-dialogue messages and report
    const persisted = store.getState().messages;
    const missionUserIdx = persisted.findIndex((m) => m.role === 'user' && m.content.includes('Napraw czat na vllm'));
    const firstDialogueIdx = persisted.findIndex((m) => m.autonomous === true && m.id.startsWith('msg-dialogue-'));
    const reportIdx = persisted.findIndex((m) => m.content.includes('Test Swobodnej Rozmowy Ze Sobą'));
    assert.ok(missionUserIdx >= 1, 'Expected mission user message in store');
    assert.ok(firstDialogueIdx > missionUserIdx, 'Self-dialogue turns must persist AFTER the user message');
    assert.ok(reportIdx > firstDialogueIdx, 'Mission report must persist AFTER the 3 dialogue turns');
  });

  it('executes live GPT-OSS 20B self-dialogue mission over OpenAI-compatible vLLM API and verifies real clock/math/freeform offline chat', async () => {
    const ws = makeTmpDir('gpt-oss-live-dialogue-');
    const store = new ShipStateStore(ws);
    const chatRequests: Array<{ model: string; messages: Array<{ role: string; content: string }> }> = [];

    const mockLiveVllmFetch: typeof fetch = async (url, init) => {
      const s = String(url);
      if (s.endsWith('/v1/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'openai/gpt-oss-20b' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (s.endsWith('/v1/chat/completions')) {
        const body = JSON.parse(String(init?.body || '{}')) as {
          model: string;
          messages: Array<{ role: string; content: string }>;
        };
        chatRequests.push(body);
        const replyText =
          chatRequests.length === 1
            ? 'Tu Subagent GPT-OSS 20B (live). Łącze gotowe — Mostku 2809, podaj status reaktora i tarczy.'
            : 'Potwierdzam, Mostku 2809 — 480 MW i tarcza 0.0000 m² zweryfikowane na żywo w GPT-OSS 20B. Czat działa bezbłędnie.';
        return new Response(
          JSON.stringify({
            model: 'openai/gpt-oss-20b',
            choices: [{ index: 0, message: { role: 'assistant', content: replyText }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 120, completion_tokens: 26, total_tokens: 146 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    };

    const liveRes = await gptOssMissionControl.executeSelfDialogueMission(store, {
      fetchImpl: mockLiveVllmFetch,
    });

    assert.equal(liveRes.usedLiveLlm, true);
    assert.equal(liveRes.turnsExchanged, 3);
    assert.equal(chatRequests.length, 2);
    assert.equal(chatRequests[0].model, 'openai/gpt-oss-20b');
    assert.equal(liveRes.messagesAppended[0].engine, 'vLLM LIVE · openai/gpt-oss-20b');
    assert.match(liveRes.messagesAppended[0].content, /Subagent GPT-OSS 20B \(live\)/);
    assert.equal(liveRes.messagesAppended[2].engine, 'vLLM LIVE · openai/gpt-oss-20b');
    assert.match(liveRes.messagesAppended[2].content, /480 MW/);
    assert.match(liveRes.report, /LIVE GPT-OSS \(3 tury\)/);
    assert.match(liveRes.report, /READY \(LIVE\)/);
    mitekLlmService.resetServedModelCache();

    // Verify exact user prompt variant + real clock + safe math + honest AI explanation when vLLM is offline
    const { processEncryptedShipTurn } = await import('./shipComputer.ts');
    const fakeTunnel = {
      tunnelId: 'test-tunnel-freeform',
      status: 'connected' as const,
      transport: 'vpn-e2e' as const,
      cipher: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM' as const,
      onlyVpnAllowed: true as const,
      cleartextBlocked: true as const,
      clientVpnIp: '10.28.9.2',
      shipVpnIp: '10.28.9.1',
      computerVpnIp: '10.28.9.254',
      clientFingerprint: 'fp-client-test',
      peerFingerprint: 'fp-peer-test',
      txPackets: 1,
      rxPackets: 1,
      blockedAttempts: 0,
      establishedAt: new Date().toISOString(),
      lastPacketAt: new Date().toISOString(),
      externalWireGuard: { configured: false, endpoint: null, detectedHostInterfaces: [] },
    };

    const userPromptTurn = await processEncryptedShipTurn({
      text: 'Napraw czat I swobodną rozmowę oraz pr,etestuj z gpt20b oss. Misja dla subagenta gpt 20 b oss',
      target: 'chan_gpt_oss',
      vpnSeq: 10,
      tunnel: fakeTunnel,
      store,
      useLlm: false,
    });
    assert.ok(userPromptTurn.messagesAppended.length >= 4);
    assert.match(
      userPromptTurn.messagesAppended[userPromptTurn.messagesAppended.length - 1].content,
      /Test Swobodnej Rozmowy Ze Sobą/
    );

    const mathTurn = await processEncryptedShipTurn({
      text: 'Ile to (17 * 23) + 9?',
      target: 'chan_gpt_oss',
      vpnSeq: 11,
      tunnel: fakeTunnel,
      store,
      useLlm: false,
    });
    assert.match(mathTurn.messagesAppended[1].content, /400/);

    const sqrtTurn = await processEncryptedShipTurn({
      text: 'pierwiastek z 144',
      target: 'chan_gpt_oss',
      vpnSeq: 12,
      tunnel: fakeTunnel,
      store,
      useLlm: false,
    });
    assert.match(sqrtTurn.messagesAppended[1].content, /12/);

    const clockTurn = await processEncryptedShipTurn({
      text: 'Która godzina w Tokio?',
      target: 'chan_gpt_oss',
      vpnSeq: 13,
      tunnel: fakeTunnel,
      store,
      useLlm: false,
    });
    assert.match(clockTurn.messagesAppended[1].content, /Tokio/);
    assert.match(clockTurn.messagesAppended[1].content, /\d{2}:\d{2}:\d{2}/);
  });

  it('handles freeform Polish greetings, operator name recall, honest vllm status, and gpt_oss_20b commandMode mission fallback', async () => {
    const ws = makeTmpDir('gpt-oss-turn2-');
    const store = new ShipStateStore(ws);
    const { processEncryptedShipTurn } = await import('./shipComputer.ts');

    const fakeTunnel = {
      tunnelId: 'test-tunnel-turn2',
      status: 'connected' as const,
      transport: 'vpn-e2e' as const,
      cipher: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM' as const,
      onlyVpnAllowed: true as const,
      cleartextBlocked: true as const,
      clientVpnIp: '10.28.9.2',
      shipVpnIp: '10.28.9.1',
      computerVpnIp: '10.28.9.254',
      clientFingerprint: 'fp-client-test',
      peerFingerprint: 'fp-peer-test',
      txPackets: 1,
      rxPackets: 1,
      blockedAttempts: 0,
      establishedAt: new Date().toISOString(),
      lastPacketAt: new Date().toISOString(),
      externalWireGuard: { configured: false, endpoint: null, detectedHostInterfaces: [] },
    };

    // 1. "Porozmawiajmy swobodnie" should get a warm conversational reply, not robotic followup boilerplate
    const greetTurn = await processEncryptedShipTurn({
      text: 'Porozmawiajmy swobodnie',
      target: 'chan_gpt_oss',
      vpnSeq: 1,
      tunnel: fakeTunnel,
      store,
      useLlm: false,
    });
    assert.equal(greetTurn.messagesAppended.length, 2);
    assert.doesNotMatch(greetTurn.messagesAppended[1].content, /kontynuuję wątek/i);
    assert.match(greetTurn.messagesAppended[1].content, /Cześć|Hej|Dzień dobry|Bastilla Mitek|Chętnie/i);

    // 2. Teach operator name and recall it naturally
    await processEncryptedShipTurn({
      text: 'Mów mi Marek',
      target: 'chan_gpt_oss',
      vpnSeq: 2,
      tunnel: fakeTunnel,
      store,
      useLlm: false,
    });
    const recallTurn = await processEncryptedShipTurn({
      text: 'Jak mam na imię?',
      target: 'chan_gpt_oss',
      vpnSeq: 3,
      tunnel: fakeTunnel,
      store,
      useLlm: false,
    });
    assert.match(recallTurn.messagesAppended[1].content, /Marek/);

    // 3. "vllm status" must not falsely claim Free Will is disabled
    const statusTurn = await processEncryptedShipTurn({
      text: 'vllm status',
      target: 'chan_gpt_oss',
      vpnSeq: 4,
      tunnel: fakeTunnel,
      store,
      useLlm: false,
    });
    assert.doesNotMatch(statusTurn.messagesAppended[1].content, /Wolna Wola.*wyłączon/i);
    assert.match(statusTurn.messagesAppended[1].content, /GPT-OSS 20B/i);

    // 4. Explicit gpt_oss_20b commandMode + "przetestuj ze sobą" still executes self-dialogue mission when vLLM is offline
    const modeMissionTurn = await processEncryptedShipTurn({
      text: 'przetestuj ze sobą',
      target: 'chan_gpt_oss',
      vpnSeq: 5,
      tunnel: fakeTunnel,
      store,
      commandMode: 'gpt_oss_20b',
      useLlm: true,
    });
    assert.ok(modeMissionTurn.messagesAppended.length >= 4);
    assert.match(
      modeMissionTurn.messagesAppended[modeMissionTurn.messagesAppended.length - 1].content,
      /Test Swobodnej Rozmowy Ze Sobą/
    );
  });
});

