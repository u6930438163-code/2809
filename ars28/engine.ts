import {createHash} from 'node:crypto';

/** ARS28: bounded digital relation-space manipulation. No network, shell,
 * provider invocation, authorization change, or physical-space operation.
 * Labels and states describe provided abstract graph data, not live telemetry. */
export type Evidence='PASS'|'FAIL'|'UNKNOWN'|'CONFLICT';
export type Vec=[number,number,number];
export type Node={id:string;position:Vec;state:Evidence};
export type Edge={from:string;to:string;cost:number};
export type Space={nodes:Node[];edges:Edge[]};
export type Operation=
  |{op:'translate';by:Vec}
  |{op:'rotate';axis:'x'|'y'|'z';quarterTurns:number}
  |{op:'scale';factor:number}
  |{op:'link';from:string;to:string;cost:number}
  |{op:'unlink';from:string;to:string};
export type Goal={kind:'route';from:string;to:string}|{kind:'compactness'};
const MAX_NODES=128,MAX_EDGES=1024,MAX_OPS=32,MAX_CANDIDATES=64,BOUND=1_000_000;
const STATES=new Set(['PASS','FAIL','UNKNOWN','CONFLICT']);
function requireThat(v:unknown,msg:string):asserts v {if(!v)throw Error(msg)}
function record(x:unknown,keys:string[]):Record<string,unknown>{
  requireThat(x!==null && typeof x==='object'&&!Array.isArray(x),'INVALID_OBJECT');
  const r=x as Record<string,unknown>;
  requireThat(Object.keys(r).length===keys.length&&keys.every(k=>Object.hasOwn(r,k)),'INVALID_FIELDS');
  return r;
}
function int(x:unknown,min:number,max:number):number{
  requireThat(typeof x==='number'&&Number.isSafeInteger(x)&&x>=min&&x<=max,'INVALID_INTEGER');return Object.is(x,-0)?0:x;
}
function id(x:unknown):string{requireThat(typeof x==='string'&&/^[A-Za-z0-9_-]{1,48}$/.test(x),'INVALID_ID');return x;}
function vec(x:unknown):Vec{requireThat(Array.isArray(x)&&x.length===3,'INVALID_VECTOR');return x.map(v=>int(v,-BOUND,BOUND)) as Vec;}
const order=(a:string,b:string)=>a<b?-1:a>b?1:0;
const key=(a:string,b:string)=>a+'>'+b;
export function validateSpace(raw:unknown):Space{
 const x=record(raw,['nodes','edges']);
 requireThat(Array.isArray(x.nodes)&&x.nodes.length>0&&x.nodes.length<=MAX_NODES,'NODE_LIMIT');
 requireThat(Array.isArray(x.edges)&&x.edges.length<=MAX_EDGES,'EDGE_LIMIT');
 const ids=new Set<string>(),pairs=new Set<string>();
 const nodes=x.nodes.map(v=>{
   const n=record(v,['id','position','state']);const k=id(n.id);
   requireThat(!ids.has(k),'DUPLICATE_NODE');ids.add(k);
   requireThat(typeof n.state==='string'&&STATES.has(n.state),'INVALID_STATE');
   return {id:k,position:vec(n.position),state:n.state as Evidence};
 }).sort((a,b)=>order(a.id,b.id));
 const edges=x.edges.map(v=>{
   const e=record(v,['from','to','cost']);const a=id(e.from),b=id(e.to),k=key(a,b);
   requireThat(ids.has(a)&&ids.has(b)&&a!==b&&!pairs.has(k),'INVALID_EDGE');pairs.add(k);
   return {from:a,to:b,cost:int(e.cost,1,BOUND)};
 }).sort((a,b)=>order(key(a.from,a.to),key(b.from,b.to)));
 return {nodes,edges};
}
export function digestSpace(raw:unknown):string{return createHash('sha256').update(JSON.stringify(validateSpace(raw))).digest('hex')}
export function sphere(raw:unknown){
 const s=validateSpace(raw);
 return {scope:'ABSTRACT_DIGITAL_SPACE',sphere:s.nodes.filter(n=>n.state==='PASS').map(n=>n.id),antisphere:s.nodes.filter(n=>n.state!=='PASS').map(n=>({id:n.id,state:n.state})),
   nodes:s.nodes.length,edges:s.edges.length};
}
export function parseOperation(raw:unknown):Operation{
 requireThat(raw!==null&&typeof raw==='object'&&!Array.isArray(raw),'INVALID_OPERATION');
 const a=raw as Record<string,unknown>;
 switch(a.op){
  case 'translate':record(a,['op','by']);return {op:'translate',by:vec(a.by)};
  case 'rotate':record(a,['op','axis','quarterTurns']);requireThat(a.axis==='x'||a.axis==='y'||a.axis==='z','INVALID_AXIS');return {op:'rotate',axis:a.axis,quarterTurns:int(a.quarterTurns,-4,4)};
  case 'scale':record(a,['op','factor']);return {op:'scale',factor:int(a.factor,1,10)};
  case 'link':record(a,['op','from','to','cost']);return {op:'link',from:id(a.from),to:id(a.to),cost:int(a.cost,1,BOUND)};
  case 'unlink':record(a,['op','from','to']);return {op:'unlink',from:id(a.from),to:id(a.to)};
  default:throw Error('UNSUPPORTED_OPERATION');
 }
}
export function parseGoal(raw:unknown):Goal{
 requireThat(raw!==null&&typeof raw==='object'&&!Array.isArray(raw),'INVALID_GOAL');
 const a=raw as Record<string,unknown>;
 if(a.kind==='compactness'){record(a,['kind']);return {kind:'compactness'};}
 if(a.kind==='route'){record(a,['kind','from','to']);return {kind:'route',from:id(a.from),to:id(a.to)};}
 throw Error('UNSUPPORTED_GOAL');
}
function rotate(p:Vec,axis:'x'|'y'|'z',turns:number):Vec{
 let [x,y,z]=p;
 for(let i=0;i<((turns%4)+4)%4;i++){
   if(axis==='x')[y,z]=[-z,y];
   else if(axis==='y')[x,z]=[z,-x];
   else [x,y]=[-y,x];
 }
 return vec([x,y,z]);
}
export type Transaction={scope:'ABSTRACT_DIGITAL_SPACE';before:Space;after:Space;beforeSha256:string;afterSha256:string;operations:Operation[]};
/** Immutable verified transaction. Changes only caller-provided graph data.
 * PASS/UNKNOWN/FAIL/CONFLICT are never modified by geometry or graph topology. */
export function apply(raw:unknown,rawOps:unknown):Transaction{
 const before=validateSpace(raw);let after=validateSpace(before);
 requireThat(Array.isArray(rawOps)&&rawOps.length>0&&rawOps.length<=MAX_OPS,'OPERATION_LIMIT');
 const operations=rawOps.map(parseOperation);
 for(const a of operations){
  if(a.op==='link'||a.op==='unlink'){
   const existing=after.edges.find(e=>e.from===a.from&&e.to===a.to);
   requireThat(a.op==='link'?!existing:!!existing,'EDGE_PRECONDITION_FAILED');
   if(a.op==='link')after.edges.push({from:a.from,to:a.to,cost:a.cost});
   else after.edges=after.edges.filter(e=>!(e.from===a.from&&e.to===a.to));
  } else {
   after.nodes=after.nodes.map(n=>{
    const p=n.position;
    const position=a.op==='translate'?vec(p.map((v,i)=>v+a.by[i])):a.op==='scale'?vec(p.map(v=>v*a.factor)):rotate(p,a.axis,a.quarterTurns);
    return {...n,position};
   });
  }
  after=validateSpace(after);
 }
 requireThat(JSON.stringify(before.nodes.map(n=>[n.id,n.state]))===JSON.stringify(after.nodes.map(n=>[n.id,n.state])),'EVIDENCE_CHANGED');
 return {scope:'ABSTRACT_DIGITAL_SPACE',before,after,beforeSha256:digestSpace(before),afterSha256:digestSpace(after),operations};
}
export function rollback(tx:Transaction,current:unknown):Space{
 requireThat(tx.scope==='ABSTRACT_DIGITAL_SPACE'&&digestSpace(current)===tx.afterSha256&&digestSpace(tx.before)===tx.beforeSha256,'ROLLBACK_MISMATCH');
 const replay=apply(tx.before,tx.operations);
 requireThat(replay.afterSha256===tx.afterSha256&&digestSpace(tx.after)===tx.afterSha256,'ROLLBACK_REPLAY_MISMATCH');
 return validateSpace(tx.before);
}
export function shortest(raw:unknown,from:string,to:string):{cost:number;path:string[]}|null{
 const s=validateSpace(raw);const pass=new Set(s.nodes.filter(n=>n.state==='PASS').map(n=>n.id));
 requireThat(s.nodes.some(n=>n.id===from)&&s.nodes.some(n=>n.id===to),'UNKNOWN_ENDPOINT');
 if(!pass.has(from)||!pass.has(to))return null;
 const best=new Map<string,{cost:number;path:string[]}>([[from,{cost:0,path:[from]}]]);const open=new Set(pass);
 while(open.size){
  const u=[...open].filter(k=>best.has(k)).sort((a,b)=>best.get(a)!.cost-best.get(b)!.cost||order(best.get(a)!.path.join('>'),best.get(b)!.path.join('>')))[0];
  if(u===undefined)break;open.delete(u);const curr=best.get(u)!;if(u===to)return curr;
  for(const e of s.edges){if(e.from!==u||!open.has(e.to))continue;
    const p={cost:curr.cost+e.cost,path:[...curr.path,e.to]};const old=best.get(e.to);
    if(!old||p.cost<old.cost||(p.cost===old.cost&&order(p.path.join('>'),old.path.join('>'))<0))best.set(e.to,p);
  }
 }
 return null;
}
export function score(raw:unknown,goalRaw:unknown):number|null{
 const s=validateSpace(raw),g=parseGoal(goalRaw);
 if(g.kind==='route')return shortest(s,g.from,g.to)?.cost??null;
 // Exact compactness over all unordered pairs: squared Euclidean distances;
 // translation/rotation invariant; no floating point drift.
 let v=0;
 for(let i=0;i<s.nodes.length;i++)for(let j=i+1;j<s.nodes.length;j++)for(let k=0;k<3;k++){
   const d=s.nodes[i].position[k]-s.nodes[j].position[k];v+=d*d;
 }
 // Bound can exceed JS safe integer for extreme large sets; refuse, do not round.
 requireThat(Number.isSafeInteger(v),'SCORE_OVERFLOW');return v;
}
/** Search explicit candidate operations only: no arbitrary model output is run,
 * no action occurs outside data, and no deployment occurs. */
export function optimize(raw:unknown,goalRaw:unknown,candidates:unknown){
 const before=validateSpace(raw),goal=parseGoal(goalRaw),baseline=score(before,goal);
 requireThat(Array.isArray(candidates)&&candidates.length<=MAX_CANDIDATES,'CANDIDATE_LIMIT');
 let best:Transaction|null=null,bestScore=baseline;const trials=[];
 for(let i=0;i<candidates.length;i++){
  try{
   const t=apply(before,candidates[i]),s=score(t.after,goal);
   const improves=s!==null&&(baseline===null||s<baseline);
   const recovered=rollback(t,t.after);
   requireThat(digestSpace(recovered)===t.beforeSha256,'ROLLBACK_FAILED');
   trials.push({index:i,score:s,state:improves?'PASS':'FAIL',reason:improves?'EXACT_OBJECTIVE_IMPROVEMENT':'NO_PROVEN_GAIN'});
   if(improves&&(bestScore===null||s<bestScore)){best=t;bestScore=s;}
  }catch{trials.push({index:i,score:null,state:'FAIL',reason:'INVALID_OR_UNVERIFIED_CANDIDATE'});}
 }
 return {scope:'ABSTRACT_DIGITAL_SPACE',baseline,bestScore,outcome:best?'PROPOSAL_READY':'NO_PROVEN_GAIN',applied:false,proposal:best,trials,
  sphere:trials.filter(t=>t.state==='PASS').map(t=>t.index),antisphere:trials.filter(t=>t.state!=='PASS')};
}
/** A compact fixed Polish command grammar. Arbitrary natural language may be
 * translated into the JSON contract by an external model, but must be validated.
 * Unrecognized commands are not executed, including arbitrary shell code. */
export function interpret(command:unknown):{status:'READY';operations:Operation[]}|{status:'PLAN_REQUIRED'}{
 requireThat(typeof command==='string'&&command.length<=256,'COMMAND_LIMIT');
 let m=command.trim().match(/^przesuń o (-?\d+) (-?\d+) (-?\d+)$/i);
 if(m)return {status:'READY',operations:[parseOperation({op:'translate',by:m.slice(1).map(Number)})]};
 m=command.trim().match(/^obróć wokół ([xyz]) o (-?\d+) stopni$/i);
 if(m&&Number(m[2])%90===0)return {status:'READY',operations:[parseOperation({op:'rotate',axis:m[1].toLowerCase(),quarterTurns:Number(m[2])/90})]};
 m=command.trim().match(/^połącz ([A-Za-z0-9_-]+) -> ([A-Za-z0-9_-]+) koszt (\d+)$/i);
 if(m)return {status:'READY',operations:[parseOperation({op:'link',from:m[1],to:m[2],cost:Number(m[3])})]};
 m=command.trim().match(/^rozłącz ([A-Za-z0-9_-]+) -> ([A-Za-z0-9_-]+)$/i);
 if(m)return {status:'READY',operations:[parseOperation({op:'unlink',from:m[1],to:m[2]})]};
 return {status:'PLAN_REQUIRED'};
}
