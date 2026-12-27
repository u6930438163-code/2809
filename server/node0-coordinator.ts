import { createHash } from 'node:crypto';

type JsonObject = Record<string, unknown>;
type Declaration = {name:string;inputSchema?:{properties:Record<string,unknown>;required?:string[]};annotations:{readOnlyHint:boolean;destructiveHint:boolean;idempotentHint:boolean;openWorldHint:boolean}};
type State = {state:'OK'|'ERROR'|'BLOCKED';value?:unknown;error?:string;durationMs?:number};
type Step = {id:string;tool:string;args:JsonObject;dependsOn:string[]};
export const NODE0_TOOL_NAMES = ['node0_capabilities','node0_run_readonly','node0_sha256','node0_goal_plan','node0_compose_fast'] as const;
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
function parsePlan(raw:string,allowed:Set<string>):{steps:Step[];deps:Map<string,Set<string>>;parallelism:number}{
  if(Buffer.byteLength(raw)>12_000)throw new Error('NODE0: plan too large');
  const data:unknown=JSON.parse(raw);checkTree(data);
  if(!object(data)||Object.keys(data).some(k=>!['steps','parallelism'].includes(k))||!Array.isArray(data.steps)||data.steps.length<1||data.steps.length>6)throw new Error('NODE0: expected 1–6 steps');
  const parallelism=data.parallelism??3;if(typeof parallelism!=='number'||!Number.isInteger(parallelism)||parallelism<1||parallelism>3)throw new Error('NODE0: parallelism must be 1–3');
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
  return {steps,deps,parallelism};
}
export async function node0Run(raw:string,catalog:Declaration[],call:(name:string,args:JsonObject)=>Promise<unknown>){
  const allowed=new Set(catalog.filter(composeAllowed).map(t=>t.name));
  const {steps,deps,parallelism}=parsePlan(raw,allowed);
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
  // Independent read-only steps may overlap, but dependent steps wait for actual results.
  // Limit concurrent calls and commit output budget in stable plan order.
  async function executeStep(step:Step):Promise<{state:State;size:number}>{
    if([...deps.get(step.id)!].some(d=>results.get(d)!.state!=='OK'))return {state:{state:'BLOCKED',error:'Dependency failed'},size:0};
    if(Date.now()-start>10_000)return {state:{state:'BLOCKED',error:'Plan time budget reached'},size:0};
    const t=Date.now();
    try{
      const args=resolve(step.args,step,[]) as JsonObject;checkTree(args);
      if(Buffer.byteLength(JSON.stringify(args))>36*1024)throw new Error('NODE0: resolved arguments too large');
      const value=await call(step.tool,args);
      if(value===null||value===undefined||(object(value)&&value.ok===false))throw new Error('Tool failed or returned no data');
      const size=Buffer.byteLength(JSON.stringify(value));
      if(size>maxOutput)throw new Error('Output budget reached');
      return {state:{state:'OK',value,durationMs:Date.now()-t},size};
    }catch{return {state:{state:'ERROR',error:'Tool failed, invalid arguments/path, or output limit; not retried',durationMs:Date.now()-t},size:0};}
  }
  while(results.size<steps.length){
    const ready=steps.filter(s=>!results.has(s.id)&&[...deps.get(s.id)!].every(d=>results.has(d))).slice(0,parallelism);
    const batch=await Promise.all(ready.map(executeStep));
    for(let i=0;i<ready.length;i++){
      const outcome=batch[i];
      if(stored+outcome.size>maxOutput)results.set(ready[i].id,{state:'ERROR',error:'Output budget reached; tool not repeated',durationMs:outcome.state.durationMs});
      else{stored+=outcome.size;results.set(ready[i].id,outcome.state);}
    }
  }
  for(const f of flows)f.state=results.get(f.from)?.state==='OK'&&results.get(f.to)?.state==='OK'?'VERIFIED':'NOT_VERIFIED';
  const ok=[...results.values()].every(s=>s.state==='OK');
  return {ok,source:'actual scoped MCP tool execution',state:ok?'COMPLETED':'PARTIAL_OR_FAILED',
    parallelism,durationMs:Date.now()-start,counts:{steps:steps.length,successful:[...results.values()].filter(s=>s.state==='OK').length,verifiedFlows:flows.filter(f=>f.state==='VERIFIED').length},
    steps:steps.map(s=>({id:s.id,tool:s.tool,...results.get(s.id)})),flows,
    antisphericalEvidence:flows.map(f=>({...f,classification:f.state==='VERIFIED'?'KNOWN':'HOLD'}))};
}

/** Goal-to-experiment planner. Instructions only; arbitrary domains, explicit measurements. */
export function node0GoalPlan(args:{goal:string;targetPct?:number;targetValue?:number;metric?:string;unit?:string;direction?:string;baseline?:number;metricMin?:number;metricMax?:number;maxIterations?:number},catalog:Declaration[],evidence:ReadonlySet<string>=new Set()){
  const {goal,targetPct,targetValue,baseline}=args;
  if(!goal.trim()||Buffer.byteLength(goal)>2000)throw new Error('NODE0: invalid goal');
  if(targetPct!==undefined&&(!Number.isFinite(targetPct)||targetPct<=0||targetPct>10000))throw new Error('NODE0: invalid relative target');
  if(targetPct!==undefined&&targetValue!==undefined)throw new Error('NODE0: choose relative or absolute target');
  for(const n of [targetValue,baseline,args.metricMin,args.metricMax])if(n!==undefined&&!Number.isFinite(n))throw new Error('NODE0: nonfinite measurement');
  const modelGoal=/gpt|\bmodel\b|inteligenc|task success|skutecznoś[cć]/i.test(goal);
  const metric=args.metric?.trim()||(modelGoal?'task_success_pct':null);
  const unit=args.unit?.trim()||(metric?.endsWith('_pct')?'%':null);
  const direction=args.direction||'increase';
  if(!['increase','decrease'].includes(direction))throw new Error('NODE0: direction must be increase/decrease');
  if((metric&&Buffer.byteLength(metric)>120)||(unit&&Buffer.byteLength(unit)>40))throw new Error('NODE0: metric/unit too long');
  const min=args.metricMin??(unit==='%'?0:undefined),max=args.metricMax??(unit==='%'?100:undefined);
  if(min!==undefined&&max!==undefined&&min>max)throw new Error('NODE0: invalid bounds');
  if(baseline!==undefined&&((min!==undefined&&baseline<min)||(max!==undefined&&baseline>max)))throw new Error('NODE0: baseline outside metric bounds');
  const maxIterations=Math.max(1,Math.min(12,Math.floor(args.maxIterations??6)));
  const target=targetValue??(baseline===undefined||targetPct===undefined?null:baseline+(direction==='increase'?1:-1)*baseline*targetPct/100);
  const conflicts:string[]=[];
  if(targetPct!==undefined&&baseline!==undefined&&baseline<=0)conflicts.push('Relative improvement requires a positive baseline. Use an absolute target instead.');
  if(target!==null&&((max!==undefined&&target>max)||(min!==undefined&&target<min)))conflicts.push('Target lies outside declared metric bounds.');
  if(target!==null&&baseline!==undefined&&(direction==='increase'?target<=baseline:target>=baseline))conflicts.push('Target does not improve baseline in declared direction.');
  const missing:string[]=[];
  if(!metric)missing.push('Define a measurable success metric and unit.');
  if(targetPct===undefined&&targetValue===undefined)missing.push('Define relative improvement percentage or absolute target value.');
  if(baseline===undefined)missing.push('Measure baseline before interventions.');
  const map=node0Capabilities(catalog,evidence);
  const hypotheses=modelGoal?[
    {id:'H1',hypothesis:'Structured tool routing and explicit evidence improve task completion.',test:'Compare the same held-out tasks using current routing and a candidate NODE0 workflow; retain only verified results.'},
    {id:'H2',hypothesis:'Better relevant context improves answer correctness.',test:'Compare baseline vs bounded retrieval of approved data; hide expected answers and measure factual errors.'},
    {id:'H3',hypothesis:'A verification pass reduces unsupported claims.',test:'Compare accuracy and false-claim rate with/without an independent check; record latency and task failures.'}
  ]:[
    {id:'H1',hypothesis:'A reviewed tool-to-tool composition can remove a missing operation or repeated manual work.',test:'Enumerate relevant inputs and outputs, execute only compatible authorized flows on test data, compare the declared metric.'},
    {id:'H2',hypothesis:'A missing measurement, constraint or integration is limiting the outcome.',test:'Classify blockers as HOLD or EXCLUDED; choose one measurable hypothesis and test separately against baseline.'},
    {id:'H3',hypothesis:'Reordering or tuning allowed steps can improve the metric without regressions.',test:'Compare one controlled variant at a time; measure resources, correctness, safety and failure rate.'}
  ];
  return {
    ok:true,kind:'GOAL_EXPERIMENT_PLAN',goal,metric,unit,direction,metricAssumption:!args.metric&&modelGoal?'Task success on a fixed benchmark; not general intelligence.':null,
    relativeImprovementPct:targetPct??null,baseline:baseline??null,target,maxIterations,missing,
    state:conflicts.length?'CONFLICT':!metric||targetPct===undefined&&targetValue===undefined?'HOLD_METRIC':baseline===undefined?'HOLD_BASELINE':'READY_FOR_EXPERIMENT',
    acceptanceRule:targetPct!==undefined?'direction-adjusted (after - before) / before * 100 >= targetPct, with before > 0':'after satisfies absolute target in the declared direction',
    note:'Instructions and hypotheses, not proof of improvement. The search is bounded. An inaccessible or unmeasurable goal remains HOLD.',
    sphere:{knownTools:map.composable,verifiedFlows:map.verifiedPairs},
    antisphere:{counts:map.antisphere,HOLD:hypotheses,EXCLUDED:['unauthorized access or privilege escalation','automatic persistent changes by this planner','treating graph combinations or generated text as evidence of improvement'],CONFLICT:conflicts},
    instructions:[
      'Define metric, unit, bounds, target, constraints and reproducible acceptance test. Identify unavailable prerequisites; do not claim access to unconnected resources.',
      baseline===undefined?'Measure the baseline; record sample counts, errors, resource use and unavailable tools.':'Treat the provided baseline as user-supplied until reproduced on the same measurement procedure.',
      'Check NODE0 capability/evidence map. Select a relevant HOLD hypothesis and use only explicitly permitted tools; construct a plan with exact input/output references.',
      'Compare one controlled candidate against the unchanged baseline, record failure cases and regressions, and verify on independent test data when possible.',
      'Retain only demonstrated improvements; stop on target, impossibility, resource/iteration budget or user decision. Never imply success for untested variants.',
      'Return evidence (before, after, direction-adjusted change, sample sizes, failure cases), and instructions for review before any persistent changes.'
    ]
  };
}

export type Node0Edge={from:string;to:string;outputPath:(string|number)[];inputKey:string;costMs:number;measured:boolean;samples?:number;varianceAccumulator?:number};
const candidateEdges:Node0Edge[]=[
  {from:'system_diagnostics',to:'node0_sha256',outputPath:['architecture'],inputKey:'text',costMs:5,measured:false},
  {from:'github_main_head',to:'node0_sha256',outputPath:['sha'],inputKey:'text',costMs:1000,measured:false},
  {from:'files_read',to:'node0_sha256',outputPath:['content'],inputKey:'text',costMs:10,measured:false},
];
export function node0FastPlan(args:{source:string;target:string;argsJson?:string;edgesJson?:string;maxHops?:number;policy?:string},catalog:Declaration[],observed:Node0Edge[]=[]){
  const allowed=new Map(catalog.filter(composeAllowed).map(t=>[t.name,t]));
  if(!allowed.has(args.source)||!allowed.has(args.target))throw new Error('NODE0: unknown or disallowed endpoint');
  const hops=Math.min(5,Math.max(0,Math.floor(args.maxHops??5)));
  const policy=args.policy??'explore';if(!['explore','verified-only'].includes(policy))throw new Error('NODE0: invalid routing policy');
  const parsedBase:unknown=JSON.parse(args.argsJson||'{}');
  checkTree(parsedBase);
  if(!object(parsedBase)||Object.entries(parsedBase).some(([k,v])=>!allowed.has(k)||!object(v)))throw new Error('NODE0: invalid base arguments');
  const baseArgs:JsonObject=parsedBase;
  // Caller-proposed edges are hypotheses only. "measured" is never accepted from callers.
  const proposed:unknown=JSON.parse(args.edgesJson||'[]');checkTree(proposed);
  if(!Array.isArray(proposed)||proposed.length>128)throw new Error('NODE0: invalid candidate edge list');
  const edges=new Map<string,Node0Edge>();
  function add(v:unknown,measured:boolean){
    if(!object(v)||typeof v.from!=='string'||typeof v.to!=='string'||!allowed.has(v.from)||!allowed.has(v.to)||v.from===v.to||
       !Array.isArray(v.outputPath)||v.outputPath.length>8||!v.outputPath.every(k=>safeKey(k)||(typeof k==='number'&&Number.isInteger(k)&&k>=0&&k<100))||
       !safeKey(v.inputKey)||typeof v.costMs!=='number'||!Number.isFinite(v.costMs)||v.costMs<0||v.costMs>120_000)throw new Error('NODE0: invalid or denied edge');
    const target=allowed.get(v.to)!;
    if(target.inputSchema&&!Object.hasOwn(target.inputSchema.properties,v.inputKey))throw new Error('NODE0: target argument not declared');
    const e:Node0Edge={from:v.from,to:v.to,outputPath:v.outputPath as (string|number)[],inputKey:v.inputKey,costMs:Math.max(1,v.costMs),measured,...(measured&&typeof v.samples==='number'?{samples:v.samples}:{}),...(measured&&typeof v.varianceAccumulator==='number'?{varianceAccumulator:v.varianceAccumulator}:{})};
    const key=JSON.stringify([e.from,e.to,e.outputPath,e.inputKey]);const old=edges.get(key);
    if(!old||measured||!old.measured)edges.set(key,e);
  }
  for(const e of candidateEdges)if(allowed.has(e.from)&&allowed.has(e.to))add(e,false);
  for(const e of proposed)add(e,false);
  for(const e of observed)if(allowed.has(e.from)&&allowed.has(e.to))add(e,true);
  function argsFor(name:string,incoming?:Node0Edge){
    const value=(baseArgs[name]??{}) as JsonObject;
    if(incoming&&Object.hasOwn(value,incoming.inputKey))return null;
    const result={...value,...(incoming?{[incoming.inputKey]:{}}:{})};
    const schema=allowed.get(name)?.inputSchema;
    if(schema&&(Object.keys(result).some(k=>!Object.hasOwn(schema.properties,k))||(schema.required??[]).some(k=>!Object.hasOwn(result,k))))return null;
    return value;
  }
  if(!argsFor(args.source))return {ok:false,state:'HOLD_ARGUMENTS',error:'Missing/unknown source arguments'};
  // A* over (tool, hops) states. Heuristic: minimum remaining directed hops
  // times the smallest eligible positive edge cost. It never overestimates this graph.
  const viable=[...edges.values()].filter(e=>(policy!=='verified-only'||e.measured)&&argsFor(e.to,e));
  const outgoing=new Map<string,Node0Edge[]>(),incoming=new Map<string,string[]>(),costs=new Map<Node0Edge,number>();
  const weight=(e:Node0Edge)=>e.costMs+(e.measured?0:100)+(e.samples&&e.samples>1?Math.sqrt(Math.max(0,e.varianceAccumulator??0)/(e.samples-1)):0);
  let minCost=Infinity;
  for(const e of viable){
    let out=outgoing.get(e.from);if(!out){out=[];outgoing.set(e.from,out);}out.push(e);let inc=incoming.get(e.to);if(!inc){inc=[];incoming.set(e.to,inc);}inc.push(e.from);const cost=weight(e);costs.set(e,cost);minCost=Math.min(minCost,cost);
  }
  const remaining=new Map<string,number>([[args.target,0]]),queue=[args.target];
  for(let i=0;i<queue.length;i++)for(const p of incoming.get(queue[i])??[])if(!remaining.has(p)){remaining.set(p,remaining.get(queue[i])!+1);queue.push(p);}
  type Route={cost:number;path:Node0Edge[];nodes:string[]};
  type Item={cost:number;priority:number;node:string;h:number;parent?:Item;edge?:Node0Edge};
  const heap:Item[]=[];
  function push(v:Item){let i=heap.length;heap.push(v);while(i>0){const p=(i-1)>>1;if(heap[p].priority<=heap[i].priority)break;[heap[p],heap[i]]=[heap[i],heap[p]];i=p;}}
  function pop(){const v=heap[0],last=heap.pop()!;if(heap.length){heap[0]=last;let i=0;for(;;){let child=i*2+1;if(child>=heap.length)break;if(child+1<heap.length&&heap[child+1].priority<heap[child].priority)child++;if(heap[i].priority<=heap[child].priority)break;[heap[i],heap[child]]=[heap[child],heap[i]];i=child;}}return v;}
  const h0=remaining.get(args.source),indexes=new Map([...allowed.keys()].map((name,i)=>[name,i]));
  const stride=hops+1,g=new Float64Array(allowed.size*stride);g.fill(Infinity);const stateKey=(node:string,h:number)=>indexes.get(node)!*stride+h;let best:Route|undefined,explored=0;
  const heuristic=(node:string)=>{const n=remaining.get(node);return n===0?0:n===undefined?Infinity:n*minCost;};
  if(h0!==undefined&&h0<=hops){push({node:args.source,h:0,cost:0,priority:heuristic(args.source)});g[stateKey(args.source,0)]=0;}
  while(heap.length){
    const from=pop();if(from.cost!==g[stateKey(from.node,from.h)])continue;
    if(from.node===args.target){const path:Node0Edge[]=[],nodes:string[]=[];let item:Item|undefined=from;while(item){nodes.push(item.node);if(item.edge)path.push(item.edge);item=item.parent;}best={cost:from.cost,path:path.reverse(),nodes:nodes.reverse()};break;}
    if(from.h>=hops)continue;
    for(const e of outgoing.get(from.node)??[]){
      const n=remaining.get(e.to),h=from.h+1;if(n===undefined||h+n>hops)continue;explored++;
      const cost=from.cost+costs.get(e)!,key=stateKey(e.to,h);if(cost>=g[key])continue;g[key]=cost;
      push({node:e.to,h,cost,priority:cost+heuristic(e.to),parent:from,edge:e});
    }
  }
  if(!best)return {ok:false,state:'HOLD_NO_ROUTE',explored,knownEdges:edges.size,note:'No route in this bounded, authorized graph. More reviewed edges or arguments may be needed.'};
  const steps=best.nodes.map((tool,i)=>{
    const incoming=i?best!.path[i-1]:undefined;
    return {id:'s'+i,tool,args:{...argsFor(tool,incoming),...(incoming?{[incoming.inputKey]:{$from:'s'+(i-1),path:incoming.outputPath}}:{})}};
  });
  return {ok:true,state:'PLAN_READY',estimatedCostWithUncertaintyPenalty:best.cost,explored,maxHops:hops,policy,algorithm:'A* with admissible hop lower bound',knownEdges:edges.size,
    route:best.path,plan:{steps},planJson:JSON.stringify({steps}),
    note:'Minimum estimated cost over modeled routes and hop budget, not measured global optimum. Each untested edge has a 100-point penalty; measured costs add sample standard deviation when available. Execution must verify the result.'};
}

/** Welford stable online mean and variance; no invented training data. */
export function node0LearnCost(edge:Node0Edge,previous?:Node0Edge):Node0Edge{
  const sample=Math.min(120_000,Math.max(1,edge.costMs));
  const n=previous?.samples??0;
  if(!n)return {...edge,costMs:sample,measured:true,samples:1,varianceAccumulator:0};
  const delta=sample-previous!.costMs,newMean=previous!.costMs+delta/(n+1);
  return {...edge,measured:true,costMs:newMean,samples:n+1,varianceAccumulator:(previous!.varianceAccumulator??0)+delta*(sample-newMean)};
}

/** One-pass answer verification prompt. No extra inference call, no privilege change. */
export function node0VerificationInstruction(question:string,mode=process.env.MITEK_NODE0_VERIFY_MODE??'auto'):string{
  if(mode==='off')return '';
  const q=question.normalize('NFD').replace(/\p{M}/gu,'').replace(/ł/g,'l').toLowerCase();
  const technical=/\b(?:oblicz|wylicz|matematyk\w*|rowna\w*|dowod\w*|sprawdz|zweryfikuj|weryfik\w*|test\w*|audyt\w*|diagnostyk\w*|json|kod\w*|program\w*|algorytm\w*|benchmark\w*|calculate|verify|audit|proof|code|tool|compare|latency)\b|\d\s*[%+*/−=]/.test(q);
  if(mode!=='always'&&!technical)return '';
  return 'WERYFIKACJA NODE0: Najpierw rozwiąż zadanie, niezależnie sprawdź rachunek, warunki logiczne, format i dowód z narzędzia. Popraw wykryty błąd przed finalną odpowiedzią. Gdy dowodu brak, zaznacz brak potwierdzenia. Nie ujawniaj prywatnego toku rozumowania. Nie wykonuj dodatkowych operacji bez wymaganej autoryzacji.';
}
