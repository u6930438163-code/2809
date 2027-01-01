import test from 'node:test';
import assert from 'node:assert/strict';
import {atemporalPoint,exploreSphere,explicitAtemporalQuestion} from './atemporal';
import {explicitArs28Question} from './chat';
import {explicitVerifiedQuestion} from './verified';
import type {Space} from './engine';
function perms<T>(a:T[]):T[][]{return a.length===0?[[]]:a.flatMap((v,i)=>perms(a.filter((_,j)=>j!==i)).map(p=>[v,...p]));}
function space(ids:string[],edges:[string,string][]):Space{return {nodes:ids.map((id,i)=>({id,position:[i,0,0],state:'PASS'})),edges:edges.map(([from,to])=>({from,to,cost:1}))};}
test('0D reproduces 24 histories to one immutable informational point',()=>{
 const points=perms(['A','B','C','D']).map(events=>atemporalPoint({events}));
 assert.equal(points.length,24);assert.equal(new Set(points.map(x=>x.pointId)).size,1);
 assert.equal(points[0].possibleHistories,'24');assert.equal(points[0].originalOrderRecoverable,false);
 assert.equal(points[0].events,4);assert.equal(points[0].timeCoordinate,false);assert.equal(points[0].externalActions,false);
});
test('0D 720 permutations, identical canonical storage and no input mutation',()=>{
 const events=[{b:2,a:1},'B','C','D','E','F'];
 const out=new Set(perms(events).map(e=>atemporalPoint({events:e}).pointId));
 assert.equal(out.size,1);assert.deepEqual(events,[{b:2,a:1},'B','C','D','E','F']);
 assert.equal(atemporalPoint({events:[{a:1,b:2}]}).pointId,atemporalPoint({events:[{b:2,a:1}]}).pointId);
});
test('0D multiplicity, loss of chronology and preservation of inner arrays',()=>{
 const p=atemporalPoint({events:['A','A','B']});
 assert.equal(p.possibleHistories,'3');assert.equal(p.events,3);assert.equal(p.distinctEvents,2);
 assert.notEqual(p.pointId,atemporalPoint({events:['A','B']}).pointId);
 assert.notEqual(atemporalPoint({events:[[1,2]]}).pointId,atemporalPoint({events:[[2,1]]}).pointId);
 assert.equal(atemporalPoint({events:['A','A']}).originalOrderRecoverable,true);
 assert.equal(atemporalPoint({events:[]}).possibleHistories,'1');
});
test('strict JSON, bounds and edge input rejection',()=>{
 for(const bad of [{events:[1.1]},{events:Array(257).fill(1)},{events:['x'.repeat(32001)]},{events:[1],time:123}]){
  assert.throws(()=>atemporalPoint(bad));
 }
 const s=space(['A','B'],[['A','B']]);
 assert.throws(()=>exploreSphere({space:s,from:'A',to:'B',batch:4097}));
 assert.throws(()=>exploreSphere({space:s,from:'A',to:'C'}));
 assert.throws(()=>exploreSphere({space:s,from:'A',to:'B',scopeComplete:'yes'}));
});
test('identity requires PASS, zero transitions and no side effects',()=>{
 const s=space(['A'],[]);
 const x=exploreSphere({space:s,from:'A',to:'A'});
 assert.equal(x.status,'IDENTITY');assert.equal(x.expanded,0);assert.equal(x.zeroStep,true);
 assert.deepEqual(x.routes,[{path:['A'],cost:0}]);assert.equal(x.externalActions,false);
 s.nodes[0].state='UNKNOWN';assert.equal(exploreSphere({space:s,from:'A',to:'A'}).status,'HOLD_UNVERIFIED_ENDPOINT');
});
test('open sphere is HOLD after known graph has no route; never promote unknown',()=>{
 const s=space(['A','B','X'],[['A','X'],['X','B']]);s.nodes[2].state='UNKNOWN';
 const x=exploreSphere({space:s,from:'A',to:'B'});
 assert.equal(x.status,'HOLD_EXPAND_SPHERE');assert.equal(x.routes.length,0);
 assert.deepEqual(x.antisphere,[{id:'X',state:'UNKNOWN'}]);assert.equal(x.expanded,0);
 assert.equal(exploreSphere({space:s,from:'A',to:'B',scopeComplete:true}).status,'NO_ROUTE_WITHIN_GRAPH');
 const expanded=space(['A','B','X','Y'],[['A','X'],['X','B'],['A','Y'],['Y','B']]);expanded.nodes[2].state='UNKNOWN';
 assert.deepEqual(exploreSphere({space:expanded,from:'A',to:'B'}).routes,[{path:['A','Y','B'],cost:2}]);
});
test('bounded continuation respects budget and does not repeat simple paths',()=>{
 const s=space(['A','B','C','D'],[['A','B'],['A','C'],['B','D'],['C','D'],['B','C'],['C','B']]);
 let cursor:unknown=undefined;const paths:string[]=[];let calls=0;
 do{
  const x=exploreSphere({space:s,from:'A',to:'D',batch:1,limit:1,scopeComplete:true,...(cursor?{cursor}:{})});
  assert.ok(x.expanded<=1);paths.push(...x.routes.map(r=>r.path.join('>')));cursor=x.cursor;calls++;
  assert.ok(calls<100);
 }while(cursor);
 assert.deepEqual(paths,['A>B>C>D','A>B>D','A>C>B>D','A>C>D']);
});
test('reject continuation from mutated graph, altered path or changed goal',()=>{
 const s=space(['A','B','C'],[['A','B'],['B','C']]);
 const x=exploreSphere({space:s,from:'A',to:'C',batch:1});
 assert.ok(x.cursor);
 const c=x.cursor!;
 assert.throws(()=>exploreSphere({space:s,from:'A',to:'C',cursor:{...c,path:['A','C']}}));
 assert.throws(()=>exploreSphere({space:s,from:'A',to:'B',cursor:c}));
 const changed=space(['A','B','C'],[['A','B'],['B','C'],['A','C']]);
 assert.throws(()=>exploreSphere({space:changed,from:'A',to:'C',cursor:c}));
});
test('all 4096 directed 4-node graphs compared with independent exhaustive permutation oracle',()=>{
 const ids=['A','B','C','D'],es=ids.flatMap(a=>ids.filter(b=>a!==b).map(b=>[a,b] as [string,string]));
 const candidatePaths=[['A','D'],['A','B','D'],['A','C','D'],['A','B','C','D'],['A','C','B','D']];
 for(let mask=0;mask<4096;mask++){
  const edges=es.filter((_,i)=>Boolean(mask&(1<<i))),s=space(ids,edges);
  const known=new Set(edges.map(e=>e.join('>')));
  const expected=candidatePaths.filter(p=>p.slice(1).every((v,i)=>known.has(p[i]+'>'+v))).map(p=>p.join('>')).sort();
  const actual=exploreSphere({space:s,from:'A',to:'D',batch:4096,limit:8,scopeComplete:true});
  assert.equal(actual.cursor,null);assert.deepEqual(actual.routes.map(r=>r.path.join('>')).sort(),expected);
  assert.equal(actual.externalActions,false);assert.ok(actual.routes.every(r=>r.cost===r.path.length-1));
 }
});
test('only explicit current command activates new engine; existing verify stays supported',()=>{
 const raw=JSON.stringify({events:['A','B']});
 assert.equal(explicitAtemporalQuestion('please ARS28 timeless '+raw),null);
 assert.equal(explicitVerifiedQuestion('ARS28 timeless '+raw)?.ok,true);
 assert.equal(explicitArs28Question('ARS28 timeless '+raw)?.ok,true);
 assert.equal(explicitArs28Question('ARS28 explore '+JSON.stringify({space:space(['A'],[]),from:'A',to:'A'}))?.ok,true);
 assert.equal(explicitAtemporalQuestion('ARS28 timeless')?.ok,false);
 assert.equal(explicitVerifiedQuestion('ARS28 verify '+JSON.stringify({tasks:[{id:'x',kind:'linear',input:{a:3,b:5,c:2}}]}))?.ok,true);
});
