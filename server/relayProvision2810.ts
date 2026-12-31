/** Operator-run setup for the new Worker only; never rotates a legacy connector.
 * Use existing durable Secrets; never generate or print credentials.
 */
import { pathToFileURL } from 'node:url';
import { SYSTEM_2810_EDGE } from './relayEndpoint';
const ACCOUNT = '8b4fc8cc0b4ff64c37b130683d86face';
const CF = 'https://api.cloudflare.com/client/v4/accounts/' + ACCOUNT + '/workers/scripts/system-2810/secrets';
type Opts = { env?:NodeJS.ProcessEnv; transport?:typeof fetch; apply?:boolean; agentOnly?:boolean };
const forbidden = ['OPERATOR_TOKEN','MCP_AUTH_TOKEN','MCP_WRITE_TOKEN','CF_EDGE_MCP_TOKEN','BACKEND_AUTH_TOKEN','CF_EDGE_BACKEND_TOKEN','GEMINI_API_KEY','GITHUB_TOKEN','CLOUDFLARE_API_TOKEN','GPT_OSS_API_KEY','VLLM_API_KEY','VLLM_FALLBACK_API_KEY','ORIGIN_2809_TOKEN','OPERATOR_SETUP_KEY','EBON_HAWK_28_MCP_TOKEN','ALEX_1_MCP_TOKEN','GMAIL_REFRESH_TOKEN','GMAIL_CLIENT_SECRET'];
export async function provisionRelay2810(options: Opts = {}) {
  const env = options.env ?? process.env, transport = options.transport ?? fetch;
  const agentOnly=options.agentOnly===true;
  const agent = env.RELAY_AGENT_TOKEN?.trim() || '', client = agentOnly?'':env.RELAY_CHATGPT_TOKEN?.trim() || '';
  const token = env.CLOUDFLARE_API_TOKEN?.trim() || '';
  const errors: string[] = [];
  // Per-host secrets are provisioned only by the owner; never rewrite the other host's token.
  if ([env.RELAY_HOST_ID, env.RELAY_PRIMARY_HOST, env.RELAY_AISTUDIO_AGENT_TOKEN, env.RELAY_DEBIAN_AGENT_TOKEN].some(v=>Boolean(v?.trim()))) {
    return {ok:false,errors:['MANUAL_PER_HOST_SECRETS_REQUIRED'],changed:[]};
  }
  if (env.PREVIEW_RELAY_EDGE_URL?.trim().replace(/\/+$/,'') !== SYSTEM_2810_EDGE) errors.push('SET_EXPLICIT_PREVIEW_RELAY_EDGE_URL_TO_SYSTEM_2810');
  if (agent.length < 32 || (!agentOnly&&client.length < 32)) errors.push(agentOnly?'PERSIST_RELAY_AGENT_TOKEN_IN_AI_STUDIO':'PERSIST_DISTINCT_RELAY_SECRETS_IN_AI_STUDIO');
  const reserved = forbidden.map(k=>env[k]?.trim()).filter(Boolean);
  if (reserved.includes(agent)||(!agentOnly&&(agent===client||reserved.includes(client)))) errors.push('RELAY_CREDENTIAL_SCOPE_COLLISION');
  if (env.CLOUDFLARE_ACCOUNT_ID !== ACCOUNT || !token) errors.push('CLOUDFLARE_ADMIN_CREDENTIALS_REQUIRED');
  if (errors.length) return { ok:false, errors, changed:[] };
  async function send(url:string,init:RequestInit) {
    const res = await transport(url,{...init,redirect:'error',signal:AbortSignal.timeout(10_000)});
    return { status:res.status, body:await res.json().catch(()=>({})) as Record<string,unknown> };
  }
  async function probe() {
    // Invalid poll body: authorized requests yield HTTP 400 before any claim/heartbeat.
    const a=await send(SYSTEM_2810_EDGE+'/api/relay/agent/poll',{method:'POST',headers:{Authorization:'Bearer '+agent,'Content-Type':'application/json'},body:'null'});
    const c=agentOnly?{status:0,body:{} as Record<string,unknown>}:await send(SYSTEM_2810_EDGE+'/api/relay/status',{method:'GET',headers:{Authorization:'Bearer '+client,Accept:'application/json'}});
    return {
      agentVerified:a.status===400&&a.body.code==='INVALID_REQUEST',agentStatus:a.status,
      clientVerified:!agentOnly&&c.status===200&&c.body.ok===true&&typeof c.body.agentOnline==='boolean',clientStatus:agentOnly?null:c.status,
      agentOnline:c.status===200&&c.body.ok===true&&c.body.agentOnline===true,
      repairableAgent:(a.status===401&&a.body.code==='INVALID_RELAY_AGENT_TOKEN')||(a.status===503&&a.body.code==='RELAY_AGENT_TOKEN_UNCONFIGURED'),
      repairableClient:!agentOnly&&((c.status===401&&c.body.code==='INVALID_RELAY_CLIENT_TOKEN')||(c.status===503&&c.body.code==='RELAY_CLIENT_TOKENS_UNCONFIGURED'))
    };
  }
  const changed:string[]=[];
  try {
    let verified=await probe();
    if (options.apply && ((!verified.agentVerified&&verified.repairableAgent)||(!verified.clientVerified&&verified.repairableClient))) {
      // Only the two relay secrets; never touch OPERATOR_TOKEN or MCP_AUTH_TOKEN.
      const repairs:Array<[string,string]>=[];
      if(!verified.agentVerified&&verified.repairableAgent) repairs.push(['RELAY_AGENT_TOKEN',agent]);
      if(!verified.clientVerified&&verified.repairableClient) repairs.push(['RELAY_CHATGPT_TOKEN',client]);
      for(const [name,text] of repairs) {
        const response=await send(CF,{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({name,text,type:'secret_text'})});
        if(response.status <200||response.status>=300||response.body.success!==true) return {ok:false,errors:['CLOUDFLARE_SECRET_UPDATE_FAILED'],changed};
        changed.push(name);
      }
      verified=await probe();
    }
    return {ok:verified.agentVerified&&(agentOnly||verified.clientVerified),changed,verified,mode:options.apply?'apply':'check'};
  } catch { return {ok:false,errors:['RELAY_OR_CLOUDFLARE_UNAVAILABLE'],changed}; }
}

type StartupOptions = {
  env:NodeJS.ProcessEnv;
  transport?:typeof fetch;
  reconnect:()=>Promise<boolean>;
};
type StartupState = {
  state:'idle'|'skipped'|'running'|'verified'|'blocked'|'failed';
  reason:string|null;
  changed:string[];
  authenticationVerified:boolean;
  agentOnline:boolean|null;
  checkedAt:string|null;
};
/** One bounded repair per startup, no credential generation. Do not block HTTP startup. */
export function createRelayAutoProvisioner(options:StartupOptions) {
  let state:StartupState={state:'idle',reason:null,changed:[],authenticationVerified:false,agentOnline:null,checkedAt:null};
  let active:Promise<StartupState>|null=null;
  let stopped=false;
  async function run():Promise<StartupState> {
    const env=options.env;
    if(env.RELAY_ENABLED?.trim()==='false'||env.RELAY_AUTO_PROVISION?.trim()==='false'){
      state={...state,state:'skipped',reason:'AUTO_PROVISION_DISABLED',checkedAt:new Date().toISOString()};return state;
    }
    if(env.PREVIEW_RELAY_EDGE_URL?.trim().replace(/\/+$/,'')!==SYSTEM_2810_EDGE){
      state={...state,state:'skipped',reason:'NOT_EXPLICIT_SYSTEM_2810',checkedAt:new Date().toISOString()};return state;
    }
    state={...state,state:'running',reason:null,checkedAt:new Date().toISOString()};
    try {
      const result=await provisionRelay2810({env,transport:options.transport,apply:true,agentOnly:true});
      if(stopped)return state;
      const verified=Boolean(result.ok);
      state={...state,state:verified?'verified':result.errors?.length?'blocked':'failed',
        reason:verified?null:result.errors?.[0]??'RELAY_AUTH_UNVERIFIED',
        changed:result.changed,authenticationVerified:verified,
        agentOnline:result.verified?.clientVerified?result.verified.agentOnline:null,checkedAt:new Date().toISOString()};
      // New auth is confirmed, then request the existing single-flight poll.
      if(verified&&!stopped){
        try{state={...state,agentOnline:await options.reconnect(),checkedAt:new Date().toISOString()};}
        catch{state={...state,agentOnline:false,reason:'RELAY_RECONNECT_FAILED',checkedAt:new Date().toISOString()};}
      }
      return state;
    } catch { state={...state,state:'failed',reason:'AUTO_PROVISION_FAILED',checkedAt:new Date().toISOString()};return state; }
  }
  return {
    start:()=>{if(!active&&!stopped)active=run();return active??Promise.resolve(state);},
    status:()=>({...state,changed:[...state.changed]}),
    stop:()=>{stopped=true;},
  };
}

if(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Do not load ephemeral .env: only secrets already injected in the runtime.
  const result=await provisionRelay2810({apply:process.argv.includes('--apply'),agentOnly:!process.argv.includes('--repair-client')});
  console.log(JSON.stringify(result,null,2));
  process.exitCode=result.ok?0:1;
}
