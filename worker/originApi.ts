import { buildWorkerCorsHeaders, isWorkerJsonContentType, readBoundedRequestText, validateSafeExternalHttpsUrl, verifyWorkerApiAuth } from './security';
import type { ShipWorkerEnv } from './types';
const ALLOWED=new Map([['/api/mcp/tools','GET'],['/api/mcp/call','POST'],['/api/mcp/status','GET'],['/api/models','GET'],['/api/providers/status','GET']]);
export function isOriginApiPath(path:string){return ALLOWED.has(path);}
// Only the explicitly configured Node 2809 REST endpoints; no open proxy or
// host/URL controlled by model input. The public edge token is never forwarded.
export async function forwardOriginApi(request:Request,env:ShipWorkerEnv,transport:typeof fetch=fetch):Promise<Response>{
  const path=new URL(request.url).pathname,headers=buildWorkerCorsHeaders(request,env);
  const reply=(status:number,code:string)=>Response.json({ok:false,code},{status,headers});
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(!ALLOWED.has(path)||request.method!==ALLOWED.get(path))return reply(405,'METHOD_NOT_ALLOWED');
  const auth=await verifyWorkerApiAuth(request,env,'mcp');if(!auth.authorized)return reply(auth.status,auth.code);
  const raw=env.ORIGIN_2809_URL?.trim()||'',allowedHost=env.ORIGIN_2809_ALLOWED_HOST?.trim().toLowerCase()||'',token=env.ORIGIN_2809_TOKEN?.trim()||'';
  if(!raw||!allowedHost||token.length<32)return reply(503,'ORIGIN_2809_UNCONFIGURED');
  const dest=validateSafeExternalHttpsUrl(raw,[allowedHost]);
  if(!dest.ok||dest.url.origin===new URL(request.url).origin||dest.url.pathname!=='/'||dest.url.search||dest.url.hash)return reply(503,'ORIGIN_2809_INVALID');
  const accessId=env.CF_ORIGIN_ACCESS_CLIENT_ID?.trim()||'',accessSecret=env.CF_ORIGIN_ACCESS_CLIENT_SECRET?.trim()||'';
  if(Boolean(accessId)!==Boolean(accessSecret))return reply(503,'ORIGIN_ACCESS_PAIR_INCOMPLETE');
  const outgoing:Record<string,string>={Authorization:`Bearer ${token}`,Accept:'application/json'};
  if(accessId){outgoing['CF-Access-Client-Id']=accessId;outgoing['CF-Access-Client-Secret']=accessSecret;}
  let body:string|undefined;
  if(request.method==='POST'){
    if(!isWorkerJsonContentType(request))return reply(415,'JSON_REQUIRED');
    const bounded=await readBoundedRequestText(request,64*1024);if(!bounded.ok)return reply(413,'PAYLOAD_TOO_LARGE');
    try{const parsed=JSON.parse(bounded.text);if(typeof parsed!=='object'||parsed===null||Array.isArray(parsed)||typeof parsed.name!=='string')return reply(400,'INVALID_REQUEST');body=bounded.text;}catch{return reply(400,'INVALID_JSON');}
    outgoing['Content-Type']='application/json';const key=request.headers.get('idempotency-key');if(key)outgoing['Idempotency-Key']=key;
  }
  try{const upstream=await transport(new URL(path,dest.url.origin),{method:request.method,headers:outgoing,body,redirect:'error',signal:AbortSignal.timeout(40_000)});
    if(!upstream.headers.get('content-type')?.includes('application/json'))return reply(502,'ORIGIN_INVALID_RESPONSE');
    // Bound response and don't forward Set-Cookie, redirects, authorization or other origin headers.
    const reader=upstream.body?.getReader();if(!reader)return reply(502,'ORIGIN_EMPTY_RESPONSE');const decoder=new TextDecoder();let bytes=0,out='';try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>256*1024){await reader.cancel();return reply(502,'ORIGIN_RESPONSE_TOO_LARGE');}out+=decoder.decode(value,{stream:true});}out+=decoder.decode();JSON.parse(out);}finally{reader.releaseLock();}
    return new Response(out,{status:upstream.status,headers:{...headers,'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
  }catch{return reply(502,'ORIGIN_2809_UNREACHABLE');}
}
