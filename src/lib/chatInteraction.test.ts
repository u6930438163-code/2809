import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendSuggestion, describeDiagnostic, receiptState, summarizeReceipts } from './chatInteraction';
import type { ExecutionDetail } from './types';

test('suggestions extend existing unsent draft and do not have submission side effects',()=>{
  assert.equal(appendSuggestion('', 'followup'),'followup');
  assert.equal(appendSuggestion('existing  ', 'followup'),'existing\n\nfollowup');
});
test('receipt summary never attributes success to missing or noninteger exit codes',()=>{
  const detail=(exitCode:unknown)=>({exitCode} as ExecutionDetail);
  assert.deepEqual(summarizeReceipts([detail(0),detail(1),detail(126),detail(undefined),detail('0')]),{ok:1,blocked:1,error:1,unknown:2});
  assert.equal(receiptState(null),'unknown');
  assert.deepEqual(summarizeReceipts(undefined),{ok:0,blocked:0,error:0,unknown:0});
});
test('MCP configuration is not presented as remote inference',()=>{
  assert.equal(describeDiagnostic('mcp',{}).state,'unknown');
  assert.equal(describeDiagnostic('mcp',{enabled:false}).state,'warning');
  assert.match(describeDiagnostic('mcp',{enabled:true,toolsCount:15}).text,/Nie potwierdza/);
});
test('relay requires recent heartbeat and running status',()=>{
  const now=Date.now();
  const relay={configured:true,agentOnline:true,enabled:true,running:true,lastHeartbeatAt:new Date(now-1000).toISOString()};
  assert.equal(describeDiagnostic('relay',relay,now).state,'ok');
  assert.equal(describeDiagnostic('relay',{...relay,lastHeartbeatAt:new Date(now-120000).toISOString()},now).state,'warning');
  assert.equal(describeDiagnostic('relay',{...relay,running:false},now).state,'warning');
});

test('admin plan requires qualifying receipt and provides draft-only exact request',async()=>{
 const {adminPlanDraft}=await import('./chatInteraction');
 const requestId='ab'.repeat(16);
 const output=JSON.stringify({ok:true,executed:false,code:'DRY_RUN_SIMULATED',ownerApprovalRequired:true,requestId});
 assert.equal(adminPlanDraft({tool:'plus_admin_plan',output,exitCode:0}),'Wykonaj zatwierdzoną operację root '+requestId);
 assert.equal(adminPlanDraft({tool:'plus_admin_execute',output,exitCode:0}),null);
 assert.equal(adminPlanDraft({tool:'plus_admin_plan',output,exitCode:1}),null);
 assert.equal(adminPlanDraft({tool:'plus_admin_plan',output:'not json',exitCode:0}),null);
});
