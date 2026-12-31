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

test('OAuth invalid_grant reports reauthorization without exposing provider body',async()=>{
  const r=await inspectPlusGmail({env,transport:async()=>Response.json({error:'invalid_grant',error_description:'private token value'}, {status:400})});
  assert.equal(r.code,'GMAIL_REAUTHORIZE_REQUIRED');assert.doesNotMatch(JSON.stringify(r),/private token/);
});
test('OAuth invalid client is diagnosed separately',async()=>{
  const r=await inspectPlusGmail({env,transport:async()=>Response.json({error:'invalid_client'},{status:401})});
  assert.equal(r.code,'GMAIL_CLIENT_INVALID');
});
test('Gmail summary reads message IDs only, never headers, subjects, or bodies',async()=>{
  const urls:string[]=[];
  const r=await inspectPlusGmail({env,transport:async input=>{
    const u=String(input);urls.push(u);
    if(u.includes('oauth2.googleapis.com'))return Response.json({access_token:'fixture-access-token-123',scope:'https://www.googleapis.com/auth/gmail.metadata'});
    if(u.endsWith('/profile'))return Response.json({emailAddress:'owner@gmail.com'});
    if(u.includes('labelIds='))return Response.json({messages:[{id:'secret-one'},{id:'secret-two'}]});
    throw Error('do not read metadata');
  }},'count');
  assert.equal(r.ok,true);assert.equal(r.unreadFoundUpToFive,2);assert.equal(urls.length,3);assert.doesNotMatch(JSON.stringify(r),/secret-one|secret-two/);
});
test('diagnostic exposes only missing names and never account or credential values',async()=>{
  const {diagnosePlusGmail,parseGmailDiagnostic}=await import('./plusGmail');
  const r=await diagnosePlusGmail({env:{...env,GMAIL_REFRESH_TOKEN:''},transport:async()=>{throw Error('must not fetch')}});
  assert.deepEqual(r.missing,['GMAIL_REFRESH_TOKEN']);
  for(const secret of ['owner@gmail.com','client-id-fixture','fixture-secret'])assert.doesNotMatch(JSON.stringify(r),new RegExp(secret));
  assert.equal(parseGmailDiagnostic('Sprawdź połączenie Gmail'),'status');
  assert.equal(parseGmailDiagnostic('status Gmail'),'status');
  assert.equal(parseGmailDiagnostic('Sprawdź pocztę'),null);
  assert.equal(parseGmailDiagnostic('Sprawdź pocztę',true),'count');
  assert.equal(parseGmailDiagnostic('W kontekście status Gmail'),null);
});
