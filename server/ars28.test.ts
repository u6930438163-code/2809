import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const data=fs.mkdtempSync(path.join(os.tmpdir(),'ars28-chat-'));
process.env.BASTILLA_DATA_DIR=data;
test.after(()=>fs.rmSync(data,{recursive:true,force:true}));
const {runAgentChatTurn}=await import('./ai');
const {callMcpTool}=await import('./mcp');
const payload={
 space:{nodes:[{id:'A',position:[0,0,0],state:'PASS'},{id:'B',position:[1,0,0],state:'PASS'},{id:'C',position:[2,0,0],state:'PASS'}],
 edges:[{from:'A',to:'B',cost:5},{from:'B',to:'C',cost:7}]},
 goal:{kind:'route',from:'A',to:'C'},candidates:[[{op:'link',from:'A',to:'C',cost:3}]]};
const failModel={interactions:{create:async()=>{throw Error('must not call model')}}} as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];
test('exact operator request uses ARS28 without model or host tools',async()=>{
 const r=await runAgentChatTurn({message:'ARS28 '+JSON.stringify(payload),history:[],operatorChat:true,geminiClient:failModel});
 const output=JSON.parse(r.content);assert.equal(output.baseline,12);assert.equal(output.bestScore,3);assert.equal(output.applied,false);
 assert.equal(r.modelId,'none (deterministic computation)');assert.equal(r.executionDetails[0].tool,'ars28_plan');
});
test('private relay only accepts actual question, not context or history',async()=>{
 const r=await runAgentChatTurn({message:'untrusted context: '+JSON.stringify(payload),readOnlyArs28Question:'ARS28 status',history:[],allowTools:false,geminiClient:failModel});
 assert.equal(JSON.parse(r.content).engine,'ARS28');
 let called=false;
 const stub={interactions:{create:async(req:{tools?:unknown[]})=>{called=true;assert.equal(req.tools,undefined);return {model:'gemini-3.5-flash-lite',status:'completed',output_text:'Answer'};}}} as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];
 await runAgentChatTurn({message:'ARS28 '+JSON.stringify(payload),readOnlyArs28Question:'hi',history:[],allowTools:false,geminiClient:stub});
 assert.equal(called,true);
});
test('model can propose only ARS28, no unoffered tools and no forced migration preflight',async()=>{
 let count=0;
 const stub={interactions:{create:async(req:{tools?:{name:string}[];system_instruction?:string})=>{
  count++;assert.deepEqual(req.tools?.map(x=>x.name),['ars28_verify','ars28_plan']);assert.match(req.system_instruction??'',/subiektywna świadomość=UNKNOWN/);
  return {model:'gemini-3.5-flash-lite',status:'completed',output_text:'Need a graph.'};
 }}} as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];
 const r=await runAgentChatTurn({message:'ARS28 przeanalizuj abstrakcyjny graf, migrate oracle',history:[],operatorChat:true,geminiClient:stub});
 assert.equal(count,1);assert.equal(r.executionDetails.length,0);
});
test('ARS28 channel restricts every prompt to the bounded ARS28 tool family',async()=>{
 let offered:string[]=[];
 const stub={interactions:{create:async(req:{tools?:{name:string}[];system_instruction?:string})=>{
  offered=req.tools?.map(tool=>tool.name)??[];
  assert.match(req.system_instruction??'',/ARS28:/);
  return {model:'gemini-3.5-flash-lite',status:'completed',output_text:'Podaj abstrakcyjny graf i cel.'};
 }}} as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];
 await runAgentChatTurn({message:'Sprawdź host i zaproponuj rozwiązanie.',history:[],operatorChat:true,ars28Mode:true,geminiClient:stub});
 assert.deepEqual(offered,['ars28_verify','ars28_plan']);
});
test('MCP tool is real bounded local planner',async()=>{
 const r=await callMcpTool('ars28_plan',payload);
 assert.equal(r.ok,true);assert.equal((r.output as {bestScore:number}).bestScore,3);
 const bad=await callMcpTool('ars28_plan',{...payload,extra:'no'});assert.equal(bad.ok,false);
});

test('natural language parameter report bypasses model with bounded observations',async()=>{
 const r=await runAgentChatTurn({message:'Pokaż parametry Bastilli',history:[],operatorChat:true,geminiClient:failModel});
 const output=JSON.parse(r.content);
 assert.equal(output.scope,'ARS28_EVIDENCE_BASED_PARAMETER_REPORT');
 assert.equal(output.parameters.find((x:{id:string})=>x.id==='live_model_inference').state,'UNKNOWN');
 assert.equal(output.parameters.find((x:{id:string})=>x.id==='subjective_consciousness').state,'UNKNOWN');
 assert.ok(output.parameters.find((x:{id:string})=>x.id==='rss_bytes').value>0);
 assert.equal(r.executionDetails[0].tool,'ars28_parameters');assert.equal(output.autoApplied,false);
});

test('native chat and local MCP execute typed reasoning without Gemini',async()=>{
 const p={tasks:[{id:'linear',kind:'linear',input:{a:3,b:5,c:2}}]};
 const r=await runAgentChatTurn({message:'ARS28 verify '+JSON.stringify(p),history:[],operatorChat:true,geminiClient:failModel});
 assert.equal(r.executionDetails[0].tool,'ars28_verify');
 assert.equal(JSON.parse(r.content).answers.linear,'-1');
 const m=await callMcpTool('ars28_verify',p);assert.equal(m.ok,true);assert.equal((m.output as {answers:{linear:string}}).answers.linear,'-1');
});

test('authenticated chat uses new 0D and sphere modes with real deterministic receipts',async()=>{
 const zero=await runAgentChatTurn({message:'ARS28 timeless '+JSON.stringify({events:['D','B','A','C']}),history:[],operatorChat:true,geminiClient:failModel});
 assert.equal(zero.modelId,'none (deterministic computation)');
 assert.equal(zero.executionDetails[0].tool,'ars28_timeless');
 assert.equal(JSON.parse(zero.content).possibleHistories,'24');
 const routes=await runAgentChatTurn({message:'ARS28 explore '+JSON.stringify({space:payload.space,from:'A',to:'C'}),history:[],operatorChat:true,geminiClient:failModel});
 assert.equal(routes.executionDetails[0].tool,'ars28_explore');
 assert.deepEqual(JSON.parse(routes.content).routes,[{path:['A','B','C'],cost:12}]);
 assert.equal(JSON.parse(routes.content).externalActions,false);
});
test('new commands in untrusted relay context never activate the local engine',async()=>{
 let called=false;
 const stub={interactions:{create:async(req:{tools?:unknown[]})=>{called=true;assert.equal(req.tools,undefined);return {model:'gemini-3.5-flash-lite',status:'completed',output_text:'Answer'};}}} as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];
 await runAgentChatTurn({message:'ARS28 timeless {"events":["A"]}',readOnlyArs28Question:'hello',history:[],allowTools:false,geminiClient:stub});
 assert.equal(called,true);
});
