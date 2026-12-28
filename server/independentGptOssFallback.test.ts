import { test } from 'node:test';
import assert from 'node:assert/strict';
import { independentGptOssChat, nextUtcDay, resolveIndependentGptOss } from './independentGptOssFallback.ts';
const env = { VLLM_FALLBACK_ENABLED: 'true', VLLM_FALLBACK_BASE_URL: 'https://api.groq.com/openai/v1', VLLM_FALLBACK_MODEL: 'openai/gpt-oss-20b', VLLM_FALLBACK_API_KEY: 'test-secret' };
const bridge = 'http://127.0.0.1:8100';
test('requires explicit opt-in, exact GPT-OSS and independent trusted endpoint', () => {
  assert.equal(resolveIndependentGptOss({}, bridge), null);
  assert.equal(resolveIndependentGptOss({...env,VLLM_FALLBACK_ENABLED:'false'}, bridge), null);
  assert.equal(resolveIndependentGptOss({...env,VLLM_FALLBACK_MODEL:'gemini-2.5-flash'}, bridge), null);
  for (const base of ['http://api.groq.com/openai/v1','http://localhost:8100/v1','https://api.openai.com/v1','https://foo.workers.dev/v1','https://user:pass@example.com/v1','https://example.com/v1?key=secret']) {
    assert.equal(resolveIndependentGptOss({...env,VLLM_FALLBACK_BASE_URL:base}, bridge), null, base);
  }
  assert.equal(resolveIndependentGptOss(env, bridge)?.provider, 'groq');
  assert.equal(resolveIndependentGptOss({...env,VLLM_FALLBACK_BASE_URL:'http://127.0.0.1:8101/v1'}, bridge)?.provider, 'independent-openai-compatible');
});
test('preserves history and tools, identifies provider/model with real response metadata', async () => {
  const messages = [{role:'user',content:'test'}], tools = [{type:'function',function:{name:'lookup'}}];
  const f = async (input: unknown, init?: RequestInit) => {
    assert.equal(input, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(init?.redirect,'error');
    assert.equal(new Headers(init?.headers).get('authorization'),'Bearer test-secret');
    const body = JSON.parse(String(init?.body)); assert.deepEqual(body.messages,messages); assert.deepEqual(body.tools,tools);
    return new Response(JSON.stringify({model:'openai/gpt-oss-20b', choices:[{message:{role:'assistant',content:'verified fixture'}}]}));
  };
  const result = await independentGptOssChat(resolveIndependentGptOss(env,bridge)!,{messages,tools},f as typeof fetch);
  assert.equal(result.upstream_provider,'groq'); assert.equal(result.upstream_model,'openai/gpt-oss-20b');
});
test('fails closed on model mismatch, rate limit, invalid response', async () => {
  const config=resolveIndependentGptOss(env,bridge)!;
  await assert.rejects(independentGptOssChat(config,{}, (async()=>new Response(JSON.stringify({model:'gemini-2.5-flash', choices:[{message:{role:'assistant'}}]}))) as typeof fetch), /model mismatch/);
  await assert.rejects(independentGptOssChat(config,{}, (async()=>new Response('',{status:429})) as typeof fetch), /429/);
  await assert.rejects(independentGptOssChat(config,{}, (async()=>new Response(JSON.stringify({model:config.model}))) as typeof fetch), /invalid response/);
});
test('daily reset at midnight UTC', () => assert.equal(new Date(nextUtcDay(Date.parse('2026-12-28T17:00:00Z'))).toISOString(),'2026-12-29T00:00:00.000Z'));
