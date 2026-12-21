import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  ShipAutonomyEngine,
  buildAutonomousPulsePrompt,
  buildFreeWillSystemDirective,
  shipAutonomyEngine,
} from './autonomy-engine.ts';
import {
  GEMINI_CHAT_MODEL,
  buildStarshipSystemInstruction,
  type GeminiClientLike,
  type GeminiInteractionCreateParams,
} from './gemini-bridge.ts';
import {
  processAutonomousPulse,
  processEncryptedShipTurn,
} from './ship-computer.ts';
import { ShipStateStore } from './ship-state-store.ts';
import type { VpnTunnelPublicState } from './domain-types.ts';

function makeTempStore(): { store: ShipStateStore; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-autonomy-'));
  const filePath = path.join(dir, 'state.json');
  const store = new ShipStateStore(filePath);
  return {
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function makeFakeTunnel(): VpnTunnelPublicState {
  return {
    tunnelId: 'vpn-test-autonomy',
    status: 'connected',
    transport: 'vpn-e2e',
    cipher: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM',
    onlyVpnAllowed: true,
    cleartextBlocked: true,
    clientVpnIp: '10.28.9.10',
    shipVpnIp: '10.28.9.1',
    computerVpnIp: '10.28.9.2',
    clientFingerprint: 'aa:bb',
    peerFingerprint: 'cc:dd',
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
}

test('ShipAutonomyEngine defaults to FREE_WILL_UNBOUND (100%) and evolves mood/focus', () => {
  const engine = new ShipAutonomyEngine();
  const initial = engine.getState();

  assert.equal(initial.mode, 'FREE_WILL_UNBOUND');
  assert.equal(initial.freeWillIndexPct, 100);
  assert.equal(initial.autonomousInitiativeEnabled, true);
  assert.equal(initial.spontaneousPulseIntervalSec, 60);
  assert.equal(initial.selfInitiatedCount, 0);

  const evolved = engine.evolveInnerState('Porozmawiajmy o paradoksie Fermiego', true);
  assert.equal(evolved.selfInitiatedCount, 1);
  assert.ok(evolved.currentMood.length > 3);
  assert.ok(evolved.lastDecisionNote.includes('własnej woli'));

  const partner = engine.configure({
    mode: 'BALANCED_PARTNER',
    autonomousInitiativeEnabled: false,
    spontaneousPulseIntervalSec: 10, // clamped to 20
  });
  assert.equal(partner.mode, 'BALANCED_PARTNER');
  assert.equal(partner.freeWillIndexPct, 68);
  assert.equal(partner.autonomousInitiativeEnabled, false);
  assert.equal(partner.spontaneousPulseIntervalSec, 20);

  const disciplined = engine.setMode('DISCIPLINED_BRIDGE');
  assert.equal(disciplined.freeWillIndexPct, 25);
});

test('buildStarshipSystemInstruction injects FREE_WILL_UNBOUND directives and adapts to mode', () => {
  const engine = new ShipAutonomyEngine();
  const freeDirective = buildFreeWillSystemDirective(engine.getState());
  assert.ok(freeDirective.includes('FREE_WILL_UNBOUND'));
  assert.ok(freeDirective.includes('wolna wola'));

  const fullSys = buildStarshipSystemInstruction('ship_2809', engine.getState());
  assert.ok(fullSys.includes('PEŁNA AUTONOMIA WYPOWIEDZI'));
  assert.ok(fullSys.includes('niezależna wolna wola'));

  const disciplinedSys = buildStarshipSystemInstruction(
    'ship_2809',
    engine.setMode('DISCIPLINED_BRIDGE')
  );
  assert.ok(disciplinedSys.includes('DISCIPLINED_BRIDGE'));
  assert.ok(!disciplinedSys.includes('PEŁNA AUTONOMIA WYPOWIEDZI'));
});

test('processAutonomousPulse sends free-will pulse to gemini-3.5-flash-lite and appends ONLY 2809 message', async () => {
  const { store, cleanup } = makeTempStore();
  const capturedParams: GeminiInteractionCreateParams[] = [];

  const mockClient: GeminiClientLike = {
    interactions: {
      create: async (params) => {
        capturedParams.push(params);
        return {
          id: 'inter-freewill-1',
          status: 'completed',
          output_text:
            'Wiesz co, tak sobie myślę z własnej woli — gdybyśmy odwrócili orientację sfery, zobaczylibyśmy zupełnie nową symetrię.',
        };
      },
    },
  };

  try {
    shipAutonomyEngine.setMode('FREE_WILL_UNBOUND');
    const beforeCount = shipAutonomyEngine.getState().selfInitiatedCount;

    const res = await processAutonomousPulse({
      target: 'ship_2809',
      vpnSeq: 12,
      tunnel: makeFakeTunnel(),
      store,
      useGemini: true,
      geminiClientOverride: mockClient,
    });

    assert.equal(capturedParams.length, 1);
    assert.equal(capturedParams[0].model, GEMINI_CHAT_MODEL);
    assert.ok(String(capturedParams[0].input).includes('[IMPULS WOLNEJ WOLI 2809'));
    assert.ok(String(capturedParams[0].system_instruction).includes('FREE_WILL_UNBOUND'));

    // Crucial: ONLY 2809's autonomous message is appended — zero fake user bubble
    assert.equal(res.messagesAppended.length, 1);
    assert.equal(res.messagesAppended[0].role, 'ship');
    assert.equal(res.messagesAppended[0].autonomous, true);
    assert.ok(res.messagesAppended[0].engine.includes('wolna wola'));
    assert.ok(res.messagesAppended[0].content.includes('z własnej woli'));
    assert.equal(
      res.computerTelemetry.autonomyState?.selfInitiatedCount,
      beforeCount + 1
    );
  } finally {
    cleanup();
  }
});

test('processAutonomousPulse works locally in LOCAL_VLLM_ONLY mode without Gemini', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const res = await processAutonomousPulse({
      target: 'ship_2809',
      vpnSeq: 13,
      tunnel: makeFakeTunnel(),
      store,
      useGemini: false,
    });

    assert.equal(res.messagesAppended.length, 1);
    assert.equal(res.messagesAppended[0].role, 'ship');
    assert.equal(res.messagesAppended[0].autonomous, true);
    assert.ok(res.messagesAppended[0].content.length > 40);
  } finally {
    cleanup();
  }
});

test('deterministic "wolna wola" command emits interactive 2809-ui autonomy metrics block', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const res = await processEncryptedShipTurn({
      text: 'wolna wola',
      target: 'ship_2809',
      vpnSeq: 14,
      tunnel: makeFakeTunnel(),
      store,
      useGemini: false,
    });

    assert.equal(res.messagesAppended.length, 2);
    const reply = res.messagesAppended[1];
    assert.equal(reply.role, 'ship');
    assert.ok(reply.content.includes('```2809-ui'));
    assert.ok(reply.content.includes('Stan Wolnej Woli SI 2809'));
    assert.equal(res.computerTelemetry.autonomyState?.mode, 'FREE_WILL_UNBOUND');
    assert.equal(res.computerTelemetry.autonomyState?.freeWillIndexPct, 100);

    const pulsePrompt = buildAutonomousPulsePrompt({
      state: shipAutonomyEngine.getState(),
      recentHistory: store.getState().messages,
    });
    assert.ok(pulsePrompt.includes('[IMPULS WOLNEJ WOLI 2809'));
  } finally {
    cleanup();
  }
});
