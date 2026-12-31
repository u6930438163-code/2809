import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { once } from 'node:events';
import { parsePrivateConversation } from '../src/lib/privateConversation';
import { runPrivateConversationTurn, BASTILLA_SOLE_CHAT_MODEL } from './ai';
import { listChatMessages } from './store';

test('flirt 18+ endpoint responds without persisting messages to SQLite store or offering MCP tools', async (t) => {
  const initialMessages = listChatMessages();
  const initialCount = initialMessages.length;

  const app = express();
  app.use(express.json());

  let geminiCalls = 0;
  let capturedTools: unknown = 'init';
  let capturedStore: unknown = 'init';

  const mockGeminiClient = {
    interactions: {
      create: async (req: Record<string, unknown>) => {
        geminiCalls++;
        capturedTools = req.tools;
        capturedStore = req.store;
        return {
          model: BASTILLA_SOLE_CHAT_MODEL,
          status: 'completed',
          output_text: 'Jestem z Tobą, blisko i zmysłowo. O czym porozmawiamy?',
        };
      },
    },
  } as unknown as NonNullable<Parameters<typeof runPrivateConversationTurn>[1]>;

  app.post('/api/chat/private-conversation', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const input = parsePrivateConversation(req.body);
    if (!input) {
      res.status(400).json({ error: 'Wymagany poprawny tryb, potwierdzenie 18+ i wiadomość.' });
      return;
    }
    try {
      const reply = await runPrivateConversationTurn(input, mockGeminiClient);
      res.json(reply);
    } catch (err: unknown) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Error' });
    }
  });

  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const url = `http://127.0.0.1:${addr.port}/api/chat/private-conversation`;

  // 1. Calling without adultConfirmed returns 400
  const unconfirmed = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'flirt', adultConfirmed: false, message: 'Cześć' }),
  });
  assert.equal(unconfirmed.status, 400);

  // 2. Calling with adultConfirmed returns 200, sensual text, and Cache-Control: no-store
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode: 'flirt',
      adultConfirmed: true,
      message: 'Bastilla, opowiedz mi o swoich pragnieniach.',
      history: [],
    }),
  });
  assert.equal(resp.status, 200);
  assert.equal(resp.headers.get('cache-control'), 'no-store');

  const json = (await resp.json()) as { content: string; provider: string; modelId: string };
  assert.equal(json.content, 'Jestem z Tobą, blisko i zmysłowo. O czym porozmawiamy?');
  assert.equal(geminiCalls, 1);
  assert.equal(capturedTools, undefined, 'Flirt mode must never expose MCP tools');
  assert.equal(capturedStore, false, 'Gemini store must be false for ephemeral flirt');

  // 3. Verify SQLite message count has NOT increased
  const afterMessages = listChatMessages();
  assert.equal(afterMessages.length, initialCount, 'No flirt messages should ever be saved to SQLite');
});
