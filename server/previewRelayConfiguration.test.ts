import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {ensureLocalVmEnvFiles,parseEnvContent} from './envLoader.ts';
import {createPreviewRelayAgent,probePreviewRelayAgent} from './previewRelay.ts';
import {repairPreviewRelayAgent} from '../scripts/setup-preview-relay.ts';

const client='c'.repeat(43),agent='a'.repeat(43);
test('fresh preview does not mint an unsynchronized agent credential; persistent injected token wins',()=>{
  const saved={...process.env};const dir=fs.mkdtempSync(path.join(os.tmpdir(),'relay-config-'));
  try{
    delete process.env.RELAY_AGENT_TOKEN;process.env.RELAY_ENABLED='true';
    const first=ensureLocalVmEnvFiles(dir);
    assert.equal(first.generatedKeys.includes('RELAY_AGENT_TOKEN'),false);
    assert.equal(parseEnvContent(fs.readFileSync(first.envPath,'utf8')).RELAY_AGENT_TOKEN,'');
    assert.equal(createPreviewRelayAgent(async()=>null,fetch,{MCP_AUTH_TOKEN:client}).getStatus().lastErrorCode,'RELAY_AGENT_TOKEN_MISSING');
    process.env.RELAY_AGENT_TOKEN=agent;
    const second=ensureLocalVmEnvFiles(dir);
    assert.equal(parseEnvContent(fs.readFileSync(second.envPath,'utf8')).RELAY_AGENT_TOKEN,agent);
    assert.ok(second.preservedKeys.includes('RELAY_AGENT_TOKEN'));
  }finally{for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];Object.assign(process.env,saved);fs.rmSync(dir,{recursive:true,force:true});}
});
test('agent cannot share private connector or backend credentials',()=>{
  for(const key of ['MCP_AUTH_TOKEN','BACKEND_AUTH_TOKEN','MCP_WRITE_TOKEN','RELAY_CHATGPT_TOKEN']){
    const instance=createPreviewRelayAgent(async()=>null,fetch,{MCP_AUTH_TOKEN:client,RELAY_AGENT_TOKEN:agent,[key]:agent});
    assert.equal(instance.configured,false);assert.equal(instance.getStatus().lastErrorCode,'RELAY_TOKEN_SCOPE_COLLISION');
  }
});
test('agent probe uses only invalid poll body, never claims jobs or accepts generic 400',async()=>{
  const fixture=(status:number,code:string):typeof fetch=>async(url,init)=>{
    assert.match(String(url),/\/api\/relay\/agent\/poll$/);assert.equal(init?.body,'null');assert.equal(init?.redirect,'error');
    return Response.json({code},{status});
  };
  assert.equal(await probePreviewRelayAgent(agent,fixture(400,'INVALID_REQUEST')),'AUTHENTICATED');
  assert.equal(await probePreviewRelayAgent(agent,fixture(401,'AGENT_AUTH_REQUIRED')),'TOKEN_MISMATCH');
  assert.equal(await probePreviewRelayAgent(agent,fixture(400,'OTHER')),'RELAY_HTTP_400');
});
test('repair updates only after confirmed credential mismatch and verifies; skips valid or ambiguous errors',async()=>{
  let writes=0,probes=0;const put=async(value:string)=>{assert.equal(value,agent);writes++;};
  assert.equal(await repairPreviewRelayAgent(agent,put,async()=>++probes===1?'TOKEN_MISMATCH':'AUTHENTICATED'),'AGENT_REPAIRED');
  assert.equal(writes,1);
  assert.equal(await repairPreviewRelayAgent(agent,put,async()=>'AUTHENTICATED'),'ALREADY_MATCHED');assert.equal(writes,1);
  await assert.rejects(repairPreviewRelayAgent(agent,put,async()=>'RELAY_HTTP_503'),/RELAY_HTTP_503/);assert.equal(writes,1);
  await assert.rejects(repairPreviewRelayAgent(agent,put,async()=>'TOKEN_MISMATCH',async()=>{}),/AGENT_UPDATE_NOT_VERIFIED/);assert.equal(writes,2);
});
