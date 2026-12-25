import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  formatOperatorVocative,
  normalizePolishText,
  stemPolishToken,
} from './communication-algorithm.ts';
import { mockGptOss } from './gpt-oss-test-fixture.ts';
import { processEncryptedShipTurn } from './ship-computer.ts';
import { ShipStateStore } from './ship-state-store.ts';
import { VpnEndToEndGateway } from './vpn-tunnel.ts';

describe('Local Adaptive Communication Algorithm (Zero API)', () => {
  it('normalizes and stems Polish inflection accurately and handles vocative forms', () => {
    assert.equal(normalizePolishText('Żółć i Księżycową'), 'zolc i ksiezycowa');
    assert.equal(stemPolishToken('księżycową'), 'ksiezyc');
    assert.equal(stemPolishToken('księżycowej'), 'ksiezyc');
    assert.equal(stemPolishToken('osłonami'), 'oslon');

    // Polish vocative declension checks
    assert.equal(formatOperatorVocative('Marek'), 'Marku');
    assert.equal(formatOperatorVocative('Tomasz'), 'Tomaszu');
    assert.equal(formatOperatorVocative('Piotr'), 'Piotrze');
    assert.equal(formatOperatorVocative('Anna'), 'Anno');
    assert.equal(formatOperatorVocative('Kasia'), 'Kasiu');
    assert.equal(formatOperatorVocative(null), 'Operatorze');
  });

  it('keeps memory, natural control extraction and intent classification without producing canned chat replies', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-algo-'));
    try {
      const store = new ShipStateStore(tmp);
      const tunnel = new VpnEndToEndGateway().getPublicState();
      const { model, calls } = mockGptOss('GPT-OSS test answer');
      const turn = async (text: string, vpnSeq: number) => processEncryptedShipTurn({
        text, vpnSeq, target: 'ship_2809', tunnel, store, modelClient: model,
      });
      const t1 = await turn('Nazywam się Marek', 1);
      assert.equal(t1.computerTelemetry.algorithmLearnedFactsCount, 1);
      const t2 = await turn('Zapamiętaj: cel misji to przelot na orbitę księżycową', 2);
      assert.equal(t2.computerTelemetry.algorithmLearnedFactsCount, 2);
      const t3 = await turn('Ustaw osłony na 88% i włącz napęd wektorowy', 3);
      assert.equal(t3.shipTelemetry.shieldStrengthPct, 88);
      assert.equal(t3.shipTelemetry.propulsionMode, 'VECTOR_THRUST');
      assert.equal(t3.shipTelemetry.reactorOutputMw, 640);
      const t4 = await turn('Przełącz napęd na orbitalny', 4);
      assert.equal(t4.shipTelemetry.propulsionMode, 'ORBITAL_HOLD');
      assert.equal(t4.shipTelemetry.reactorOutputMw, 320);
      const t5 = await turn('Jaki jest nasz cel misji?', 5);
      assert.equal(t5.messagesAppended[1].content, 'GPT-OSS test answer');
      const payload = JSON.stringify(calls[4].body.messages);
      assert.match(payload, /Marek/);
      assert.match(payload, /przelot na orbitę księżycową/i);
      const reloaded = new ShipStateStore(tmp);
      assert.equal(reloaded.getState().algorithmState.analyzedMessages, 5);
      assert.equal(reloaded.getState().algorithmState.learnedFacts.length, 2);
      assert.equal(reloaded.getState().shipTelemetry.shieldStrengthPct, 88);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
});
