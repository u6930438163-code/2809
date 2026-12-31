import test from 'node:test';
import assert from 'node:assert/strict';
import { project0D, sphere0D } from './project0D';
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

test('ARS-360: centre A, surface B and all meridians', () => {
  const a = [2, -3, 5] as const;
  const b = [5, 1, 5] as const;
  const s = sphere0D(a, b)!;
  assert.equal(s.radius, 5);
  assert.deepEqual(s.point(0, 0), b);
  assert.deepEqual(s.point(180, 1), [-1, -7, 5]);
  assert.equal(s.field(a), 0);
  assert.equal(sphere0D(a, a), null);
  assert.throws(() => s.point(0, 2), RangeError);
  const equator = new Set<string>();
  for (let angle = 0; angle < 360; angle += 15) {
    equator.add(s.point(angle, 0.5).join(','));
    for (const t of [0, 0.125, 0.5, 0.875, 1]) {
      const p = s.point(angle, t);
      assert.ok(Math.abs(Math.hypot(...p.map((x, i) => x-a[i])) - 5) < 1e-10);
      assert.ok(Math.abs(s.field(p)-Math.cos(Math.PI*t)) < 1e-10);
      assert.deepEqual(p, s.point(angle+360, t));
    }
  }
  assert.equal(equator.size, 24);
});

test('0D: exclusion cannot become a positive hint', () => {
  const ask = (...messages: string[]) => project0D(messages.map(content => ({role:'user', content})), 'A teraz?');
  assert.equal(ask('nie dysk tylko RAM').topic, 'pamięć RAM');
  assert.equal(ask('dysk', 'pomiń dysk').topic, null);
  assert.equal(ask('RAM', 'bez dysku').topic, 'pamięć RAM');
  assert.ok(ask('wyklucz model').vector[2] < 0);
  assert.equal(ask('RAM i nie RAM').topic, null);
  assert.equal(ask('dysk i RAM').topic, null);
});
