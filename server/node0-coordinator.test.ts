import assert from 'node:assert/strict';
import test from 'node:test';
import { node0Capabilities,node0Hash,node0Run } from './node0-coordinator.ts';
const d=(name:string,read=true)=>({name,annotations:{readOnlyHint:read,destructiveHint:false,idempotentHint:true,openWorldHint:false}});
const cat=[...['system_diagnostics','linux_terminal_info','files_list','files_read','memory_list','memory_read','tasks_status','github_main_head','ars360_relation','lambda_algebra97','node0_capabilities','node0_run_readonly','node0_sha256','python_eval','si_ask'].map(x=>d(x)),d('files_create',false)];
const plan=(steps:unknown[])=>JSON.stringify({steps});
test('before/after exact and deny unknown tools',()=>{
  const r=node0Capabilities(cat);assert.equal(r.before.tools,10);assert.equal(r.after.tools,11);assert.equal(r.before.unorderedPairs,45);assert.equal(r.after.unorderedPairs,55);assert.equal(r.newTools.length,3);assert.ok(r.notComposable.includes('python_eval'));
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
    assert.equal(basic.tools.length,6);assert.equal(operator.tools.length,13);
    assert.ok(!basic.tools.some(t=>t.name.startsWith('node0_')));
    assert.equal((await basic.execute('node0_run_readonly',{planJson:'{}'})).trace.ok,false);
    const map=await operator.execute('node0_capabilities',{});
    assert.equal(map.trace.ok,true);const m=map.result as ReturnType<typeof node0Capabilities>;
    assert.equal(m.before.tools,10);assert.equal(m.after.tools,11);assert.equal(m.catalogueBefore.tools,10);assert.equal(m.catalogueAfter.tools,13);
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
    const denied=await operator.execute('node0_run_readonly',{planJson:plan([{id:'bad',tool:'files_create',args:{name:'bad.txt',content:'no'}}])});
    assert.equal(denied.trace.ok,false);
    console.log(JSON.stringify({basicTools:basic.tools.length,operatorTools:operator.tools.length,map:m,run:{counts:report.counts,flows:report.flows}},null,2));
    await basic.close();await operator.close();
  }finally{for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});
