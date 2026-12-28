import {test} from 'node:test';
import assert from 'node:assert/strict';
import {forwardPreviewRelay,PreviewRelayCoordinator} from './previewRelay';
import {handleMcpStreamableHttpRequest} from './mcpServer';
import {createPreviewRelayAgent,PREVIEW_EDGE,previewRelayCredentials,probePreviewRelayAgent} from '../server/previewRelay';
import type {CfDurableObjectStorage,ShipWorkerEnv} from './types';
const client='c'.repeat(48),agent='a'.repeat(48),backend='b'.repeat(48),id='request_0123456789';
function fixture(){let now=Date.now();const m=new Map<string,unknown>();const storage:CfDurableObjectStorage={async get<T>(k:string){return structuredClone(m.get(k)) as T},async put(k,v){m.set(k,structuredClone(v));},async delete(k){return m.delete(k)},async list(){return new Map()},async setAlarm(){}};let d=new PreviewRelayCoordinator(storage,()=>now);const env:ShipWorkerEnv={MCP_AUTH_TOKEN:client,RELAY_AGENT_TOKEN:agent,BACKEND_AUTH_TOKEN:backend,SHIP_AGENT_DO:{idFromName:n=>({toString:()=>n}),get:()=>({fetch:(input,init)=>d.fetch(new Request(input,init))})}};function send(path:string,token:string,body?:unknown){return forwardPreviewRelay(new Request(PREVIEW_EDGE+path,{method:body===undefined?'GET':'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),env);}return {send,env,advance:(ms:number)=>now+=ms,restart:()=>d=new PreviewRelayCoordinator(storage,()=>now),snapshot:()=>JSON.stringify([...m])};}
test('relay denies missing and confused credentials and does not fabricate online status',async()=>{const f=fixture();assert.equal((await f.send('/api/relay/agent/poll',client,{})).status,401);assert.equal((await f.send('/api/relay/ask',agent,{requestId:id,question:'Hello'})).status,403);assert.equal((await f.send('/api/relay/ask',client,{requestId:id,question:'Hello'})).status,503);assert.equal((await (await f.send('/api/relay/status',client)).json()).agentOnline,false);f.env.RELAY_AGENT_TOKEN=client;assert.equal((await f.send('/api/relay/status',client)).status,503);});
test('real relay handler round trip, dedup and result, with transport fixture not live inference',async()=>{const f=fixture();let calls=0;const transport:typeof fetch=async(input,init)=>forwardPreviewRelay(new Request(input,init),f.env);const runner=createPreviewRelayAgent(async(q,c)=>{calls++;assert.equal(q,'hello');assert.equal(c,'context');return {reply:'fixture answer',model:'fixture',provider:'fixture'}},transport,{MCP_AUTH_TOKEN:client,RELAY_AGENT_TOKEN:agent,BACKEND_AUTH_TOKEN:backend});assert.equal(await runner.tick(),true);assert.equal((await f.send('/api/relay/ask',client,{requestId:id,question:'hello',context:'context'})).status,202);assert.equal((await f.send('/api/relay/ask',client,{requestId:id,question:'different'})).status,409);assert.equal((await f.send('/api/relay/ask',client,{requestId:id,question:'hello',context:'context'})).status,202);f.restart();assert.equal(await runner.tick(),true);assert.equal(await runner.tick(),true);assert.equal(calls,1);const result=await (await f.send('/api/relay/result',client,{requestId:id})).json();assert.equal(result.state,'done');assert.equal(result.result.reply,'fixture answer');assert.equal((await f.send('/api/relay/ask',client,{requestId:id,question:'hello',context:'context'})).status,200);assert.equal(calls,1);assert.equal(f.snapshot().includes('"question"'),false);f.advance(11*60_000);assert.equal((await f.send('/api/relay/result',client,{requestId:id})).status,410);assert.equal(f.snapshot().includes('fixture answer'),false);});
test('lost claim never automatically re-runs and stale completion is rejected',async()=>{const f=fixture();await f.send('/api/relay/agent/poll',agent,{});await f.send('/api/relay/ask',client,{requestId:id,question:'hello'});const p=await (await f.send('/api/relay/agent/poll',agent,{})).json();assert.equal(p.job.requestId,id);f.restart();assert.equal((await (await f.send('/api/relay/agent/poll',agent,{})).json()).job,null);f.advance(91_000);assert.equal((await (await f.send('/api/relay/agent/poll',agent,{})).json()).job,null);assert.equal((await f.send('/api/relay/agent/complete',agent,{requestId:id,claim:p.job.claim,success:false})).status,409);assert.equal((await (await f.send('/api/relay/result',client,{requestId:id})).json()).state,'expired');});
test('agent credential cannot be derived from client token',()=>{assert.equal(previewRelayCredentials({MCP_AUTH_TOKEN:client,BACKEND_AUTH_TOKEN:backend}),null);assert.equal(previewRelayCredentials({MCP_AUTH_TOKEN:client,BACKEND_AUTH_TOKEN:backend,RELAY_AGENT_TOKEN:client}),null);});
test('MCP si2809_status, si2809_ask and si2809_result work over authenticated Streamable HTTP',async()=>{
  const f=fixture();
  const mcpCall=async(token:string,method:string,params:Record<string,unknown>={},rpcId=1)=>{
    const res=await handleMcpStreamableHttpRequest(new Request(PREVIEW_EDGE+'/mcp',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:rpcId,method,params})}),f.env);
    return {status:res.status,json:await res.json() as any};
  };
  assert.equal((await mcpCall(agent,'tools/list')).status,403);
  const list=await mcpCall(client,'tools/list');
  assert.equal(list.status,200);
  const names=list.json.result.tools.map((t:any)=>t.name);
  assert.ok(names.includes('si2809_status')&&names.includes('si2809_ask')&&names.includes('si2809_result'));
  const st0=JSON.parse((await mcpCall(client,'tools/call',{name:'si2809_status',arguments:{}})).json.result.content[0].text);
  assert.equal(st0.agentOnline,false);
  const transport:typeof fetch=async(input,init)=>forwardPreviewRelay(new Request(input,init),f.env);
  const runner=createPreviewRelayAgent(async(q)=>({reply:`ECHO:${q}`,model:'fixture',provider:'fixture'}),transport,{MCP_AUTH_TOKEN:client,RELAY_AGENT_TOKEN:agent,BACKEND_AUTH_TOKEN:backend});
  assert.equal(await runner.tick(),true);
  const askRes=await mcpCall(client,'tools/call',{name:'si2809_ask',arguments:{question:'Odpowiedz: OK'}});
  assert.equal(askRes.json.result.isError,false);
  const askData=JSON.parse(askRes.json.result.content[0].text);
  assert.equal(askData.state,'queued');
  assert.ok(typeof askData.requestId==='string'&&askData.requestId.length>=16);
  assert.equal(await runner.tick(),true);
  assert.equal(runner.getStatus().jobsCompleted,1);
  const resData=JSON.parse((await mcpCall(client,'tools/call',{name:'si2809_result',arguments:{requestId:askData.requestId}})).json.result.content[0].text);
  assert.equal(resData.state,'done');
  assert.equal(resData.result.reply,'ECHO:Odpowiedz: OK');
  const badAsk=await mcpCall(client,'tools/call',{name:'si2809_ask',arguments:{question:'   '}});
  assert.equal(badAsk.json.result.isError,true);
});

test('private ChatGPT token authorizes only the text relay and never broader MCP or agent operations', async () => {
  const f = fixture();
  const site = 's'.repeat(48);
  f.env.RELAY_CHATGPT_TOKEN = site;
  const status = await f.send('/api/relay/status', site);
  assert.equal(status.status, 200);
  assert.equal((await status.json()).agentOnline, false);
  assert.equal((await f.send('/api/relay/agent/poll', site, {})).status, 401);
  assert.equal((await f.send('/api/relay/agent/complete', site, {})).status, 401);

  const mcp = await handleMcpStreamableHttpRequest(new Request(PREVIEW_EDGE + '/mcp', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + site, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  }), f.env);
  assert.equal(mcp.status, 403);

  const transport: typeof fetch = async (input, init) => forwardPreviewRelay(new Request(input, init), f.env);
  const runner = createPreviewRelayAgent(async (q) => ({ reply: 'Fixture: ' + q, model: 'fixture', provider: 'fixture' }), transport,
    { MCP_AUTH_TOKEN: client, RELAY_AGENT_TOKEN: agent, BACKEND_AUTH_TOKEN: backend });
  assert.equal(await runner.tick(), true);
  assert.equal((await f.send('/api/relay/ask', site, { requestId: id, question: 'hello' })).status, 202);
  assert.equal(await runner.tick(), true);
  const result = await (await f.send('/api/relay/result', site, { requestId: id })).json();
  assert.equal(result.state, 'done');
  assert.equal(result.result.reply, 'Fixture: hello');
  const wrong = 'w'.repeat(48);
  f.env.RELAY_CHATGPT_TOKEN = agent;
  assert.equal((await f.send('/api/relay/status', agent)).status, 403);
  f.env.RELAY_CHATGPT_TOKEN = backend;
  assert.equal((await f.send('/api/relay/status', backend)).status, 403);
  f.env.MCP_WRITE_TOKEN = wrong;
  f.env.MCP_ALLOW_WRITES = 'true';
  f.env.RELAY_CHATGPT_TOKEN = wrong;
  assert.equal((await f.send('/api/relay/status', wrong)).status, 403);
  f.env.RELAY_CHATGPT_TOKEN = site;
  f.env.CF_ACCESS_CLIENT_ID = 'required-id';
  assert.equal((await f.send('/api/relay/status', site)).status, 503);
});


test('authentication probe on actual Worker handler never advances heartbeat or claims pending jobs',async()=>{
  const f=fixture();
  const transport:typeof fetch=async(input,init)=>forwardPreviewRelay(new Request(input,init),f.env);
  assert.equal(await probePreviewRelayAgent(agent,transport),'AUTHENTICATED');
  assert.equal((await (await f.send('/api/relay/status',client)).json()).agentOnline,false);
  assert.equal(await probePreviewRelayAgent('wrong'.repeat(10),transport),'TOKEN_MISMATCH');
  await f.send('/api/relay/agent/poll',agent,{});
  assert.equal((await f.send('/api/relay/ask',client,{requestId:id,question:'hello'})).status,202);
  f.advance(1000);
  const before=f.snapshot();
  assert.equal(await probePreviewRelayAgent(agent,transport),'AUTHENTICATED');
  assert.equal(f.snapshot(),before);
  const poll=await (await f.send('/api/relay/agent/poll',agent,{})).json();
  assert.equal(poll.job.requestId,id);
});
