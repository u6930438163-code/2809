import {digestSpace,validateSpace} from './engine';

/**
 * ARS28 spherical relation closure. Each verified directed relation is a point.
 * AB and BC can produce AC only through a real matching endpoint B.
 * Synchronous min-plus composition doubles the supported path length each round.
 * Positive integer weights guarantee a shortest simple path of <= n-1 edges.
 * The sphere is an exact rational visualization, not a physical-space claim.
 */
export const CLOSURE_LIMITS=Object.freeze({rounds:8,pageSize:64});
type Relation={cost:number;path:string[]};
function integer(x:unknown,min:number,max:number):number{
 if(typeof x!=='number'||!Number.isSafeInteger(x)||x<min||x>max)throw Error('CLOSURE_LIMIT');
 return x;
}
function point(i:number,j:number,n:number){
 // Inverse stereographic projection of (i/(n+1), j/(n+1)).
 // The integer numerators satisfy x²+y²+z²=d² exactly.
 const a=i+1,b=j+1,q=n+1,d=q*q+a*a+b*b;
 return {numerators:[2*a*q,2*b*q,a*a+b*b-q*q],denominator:d};
}
export function mapSphere(raw:unknown,options:{maxRounds?:number;offset?:number;limit?:number}={}){
 const s=validateSpace(raw);
 if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>!['maxRounds','offset','limit'].includes(k)))throw Error('INVALID_OPTIONS');
 const maxRounds=integer(options.maxRounds??8,1,CLOSURE_LIMITS.rounds),offset=integer(options.offset??0,0,128*127),limit=integer(options.limit??64,1,CLOSURE_LIMITS.pageSize);
 const n=s.nodes.length, ids=s.nodes.map(x=>x.id),indices=new Map(ids.map((id,i)=>[id,i]));
 const m=Array.from({length:n},()=>Array<Relation|null>(n).fill(null));
 const pass=s.nodes.map(x=>x.state==='PASS');
 const edgeCosts=new Map(s.edges.map(e=>[e.from+'>'+e.to,e.cost]));
 for(const e of s.edges){const i=indices.get(e.from)!,j=indices.get(e.to)!;if(pass[i]&&pass[j])m[i][j]={cost:e.cost,path:[e.from,e.to]};}
 let matrix=m,complete=false,attemptedPairs=0;
 const rounds:Array<{round:number;newPoints:number;improvedPoints:number;candidatePairs:number;maxPathEdges:number}>=[];
 const p=pass.filter(Boolean).length;
 for(let r=1;r<=maxRounds;r++){
  const next=matrix.map(row=>row.slice());let added=0,improved=0,pairs=0;
  for(let i=0;i<n;i++)for(let k=0;k<n;k++){
   const a=matrix[i][k];if(!a)continue;
   for(let j=0;j<n;j++){
    const b=matrix[k][j];if(!b||i===j)continue;
    pairs++;
    const cost=a.cost+b.cost,old=next[i][j];
    if(old&&cost>=old.cost)continue;
    const path=[...a.path,...b.path.slice(1)];
    // A real shortest path never needs a positive-cost cycle.
    if(new Set(path).size!==path.length)continue;
    if(old)improved++;else added++;
    next[i][j]={cost,path};
   }
  }
  matrix=next;attemptedPairs+=pairs;
  const maxPathEdges=2**r;
  rounds.push({round:r,newPoints:added,improvedPoints:improved,candidatePairs:pairs,maxPathEdges});
  if(added+improved===0||maxPathEdges>=p-1){complete=true;break;}
 }
 const mapped:Array<{from:string;to:string;point:ReturnType<typeof point>;state:'PASS'|'FAIL'|'UNKNOWN'|'CONFLICT';reason:string;cost:number|null;path:string[]|null;ordinal:number}>=[];const counts={PASS:0,FAIL:0,UNKNOWN:0,CONFLICT:0,noRouteWithinGraph:0};
 for(let i=0;i<n;i++)for(let j=0;j<n;j++){
  if(i===j)continue;
  const relation=matrix[i][j],a=s.nodes[i].state,b=s.nodes[j].state;
  let state:'PASS'|'FAIL'|'UNKNOWN'|'CONFLICT'='UNKNOWN',reason='UNEXPLORED_OR_UNREACHABLE';
  if(relation){
   const sum=relation.path.slice(1).reduce((total,x,k)=>total+(edgeCosts.get(relation.path[k]+'>'+x)??NaN),0);
   if(sum!==relation.cost||relation.path[0]!==ids[i]||relation.path.at(-1)!==ids[j]||relation.path.some(id=>!pass[indices.get(id)!]))throw Error('PROOF_REPLAY_FAILED');
   state='PASS';reason='VERIFIED_ORIGINAL_EDGE_CHAIN';
  }else if(a==='CONFLICT'||b==='CONFLICT'){state='CONFLICT';reason='CONFLICTING_ENDPOINT';}
  else if(a==='FAIL'||b==='FAIL'){state='FAIL';reason='FAILED_ENDPOINT';}
  else if(a==='UNKNOWN'||b==='UNKNOWN'){reason='UNKNOWN_ENDPOINT';}
  else if(complete){counts.noRouteWithinGraph++;reason='NO_ROUTE_WITHIN_SUPPLIED_GRAPH';}
  counts[state]++;
  const ordinal=mapped.length;
  mapped.push({from:ids[i],to:ids[j],point:point(i,j,n),state,reason,
    cost:relation?.cost??null,path:relation?.path??null,ordinal});
 }
 const page=mapped.slice(offset,offset+limit);
 return {engine:'ARS28-v2',algorithm:'RECURSIVE_SPHERE_PAIR_CLOSURE',scope:'ABSTRACT_DIGITAL_SPACE',applied:false,sourceSHA256:digestSpace(s),
  complete,optimalWithinSuppliedGraph:complete,attemptedPairs,rounds,counts,totalPoints:mapped.length,
  nextOffset:offset+limit<mapped.length?offset+limit:null,
  sphere:page.filter(x=>x.state==='PASS'),antisphere:page.filter(x=>x.state!=='PASS'),
  expansion:'OPEN_ENDED_WITH_NEW_VALIDATED_INPUT; FINITE_GRAPH_CLOSURE_NOT_INFINITE_EXECUTION'};
}
