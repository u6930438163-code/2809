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
  const list=await data(await call(base,'tools/list'));assert.deepEqual(list.tools.map(t=>t.name).sort(),['host_inspect','named_host_report','svl_agents','svl_ai_status','svl_bridge_status','svl_system_status','spherical_mcp','portal_mesh'].sort());assert.ok(list.tools.every(t=>t.annotations.readOnlyHint));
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

test('spherical MCP catalog is the actual SDK registry with deterministic unit vectors and explicit Antysphere',async()=>withNative(async base=>{
  const listed=(await data(await call(base,'tools/list'))).tools;
  const {value:catalog}=await tool(base,'spherical_mcp',{action:'catalog'});assert.equal(catalog.ok,true);assert.equal(catalog.executed,false);
  assert.deepEqual(catalog.center.coordinate,[0,0,0]);assert.equal(catalog.center.entryTool,'spherical_mcp');
  assert.deepEqual(catalog.nodes.map(n=>n.name).sort(),listed.map(n=>n.name).sort());
  for(const node of catalog.nodes){assert.equal(node.registered,true);assert.ok(Math.abs(Math.hypot(...node.vector)-1)<1e-12);assert.match(node.schemaSha256,/^[a-f0-9]{64}$/);assert.deepEqual(node.inputSchema,listed.find(t=>t.name===node.name).inputSchema);}
  assert.ok(catalog.antisphere.unavailable.some(n=>n.name==='named_host_report'&&n.reason==='NAMED_REPORTS_DISABLED'));assert.ok(catalog.antisphere.blockedReportTargets.some(n=>n.name==='ebon_hawk_28'));
  assert.ok(catalog.edges.every(e=>Number.isFinite(e.angleDegrees)&&e.angleDegrees>=0&&e.angleDegrees<=180));assert.ok(!catalog.edges.some(e=>e.from==='named_host_report'||e.to==='named_host_report'));
  assert.ok(!JSON.stringify(catalog).includes(TOKEN));assert.ok(!JSON.stringify(catalog).includes(OPERATOR));
  const repeat=(await tool(base,'spherical_mcp',{action:'catalog'})).value;assert.equal(repeat.graphSha256,catalog.graphSha256);assert.deepEqual(repeat.nodes,catalog.nodes);
}));

test('spherical planner uses bounded explicit paths, same-scope safe alternatives and no hidden execution',async()=>withNative(async base=>{
  const route=async(args)=>(await tool(base,'spherical_mcp',{action:'route',...args})).value;
  const host=await route({target:'host_inspect'});assert.equal(host.ok,true);assert.deepEqual(host.path,['spherical_mcp','host_inspect']);assert.equal(host.hops,1);assert.equal(host.executed,false);assert.equal(host.executionRequiresExplicitToolCall,true);assert.ok(host.alternatives.some(a=>a.tool==='svl_system_status'&&a.additionalData));
  const cover=await route({start:'host_inspect',target:'svl_system_status',maxHops:1});assert.equal(cover.ok,true);assert.deepEqual(cover.path,['host_inspect','svl_system_status']);
  const limit=await route({start:'svl_agents',target:'host_inspect',maxHops:1});assert.equal(limit.reason,'NO_ROUTE_WITHIN_BOUND');
  const via=await route({start:'svl_agents',target:'host_inspect',maxHops:2});assert.deepEqual(via.path,['svl_agents','spherical_mcp','host_inspect']);
  const denied=await route({target:'execute_shell'});assert.equal(denied.reason,'NOT_REGISTERED');assert.deepEqual(denied.alternatives,[]);
  const remote=await route({target:'named_host_report',scope:'remote-report',reportTarget:'Mitek_1'});assert.equal(remote.reason,'NAMED_REPORTS_DISABLED');assert.deepEqual(remote.alternatives,[]);
  const live=await tool(base,'host_inspect');assert.equal(live.value.target,'NATIVE_LOCAL_RUNTIME');assert.ok(live.value.cpuCores>0);
}));

test('spherical scope gates remote and text, no provider probes or calls in catalog/route',async()=>{
 let calls=0;const env={...ENV,MCP_NAMED_REPORTS_ENABLED:'true',MCP_TEXT_CHAT_ENABLED:'true',GEMINI_API_KEY:'test-configured-provider-identifier'};
 const fixture=async()=>{calls++;throw Error('planner must not call network');};
 await withNative(async base=>{
  const route=async(args)=>(await tool(base,'spherical_mcp',{action:'route',...args})).value;
  const catalog=(await tool(base,'spherical_mcp',{action:'catalog'})).value;
  const listed=(await data(await call(base,'tools/list'))).tools;assert.deepEqual(catalog.nodes.map(n=>n.name).sort(),listed.map(n=>n.name).sort());for(const node of catalog.nodes)assert.deepEqual(node.inputSchema,listed.find(t=>t.name===node.name).inputSchema);
  assert.equal(catalog.nodes.find(n=>n.name==='bastilla_ask').availabilityEvidence,'configured-not-probed');
  assert.ok(catalog.nodes.find(n=>n.name==='named_host_report').reportTargets.ebon_hawk_28.reason);
  assert.equal((await route({target:'named_host_report',reportTarget:'Mitek_1'})).reason,'SCOPE_BOUNDARY');
  assert.equal((await route({target:'named_host_report',scope:'remote-report'})).reason,'REPORT_TARGET_REQUIRED');
  assert.equal((await route({target:'named_host_report',scope:'remote-report',reportTarget:'ebon_hawk_28'})).reason,'EXPLICIT_MCP_URL_OR_READ_TOKEN_MISSING');
  const mitek=await route({target:'named_host_report',scope:'remote-report',reportTarget:'Mitek_1'});assert.equal(mitek.ok,true);assert.deepEqual(mitek.alternatives,[]);
  assert.equal((await route({target:'bastilla_ask'})).reason,'SCOPE_BOUNDARY');assert.equal((await route({target:'bastilla_ask',scope:'text-inference',start:'named_host_report'})).reason,'SCOPE_BOUNDARY');
  const ask=await route({target:'bastilla_ask',scope:'text-inference'});assert.equal(ask.ok,true);assert.deepEqual(ask.alternatives,[]);assert.equal(calls,0);
  const extra=await call(base,'tools/call',{name:'spherical_mcp',arguments:{action:'route',target:'host_inspect',execute:true}});assert.ok((await extra.json()).result?.isError||extra.status>=400);assert.equal(calls,0);
 },env,fixture);
 await withNative(async base=>{const catalog=(await tool(base,'spherical_mcp',{action:'catalog'})).value;assert.equal(catalog.nodes.find(n=>n.name==='bastilla_ask').available,false);const route=(await tool(base,'spherical_mcp',{action:'route',target:'bastilla_ask',scope:'text-inference'})).value;assert.equal(route.reason,'MODEL_NOT_CONFIGURED');},{...ENV,MCP_TEXT_CHAT_ENABLED:'true'},fixture);
});

test('lazy spherical registry reflects flag, provider and token changes on the next authenticated request',async()=>{
 const env={...ENV};let networkCalls=0;const fixture=async()=>{networkCalls++;throw Error('catalog must not call provider');};
 await withNative(async base=>{
  const catalog=async(token=TOKEN)=>{const j=await data(await call(base,'tools/call',{name:'spherical_mcp',arguments:{action:'catalog'}},{Authorization:'Bearer '+token}));return JSON.parse(j.content[0].text);};
  const initial=await catalog();assert.equal(initial.nodes.find(n=>n.name==='named_host_report').available,false);assert.ok(!initial.nodes.some(n=>n.name==='bastilla_ask'));
  env.MCP_NAMED_REPORTS_ENABLED='true';env.MCP_TEXT_CHAT_ENABLED='true';env.GEMINI_API_KEY='test-configured-provider-identifier';
  const configured=await catalog();assert.equal(configured.nodes.find(n=>n.name==='named_host_report').available,true);assert.equal(configured.nodes.find(n=>n.name==='bastilla_ask').availabilityEvidence,'configured-not-probed');assert.notEqual(initial.graphSha256,configured.graphSha256);assert.deepEqual(initial.nodes.find(n=>n.name==='host_inspect').vector,configured.nodes.find(n=>n.name==='host_inspect').vector);
  delete env.GEMINI_API_KEY;const unavailable=await catalog();assert.equal(unavailable.nodes.find(n=>n.name==='bastilla_ask').reason,'MODEL_NOT_CONFIGURED');
  delete env.MCP_TEXT_CHAT_ENABLED;delete env.MCP_NAMED_REPORTS_ENABLED;const reset=await catalog();assert.equal(reset.graphSha256,initial.graphSha256);
  const nextToken='rotated-mcp-token-1234567890-abcdefghijklmnopqrstuvwxyz';env.MCP_AUTH_TOKEN=nextToken;
  assert.equal((await call(base,'ping')).status,401);const fresh=await catalog(nextToken);assert.equal(fresh.graphSha256,initial.graphSha256);assert.equal(networkCalls,0);
 },env,fixture);
});

test('Portal Mesh native topology exposes actual K1 registry and direct read-only plans without transfer',async()=>withNative(async base=>{
 const listed=(await data(await call(base,'tools/list'))).tools;
 const facts=(await tool(base,'portal_mesh',{action:'topology'})).value;
 assert.equal(facts.ok,true);assert.equal(facts.topology.observedNativeNodes,1);assert.equal(facts.topology.observedPersistentPeerSessions,0);assert.equal(facts.topology.certificateMembership,0);assert.equal(facts.topology.certificatePortalPoint,null);assert.equal(facts.topology.certificateStateReason,'WAITING_FOR_PEERS');assert.equal(facts.physicalPathVerified,false);assert.equal(facts.mutualTlsVerified,false);
 assert.deepEqual(facts.capabilities.map(x=>x.name).sort(),listed.map(x=>x.name).sort());assert.ok(facts.candidates.every(x=>!x.verified));assert.ok(!JSON.stringify(facts).includes(TOKEN));
 const a=(await tool(base,'portal_mesh',{action:'route',tool:'host_inspect'})).value;const b=(await tool(base,'portal_mesh',{action:'route',tool:'host_inspect'})).value;
 assert.equal(a.selection,'LOCAL_DIRECT');assert.deepEqual(a.route.nodes,[facts.localNode.id]);assert.equal(a.route.networkHops,0);assert.equal(a.route.roundTripMs,null);assert.equal(a.executed,false);assert.equal(a.planId,b.planId);assert.notEqual(a.requestId,b.requestId);
 assert.equal((await tool(base,'portal_mesh',{action:'route',tool:'execute_shell'})).value.reason,'NOT_REGISTERED');
 assert.equal((await tool(base,'portal_mesh',{action:'route',tool:'named_host_report',scope:'local-read'})).value.reason,'SCOPE_BOUNDARY');
 assert.equal((await tool(base,'portal_mesh',{action:'route',target:'Mitek_1'})).value.reason,'EXPLICIT_PROBE_ROUTE_REQUIRED');
 assert.equal((await tool(base,'portal_mesh',{action:'probe_route',target:'Mitek_1',scope:'remote-report'})).value.reason,'NAMED_REPORTS_DISABLED');
 const extra=await call(base,'tools/call',{name:'portal_mesh',arguments:{action:'probe_route',target:'Mitek_1',scope:'remote-report',url:'https://example.com'}});assert.ok((await extra.json()).result?.isError||extra.status>=400);
}));

test('Portal Mesh dynamic probe gates disallow missing token, operator credential reuse, private and unsafe endpoints before external calls',async()=>{
 const env={...ENV,MCP_NAMED_REPORTS_ENABLED:'true'};
 await withNative(async base=>{
 const probe=async target=>(await tool(base,'portal_mesh',{action:'probe_route',target,scope:'remote-report'})).value;
 assert.equal((await probe('Mitek_1')).reason,'PORTAL_PROBES_DISABLED');
 env.MCP_PORTAL_MESH_PROBES_ENABLED='true';assert.equal((await probe('Mitek_1')).reason,'EXPLICIT_REPORT_ENDPOINT_OR_READ_TOKEN_MISSING');
 env.MITEK_1_REPORT_TOKEN=OPERATOR;assert.equal((await probe('Mitek_1')).reason,'REPORT_CREDENTIAL_SCOPE_CONFLICT');
 env.EBON_HAWK_28_MCP_URL='https://private.internal/mcp';env.EBON_HAWK_28_MCP_TOKEN='report-token-12345678901234567890123456789';assert.equal((await probe('ebon_hawk_28')).reason,'UNSAFE_ENDPOINT');
 env.EBON_HAWK_28_MCP_URL='https://example.com:8443/mcp';assert.equal((await probe('ebon_hawk_28')).reason,'UNSAFE_ENDPOINT');
 const noNetwork=(await tool(base,'portal_mesh',{action:'topology'})).value;assert.equal(noNetwork.topology.observedNativeNodes,1);assert.ok(noNetwork.candidates.every(c=>!c.verified));
 },env);
});
