import test from 'node:test';
import assert from 'node:assert/strict';
import { provisionRelay2810 } from './relayProvision2810';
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
    if(!repaired)return Response.json({code:'UNCONFIGURED'},{status:503});
    return url.endsWith('/poll')?Response.json({code:'INVALID_REQUEST'},{status:400}):Response.json({ok:true,agentOnline:false});
  }});
  assert.equal(r.ok,true);assert.deepEqual(names,['RELAY_AGENT_TOKEN','RELAY_CHATGPT_TOKEN']);assert.equal(JSON.stringify(r).includes(env.RELAY_AGENT_TOKEN),false);
});
test('no legacy worker or shared token can be modified',async()=>{
  const r=await provisionRelay2810({env:{...env,OPERATOR_TOKEN:env.RELAY_AGENT_TOKEN},apply:true,transport:async()=>{throw Error('must not fetch')}});
  assert.equal(r.ok,false);assert.deepEqual(r.changed,[]);
});
