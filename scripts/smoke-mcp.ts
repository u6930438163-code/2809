/** Run on the actual 2809 host with the server running. No secrets printed. */
import { loadDotEnvFile } from '../server/envLoader.ts';
import { LocalMcpClient } from '../server/mcpClient.ts';
import { MitekLlmService, type MitekConversationRequest } from '../server/mitekLlm.ts';
loadDotEnvFile();
for(const [k,v] of Object.entries({MCP_ENABLED:'true',MCP_TRANSPORT:'streamable-http',FALLBACK_PROVIDER:'vllm',VLLM_ENABLED:'true',OPENAI_REQUIRED:'false',OPENAI_ENABLED:'false'}))if(!process.env[k]?.trim())process.env[k]=v;
const port=Number(process.env.PORT||3000);
const base=`http://127.0.0.1:${port}`;
const token=process.env.MCP_AUTH_TOKEN||'';
const client=new LocalMcpClient(base+'/mcp',token);
const report:Record<string,unknown>={checkedAt:new Date().toISOString(),host:'local 2809 application',modelTestsRequested:process.argv.includes('--models')};
const request:MitekConversationRequest={text:'Wywołaj narzędzie ars360_relation dokładnie z argumentami a=350, b=10. Podaj zmierzony wynik kąta.',target:'ship_2809',history:[],diagnostics:{queueCounts:{PENDING:0,RUNNING:0,RETRYING:0,COMPLETED:0,FAILED:0},hasLocalGitRepo:true,githubTokenConfigured:false,memoryEntriesCount:0} as any,memoryEntries:[],workerRunning:false,workerSucceeded:0,daemonRunning:false,daemonCycles:0};
let failures=0;
try{
  await client.initialize();const tools=await client.listTools();report.catalog=tools.map(t=>t.name);report.resources=await client.listResources();
  const direct=await client.callTool('ars360_relation',{a:350,b:10});const relation=direct.isError===false?JSON.parse(direct.content[0].text):null;
  const terminal=await client.callTool('linux_terminal_info',{command:'uname'});const task=await client.callTool('tasks_status',{});report.mcp={passed:relation?.angularDistanceDeg===20,relation:relation?.angularDistanceDeg??null,terminalVerified:terminal.isError===false,taskQueueVerified:task.isError===false};if(relation?.angularDistanceDeg!==20)failures++;
  const status=await fetch(base+'/api/providers/status',{headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(20_000)});if(!status.ok)throw new Error('Provider status HTTP error');report.providers=await status.json();
  const modelCatalog=await fetch(base+'/api/models',{headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(20_000)});if(modelCatalog.ok)report.modelCatalog=await modelCatalog.json();else failures++;
  const mcpStatus=await fetch(base+'/api/mcp/status',{headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(10_000)});if(mcpStatus.ok)report.mcpStatus=await mcpStatus.json();
  const restTools=await fetch(base+'/api/mcp/tools',{headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(10_000)});
  const restCall=await fetch(base+'/api/mcp/call',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json','Idempotency-Key':`smoke-${Date.now()}`},body:JSON.stringify({name:'lambda_algebra97',arguments:{x:7,sum:10}}),redirect:'error',signal:AbortSignal.timeout(10_000)});
  const restResult=restCall.ok?await restCall.json() as any:null;report.directRest={catalogHttp:restTools.status,callHttp:restCall.status,verified:restResult?.ok===true&&restResult.result?.y===3};if(!(report.directRest as any).verified)failures++;
  const gh=await client.callTool('github_main_head',{});report.github=gh.isError===false?JSON.parse(gh.content[0].text):{verified:false};
  if(process.argv.includes('--models')){
    if(tools.some(t=>t.name==='si_ask')){try{const answer=await client.callTool('si_ask',{question:'Answer with the number 20.',context:''});report.siAsk={verified:answer.isError===false,...(answer.isError===false?{model:JSON.parse(answer.content[0].text).model,provider:JSON.parse(answer.content[0].text).provider}:{reason:'Real model unavailable'})};if(answer.isError!==false)failures++;}catch{report.siAsk={verified:false,reason:'Real SI request failed'};failures++;}}
    // Explicit model tests may consume the existing Gemini project's quota.
    // Never enable billing; do not ask for or load any OpenAI credential.
    const old={PRIMARY_PROVIDER:process.env.PRIMARY_PROVIDER,AUTO_FALLBACK:process.env.AUTO_FALLBACK,GEMINI_API_KEY:process.env.GEMINI_API_KEY};
    const results:Record<string,unknown>={};
    const declarations=tools.filter(t=>t.name==='ars360_relation').map(t=>({type:'function' as const,name:t.name,description:t.description,parameters:t.inputSchema}));
    for(const mode of ['gemini','vllm','fallback'] as const){
      if(mode==='gemini'&&(!old.GEMINI_API_KEY||!process.env.GEMINI_MODEL)){results[mode]={verified:false,reason:'GEMINI_API_KEY/GEMINI_MODEL missing'};failures++;continue;}
      let actualCalls=0;
      try{
        process.env.PRIMARY_PROVIDER=mode==='vllm'?'vllm':'gemini';process.env.AUTO_FALLBACK=mode==='fallback'?'true':'false';
        if(mode==='fallback')delete process.env.GEMINI_API_KEY; // explicit fault injection in this process only
        const output=await new MitekLlmService().generateReply({...request,tools:declarations,executeTool:async(name,args)=>{
          if(name!=='ars360_relation'||args.a!==350||args.b!==10)return {ok:false,error:'Only the smoke-test mathematical operation is permitted'};
          const r=await client.callTool(name,args);if(r.isError!==false)return {ok:false};const value=JSON.parse(r.content[0].text);if(value.angularDistanceDeg===20)actualCalls++;return value;
        }});
        const typedOutput = output as typeof output & { provider?: string; fallbackReason?: string | null };
        const expected=mode==='gemini'?'gemini':'vllm';const verified=typedOutput.provider===expected&&actualCalls===1&&(mode!=='fallback'||Boolean(typedOutput.fallbackReason));
        results[mode]={verified,actualProvider:typedOutput.provider??null,actualModel:typedOutput.modelId,toolCalls:actualCalls,fallbackReason:typedOutput.fallbackReason??null,...(mode==='fallback'?{fault:'locally removed Gemini credential for this test; real vLLM inference required'}:{})};if(!verified)failures++;
      }catch{results[mode]={verified:false,reason:'Actual model call failed or did not complete'};failures++;}
      finally{for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;}
    }
    report.models=results;
  }else report.models='Not tested: run --models only using your existing permitted provider configuration.';
}catch{report.error='MCP host or request unavailable';failures++;}finally{await client.close().catch(()=>{});}
console.log(JSON.stringify(report,null,2));if(failures)process.exitCode=1;
