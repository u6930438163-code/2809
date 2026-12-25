import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { QUANTIZATION_SPECS, shipVllmEngine, VLLM_AVAILABLE_MODELS } from './vllm-engine.ts';

describe('Historical vLLM simulation unit tests (not an active language model)', () => {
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

});
