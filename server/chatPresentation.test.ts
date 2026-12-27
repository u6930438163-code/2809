import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replyProfile, shouldExpand, enrichPresentation, widgetsRequested } from './chatPresentation.ts';
import { parseInteractiveMessage } from '../src/utils/interactive-block-parser.ts';
test('adaptive report and brief profiles, honoring plain text',()=>{
  assert.equal(replyProfile('Cześć'), 'normal');
  assert.equal(replyProfile('Przeanalizuj dokładnie system'), 'detailed');
  assert.equal(replyProfile('Krótko: napisz raport'), 'brief');
  assert.equal(widgetsRequested('raport bez widżetów'), false);
  assert.equal(shouldExpand('detailed','Wszystko działa.', 'stop'), true);
  assert.equal(shouldExpand('normal','Cześć', 'stop'), false);
  assert.equal(shouldExpand('detailed','Nie mogę tego wykonać.', 'stop'), false);
  assert.equal(shouldExpand('detailed','Wstęp', 'content_filter'), false);
  assert.equal(shouldExpand('detailed','Wstęp', 'length'), false);
});
test('a report receives usable tabs, preserving every section including code fences',()=>{
  const fence=String.fromCharCode(96).repeat(3);
  const original='Wstęp\n\n## Analiza\nTekst.\n'+fence+'ts\nconst n = 2;\n'+fence+'\n\n## Testy\nNie wykonano testów.';
  const transformed=enrichPresentation(original,'detailed',true);
  const segments=parseInteractiveMessage(transformed);
  const widget=segments.find(s=>s.kind==='widget');
  assert.ok(widget?.kind==='widget'&&widget.widget.type==='tabs');
  if(widget?.kind==='widget'&&widget.widget.type==='tabs'){
    assert.match(widget.widget.tabs[0].content,/const n = 2/);
    assert.match(widget.widget.tabs[1].content,/Nie wykonano testów/);
  }
  assert.equal(enrichPresentation(original,'detailed',false),original);
  assert.equal(enrichPresentation(original,'brief',true),original);
});
test('unchecked task list becomes interactive but not falsely completed; code is untouched',()=>{
  const original='Plan:\n\n- [ ] Sprawdź stan\n- [ ] Uruchom test';
  const w=parseInteractiveMessage(enrichPresentation(original,'normal',true)).find(s=>s.kind==='widget');
  assert.ok(w?.kind==='widget'&&w.widget.type==='checklist'&&w.widget.items.every(i=>!i.done));
  const fence=String.fromCharCode(96).repeat(3);
  const code=fence+'text\n- [ ] a\n- [ ] b\n'+fence;
  assert.equal(enrichPresentation(code,'detailed',true),code);
});
