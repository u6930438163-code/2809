import test from 'node:test';
import assert from 'node:assert/strict';
import { handleWorkerPreviewRelay } from './previewRelay';
import type { System2810Env } from './types';
test('public relay clients cannot invoke internal store-direct or forge a completion',async()=>{
  let calls=0;
  const token='c'.repeat(43);
  const env={MCP_AUTH_TOKEN:token,RELAY_AGENT_TOKEN:'a'.repeat(43),SYSTEM_2810_DO:{idFromName:()=>({}),get:()=>({fetch:async()=>{calls++;return Response.json({ok:true});}})}} as unknown as System2810Env;
  const request=new Request('https://system-2810.bastilla-u6930438163.workers.dev/api/relay/store-direct',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({result:{reply:'fake'}})});
  const result=await handleWorkerPreviewRelay(request,env);
  assert.equal(result.status,404);
  assert.equal(calls,0);
});
