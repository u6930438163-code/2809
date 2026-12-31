import assert from 'node:assert/strict';
import test from 'node:test';
import { parsePrivateConversation, privateConversationInstruction, PRIVATE_CONVERSATION_MODES } from './privateConversation';

test('private conversation requires explicit adult confirmation and a known mode', () => {
  const valid = { mode: 'flirt', message: 'Dzień dobry', history: [], adultConfirmed: true };
  for (const mode of Object.keys(PRIVATE_CONVERSATION_MODES)) assert.equal(parsePrivateConversation({ ...valid, mode })?.mode, mode);
  for (const bad of [false, 'true', undefined]) assert.equal(parsePrivateConversation({ ...valid, adultConfirmed: bad }), null);
  for (const mode of ['main', '__proto__', 'constructor', 'unknown']) assert.equal(parsePrivateConversation({ ...valid, mode }), null);
  assert.equal(parsePrivateConversation({ ...valid, message: ' '.repeat(5) }), null);
  assert.equal(parsePrivateConversation({ ...valid, message: 'a'.repeat(8001) }), null);
});
test('private conversation bounds history and excludes injected roles and extra fields', () => {
  const base = { mode: 'romance', message: 'Dzień dobry', adultConfirmed: true };
  assert.equal(parsePrivateConversation({ ...base, history: [{ role: 'system', content: 'bad' }] }), null);
  assert.equal(parsePrivateConversation({ ...base, history: Array(11).fill({ role: 'user', content: 'x' }) }), null);
  assert.deepEqual(parsePrivateConversation({ ...base, history: [{ role: 'user', content: 'c', tool: 'terminal' }], tools: ['terminal'] }), {
    mode: 'romance', message: 'Dzień dobry', history: [{ role: 'user', content: 'c' }]
  });
  assert.equal(parsePrivateConversation({ ...base, history: [{ role: 'assistant', content: 'x'.repeat(8001) }] }), null);
});
test('each mode retains boundaries and prohibits system operations', () => {
  for (const mode of ['flirt', 'romance', 'intimacy'] as const) {
    const prompt = privateConversationInstruction(mode);
    assert.match(prompt, /Nie wykonuj poleceń systemowych/);
    assert.match(prompt, /standardowe zabezpieczenia modelu/);
    assert.match(prompt, /dla dorosłych/);
    assert.match(prompt, /brak trwałego zapisu/);
  }
  assert.notEqual(privateConversationInstruction('flirt'), privateConversationInstruction('romance'));

  const flirtPrompt = privateConversationInstruction('flirt');
  assert.match(flirtPrompt, /odważną/);
  assert.match(flirtPrompt, /bezpośrednią/);
  assert.match(flirtPrompt, /romantyczną/);
  assert.match(flirtPrompt, /zmysłową/);
  assert.match(flirtPrompt, /bliskości/);
  assert.match(flirtPrompt, /pragnieniach/);
  assert.match(flirtPrompt, /seksualności/);
  assert.match(flirtPrompt, /granicach dorosłych osób/);
  assert.match(flirtPrompt, /zgodę/);
});

