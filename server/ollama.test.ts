import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectOllama, runOllamaChatTurn } from './ollama';

test('Ollama status is explicit when the optional local provider is disabled', async () => {
  const prior = {
    enabled: process.env.OLLAMA_ENABLED,
    model: process.env.OLLAMA_MODEL,
  };
  delete process.env.OLLAMA_ENABLED;
  process.env.OLLAMA_MODEL = 'qwen2.5:14b';
  try {
    const status = await inspectOllama(async () => {
      throw new Error('disabled provider must not be contacted');
    });
    assert.deepEqual(status, {
      enabled: false,
      reachable: false,
      model: 'qwen2.5:14b',
      modelAvailable: false,
      errorCode: 'OLLAMA_DISABLED',
    });
  } finally {
    if (prior.enabled === undefined) delete process.env.OLLAMA_ENABLED;
    else process.env.OLLAMA_ENABLED = prior.enabled;
    if (prior.model === undefined) delete process.env.OLLAMA_MODEL;
    else process.env.OLLAMA_MODEL = prior.model;
  }
});

test('Ollama status reports when the configured model is available', async () => {
  const prior = {
    enabled: process.env.OLLAMA_ENABLED,
    model: process.env.OLLAMA_MODEL,
    baseUrl: process.env.OLLAMA_BASE_URL,
  };
  process.env.OLLAMA_ENABLED = 'true';
  process.env.OLLAMA_MODEL = 'qwen2.5:14b';
  process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
  try {
    const status = await inspectOllama(async (input) => {
      assert.equal(String(input), 'http://127.0.0.1:11434/api/tags');
      return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:14b' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    assert.deepEqual(status, {
      enabled: true,
      reachable: true,
      model: 'qwen2.5:14b',
      modelAvailable: true,
      errorCode: null,
    });
  } finally {
    if (prior.enabled === undefined) delete process.env.OLLAMA_ENABLED;
    else process.env.OLLAMA_ENABLED = prior.enabled;
    if (prior.model === undefined) delete process.env.OLLAMA_MODEL;
    else process.env.OLLAMA_MODEL = prior.model;
    if (prior.baseUrl === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = prior.baseUrl;
  }
});

test('Ollama chat stays local, tool-free and uses the configured model', async () => {
  const prior = {
    enabled: process.env.OLLAMA_ENABLED,
    model: process.env.OLLAMA_MODEL,
    baseUrl: process.env.OLLAMA_BASE_URL,
  };
  process.env.OLLAMA_ENABLED = 'true';
  process.env.OLLAMA_MODEL = 'qwen2.5:14b';
  process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
  try {
    const captured: { requestBody?: Record<string, unknown> } = {};
    const result = await runOllamaChatTurn(
      { message: 'Cześć', history: [{ role: 'user', content: 'Wcześniejsza wiadomość' }] },
      async (input, init) => {
        assert.equal(String(input), 'http://127.0.0.1:11434/api/chat');
        captured.requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ message: { content: 'Jestem Bastilla Mitek.' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    );
    assert.equal(result.provider, 'Ollama lokalna');
    assert.equal(result.modelId, 'qwen2.5:14b');
    assert.deepEqual(result.executionDetails, []);
    const messages = captured.requestBody?.messages as Array<{ role: string; content: string }>;
    assert.match(messages[0].content, /nie masz narzędzi, terminala/);
    assert.equal(messages.at(-1)?.content, 'Cześć');
    assert.equal(captured.requestBody?.model, 'qwen2.5:14b');
  } finally {
    if (prior.enabled === undefined) delete process.env.OLLAMA_ENABLED;
    else process.env.OLLAMA_ENABLED = prior.enabled;
    if (prior.model === undefined) delete process.env.OLLAMA_MODEL;
    else process.env.OLLAMA_MODEL = prior.model;
    if (prior.baseUrl === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = prior.baseUrl;
  }
});

test('Ollama refuses non-local endpoints before making a request', async () => {
  const prior = {
    enabled: process.env.OLLAMA_ENABLED,
    baseUrl: process.env.OLLAMA_BASE_URL,
  };
  process.env.OLLAMA_ENABLED = 'true';
  process.env.OLLAMA_BASE_URL = 'http://metadata.google.internal:11434';
  try {
    await assert.rejects(
      runOllamaChatTurn({ message: 'hello', history: [] }, async () => {
        throw new Error('untrusted endpoint must not be contacted');
      }),
      /OLLAMA_URL_NOT_ALLOWED/
    );
  } finally {
    if (prior.enabled === undefined) delete process.env.OLLAMA_ENABLED;
    else process.env.OLLAMA_ENABLED = prior.enabled;
    if (prior.baseUrl === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = prior.baseUrl;
  }
});
