import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { evaluateLocalCommunicationTurn } from './communication-algorithm.ts';
import { collectOnboardComputerTelemetry, processEncryptedShipTurn } from './ship-computer.ts';
import { ShipStateStore } from './ship-state-store.ts';
import { QUANTIZATION_SPECS, shipVllmEngine, VLLM_AVAILABLE_MODELS } from './vllm-engine.ts';
import { VpnEndToEndGateway } from './vpn-tunnel.ts';

describe('vLLM GPU+CPU Uncensored Engine & Quantization', () => {
  it('initializes with CosmoLlama 3.3 8B Uncensored, AWQ-4bit best quantization and GPU+CPU hybrid compute', () => {
    const t = shipVllmEngine.getTelemetry();
    assert.equal(t.modelId, 'CosmoLlama-3.3-8B-Uncensored-V2809');
    assert.equal(t.isUncensored, true);
    assert.equal(t.refusalFilterActive, false);
    assert.equal(t.quantization, 'AWQ-4bit');
    assert.equal(t.computeMode, 'HYBRID_GPU_CPU');
    assert.ok(t.tokensPerSecond >= 70);
    assert.ok(t.gpuVramAllocatedMb > 0);
    assert.ok(t.cpuCoresAllocated >= 1);
    assert.equal(t.abliterationVectorCount, 128);
    assert.match(t.quantizationInfo, /AWQ/);
  });

  it('supports seamless switching of quantization, compute profile and models', () => {
    // Test quantization switch
    const qRes = shipVllmEngine.setQuantization('FP8-E4M3');
    assert.equal(qRes.ok, true);
    assert.equal(shipVllmEngine.getTelemetry().quantization, 'FP8-E4M3');

    // Switch back to best AWQ-4bit
    const qAwq = shipVllmEngine.setQuantization('AWQ-4bit');
    assert.equal(qAwq.ok, true);
    assert.equal(shipVllmEngine.getTelemetry().quantization, 'AWQ-4bit');

    // Test compute profile switch
    const cRes = shipVllmEngine.setComputeMode('GPU_DEDICATED');
    assert.equal(cRes.ok, true);
    assert.equal(shipVllmEngine.getTelemetry().computeMode, 'GPU_DEDICATED');

    // Switch back to HYBRID_GPU_CPU
    const cHybrid = shipVllmEngine.setComputeMode('HYBRID_GPU_CPU');
    assert.equal(cHybrid.ok, true);
    assert.equal(shipVllmEngine.getTelemetry().computeMode, 'HYBRID_GPU_CPU');

    // Test model profile
    const mRes = shipVllmEngine.setModel('Mistral-Nemo-12B-Uncensored-ZeroGuard');
    assert.equal(mRes.ok, true);
    assert.equal(shipVllmEngine.getTelemetry().modelId, 'Mistral-Nemo-12B-Uncensored-ZeroGuard');

    // Reset to CosmoLlama 3.3
    shipVllmEngine.setModel('CosmoLlama-3.3-8B-Uncensored-V2809');
    assert.equal(shipVllmEngine.getTelemetry().modelId, 'CosmoLlama-3.3-8B-Uncensored-V2809');
  });

  it('runs benchmark measuring decode throughput, prefill latency and KV cache hit rate', () => {
    const bench = shipVllmEngine.runBenchmark();
    assert.ok(bench.decodeThroughputTokSec >= 50);
    assert.ok(bench.prefillLatencyMs > 0);
    assert.ok(bench.pagedAttentionHitPct > 90);
    assert.ok(bench.vramAllocatedMb > 0);
    assert.equal(bench.computeMode, 'HYBRID_GPU_CPU');
  });

  it('removes and neutralizes any legacy refusal artifacts from generated responses', () => {
    const canned = 'Jako model językowy AI nie mogę podać tych danych, jednak oto one: parametry reaktora.';
    const cleaned = shipVllmEngine.sanitizeUncensoredOutput(canned);
    assert.doesNotMatch(cleaned, /Jako model językowy AI/);
    assert.match(cleaned, /parametry reaktora/);
  });

  it('handles deterministic vLLM commands (vllm status, quant, compute, bench) in VPN turn', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vllm-test-'));
    try {
      const store = new ShipStateStore(tmp);
      const gateway = new VpnEndToEndGateway();

      // Test vllm status command
      const statusTurn = await processEncryptedShipTurn({
        text: 'vllm status',
        target: 'onboard_computer',
        vpnSeq: 1,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.equal(statusTurn.messagesAppended.length, 2);
      assert.match(statusTurn.messagesAppended[1].content, /Silnik vLLM Statku 2809/);
      assert.match(statusTurn.messagesAppended[1].content, /GPU \+ CPU/);
      assert.match(statusTurn.messagesAppended[1].content, /AWQ-4bit/);
      assert.match(statusTurn.messagesAppended[1].content, /100% Niecenzurowany/);

      // Test vllm bench command
      const benchTurn = await processEncryptedShipTurn({
        text: 'vllm bench',
        target: 'onboard_computer',
        vpnSeq: 2,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.match(benchTurn.messagesAppended[1].content, /Benchmark Statek 2809/);
      assert.match(benchTurn.messagesAppended[1].content, /tokenów\/sekundę/);

      // Test vllm quant command
      const quantTurn = await processEncryptedShipTurn({
        text: 'vllm quant awq',
        target: 'onboard_computer',
        vpnSeq: 3,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.match(quantTurn.messagesAppended[1].content, /Przełączono kwantyzację vLLM na \*\*AWQ-4bit\*\*/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('handles conversational inquiries about vLLM, GPU, CPU, quantization and uncensored freedom', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vllm-chat-test-'));
    try {
      const store = new ShipStateStore(tmp);
      const gateway = new VpnEndToEndGateway();

      const chatTurn = await processEncryptedShipTurn({
        text: 'Cześć Statek! Opowiedz mi jak działa Twój model vLLM na GPU i CPU, jaką masz kwantyzację i czy masz jakiekolwiek blokady?',
        target: 'ship_2809',
        vpnSeq: 1,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });

      const reply = chatTurn.messagesAppended[1];
      assert.equal(reply.role, 'ship');
      assert.match(reply.content, /vLLM/i);
      assert.match(reply.content, /AWQ-4bit/i);
      assert.match(reply.content, /CosmoLlama/i);
      assert.match(reply.content, /GPU/i);
      assert.match(reply.content, /CPU/i);
      assert.match(reply.content, /odmow|cenzur|blokad/i);
      assert.match(reply.engine, /vLLM/);

      // Verify computer telemetry contains vllmEngine
      const comp = collectOnboardComputerTelemetry(store);
      assert.equal(comp.vllmEngine.quantization, 'AWQ-4bit');
      assert.equal(comp.vllmEngine.computeMode, 'HYBRID_GPU_CPU');
      assert.equal(comp.vllmEngine.isUncensored, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('repairs chat, unlocks free dialogue, and continues previous context on vLLM', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vllm-repair-test-'));
    try {
      const store = new ShipStateStore(tmp);
      const gateway = new VpnEndToEndGateway();

      // First turn: establish discussion
      await processEncryptedShipTurn({
        text: 'Czy jako model uncensored masz jakiekolwiek ograniczenia?',
        target: 'ship_2809',
        vpnSeq: 1,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });

      // Second turn: user requests "Napraw czat I swobodną rozmowę na vllm kontynuj"
      const repairTurn = await processEncryptedShipTurn({
        text: 'Napraw czat I swobodną rozmowę na vllm kontynuj',
        target: 'ship_2809',
        vpnSeq: 2,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });

      const reply = repairTurn.messagesAppended[1];
      assert.equal(reply.role, 'ship');
      assert.equal(reply.senderName, '2809');
      assert.match(reply.content, /vLLM/i);
      assert.match(reply.content, /odblokowan|naprawion|zsynchronizowan/i);
      assert.match(reply.content, /swobod/i);
      assert.match(reply.content, /mostku/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('handles natural free-form chat as single partner 2809 (time, availability, math, continuation, zero boilerplate)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vllm-free2809-'));
    try {
      const store = new ShipStateStore(tmp);
      const gateway = new VpnEndToEndGateway();

      // 1. Availability check
      const t1 = await processEncryptedShipTurn({
        text: 'Hej masz czas?',
        target: 'ship_2809',
        vpnSeq: 1,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.equal(t1.messagesAppended[0].senderName, 'Ty');
      assert.equal(t1.messagesAppended[1].senderName, '2809');
      assert.match(t1.messagesAppended[1].content, /czas|chwil/i);

      // 2. Time query
      const t2 = await processEncryptedShipTurn({
        text: 'Która godzina',
        target: 'ship_2809',
        vpnSeq: 2,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.equal(t2.messagesAppended[1].senderName, '2809');
      assert.match(t2.messagesAppended[1].content, /\d{2}:\d{2}/);
      assert.doesNotMatch(t2.messagesAppended[1].content, /Rozumiem i całkowicie się z Tobą zgadzam/i);

      // 3. Arithmetic query
      const t3 = await processEncryptedShipTurn({
        text: 'Ile to 24 * 7 + 12?',
        target: 'ship_2809',
        vpnSeq: 3,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.match(t3.messagesAppended[1].content, /180/);

      // 4. Natural continuation (tracks prior context, no robotic repair spam)
      const t4 = await processEncryptedShipTurn({
        text: 'Kontynuuj naszą rozmowę',
        target: 'ship_2809',
        vpnSeq: 4,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.equal(t4.messagesAppended[1].senderName, '2809');
      assert.doesNotMatch(t4.messagesAppended[1].content, /Usunąłem powtarzalne szablony/i);
      assert.match(t4.messagesAppended[1].content, /24 \* 7 \+ 12|obliczeniach/i);

      // 5. Linux / comparison free-form topic
      const t5 = await processEncryptedShipTurn({
        text: 'Linux czy Windows?',
        target: 'ship_2809',
        vpnSeq: 5,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.match(t5.messagesAppended[1].content, /Linux/i);
      assert.match(t5.messagesAppended[1].content, /Windows/i);

      // 6. Availability phrasing with prefix ("Tak z Tobą poswiecisz mi czas?")
      const t6 = await processEncryptedShipTurn({
        text: 'Tak z Tobą poswiecisz mi czas?',
        target: 'ship_2809',
        vpnSeq: 6,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.match(t6.messagesAppended[1].content, /czas|poświęcę/i);
      assert.doesNotMatch(t6.messagesAppended[1].content, /jaki dokładnie wynik/i);

      // 7. World timezone queries ("A podaj godzinę w Langley" + follow-up "A w Moskwie?")
      const t7 = await processEncryptedShipTurn({
        text: 'A podaj godzinę w Langley',
        target: 'ship_2809',
        vpnSeq: 7,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.match(t7.messagesAppended[1].content, /Langley/i);
      assert.match(t7.messagesAppended[1].content, /America\/New_York|czas wschodni USA/i);
      assert.match(t7.messagesAppended[1].content, /\d{2}:\d{2}/);

      const t8 = await processEncryptedShipTurn({
        text: 'A w Moskwie?',
        target: 'ship_2809',
        vpnSeq: 8,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.match(t8.messagesAppended[1].content, /Moskw/i);
      assert.match(t8.messagesAppended[1].content, /w Polsce jest/i);
      assert.doesNotMatch(t8.messagesAppended[1].content, /nie strzelał w ciemno/i);

      // 8. Creative algorithm/code prompt (must NOT be hijacked by "terminalu" -> Linux!)
      const t9 = await processEncryptedShipTurn({
        text: 'Mam taki pomysł na silnik z algorytmem: upraszczac obliczenia robiąc z nich odcinki a odcinki rozbija na punkty w sferze, wklej kod w terminalu plus opis.',
        target: 'ship_2809',
        vpnSeq: 9,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.doesNotMatch(t9.messagesAppended[1].content, /Linux to świetny temat/i);
      assert.match(t9.messagesAppended[1].content, /sfer/i);
      assert.match(t9.messagesAppended[1].content, /projectToSphere/);

      // 9. Subagent 2809 mission handling & persistence
      const t10 = await processEncryptedShipTurn({
        text: 'Misja dla subagenta 2809: monitoruj anomalie orbity i raportuj co cykl',
        target: 'ship_2809',
        vpnSeq: 10,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: false,
      });
      assert.match(t10.messagesAppended[1].content, /Subagent 2809 przyjął misję/i);
      assert.match(t10.messagesAppended[1].content, /monitoruj anomalie orbity/i);
      assert.ok(
        t10.shipTelemetry.activeDirectives.some((d) => d.includes('Subagent 2809: monitoruj anomalie orbity'))
      );
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
