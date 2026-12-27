import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { test } from 'node:test';
import { mountMcpHost } from './mcpHost.ts';
import { McpToolRegistry } from './mcpTools.ts';
import { LocalMcpClient, connectMcpConversation } from './mcpClient.ts';
import { MitekLlmService, type MitekConversationRequest } from './mitekLlm.ts';
import { TurnProviderRouter, getProviderStatus } from './providerRouter.ts';
import type { MitekMemoryEntry } from './bastillaMitek.ts';

async function listen(app:http.RequestListener){const server=http.createServer(app);await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});const address=server.address() as {port:number};return {url:`http://127.0.0.1:${address.port}`,close:()=>new Promise<void>(resolve=>{server.closeAllConnections();server.close(()=>resolve());})};}
const TOKEN=crypto.randomBytes(32).toString('hex'), WRITE=crypto.randomBytes(32).toString('hex');
async function env<T>(values:Record<string,string|undefined>,run:()=>Promise<T>){const saved=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]));for(const [k,v] of Object.entries(values))if(v===undefined)delete process.env[k];else process.env[k]=v;try{return await run();}finally{for(const [k,v] of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v;}}
const settings={MCP_ENABLED:'true',MCP_TRANSPORT:'streamable-http',MCP_AUTH_TOKEN:TOKEN,MCP_WRITE_TOKEN:WRITE,MCP_ALLOW_WRITES:'true',MCP_ALLOWED_ORIGINS:'https://trusted.example',MCP_ENABLE_SANDBOX:'false',PRIMARY_PROVIDER:'gemini',AUTO_FALLBACK:'true',FALLBACK_PROVIDER:'vllm',VLLM_ENABLED:'true',OPENAI_REQUIRED:'false',OPENAI_ENABLED:'false',OPENAI_API_KEY:undefined};
async function setup(askModel?:(question:string,context:string)=>Promise<unknown>){const root=await fs.mkdtemp(path.join(os.tmpdir(),'2809-mcp-integration-'));const memory=new Map<string,MitekMemoryEntry>();let writes=0;const app=express();app.use(express.json({limit:'256kb'}));const registry=new McpToolRegistry(root,{getMemory:k=>memory.get(k)??null,setMemory:(key,value,tags=[])=>{writes++;const record={key,value,tags,updatedAt:new Date().toISOString()};memory.set(key,record);return record;},listMemory:()=>[...memory.values()]},fetch,askModel);mountMcpHost(app,registry);const host=await listen(app);return {root,host,registry,getWrites:()=>writes,close:async()=>{await host.close();await fs.rm(root,{recursive:true,force:true});}};}
const headers=(token=TOKEN)=>({Authorization:`Bearer ${token}`,Accept:'application/json, text/event-stream','Content-Type':'application/json'});
const rpc=(method:string,params:Record<string,unknown>={},id=1)=>({jsonrpc:'2.0',id,method,params});
const result=(r:any)=>JSON.parse(r.content[0].text);

test('real loopback MCP HTTP: initialize, list, call ARS/Lambda, resources, auth and write isolation',async()=>env(settings,async()=>{
  const s=await setup();const client=new LocalMcpClient(s.host.url+'/mcp',TOKEN);const writer=new LocalMcpClient(s.host.url+'/mcp',WRITE);
  try{
    const unauth=await fetch(s.host.url+'/mcp',{method:'POST',headers:{...headers(),Authorization:'Bearer wrong'},body:JSON.stringify(rpc('tools/list'))});assert.equal(unauth.status,401);
    const badOrigin=await fetch(s.host.url+'/mcp',{method:'POST',headers:{...headers(),Origin:'https://evil.example'},body:JSON.stringify(rpc('tools/list'))});assert.equal(badOrigin.status,403);
    const health=await fetch(s.host.url+'/health');assert.equal(health.status,200);assert.equal((await health.json() as any).mcpEnabled,true);
    const status=await fetch(s.host.url+'/api/mcp/status',{headers:headers()});assert.equal(status.status,200);
    await client.initialize();const catalog=await client.listTools();assert.ok(catalog.some(t=>t.name==='ars360_relation'));assert.ok(!catalog.some(t=>t.name==='files_create'||t.name==='ship2809_dispatch_command'||t.name==='python_eval'));assert.equal(new Set(catalog.map(t=>t.name)).size,catalog.length);
    const relation=await client.callTool('ars360_relation',{a:350,b:10});assert.equal(relation.isError,false);assert.equal(result(relation).angularDistanceDeg,20);
    assert.equal(result(await client.callTool('lambda_algebra97',{x:7,sum:10})).y,3);
    const resources=await client.listResources();assert.ok(resources.resources.some((r:any)=>r.uri==='2809://diagnostics'));assert.equal(JSON.parse((await client.readResource('2809://diagnostics')).contents[0].text).source,'actual local host');
    assert.equal((await client.callTool('files_read',{name:'../../.env'})).isError,true);assert.equal((await client.callTool('memory_create',{key:'test',value:'x'})).isError,true);assert.equal((await client.callTool('ars360_relation',{a:1,b:2,extra:true})).isError,true);
    await writer.initialize();assert.ok((await writer.listTools()).some(t=>t.name==='files_create'));
    assert.equal(result(await writer.callTool('memory_create',{key:'test',value:'persist me'})).created,true);assert.equal(result(await writer.callTool('memory_create',{key:'test',value:'persist me'})).unchanged,true);assert.equal(s.getWrites(),1);
    assert.equal((await writer.callTool('memory_create',{key:'test',value:'overwrite'})).isError,true);assert.equal(result(await client.callTool('memory_read',{key:'test'})).value,'persist me');
    assert.equal(result(await writer.callTool('files_create',{name:'note.txt',content:'hello'})).created,true);assert.equal(result(await writer.callTool('files_create',{name:'note.txt',content:'hello'})).unchanged,true);assert.equal(result(await client.callTool('files_read',{name:'note.txt'})).content,'hello');
    await fs.symlink(path.join(s.root,'data','mcp-workspace','note.txt'),path.join(s.root,'data','mcp-workspace','link.txt'));assert.equal((await client.callTool('files_read',{name:'link.txt'})).isError,true);
  }finally{await client.close();await writer.close();await s.close();}
}));

test('real HTTP request replay returns cached result; changed request ID and auth mismatch rejected',async()=>env(settings,async()=>{
  const s=await setup();try{
    const init=await fetch(s.host.url+'/mcp',{method:'POST',headers:headers(WRITE),body:JSON.stringify(rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}}))});const sid=init.headers.get('Mcp-Session-Id')!;assert.ok(sid);const h={...headers(WRITE),'Mcp-Session-Id':sid,'Mcp-Protocol-Version':'2025-11-25'};
    const ready=await fetch(s.host.url+'/mcp',{method:'POST',headers:h,body:JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})});assert.equal(ready.status,202);
    const payload=JSON.stringify(rpc('tools/call',{name:'memory_create',arguments:{key:'once',value:'value'}},2));
    const send=(b:string,header=h)=>fetch(s.host.url+'/mcp',{method:'POST',headers:header,body:b});
    const [a,b]=await Promise.all([send(payload),send(payload)]);assert.deepEqual(await a.json(),await b.json());assert.equal(s.getWrites(),1);
    assert.equal((await send(JSON.stringify(rpc('tools/call',{name:'memory_create',arguments:{key:'other',value:'value'}},2)))).status,409);
    assert.equal((await send(payload,{...h,Authorization:`Bearer ${TOKEN}`})).status,404);
    const get=await fetch(s.host.url+'/mcp',{headers:h});assert.equal(get.status,405);
  }finally{await s.close();}
}));

// Model protocol fixtures run over real HTTP sockets. They are NOT live Gemini or
// vLLM inference. An actual production probe is separately required.
function providerFixture(fn:(body:any,count:number)=>{status:number;body?:unknown}){let count=0;const app=express();app.use(express.json());app.post('/chat/completions',(req,res)=>{const r=fn(req.body,++count);res.status(r.status).json(r.body??{});});app.post('/v1/chat/completions',(req,res)=>{const r=fn(req.body,++count);res.status(r.status).json(r.body??{});});return listen(app);}
const request: MitekConversationRequest={text:'oblicz relację',target:'ship_2809',history:[],diagnostics:{queueCounts:{PENDING:0,RUNNING:0,RETRYING:0,COMPLETED:0,FAILED:0},hasLocalGitRepo:true,githubTokenConfigured:false,memoryEntriesCount:0} as any,memoryEntries:[],workerRunning:false,workerSucceeded:0,daemonRunning:false,daemonCycles:0};
const call=(model:string,id='call1')=>({model,choices:[{message:{role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name:'ars360_relation',arguments:'{"a":350,"b":10}'}}]}}]});
const final=(model:string,content:string)=>({model,choices:[{message:{role:'assistant',content}}]});

test('provider HTTP fixtures: Gemini tool call, quota error, vLLM receives same context and result; repeated tool is not executed twice',async()=>env(settings,async()=>{
  const s=await setup();const client=new LocalMcpClient(s.host.url+'/mcp',TOKEN);await client.initialize();let runs=0;
  const gemini=await providerFixture((body,count)=>{assert.equal(body.model,'gemini-test-fixture');return count===1?{status:200,body:call('gemini-test-fixture')}:{status:429};});
  const vllm=await providerFixture((body,count)=>{assert.equal(body.model,'openai/gpt-oss-20b');assert.ok(body.messages.some((m:any)=>m.role==='tool'&&m.content.includes('angularDistanceDeg')));assert.ok(body.messages.some((m:any)=>m.role==='user'&&m.content==='oblicz relację'));if(count===1){const data=call('openai/gpt-oss-20b','another-id');data.choices[0].message.tool_calls.push({id:'lambda-call',type:'function',function:{name:'lambda_algebra97',arguments:'{"x":7,"sum":10}'}});return {status:200,body:data};}assert.ok(body.messages.some((m:any)=>m.role==='tool'&&m.content.includes('"y":3')));return {status:200,body:final('openai/gpt-oss-20b','Wynik 20 stopni')};});
  try{await env({GEMINI_API_KEY:'fixture-key-not-real',GEMINI_MODEL:'gemini-test-fixture',GEMINI_BASE_URL:gemini.url,VLLM_BASE_URL:vllm.url},async()=>{
    const tools=(await client.listTools()).filter(t=>['ars360_relation','lambda_algebra97'].includes(t.name)).map(t=>({type:'function' as const,name:t.name,description:t.description,parameters:t.inputSchema}));
    const res=await new MitekLlmService().generateReply({...request,tools,executeTool:async(name,args)=>{runs++;return result(await client.callTool(name,args));}});
    assert.equal(res.provider,'vllm');assert.equal(res.fallbackReason,'HTTP 429');assert.equal(res.modelId,'openai/gpt-oss-20b');assert.equal(runs,2);assert.match(res.reply,/20/);assert.equal(getProviderStatus().lastCompletion?.provider,'vllm');
  });}finally{await client.close();await gemini.close();await vllm.close();await s.close();}
}));

test('provider HTTP fixture: Gemini direct success and missing configuration, no OpenAI API',async()=>env(settings,async()=>{
  const gemini=await providerFixture((body)=>({status:200,body:final(body.model,'primary reply')}));let fallback=0;const client={chat:async(req:any)=>{fallback++;return final(req.model,'fallback reply') as any;}};
  try{await env({GEMINI_API_KEY:'fixture-key-not-real',GEMINI_MODEL:'gemini-test-fixture',GEMINI_BASE_URL:gemini.url},async()=>{
    const router=new TurnProviderRouter(client);const req={model:'openai/gpt-oss-20b',messages:[],stream:false as const,max_tokens:10,temperature:0,top_p:1};const answer=await router.chat(req);assert.equal(answer.model,'gemini-test-fixture');assert.equal(router.provider,'gemini');assert.equal(fallback,0);
    await env({GEMINI_API_KEY:undefined},async()=>{const disabled=new TurnProviderRouter(client);await disabled.chat(req);assert.equal(disabled.provider,'vllm');assert.equal(fallback,1);});
  });}finally{await gemini.close();}
}));

test('provider HTTP fixtures: 401/402/503 errors and timeout use fallback once; disabling fallback prevents fallback',async()=>env(settings,async()=>{
  const req={model:'openai/gpt-oss-20b',messages:[],stream:false as const,max_tokens:10,temperature:0,top_p:1};
  for(const status of [401,402,503]){
    const primary=await providerFixture(()=>({status}));let calls=0;
    try{await env({GEMINI_API_KEY:'fixture-key-not-real',GEMINI_MODEL:'gemini-test-fixture',GEMINI_BASE_URL:primary.url},async()=>{
      const fallback={chat:async()=>{calls++;return final(req.model,'fallback') as any;}};
      const router=new TurnProviderRouter(fallback);await router.chat(req);await router.chat(req);assert.equal(calls,2);assert.equal(router.fallbackReason,`HTTP ${status}`);assert.equal(router.provider,'vllm');
      await env({AUTO_FALLBACK:'false'},async()=>{await assert.rejects(new TurnProviderRouter(fallback).chat(req));assert.equal(calls,2);});
    });}finally{await primary.close();}
  }
  const app=express();app.post('/chat/completions',(_req,res)=>{setTimeout(()=>{if(!res.destroyed)res.json(final('gemini-test-fixture','late'));},100);});const primary=await listen(app);
  try{await env({GEMINI_API_KEY:'fixture-key-not-real',GEMINI_MODEL:'gemini-test-fixture',GEMINI_BASE_URL:primary.url},async()=>{
    const router=new TurnProviderRouter({chat:async()=>final(req.model,'fallback') as any},fetch,process.env,20);await router.chat(req);assert.equal(router.provider,'vllm');assert.equal(router.fallbackReason,'Timeout');
  });}finally{await primary.close();}
}));


test('AI Studio local API mode and authenticated HTTP REST adapter: same scoped registry, no remote MCP URL',async()=>env({...settings,MCP_CLIENT_MODE:'local-api'},async()=>{
  const s=await setup();try{
    const direct=await connectMcpConversation();assert.ok(direct.tools.some(t=>t.name==='ars360_relation'));const d=await direct.execute('ars360_relation',{a:350,b:10});assert.equal(d.trace.ok,true);assert.equal((d.result as any).angularDistanceDeg,20);await direct.close();
    const tools=await fetch(s.host.url+'/api/mcp/tools',{headers:headers()});assert.equal(tools.status,200);assert.ok((await tools.json() as any).tools.some((t:any)=>t.name==='lambda_algebra97'));
    const post=(body:unknown,token=TOKEN,key='test-idempotency-00001')=>fetch(s.host.url+'/api/mcp/call',{method:'POST',headers:{...headers(token),'Idempotency-Key':key},body:JSON.stringify(body)});
    const body={name:'lambda_algebra97',arguments:{x:7,sum:10}};const a=await post(body);const b=await post(body);assert.equal(a.status,200);const response=await a.json() as any;assert.equal(response.result.y,3);assert.deepEqual(response,await b.json());
    assert.equal((await post({name:'lambda_algebra97',arguments:{x:1,sum:2}})).status,409);assert.equal((await post(body,'wrong')).status,401);const bodyOnly=await fetch(s.host.url+'/api/mcp/call',{method:'POST',headers:headers(),body:JSON.stringify({...body,requestId:'body-key-001'})});assert.equal((await bodyOnly.json() as any).result.y,3);
    const write=await post({name:'memory_create',arguments:{key:'forbidden',value:'x'}},WRITE,'write-disabled-001');assert.equal((await write.json() as any).ok,false);assert.equal(s.getWrites(),0);
  }finally{await s.close();}
}));


test('authenticated assistant collaboration adapter invokes the configured handler once, not recursively',async()=>env({...settings,MCP_CLIENT_MODE:'local-api',MCP_SI_ASK_ENABLED:'true'},async()=>{
  let calls=0;const s=await setup(async(question,context)=>{calls++;return {reply:question+' '+context,source:'test handler fixture'};});
  const client=new LocalMcpClient(s.host.url+'/mcp',TOKEN);try{await client.initialize();assert.ok((await client.listTools()).some(t=>t.name==='si_ask'));const r=await client.callTool('si_ask',{question:'hello',context:'explicit context'});assert.equal(r.isError,false);assert.equal(result(r).reply,'hello explicit context');
  const direct=await connectMcpConversation();assert.ok(!direct.tools.some(t=>t.name==='si_ask'||t.name==='memory_read'||t.name==='files_read'));assert.equal((await direct.execute('si_ask',{question:'recursive'})).trace.ok,false);await direct.close();
  const operator=await connectMcpConversation(true);assert.ok(operator.tools.some(t=>t.name==='memory_read'));assert.ok(!operator.tools.some(t=>t.name==='si_ask'));await operator.close();
  const headersWithKey={...headers(),'Idempotency-Key':'si-ask-fixture-001'};const body=JSON.stringify({name:'si_ask',arguments:{question:'once'}});const send=()=>fetch(s.host.url+'/api/mcp/call',{method:'POST',headers:headersWithKey,body});const [a,b]=await Promise.all([send(),send()]);assert.deepEqual(await a.json(),await b.json());assert.equal(calls,2);
  }finally{await client.close();await s.close();}
}));


test('local MCP refuses credentials reused by backend or private relay scopes',async()=>env(settings,async()=>{
  const s=await setup();
  try{
    for(const field of ['BACKEND_AUTH_TOKEN','RELAY_AGENT_TOKEN','RELAY_CHATGPT_TOKEN']){
      await env({[field]:TOKEN},async()=>{
        const response=await fetch(s.host.url+'/mcp',{method:'POST',headers:headers(),body:JSON.stringify(rpc('tools/list'))});
        assert.equal(response.status,401);
      });
      await env({[field]:WRITE},async()=>{
        const response=await fetch(s.host.url+'/mcp',{method:'POST',headers:headers(WRITE),body:JSON.stringify(rpc('tools/list'))});
        assert.equal(response.status,401);
      });
    }
  }finally{await s.close();}
}));
