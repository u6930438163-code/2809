import test from 'node:test';
import assert from 'node:assert/strict';
import {createPreviewRelayAgent} from './previewRelay.ts';

test('2809 relay dispatches explicit diagnostics only', async()=>{
  let modelCalls=0, probes=0;
  async function send(question:string,context='',base='http://127.0.0.1:8100'){
    let result:any;
    const transport:typeof fetch=async(url,init)=>{
      if(String(url).endsWith('/poll'))return Response.json({ok:true,job:{question,context,claim:'test',requestId:'test-command-2809-01'}});
      if(String(url).endsWith('/complete')){
        result=JSON.parse(String(init?.body)).result;
        return Response.json({ok:true});
      }
      probes++;
      assert.equal(String(url),'http://127.0.0.1:8100/v1/models');
      assert.equal(init?.redirect,'error');
      return Response.json({data:[{id:'openai/gpt-oss-20b'}]});
    };
    const agent=createPreviewRelayAgent(async()=>{modelCalls++;return {provider:'test',model:'test',reply:'/2809 gpu'};},transport,
      {...process.env,RELAY_AGENT_TOKEN:'a'.repeat(40),CF_EDGE_MCP_TOKEN:'b'.repeat(40),VLLM_BASE_URL:base,VLLM_API_KEY:''});
    assert.ok(await agent.tick());
    if(result.provider==='test')return result.reply;
    assert.equal(result.provider,'host-diagnostics');
    return JSON.parse(result.reply).data;
  }
  assert.equal((await send('/2809 help')).commands.length,6);
  assert.ok((await send('/2809 cpu')).availableThreads>0);
  assert.ok((await send('/2809 ram')).totalBytes>0);
  assert.ok((await send('/2809 uptime')).uptimeSeconds>=0);
  const gpu=await send('/2809 gpu');
  assert.ok(gpu.rows||gpu.error==='NVIDIA_SMI_UNAVAILABLE');
  assert.equal((await send('/2809 vllm')).gptOss20bListed,true);
  assert.equal((await send('/2809 vllm','','https://example.org')).error,'LOCAL_URL_REQUIRED');
  assert.equal((await send('/2809 gpu extra')).error,'INVALID_COMMAND_OR_CONTEXT');
  assert.equal((await send('/2809 cpu','extra')).error,'INVALID_COMMAND_OR_CONTEXT');
  assert.equal(probes,1);
  assert.equal(modelCalls,0);
  assert.equal(await send('hello'),'/2809 gpu');
  assert.equal(modelCalls,1);
});
