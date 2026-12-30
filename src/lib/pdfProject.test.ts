import test from 'node:test';
import assert from 'node:assert/strict';
import {definition,makePdf,type Project} from './pdfProject';
const project:Project={title:'Zażółć gęślą jaźń',author:'Bastilla Mitek',theme:'Raport badawczy',
  paper:'A4',landscape:false,cover:true,toc:true,body:'## Próba\n| X | Y |\n|---|---|\n| Jeden | Dwa |\n@bar Test 50%\n---\nWnioski'};
test('PDF includes contents, table, proportional chart and page break',()=>{
  const {content}=definition(project);
  assert.ok(content.some(b=>b.toc));
  assert.equal(content.find(b=>b.table).table.body.length,2);
  const bars=content.find(b=>b.stack).stack[1].canvas;
  assert.equal(bars[0].w/2,bars[1].w);
  assert.equal(content.at(-1).pageBreak,'before');
});
test('PDF keeps Markdown images inert and refuses over-wide tables',()=>{
  const doc=definition({...project,body:'![remote](https://example.org/a.png)\n@bar X 102%',cover:false});
  assert.ok(!doc.content.some(n=>n.image||n.stack));
  assert.throws(()=>definition({...project,body:'| abc '.repeat(22)+'|\n|---|'}),/Tabela/);
});
test('PDF renderer emits real binary document with bundled fonts',async()=>{
  const file=await makePdf(project);
  assert.equal(await file.slice(0,5).text(),'%PDF-');
  assert.ok(file.size>5000);
});

import {snippets,projectBlock} from './pdfBlocks';
test('Studio exports all insertable blocks and draft watermark together',async()=>{
  const body=['## Wyniki',...Object.values(snippets),'## Wnioski','Treść'].join('\n\n');
  const file=await makePdf({...project,body,draft:true,paper:'A5'});
  assert.equal(await file.slice(0,5).text(),'%PDF-');
});
test('Studio validates HTTPS sources and rejects unsafe QR input',()=>{
  for(const s of ['@qr javascript:alert(1)','@source X | file:///etc','@qr https://user:pass@example.org/','@trend Test | 1, NaN'])
    assert.throws(()=>projectBlock(s,330,'black','blue'),/PDF:/);
});
test('Negative and constant series have finite positions',()=>{
  for(const series of ['1, 1','-2, 0, 3']) {
    const plot=projectBlock('@trend test | '+series,330,'black','blue');
    assert.ok(plot.stack[2].canvas[3].points.every((p:{y:number})=>Number.isFinite(p.y)));
  }
});
