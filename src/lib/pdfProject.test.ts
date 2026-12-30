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
