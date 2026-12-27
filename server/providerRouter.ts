import type { MitekLlmClientLike, VllmChatRequest, VllmChatResponse } from './mitekLlm.ts';

// Documented Google endpoint, not api.openai.com. A custom gateway must be an
// explicitly configured loopback tunnel; never send credentials to an arbitrary URL.
const GOOGLE_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';
export type ProviderName = 'gemini' | 'vllm';
type ProviderState = { provider: ProviderName; model: string | null; state: 'UNCONFIGURED' | 'UNVERIFIED' | 'READY' | 'ERROR' | 'OFFLINE' | 'MISSING_MODEL' | 'DISABLED'; checkedAt: string | null; error: string | null; proof: 'none' | 'models' | 'completion' };
const initial = (provider: ProviderName): ProviderState => ({provider, model:null,state:'UNVERIFIED',checkedAt:null,error:null,proof:'none'});
let geminiState = initial('gemini');
let vllmState = initial('vllm');
let lastCompletion: {provider:ProviderName;model:string;at:string} | null = null;

export function routingEnabled(env = process.env): boolean {
  return env.PRIMARY_PROVIDER === 'gemini' && env.OPENAI_ENABLED !== 'true' && env.OPENAI_REQUIRED !== 'true';
}
export function fallbackEnabled(env = process.env): boolean {
  return env.AUTO_FALLBACK === 'true' && env.FALLBACK_PROVIDER === 'vllm' && env.VLLM_ENABLED !== 'false';
}
function geminiConfig(env = process.env) {
  const key = env.GEMINI_API_KEY?.trim();
  const model = env.GEMINI_MODEL?.trim();
  if (!key || !model) return null;
  if (model.length > 200 || !/^[\w./:-]+$/.test(model)) throw new Error('Invalid Gemini model configuration');
  const raw = env.GEMINI_BASE_URL?.trim() || GOOGLE_BASE;
  const u = new URL(raw);
  const loopback = u.protocol === 'http:' && ['127.0.0.1','[::1]','localhost'].includes(u.hostname);
  if (u.username || u.password || u.search || u.hash || (!loopback && raw.replace(/\/+$/, '') !== GOOGLE_BASE)) throw new Error('Invalid Gemini endpoint configuration');
  return {key, model, base:u.href.replace(/\/+$/, '')};
}
export function redactConfiguredSecrets(text:string,env=process.env){let out=text;for(const [name,value] of Object.entries(env))if(/(?:TOKEN|KEY|SECRET|PASSWORD|CREDENTIAL)/i.test(name)&&value&&value.length>=8)out=out.split(value).join('[REDACTED]');return out.replace(/\b(?:ghp_|github_pat_|AIza)[A-Za-z0-9_-]{12,}\b/g,'[REDACTED]');}
function normalizeModel(model: string) { return model.replace(/^models\//, ''); }
function matchingModel(model: unknown, wanted: string): model is string { return typeof model === 'string' && normalizeModel(model) === normalizeModel(wanted); }
class UpstreamFailure extends Error { constructor(public readonly status: number, public readonly reason: string) { super(reason); } }
// No raw upstream body or key in errors/status. Never follow redirects.
async function boundedJSON(response: Response): Promise<any> {
  if (!response.ok) throw new UpstreamFailure(response.status, `HTTP ${response.status}`);
  const reader = response.body?.getReader();
  if (!reader) throw new UpstreamFailure(502,'Empty upstream response');
  let bytes=0; const decoder = new TextDecoder(); let body='';
  try { for (;;) { const {done,value} = await reader.read(); if (done) break; bytes += value.byteLength; if (bytes > 2_000_000) throw new UpstreamFailure(502,'Upstream response too large'); body += decoder.decode(value,{stream:true}); } body += decoder.decode(); return JSON.parse(body); }
  catch (e) { await reader.cancel().catch(()=>{}); throw e instanceof UpstreamFailure ? e : new UpstreamFailure(502,'Invalid upstream response'); }
}
function errorReason(e:unknown):string { return e instanceof UpstreamFailure ? e.reason : e instanceof Error && (e.name==='TimeoutError'||e.name==='AbortError') ? 'Timeout' : 'Provider unavailable or invalid configuration'; }
function setGemini(model:string|null,state:ProviderState['state'],error:string|null,proof:ProviderState['proof']='none') { geminiState={provider:'gemini',model,state,checkedAt:new Date().toISOString(),error,proof}; }
export function recordVllmState(model:string|null, state:ProviderState['state'], error:string|null, proof:ProviderState['proof']='none') { vllmState={provider:'vllm',model,state,checkedAt:new Date().toISOString(),error,proof}; }
export function getProviderStatus(env = process.env) {
  let g = geminiState;
  try { const config=geminiConfig(env); if (!routingEnabled(env)) g={...initial('gemini'),state:'DISABLED'}; else if (!config) g={...initial('gemini'),model:env.GEMINI_MODEL?.trim()||null,state:'UNCONFIGURED',error:'GEMINI_API_KEY and GEMINI_MODEL required'}; else if (!matchingModel(g.model,config.model)) g={...initial('gemini'),model:config.model}; } catch { g={...initial('gemini'),state:'ERROR',error:'Invalid Gemini configuration'}; }
  return {primary:routingEnabled(env)?'gemini':'vllm',fallback:fallbackEnabled(env)?'vllm':null,openaiRequired:false,openaiEnabled:false,providers:[g,env.VLLM_ENABLED==='false'?{...initial('vllm'),state:'DISABLED'}:vllmState],lastCompletion};
}
export async function probeGemini(transport:typeof fetch=fetch, env=process.env) {
  if (!routingEnabled(env)) return;
  let cfg:ReturnType<typeof geminiConfig>=null;
  try {
    cfg=geminiConfig(env); if (!cfg) return;
    const data=await boundedJSON(await transport(`${cfg.base}/models`,{headers:{Authorization:`Bearer ${cfg.key}`},redirect:'error',signal:AbortSignal.timeout(5000)}));
    if (!Array.isArray(data.data)||!data.data.some((m:any)=>matchingModel(m?.id,cfg!.model))) throw new UpstreamFailure(404,'Configured Gemini model not listed');
    setGemini(cfg.model,'READY',null,'models');
  } catch(e) {setGemini(cfg?.model??null,'ERROR',errorReason(e));}
}
export function recordCompletion(provider:ProviderName,model:string) {
  lastCompletion={provider,model,at:new Date().toISOString()};
  if(provider==='gemini') setGemini(model,'READY',null,'completion'); else recordVllmState(model,'READY',null,'completion');
}
// One router per turn. On failure it switches once and keeps ALL messages (incl.
// already executed tool results). It never restarts the conversation or tools.
export class TurnProviderRouter implements MitekLlmClientLike {
  public provider:ProviderName='gemini';
  public model:string|null=null;
  public fallbackReason:string|null=null;
  constructor(private readonly vllm:MitekLlmClientLike,private readonly transport:typeof fetch=fetch,private readonly env=process.env,private readonly timeoutMs=30_000) {}
  async chat(request:VllmChatRequest, options?:{finalizationOnly?:boolean}):Promise<VllmChatResponse> {
    if (this.provider==='gemini') {
      let cfg:ReturnType<typeof geminiConfig>=null;
      try {
        cfg=geminiConfig(this.env);
        if(!cfg) throw new UpstreamFailure(503,'Gemini not configured');
        const data=await boundedJSON(await this.transport(`${cfg.base}/chat/completions`,{method:'POST',headers:{Authorization:`Bearer ${cfg.key}`,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(options?.finalizationOnly?Math.min(this.timeoutMs,15_000):this.timeoutMs),body:JSON.stringify({...request,model:cfg.model,messages:request.messages.map(m=>({...m,content:typeof m.content==='string'?redactConfiguredSecrets(m.content,this.env):m.content}))})})) as VllmChatResponse;
        const choice=data.choices?.[0];
        // A safety refusal is a valid response; do not retry it on another provider.
        if (!matchingModel(data.model,cfg.model) || choice?.message?.role!=='assistant' || (typeof choice.message.content!=='string' && !Array.isArray(choice.message.tool_calls) && choice.finish_reason!=='content_filter')) throw new UpstreamFailure(502,'Invalid Gemini completion or model mismatch');
        this.model=data.model;setGemini(cfg.model,'READY',null,'completion');return data;
      } catch(e) {
        if(options?.finalizationOnly)throw e;
        this.fallbackReason=errorReason(e);setGemini(cfg?.model??null,'ERROR',this.fallbackReason);
        if(!fallbackEnabled(this.env)) throw new Error('Gemini unavailable; fallback disabled');
        this.provider='vllm';
      }
    }
    try {const sanitized={...request,messages:request.messages.map(m=>m.tool_calls?{...m,tool_calls:m.tool_calls.map(({extra_content,...call})=>call)}:m)};const response=await this.vllm.chat(sanitized,options);if(typeof response.model!=='string'||!response.model.trim()||response.choices?.[0]?.message?.role!=='assistant')throw new UpstreamFailure(502,'Invalid vLLM completion');this.model=response.model;return response;} catch(e){if(!options?.finalizationOnly)recordVllmState(request.model,'ERROR',errorReason(e));throw e;}
  }
}
