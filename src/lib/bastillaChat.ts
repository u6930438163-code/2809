import { timingSafeEqual } from 'node:crypto';
import type { Request, Response as ExpressResponse } from 'express';
import { collectNamedReports, namedReportIntent, renderNamedReports } from './bastillaNamedReports';
import type { ChatAttachment } from '../kernel/chatAttachments';
import { formatChatMessage } from '../kernel/chatAttachments';

export const BASTILLA_AGENT='Bastilla Mitek';
export const BASTILLA_MODEL='gemini-3.5-flash-lite';
const GOOGLE='https://generativelanguage.googleapis.com/v1beta/models/'+BASTILLA_MODEL+':generateContent';
const goodKey=(value?:string)=>!!value?.trim()&&!/^(none|null|YOUR_|MY_|PLACEHOLDER)/i.test(value.trim());
const obj=(value:unknown):value is Record<string,any>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const modelName=(value:unknown)=>typeof value==='string'&&/^[A-Za-z0-9_./:-]{1,160}$/.test(value)?value:null;
export function authorizedBastilla(req:Request,res:ExpressResponse) {
  if(res.locals.nativeOperator===true)return true;
  const expected=Buffer.from(process.env.SVL_OPERATOR_TOKEN||'');
  const actual=Buffer.from(req.get('x-svl-native-token')||req.get('authorization')?.replace(/^Bearer /i,'')||'');
  return expected.length>=32&&expected.length<=512&&expected.length===actual.length&&timingSafeEqual(expected,actual);
}
interface Turn {agent:string;tekst:string;source?:string}
interface Config {geminiKey:string;vllm?:{url:string;key:string;model:string}}
export function bastillaConfig(env:NodeJS.ProcessEnv=process.env):Config {
  const out:Config={geminiKey:goodKey(env.GEMINI_API_KEY)?env.GEMINI_API_KEY!.trim():''};
  if(env.BASTILLA_VLLM_ENABLED!=='true')return out;
  try{
    const url=new URL(env.VLLM_BASE_URL||'');const model=modelName(env.VLLM_MODEL_ID||env.VLLM_MODEL);
    // Administrator-controlled explicit HTTPS endpoint or loopback, not a user-provided address.
    if(!model||!goodKey(env.VLLM_API_KEY)||url.username||url.password||url.search||url.hash||!/^\/v1\/?$/.test(url.pathname))return out;
    if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))return out;
    if(/(^|\.)openai\.com$/i.test(url.hostname)||/\.chatgpt\.site$/i.test(url.hostname))return out;
    out.vllm={url:url.href.replace(/\/$/,''),key:env.VLLM_API_KEY!.trim(),model};
  }catch{/* No guessed URL. */}
  return out;
}
type Evidence={provider:'gemini'|'vllm'|'verified-report';configuredModel:string|null;actualModel:string|null;checkedAt:string;latencyMs:number;inference:boolean};
let lastEvidence:Evidence|null=null;
let lastFailure:string|null=null;
export function bastillaStatus(config=bastillaConfig()){
  return {success:true,agent:BASTILLA_AGENT,configured:!!config.geminiKey||!!config.vllm,primary:{provider:'gemini',model:BASTILLA_MODEL,configured:!!config.geminiKey},fallback:config.vllm?{provider:'vllm',model:config.vllm.model,configured:true}:null,lastEvidence,lastFailure};
}
const uiStyle='Odpowiadaj naturalnie po polsku jako Bastilla Mitek. Używaj Markdown, KaTeX, oraz istniejącego formatu interaktywnego svl-ui (blok kodu JSON {"title":"Panel","components":[{"type":"button","label":"Zobacz szczegóły","action":"Podaj szczegóły"}]}). Przycisk tylko przygotowuje pytanie operatora. Nie wymyślaj telemetrii, statusów, zakupów, uprawnień, narzędzi ani wykonania poleceń. Wyraźnie oddziel dane od propozycji. Nie masz terminala ani uprawnień do zmian. Nie dodawaj zewnętrznych linków renderujących obrazy bez zgody.';
function modelContext(history:Turn[]){
  let lastSession=-1; for(let i=history.length-1;i>=0;i--)if(history[i].agent==='SVL_SESSION'){lastSession=i;break;}
  // Never send legacy agents' dialogue to new providers. Reports remain local.
  return history.slice(lastSession+1).filter(t=>t.agent==='Mateusz Mitek'||t.agent===BASTILLA_AGENT&&t.source!=='verified-report').slice(-16).map(t=>({role:t.agent===BASTILLA_AGENT?'assistant':'user',text:t.tekst.slice(0,8000)}));
}
async function boundedJSON(response:Response){
  const reader=response.body?.getReader();if(!reader)throw Error('EMPTY_RESPONSE');
  let length=0;let out='';const decoder=new TextDecoder();
  try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>1024*1024){await reader.cancel();throw Error('RESPONSE_TOO_LARGE');}out+=decoder.decode(value,{stream:true});}return JSON.parse(out+decoder.decode());}finally{reader.releaseLock();}
}
async function request(fetcher:typeof fetch,url:string,headers:Record<string,string>,body:unknown,signal:AbortSignal){
  const response=await fetcher(url,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body),redirect:'error',signal});
  if(!response.ok){await response.body?.cancel();throw Error('HTTP_'+response.status);}
  return boundedJSON(response);
}
const safeError=(error:unknown)=>{
  const text=error instanceof Error?error.message:'';
  return /^HTTP_\d{3}$|^(?:EMPTY_RESPONSE|RESPONSE_TOO_LARGE|MODEL_RESPONSE_INVALID|MODEL_MISMATCH|ATTACHMENTS_REQUIRE_GEMINI)$/.test(text)?text:'UNAVAILABLE';
};
export async function runBastillaTurn(input:{message:string;attachments:ChatAttachment[];history:Turn[]},deps:{env?:NodeJS.ProcessEnv;fetcher?:typeof fetch;signal?:AbortSignal}={}){
  const started=Date.now(),fetcher=deps.fetcher||fetch, env=deps.env||process.env, config=bastillaConfig(env);
  const history=modelContext(input.history);
  const prompt=formatChatMessage(input.message,input.attachments);
  const secretValues=[env.GEMINI_API_KEY,env.VLLM_API_KEY,env.SVL_OPERATOR_TOKEN,env.MITEK_1_REPORT_TOKEN,env.EBON_HAWK_28_MCP_TOKEN].filter((v):v is string=>!!v&&v.length>=8);
  const sanitize=(text:string)=>secretValues.reduce((value,secret)=>value.split(secret).join('[REDACTED]'),text);
  const names=input.attachments.length?[]:namedReportIntent(input.message);
  if(names.length){
    const reports=await collectNamedReports(names,{env,fetcher});
    const evidence:Evidence={provider:'verified-report',configuredModel:null,actualModel:null,inference:false,checkedAt:new Date().toISOString(),latencyMs:Date.now()-started};
    return {text:sanitize(renderNamedReports(reports)),evidence};
  }
  const signal=AbortSignal.any([AbortSignal.timeout(65_000),...(deps.signal?[deps.signal]:[])]);
  const providerSignal=()=>AbortSignal.any([signal,AbortSignal.timeout(30_000)]);
  const failures:string[]=[];
  if(config.geminiKey){
    try{
      const data=await request(fetcher,GOOGLE,{'x-goog-api-key':config.geminiKey},{systemInstruction:{parts:[{text:uiStyle}]},contents:[...history.map(t=>({role:t.role==='assistant'?'model':'user',parts:[{text:t.text}]})),{role:'user',parts:[{text:prompt},...input.attachments.filter(a=>a.mimeType).map(a=>({inlineData:{mimeType:a.mimeType,data:a.content}}))]}],generationConfig:{temperature:0.6,maxOutputTokens:4096}},providerSignal());
      const text=(Array.isArray(data?.candidates?.[0]?.content?.parts)?data.candidates[0].content.parts:[]).filter((part:any)=>typeof part?.text==='string'&&part.thought!==true).map((part:any)=>part.text).join('').trim();
      if(!text)throw Error('MODEL_RESPONSE_INVALID');
      const evidence:Evidence={provider:'gemini',configuredModel:BASTILLA_MODEL,actualModel:modelName(data.modelVersion),checkedAt:new Date().toISOString(),latencyMs:Date.now()-started,inference:true};
      if(!deps.fetcher) {lastEvidence=evidence;lastFailure=null;}
      return {text:sanitize(text),evidence};
    }catch(error){failures.push('gemini:'+safeError(error));}
  }else failures.push('gemini:NOT_CONFIGURED');
  if(config.vllm&&!input.attachments.some(a=>a.mimeType)&&!signal.aborted){
    try{
      const data=await request(fetcher,config.vllm.url+'/chat/completions',{Authorization:'Bearer '+config.vllm.key},{model:config.vllm.model,messages:[{role:'system',content:uiStyle},...history.map(t=>({role:t.role,content:t.text})),{role:'user',content:prompt}],max_tokens:4096,temperature:0.6},providerSignal());
      const actualModel=modelName(data?.model),text=typeof data?.choices?.[0]?.message?.content==='string'?data.choices[0].message.content.trim():'';
      if(actualModel!==config.vllm.model)throw Error('MODEL_MISMATCH');
      if(!text)throw Error('MODEL_RESPONSE_INVALID');
      const evidence:Evidence={provider:'vllm',configuredModel:config.vllm.model,actualModel,checkedAt:new Date().toISOString(),latencyMs:Date.now()-started,inference:true};
      if(!deps.fetcher){lastEvidence=evidence;lastFailure=null;}
      return {text:sanitize(text),evidence,fallbackReason:failures.join(', ')};
    }catch(error){failures.push('vllm:'+safeError(error));}
  }else if(config.vllm&&input.attachments.some(a=>a.mimeType))failures.push('vllm:ATTACHMENTS_REQUIRE_GEMINI');
  const failure=failures.join(', ');
  if(!deps.fetcher){lastFailure=failure;}
  throw Error(failure);
}
