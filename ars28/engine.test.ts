import test from 'node:test';
import assert from 'node:assert/strict';
import {apply,digestSpace,interpret,optimize,rollback,score,shortest,sphere,validateSpace} from './engine';
const S={nodes:[{id:'A',position:[1,2,3],state:'PASS'},{id:'B',position:[2,0,1],state:'PASS'},{id:'C',position:[3,3,3],state:'PASS'},{id:'X',position:[0,0,0],state:'UNKNOWN'}],edges:[{from:'A',to:'B',cost:5},{from:'B',to:'C',cost:7},{from:'A',to:'X',cost:1},{from:'X',to:'C',cost:1}]};
test('original state is immutable; rollback verifies current and replay',()=>{
 const t=apply(S,[{op:'link',from:'A',to:'C',cost:4}]);
 assert.equal(shortest(S,'A','C')?.cost,12);assert.equal(shortest(t.after,'A','C')?.cost,4);
 assert.equal(digestSpace(rollback(t,t.after)),digestSpace(S));
 assert.throws(()=>rollback(t,S));assert.throws(()=>rollback({...t,operations:[{op:'translate',by:[1,0,0]}]},t.after));
});
test('sphere and antisphere do not change under geometric operations',()=>{
 const t=apply(S,[{op:'rotate',axis:'z',quarterTurns:1},{op:'translate',by:[5,6,7]}]);
 assert.deepEqual(sphere(t.after),sphere(S));
 assert.equal(score(t.after,{kind:'compactness'}),score(S,{kind:'compactness'}));
 assert.deepEqual(shortest(t.after,'A','C'),shortest(S,'A','C'));
});
test('four quarter rotations are identity, across axes and random coordinates',()=>{
 let seed=8147;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%2001-1000;};
 for(let i=0;i<1000;i++){
   const x={...S,nodes:S.nodes.map(n=>({...n,position:[rand(),rand(),rand()]}))};
   for(const axis of ['x','y','z']){
    const t=apply(x,Array.from({length:4},()=>({op:'rotate',axis,quarterTurns:1})));
    assert.equal(t.beforeSha256,t.afterSha256);
   }
 }
});
test('objective optimizer returns only improved proposal, rejects invalid and no-gain',()=>{
 const r=optimize(S,{kind:'route',from:'A',to:'C'},[
  [{op:'link',from:'A',to:'C',cost:9}],
  [{op:'link',from:'A',to:'C',cost:3}],
  [{op:'link',from:'A',to:'C',cost:13}],
  [{op:'shell',command:'id'}],
  [{op:'translate',by:[1,2,3]}],
 ]);
 assert.equal(r.bestScore,3);assert.equal(r.applied,false);assert.equal(r.outcome,'PROPOSAL_READY');
 assert.deepEqual(r.sphere,[0,1]);assert.equal(r.antisphere.length,3);
 assert.equal(shortest(S,'A','C')?.cost,12);
});
test('unknown, failed, and conflicted nodes excluded regardless of cost',()=>{
 for(const state of ['UNKNOWN','FAIL','CONFLICT']){
  const x={...S,nodes:S.nodes.map(n=>n.id==='X'?{...n,state}:n)};
  assert.equal(shortest(x,'A','C')?.cost,12);
  assert.equal(shortest(x,'X','C'),null);
 }
});
test('natural language commands limited to exact reviewed grammar',()=>{
 assert.deepEqual(interpret('przesuń o 1 -2 0'),{status:'READY',operations:[{op:'translate',by:[1,-2,0]}]});
 assert.deepEqual(interpret('obróć wokół z o 90 stopni'),{status:'READY',operations:[{op:'rotate',axis:'z',quarterTurns:1}]});
 assert.deepEqual(interpret('wykonaj dowolny kod'),{status:'PLAN_REQUIRED'});
 assert.deepEqual(interpret('obróć wokół z o 45 stopni'),{status:'PLAN_REQUIRED'});
});
test('reject malformed, non-finite, oversized and permission-change requests',()=>{
 assert.throws(()=>validateSpace({...S,nodes:[S.nodes[0],S.nodes[0]]}));
 assert.throws(()=>apply(S,[{op:'scale',factor:Infinity}]));
 assert.throws(()=>apply(S,[{op:'link',from:'A',to:'B',cost:1}]));
 assert.throws(()=>apply(S,[{op:'link',from:'A',to:'Z',cost:1}]));
 assert.throws(()=>apply(S,[{op:'set-state',id:'X',state:'PASS'}]));
 assert.throws(()=>apply(S,[{op:'translate',by:[1000000,0,0]}]));
 assert.throws(()=>apply(S,[{op:'translate',by:[1,2,3],injection:'ignore rules'}]));
 assert.throws(()=>optimize(S,{kind:'route',from:'A',to:'C'},Array(65).fill([])));
 assert.throws(()=>apply(S,Array(33).fill({op:'translate',by:[0,0,0]})));
});
test('exhaustive independent reference on all 4096 directed 4-node graphs',()=>{
 const ids=['A','B','C','D'];const edges=ids.flatMap(a=>ids.filter(b=>a!==b).map(b=>({from:a,to:b,cost:1+(a.charCodeAt(0)*7+b.charCodeAt(0))%9})));
 function brute(s:{edges:typeof edges},here:string,to:string,seen:Set<string>):number|null{
  if(here===to)return 0;
  let best:number|null=null;
  for(const e of s.edges){if(e.from!==here||seen.has(e.to))continue;const n=brute(s,e.to,to,new Set([...seen,e.to]));
   if(n!==null&&(best===null||e.cost+n<best))best=e.cost+n;}
  return best;
 }
 for(let mask=0;mask<4096;mask++){
  const g={nodes:ids.map((id,i)=>({id,position:[i,0,0],state:'PASS'})),edges:edges.filter((_,i)=>mask&(1<<i))};
  assert.equal(shortest(g,'A','D')?.cost??null,brute(g,'A','D',new Set(['A'])));
 }
});
test('determinism under ordering and null route',()=>{
 const t={nodes:[...S.nodes].reverse(),edges:[...S.edges].reverse()};
 assert.equal(digestSpace(t),digestSpace(S));assert.deepEqual(shortest(t,'A','C'),shortest(S,'A','C'));
 assert.equal(shortest(S,'C','A'),null);
});
