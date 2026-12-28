import {loadDotEnvFile,ensureLocalVmEnvFiles} from '../server/envLoader.ts';
import {previewRelayCredentials} from '../server/previewRelay.ts';
// Explicit one-time setup on the existing AI Studio Node host. No secret output,
// no new billing or account resources, no overwrite of existing Worker secrets.
loadDotEnvFile();
const cf=process.env.CLOUDFLARE_API_TOKEN?.trim();
if(!cf||process.env.RELAY_ENABLED!=='true'){console.error('Set CLOUDFLARE_API_TOKEN and RELAY_ENABLED=true in AI Studio Secrets. No changes.');process.exit(1);}
ensureLocalVmEnvFiles();
const acct=(process.env.CLOUDFLARE_ACCOUNT_ID||'').trim();
const c=previewRelayCredentials();
if(!acct){console.error('Set CLOUDFLARE_ACCOUNT_ID in environment/Secrets. No changes.');process.exit(1);}
const base=`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(acct)}/workers/scripts/ship-2809-edge/secrets`;
if(!cf||!c){console.error('Missing CLOUDFLARE_API_TOKEN or strong MCP_AUTH_TOKEN / relay credentials. No changes.');process.exit(1);}
if(!c.backend||c.backend.length<32||c.backend===c.client||c.backend===c.agent){console.error('Missing separate strong BACKEND_AUTH_TOKEN. No changes.');process.exit(1);}
const headers={Authorization:`Bearer ${cf}`,'Content-Type':'application/json'};
async function call(method:string,body?:unknown){const response=await fetch(base,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});const result=await response.json();if(!response.ok||result.success!==true)throw new Error(`Cloudflare ${method} HTTP ${response.status}`);return result.result;}
try{const existing=await call('GET');if(!Array.isArray(existing))throw new Error('Unexpected secret list');const names=new Set(existing.map(x=>x.name));for(const [name,value] of Object.entries({RELAY_AGENT_TOKEN:c.agent,MCP_AUTH_TOKEN:c.client,BACKEND_AUTH_TOKEN:c.backend})){if(names.has(name)){console.log(`${name}: already exists; preserved (match not verified)`);continue;}await call('PUT',{name,text:value,type:'secret_text'});console.log(`${name}: configured`);}console.log('Done. Set RELAY_ENABLED=true and restart preview. No secret values printed.');}catch(e){console.error('Setup failed:',e instanceof Error?e.message:'Request error');process.exitCode=1;}
