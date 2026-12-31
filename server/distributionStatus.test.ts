import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectDistribution } from './distributionStatus';
import { handleMcpJsonRpc } from './mcp';
import { requestedPlusTools } from './plusChatTools';
test('distribution probe reports actual current host and never claims independent hosting or owner root',async()=>{
  const out=await inspectDistribution();
  assert.equal(out.ok,true); assert.equal(out.ownerRootVerified,false); assert.equal(out.independentHostVerified,false);
  assert.ok(out.os.kernel); assert.ok(out.resources.logicalCpu>0);
  if(!out.runtime.systemdPid1) assert.equal(out.distribution.daemon.verifiedRunning,false);
});
test('read-token can discover and execute only read-only distribution probe',async()=>{
  const r=await handleMcpJsonRpc({jsonrpc:'2.0',id:1,method:'tools/list'},'read');
  assert.ok('result' in r && JSON.stringify(r.result).includes('distribution_status'));
  const response=await handleMcpJsonRpc({jsonrpc:'2.0',id:10,method:'tools/call',params:{name:'distribution_status',arguments:{}}},'read');
  assert.ok('result' in response && JSON.stringify(response.result).includes('current application host only'));
  const error=await handleMcpJsonRpc({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'distribution_status',arguments:{command:'rm -rf /'}}},'read');
  assert.ok('error' in error || ('result' in error && JSON.stringify(error.result).includes('INVALID_ARGUMENTS')));
});
test('ordinary status request selects distribution tool without unrelated write tools',()=>{
  const names=requestedPlusTools('Sprawdź status dystrybucji Debian 13');
  assert.deepEqual([...names],['distribution_status']);
});
