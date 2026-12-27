import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectCachedSphereTelemetry } from './ars360GlobalTelemetry';
import { parseVllmTelemetry } from './ars360VllmTelemetry';
test('concurrent telemetry requests share a snapshot without sharing mutable objects',async()=>{
 const [a,b]=await Promise.all([collectCachedSphereTelemetry(),collectCachedSphereTelemetry()]);
 assert.deepEqual(a,b);
 assert.notEqual(a,b);
 a.criteria[0].observed=!a.criteria[0].observed;
 assert.notEqual(a.criteria[0].observed,b.criteria[0].observed);
 assert.deepEqual(await collectCachedSphereTelemetry(),b);
 assert.equal(b.optimizationPercent,null);
});
test('vLLM parser rejects invalid and unrelated samples',()=>{
 const r=parseVllmTelemetry('vllm:generation_tokens_total{model_name="test"} 42\nvllm:num_requests_running NaN\nother_metric 5');
 assert.equal(r.status,'AVAILABLE');
 assert.equal(r.metrics['vllm:generation_tokens_total'][0].value,42);
 assert.equal(r.metrics['vllm:num_requests_running'],undefined);
 assert.equal(r.metrics.other_metric,undefined);
 assert.equal(parseVllmTelemetry('').status,'UNKNOWN');
});
