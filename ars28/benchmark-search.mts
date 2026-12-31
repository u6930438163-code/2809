import {performance} from 'node:perf_hooks';
import {searchRelations} from './search';
import {apply,score} from './engine';
const palette=[{op:'link',from:'A',to:'B',cost:2},{op:'link',from:'B',to:'C',cost:3},{op:'rotate',axis:'z',quarterTurns:1},{op:'rotate',axis:'z',quarterTurns:-1}];
const goal={kind:'route',from:'A',to:'C'};
function fixture(n:number){return {nodes:['A','B','C',...Array.from({length:n-3},(_,i)=>'N'+i)].map((id,i)=>({id,position:[i,i+1,0],state:'PASS'})),edges:[]};}
function exhaustive(space:unknown){
 let best=score(space,goal),attempted=0;
 function rec(s:unknown,d:number){
  if(d===4)return;
  for(const op of palette){attempted++;try{
    const t=apply(s,[op]);const v=score(t.after,goal);
    if(v!==null&&(best===null||v<best))best=v;
    rec(t.after,d+1);
  }catch{/* invalid transitions are not valid branches */}}
 }
 rec(space,0);return {best,attempted};
}
const results=[];
for(const n of [4,16,64]){
 const space=fixture(n);const e=exhaustive(space);const s=searchRelations(space,goal,palette,{maxDepth:4,maxAttempts:512});
 if(s.bestScore!==e.best||!s.search.optimalWithinPaletteAndDepth)throw Error('wrong optimum');
 const t:number[][]=[];
 for(let i=0;i<11;i++){
  const row=[0,0];for(const k of i%2?[1,0]:[0,1]){
   const start=performance.now();if(k===0)exhaustive(space);else searchRelations(space,goal,palette,{maxDepth:4,maxAttempts:512});row[k]=performance.now()-start;
  }t.push(row);
 }
 const med=(x:number[])=>[...x].sort((a,b)=>a-b)[5];
 const a=med(t.map(x=>x[0])),b=med(t.map(x=>x[1]));
 results.push({nodes:n,baselineTransitions:e.attempted,ars28Transitions:s.search.attempted,uniqueStates:s.search.uniqueStates,best:e.best,baselineMedianMs:a,ars28MedianMs:b,speedup:a/b,pairedMs:t});
}
console.log(JSON.stringify({scope:'LOCAL_SYNTHETIC_GRAPH_BENCHMARK',results},null,2));
