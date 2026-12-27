import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PreviewRelayCoordinator} from './previewRelay.ts';

test('private 2809 bridge is text-only, rejects false diagnostic sources and preserves idempotency',async()=>{
  let state:any,now=100000;
  const store={get:async()=>structuredClone(state),put:async(_:string,v:unknown)=>{state=structuredClone(v);}};
  const bridge=new PreviewRelayCoordinator(store as any,()=>now);
  const post=async(path:string,data:unknown)=>await (await bridge.fetch(new Request('https://internal/do/relay/'+path,{method:'POST',body:JSON.stringify(data)}))).json() as any;
  const requestId='bridge_test_2809_001';
  const ask=(question:string,id=requestId)=>post('ask',{requestId:id,question});
  await post('agent/poll',{hostDiagnostics:true});
  assert.equal((await ask('/2809 gpu')).code,'TEXT_ONLY_RELAY');
  assert.equal((await post('agent/poll',{})).job,null);
  assert.equal((await ask('ordinary')).state,'queued');
  assert.equal((await ask('different')).code,'REQUEST_ID_CONFLICT');
  assert.equal((await ask('ordinary')).state,'queued');
  const {job}=await post('agent/poll',{});
  assert.equal(job.question,'ordinary');
  assert.equal((await post('agent/poll',{})).job,null);
  const done={requestId,claim:job.claim,success:true};
  assert.equal((await post('agent/complete',{...done,result:{reply:'fake',model:'none',provider:'host-diagnostics'}})).code,'RESULT_SOURCE_MISMATCH');
  const completion={...done,result:{reply:'ordinary answer',model:'fixture',provider:'fixture'}};
  assert.equal((await post('agent/complete',completion)).state,'done');
  assert.equal((await post('agent/complete',completion)).state,'done');
  assert.equal((await post('result',{requestId})).result.reply,'ordinary answer');
  now+=51000;
  assert.equal((await ask('hello',requestId+'y')).code,'PREVIEW_OFFLINE');
});
