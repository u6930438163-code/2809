import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { nativeOperatorAuth } from '../src/lib/nativeOperatorAuth.ts';
import { createNativeLogin } from '../src/lib/nativeLogin.ts';
import { browser,readChallenge,loginBody } from './native-login-fixture.mjs';
const TOKEN='test-owner-token-1234567890-abcdefghijklmnopqrstuvwxyz';
async function withApp(fn,custom) {
  const app=express();
  if(custom){
    app.get('/login',(req,res)=>custom.getPage(req,res));
    app.post('/login',express.urlencoded({extended:false}),(req,res)=>custom.submit(req,res,req.body));
    app.get('/private',(req,res)=>res.sendStatus(custom.authenticated(req)?200:401));
  } else {
    app.use(nativeOperatorAuth);app.get('/',(_req,res)=>res.send('<html>Private app</html>'));
    app.get('/api/private',(_req,res)=>res.json({ok:true}));
  }
  const oldMode=process.env.SVL_NATIVE_MODE,oldToken=process.env.SVL_OPERATOR_TOKEN;
  process.env.SVL_NATIVE_MODE='true';process.env.SVL_OPERATOR_TOKEN=TOKEN;
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  try{await fn('http://127.0.0.1:'+server.address().port);}
  finally{await new Promise(r=>server.close(r));if(oldMode===undefined)delete process.env.SVL_NATIVE_MODE;else process.env.SVL_NATIVE_MODE=oldMode;if(oldToken===undefined)delete process.env.SVL_OPERATOR_TOKEN;else process.env.SVL_OPERATOR_TOKEN=oldToken;}
}
test('real native browser entry: challenge rotation, no replay, code and token required, session and logout',()=>withApp(async base=>{
  const jar=new Map(), get=browser(base,jar);
  const redirect=await get('/',{headers:{Accept:'text/html'}});
  assert.equal(redirect.status,303);assert.equal(redirect.headers.get('location'),'/login');
  assert.equal((await get('/api/private',{headers:{'x-svl-native-token':TOKEN}})).status,401);
  assert.equal((await get('/api/private',{headers:{Authorization:'Basic '+Buffer.from('bastilla:'+TOKEN).toString('base64')}})).status,401);
  assert.equal((await fetch(base+'/api/private',{headers:{'x-svl-native-token':TOKEN}})).status,200);

  const first=await get('/login');
  assert.equal(first.status,200);assert.match(first.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.match(first.headers.getSetCookie()[0],/HttpOnly/i);
  const html=await first.text();assert.ok(!html.includes(TOKEN));
  const types=new Set();let c=readChallenge(html);types.add(c.kind);
  let result=await get('/login',{method:'POST',body:loginBody(c,TOKEN,'0000')});
  assert.equal(result.status,401);let next=readChallenge(await result.text());
  assert.notEqual(next.id,c.id);assert.notEqual(next.kind,c.kind);types.add(next.kind);
  // Replaying the previous challenge must also consume the currently active one.
  result=await get('/login',{method:'POST',body:loginBody(c,TOKEN)});
  assert.equal(result.status,401);c=readChallenge(await result.text());assert.ok(!types.has(c.kind));types.add(c.kind);
  result=await get('/login',{method:'POST',body:loginBody(c,'wrong-token-long-enough-but-not-owner')});
  assert.equal(result.status,401);c=readChallenge(await result.text());assert.ok(!types.has(c.kind));types.add(c.kind);
  while(types.size<6){
    result=await get('/login',{method:'POST',body:loginBody(c,TOKEN,'0000')});
    c=readChallenge(await result.text());assert.ok(!types.has(c.kind));types.add(c.kind);
  }
  result=await get('/login',{method:'POST',body:loginBody(c,TOKEN,'0000')});
  assert.equal(result.status,429);assert.match(await result.text(),/Nowa sesja/);
  assert.equal((await get('/login/restart',{method:'POST'})).status,303);
  c=readChallenge(await (await get('/login')).text());
  const other=browser(base);assert.equal((await other('/login',{method:'POST',body:loginBody(c,TOKEN)})).status,401);
  result=await get('/login',{method:'POST',body:loginBody(c,TOKEN)});
  assert.equal(result.status,303);assert.equal(result.headers.get('location'),'/');
  assert.ok(result.headers.getSetCookie().some(x=>x.startsWith('bastilla_session=')&&/HttpOnly/i.test(x)&&/SameSite=Strict/i.test(x)));
  assert.equal((await get('/api/private')).status,200);
  assert.equal((await get('/logout',{method:'POST'})).status,303);
  assert.equal((await get('/api/private')).status,401);
}));
test('controlled clock enforces 2 minute challenge TTL, 8 hour session TTL, bounded login attempts',async()=>{
  let t=1000;
  const login=createNativeLogin({now:()=>t,pick:()=>0});
  await withApp(async base=>{
    const get=browser(base);
    let c=readChallenge(await (await get('/login')).text());
    t+=120001;
    let r=await get('/login',{method:'POST',body:loginBody(c,TOKEN)});
    assert.equal(r.status,401);
    c=readChallenge(await r.text());
    assert.equal((await get('/login',{method:'POST',body:loginBody(c,TOKEN)})).status,303);
    assert.equal((await get('/private')).status,200);
    t+=8*60*60*1000+1;
    assert.equal((await get('/private')).status,401);
    for(let i=0;i<20;i++) await get('/login',{method:'POST',body:new URLSearchParams()});
    const denied=await get('/login',{method:'POST',body:new URLSearchParams()});
    assert.equal(denied.status,429);assert.match(await denied.text(),/Limit prób/);
  },login);
});
