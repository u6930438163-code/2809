import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectPlusGmail, plusGmailConfiguration } from './plusGmail';
const env = { GMAIL_ENABLED:'true',GMAIL_ACCOUNT:'owner@gmail.com',GMAIL_CLIENT_ID:'client-id-fixture',GMAIL_CLIENT_SECRET:'fixture-secret',GMAIL_REFRESH_TOKEN:'test-refresh-token-fixture-only' };
test('Gmail is opt-in and does not send network requests when unconfigured',async()=>{
  assert.equal(plusGmailConfiguration({}).configured,false);
  const r=await inspectPlusGmail({env:{},transport:async()=>{throw Error('must not fetch')}});
  assert.equal(r.ok,false);
  assert.equal(r.code,'GMAIL_NOT_CONFIGURED');
});
test('Gmail validates the account and returns only bounded unread metadata',async()=>{
  const urls:string[]=[];
  const r=await inspectPlusGmail({env,transport:async (input,init)=>{
    const u=String(input);urls.push(u);assert.equal(init?.redirect,'error');
    if(u.includes('oauth2.googleapis.com')) return Response.json({access_token:'fixture-access-token-123',scope:'https://www.googleapis.com/auth/gmail.metadata'});
    if(u.endsWith('/profile')) return Response.json({emailAddress:'owner@gmail.com'});
    if(u.includes('labelIds=')) return Response.json({messages:[{id:'one'}]});
    return Response.json({payload:{headers:[{name:'Subject',value:'Hello'},{name:'From',value:'sender@example.test'}],body:{data:'not included'}}});
  }},true);
  assert.equal(r.ok,true);
  assert.deepEqual(r.messages,[{id:'one',subject:'Hello',from:'sender@example.test'}]);
  assert.equal(urls.length,4);
  assert.ok(!JSON.stringify(r).includes('fixture-access'));
});
test('Gmail refuses a mismatched account before reading inbox',async()=>{
  let n=0;
  const r=await inspectPlusGmail({env,transport:async()=>++n===1?Response.json({access_token:'fixture-access-token-123'}):Response.json({emailAddress:'other@gmail.com'})},true);
  assert.equal(r.code,'GMAIL_ACCOUNT_MISMATCH');
  assert.equal(n,2);
});
