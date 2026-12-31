import test from 'node:test';
import assert from 'node:assert/strict';
import { project0D } from './project0D';
import { buildGeminiStepListInput } from './ai';

const cases = [["dysk","A ile zostało?","dysk"],
  ["RAM","A ile zostało?","pamięć RAM"],
  ["model","Jaki status?","model AI"],
  ["sync","A teraz?","synchronizacja"],
  ["zegar","A teraz?","zegar"],
  ["dysk i RAM","A teraz?",null],
  ["dysk","Podaj pogodę",null],
  ["","A teraz?",null],
  ["dysk|pogoda","A teraz?",null],
  ["dysk|RAM","A teraz?","pamięć RAM"],
  ["dysk|Jaki status?|Ile zostało?","A teraz?",null],
  ["dysk|RAM i dysk","A teraz?",null]] as const;
for (const [prior, question, expected] of cases) {
  test('0D: ' + prior + ' → ' + question, () => {
    const history = prior.split('|').filter(Boolean).map(content => ({role: 'user' as const, content}));
    assert.equal(project0D(history, question).topic, expected);
    const input = buildGeminiStepListInput(history, question);
    const text = typeof input === 'string' ? input : input[input.length - 1].content[0].text;
    if (expected) assert.ok(text.includes('Możliwy temat pytania: ' + expected + '.'));
    else assert.equal(text, question);
  });
}
test('0D: assistant output cannot set focus, sessions are independent', () => {
  const prior = [{role:'user', content:'RAM'}, {role:'assistant', content:'dysk'}];
  assert.equal(project0D(prior, 'A teraz?').topic, 'pamięć RAM');
  assert.equal(project0D([], 'A teraz?').distance, 0);
});
