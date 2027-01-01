import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {atemporalPoint,exploreSphere} from './atemporal';
import type {Space} from './engine';

// Reproducible, seeded bounded test graphs. Runtime timings are observations,
// never an input to point identity or route selection.
let seed=0x2809a9e5;
function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;}
function graph(n:number,density:number):Space{
 const nodes=Array.from({length:n},(_,i)=>({id:'N'+i,position:[i,0,0] as [number,number,number],state:(i!==0&&i!==n-1&&rand()<0.15?'UNKNOWN':'PASS') as 'PASS'|'UNKNOWN'}));
 const edges:Space['edges']=[];
 for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(i!==j&&rand()<density)edges.push({from:nodes[i].id,to:nodes[j].id,cost:1+Math.floor(rand()*10)});
 return {nodes,edges};
}
function referenceReachable(s:Space,from:string,to:string){
 const pass=new Set(s.nodes.filter(n=>n.state==='PASS').map(n=>n.id));
 const queue=[from],seen=new Set(queue);
 for(let i=0;i<queue.length;i++){
  if(queue[i]===to)return true;
  for(const e of s.edges)if(e.from===queue[i]&&pass.has(e.to)&&!seen.has(e.to)){seen.add(e.to);queue.push(e.to);}
 }
 return false;
}
function validatePath(s:Space,path:string[],cost:number){
 assert.equal(new Set(path).size,path.length);
 assert.ok(path.every(id=>s.nodes.find(n=>n.id===id)?.state==='PASS'));
 assert.equal(path.slice(1).reduce((sum,to,i)=>sum+s.edges.find(e=>e.from===path[i]&&e.to===to)!.cost,0),cost);
}
const totals={validReachable:0,expectedNoRoute:0,verifiedRoutes:0,falsePositive:0,falseNegative:0,held:0,batches:0,maxBatchSteps:0,resumedGraphs:0};
const t0=performance.now();
for(let i=0;i<1000;i++){
 const n=12,density=[0.06,0.12,0.22,0.45][i%4];
 const s=graph(n,density),from='N0',to='N11',expected=referenceReachable(s,from,to);
 if(expected)totals.validReachable++;else totals.expectedNoRoute++;
 let cursor:unknown=undefined,found=false,settled=false,calls=0;
 for(;calls<256;calls++){
  const r=exploreSphere({space:s,from,to,batch:16,limit:1,scopeComplete:true,...(cursor?{cursor}:{})});
  totals.batches++;totals.maxBatchSteps=Math.max(totals.maxBatchSteps,r.expanded);
  assert.ok(r.expanded<=16);
  if(r.routes.length){
   const route=r.routes[0];validatePath(s,route.path,route.cost);
   assert.equal(route.path[0],from);assert.equal(route.path.at(-1),to);
   found=true;settled=true;break;
  }
  cursor=r.cursor;if(!cursor){settled=true;break;}
 }
 if(calls>0)totals.resumedGraphs++;
 if(!settled)totals.held++;
 else if(found){totals.verifiedRoutes++;if(!expected)totals.falsePositive++;}
 else if(expected)totals.falseNegative++;
}
const elapsedMs=performance.now()-t0;
assert.equal(totals.falsePositive,0);assert.equal(totals.falseNegative,0);
const chain:Space={nodes:Array.from({length:128},(_,i)=>({id:'N'+i,position:[i,0,0],state:'PASS'})),edges:Array.from({length:127},(_,i)=>({from:'N'+i,to:'N'+(i+1),cost:1}))};
let cursor:unknown=undefined,chainCalls=0,chainRoute:null|{path:string[];cost:number}=null;
while(chainCalls<300){
 const r=exploreSphere({space:chain,from:'N0',to:'N127',batch:1,limit:1,scopeComplete:true,...(cursor?{cursor}:{})});
 chainCalls++;if(r.routes.length){chainRoute=r.routes[0];break;}cursor=r.cursor;if(!cursor)break;
}
assert.ok(chainRoute);assert.equal(chainRoute.path.length,128);assert.equal(chainRoute.cost,127);
const missing:Space={nodes:chain.nodes.slice(0,3),edges:[{from:'N0',to:'N1',cost:1}]};
const before=exploreSphere({space:missing,from:'N0',to:'N2'});
const after=exploreSphere({space:{...missing,edges:[...missing.edges,{from:'N1',to:'N2',cost:1}]},from:'N0',to:'N2'});
assert.equal(before.status,'HOLD_EXPAND_SPHERE');assert.equal(after.status,'FOUND_WITHIN_GRAPH');
const zero=atemporalPoint({events:['A','B','C','D']});
console.log(JSON.stringify({scope:'ABSTRACT_DIGITAL_GRAPHS',seed:'0x2809a9e5',cases:1000,totals,elapsedMs,
 chain:{nodes:128,batch:1,calls:chainCalls,edges:chainRoute.cost},
 graphExpansion:{before:before.status,after:after.status,route:after.routes[0]},
 ambiguousHistories:zero.possibleHistories,originalOrderRecoverable:zero.originalOrderRecoverable,
 universalSuccessClaim:false,externalActions:false},null,2));
