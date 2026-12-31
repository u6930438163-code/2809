import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { request } from 'node:http';
import { createNativeMcpRouter } from '../src/lib/nativeMcp.ts';
import { nativeOperatorAuth } from '../src/lib/nativeOperatorAuth.ts';
import { createMcpServer } from '../scripts/mcp-bridge.mjs';
const TOKEN='test-mcp-secret-1234567890-abcdefghijklmnopqrstuvwxyz';
const OPERATOR='test-operator-0987654321-abcdefghijklmnopqrstuvwxyz';
const ENV={SVL_NATIVE_MODE:'true',MCP_AUTH_TOKEN:TOKEN,SVL_OPERATOR_TOKEN:OPERATOR};
async function withNative(fn,env=ENV,fetcher){
  const app=express();app.use('/mcp',createNativeMcpRouter({env,fetcher}));app.use(nativeOperatorAuth);app.get('/operator-only',(_req,res)=>res.json({ok:true}));
  const old=process.env.SVL_NATIVE_MODE;const oldOp=process.env.SVL_OPERATOR_TOKEN;process.env.SVL_NATIVE_MODE='true';process.env.SVL_OPERATOR_TOKEN=OPERATOR;
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  try{await fn(`http://127.0.0.1:${server.address().port}`,server.address().port);}finally{await new Promise(r=>server.close(r));if(old===undefined)delete process.env.SVL_NATIVE_MODE;else process.env.SVL_NATIVE_MODE=old;if(oldOp===undefined)delete process.env.SVL_OPERATOR_TOKEN;else process.env.SVL_OPERATOR_TOKEN=oldOp;}
}
const headers={Authorization:'Bearer '+TOKEN,'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
const call=(base,method,params={},extra={},id=1)=>fetch(base+'/mcp',{method:'POST',headers:{...headers,...extra},body:JSON.stringify({jsonrpc:'2.0',...(id===null?{}:{id}),method,params})});
const data=async(r)=>{assert.equal(r.status,200);const j=await r.json();assert.equal(j.jsonrpc,'2.0');assert.equal(j.id,1);assert.ok(j.result,JSON.stringify(j));return j.result;};
const tool=async(base,name,args={})=>{const r=await data(await call(base,'tools/call',{name,arguments:args}));return {result:r,value:JSON.parse(r.content[0].text)};};
const rawStatus=(base,extra)=>new Promise((resolve,reject)=>{const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'ping'});const req=request(base+'/mcp',{method:'POST',headers:{...headers,'Content-Length':Buffer.byteLength(body),...extra}},res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);req.end(body);});
const init={protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'test',version:'1'}};
test('real loopback SDK Streamable HTTP initialize, notification, ping, list, report and resource read',async()=>withNative(async base=>{
  const initialized=await data(await call(base,'initialize',init));assert.equal(initialized.protocolVersion,'2025-11-25');assert.ok(initialized.capabilities.tools);assert.ok(initialized.capabilities.resources);
  assert.equal((await call(base,'notifications/initialized',{}, {},null)).status,202);
  assert.deepEqual(await data(await call(base,'ping')),{});
  const list=await data(await call(base,'tools/list'));assert.deepEqual(list.tools.map(t=>t.name).sort(),['host_inspect','named_host_report','svl_agents','svl_ai_status','svl_bridge_status','svl_system_status'].sort());assert.ok(list.tools.every(t=>t.annotations.readOnlyHint));
  const agents=(await tool(base,'svl_agents')).value;assert.deepEqual(agents.agents.map(x=>x.name),['Bastilla Mitek']);assert.equal(agents.liveWorkersVerified,false);
  const host=(await tool(base,'host_inspect')).value;assert.ok(host.hostname);assert.ok(host.cpuCores>0);assert.ok(host.ramTotalMb>0);assert.equal(host.target,'NATIVE_LOCAL_RUNTIME');
  const status=(await tool(base,'svl_system_status')).value;assert.equal(status.readOnly,true);assert.equal(status.model.configured,false);assert.equal(status.model.lastEvidence,null);
  const resources=await data(await call(base,'resources/list'));assert.deepEqual(resources.resources.map(x=>x.uri).sort(),['bastilla://ai','bastilla://host','bastilla://status']);
  const got=await data(await call(base,'resources/read',{uri:'bastilla://host'}));assert.equal(JSON.parse(got.contents[0].text).hostname,host.hostname);
  const disabled=await tool(base,'named_host_report',{name:'Mitek_1'});assert.equal(disabled.result.isError,true);assert.equal(disabled.value.code,'NAMED_REPORTS_DISABLED');
  const invalid=await call(base,'tools/call',{name:'host_inspect',arguments:{command:'ls'}});assert.ok((await invalid.json()).result?.isError||invalid.status>=400);
  const blocked=await call(base,'tools/call',{name:'execute_shell',arguments:{}});const blockedJson=await blocked.json();assert.ok(blockedJson.error||blockedJson.result?.isError||blocked.status>=400);
}));
test('auth is separate, host and Origin guarded, no route fallthrough',async()=>withNative(async base=>{
  for(const auth of ['',`Bearer ${OPERATOR}`,`Basic ${Buffer.from('bastilla:'+OPERATOR).toString('base64')}`])assert.equal((await call(base,'ping',{}, {Authorization:auth})).status,401);
  assert.equal((await call(base,'ping',{}, {Origin:'https://evil.example'})).status,403);
  assert.equal(await rawStatus(base,{Host:'evil.example'}),403);
  assert.equal(await rawStatus(base,{'Sec-Fetch-Site':'cross-site'}),403);
  assert.equal((await fetch(base+'/operator-only',{headers})).status,401);
  assert.equal((await fetch(base+'/mcp/unknown',{headers})).status,404);
  assert.equal((await fetch(base+'/mcp?token=anything',{headers})).status,404);
  assert.equal((await fetch(base+'/mcp',{headers})).status,405);
  assert.equal((await fetch(base+'/mcp',{method:'POST',headers:{...headers,'Content-Type':'text/plain'},body:'x'})).status,415);
  assert.equal((await fetch(base+'/mcp',{method:'POST',headers,body:'{"large":"'+'a'.repeat(70000)+'"}'})).status,413);
  const batch=await fetch(base+'/mcp',{method:'POST',headers,body:'[]'});assert.equal(batch.status,400);
}));
test('missing, reused, disabled token and non-native mode fail closed',async()=>{
  for(const env of [{...ENV,MCP_AUTH_TOKEN:undefined},{...ENV,MCP_AUTH_TOKEN:OPERATOR},{...ENV,MCP_ENABLED:'false'}])await withNative(async base=>assert.equal((await call(base,'ping')).status,503),env);
  await withNative(async base=>assert.equal((await call(base,'ping')).status,404),{...ENV,SVL_NATIVE_MODE:'false'});
});
test('named report fixture reports actual observed HTTP statuses and omits secrets; unknown host rejected',async()=>{
  const seen=[];const fixture=async(url,init)=>{seen.push({url,method:init.method,headers:init.headers});return new Response(JSON.stringify({ok:true,runtime:'fixture',sha:'testsha',secret:TOKEN}),{status:200,headers:{'content-type':'application/json'}});};
  await withNative(async base=>{
    const report=await tool(base,'named_host_report',{name:'Mitek_1'});assert.equal(report.value[0].name,'Mitek_1');assert.ok(report.value[0].observations.some(o=>o.httpStatus===200));assert.equal(JSON.stringify(report).includes(TOKEN),false);assert.equal(seen.length,4);
    assert.ok(seen.every(x=>x.method==='GET'&&(x.url.startsWith('https://mitek-1.')||x.url.startsWith('https://api.github.com/repos/'))));assert.ok(seen.some(x=>x.url.endsWith('/api/studio/status')));assert.ok(!seen.some(x=>x.url.endsWith('/api/health')||x.url.endsWith('/api/status')));
    const ebon=await tool(base,'named_host_report',{name:'ebon_hawk_28'});assert.equal(ebon.value[0].observations[0].code,'EXPLICIT_MCP_URL_OR_READ_TOKEN_MISSING');
    const bad=await call(base,'tools/call',{name:'named_host_report',arguments:{name:'https://other.invalid'}});assert.ok((await bad.json()).result?.isError||bad.status>=400);assert.equal(seen.length,4);
  },{...ENV,MCP_NAMED_REPORTS_ENABLED:'true'},fixture);
});
test('compatibility port forwards only dedicated auth to real native SDK endpoint',async()=>withNative(async(_base,port)=>{
  const proxy=createMcpServer({token:TOKEN,appPort:port,env:ENV});proxy.listen(0,'127.0.0.1');await once(proxy,'listening');const base='http://127.0.0.1:'+proxy.address().port;
  try{assert.equal((await fetch(base+'/healthz',{headers})).status,200);assert.equal((await data(await call(base,'initialize',init))).serverInfo.name,'bastilla-os-native-mcp');assert.deepEqual((await tool(base,'svl_agents')).value.agents.map(a=>a.name),['Bastilla Mitek']);}
  finally{await new Promise(r=>proxy.close(r));}
}));


test('opt-in text MCP uses only Bastilla provider, no history or agent tools and report policy holds',async()=>{
 let calls=0;const env={...ENV,MCP_TEXT_CHAT_ENABLED:'true',GEMINI_API_KEY:'test-configured-provider-identifier'};
 const fixture=async(url,init)=>{calls++;assert.match(url,/generativelanguage\.googleapis\.com/);const body=JSON.parse(init.body);assert.equal(body.contents.length,1);assert.equal(body.tools,undefined);return Response.json({modelVersion:'gemini-3.5-flash-lite',candidates:[{content:{parts:[{text:'fixture only'}]}}]});};
 await withNative(async base=>{
  const list=await data(await call(base,'tools/list'));assert.ok(list.tools.some(t=>t.name==='bastilla_ask'));
  const blocked=await tool(base,'bastilla_ask',{question:'Raport Mitek_1'});assert.equal(blocked.result.isError,true);assert.equal(calls,0);
  const result=await tool(base,'bastilla_ask',{question:'test'});assert.equal(result.value.agent,'Bastilla Mitek');assert.equal(result.value.evidence.provider,'gemini');assert.equal(result.value.evidence.actualModel,'gemini-3.5-flash-lite');assert.equal(calls,1);
 },env,fixture);
});
