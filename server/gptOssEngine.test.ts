import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLOUDFLARE_GPT_OSS_MODEL,
  CLOUDFLARE_GPT_OSS_PROVIDER,
  parseGptOssResponse,
  resolveGptOssTarget,
  toOpenAiTools,
} from './gptOssEngine';
import { loadServerConfig } from './config';

test('resolveGptOssTarget prefers vLLM openai/gpt-oss-20b, then Cloudflare Workers AI @cf/openai/gpt-oss-20b, never Gemini', () => {
  const baseCfg = loadServerConfig();

  const cfOnly = resolveGptOssTarget({
    ...baseCfg,
    gptOssBaseUrl: '',
    gptOssApiKey: '',
    cloudflareAccountId: 'acc-123',
    cloudflareApiToken: 'tok-456',
    geminiApiKey: 'gem-ignored',
  });
  assert.ok(cfOnly);
  assert.equal(cfOnly.kind, 'cloudflare_workers_ai');
  assert.equal(cfOnly.model, CLOUDFLARE_GPT_OSS_MODEL);
  assert.equal(cfOnly.provider, CLOUDFLARE_GPT_OSS_PROVIDER);

  const vllmWins = resolveGptOssTarget({
    ...baseCfg,
    gptOssBaseUrl: 'https://vllm.ebon-hawk-28.example/v1',
    gptOssApiKey: 'vllm-key',
    gptOssModel: 'openai/gpt-oss-20b',
    cloudflareAccountId: 'acc-123',
    cloudflareApiToken: 'tok-456',
  });
  assert.ok(vllmWins);
  assert.equal(vllmWins.kind, 'vllm');
  assert.equal(vllmWins.model, 'openai/gpt-oss-20b');

  const none = resolveGptOssTarget({
    ...baseCfg,
    gptOssBaseUrl: '',
    gptOssApiKey: '',
    cloudflareAccountId: '',
    cloudflareApiToken: '',
    geminiApiKey: 'gem-still-ignored',
  });
  assert.equal(none, null);
});

test('parseGptOssResponse handles Chat Completions, tool calls, and Cloudflare Responses API while ignoring reasoning blocks', () => {
  const chatTurn = parseGptOssResponse({
    model: '@cf/openai/gpt-oss-20b',
    choices: [
      {
        finish_reason: 'stop',
        message: {
          role: 'assistant',
          content: 'Cześć, działam na GPT-OSS 20B!',
        },
      },
    ],
  });
  assert.equal(chatTurn.content, 'Cześć, działam na GPT-OSS 20B!');
  assert.equal(chatTurn.model, '@cf/openai/gpt-oss-20b');
  assert.equal(chatTurn.toolCalls.length, 0);

  const toolTurn = parseGptOssResponse({
    model: 'openai/gpt-oss-20b',
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call_42',
              type: 'function',
              function: { name: 'host_inspect', arguments: '{"verbose":true}' },
            },
          ],
        },
      },
    ],
  });
  assert.equal(toolTurn.toolCalls.length, 1);
  assert.equal(toolTurn.toolCalls[0].name, 'host_inspect');
  assert.deepEqual(toolTurn.toolCalls[0].arguments, { verbose: true });

  const responsesTurn = parseGptOssResponse({
    model: '@cf/openai/gpt-oss-20b',
    status: 'completed',
    output: [
      { type: 'reasoning', content: [{ type: 'reasoning_text', text: 'internal thought' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Odpowiedź z Responses API.' }] },
    ],
  });
  assert.equal(responsesTurn.content, 'Odpowiedź z Responses API.');

  const converted = toOpenAiTools([
    {
      type: 'function',
      name: 'host_inspect',
      description: 'Inspect host',
      parameters: { type: 'object', properties: {} },
    },
  ]);
  assert.equal(converted[0].type, 'function');
  assert.equal(converted[0].function.name, 'host_inspect');
});
