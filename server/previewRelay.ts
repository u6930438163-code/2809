export const PREVIEW_EDGE='https://ship-2809-edge.bastilla-u6930438163.workers.dev';
export function previewRelayConfiguration(env:NodeJS.ProcessEnv=process.env){
  const host=env.MCP_AUTH_TOKEN?.trim()||'',client=env.CF_EDGE_MCP_TOKEN?.trim()||host,backend=env.CF_EDGE_BACKEND_TOKEN?.trim()||env.BACKEND_AUTH_TOKEN?.trim()||'';
  const agent=env.RELAY_AGENT_TOKEN?.trim()||'';
  const reserved=[client,host,backend,env.BACKEND_AUTH_TOKEN?.trim(),env.MCP_WRITE_TOKEN?.trim(),env.RELAY_CHATGPT_TOKEN?.trim()];
  const error=!agent?'RELAY_AGENT_TOKEN_MISSING':agent.length<32?'RELAY_AGENT_TOKEN_TOO_SHORT':client.length<32?'RELAY_CLIENT_TOKEN_MISSING':reserved.includes(agent)?'RELAY_TOKEN_SCOPE_COLLISION':null;
  return {credentials:error?null:{agent,client,backend},error};
}
export function previewRelayCredentials(env:NodeJS.ProcessEnv=process.env){return previewRelayConfiguration(env).credentials;}

// Invalid JSON-RPC-independent poll payload is authenticated by the Worker,
// then rejected before it updates heartbeat or claims a user's queued job.
export async function probePreviewRelayAgent(agent:string,transport:typeof fetch=fetch){
  try {
    const response=await transport(`${PREVIEW_EDGE}/api/relay/agent/poll`,{method:'POST',headers:{Authorization:`Bearer ${agent}`,'Content-Type':'application/json',Accept:'application/json'},body:'null',redirect:'error',signal:AbortSignal.timeout(10_000)});
    const body=await response.json();
    if(response.status===400&&body?.code==='INVALID_REQUEST')return 'AUTHENTICATED';
    if(response.status===401&&body?.code==='AGENT_AUTH_REQUIRED')return 'TOKEN_MISMATCH';
    return `RELAY_HTTP_${response.status}`;
  } catch {return 'RELAY_PROBE_FAILED';}
}
const rec=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{16,128}$/.test(v);
const str=(v:unknown,n:number):v is string=>typeof v==='string'&&v.length<=n;
function scrub(value:string){let result=value;for(const [k,v] of Object.entries(process.env))if(/KEY|TOKEN|PASSWORD|SECRET|CREDENTIAL/i.test(k)&&v&&v.length>=8)result=result.split(v).join('[REDACTED]');return result;}
export interface PreviewRelayStatus {
  configured: boolean;
  running: boolean;
  online: boolean;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastErrorCode: string | null;
  consecutiveFailures: number;
  pollIntervalMs: number;
  jobsCompleted: number;
  jobsFailed: number;
}
const HEALTHY_POLL_MS=12_000, DRAIN_POLL_MS=400, MIN_BACKOFF_MS=5_000, MAX_BACKOFF_MS=30_000;
function backoffDelay(failures:number){
  const exp=Math.min(MAX_BACKOFF_MS,MIN_BACKOFF_MS*(2**Math.max(0,failures-1)));
  const jitter=Math.floor(Math.random()*500);
  return Math.min(MAX_BACKOFF_MS,exp+jitter);
}
export function createPreviewRelayAgent(ask:(question:string,context:string)=>Promise<unknown>,transport:typeof fetch=fetch,env:NodeJS.ProcessEnv=process.env){
  const {credentials:creds,error:configurationError}=previewRelayConfiguration(env);
  let stopped=false,running=false,busy=false,timer:ReturnType<typeof setTimeout>|undefined;
  let lastSuccessAt:string|null=null,lastErrorAt:string|null=null,lastErrorCode:string|null=configurationError;
  let consecutiveFailures=0,nextIntervalMs=HEALTHY_POLL_MS,jobsCompleted=0,jobsFailed=0;
  function recordSuccess(){lastSuccessAt=new Date().toISOString();consecutiveFailures=0;lastErrorCode=null;}
  function recordError(code:string){lastErrorAt=new Date().toISOString();lastErrorCode=scrub(code).slice(0,64);consecutiveFailures++;}
  async function post(endpoint:'poll'|'complete',body:unknown){
    if(!creds)throw new Error('RELAY_UNCONFIGURED');
    const res=await transport(`${PREVIEW_EDGE}/api/relay/agent/${endpoint}`,{method:'POST',headers:{Authorization:`Bearer ${creds.agent}`,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10_000)});
    if(!res.ok||!res.headers.get('content-type')?.includes('application/json'))throw new Error(`RELAY_HTTP_${res.status}`);
    const r=await res.json();if(!rec(r)||r.ok!==true)throw new Error('RELAY_INVALID_RESPONSE');return r;
  }
  async function sleep(ms:number){if(stopped)return;await new Promise<void>(resolve=>{const t=setTimeout(resolve,ms);t.unref?.();});}
  async function tickWithOutcome():Promise<{ok:boolean;hadJob:boolean}>{
    if(stopped||busy||!creds)return {ok:false,hadJob:false};
    busy=true;
    try{
      const response=await post('poll',{});
      recordSuccess();
      const j=response.job;
      if(j===null)return {ok:true,hadJob:false};
      if(!rec(j)||!id(j.requestId)||!str(j.claim,100)||!str(j.question,2000)||!j.question.trim()||!str(j.context,8000)){
        recordError('RELAY_INVALID_JOB');
        return {ok:false,hadJob:false};
      }
      let completion:Record<string,unknown>={requestId:j.requestId,claim:j.claim,success:false};
      let succeeded=false;
      try{
        // Refuse legacy command jobs even when the edge is an older deployment.
        if(/^\/2809(?:\s|$)/i.test(j.question.trim()))throw new Error('TEXT_ONLY_RELAY');
        const r=await ask(j.question,j.context);
        if(rec(r)&&typeof r.reply==='string'&&str(r.model,200)&&str(r.provider,100)&&!['host-diagnostics','bridge-2809'].includes(r.provider)){
          const clean=scrub(r.reply), marker='\n\n[Odpowiedź skrócona przez limit mostu 2809; poproś o dalszą część.]';
          let limit=Math.min(clean.length,12000);
          const clipped=()=>limit<clean.length?clean.slice(0,Math.max(0,limit-marker.length)).replace(/[\uD800-\uDBFF]$/,'')+marker:clean;
          const allowedTools=new Set(['ars360_relation','lambda_algebra97','ars360_global_telemetry','ars360_triangle_status']);
          const toolsInvoked=Array.isArray(r.toolsInvoked)?r.toolsInvoked.slice(0,32).flatMap(t=>rec(t)&&typeof t.name==='string'&&allowedTools.has(t.name)&&typeof t.ok==='boolean'?[{name:t.name,ok:t.ok}]:[]):[];
          const result={reply:clipped(),model:scrub(r.model),provider:scrub(r.provider),toolsInvoked};
          // Reserve room for JSON escaping, UTF-8 bytes and completion metadata.
          while(Buffer.byteLength(JSON.stringify(result),'utf8')>60*1024&&limit>marker.length){limit=Math.floor(limit*0.8);result.reply=clipped();}
          completion={...completion,success:true,result};
          succeeded=true;
        }
      }catch{/* never synthesize output or retry a model call */}
      // Only the completion receipt may be retried; never re-run the question.
      for(let i=0;i<3;i++){
        try{
          await post('complete',completion);
          recordSuccess();
          if(succeeded)jobsCompleted++;else jobsFailed++;
          return {ok:true,hadJob:true};
        }catch(err){
          recordError(err instanceof Error?err.message:'RELAY_COMPLETE_ERROR');
          if(stopped)break;
          if(i<2)await sleep(500*(i+1));
        }
      }
      jobsFailed++;
      return {ok:false,hadJob:true};
    }catch(err){
      recordError(err instanceof Error?err.message:'RELAY_POLL_ERROR');
      return {ok:false,hadJob:false};
    }finally{busy=false;}
  }
  async function tick(){return (await tickWithOutcome()).ok;}
  const run=async()=>{
    const outcome=await tickWithOutcome();
    if(!stopped){
      nextIntervalMs=outcome.ok?(outcome.hadJob?DRAIN_POLL_MS:HEALTHY_POLL_MS):backoffDelay(consecutiveFailures);
      timer=setTimeout(run,nextIntervalMs);
      timer.unref?.();
    }
  };
  const instance = {
    configured:Boolean(creds),
    tick,
    getStatus():PreviewRelayStatus{
      const lastOkMs=lastSuccessAt?Date.parse(lastSuccessAt):0;
      return {configured:Boolean(creds),running,online:running&&lastOkMs>0&&Date.now()-lastOkMs<50_000,lastSuccessAt,lastErrorAt,lastErrorCode,consecutiveFailures,pollIntervalMs:nextIntervalMs,jobsCompleted,jobsFailed};
    },
    start(){if(!creds||stopped||timer)return;running=true;timer=setTimeout(run,0);timer.unref?.();},
    stop(){stopped=true;running=false;if(timer){clearTimeout(timer);timer=undefined;}},
  };
  activePreviewRelayAgent = instance;
  return instance;
}

let activePreviewRelayAgent: ReturnType<typeof createPreviewRelayAgent> | null = null;
export function getActivePreviewRelayStatus(): PreviewRelayStatus | null {
  return activePreviewRelayAgent ? activePreviewRelayAgent.getStatus() : null;
}
