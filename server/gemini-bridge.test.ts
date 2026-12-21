import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  GEMINI_CHAT_MODEL,
  GeminiBridgeError,
  ShipGeminiBridge,
  type GeminiClientLike,
  type GeminiInteractionCreateParams,
} from './gemini-bridge.ts';
import { processEncryptedShipTurn } from './ship-computer.ts';
import { ShipStateStore } from './ship-state-store.ts';
import { VpnEndToEndGateway } from './vpn-tunnel.ts';

describe('Gemini 3.5 Flash Lite + vLLM Hybrid Chat Bridge', () => {
  it('uses exact model gemini-3.5-flash-lite, thinking_level=minimal, and chains previous_interaction_id across turns', async () => {
    const calls: GeminiInteractionCreateParams[] = [];
    const mockClient: GeminiClientLike = {
      interactions: {
        create: async (params) => {
          calls.push(params);
          if (calls.length === 1) {
            return {
              id: 'inter-101',
              status: 'completed',
              output_text: 'Twój iPhone przyspieszy przy renderingu 360° nawet kilkunastokrotnie dzięki zwinięciu kroków w rotor S³.',
            };
          }
          return {
            id: 'inter-102',
            status: 'completed',
            output_text: 'Bateria również zużyje mniej energii, bo GPU wykonuje jedno próbkowanie zamiast N pętli.',
          };
        },
      },
    };

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-chain-test-'));
    try {
      const store = new ShipStateStore(tmp);
      const gateway = new VpnEndToEndGateway();
      const bridge = new ShipGeminiBridge('GEMINI_VLLM_HYBRID');

      // Verify bridge exposes exact model ID and Interactions API SDK
      assert.equal(bridge.getTelemetry().modelId, 'gemini-3.5-flash-lite');
      assert.equal(GEMINI_CHAT_MODEL, 'gemini-3.5-flash-lite');

      const t1 = await processEncryptedShipTurn({
        text: 'Pokaż o ile procent przyspieszył mi iPhone po takim czyms',
        target: 'ship_2809',
        vpnSeq: 1,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: true,
        geminiClientOverride: mockClient,
      });

      assert.equal(t1.messagesAppended.length, 2);
      assert.equal(t1.messagesAppended[1].role, 'ship');
      assert.match(t1.messagesAppended[1].engine, /gemini-3\.5-flash-lite/);
      assert.match(t1.messagesAppended[1].content, /iPhone|rotor/i);

      const t2 = await processEncryptedShipTurn({
        text: 'A co z baterią?',
        target: 'ship_2809',
        vpnSeq: 2,
        tunnel: gateway.getPublicState(),
        store,
        useGemini: true,
        geminiClientOverride: mockClient,
      });

      assert.match(t2.messagesAppended[1].content, /Bateria/i);
      assert.equal(calls.length, 2);
      assert.equal(calls[0].model, 'gemini-3.5-flash-lite');
      assert.equal(calls[0].generation_config?.thinking_level, 'minimal');
      assert.equal(calls[0].store, true);
      assert.equal(calls[0].previous_interaction_id, undefined);
      assert.equal(calls[1].model, 'gemini-3.5-flash-lite');
      assert.equal(calls[1].previous_interaction_id, 'inter-101');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('recovers from expired previous_interaction_id (404) by falling back to transcript replay', async () => {
    const bridge = new ShipGeminiBridge('GEMINI_VLLM_HYBRID');
    let callCount = 0;
    const recordedInputs: string[] = [];

    const mockClient: GeminiClientLike = {
      interactions: {
        create: async (params) => {
          callCount += 1;
          recordedInputs.push(String(params.input));
          if (callCount === 1) {
            return { id: 'inter-old', status: 'completed', output_text: 'Pierwsza odpowiedź 2809.' };
          }
          if (callCount === 2 && params.previous_interaction_id === 'inter-old') {
            const err = new Error('Interaction not found') as Error & { status?: number };
            err.status = 404;
            throw err;
          }
          return { id: 'inter-fresh', status: 'completed', output_text: 'Odtworzyłem wątek bez straty kontekstu!' };
        },
      },
    };

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-replay-test-'));
    try {
      const store = new ShipStateStore(tmp);
      const gateway = new VpnEndToEndGateway();

      await bridge.generateTurn({
        rawText: 'Pierwsza wiadomość',
        target: 'ship_2809',
        vpnSeq: 1,
        tunnel: gateway.getPublicState(),
        shipTelemetry: store.getState().shipTelemetry,
        compTelemetry: {
          nodeName: 'Komputer Pokładowy 2809',
          hostname: 'ship-2809',
          platform: 'linux',
          kernel: '6.0',
          arch: 'x64',
          cpuModel: 'Core',
          cpuCores: 4,
          loadAvg: [0.1, 0.1, 0.1],
          memTotalBytes: 1e9,
          memUsedBytes: 5e8,
          memUsedPct: 50,
          uptimeSeconds: 100,
          nodeVersion: 'v22',
          localAlgorithmMode: 'local-adaptive-no-api',
          algorithmAnalyzedMessages: 0,
          algorithmVocabSize: 0,
          algorithmLearnedFactsCount: 0,
          algorithmLastIntent: null,
          algorithmLastConfidence: 0,
          hostInterfaces: [],
          vllmEngine: {
            modelId: 'CosmoLlama-3.3-8B-Uncensored-V2809',
            modelName: 'CosmoLlama 3.3 8B Uncensored (V2809)',
            isUncensored: true,
            refusalFilterActive: false,
            quantization: 'AWQ-4bit',
            quantizationInfo: 'AWQ',
            computeMode: 'HYBRID_GPU_CPU',
            gpuDeviceName: 'GPU',
            gpuVramAllocatedMb: 4620,
            gpuVramTotalMb: 16384,
            gpuComputeUtilPct: 40,
            cpuCoresAllocated: 4,
            cpuComputeUtilPct: 20,
            pagedAttentionBlockSize: 16,
            kvCacheUsagePct: 20,
            tokensPerSecond: 88,
            contextWindowTokens: 32768,
            temperature: 0.7,
            topP: 0.9,
            lastInferenceLatencyMs: 12,
            status: 'OPTIMAL_ONLINE',
            abliterationVectorCount: 128,
          },
          sampledAt: new Date().toISOString(),
        },
        vllmTelemetry: {
          modelId: 'CosmoLlama-3.3-8B-Uncensored-V2809',
          modelName: 'CosmoLlama 3.3 8B Uncensored (V2809)',
          isUncensored: true,
          refusalFilterActive: false,
          quantization: 'AWQ-4bit',
          quantizationInfo: 'AWQ',
          computeMode: 'HYBRID_GPU_CPU',
          gpuDeviceName: 'GPU',
          gpuVramAllocatedMb: 4620,
          gpuVramTotalMb: 16384,
          gpuComputeUtilPct: 40,
          cpuCoresAllocated: 4,
          cpuComputeUtilPct: 20,
          pagedAttentionBlockSize: 16,
          kvCacheUsagePct: 20,
          tokensPerSecond: 88,
          contextWindowTokens: 32768,
          temperature: 0.7,
          topP: 0.9,
          lastInferenceLatencyMs: 12,
          status: 'OPTIMAL_ONLINE',
          abliterationVectorCount: 128,
        },
        learnedFacts: [],
        history: [],
        clientOverride: mockClient,
      });

      const out2 = await bridge.generateTurn({
        rawText: 'Kontynuuj wątek',
        target: 'ship_2809',
        vpnSeq: 2,
        tunnel: gateway.getPublicState(),
        shipTelemetry: store.getState().shipTelemetry,
        compTelemetry: {
          nodeName: 'Komputer Pokładowy 2809',
          hostname: 'ship-2809',
          platform: 'linux',
          kernel: '6.0',
          arch: 'x64',
          cpuModel: 'Core',
          cpuCores: 4,
          loadAvg: [0.1, 0.1, 0.1],
          memTotalBytes: 1e9,
          memUsedBytes: 5e8,
          memUsedPct: 50,
          uptimeSeconds: 100,
          nodeVersion: 'v22',
          localAlgorithmMode: 'local-adaptive-no-api',
          algorithmAnalyzedMessages: 1,
          algorithmVocabSize: 2,
          algorithmLearnedFactsCount: 0,
          algorithmLastIntent: null,
          algorithmLastConfidence: 0,
          hostInterfaces: [],
          vllmEngine: {
            modelId: 'CosmoLlama-3.3-8B-Uncensored-V2809',
            modelName: 'CosmoLlama 3.3 8B Uncensored (V2809)',
            isUncensored: true,
            refusalFilterActive: false,
            quantization: 'AWQ-4bit',
            quantizationInfo: 'AWQ',
            computeMode: 'HYBRID_GPU_CPU',
            gpuDeviceName: 'GPU',
            gpuVramAllocatedMb: 4620,
            gpuVramTotalMb: 16384,
            gpuComputeUtilPct: 40,
            cpuCoresAllocated: 4,
            cpuComputeUtilPct: 20,
            pagedAttentionBlockSize: 16,
            kvCacheUsagePct: 20,
            tokensPerSecond: 88,
            contextWindowTokens: 32768,
            temperature: 0.7,
            topP: 0.9,
            lastInferenceLatencyMs: 12,
            status: 'OPTIMAL_ONLINE',
            abliterationVectorCount: 128,
          },
          sampledAt: new Date().toISOString(),
        },
        vllmTelemetry: {
          modelId: 'CosmoLlama-3.3-8B-Uncensored-V2809',
          modelName: 'CosmoLlama 3.3 8B Uncensored (V2809)',
          isUncensored: true,
          refusalFilterActive: false,
          quantization: 'AWQ-4bit',
          quantizationInfo: 'AWQ',
          computeMode: 'HYBRID_GPU_CPU',
          gpuDeviceName: 'GPU',
          gpuVramAllocatedMb: 4620,
          gpuVramTotalMb: 16384,
          gpuComputeUtilPct: 40,
          cpuCoresAllocated: 4,
          cpuComputeUtilPct: 20,
          pagedAttentionBlockSize: 16,
          kvCacheUsagePct: 20,
          tokensPerSecond: 88,
          contextWindowTokens: 32768,
          temperature: 0.7,
          topP: 0.9,
          lastInferenceLatencyMs: 12,
          status: 'OPTIMAL_ONLINE',
          abliterationVectorCount: 128,
        },
        learnedFacts: [],
        history: [
          {
            id: 'm1',
            target: 'ship_2809',
            role: 'user',
            senderName: 'Ty',
            content: 'Pierwsza wiadomość',
            ts: new Date().toISOString(),
            vpnSeq: 1,
            tunnelId: 't1',
            engine: 'vpn-e2e',
          },
        ],
        clientOverride: mockClient,
      });

      assert.equal(callCount, 3);
      assert.equal(out2.usedFallbackReplay, true);
      assert.equal(out2.interactionId, 'inter-fresh');
      assert.match(recordedInputs[2], /Pierwsza wiadomość/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('propagates upstream errors explicitly as GeminiBridgeError without masking and leaves store atomic', async () => {
    const mockClient: GeminiClientLike = {
      interactions: {
        create: async () => {
          const err = new Error('Permission denied for model') as Error & { status?: number };
          err.status = 403;
          throw err;
        },
      },
    };

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-error-test-'));
    try {
      const store = new ShipStateStore(tmp);
      const initialCount = store.getState().messages.length;
      const gateway = new VpnEndToEndGateway();

      await assert.rejects(
        () =>
          processEncryptedShipTurn({
            text: 'Czy zadziałasz mimo błędu?',
            target: 'ship_2809',
            vpnSeq: 1,
            tunnel: gateway.getPublicState(),
            store,
            useGemini: true,
            geminiClientOverride: mockClient,
          }),
        (err: unknown) => err instanceof GeminiBridgeError && err.statusCode === 403
      );

      // Verify store was NOT polluted with failed user message
      assert.equal(store.getState().messages.length, initialCount);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('supports switching engine modes via deterministic VPN commands', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-cmd-test-'));
    try {
      const store = new ShipStateStore(tmp);
      const gateway = new VpnEndToEndGateway();

      const localRes = await processEncryptedShipTurn({
        text: 'engine local',
        target: 'onboard_computer',
        vpnSeq: 1,
        tunnel: gateway.getPublicState(),
        store,
      });
      assert.match(localRes.messagesAppended[1].content, /vLLM Local Only/i);
      assert.equal(localRes.computerTelemetry.geminiEngine?.chatEngineMode, 'LOCAL_VLLM_ONLY');

      const geminiRes = await processEncryptedShipTurn({
        text: 'engine gemini',
        target: 'onboard_computer',
        vpnSeq: 2,
        tunnel: gateway.getPublicState(),
        store,
      });
      assert.match(geminiRes.messagesAppended[1].content, /gemini-3\.5-flash-lite/);
      assert.equal(geminiRes.computerTelemetry.geminiEngine?.chatEngineMode, 'GEMINI_VLLM_HYBRID');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
