import test from 'node:test';
import assert from 'node:assert/strict';
import {mapSphere} from './closure';
import {shortest} from './engine';
const make=(n:number)=>Array.from({length:n},(_,i)=>({id:'N'+i,position:[i,0,0],state:'PASS'}));
const chain=(n:number)=>({nodes:make(n),edges:Array.from({length:n-1},(_,i)=>({from:'N'+i,to:'N'+(i+1),cost:1}))});
test('AB + BC creates AC and iterates across 8 links',()=>{
 const s=chain(9),r=mapSphere(s);
 assert.equal(r.complete,true);assert.equal(r.rounds.length,3);assert.equal(r.counts.PASS,36);
 const a=[...r.sphere,...r.antisphere].find(x=>x.from==='N0'&&x.to==='N8')!;
 assert.equal(a.cost,8);assert.equal(a.path!.length,9);
 assert.equal(r.applied,false);
});
test('incomplete iteration does not claim optimality',()=>{
 const r=mapSphere(chain(9),{maxRounds:1});assert.equal(r.complete,false);assert.equal(r.optimalWithinSuppliedGraph,false);
});
test('map coordinates exactly satisfy sphere and unique points, pagination',()=>{
 const s=chain(12),p=mapSphere(s),q=mapSphere(s,{offset:64}),t=mapSphere(s,{offset:128});
 const all=[p,q,t].flatMap(x=>[...x.sphere,...x.antisphere]);assert.equal(all.length,132);
 assert.equal(new Set(all.map(x=>JSON.stringify(x.point))).size,132);
 for(const x of all)assert.equal(x.point.numerators.reduce((a,b)=>a+b*b,0),x.point.denominator**2);
 assert.equal(t.nextOffset,null);
});
test('blocked nodes remain excluded; no invented route',()=>{
 const s=chain(4);s.nodes[1].state='UNKNOWN';s.nodes[2].state='CONFLICT';
 const r=mapSphere(s);assert.equal(r.counts.PASS,0);assert.ok(r.counts.CONFLICT>0);assert.ok(r.counts.UNKNOWN>0);
});
test('compare all pair costs against original Dijkstra on 256 graphs',()=>{
 const nodes=make(4),edges=[{from:'N0',to:'N1',cost:2},{from:'N1',to:'N2',cost:3},{from:'N2',to:'N3',cost:1},{from:'N0',to:'N3',cost:9},{from:'N2',to:'N1',cost:2},{from:'N3',to:'N0',cost:3},{from:'N1',to:'N3',cost:3},{from:'N0',to:'N2',cost:4}];
 for(let mask=0;mask<256;mask++){
  const s={nodes,edges:edges.filter((_,k)=>mask&(1<<k))},r=mapSphere(s);
  assert.equal(r.complete,true);
  for(const x of [...r.sphere,...r.antisphere])assert.equal(x.cost,shortest(s,x.from,x.to)?.cost??null);
 }
});
test('reject invalid limits and inputs',()=>{
 assert.throws(()=>mapSphere(chain(3),{maxRounds:9}));assert.throws(()=>mapSphere(chain(3),{limit:65}));
 assert.throws(()=>mapSphere(chain(3),{offset:-1}));
});
