import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseSvlCommand,executeSvlCommand} from './svlCommandEngine';
import {callMcpTool} from './mcp';
import {runAgentChatTurn} from './ai';

test('SVL command grammar handles exact operator requests; no generated text, command chains or placeholders',()=>{
  assert.deepEqual(parseSvlCommand('/ exec uptime'),{kind:'tool',name:'exec_diagnostic_command',args:{command:'uptime'}});
  assert.deepEqual(parseSvlCommand('!whoami'),{kind:'tool',name:'exec_diagnostic_command',args:{command:'whoami'}});
  assert.equal(parseSvlCommand('Pokaż przykład: /exec uptime'),null);
  for(const s of ['/exec uptime && cat /etc/shadow','/exec $(id)','/exec <command>','/exec uname -r\n/exec pwd','!bash -c id','/approve not-real package.install jq'])assert.equal(parseSvlCommand(s)?.kind,'invalid');
  assert.equal(parseSvlCommand('![image](url)'),null);
  assert.deepEqual(parseSvlCommand('/propose package.install jq'),{kind:'admin',mode:'plan',args:{action:'package.install',package:'jq'},approvalId:null});
  const id='ab'.repeat(16);assert.equal(parseSvlCommand('/approve '+id+' package.install jq')?.kind,'admin');
});
test('direct engine records actual receipt and no model inference, invalid commands never call backend',async()=>{
  let calls=0;
  const tool=async()=>{calls++;return {output:{stdout:'real output'},detail:{tool:'exec_diagnostic_command',command:'uptime',hostId:'fixture-host',exitCode:0,durationMs:3,output:'real output'}}};
  const r=await executeSvlCommand(parseSvlCommand('/exec uptime')!,{tool});
  assert.equal(r.modelId,'none');assert.equal(r.executionDetails[0].hostId,'fixture-host');assert.match(r.content,/real output/);
  const blocked=await executeSvlCommand(parseSvlCommand('/exec bash -c id')!,{tool});assert.equal(calls,1);assert.equal(blocked.executionDetails.length,0);assert.match(blocked.content,/nie zostało wykonane/);
});
test('root proposal and approval still require local broker with same exact id',async()=>{
  let count=0;const admin=async(mode:string,args:Record<string,unknown>,id:string|null)=>{count++;assert.equal(mode,'run');assert.equal(args.requestId,id);return {ok:false,code:'OWNER_APPROVAL_REQUIRED'}};
  const id='ab'.repeat(16);const r=await executeSvlCommand(parseSvlCommand('/approve '+id+' service.restart cron.service')!,{admin});
  assert.equal(count,1);assert.equal(r.executionDetails[0].exitCode,1);assert.match(r.content,/OWNER_APPROVAL_REQUIRED/);
});
test('guard blocks arbitrary shell before MCP forwarding/enqueue',async()=>{
  for(const name of ['exec_diagnostic_command','subagent_enqueue_task']){
    const r=await callMcpTool(name,{command:'echo hello; id'});
    assert.equal(r.exitCode,126);
    assert.equal(r.hostId,'bastilla-policy');
  }
});
test('operator explicit help works even without model and does not fabricate inference',async()=>{
  const r=await runAgentChatTurn({message:'/tools',history:[],operatorChat:true,allowTools:true});
  assert.equal(r.modelId,'none');assert.match(r.content,/Polecenia SVL/);
});

test('universal operator natural intent gets read tools without a keyword and can propose missing capability, no external mutations',async()=>{
 const stub={interactions:{create:async(params:{tools?:Array<{name:string}>})=>{
   const names=params.tools?.map(x=>x.name)||[];
   assert.ok(names.includes('host_inspect'));assert.ok(names.includes('plus_tool_proposal'));assert.ok(names.includes('plus_admin_plan'));
   for(const denied of ['vessel_vm_provision','ebon_hawk_28_migrate_over_ssh','system_sync','github_sync','subagent_enqueue_task','plus_admin_execute'])assert.ok(!names.includes(denied));
   return {id:'fixture',model:'gemini-3.5-flash-lite',status:'completed',steps:[{type:'model_output',content:[{type:'text',text:'Plan, nie wykonanie.'}]}]};
 }}} as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];
 const r=await runAgentChatTurn({message:'Czy potrafisz ułożyć nowy mechanizm rozwiązywania problemów?',history:[],operatorChat:true,geminiClient:stub});
 assert.equal(r.executionDetails.length,0);
});

test('unknown literal command is understood through safe capabilities when the model is available',async()=>{
 const stub={interactions:{create:async(params:{tools?:Array<{name:string}>;system_instruction?:string})=>{
   assert.match(params.system_instruction??'',/Dosłowna składnia/);
   assert.ok(params.tools?.some(x=>x.name==='plus_tool_proposal'));
   assert.ok(!params.tools?.some(x=>x.name==='plus_admin_execute'));
   return {id:'fixture',model:'gemini-3.5-flash-lite',status:'completed',steps:[{type:'model_output',content:[{type:'text',text:'Nie wykonano polecenia. Proponuję bezpieczną alternatywę.'}]}]};
 }}} as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];
 const r=await runAgentChatTurn({message:'/exec unsupported-system-tool',history:[],operatorChat:true,geminiClient:stub});
 assert.match(r.content,/Nie wykonano/);assert.equal(r.executionDetails.length,0);
});
