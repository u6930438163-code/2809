import { availableParallelism, freemem, totalmem, uptime, arch } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const runFile = promisify(execFile);
const commands = ['/2809 help','/2809 cpu','/2809 ram','/2809 gpu','/2809 uptime','/2809 vllm'];

// Only explicit incoming commands. No shell, user arguments or model-generated actions.
async function diagnostics(question:string, context:string, env:NodeJS.ProcessEnv, transport:typeof fetch) {
  const cmd = question.trim();
  if (!cmd.startsWith('/2809')) return null;
  const report = (data:unknown) => ({
    provider:'host-diagnostics', model:'none',
    reply:JSON.stringify({command:cmd.length<32 && commands.includes(cmd)?cmd:'unknown',
      timestamp:new Date().toISOString(),data})
  });
  if (context.trim() || !commands.includes(cmd)) return report({error:'INVALID_COMMAND_OR_CONTEXT'});
  if (cmd==='/2809 help') return report({commands});
  if (cmd==='/2809 cpu') return report({architecture:arch(),availableThreads:availableParallelism()});
  if (cmd==='/2809 ram') return report({totalBytes:totalmem(),freeBytes:freemem()});
  if (cmd==='/2809 uptime') return report({uptimeSeconds:Math.floor(uptime())});
  if (cmd==='/2809 gpu') {
    try {
      const {stdout}=await runFile('/usr/bin/nvidia-smi',
        ['--query-gpu=name,memory.total,memory.used,utilization.gpu','--format=csv,noheader,nounits'],
        {shell:false,timeout:4000,maxBuffer:16384,env:{LANG:'C',PATH:'/usr/bin:/bin'}});
      return report({columns:['name','totalMiB','usedMiB','utilizationPercent'],rows:stdout.trim().slice(0,4096).split('\n').filter(Boolean)});
    } catch {return report({error:'NVIDIA_SMI_UNAVAILABLE'});}
  }
  try {
    const url=new URL(env.VLLM_BASE_URL || 'http://127.0.0.1:8100');
    if(url.protocol!=='http:' || !['127.0.0.1','[::1]','localhost'].includes(url.hostname)
       || url.username || url.password || url.search || url.hash || !['/','/v1','/v1/'].includes(url.pathname))
      return report({error:'LOCAL_URL_REQUIRED'});
    const headers:Record<string,string>={Accept:'application/json'};
    if(env.VLLM_API_KEY?.trim()) headers.Authorization='Bearer '+env.VLLM_API_KEY.trim();
    const res=await transport(url.origin+'/v1/models',{headers,redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!res.ok) return report({httpStatus:res.status});
    const body=await res.json();
    if(!rec(body)||!Array.isArray(body.data)) return report({error:'INVALID_RESPONSE'});
    const ids=['openai/gpt-oss-20b','openai/gpt-oss-20b:latest','gpt-oss:20b','gpt-oss:20b:latest','gpt-oss-20b'];
    return report({httpStatus:res.status,gptOss20bListed:body.data.some(m=>rec(m)&&typeof m.id==='string'&&ids.includes(m.id))});
  } catch {return report({error:'LOCAL_VLLM_UNREACHABLE'});}
}

export const PREVIEW_EDGE='https://ship-2809-edge.bastilla-u6930438163.workers.dev';
export function previewRelayCredentials(env:NodeJS.ProcessEnv=process.env){
  const host=env.MCP_AUTH_TOKEN?.trim()||'',client=env.CF_EDGE_MCP_TOKEN?.trim()||host,backend=env.CF_EDGE_BACKEND_TOKEN?.trim()||env.BACKEND_AUTH_TOKEN?.trim()||'';
  // Separate agent secret; a client holding the MCP token must not derive it.
  const agent=env.RELAY_AGENT_TOKEN?.trim()||'';
  if(client.length<32||agent.length<32||agent===client||agent===host||agent===backend||agent===env.MCP_WRITE_TOKEN)return null;
  return {agent,client,backend};
}
const rec=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{16,128}$/.test(v);
const str=(v:unknown,n:number):v is string=>typeof v==='string'&&v.length<=n;
function scrub(value:string){let result=value;for(const [k,v] of Object.entries(process.env))if(/KEY|TOKEN|PASSWORD|SECRET|CREDENTIAL/i.test(k)&&v&&v.length>=8)result=result.split(v).join('[REDACTED]');return result;}
export function createPreviewRelayAgent(ask:(question:string,context:string)=>Promise<unknown>,transport:typeof fetch=fetch,env:NodeJS.ProcessEnv=process.env){
  const creds=previewRelayCredentials(env);let stopped=false,busy=false,timer:ReturnType<typeof setTimeout>|undefined;
  async function post(endpoint:'poll'|'complete',body:unknown){
    if(!creds)throw new Error('RELAY_UNCONFIGURED');const res=await transport(`${PREVIEW_EDGE}/api/relay/agent/${endpoint}`,{method:'POST',headers:{Authorization:`Bearer ${creds.agent}`,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!res.ok||!res.headers.get('content-type')?.includes('application/json'))throw new Error('RELAY_HTTP_ERROR');const r=await res.json();if(!rec(r)||r.ok!==true)throw new Error('RELAY_INVALID_RESPONSE');return r;
  }
  async function tick(){if(stopped||busy||!creds)return false;busy=true;try{
    const response=await post('poll',{hostDiagnostics:true});const j=response.job;if(j===null)return true;
    if(!rec(j)||!id(j.requestId)||!str(j.claim,100)||!str(j.question,2000)||!j.question.trim()||!str(j.context,8000))return false;
    let completion:Record<string,unknown>={requestId:j.requestId,claim:j.claim,success:false};
    try{const r=(await diagnostics(j.question,j.context,env,transport)) ?? await ask(j.question,j.context);if(rec(r)&&str(r.reply,12000)&&str(r.model,200)&&str(r.provider,100))completion={...completion,success:true,result:{reply:scrub(r.reply),model:scrub(r.model),provider:scrub(r.provider)}};}catch{/* never synthesize output or retry a model call */}
    // Only the completion receipt may be retried; never re-run the question.
    for(let i=0;i<2;i++){try{await post('complete',completion);return true;}catch{if(stopped)break;}}
    return false;
  }catch{return false;}finally{busy=false;}}
  let failures=0;
  const run=async()=>{failures=await tick()?0:Math.min(3,failures+1);if(!stopped){timer=setTimeout(run,failures>=3?60_000:15_000);timer.unref?.();}};
  return {configured:Boolean(creds),tick,start(){if(!creds||stopped||timer)return;timer=setTimeout(run,0);timer.unref?.();},stop(){stopped=true;if(timer)clearTimeout(timer);}};
}
