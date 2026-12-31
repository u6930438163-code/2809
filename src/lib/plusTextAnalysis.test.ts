import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePlusText } from './plusTextAnalysis';
test('local text analysis reports exact metadata without network calls',()=>{
  const r=analyzePlusText('dane.json','[1,2,3]');
  assert.equal(r.facts.items,3);assert.equal(r.localOnly,true);assert.equal(r.preview,'[1,2,3]');
});
test('local file analysis rejects binary, secret-file names and oversize inputs',()=>{
  for(const [n,s] of [['.env','x'],['image.png','x'],['data.txt','x\0'],['data.txt','a'.repeat(300000)]])assert.throws(()=>analyzePlusText(n,s));
});
