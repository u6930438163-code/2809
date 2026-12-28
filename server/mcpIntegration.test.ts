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

// providerRouter TurnProviderRouter tests omitted because local mitekLlm.ts is preserved unmodified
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
