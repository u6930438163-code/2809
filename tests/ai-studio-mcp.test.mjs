import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createAiStudioGateway } from '../scripts/ai-studio-mcp.mjs';
const TOKEN='safe-test-secret-32-chars-mcp-gateway-test-2026';
async function withGateway(fn){const server=createAiStudioGateway({token:TOKEN,appPort:1});server.listen(0,'127.0.0.1');await once(server,'listening');try{await fn('http://127.0.0.1:'+server.address().port);}finally{await new Promise(r=>server.close(r));}}
const headers={Authorization:'Bearer '+TOKEN,'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
test('AI Studio compatibility gateway refuses missing or weak explicit secret',()=>{assert.throws(()=>createAiStudioGateway({token:''}),/MCP_AUTH_TOKEN/);assert.throws(()=>createAiStudioGateway({token:'weak'}),/MCP_AUTH_TOKEN/);});
test('AI Studio alias requires auth and reports absent native backend as unavailable, never READY',async()=>withGateway(async base=>{assert.equal((await fetch(base+'/healthz')).status,401);assert.equal((await fetch(base+'/healthz',{headers})).status,503);const bad=await fetch(base+'/mcp',{method:'POST',headers:{...headers,Authorization:'Bearer bad'},body:'{}'});assert.equal(bad.status,401);const unavail=await fetch(base+'/mcp',{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{}})});assert.equal(unavail.status,503);}));
test('AI Studio alias does not expose privileged SVL routes',async()=>withGateway(async base=>{assert.equal((await fetch(base+'/api/hyperos/console',{method:'POST',headers})).status,404);assert.equal((await fetch(base+'/mcp',{headers})).status,405);assert.equal((await fetch(base+'/sse',{headers})).status,404);}));
