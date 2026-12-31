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

test('0D: 130 controlled Polish topic prompts, including indirect corrections', () => {
  const names = ['dysk','RAM','model','sync','zegar'];
  const labels = ['dysk','pamięć RAM','model AI','synchronizacja','zegar'];
  const ask = (content: string) => project0D([{role:'user', content}], 'A teraz?').topic;
  names.forEach((x, i) => {
    assert.equal(ask(x), labels[i]);
    assert.equal(ask('pomiń '+x), null);
    names.forEach((y, j) => {
      if (i === j) return;
      assert.equal(ask(x+' i '+y), null);
      assert.equal(ask('zamiast '+x+' wybierz '+y), labels[j]);
      assert.equal(ask('wyklucz '+x+' i sprawdź '+y), labels[j]);
      assert.equal(ask('nie interesuje mnie '+x+' tylko '+y), labels[j]);
      assert.equal(ask('nie '+x+', tylko '+y), labels[j]);
      assert.equal(ask('nie chodzi o '+x+', tylko o '+y), labels[j]);
    });
  });
});

test('0D: spherical vs linear scores on all 9330 histories of 1–5 turns', () => {
  // Comparison of decisions, not a quality or accuracy benchmark.
  const inputs = [
    ['dysk',1,0], ['RAM',0,1], ['nie dysk',-1,0], ['nie RAM',0,-1],
    ['nie dysk tylko RAM',-1,1], ['nie RAM tylko dysk',1,-1],
  ] as const;
  let total = 0, scores = 0, decisions = 0;
  function walk(history: {role:string;content:string}[], disk: number, ram: number) {
    if (history.length === 5) return;
    for (const [content, x, y] of inputs) {
      const next = history.concat({role:'user', content});
      const a = disk/2 + x, b = ram/2 + y;
      // The follow-up question itself halves both scores again.
      const linear = a/2 - Math.max(0,b/2) >= 0.25 ? 'dysk'
        : b/2 - Math.max(0,a/2) >= 0.25 ? 'pamięć RAM' : null;
      const result = project0D(next, 'A teraz?');
      total++;
      if (Math.abs(result.vector[0]-a/2)>1e-10 || Math.abs(result.vector[1]-b/2)>1e-10) scores++;
      if (result.topic !== linear) decisions++;
      walk(next,a,b);
    }
  }
  walk([],0,0);
  assert.deepEqual({total,scores,decisions}, {total:9330,scores:8500,decisions:620});
});
