import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  formatOperatorVocative,
  normalizePolishText,
  stemPolishToken,
} from './communicationAlgorithm.ts';
import { processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import { VpnEndToEndGateway } from './vpnTunnel.ts';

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

  it('learns from operator messages, executes natural controls, recalls facts, and persists without any API', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-algo-'));
    try {
      const store = new ShipStateStore(tmp);
      const gateway = new VpnEndToEndGateway();
      const tunnel = gateway.getPublicState();

      // Turn 1: Teach operator identity
      const t1 = await processEncryptedShipTurn({
        text: 'Nazywam się Marek',
        target: 'chan_gpt_oss',
        vpnSeq: 1,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(t1.messagesAppended[1].role, 'ship');
      assert.match(t1.messagesAppended[1].content, /Marek/);
      assert.equal(t1.computerTelemetry.algorithmLearnedFactsCount, 1);

      // Turn 2: Teach mission goal
      const t2 = await processEncryptedShipTurn({
        text: 'Zapamiętaj: cel misji to przelot na orbitę księżycową',
        target: 'chan_gpt_oss',
        vpnSeq: 2,
        tunnel,
        store,
        useLlm: false,
      });
      assert.match(t2.messagesAppended[1].content, /przelot na orbitę księżycową/i);
      assert.equal(t2.computerTelemetry.algorithmLearnedFactsCount, 2);

      // Turn 3: Compound natural Polish control command (shields + propulsion)
      const t3 = await processEncryptedShipTurn({
        text: 'Ustaw osłony na 88% i włącz napęd wektorowy',
        target: 'chan_gpt_oss',
        vpnSeq: 3,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(t3.shipTelemetry.shieldStrengthPct, 88);
      assert.equal(t3.shipTelemetry.propulsionMode, 'VECTOR_THRUST');
      assert.equal(t3.shipTelemetry.reactorOutputMw, 640);
      assert.match(t3.messagesAppended[1].content, /88%/);
      assert.match(t3.messagesAppended[1].content, /VECTOR_THRUST/);

      const t4 = await processEncryptedShipTurn({
        text: 'Przełącz napęd na orbitalny',
        target: 'chan_gpt_oss',
        vpnSeq: 4,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(t4.shipTelemetry.propulsionMode, 'ORBITAL_HOLD');
      assert.equal(t4.shipTelemetry.reactorOutputMw, 320);

      // Turn 5: Greeting recognizes learned operator name in vocative & mission goal
      const t5 = await processEncryptedShipTurn({
        text: 'Cześć Statek 2809, słyszysz mnie?',
        target: 'chan_gpt_oss',
        vpnSeq: 5,
        tunnel,
        store,
        useLlm: false,
      });
      assert.match(t5.messagesAppended[1].content, /Marku/);
      assert.match(t5.messagesAppended[1].content, /przelot na orbitę księżycową/i);

      // Turn 6: Recall learned mission goal from operator-sent data
      const t6 = await processEncryptedShipTurn({
        text: 'Jaki jest nasz cel misji?',
        target: 'chan_gpt_oss',
        vpnSeq: 6,
        tunnel,
        store,
        useLlm: false,
      });
      assert.match(t6.messagesAppended[1].content, /przelot na orbitę księżycową/i);

      // Turn 7: Algorithm introspection on chan_gpt_oss confirms zero external API
      const t7 = await processEncryptedShipTurn({
        text: 'Jak działa algorytm bez API?',
        target: 'chan_gpt_oss',
        vpnSeq: 7,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(t7.messagesAppended[1].role, 'ship');
      assert.equal(t7.computerTelemetry.localAlgorithmMode, 'local-adaptive-no-api');
      assert.match(t7.messagesAppended[1].content, /lokalny algorytm adaptacyjny \(bez API\)/);

      // Turn 8: Verify persistence across store reload
      const reloaded = new ShipStateStore(tmp);
      assert.equal(reloaded.getState().algorithmState.analyzedMessages, 7);
      assert.equal(reloaded.getState().algorithmState.learnedFacts.length, 2);
      assert.equal(reloaded.getState().shipTelemetry.shieldStrengthPct, 88);
      assert.equal(reloaded.getState().shipTelemetry.propulsionMode, 'ORBITAL_HOLD');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('handles rich, detailed Polish free-form conversation across multiple themes', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-freechat-'));
    try {
      const store = new ShipStateStore(tmp);
      const gateway = new VpnEndToEndGateway();
      const tunnel = gateway.getPublicState();

      // Set operator name to Marek
      await processEncryptedShipTurn({
        text: 'Mów mi Marek',
        target: 'chan_gpt_oss',
        vpnSeq: 1,
        tunnel,
        store,
        useLlm: false,
      });

      // 1. Warm greeting using vocative 'Marku'
      const g = await processEncryptedShipTurn({
        text: 'Cześć Statek, jak mija lot?',
        target: 'chan_gpt_oss',
        vpnSeq: 2,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(g.computerTelemetry.algorithmLastIntent, 'greeting_check');
      assert.match(g.messagesAppended[1].content, /Marku/);
      assert.doesNotMatch(g.messagesAppended[1].content, /pewność \d+%/);

      // 2. Identity & autonomous nature
      const idTurn = await processEncryptedShipTurn({
        text: 'Kim jesteś i co potrafisz?',
        target: 'chan_gpt_oss',
        vpnSeq: 3,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(idTurn.computerTelemetry.algorithmLastIntent, 'ship_identity');
      assert.match(idTurn.messagesAppended[1].content, /Statkiem Kosmicznym 2809|Statek Kosmiczny 2809/);

      // 3. Life on board - window / iluminator
      const windowTurn = await processEncryptedShipTurn({
        text: 'Co widać przez iluminator mostka?',
        target: 'chan_gpt_oss',
        vpnSeq: 4,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(windowTurn.computerTelemetry.algorithmLastIntent, 'ship_life');
      assert.match(windowTurn.messagesAppended[1].content, /Ziemi|gwiazd|iluminator/i);

      // 4. Life on board - coffee / meals
      const coffeeTurn = await processEncryptedShipTurn({
        text: 'Mamy na pokładzie gorącą kawę?',
        target: 'chan_gpt_oss',
        vpnSeq: 5,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(coffeeTurn.computerTelemetry.algorithmLastIntent, 'ship_life');
      assert.match(coffeeTurn.messagesAppended[1].content, /kawa|napar|zasobnik/i);

      // 5. Cosmic curiosities
      const curiosityTurn = await processEncryptedShipTurn({
        text: 'Opowiedz mi jakąś ciekawostkę o kosmosie',
        target: 'chan_gpt_oss',
        vpnSeq: 6,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(curiosityTurn.computerTelemetry.algorithmLastIntent, 'stories_curiosity');
      assert.match(curiosityTurn.messagesAppended[1].content, /Ziemi|prędkości|próżni|kropl/i);

      // 6. Humor
      const jokeTurn = await processEncryptedShipTurn({
        text: 'Opowiedz jakiś kosmiczny żart',
        target: 'chan_gpt_oss',
        vpnSeq: 7,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(jokeTurn.computerTelemetry.algorithmLastIntent, 'humor_joke');
      assert.match(jokeTurn.messagesAppended[1].content, /astronauci|asteroid|komputer/i);

      // 7. Time & relativity in space
      const timeTurn = await processEncryptedShipTurn({
        text: 'Czy w kosmosie czas płynie inaczej?',
        target: 'chan_gpt_oss',
        vpnSeq: 8,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(timeTurn.computerTelemetry.algorithmLastIntent, 'time_relativity');
      assert.match(timeTurn.messagesAppended[1].content, /Einsteina|dylatacja|grawitacyjn/i);

      // 8. Boredom & companionship
      const boredTurn = await processEncryptedShipTurn({
        text: 'Trochę mi się nudzi na pokładzie',
        target: 'chan_gpt_oss',
        vpnSeq: 9,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(boredTurn.computerTelemetry.algorithmLastIntent, 'casual_empathy');
      assert.match(boredTurn.messagesAppended[1].content, /kosmosie|manewr|ochotę/i);

      // 9. Natural follow-up
      const followTurn = await processEncryptedShipTurn({
        text: 'Co proponujesz?',
        target: 'chan_gpt_oss',
        vpnSeq: 10,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(followTurn.computerTelemetry.algorithmLastIntent, 'followup_dialogue');
      assert.match(followTurn.messagesAppended[1].content, /Bastilla Mitek/i);
      assert.match(followTurn.messagesAppended[1].content, /bez AI\/LLM/i);

      // 10. Short contextual reaction ("Tak" after question) & Subagent 2809 briefing
      const subTurn = await processEncryptedShipTurn({
        text: 'Misja dla subagenta 2809',
        target: 'chan_gpt_oss',
        vpnSeq: 11,
        tunnel,
        store,
        useLlm: false,
      });
      assert.equal(subTurn.computerTelemetry.algorithmLastIntent, 'subagent_mission');
      assert.match(subTurn.messagesAppended[1].content, /Bastilla Mitek/i);
      assert.match(subTurn.messagesAppended[1].content, /0\*?\*?\s*modeli AI\/LLM|bez AI\/LLM/i);

      await processEncryptedShipTurn({
        text: 'Która godzina?',
        target: 'chan_gpt_oss',
        vpnSeq: 12,
        tunnel,
        store,
        useLlm: false,
      });
      const reactTurn = await processEncryptedShipTurn({
        text: 'Tak',
        target: 'chan_gpt_oss',
        vpnSeq: 13,
        tunnel,
        store,
        useLlm: false,
      });
      assert.doesNotMatch(reactTurn.messagesAppended[1].content, /Napisz w dwóch słowach/i);
      assert.doesNotMatch(reactTurn.messagesAppended[1].content, /nie strzelał w ciemno/i);

      // 11. Verify no broken Polish grammar or robotic boilerplate in responses
      for (const msg of store.getState().messages) {
        assert.doesNotMatch(msg.content, /jeśli chodzi o tym temacie/i);
        assert.doesNotMatch(msg.content, /w temacie masz,/i);
        assert.doesNotMatch(msg.content, /jaki dokładnie wynik albo punkt widzenia/i);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
