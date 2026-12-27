import assert from 'node:assert/strict';
import test from 'node:test';
import { node0Capabilities,node0Hash,node0Run,node0GoalPlan,node0FastPlan,node0LearnCost } from './node0-coordinator.ts';
const d=(name:string,read=true)=>({name,annotations:{readOnlyHint:read,destructiveHint:false,idempotentHint:true,openWorldHint:false}});
const cat=[...['system_diagnostics','linux_terminal_info','files_list','files_read','memory_list','memory_read','tasks_status','github_main_head','ars360_relation','lambda_algebra97','node0_capabilities','node0_run_readonly','node0_sha256','node0_goal_plan','node0_compose_fast','python_eval','si_ask'].map(x=>d(x)),d('files_create',false)];
const plan=(steps:unknown[])=>JSON.stringify({steps});
test('before/after exact and deny unknown tools',()=>{
  const r=node0Capabilities(cat);assert.equal(r.before.tools,10);assert.equal(r.after.tools,11);assert.equal(r.before.unorderedPairs,45);assert.equal(r.after.unorderedPairs,55);assert.equal(r.newTools.length,5);assert.ok(r.notComposable.includes('python_eval'));
});
test('real hash matches known vector',()=>assert.equal(node0Hash('abc').sha256,'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'));
test('actual result reference, three step plan and verified flow',async()=>{
  const r=await node0Run(plan([{id:'os',tool:'system_diagnostics',args:{}},{id:'hash',tool:'node0_sha256',args:{text:{$from:'os',path:['arch']}}},{id:'other',tool:'ars360_relation',args:{a:1,b:2}}]),cat,async(n,a)=>n==='system_diagnostics'?{arch:'x86_64'}:n==='node0_sha256'?node0Hash(String(a.text)):{ok:true});
  assert.equal(r.ok,true);assert.equal(r.counts.verifiedFlows,1);assert.deepEqual(r.steps[1].value,node0Hash('x86_64'));
});
test('reject write, sandbox, recursive model, nested coordinator before any calls',async()=>{
  let calls=0;for(const tool of ['files_create','python_eval','si_ask','node0_run_readonly','unreviewed'])await assert.rejects(node0Run(plan([{id:'a',tool:'system_diagnostics',args:{}},{id:'b',tool,args:{}}]),cat,async()=>{calls++;}));assert.equal(calls,0);
});
test('cycle, missing reference, unsafe properties before calls',async()=>{
  const call=async()=>{throw new Error('must not execute');};
  await assert.rejects(node0Run(plan([{id:'a',tool:'system_diagnostics',dependsOn:['a']}]),cat,call),/cycle/);
  await assert.rejects(node0Run(plan([{id:'a',tool:'node0_sha256',args:{text:{$from:'b',path:['x']}}}]),cat,call),/missing/);
  await assert.rejects(node0Run('{"steps":[{"id":"a","tool":"system_diagnostics","args":{"__proto__":{}}}]}',cat,call),/unsafe/);
});
test('failure blocks dependants, does not suppress independent result or retry',async()=>{
  let calls=0;const r=await node0Run(plan([{id:'a',tool:'files_read',args:{name:'a.txt'}},{id:'b',tool:'node0_sha256',args:{text:{$from:'a',path:['content']}}},{id:'c',tool:'system_diagnostics',args:{}}]),cat,async(n)=>{calls++;if(n==='files_read')throw new Error('unavailable');return {ok:true};});
  assert.equal(r.ok,false);assert.deepEqual(r.steps.map(s=>s.state),['ERROR','BLOCKED','OK']);assert.equal(calls,2);assert.equal(r.counts.verifiedFlows,0);
});

test('actual MCP registry plus GPT-OSS chat operator scope, before and after',async()=>{
  const {McpToolRegistry}=await import('./mcpTools.ts');
  const {registerLocalMcpRegistry,connectMcpConversation}=await import('./mcpClient.ts');
  const memory={getMemory:()=>null,setMemory:()=>{throw new Error('writes denied');},listMemory:()=>[],runDiagnostics:()=>({queueCounts:{pending:0}})};
  const saved={MCP_ENABLED:process.env.MCP_ENABLED,MCP_CLIENT_MODE:process.env.MCP_CLIENT_MODE,MCP_ENABLE_SANDBOX:process.env.MCP_ENABLE_SANDBOX};
  process.env.MCP_ENABLED='true';process.env.MCP_CLIENT_MODE='local-api';process.env.MCP_ENABLE_SANDBOX='false';
  try {
    const registry=new McpToolRegistry(process.cwd(),memory);
    registerLocalMcpRegistry(registry);
    const basic=await connectMcpConversation(false),operator=await connectMcpConversation(true);
    assert.equal(basic.tools.length,6);assert.equal(operator.tools.length,15);
    assert.ok(!basic.tools.some(t=>t.name.startsWith('node0_')));
    assert.equal((await basic.execute('node0_run_readonly',{planJson:'{}'})).trace.ok,false);
    const map=await operator.execute('node0_capabilities',{});
    assert.equal(map.trace.ok,true);const m=map.result as ReturnType<typeof node0Capabilities>;
    assert.equal(m.before.tools,10);assert.equal(m.after.tools,11);assert.equal(m.catalogueBefore.tools,10);assert.equal(m.catalogueAfter.tools,15);
    const out=await operator.execute('node0_run_readonly',{planJson:plan([
      {id:'os',tool:'system_diagnostics',args:{}},
      {id:'hash',tool:'node0_sha256',args:{text:{$from:'os',path:['architecture']}}},
      {id:'math',tool:'ars360_relation',args:{a:350,b:10}}
    ])});
    assert.equal(out.trace.ok,true);const report=out.result as Awaited<ReturnType<typeof node0Run>>;
    assert.equal(report.counts.verifiedFlows,1);const os=report.steps[0].value as {architecture:string};
    assert.deepEqual(report.steps[1].value,node0Hash(os.architecture));
    assert.equal((report.steps[2].value as {angularDistanceDeg:number}).angularDistanceDeg,20);
    const fresh=await operator.execute('node0_capabilities',{});const updated=fresh.result as ReturnType<typeof node0Capabilities>;assert.equal(updated.antisphere.KNOWN,1);assert.equal(updated.antisphere.HOLD,109);assert.deepEqual(updated.verifiedPairs,[{from:'system_diagnostics',to:'node0_sha256'}]);
    const goal=await operator.execute('node0_goal_plan',{goal:'Improve GPT-OSS-20B task success',targetPct:10,baseline:70});assert.equal(goal.trace.ok,true);assert.ok(Math.abs((goal.result as {target:number}).target-77)<1e-8);
    const fast=await operator.execute('node0_compose_fast',{source:'system_diagnostics',target:'node0_sha256',mode:'execute'});assert.equal(fast.trace.ok,true);assert.equal((fast.result as {execution:{counts:{verifiedFlows:number}}}).execution.counts.verifiedFlows,1);
    const denied=await operator.execute('node0_run_readonly',{planJson:plan([{id:'bad',tool:'files_create',args:{name:'bad.txt',content:'no'}}])});
    assert.equal(denied.trace.ok,false);
    console.log(JSON.stringify({basicTools:basic.tools.length,operatorTools:operator.tools.length,map:m,run:{counts:report.counts,flows:report.flows}},null,2));
    await basic.close();await operator.close();
  }finally{for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});

test('goal-based relative target, baseline missing and infeasible target',()=>{
  const ready=node0GoalPlan({goal:'Improve GPT-OSS task success',targetPct:10,baseline:70,maxIterations:3},cat);
  assert.equal(ready.state,'READY_FOR_EXPERIMENT');assert.ok(Math.abs(ready.target!-77)<1e-8);assert.equal(ready.maxIterations,3);
  assert.equal(node0GoalPlan({goal:'Improve model',targetPct:10},cat).state,'HOLD_BASELINE');
  assert.equal(node0GoalPlan({goal:'Improve model',targetPct:10,baseline:95},cat).state,'CONFLICT');
  assert.equal(node0GoalPlan({goal:'Improve model',targetPct:10,baseline:0},cat).state,'CONFLICT');
  assert.throws(()=>node0GoalPlan({goal:'',targetPct:10},cat));
  const latency=node0GoalPlan({goal:'Reduce response latency',metric:'latency',unit:'ms',direction:'decrease',targetPct:10,baseline:500},cat);
  assert.equal(latency.target,450);assert.equal(latency.state,'READY_FOR_EXPERIMENT');
  const absolute=node0GoalPlan({goal:'Reduce memory',metric:'memory',unit:'MiB',direction:'decrease',targetValue:800,baseline:1000},cat);
  assert.equal(absolute.target,800);assert.equal(absolute.state,'READY_FOR_EXPERIMENT');
  assert.equal(node0GoalPlan({goal:'Improve anything'},cat).state,'HOLD_METRIC');
});

test('fast composer chooses verified cheaper route and excludes blocked endpoints',()=>{
  const direct=node0FastPlan({source:'system_diagnostics',target:'node0_sha256'},cat);
  assert.equal(direct.state,'PLAN_READY');assert.equal(direct.route?.length,1);assert.equal(direct.route?.[0].measured,false);
  const known=node0FastPlan({source:'system_diagnostics',target:'node0_sha256'},cat,[{from:'system_diagnostics',to:'node0_sha256',outputPath:['architecture'],inputKey:'text',costMs:2,measured:true}]);
  assert.equal(known.estimatedCostWithUncertaintyPenalty,2);assert.equal(known.route?.[0].measured,true);
  assert.equal(node0FastPlan({source:'system_diagnostics',target:'files_read'},cat).state,'HOLD_NO_ROUTE');
  assert.throws(()=>node0FastPlan({source:'files_create',target:'node0_sha256'},cat));
  assert.equal(node0FastPlan({source:'system_diagnostics',target:'node0_sha256',maxHops:0},cat).state,'HOLD_NO_ROUTE');
});

test('online measured cost mean and variance; verified-only policy',()=>{
  let edge={from:'system_diagnostics',to:'node0_sha256',outputPath:['architecture'],inputKey:'text',costMs:10,measured:true};
  let a=node0LearnCost(edge);a=node0LearnCost({...edge,costMs:30},a);a=node0LearnCost({...edge,costMs:20},a);
  assert.equal(a.samples,3);assert.equal(a.costMs,20);assert.equal(a.varianceAccumulator,200);
  assert.equal(node0FastPlan({source:edge.from,target:edge.to,policy:'verified-only'},cat).state,'HOLD_NO_ROUTE');
  const tested=node0FastPlan({source:edge.from,target:edge.to,policy:'verified-only'},cat,[a]);
  assert.equal(tested.state,'PLAN_READY');assert.equal(tested.estimatedCostWithUncertaintyPenalty,30);
});
test('A* matches brute-force bounded optimal cost on deterministic random graphs',()=>{
  const names=['ars360_relation','lambda_algebra97','memory_list','tasks_status','node0_sha256','linux_terminal_info'];
  let seed=97;const next=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32;};
  for(let run=0;run<50;run++){
    const edges=names.flatMap(from=>names.filter(to=>to!==from&&next()<.35).map(to=>({from,to,outputPath:['x'],inputKey:'x',costMs:1+Math.floor(next()*100),measured:true})));
    const source=names[0],target=names[names.length-1],maxHops=4;let best=Infinity;
    const search=(u:string,depth:number,g:number)=>{if(u===target){best=Math.min(best,g);return;}if(depth===maxHops)return;for(const e of edges)if(e.from===u)search(e.to,depth+1,g+e.costMs);};
    search(source,0,0);
    const plan=node0FastPlan({source,target,maxHops,policy:'verified-only'},cat,edges);
    if(best===Infinity)assert.equal(plan.state,'HOLD_NO_ROUTE');else assert.equal(plan.estimatedCostWithUncertaintyPenalty,best);
  }
});

test('bounded parallel execution preserves dependencies and result ordering',async()=>{
  let active=0,peak=0;const done=new Set<string>();
  const r=await node0Run(JSON.stringify({parallelism:2,steps:[
    {id:'a',tool:'system_diagnostics',args:{}},
    {id:'b',tool:'tasks_status',args:{}},
    {id:'c',tool:'node0_sha256',args:{text:{$from:'a',path:['text']}}},
    {id:'d',tool:'memory_list',args:{}}
  ]}),cat,async(n,a)=>{
    if(n==='node0_sha256')assert.ok(done.has('system_diagnostics'));
    active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,5));active--;done.add(n);
    return n==='system_diagnostics'?{text:'abc'}:n==='node0_sha256'?node0Hash(String(a.text)):{ok:true};
  });
  assert.equal(r.ok,true);assert.equal(peak,2);assert.equal(r.parallelism,2);assert.deepEqual(r.steps.map(s=>s.id),['a','b','c','d']);
  await assert.rejects(node0Run(JSON.stringify({parallelism:4,steps:[{id:'a',tool:'system_diagnostics'}]}),cat,async()=>({ok:true})));
});
test('automatic verification instruction is targeted, opt-out and no extra tool grant',async()=>{
  const {node0VerificationInstruction}=await import('./node0-coordinator.ts');
  assert.equal(node0VerificationInstruction('Cześć, jak się masz?','auto'),'');
  assert.match(node0VerificationInstruction('Oblicz 17*23, sprawdź wynik','auto'),/WERYFIKACJA NODE0/);
  assert.equal(node0VerificationInstruction('Oblicz 17*23','off'),'');
  assert.match(node0VerificationInstruction('Cześć','always'),/WERYFIKACJA NODE0/);
});
