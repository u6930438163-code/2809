import test from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpJsonRpc } from './mcp';
import { requestedPlusTools } from './plusChatTools';
test('read MCP scope cannot run experiments',async()=>{
  const r=await handleMcpJsonRpc({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'evolution_run',arguments:{experiment:'ars360-step-zero'}}},'read');
  assert.ok('error' in r && r.error?.code===-32003);
});
test('explicit operator request selects exact bounded benchmark tools',()=>{
  assert.deepEqual([...requestedPlusTools('Uruchom benchmark ARS-360')],['evolution_run','evolution_status']);
  assert.equal(requestedPlusTools('Opowiedz o ARS-360').has('evolution_run'),false);
});
