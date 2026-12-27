import test from 'node:test';
import assert from 'node:assert/strict';
import {createPreviewRelayAgent} from './previewRelay.ts';

test('private 2809 relay never dispatches legacy host commands', async()=>{
  let modelCalls=0, probes=0;
  async function send(question:string, reply='ordinary answer'){
    let completion:any;
    const transport:typeof fetch=async(url,init)=>{
      if(String(url).endsWith('/poll'))return Response.json({ok:true,job:{question,context:'',claim:'test',requestId:'test-command-2809-01'}});
      if(String(url).endsWith('/complete')){
        completion=JSON.parse(String(init?.body));
        return Response.json({ok:true});
      }
      probes++;
      throw new Error('unexpected network or host probe');
    };
    const agent=createPreviewRelayAgent(async()=>{modelCalls++;return {provider:'test',model:'test',reply};},transport,
      {...process.env,RELAY_AGENT_TOKEN:'a'.repeat(40),CF_EDGE_MCP_TOKEN:'b'.repeat(40)});
    assert.ok(await agent.tick());
    return completion;
  }
  for(const command of ['/2809 help','/2809 cpu','/2809 ram','/2809 gpu','/2809 uptime','/2809 vllm',' /2809 GPU extra']){
    assert.equal((await send(command)).success,false);
  }
  assert.equal(probes,0);
  assert.equal(modelCalls,0);
  assert.equal((await send('hello')).result.reply,'ordinary answer');
  assert.equal(modelCalls,1);
  const long=await send('long answer','ż'.repeat(13000));
  assert.equal(long.success,true);
  assert.ok(long.result.reply.length<=12000);
  assert.match(long.result.reply,/Odpowiedź skrócona/);
  assert.equal(modelCalls,2);
});
