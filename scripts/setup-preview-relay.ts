import {loadDotEnvFile,ensureLocalVmEnvFiles} from '../server/envLoader.ts';
import {previewRelayCredentials,probePreviewRelayAgent} from '../server/previewRelay.ts';
import {pathToFileURL} from 'node:url';

// A repair may change ONLY the remote agent credential, never the client,
// backend, write, or ChatGPT credential. It first verifies authentication
// using a payload that cannot claim jobs or report a false heartbeat.
export async function repairPreviewRelayAgent(agent:string,putAgent:(agent:string)=>Promise<void>,probe=probePreviewRelayAgent,delay=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))){
  const initial=await probe(agent);
  if(initial==='AUTHENTICATED')return 'ALREADY_MATCHED';
  if(initial!=='TOKEN_MISMATCH')throw Error(initial);
  await putAgent(agent);
  for(let i=0;i<5;i++){
    if(i>0)await delay(2000);
    if(await probe(agent)==='AUTHENTICATED')return 'AGENT_REPAIRED';
  }
  throw Error('AGENT_UPDATE_NOT_VERIFIED');
}

async function main(mode:string|undefined){
  if(mode!==undefined&&mode!=='--repair-agent')throw Error('USE_SETUP_OR_REPAIR_AGENT');
  // Capture before loading .env. An ephemeral auto-generated credential must
  // never replace a deployed secret. AI Studio Secrets or a durable service
  // environment must supply the token for a deliberate repair.
  const runtimeAgent=process.env.RELAY_AGENT_TOKEN?.trim();
  loadDotEnvFile();
  const cf=process.env.CLOUDFLARE_API_TOKEN?.trim();
  if(!cf||process.env.RELAY_ENABLED!=='true')throw Error('SET_CLOUDFLARE_API_TOKEN_AND_RELAY_ENABLED');
  if(mode==='--repair-agent'&&(!runtimeAgent||runtimeAgent.length<32))throw Error('SET_PERSISTENT_RELAY_AGENT_TOKEN_FIRST');
  ensureLocalVmEnvFiles();
  const acct=(process.env.CLOUDFLARE_ACCOUNT_ID||'').trim();
  const c=previewRelayCredentials();
  if(!/^[a-f0-9]{32}$/i.test(acct))throw Error('SET_CLOUDFLARE_ACCOUNT_ID');
  if(!c)throw Error('SET_DISTINCT_STRONG_RELAY_AND_MCP_TOKENS');
  const base=`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(acct)}/workers/scripts/ship-2809-edge/secrets`;
  const headers={Authorization:`Bearer ${cf}`,'Content-Type':'application/json'};
  async function call(method:string,body?:unknown){
    const response=await fetch(base,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
    const result=await response.json();
    if(!response.ok||result.success!==true)throw Error(`CLOUDFLARE_${method}_HTTP_${response.status}`);
    return result.result;
  }
  if(mode==='--repair-agent'){
    if(c.agent!==runtimeAgent)throw Error('PERSISTENT_AGENT_TOKEN_MISMATCH');
    const outcome=await repairPreviewRelayAgent(c.agent,async(agent)=>{
      await call('PUT',{name:'RELAY_AGENT_TOKEN',text:agent,type:'secret_text'});
    });
    console.log(`${outcome}: agent authentication verified; restart preview and check agentOnline=true. No other Worker secrets changed.`);
    return;
  }
  if(c.backend.length<32||c.backend===c.client||c.backend===c.agent)throw Error('SET_DISTINCT_BACKEND_AUTH_TOKEN');
  const existing=await call('GET');
  if(!Array.isArray(existing))throw Error('UNEXPECTED_SECRET_LIST');
  const names=new Set(existing.map(x=>x.name));
  for(const [name,value] of Object.entries({RELAY_AGENT_TOKEN:c.agent,MCP_AUTH_TOKEN:c.client,BACKEND_AUTH_TOKEN:c.backend})){
    if(names.has(name)){console.log(`${name}: already exists; preserved`);continue;}
    await call('PUT',{name,text:value,type:'secret_text'});
    console.log(`${name}: configured`);
  }
  const status=await probePreviewRelayAgent(c.agent);
  if(status!=='AUTHENTICATED')throw Error(status);
  console.log('Agent authentication verified. Restart preview and check agentOnline=true. No secret values printed.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main(process.argv[2]).catch(e=>{
    console.error('Relay setup failed:',e instanceof Error&&/^[A-Z_0-9]+$/.test(e.message)?e.message:'RELAY_SETUP_ERROR');
    process.exitCode=1;
  });
}
