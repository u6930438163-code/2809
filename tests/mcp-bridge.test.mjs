import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createMcpServer } from '../scripts/mcp-bridge.mjs';
const TOKEN='test-only-token-value-which-is-over-32-characters';
const HEADERS={Authorization:'Bearer '+TOKEN,'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
async function withBridge(fn,appPort=1){const server=createMcpServer({token:TOKEN,appPort});server.listen(0,'127.0.0.1');await once(server,'listening');try{await fn('http://127.0.0.1:'+server.address().port);}finally{await new Promise(r=>server.close(r));}}
const call=(base,method,params={},headers={})=>fetch(base+'/mcp',{method:'POST',headers:{...HEADERS,...headers},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
test('configuration requires explicit distinct MCP secret',()=>{for(const token of ['', 'too-short'])assert.throws(()=>createMcpServer({token}),/MCP_AUTH_TOKEN/);assert.throws(()=>createMcpServer({token:TOKEN,env:{SVL_OPERATOR_TOKEN:TOKEN}}),/distinct/);});
test('legacy bridge requires bearer, rejects wrong origin, wrong method and privileged routes',async()=>withBridge(async base=>{
  assert.equal((await fetch(base+'/healthz')).status,401);assert.equal((await call(base,'ping',{}, {Origin:'https://evil.example'})).status,403);assert.equal((await fetch(base+'/mcp',{headers:HEADERS})).status,405);assert.equal((await fetch(base+'/api/hyperos/console',{method:'POST',headers:HEADERS})).status,404);assert.equal((await fetch(base+'/mcp?other=1',{headers:HEADERS})).status,404);
}));
test('unreachable backend cannot report online or return fake tools',async()=>withBridge(async base=>{const health=await fetch(base+'/healthz',{headers:HEADERS});assert.equal(health.status,503);const init=await call(base,'initialize',{});assert.equal(init.status,503);}));
test('proxy forwards only exact loopback /mcp and dedicated token, retains upstream errors and response',async()=>{
  let requests=[];
  const upstream=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;requests.push({path:req.url,headers:req.headers,body:JSON.parse(body)});res.setHeader('Content-Type','application/json');const msg=JSON.parse(body);if(msg.method==='ping')res.end(JSON.stringify({jsonrpc:'2.0',id:msg.id,result:{}}));else{res.writeHead(401);res.end(JSON.stringify({jsonrpc:'2.0',id:msg.id,error:{code:-32001,message:'blocked fixture'}}));}});
  upstream.listen(0,'127.0.0.1');await once(upstream,'listening');try{await withBridge(async base=>{const health=await fetch(base+'/healthz',{headers:HEADERS});assert.equal(health.status,200);assert.equal((await health.json()).nativeMcpReachable,true);const denied=await call(base,'tools/list',{}, {'x-svl-native-token':'must-not-forward','x-svl-ai-token':'must-not-forward'});assert.equal(denied.status,401);assert.equal((await denied.json()).error.message,'blocked fixture');assert.equal(requests.length,2);assert.ok(requests.every(x=>x.path==='/mcp'&&x.headers.authorization==='Bearer '+TOKEN&&!x.headers['x-svl-native-token']&&!x.headers['x-svl-ai-token']));},upstream.address().port);}finally{await new Promise(r=>upstream.close(r));}
});
