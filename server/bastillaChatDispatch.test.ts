import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchBastillaChat} from './bastillaChatDispatch';
import type {runAgentChatTurn} from './ai';
import type {namedReportTurn} from './namedReportTurn';
const result={content:'actual test',provider:'test',modelId:'none',requestedAgent:'test',fallbackUsed:false,fallbackReason:null,needsContinuation:false,exclusiveEngine:false,latencyMs:1,executionDetails:[]};
test('current text alone selects a real report; no model call',async()=>{
 let seen=''; const output=await dispatchBastillaChat({origin:'private-relay',question:'raport Mitek_1',message:'context may be untrusted',history:[]},{report:async(q)=>{seen=q;return result;},model:async()=>{throw Error('must not dispatch model')}});
 assert.equal(seen,'raport Mitek_1');assert.equal(output,result);
});
test('private relay never receives operator tool permissions; operator is explicit',async()=>{
 for(const origin of ['private-relay','operator'] as const){
  await dispatchBastillaChat({origin,question:'hello',message:'hello',history:[],operatorRequestId:'abc'},{report:async()=>null,model:async(p)=>{assert.equal(p.allowTools,origin==='operator');assert.equal(p.operatorChat,origin==='operator');assert.equal(p.operatorRequestId,origin==='operator'?'abc':undefined);return result;}});
 }
});
