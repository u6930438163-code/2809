import { createHash } from 'node:crypto';

type JsonObject = Record<string, unknown>;
type Declaration = {name:string;annotations:{readOnlyHint:boolean;destructiveHint:boolean;idempotentHint:boolean;openWorldHint:boolean}};
type State = {state:'OK'|'ERROR'|'BLOCKED';value?:unknown;error?:string;durationMs?:number};
type Step = {id:string;tool:string;args:JsonObject;dependsOn:string[]};
export const NODE0_TOOL_NAMES = ['node0_capabilities','node0_run_readonly','node0_sha256'] as const;
// Exact policy: discover the full catalogue but only compose reviewed read-only primitives.
// Future unknown tools are visible in the map and denied until the policy is reviewed.
export const NODE0_COMPOSABLE = new Set([
  'system_diagnostics','linux_terminal_info','files_list','files_read','memory_list','memory_read',
  'tasks_status','github_main_head','ars360_relation','lambda_algebra97','node0_sha256',
]);
export const NODE0_OPERATOR_ALLOWED = new Set([...NODE0_COMPOSABLE,...NODE0_TOOL_NAMES,'python_eval','javascript_eval']);
const unsafe=new Set(['__proto__','prototype','constructor']);
const object=(v:unknown): v is JsonObject => !!v&&typeof v==='object'&&!Array.isArray(v);
const idPattern=/^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const safeKey=(k:unknown):k is string=>typeof k==='string'&&!unsafe.has(k);
function checkTree(v:unknown,depth=0){
  if(depth>10)throw new Error('NODE0: structure too deep');
  if(Array.isArray(v)){if(v.length>100)throw new Error('NODE0: array too large');for(const x of v)checkTree(x,depth+1);}
  else if(object(v)){for(const [k,x] of Object.entries(v)){if(!safeKey(k))throw new Error('NODE0: unsafe property');checkTree(x,depth+1);}}
  else if(typeof v==='number'&&!Number.isFinite(v))throw new Error('NODE0: invalid number');
}
export function node0Hash(text:string){return {ok:true,algorithm:'SHA-256',bytes:Buffer.byteLength(text,'utf8'),sha256:createHash('sha256').update(text,'utf8').digest('hex')};}
function composeAllowed(t:Declaration){
  return NODE0_COMPOSABLE.has(t.name)&&t.annotations.readOnlyHint&&!t.annotations.destructiveHint&&t.annotations.idempotentHint;
}
const stats=(n:number)=>({tools:n,unorderedPairs:n*(n-1)/2,nonemptySubsets:(2n**BigInt(n)-1n).toString()});
export function node0Capabilities(catalog:Declaration[],evidence:ReadonlySet<string>=new Set()){
  catalog=catalog.filter(t=>NODE0_OPERATOR_ALLOWED.has(t.name)&&t.annotations.readOnlyHint);
  const permitted=catalog.filter(composeAllowed).map(t=>t.name).sort();
  const baseline=catalog.filter(t=>NODE0_COMPOSABLE.has(t.name)&&t.name!=='node0_sha256'&&composeAllowed(t)).length;
  const newTools=NODE0_TOOL_NAMES.filter(n=>catalog.some(t=>t.name===n));
  const readCatalogue=catalog.filter(t=>t.annotations.readOnlyHint);
  const oldCatalogue=readCatalogue.filter(t=>!NODE0_TOOL_NAMES.includes(t.name as typeof NODE0_TOOL_NAMES[number]));
  const universe=catalog.map(t=>t.name);
  const verifiedPairs=permitted.flatMap(from=>permitted.filter(to=>from!==to&&evidence.has(JSON.stringify([from,to]))).map(to=>({from,to})));
  const known=verifiedPairs.length;
  const eligible=permitted.length*(permitted.length-1);
  const hold=eligible-known;
  const excluded=universe.length*(universe.length-1)-eligible;
  return {ok:true,scope:'authenticated read-only MCP catalogue; chat operator permissions still apply',
    before:stats(baseline),after:stats(permitted.length),catalogueBefore:stats(oldCatalogue.length),catalogueAfter:stats(readCatalogue.length),
    antisphere:{universe:'ordered pairs of differing discovered tools',total:universe.length*(universe.length-1),KNOWN:known,HOLD:hold,EXCLUDED:excluded,CONFLICT:0,note:'HOLD is unverified, EXCLUDED means outside composition policy; not mathematical impossibility. KNOWN records at least one successful flow in this process, not all inputs; resets at restart.'},
    verifiedPairs,newTools,composable:permitted,notComposable:catalog.filter(t=>!permitted.includes(t.name)).map(t=>t.name),
    examples:[
      {label:'Host architecture fingerprint',from:'system_diagnostics.architecture',to:'node0_sha256.text',state:'CANDIDATE'},
      {label:'GitHub commit fingerprint',from:'github_main_head.sha',to:'node0_sha256.text',state:'CANDIDATE'},
      {label:'Workspace file fingerprint',from:'files_read.content',to:'node0_sha256.text',state:'CANDIDATE'}
    ],note:'Pairs and subsets are mathematical possibilities. A flow is verified only by a successful node0_run_readonly execution; access is not extended.'};
}
function parsePlan(raw:string,allowed:Set<string>):{steps:Step[];deps:Map<string,Set<string>>}{
  if(Buffer.byteLength(raw)>12_000)throw new Error('NODE0: plan too large');
  const data:unknown=JSON.parse(raw);checkTree(data);
  if(!object(data)||Object.keys(data).some(k=>k!=='steps')||!Array.isArray(data.steps)||data.steps.length<1||data.steps.length>6)throw new Error('NODE0: expected 1–6 steps');
  const steps:Step[]=[];const ids=new Set<string>();const deps=new Map<string,Set<string>>();
  for(const s of data.steps){
    if(!object(s)||Object.keys(s).some(k=>!['id','tool','args','dependsOn'].includes(k))||typeof s.id!=='string'||!idPattern.test(s.id)||ids.has(s.id)||typeof s.tool!=='string'||!allowed.has(s.tool)||!object(s.args??{}))throw new Error('NODE0: invalid step or denied tool');
    const declared=s.dependsOn??[];if(!Array.isArray(declared)||!declared.every(x=>typeof x==='string'&&idPattern.test(x)))throw new Error('NODE0: invalid dependencies');
    const step:Step={id:s.id,tool:s.tool,args:(s.args??{}) as JsonObject,dependsOn:declared as string[]};
    ids.add(step.id);steps.push(step);deps.set(step.id,new Set(step.dependsOn));
  }
  if(steps.filter(s=>s.tool==='github_main_head').length>1)throw new Error('NODE0: at most one external read per plan');
  function refs(v:unknown,d:Set<string>){
    if(Array.isArray(v)){for(const x of v)refs(x,d);}
    else if(object(v)){
      if(Object.hasOwn(v,'$from')){
        if(Object.keys(v).sort().join(',')!=='$from,path'||typeof v.$from!=='string'||!idPattern.test(v.$from)||!Array.isArray(v.path)||v.path.length>8||!v.path.every(k=>safeKey(k)||(typeof k==='number'&&Number.isInteger(k)&&k>=0&&k<100)))throw new Error('NODE0: invalid reference');
        d.add(v.$from);
      }else for(const x of Object.values(v))refs(x,d);
    }
  }
  for(const s of steps){refs(s.args,deps.get(s.id)!);for(const d of deps.get(s.id)!)if(!ids.has(d))throw new Error('NODE0: missing dependency');}
  const visited=new Set<string>();while(visited.size<steps.length){
    const ready=steps.filter(s=>!visited.has(s.id)&&[...deps.get(s.id)!].every(d=>visited.has(d)));
    if(!ready.length)throw new Error('NODE0: dependency cycle');for(const s of ready)visited.add(s.id);
  }
  return {steps,deps};
}
export async function node0Run(raw:string,catalog:Declaration[],call:(name:string,args:JsonObject)=>Promise<unknown>){
  const allowed=new Set(catalog.filter(composeAllowed).map(t=>t.name));
  const {steps,deps}=parsePlan(raw,allowed);
  const results=new Map<string,State>();const flows:{from:string;to:string;path:unknown[];inputPath:(string|number)[];state:string}[]=[];
  const maxOutput=48*1024;let stored=0;const start=Date.now();
  function resolve(v:unknown,target:Step,inputPath:(string|number)[]):unknown{
    if(Array.isArray(v))return v.map((x,i)=>resolve(x,target,[...inputPath,i]));
    if(object(v)){
      if(Object.hasOwn(v,'$from')){
        const from=String(v.$from);let value=results.get(from)!.value;
        const path=v.path as (string|number)[];
        for(const key of path){
          if(Array.isArray(value)&&typeof key==='number'&&key<value.length)value=value[key];
          else if(object(value)&&typeof key==='string'&&Object.hasOwn(value,key))value=value[key];
          else throw new Error('NODE0: output path not found');
        }
        flows.push({from,to:target.id,path,inputPath,state:'PENDING'});
        return value;
      }
      return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,resolve(x,target,[...inputPath,k])]));
    }
    return v;
  }
  // Deterministic topological order; no automatic retries or task dispatch.
  while(results.size<steps.length){
    const step=steps.find(s=>!results.has(s.id)&&[...deps.get(s.id)!].every(d=>results.has(d)))!;
    if([...deps.get(step.id)!].some(d=>results.get(d)!.state!=='OK')){results.set(step.id,{state:'BLOCKED',error:'Dependency failed'});continue;}
    if(Date.now()-start>10_000){results.set(step.id,{state:'BLOCKED',error:'Plan time budget reached'});continue;}
    const t=Date.now();
    try{
      const args=resolve(step.args,step,[]) as JsonObject;checkTree(args);
      if(Buffer.byteLength(JSON.stringify(args))>36*1024)throw new Error('NODE0: resolved arguments too large');
      const value=await call(step.tool,args);
      if(value===null||value===undefined||(object(value)&&value.ok===false))throw new Error('Tool failed or returned no data');
      const size=Buffer.byteLength(JSON.stringify(value));
      if(stored+size>maxOutput)throw new Error('Output budget reached');
      stored+=size;results.set(step.id,{state:'OK',value,durationMs:Date.now()-t});
    }catch{results.set(step.id,{state:'ERROR',error:'Tool failed, invalid arguments/path, or output limit; not retried',durationMs:Date.now()-t});}
  }
  for(const f of flows)f.state=results.get(f.from)?.state==='OK'&&results.get(f.to)?.state==='OK'?'VERIFIED':'NOT_VERIFIED';
  const ok=[...results.values()].every(s=>s.state==='OK');
  return {ok,source:'actual scoped MCP tool execution',state:ok?'COMPLETED':'PARTIAL_OR_FAILED',
    counts:{steps:steps.length,successful:[...results.values()].filter(s=>s.state==='OK').length,verifiedFlows:flows.filter(f=>f.state==='VERIFIED').length},
    steps:steps.map(s=>({id:s.id,tool:s.tool,...results.get(s.id)})),flows,
    antisphericalEvidence:flows.map(f=>({...f,classification:f.state==='VERIFIED'?'KNOWN':'HOLD'}))};
}
