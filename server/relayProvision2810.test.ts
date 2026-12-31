import test from 'node:test';
import assert from 'node:assert/strict';
import { provisionRelay2810, createRelayAutoProvisioner } from './relayProvision2810';
import { SYSTEM_2810_EDGE } from './relayEndpoint';
const env={PREVIEW_RELAY_EDGE_URL:SYSTEM_2810_EDGE,CLOUDFLARE_ACCOUNT_ID:'8b4fc8cc0b4ff64c37b130683d86face',CLOUDFLARE_API_TOKEN:'cf-fixture-only',RELAY_AGENT_TOKEN:'a'.repeat(43),RELAY_CHATGPT_TOKEN:'b'.repeat(43)};
test('new relay provisioning is dry-run by default and probes do not claim jobs',async()=>{
  let calls=0;
  const r=await provisionRelay2810({env,transport:async(u,init)=>{
    calls++;assert.equal(init?.redirect,'error');
    assert.ok(String(u).startsWith(SYSTEM_2810_EDGE));
    if(String(u).endsWith('/poll')){assert.equal(init?.body,'null');return Response.json({code:'INVALID_REQUEST'},{status:400});}
    return Response.json({ok:true,agentOnline:false});
  }});
  assert.equal(r.ok,true);assert.equal(calls,2);assert.deepEqual(r.changed,[]);
  assert.equal(r.verified?.agentOnline,false);
});
test('new relay repair touches only two distinct relay secrets and verifies after update',async()=>{
  let repaired=false;const names:string[]=[];
  const r=await provisionRelay2810({env,apply:true,transport:async(input,init)=>{
    const url=String(input);
    if(url.includes('api.cloudflare.com')){
      assert.equal(init?.method,'PUT');
      const body=JSON.parse(String(init?.body));names.push(body.name);
      if(names.length===2)repaired=true;
      return Response.json({success:true});
    }
    if(!repaired)return Response.json({code:url.endsWith('/poll')?'RELAY_AGENT_TOKEN_UNCONFIGURED':'RELAY_CLIENT_TOKENS_UNCONFIGURED'},{status:503});
    return url.endsWith('/poll')?Response.json({code:'INVALID_REQUEST'},{status:400}):Response.json({ok:true,agentOnline:false});
  }});
  assert.equal(r.ok,true);assert.deepEqual(names,['RELAY_AGENT_TOKEN','RELAY_CHATGPT_TOKEN']);assert.equal(JSON.stringify(r).includes(env.RELAY_AGENT_TOKEN),false);
});
test('no legacy worker or shared token can be modified',async()=>{
  const r=await provisionRelay2810({env:{...env,OPERATOR_TOKEN:env.RELAY_AGENT_TOKEN},apply:true,transport:async()=>{throw Error('must not fetch')}});
  assert.equal(r.ok,false);assert.deepEqual(r.changed,[]);
});


test('startup repair runs once, reconnects only after verified credentials',async()=>{
  let repaired=false;const names:string[]=[];let reconnected=0;
  const controller=createRelayAutoProvisioner({env:{...env,RELAY_CHATGPT_TOKEN:''},reconnect:async()=>{reconnected++;return true;},transport:async(input,init)=>{
    const url=String(input);
    if(url.includes('api.cloudflare.com')){
      const body=JSON.parse(String(init?.body));names.push(body.name);
      if(names.length===1)repaired=true;
      return Response.json({success:true});
    }
    if(!repaired)return Response.json({code:url.endsWith('/poll')?'RELAY_AGENT_TOKEN_UNCONFIGURED':'RELAY_CLIENT_TOKENS_UNCONFIGURED'},{status:503});
    return url.endsWith('/poll')?Response.json({code:'INVALID_REQUEST'},{status:400}):Response.json({ok:true,agentOnline:false});
  }});
  await Promise.all([controller.start(),controller.start()]);
  assert.deepEqual(names,['RELAY_AGENT_TOKEN']);
  assert.equal(reconnected,1);assert.equal(controller.status().state,'verified');assert.equal(controller.status().agentOnline,true);
  assert.ok(!JSON.stringify(controller.status()).includes(env.RELAY_AGENT_TOKEN));
});
test('startup repair skips legacy and missing durable credentials and does not rotate on ambiguous errors',async()=>{
  let calls=0;
  for(const candidate of [{...env,PREVIEW_RELAY_EDGE_URL:'https://ship-2809-edge.bastilla-u6930438163.workers.dev'},{...env,RELAY_AGENT_TOKEN:''}]){
    const c=createRelayAutoProvisioner({env:candidate,reconnect:async()=>{throw Error('must not reconnect')},transport:async()=>{calls++;throw Error('must not fetch')}});
    assert.notEqual((await c.start()).state,'verified');
  }
  assert.equal(calls,0);
  const c=createRelayAutoProvisioner({env,reconnect:async()=>false,transport:async input=>{
    assert.ok(String(input).startsWith(SYSTEM_2810_EDGE));
    return Response.json({code:'DURABLE_OBJECT_UNCONFIGURED'},{status:503});
  }});
  assert.equal((await c.start()).state,'failed');assert.deepEqual(c.status().changed,[]);
});


test('modern host provisioning requires manual per-host secrets and never rotates a peer credential', async () => {
  for (const hostEnv of [{RELAY_HOST_ID:'debian-2810'}, {RELAY_PRIMARY_HOST:'debian-2810'}, {RELAY_AISTUDIO_AGENT_TOKEN:'new-ai-fixture'}, {RELAY_DEBIAN_AGENT_TOKEN:'new-debian-fixture'}]) {
    const result = await provisionRelay2810({env:{...env,...hostEnv},apply:true,transport:async()=>{throw Error('must not fetch or update credentials');}});
    assert.equal(result.ok,false); assert.deepEqual(result.errors,['MANUAL_PER_HOST_SECRETS_REQUIRED']); assert.deepEqual(result.changed,[]);
  }
});
