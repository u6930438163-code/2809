import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateSimulatorOutput,
  parseInteractiveMessage,
  sanitizeMarkdownUrl,
  validateInteractiveWidget,
} from './interactiveBlockParser';

test('parseInteractiveMessage splits markdown and validated 2809-ui widgets across all 8 types', () => {
  const payload = [
    'Wstęp tekstowy.',
    '```2809-ui',
    JSON.stringify({
      type: 'metrics',
      title: 'Telemetria',
      items: [{ label: 'Kadłub', value: '100', unit: '%', tone: 'emerald', progressPct: 100 }],
    }),
    '```',
    '```2809-ui',
    JSON.stringify({
      type: 'chart',
      title: 'FPS',
      chartType: 'bar',
      xKey: 'name',
      series: [{ key: 'sfera', label: 'Sfera', color: '#06b6d4' }],
      data: [{ name: '1k', sfera: 120 }],
    }),
    '```',
    '```2809-ui',
    JSON.stringify({
      type: 'checklist',
      title: 'Misja',
      items: [{ id: 'a1', label: 'Krok 1', done: false }],
    }),
    '```',
    '```2809-ui',
    JSON.stringify({
      type: 'actions',
      title: 'Akcje',
      items: [{ label: 'Uruchom', prompt: 'sphere render', tone: 'primary' }],
    }),
    '```',
    '```2809-ui',
    JSON.stringify({
      type: 'simulator',
      title: 'Symulator',
      formula: 'spherical_ops',
      sliders: [{ id: 'segments', label: 'N', min: 100, max: 10000, step: 100, defaultValue: 5000, unit: 'odc.' }],
      outputs: [{ label: 'Kroki', unit: 'krok', multiplier: 1, mode: 'constant' }],
    }),
    '```',
    '```2809-ui',
    JSON.stringify({
      type: 'table',
      title: 'Tabela',
      columns: [{ key: 'k', label: 'Klucz' }],
      rows: [{ k: 'wartość' }],
    }),
    '```',
    '```2809-ui',
    JSON.stringify({
      type: 'code',
      title: 'Kod',
      language: 'ts',
      filename: 'test.ts',
      code: 'export const x = 1;',
    }),
    '```',
    '```2809-ui',
    JSON.stringify({
      type: 'tabs',
      title: 'Zakładki',
      tabs: [{ id: 't1', label: 'Opis', content: 'Treść' }],
    }),
    '```',
  ].join('\n');

  const segments = parseInteractiveMessage(payload);
  const widgets = segments.filter((s) => s.kind === 'widget');
  assert.equal(widgets.length, 8);
  assert.deepEqual(
    widgets.map((w) => w.widget.type),
    ['metrics', 'chart', 'checklist', 'actions', 'simulator', 'table', 'code', 'tabs']
  );
});

test('parseInteractiveMessage safely falls back to markdown on malformed JSON and strips __proto__', () => {
  const broken = 'Przed\n```2809-ui\n{not valid json\n```\nPo';
  const segs = parseInteractiveMessage(broken);
  assert.equal(segs.some((s) => s.kind === 'widget'), false);

  const protoAttack =
    '```2809-ui\n{"type":"actions","__proto__":{"polluted":true},"items":[{"label":"OK","prompt":"diag"}]}\n```';
  const protoSegs = parseInteractiveMessage(protoAttack);
  assert.equal(protoSegs.length, 1);
  assert.equal(protoSegs[0].kind, 'widget');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test('sanitizeMarkdownUrl blocks javascript:, data:, vbscript: and allows safe links', () => {
  assert.equal(sanitizeMarkdownUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeMarkdownUrl('  JAVASCRIPT:alert(1)'), '');
  assert.equal(sanitizeMarkdownUrl('data:text/html,<h1>x</h1>'), '');
  assert.equal(sanitizeMarkdownUrl('https://example.org/test'), 'https://example.org/test');
  assert.equal(sanitizeMarkdownUrl('mailto:info@example.org'), 'mailto:info@example.org');
  assert.equal(sanitizeMarkdownUrl('#section-1'), '#section-1');
  assert.equal(sanitizeMarkdownUrl('/\\evil.example/path'), '');
  assert.equal(sanitizeMarkdownUrl('/\n/evil.example/path'), '');
});

test('validateInteractiveWidget rejects invalid color injection and evaluateSimulatorOutput computes deterministically', () => {
  const badChart = validateInteractiveWidget({
    type: 'chart',
    chartType: 'bar',
    xKey: 'x',
    series: [{ key: 'y', label: 'Y', color: 'red; background:url(javascript:alert(1))' }],
    data: [{ x: '1', y: 10 }],
  });
  assert.ok(badChart && badChart.type === 'chart');
  assert.equal(badChart.series[0].color, '#06b6d4');

  const simWidget = {
    type: 'simulator' as const,
    title: 'Symulator',
    formula: 'spherical_ops' as const,
    sliders: [
      { id: 'segments', label: 'N', min: 100, max: 10000, step: 100, defaultValue: 5000, unit: 'odc.' },
    ],
    outputs: [
      { label: 'Kroki', unit: 'krok', multiplier: 1, mode: 'constant' as const },
      { label: 'Speedup', unit: 'x', multiplier: 0.52, mode: 'segments' as const },
    ],
  };

  assert.equal(evaluateSimulatorOutput(simWidget, simWidget.outputs[0], { segments: 5000 }), 1);
  assert.ok(evaluateSimulatorOutput(simWidget, simWidget.outputs[1], { segments: 5000 }) > 10);

  const arrayTable = validateInteractiveWidget({
    type: 'table',
    title: 'Pliki',
    columns: ['Nazwa', 'Typ'],
    rows: [['package.json', 'Plik'], ['src/', 'Katalog']],
  });
  assert.ok(arrayTable && arrayTable.type === 'table');
  assert.equal(arrayTable.columns[0].label, 'Nazwa');
  assert.equal(arrayTable.rows[1][arrayTable.columns[1].key], 'Katalog');
});


test('malformed widget does not consume following valid widget or trailing prose', () => {
  const segments = parseInteractiveMessage(['Wstęp','```2809-ui','{"type":"metrics","items": [','```2809-ui',JSON.stringify({type:'checklist',items:[{id:'one',label:'Test',done:false}]}),'```','Dalszy opis'].join('\n'));
  const widgets=segments.filter(s=>s.kind==='widget');
  assert.equal(widgets.length,1);
  assert.equal(widgets[0].widget.type,'checklist');
  assert.ok(segments.some(s=>s.kind==='markdown'&&s.content.includes('Dalszy opis')));
});
