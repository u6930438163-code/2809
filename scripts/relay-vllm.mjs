// Node 24, on the vLLM host. Use --check first. Stop the old preview
// poller (RELAY_ENABLED=false and restart it) before --serve.
// node --env-file=.env scripts/relay-vllm.mjs --serve
// Reuses RELAY_AGENT_TOKEN and CF_EDGE_MCP_TOKEN (or MCP_AUTH_TOKEN).
import {createPreviewRelayAgent} from '../server/previewRelay.ts';
import {pathToFileURL} from 'node:url';

const allowed = new Set(['openai/gpt-oss-20b','openai/gpt-oss-20b:latest',
  'gpt-oss:20b','gpt-oss:20b:latest','gpt-oss-20b']);

export async function connect(env=process.env, transport=fetch) {
  const url = new URL(env.VLLM_BASE_URL || 'http://127.0.0.1:8100');
  if (url.protocol !== 'http:' || !['127.0.0.1','[::1]','localhost'].includes(url.hostname)
      || url.username || url.password || url.search || url.hash || !['/','/v1','/v1/'].includes(url.pathname))
    throw Error('LOCAL_URL_REQUIRED');
  const headers = {'Content-Type':'application/json'};
  if (env.VLLM_API_KEY?.trim()) headers.Authorization = 'Bearer '+env.VLLM_API_KEY.trim();
  async function request(path, body) {
    const res = await transport(url.origin+'/v1/'+path, {
      method:body?'POST':'GET', headers, redirect:'error',
      signal:AbortSignal.timeout(body?60000:5000), body:JSON.stringify(body)
    });
    if (!res.ok) throw Error('VLLM_HTTP_'+res.status);
    return res.json();
  }
  const models = await request('models');
  const model = models.data?.find(m=>allowed.has(m?.id))?.id;
  if (!model) throw Error('GPT_OSS_20B_MISSING');
  async function ask(question, context) {
    const messages = [];
    messages.push({role:'user',content:context?JSON.stringify({context,question}):question});
    const result = await request('chat/completions',{model,messages,stream:false,max_tokens:1024});
    const reply = result.choices?.[0]?.message?.content;
    if (result.model !== model || typeof reply !== 'string' || !reply.trim() || reply.length>12000)
      throw Error('INVALID_MODEL_RESPONSE');
    return {reply,model,provider:'vllm'};
  }
  const probe = await ask('Return only the number equal to 31 plus 42.');
  if (probe.reply.trim() !== '73') throw Error('INFERENCE_CHECK_FAILED');
  return {model,ask};
}

async function main(mode) {
  if (!['--check','--serve'].includes(mode)) throw Error('USE_CHECK_OR_SERVE');
  const {model,ask} = await connect();
  console.log('Local inference OK:',model);
  if (mode==='--check') return;
  const agent = createPreviewRelayAgent(ask);
  if (!agent.configured) throw Error('RELAY_CREDENTIALS_REQUIRED');
  if (!await agent.tick()) throw Error('RELAY_CHECK_FAILED');
  console.log('Relay tick OK');
  let timer, stopped=false;
  async function poll() {
    try { if (!await agent.tick()) console.error('Relay tick failed'); }
    finally { if (!stopped) timer=setTimeout(poll,5000); }
  }
  timer=setTimeout(poll,5000);
  for (const sig of ['SIGINT','SIGTERM']) process.once(sig,()=>{
    stopped=true; agent.stop(); clearTimeout(timer); process.exitCode=0;
  });
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  main(process.argv[2]).catch(e=>{
    console.error(/^[A-Z_0-9]+$/.test(e.message)?e.message:'Check local vLLM connectivity and configuration');
    process.exitCode=1;
  });
