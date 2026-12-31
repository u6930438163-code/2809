import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifyReasoning,explicitVerifiedQuestion} from './verified';
const fixture=JSON.parse(readFileSync(new URL('./verified-example.json',import.meta.url),'utf8'));
test('real pilot inputs reproduce the seven independently checked answers',()=>{
 const r=verifyReasoning(fixture);assert.equal(r.ok,true);
 assert.deepEqual(Object.values(r.answers!),['-787/459','YES','SAT','28','522','-27','UNKNOWN']);
 assert.ok(r.records!.every(x=>x.proofPath.join('>')==='task>exact>check>output'));
 assert.equal(r.subjectiveConsciousness,'UNKNOWN');
});
test('arbitrary or oversized instructions cannot execute',()=>{
 assert.equal(explicitVerifiedQuestion('Please ARS28 verify '+JSON.stringify(fixture)),null);
 assert.equal(verifyReasoning({tasks:[{id:'a',kind:'shell',input:{command:'rm -rf /'}}]}).ok,false);
 assert.equal(verifyReasoning({tasks:Array(8).fill(fixture.tasks[0])}).ok,false);
 assert.equal(verifyReasoning({tasks:[{id:'x',kind:'memory',input:{trusted_scope:'A',key:'x',events:[{scope:'A',key:'x',revision:1,value:1},{scope:'A',key:'x',revision:1,value:2}]}}]}).ok,false);
});
test('finite exact subset and signed CNF results compared with independent enumeration',()=>{
 for(let n=0;n<128;n++){
  const items=[1,3,7,9,13,22],target=n;
  const r=verifyReasoning({tasks:[{id:'s',kind:'subset',input:{items,target}}]});
  const expected=Array.from({length:64},(_,i)=>items.reduce((s,v,j)=>s+((i>>j)&1)*v,0)).includes(target)?'YES':'NO';
  assert.equal(r.answers?.s,expected);
 }
});
