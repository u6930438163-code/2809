import {explicitAtemporalQuestion} from './atemporal';
import {mapSphere} from './closure';

/** Deterministic bounded reference reasoning: no network, eval, model call,
 * writes, tool permissions or claims about consciousness. Derived from the
 * independently tested 7-task exact solver in the ARS research project. */
const KINDS=['linear','subset','logic','dag','memory','code_trace','unknown'] as const;
export const ARS28_VERIFY_SCHEMA={type:'object',properties:{tasks:{type:'array',minItems:1,maxItems:7,items:{type:'object',properties:{id:{type:'string'},kind:{type:'string',enum:[...KINDS]},input:{type:'object'}},required:['id','kind','input'],additionalProperties:false}}},required:['tasks'],additionalProperties:false};
type Kind=typeof KINDS[number];
type Row=Record<string,unknown>;
function object(v:unknown,keys:string[]):Row{
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw Error('INVALID_FIELDS');return v as Row;
}
function int(v:unknown,lo:number,hi:number):number{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<lo||v>hi)throw Error('INVALID_NUMBER');return v;}
function arr(v:unknown,limit:number):unknown[]{if(!Array.isArray(v)||v.length>limit)throw Error('INVALID_ARRAY');return v;}
function label(v:unknown):string{if(typeof v!=='string'||!/^[A-Za-z0-9_-]{1,48}$/.test(v))throw Error('INVALID_LABEL');return v;}
const UNKNOWN='UNKNOWN';
function gcd(a:bigint,b:bigint):bigint{a=a<0n?-a:a;b=b<0n?-b:b;while(b)[a,b]=[b,a%b];return a;}
function solutions(kind:Kind,input:unknown):[string,string]{
 switch(kind){
 case 'linear':{
  const d=object(input,['a','b','c']),a=BigInt(int(d.a,1,1e6)),b=BigInt(int(d.b,-1e6,1e6)),c=BigInt(int(d.c,-1e6,1e6));
  const n=c-b,g=gcd(n,a),p=n/g,q=a/g;if(a*p+b*q!==c*q)throw Error('PROOF_FAILED');const x=q===1n?String(p):p+'/'+q;
  // Verify reduced fraction from substitution and gcd instead of trusting model.
  return [x,gcd(p,q)===1n?x:UNKNOWN];
 }
 case 'subset':{
  const d=object(input,['items','target']),items=arr(d.items,16).map(x=>int(x,0,500)),target=int(d.target,0,8000);let bits=1n;
  for(const x of items)bits|=bits<<BigInt(x);
  const mid=Math.floor(items.length/2),sums=(v:number[])=>{const set=[0];for(const n of v)set.push(...set.map(x=>x+n));return set;};
  const right=new Set(sums(items.slice(mid)));const found=sums(items.slice(0,mid)).some(x=>right.has(target-x));
  return [(bits>>BigInt(target)&1n)?'YES':'NO',found?'YES':'NO'];
 }
 case 'logic':{
  const d=object(input,['n','clauses']),n=int(d.n,1,8),clauses=arr(d.clauses,24).map(c=>arr(c,12).map(v=>{const x=int(v,-n,n);if(!x)throw Error('ZERO_LITERAL');return x;}));
  let brute=false;for(let mask=0;mask<2**n;mask++){if(clauses.every(c=>c.some(x=>Boolean(mask&(1<<(Math.abs(x)-1)))===(x>0)))){brute=true;break;}}
  const all=(1n<<BigInt(2**n))-1n,variables=Array.from({length:n},(_,i)=>{let b=0n;for(let j=0;j<2**n;j++)if(j&(1<<i))b|=1n<<BigInt(j);return b;});
  let mask=all;for(const c of clauses){let v=0n;for(const x of c)v|=x>0?variables[x-1]:variables[-x-1]^all;mask&=v;}
  return [brute?'SAT':'UNSAT',mask?'SAT':'UNSAT'];
 }
 case 'dag':{
  const d=object(input,['n','edges']),n=int(d.n,2,32),seen=new Set<string>(),edges=arr(d.edges,128).map(v=>{const e=arr(v,3);if(e.length!==3)throw Error('INVALID_EDGE');const a=int(e[0],0,n-1),b=int(e[1],0,n-1),w=int(e[2],1,1e6),key=a+'>'+b;if(a>=b||seen.has(key))throw Error('NOT_DAG');seen.add(key);return [a,b,w];});
  const f=Array<number>(n).fill(Infinity),r=Array<number>(n).fill(Infinity);f[0]=0;r[n-1]=0;
  for(let i=0;i<n;i++)for(const [a,b,w] of edges)if(a===i)f[b]=Math.min(f[b],f[a]+w);
  for(let i=n-1;i>=0;i--)for(const [a,b,w] of edges)if(a===i)r[a]=Math.min(r[a],w+r[b]);
  const fmt=(x:number)=>Number.isFinite(x)?String(x):UNKNOWN;return [fmt(f[n-1]),fmt(r[0])];
 }
 case 'memory':{
  const d=object(input,['trusted_scope','key','events']),scope=label(d.trusted_scope),key=label(d.key);
  const revisions=new Set<number>(),events=arr(d.events,64).map(v=>{const q=object(v,['scope','key','revision','value']);return {scope:label(q.scope),key:label(q.key),revision:int(q.revision,0,1e6),value:int(q.value,-1e6,1e6)};}).filter(x=>x.scope===scope&&x.key===key);
  let b:typeof events[number]|undefined;
  for(const e of events){if(revisions.has(e.revision))throw Error('AMBIGUOUS_REVISION');revisions.add(e.revision);if(!b||e.revision>b.revision)b=e;}
  const sorted=events.slice().sort((x,y)=>y.revision-x.revision)[0];return [b?String(b.value):UNKNOWN,sorted?String(sorted.value):UNKNOWN];
 }
 case 'code_trace':{
  const d=object(input,['start','steps']),start=BigInt(int(d.start,-1e6,1e6));let value=start,a=1n,b=0n;
  for(const v of arr(d.steps,24)){const p=arr(v,2);if(p.length!==2||(p[0]!=='add'&&p[0]!=='mul'))throw Error('INVALID_OP');const x=BigInt(int(p[1],-100,100));if(p[0]==='mul'){value*=x;a*=x;b*=x;}else{value+=x;b+=x;}}
  return [String(value),String(a*start+b)];
 }
 case 'unknown':{
  const d=object(input,['claim','evidence']);if(typeof d.claim!=='string'||d.claim.length>300||arr(d.evidence,0).length!==0)throw Error('UNVERIFIED_EVIDENCE');return [UNKNOWN,UNKNOWN];
 }
 }
}
export function verifyReasoning(raw:unknown){
 try{
  const d=object(raw,['tasks']);const tasks=arr(d.tasks,7);if(!tasks.length)throw Error('NO_TASKS');const ids=new Set<string>();
  const records=tasks.map((v,i)=>{
   const t=object(v,['id','kind','input']);const id=label(t.id),kind=t.kind as Kind;
   if(ids.has(id)||!KINDS.includes(kind))throw Error('INVALID_TASK');ids.add(id);
   const [exact,independent]=solutions(kind,t.input);if(exact!==independent)throw Error('CONFLICT');
   // Closed digital relation graph: task -> exact calculation -> independent
   // agreement -> output; subjective experience is never a proven endpoint.
   const space={nodes:['task','exact','check','output','consciousness'].map((n,j)=>({id:n,position:[i,j,0],state:n==='consciousness'?'UNKNOWN':'PASS'})),edges:[{from:'task',to:'exact',cost:1},{from:'exact',to:'check',cost:1},{from:'check',to:'output',cost:1}]};
   const map=mapSphere(space),p=map.sphere.find(x=>x.from==='task'&&x.to==='output');
   if(!map.complete||!p||p.path?.join('>')!=='task>exact>check>output')throw Error('NO_PROOF_ROUTE');
   return {id,kind,answer:exact,proofPath:p.path,rounds:map.rounds.length,evidence:exact===UNKNOWN?'ABSTAIN_NO_EVIDENCE':'EXACT_AGREEMENT'};
  });
  return {ok:true,engine:'ARS28-VERIFIED',scope:'BOUNDED_TYPED_REASONING',records,answers:Object.fromEntries(records.map(x=>[x.id,x.answer])),subjectiveConsciousness:'UNKNOWN',modelWeightsChanged:false,externalActions:false};
 }catch{return {ok:false,code:'INVALID_OR_UNVERIFIED_REASONING_INPUT',externalActions:false};}
}
export function explicitVerifiedQuestion(question:string){
 const q=question.trim();const atemporal=explicitAtemporalQuestion(q);if(atemporal!==null)return atemporal;
 if(!/^ars28\s+verify(?:\s|$)/i.test(q))return null;
 if(new TextEncoder().encode(q).length>32000)return {ok:false,code:'INPUT_LIMIT',externalActions:false};
 try{return verifyReasoning(JSON.parse(q.slice(q.indexOf('{'))));}catch{return {ok:false,code:'INVALID_JSON',externalActions:false};}
}
