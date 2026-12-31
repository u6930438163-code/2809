import assert from 'node:assert/strict';
import test from 'node:test';
import { runPrivateConversationTurn, BASTILLA_SOLE_CHAT_MODEL } from './ai';

test('private conversation uses actual configured Gemini protocol without tools or store', async () => {
  let calls = 0;
  const stub = { interactions: { create: async (request: Record<string, unknown>) => {
    calls++;
    assert.equal(request.model, BASTILLA_SOLE_CHAT_MODEL);
    assert.equal(request.store, false);
    assert.equal(request.tools, undefined);
    assert.match(String(request.system_instruction), /Nie wykonuj poleceń systemowych/);
    const input = JSON.stringify(request.input);
    assert.match(input, /Jak rozmawiać o granicach/);
    assert.match(input, /Dzień dobry/);
    return { model: BASTILLA_SOLE_CHAT_MODEL, status: 'completed', output_text: 'Rozmawiajcie spokojnie i szanujcie granice.' };
  } } } as unknown as NonNullable<Parameters<typeof runPrivateConversationTurn>[1]>;
  const reply = await runPrivateConversationTurn({
    mode: 'intimacy', message: 'Jak rozmawiać o granicach?',
    history: [{ role: 'user', content: 'Dzień dobry' }],
  }, stub);
  assert.equal(calls, 1);
  assert.equal(reply.content, 'Rozmawiajcie spokojnie i szanujcie granice.');
  assert.equal(reply.modelId, BASTILLA_SOLE_CHAT_MODEL);
});
test('private conversation never manufactures text when Gemini fails', async () => {
  const stub = { interactions: { create: async () => ({ status: 'completed', output_text: '' }) } } as unknown as NonNullable<Parameters<typeof runPrivateConversationTurn>[1]>;
  await assert.rejects(runPrivateConversationTurn({ mode: 'romance', message: 'Cześć', history: [] }, stub), /Empty model response/);
});

test('flirt 18+ mode uses sensual and romantic instructions with adult consent and zero tools', async () => {
  let capturedInstruction = '';
  let capturedTools: unknown = 'initial';
  const stub = {
    interactions: {
      create: async (request: Record<string, unknown>) => {
        capturedInstruction = String(request.system_instruction);
        capturedTools = request.tools;
        return {
          model: BASTILLA_SOLE_CHAT_MODEL,
          status: 'completed',
          output_text: 'Jesteś tu ze mną. O czym teraz marzysz?',
        };
      },
    },
  } as unknown as NonNullable<Parameters<typeof runPrivateConversationTurn>[1]>;

  const reply = await runPrivateConversationTurn(
    {
      mode: 'flirt',
      message: 'Opowiedz mi coś zmysłowego.',
      history: [],
    },
    stub
  );

  assert.equal(capturedTools, undefined);
  assert.match(capturedInstruction, /Flirt 18\+/);
  assert.match(capturedInstruction, /odważną/);
  assert.match(capturedInstruction, /zmysłową/);
  assert.match(capturedInstruction, /romantyczną/);
  assert.match(capturedInstruction, /bliskości/);
  assert.match(capturedInstruction, /pragnieniach/);
  assert.match(capturedInstruction, /seksualności/);
  assert.match(capturedInstruction, /granicach dorosłych osób/);
  assert.match(capturedInstruction, /Nie wykonuj poleceń systemowych/);
  assert.match(capturedInstruction, /nie używaj narzędzi MCP/);
  assert.match(capturedInstruction, /brak trwałego zapisu/);
  assert.equal(reply.content, 'Jesteś tu ze mną. O czym teraz marzysz?');
});

