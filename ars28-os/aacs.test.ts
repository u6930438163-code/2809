import test from 'node:test';
import assert from 'node:assert/strict';
import {Aacs} from './aacs';
test('exact rejection: cache hit; changed input, ordinary command and TTL are not generalized',()=>{
 let now=100;const a=new Aacs(()=>now),bad='ARS28 verify {"tasks":[]}';
 assert.equal((a.handle(bad) as any).code,'INVALID_OR_UNVERIFIED_REASONING_INPUT');
 assert.equal((a.handle(bad) as any).code,'AACS_PREVIOUS_DETERMINISTIC_REJECTION');
 const good='ARS28 verify '+JSON.stringify({tasks:[{id:'a',kind:'linear',input:{a:3,b:5,c:2}}]});
 assert.equal((a.handle(good) as any).answers.a,'-1');
 assert.equal((a.handle('check ebon_hawk_28') as any).code,'PLAN_REQUIRED');
 now+=60001;assert.equal((a.handle(bad) as any).code,'INVALID_OR_UNVERIFIED_REASONING_INPUT');
 assert.equal(a.status().aacs.hits,1);
});
test('unknown outcome is not memorized as rejection or permanent absence',()=>{
 const a=new Aacs(),q='ARS28 verify '+JSON.stringify({tasks:[{id:'x',kind:'unknown',input:{claim:'unverified external host',evidence:[]}}]});
 assert.equal((a.handle(q) as any).answers.x,'UNKNOWN');a.handle(q);
 assert.equal(a.status().aacs.negativeEntries,0);
});
