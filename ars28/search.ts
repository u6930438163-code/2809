import {apply,digestSpace,parseGoal,parseOperation,rollback,score,validateSpace,type Operation,type Space,type Transaction} from './engine';

/**
 * ARS28 v2: finite composition search over a supplied palette of safe graph
 * transformations. Every transition is executed through the original engine.
 * Breadth-first traversal retains non-improving intermediate states.
 * A visited canonical graph reached at depth d never needs to be revisited
 * at depth >=d: future available operations and objective depend only on state.
 * Exact graph key also avoids relying on hash collision resistance for pruning.
 */
export const SEARCH_LIMITS=Object.freeze({palette:12,depth:4,attempts:512,workUnits:300_000,traceEntries:128});
interface SearchNode{space:Space;ops:Operation[]}
const ordered=(a:Operation,b:Operation)=>JSON.stringify(a)<JSON.stringify(b)?-1:JSON.stringify(a)>JSON.stringify(b)?1:0;
const better=(a:number|null,b:number|null)=>a!==null&&(b===null||a<b);
function bound(x:unknown,min:number,max:number,name:string):number{
 if(typeof x!=='number'||!Number.isSafeInteger(x)||x<min||x>max)throw Error(name);
 return x;
}
export function searchRelations(raw:unknown,goalRaw:unknown,paletteRaw:unknown,options:{maxDepth?:number;maxAttempts?:number}={}){
 const before=validateSpace(raw),goal=parseGoal(goalRaw);
 if(!Array.isArray(paletteRaw)||paletteRaw.length<1||paletteRaw.length>SEARCH_LIMITS.palette)throw Error('PALETTE_LIMIT');
 if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(x=>x!=='maxDepth'&&x!=='maxAttempts'))throw Error('INVALID_SEARCH_OPTIONS');
 const maxDepth=bound(options.maxDepth??3,1,SEARCH_LIMITS.depth,'DEPTH_LIMIT');
 const requested=bound(options.maxAttempts??256,1,SEARCH_LIMITS.attempts,'ATTEMPT_LIMIT');
 // Deduplicate equivalent operations, deterministic canonical order.
 const normalized=paletteRaw.map(parseOperation).sort(ordered);
 const palette=normalized.filter((x,i)=>i===0||JSON.stringify(x)!==JSON.stringify(normalized[i-1]));
 const maxWorkPerAttempt=before.nodes.length+before.edges.length+maxDepth+1;
 const budget=Math.min(requested,Math.max(1,Math.floor(SEARCH_LIMITS.workUnits/maxWorkPerAttempt)));
 const symbolicSequences=Array.from({length:maxDepth},(_,i)=>palette.length**(i+1)).reduce((a,b)=>a+b,0);
 const startScore=score(before,goal);let bestScore=startScore,bestOps:Operation[]|null=null;
 const queue:SearchNode[]=[{space:before,ops:[]}];
 const visited=new Set<string>([JSON.stringify(before)]);
 let attempts=0,invalid=0,duplicates=0,nonImproving=0,improving=0,unscorable=0,exhausted=false;
 const evidence:Array<{depth:number;op:Operation;state:'PASS'|'FAIL'|'UNKNOWN';reason:string;score?:number|null;digest?:string}>=[];
 const record=(e:(typeof evidence)[number])=>{if(evidence.length<SEARCH_LIMITS.traceEntries)evidence.push(e);};
 // A cap on attempted edges also caps memory, trace and runtime. It is not a
 // global provider quota; no external calls are made.
 outer:for(let head=0;head<queue.length;head++){
  const n=queue[head];if(n.ops.length>=maxDepth)continue;
  for(const op of palette){
   if(attempts>=budget){exhausted=true;break outer;}
   attempts++;
   const depth=n.ops.length+1;
   let t:Transaction;
   try{t=apply(n.space,[op]);}catch{
     invalid++;record({depth,op,state:'FAIL',reason:'INVALID_TRANSITION'});continue;
   }
   const key=JSON.stringify(t.after);
   if(visited.has(key)){duplicates++;record({depth,op,state:'UNKNOWN',reason:'EQUIVALENT_STATE_ALREADY_REACHED',digest:t.afterSha256});continue;}
   visited.add(key);
   const ops=[...n.ops,op];
   let value:number|null;
   try{value=score(t.after,goal);}catch{
     // An unscorable intermediate may still become scorable at a later step.
     // Keep the valid state but do not claim a proven optimum for unscorable states.
     value=null;
     invalid++;unscorable++;
     record({depth,op,state:'UNKNOWN',reason:'OBJECTIVE_OUT_OF_RANGE',digest:t.afterSha256});
     queue.push({space:t.after,ops});continue;
   }
   const improves=better(value,startScore);
   if(improves)improving++;else nonImproving++;
   record({depth,op,state:improves?'PASS':'FAIL',reason:improves?'EXACT_OBJECTIVE_IMPROVEMENT':'NO_IMMEDIATE_GAIN',score:value,digest:t.afterSha256});
   if(better(value,bestScore)){bestScore=value;bestOps=ops;}
   queue.push({space:t.after,ops});
  }
 }
 const proposal=bestOps?apply(before,bestOps):null;
 if(proposal && (score(proposal.after,goal)!==bestScore||digestSpace(rollback(proposal,proposal.after))!==digestSpace(before)))throw Error('WINNER_REPLAY_MISMATCH');
 const complete=!exhausted;
 return {scope:'ABSTRACT_DIGITAL_SPACE',engine:'ARS28-v2',algorithm:'BOUNDED_EXACT_BFS_WITH_STATE_DEDUP',
  outcome:proposal?'PROPOSAL_READY':'NO_PROVEN_GAIN',applied:false,baseline:startScore,bestScore,proposal,
  search:{maxDepth,requestedAttempts:requested,effectiveAttempts:budget,attempted:attempts,uniqueStates:visited.size,invalid,duplicates,nonImproving,improving,unscorable,
   theoreticalSequences:symbolicSequences,searchComplete:complete,optimalWithinPaletteAndDepth:complete&&unscorable===0,
   budgetExhausted:exhausted,traceRetained:evidence.length,traceOmitted:attempts-evidence.length},
  sphere:evidence.filter(x=>x.state==='PASS'),
  antisphere:evidence.filter(x=>x.state!=='PASS')
 };
}
