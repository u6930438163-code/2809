import { test } from 'node:test';
import assert from 'node:assert/strict';
import { geminiFallbackConfigured, isGeminiFallbackResponse } from './geminiFallbackPolicy.ts';
import { MitekLlmService, type MitekConversationRequest } from './mitekLlm.ts';
const env = { GEMINI_FALLBACK_ENABLED:'true',GEMINI_API_KEY:'fixture-key' };
const reply = {model:'gemini-3.5-flash-lite',upstream_model:'gemini-3.5-flash-lite',upstream_provider:'gemini',choices:[{message:{role:'assistant' as const,content:'Odpowiedź testowa Gemini.'},finish_reason:'stop'}]};
test('requires explicit configured key and exact Gemini provenance', () => {
  assert.equal(geminiFallbackConfigured({GEMINI_FALLBACK_ENABLED:'true',GEMINI_API_KEY:'none'}),false);
  assert.equal(isGeminiFallbackResponse(reply,env),true);
  assert.equal(isGeminiFallbackResponse(reply,{}),false);
  assert.equal(isGeminiFallbackResponse({...reply,model:'openai/gpt-oss-20b'},env),false);
  assert.equal(isGeminiFallbackResponse({...reply,upstream_provider:'vllm'},env),false);
});
test('chat service accepts explicit Gemini fallback, keeps primary GPT-OSS, and refuses fallback tool execution', async () => {
  const old = {GEMINI_FALLBACK_ENABLED:process.env.GEMINI_FALLBACK_ENABLED,GEMINI_API_KEY:process.env.GEMINI_API_KEY};
  Object.assign(process.env,env);
  const service = new MitekLlmService();
  const req = {text:'Test',target:'chan_gpt_oss',history:[],diagnostics:{queueCounts:{PENDING:0,COMPLETED:0,FAILED:0},memoryEntriesCount:0,hasLocalGitRepo:false,githubTokenConfigured:false},memoryEntries:[],workerRunning:false,workerSucceeded:0,daemonRunning:false,daemonCycles:0,clientOverride:{chat:async()=>reply}} as unknown as MitekConversationRequest;
  try {
    const response=await service.generateReply(req);
    assert.equal(response.modelId,reply.model);assert.equal(service.getActiveModelId(),'openai/gpt-oss-20b');assert.equal(service.getChatModelTelemetry().upstreamProvider,'gemini');
    let executed=0;
    await assert.rejects(service.generateReply({...req,tools:[{type:'function',name:'test',description:'fixture',parameters:{type:'object',properties:{}}}],executeTool:async()=>{executed++;return {};},clientOverride:{chat:async()=>({...reply,choices:[{message:{role:'assistant',content:'',tool_calls:[{id:'x',type:'function',function:{name:'test',arguments:'{}'}}]},finish_reason:'tool_calls'}]})}}),/Gemini fallback cannot execute tools/);
    assert.equal(executed,0);
  } finally {for(const [k,v] of Object.entries(old)) if(v===undefined)delete process.env[k];else process.env[k]=v;}
});
