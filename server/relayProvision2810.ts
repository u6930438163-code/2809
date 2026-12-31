/** Operator-run setup for the new Worker only; never rotates a legacy connector.
 * Use existing durable Secrets; never generate or print credentials.
 */
import { pathToFileURL } from 'node:url';
import { SYSTEM_2810_EDGE } from './relayEndpoint';
const ACCOUNT = '8b4fc8cc0b4ff64c37b130683d86face';
const CF = 'https://api.cloudflare.com/client/v4/accounts/' + ACCOUNT + '/workers/scripts/system-2810/secrets';
type Opts = { env?:NodeJS.ProcessEnv; transport?:typeof fetch; apply?:boolean };
const forbidden = ['OPERATOR_TOKEN','MCP_AUTH_TOKEN','MCP_WRITE_TOKEN','CF_EDGE_MCP_TOKEN','BACKEND_AUTH_TOKEN','GEMINI_API_KEY','GITHUB_TOKEN','CLOUDFLARE_API_TOKEN'];
export async function provisionRelay2810(options: Opts = {}) {
  const env = options.env ?? process.env, transport = options.transport ?? fetch;
  const agent = env.RELAY_AGENT_TOKEN?.trim() || '', client = env.RELAY_CHATGPT_TOKEN?.trim() || '';
  const token = env.CLOUDFLARE_API_TOKEN?.trim() || '';
  const errors: string[] = [];
  if (env.PREVIEW_RELAY_EDGE_URL?.trim().replace(/\/+$/,'') !== SYSTEM_2810_EDGE) errors.push('SET_EXPLICIT_PREVIEW_RELAY_EDGE_URL_TO_SYSTEM_2810');
  if (agent.length < 32 || client.length < 32) errors.push('PERSIST_DISTINCT_RELAY_SECRETS_IN_AI_STUDIO');
  const reserved = forbidden.map(k=>env[k]?.trim()).filter(Boolean);
  if (agent === client || reserved.includes(agent) || reserved.includes(client)) errors.push('RELAY_CREDENTIAL_SCOPE_COLLISION');
  if (env.CLOUDFLARE_ACCOUNT_ID !== ACCOUNT || !token) errors.push('CLOUDFLARE_ADMIN_CREDENTIALS_REQUIRED');
  if (errors.length) return { ok:false, errors, changed:[] };
  async function send(url:string,init:RequestInit) {
    const res = await transport(url,{...init,redirect:'error',signal:AbortSignal.timeout(10_000)});
    return { status:res.status, body:await res.json().catch(()=>({})) as Record<string,unknown> };
  }
  async function probe() {
    // Invalid poll body: authorized requests yield HTTP 400 before any claim/heartbeat.
    const a=await send(SYSTEM_2810_EDGE+'/api/relay/agent/poll',{method:'POST',headers:{Authorization:'Bearer '+agent,'Content-Type':'application/json'},body:'null'});
    const c=await send(SYSTEM_2810_EDGE+'/api/relay/status',{method:'GET',headers:{Authorization:'Bearer '+client,Accept:'application/json'}});
    return {
      agentVerified:a.status===400&&a.body.code==='INVALID_REQUEST',agentStatus:a.status,
      clientVerified:c.status===200&&c.body.ok===true&&typeof c.body.agentOnline==='boolean',clientStatus:c.status,
      agentOnline:c.status===200&&c.body.ok===true&&c.body.agentOnline===true,
      repairableAgent:[401,503].includes(a.status),
      repairableClient:[401,503].includes(c.status)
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
    return {ok:verified.agentVerified&&verified.clientVerified,changed,verified,mode:options.apply?'apply':'check'};
  } catch { return {ok:false,errors:['RELAY_OR_CLOUDFLARE_UNAVAILABLE'],changed}; }
}
if(process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Do not load ephemeral .env: only secrets already injected in the runtime.
  const result=await provisionRelay2810({apply:process.argv.includes('--apply')});
  console.log(JSON.stringify(result,null,2));
  process.exitCode=result.ok?0:1;
}
