import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFallbackToolSummary,
  buildGeminiStepListInput,
  extractInteractionText,
  shouldAttachSystemTools,
} from './ai';

test('shouldAttachSystemTools distinguishes casual conversation from engineering/MCP missions', () => {
  assert.equal(shouldAttachSystemTools('Cześć Bastilla, jak się dzisiaj masz?'), false);
  assert.equal(shouldAttachSystemTools('Pogadajmy chwilę o muzyce i książkach sci-fi.'), false);
  assert.equal(shouldAttachSystemTools('Wytłumacz mi prosto, jak działa WebSocket.'), false);
  assert.equal(shouldAttachSystemTools('Dzięki, to brzmi świetnie!'), false);

  assert.equal(
    shouldAttachSystemTools('Bastilla Mitek: wylistuj pliki projektu i uruchom testy jednostkowe.'),
    true
  );
  assert.equal(shouldAttachSystemTools('Sprawdź parametry środowiska i RAM hosta.'), true);
  assert.equal(shouldAttachSystemTools('Wywołaj host_inspect oraz ars360_diagnose.'), true);
  assert.equal(shouldAttachSystemTools('Jaki jest status połączenia SSH z ebon_hawk_28?'), true);
});

test('buildGeminiStepListInput formats multi-turn step_list and removes broken stubs and trailing duplicates', () => {
  const result = buildGeminiStepListInput(
    [
      { role: 'user', content: 'Hej, pamiętasz mój ulubiony kolor? To turkus.' },
      { role: 'assistant', content: 'Brak odpowiedzi tekstowej z modelu Gemini.' },
      { role: 'assistant', content: 'Jasne, zapamiętałam — turkus!' },
      { role: 'user', content: 'Błąd wykonania: timeout' },
      { role: 'assistant', content: 'Błąd wykonania: sieć' },
      { role: 'user', content: 'Jaki jest mój ulubiony kolor?' },
    ],
    'Jaki jest mój ulubiony kolor?'
  );

  assert.ok(Array.isArray(result));
  assert.equal(result.length, 4);
  assert.deepEqual(result[0], {
    type: 'user_input',
    content: [{ type: 'text', text: 'Hej, pamiętasz mój ulubiony kolor? To turkus.' }],
  });
  assert.deepEqual(result[1], {
    type: 'model_output',
    content: [{ type: 'text', text: 'Jasne, zapamiętałam — turkus!' }],
  });
  assert.deepEqual(result[3], {
    type: 'user_input',
    content: [{ type: 'text', text: 'Jaki jest mój ulubiony kolor?' }],
  });

  assert.equal(buildGeminiStepListInput([], 'Cześć!'), 'Cześć!');
});

test('extractInteractionText reads output_text, outputs, and trailing text steps reliably', () => {
  assert.equal(extractInteractionText({ output_text: 'Gotowe!' }), 'Gotowe!');
  assert.equal(
    extractInteractionText({
      outputs: [{ content: [{ text: 'Część pierwsza' }, { text: 'Część druga' }] }],
    }),
    'Część pierwsza\n\nCzęść druga'
  );
  assert.equal(
    extractInteractionText({
      steps: [
        { type: 'function_call', name: 'host_inspect' },
        { type: 'function_result', name: 'host_inspect' },
        { type: 'text', text: 'Analiza hosta zakończona.' },
      ],
    }),
    'Analiza hosta zakończona.'
  );
  assert.equal(extractInteractionText({ steps: [{ type: 'function_call', name: 'host_inspect' }] }), '');

  const fallback = buildFallbackToolSummary([
    {
      tool: 'host_inspect',
      command: 'host_inspect',
      durationMs: 42,
      hostId: 'sandbox',
      exitCode: 0,
      output: '{"os":"Debian 12"}',
    },
  ]);
  assert.match(fallback, /host_inspect/);
  assert.match(fallback, /exit=0/);
});
