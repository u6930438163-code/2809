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
import { mockGptOss } from './gpt-oss-test-fixture.ts';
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

test('autonomous pulse uses the same fixed local model and appends exactly one assistant message', async () => {
  const { store, cleanup } = makeTempStore();
  const {model, calls} = mockGptOss('Nowy pomysł: sprawdźmy symetrię sfery.');
  try {
    shipAutonomyEngine.setMode('FREE_WILL_UNBOUND');
    const beforeCount = shipAutonomyEngine.getState().selfInitiatedCount;
    const res = await processAutonomousPulse({
      target:'ship_2809', vpnSeq:12, tunnel:makeFakeTunnel(), store, modelClient:model,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].body.model, 'gpt-oss:20b');
    assert.match(JSON.stringify(calls[0].body.messages), /Zainicjuj/);
    assert.equal(res.messagesAppended.length, 1);
    assert.equal(res.messagesAppended[0].role, 'ship');
    assert.equal(res.messagesAppended[0].autonomous, true);
    assert.match(res.messagesAppended[0].engine, /GPT-OSS 20B/);
    assert.equal(res.messagesAppended[0].content, 'Nowy pomysł: sprawdźmy symetrię sfery.');
    assert.equal(res.computerTelemetry.autonomyState?.selfInitiatedCount, beforeCount + 1);
  } finally { cleanup(); }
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
    });

    assert.equal(res.messagesAppended.length, 2);
    const reply = res.messagesAppended[1];
    assert.equal(reply.role, 'system');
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
