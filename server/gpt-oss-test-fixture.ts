// Test-only transport double. No production import and no external network.
import { GPT_OSS_MODEL, GptOssEngine } from './gpt-oss-engine.ts';

export function mockGptOss(answer = 'Odpowiedź testowa z transportu Ollama.') {
  const calls: { url: string; body: any }[] = [];
  const transport: typeof fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({url: String(url), body});
    if (String(url).endsWith('/api/tags')) return Response.json({models: [{name: GPT_OSS_MODEL}]});
    return Response.json({
      model: GPT_OSS_MODEL, done: true,
      message: {role:'assistant', content:answer, thinking:'PRIVATE_TEST_REASONING'},
      eval_count: 50, eval_duration: 2_000_000_000,
    });
  };
  return { model: new GptOssEngine(transport), calls };
}
