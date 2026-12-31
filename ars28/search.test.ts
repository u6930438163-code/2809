import test from 'node:test';
import assert from 'node:assert/strict';
import {searchRelations} from './search';
import {apply,digestSpace,optimize,rollback,score,validateSpace} from './engine';
const S={nodes:['A','B','C','X'].map((id,i)=>({id,position:[i,0,0],state:id==='X'?'UNKNOWN':'PASS'})),edges:[]};
const goal={kind:'route',from:'A',to:'C'};
const palette=[{op:'link',from:'A',to:'B',cost:2},{op:'link',from:'B',to:'C',cost:3}];
test('two individually non-improving transitions compose into a cheaper verified route',()=>{
 assert.equal(optimize(S,goal,palette.map(x=>[x])).outcome,'NO_PROVEN_GAIN');
 const r=searchRelations(S,goal,palette,{maxDepth:2,maxAttempts:64});
 assert.equal(r.bestScore,5);assert.equal(r.baseline,null);assert.equal(r.search.optimalWithinPaletteAndDepth,true);
 assert.equal(r.proposal?.operations.length,2);assert.equal(r.applied,false);
 assert.equal(digestSpace(rollback(r.proposal!,r.proposal!.after)),digestSpace(S));
 assert.ok(r.search.nonImproving>=2);assert.ok(r.search.duplicates>=1);
});
test('bounded incomplete search does not assert an optimum',()=>{
 const r=searchRelations(S,goal,palette,{maxDepth:4,maxAttempts:1});
 assert.equal(r.search.budgetExhausted,true);assert.equal(r.search.searchComplete,false);
 assert.equal(r.search.optimalWithinPaletteAndDepth,false);assert.equal(r.search.attempted,1);
});
test('a budget exactly sufficient for exhaustive traversal is complete',()=>{
 const r=searchRelations(S,goal,palette,{maxDepth:1,maxAttempts:2});
 assert.equal(r.search.searchComplete,true);assert.equal(r.search.attempted,2);
});
test('unknown and conflicted nodes remain excluded from even composed routes',()=>{
 const g={kind:'route',from:'A',to:'X'};
 const r=searchRelations(S,g,[{op:'link',from:'A',to:'B',cost:1},{op:'link',from:'B',to:'X',cost:1}],{maxDepth:2});
 assert.equal(r.bestScore,null);assert.equal(r.proposal,null);
});
test('same canonical state reached fewer steps safely prunes cyclic rotations',()=>{
 const s=searchRelations(S,{kind:'compactness'},[{op:'rotate',axis:'z',quarterTurns:1},{op:'rotate',axis:'z',quarterTurns:-1}],{maxDepth:4});
 assert.equal(s.search.uniqueStates,4);assert.ok(s.search.duplicates>0);assert.equal(s.search.optimalWithinPaletteAndDepth,true);
});
test('reject arbitrary operations and excessive search requests',()=>{
 assert.throws(()=>searchRelations(S,goal,[{op:'shell',command:'uname'}]));
 assert.throws(()=>searchRelations(S,goal,palette,{maxDepth:5}));
 assert.throws(()=>searchRelations(S,goal,palette,{maxAttempts:513}));
 assert.throws(()=>searchRelations(S,goal,Array(13).fill(palette[0])));
});
test('exact canonical result independent of catalog order and duplicate operations',()=>{
 const a=searchRelations(S,goal,palette,{maxDepth:2});
 const b=searchRelations(S,goal,[palette[1],palette[0],palette[0]],{maxDepth:2});
 assert.deepEqual(a,b);
});
test('exhaustive independent sequence enumeration on 256 finite graph fixtures',()=>{
 // This reference does not use ARS28 search or its visited-state optimization.
 const ids=['A','B','C','D'];
 const e=[{from:'A',to:'B',cost:2},{from:'B',to:'D',cost:4},{from:'A',to:'C',cost:3},{from:'C',to:'D',cost:1},{from:'B',to:'C',cost:2},{from:'C',to:'B',cost:2},{from:'A',to:'D',cost:7},{from:'D',to:'A',cost:6}];
 const p=e.slice(0,3).map(x=>({op:'link',...x}));
 const g={kind:'route',from:'A',to:'D'};
 for(let mask=0;mask<256;mask++){
  const s={nodes:ids.map((id,i)=>({id,position:[i,0,0],state:'PASS'})),edges:e.filter((_,i)=>mask&(1<<i))};
  let best=score(s,g);
  const rec=(space:unknown,depth:number)=>{
   const v=score(space,g);if(v!==null&&(best===null||v<best))best=v;
   if(depth===3)return;
   for(const op of p){try{rec(apply(space,[op]).after,depth+1);}catch{/* invalid edge */}}
  };
  rec(s,0);
  const r=searchRelations(s,g,p,{maxDepth:3,maxAttempts:256});
  assert.equal(r.search.optimalWithinPaletteAndDepth,true);
  assert.equal(r.bestScore,best);
 }
});
