import crypto from 'node:crypto';
import type { Express, Request, Response, NextFunction } from 'express';
import { SlidingWindowRateLimiter } from './security.ts';
import { McpToolRegistry } from './mcpTools.ts';
import { registerLocalMcpRegistry } from './mcpClient.ts';
import { getProviderStatus, probeGemini } from './providerRouter.ts';
import { mitekLlmService } from './mitekLlm.ts';

const PROTOCOLS=['2025-11-25','2025-06-18','2025-03-26'];
const SESSION_TTL=10*60_000;
const MAX_SESSIONS_TOTAL=32;
const MAX_SESSIONS_PER_PRINCIPAL=12;
const UNSAFE_KEYS=new Set(['__proto__','constructor','prototype']);
function hasUnsafeObjectKey(value:unknown,depth=0):boolean{
  if(depth>12)return true;
  if(!value||typeof value!=='object')return false;
  if(Array.isArray(value))return value.some(item=>hasUnsafeObjectKey(item,depth+1));
  for(const k of Object.keys(value)){if(UNSAFE_KEYS.has(k)||hasUnsafeObjectKey((value as Record<string,unknown>)[k],depth+1))return true;}
  return false;
}
type Id=string|number|null;
type Rpc={jsonrpc:'2.0';id:Id;result?:unknown;error?:{code:number;message:string}};
type Session={id:string;auth:string;write:boolean;version:string;initialized:boolean;last:number;requests:Map<string,{fingerprint:string;response:Promise<Rpc>}>};
const error=(id:Id,code:number,message:string):Rpc=>({jsonrpc:'2.0',id,error:{code,message}});
const ok=(id:Id,result:unknown):Rpc=>({jsonrpc:'2.0',id,result});
const object=(value:unknown):value is Record<string,unknown>=>Boolean(value)&&typeof value==='object'&&!Array.isArray(value);
const hash=(value:string)=>crypto.createHash('sha256').update(value).digest('hex');
function equals(a:string,b:string){return crypto.timingSafeEqual(Buffer.from(hash(a),'hex'),Buffer.from(hash(b),'hex'));}
function loopback(ip:string){return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(ip);}
function configuredOrigins(env=process.env){const values=[env.APP_URL,...(env.MCP_ALLOWED_ORIGINS||'').split(',')];return new Set(values.filter(Boolean).flatMap(v=>{try{const u=new URL(v!.trim());return (u.protocol==='https:'|| (u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)))&&!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash?[u.origin]:[];}catch{return [];}}));}
export function mcpTransportEnabled(env=process.env){return env.MCP_ENABLED==='true'&&env.MCP_TRANSPORT==='streamable-http';}
function auth(req:Request):{fingerprint:string;write:boolean}|null{
  const header=req.headers.authorization; if(typeof header!=='string'||header.length>1024||!header.startsWith('Bearer '))return null;
  const token=header.slice(7), read=process.env.MCP_AUTH_TOKEN?.trim()||'',write=process.env.MCP_WRITE_TOKEN?.trim()||'';
  if(token.length<32)return null;
  const reserved=[process.env.BACKEND_AUTH_TOKEN,process.env.RELAY_AGENT_TOKEN,process.env.RELAY_CHATGPT_TOKEN].map(v=>v?.trim()).filter(Boolean);
  if(process.env.MCP_ALLOW_WRITES==='true'&&write.length>=32&&write!==read&&!reserved.includes(write)&&equals(token,write))return {fingerprint:hash(token),write:true};
  if(read.length>=32&&!reserved.includes(read)&&equals(token,read))return {fingerprint:hash(token),write:false};
  return null;
}
function safeTransport(req:Request){
  const origin=req.headers.origin; const allowed=configuredOrigins();
  if(origin!==undefined&&(typeof origin!=='string'||!allowed.has(origin)))return false;
  const peer=req.socket.remoteAddress||'';const host=req.headers.host||'';
  if(!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)&&![...allowed].some(s=>new URL(s).host===host))return false;
  if(loopback(peer)&&/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host))return true;
  if(loopback(peer)&&req.headers['x-forwarded-proto']==='https')return true;
  // Only an explicitly trusted TCP peer may assert TLS termination. Never trust
  // arbitrary forwarded headers or APP_URL alone as proof of encryption.
  const tls=Boolean((req.socket as any).encrypted);
  const peers=(process.env.MCP_TLS_PROXY_IPS||'').split(',').map(s=>s.trim()).filter(Boolean);
  return tls||(peers.includes(peer)&&req.headers['x-forwarded-proto']==='https');
}
export function hasMcpOperatorAuthorization(req:Request){return safeTransport(req)&&Boolean(auth(req));}
function accepts(header:string|undefined,media:string){return (header||'').split(',').some(v=>{const [type,...params]=v.trim().toLowerCase().split(';');return (type===media||type==='*/*')&&!params.some(p=>/^\s*q=0(?:\.0*)?\s*$/.test(p));});}

/** Authenticated 2025 Streamable HTTP (JSON responses; optional GET/SSE not offered). */
export function mountMcpHost(app:Express,registry:McpToolRegistry,getRelayStatus?:()=>Record<string,unknown>){
  registerLocalMcpRegistry(registry);
  const restRequests=new Map<string,{fingerprint:string;at:number;result:Promise<{ok:boolean;result?:unknown;error?:string}>}>();
  const sessions=new Map<string,Session>();const limiter=new SlidingWindowRateLimiter({windowMs:60_000,maxRequests:120,maxKeys:1000});let concurrent=0;
  let lastProbe=0;let probe:Promise<unknown>|null=null;
  async function refresh(){if(probe)return probe;if(Date.now()-lastProbe<15_000)return;lastProbe=Date.now();probe=Promise.allSettled([probeGemini(),process.env.VLLM_ENABLED==='false'?Promise.resolve():mitekLlmService.checkAvailability(),registry.probeSandbox()]).finally(()=>{probe=null;});return probe;}
  function gate(req:Request,res:Response,next:NextFunction){
    res.setHeader('Cache-Control','no-store');
    if(!mcpTransportEnabled()){res.status(503).json({error:'MCP disabled'});return;}
    if(!safeTransport(req)){res.status(403).json({error:'Untrusted Origin, Host or transport'});return;}
    const rate=limiter.check(req.socket.remoteAddress||'unknown');if(!rate.allowed){res.status(429).setHeader('Retry-After',String(rate.retryAfterSeconds));res.json({error:'Rate limit'});return;}
    const principal=auth(req);if(!principal){res.setHeader('WWW-Authenticate','Bearer');res.status(401).json({error:'Unauthorized'});return;}
    res.locals.mcpPrincipal=principal;next();
  }
  app.get('/health',(_req,res)=>{res.setHeader('Cache-Control','no-store');res.json({ok:true,service:'2809',mcpEnabled:mcpTransportEnabled()});});
  app.get('/api/models',gate,async(_req,res)=>{await refresh();res.json({models:getProviderStatus().providers.map(({provider,model,state,proof,checkedAt})=>({provider,id:model,state,proof,checkedAt}))});});
  app.get('/api/providers/status',gate,async(_req,res)=>{await refresh();res.json(getProviderStatus());});
  app.get('/api/mcp/status',gate,async(_req,res)=>{await registry.probeSandbox();res.json({enabled:true,transport:'streamable-http',clientMode:process.env.MCP_CLIENT_MODE||'streamable-http',directApi:true,protocolVersions:PROTOCOLS,auth:'bearer',...registry.status(),activeSessions:[...sessions.values()].filter(s=>Date.now()-s.last<=SESSION_TTL).length,...(getRelayStatus?{relay:getRelayStatus()}:{})});});
  // Server-side REST adapter for hosts that cannot use an external MCP URL.
  // Deliberately read-only even for the separate MCP write credential.
  app.get('/api/mcp/tools',gate,async(_req,res)=>{await registry.probeSandbox();res.json({tools:registry.list(false)});});
  app.post('/api/mcp/call',gate,async(req,res)=>{
    if(!req.is('application/json')){res.status(415).json({ok:false,error:'application/json required'});return;}
    const body=req.body,headerKey=req.get('Idempotency-Key');const bodyKey=object(body)&&typeof body.requestId==='string'?body.requestId:undefined;const key=headerKey??bodyKey;
    if(headerKey&&bodyKey&&headerKey!==bodyKey){res.status(400).json({ok:false,error:'Idempotency key conflict'});return;}
    if(!object(body)||hasUnsafeObjectKey(body)||Object.keys(body).some(k=>!['name','arguments','requestId'].includes(k))||typeof body.name!=='string'||(body.arguments!==undefined&&!object(body.arguments))||!key||!/^[a-zA-Z0-9_-]{8,128}$/.test(key)){res.status(400).json({ok:false,error:'Invalid request or missing Idempotency-Key'});return;}
    const principal=res.locals.mcpPrincipal as {fingerprint:string};const cacheKey=hash(principal.fingerprint+':'+key),fingerprint=hash(JSON.stringify([body.name,body.arguments??{}]));const now=Date.now();
    for(const [k,v] of restRequests)if(now-v.at>SESSION_TTL)restRequests.delete(k);
    const cached=restRequests.get(cacheKey);if(cached){if(cached.fingerprint!==fingerprint){res.status(409).json({ok:false,error:'Idempotency key conflict'});return;}res.json(await cached.result);return;}
    if(concurrent>=16||restRequests.size>=128){res.status(429).json({ok:false,error:'Request limit'});return;}
    concurrent++;
    const result=(async()=>{try{return {ok:true,result:await registry.call(body.name as string,(body.arguments??{}) as Record<string,unknown>,false)};}catch{return {ok:false,error:'Tool unavailable, execution failed or arguments/permissions invalid.'};}finally{concurrent--;}})();
    restRequests.set(cacheKey,{fingerprint,at:now,result});res.json(await result);
  });
  app.all('/mcp',gate,async(req,res)=>{
    const principal=res.locals.mcpPrincipal as {fingerprint:string;write:boolean};
    const now=Date.now();for(const [id,s] of sessions)if(now-s.last>SESSION_TTL)sessions.delete(id);
    const sessionId=req.get('Mcp-Session-Id');const session=sessionId?sessions.get(sessionId):undefined;
    if(sessionId&&(!session||session.auth!==principal.fingerprint)){res.status(404).json(error(null,-32001,'Unknown session'));return;}
    if(req.method==='GET'){res.status(405).setHeader('Allow','POST, DELETE');res.end();return;}
    if(req.method==='DELETE'){if(!session){res.status(400).json(error(null,-32600,'Session required'));return;}sessions.delete(session.id);res.status(204).end();return;}
    if(req.method!=='POST'){res.status(405).setHeader('Allow','POST, DELETE');res.end();return;}
    if(!req.is('application/json')){res.status(415).json(error(null,-32600,'application/json required'));return;}
    if(!accepts(req.get('Accept'),'application/json')||!accepts(req.get('Accept'),'text/event-stream')){res.status(406).json(error(null,-32600,'Accept application/json and text/event-stream'));return;}
    const body=req.body;
    if(!object(body)||hasUnsafeObjectKey(body)||body.jsonrpc!=='2.0'||typeof body.method!=='string'||(Object.hasOwn(body,'id')&&!(typeof body.id==='string'&&body.id.length<=128||typeof body.id==='number'&&Number.isSafeInteger(body.id)))||(body.params!==undefined&&!object(body.params))){res.status(400).json(error(null,-32600,'Invalid JSON-RPC request'));return;}
    const notification=!Object.hasOwn(body,'id');const id=(body.id??null) as Id;const params=(body.params??{}) as Record<string,unknown>;
    if(body.method==='initialize'){
      if(notification||session||typeof params.protocolVersion!=='string'||!object(params.capabilities)||!object(params.clientInfo)||typeof params.clientInfo.name!=='string'||typeof params.clientInfo.version!=='string'){res.status(400).json(error(id,-32602,'Invalid initialize'));return;}
      let principalSessions=0;for(const s of sessions.values())if(s.auth===principal.fingerprint)principalSessions++;
      if(sessions.size>=MAX_SESSIONS_TOTAL||principalSessions>=MAX_SESSIONS_PER_PRINCIPAL){res.status(503).json(error(id,-32000,'Session limit'));return;}
      const version=PROTOCOLS.includes(params.protocolVersion)?params.protocolVersion:PROTOCOLS[0];
      const newSession:Session={id:crypto.randomUUID(),auth:principal.fingerprint,write:principal.write,version,initialized:false,last:now,requests:new Map()};sessions.set(newSession.id,newSession);
      res.setHeader('Mcp-Session-Id',newSession.id);res.json(ok(id,{protocolVersion:version,capabilities:{tools:{listChanged:false},resources:{subscribe:false,listChanged:false}},serverInfo:{name:'2809-local-mcp',version:'1.0.0'}}));return;
    }
    if(!session){res.status(400).json(error(id,-32001,'Initialize first'));return;}
    if(req.get('Mcp-Protocol-Version')&&req.get('Mcp-Protocol-Version')!==session.version){res.status(400).json(error(id,-32600,'Protocol mismatch'));return;}
    session.last=now;
    if(notification){if(body.method==='notifications/initialized'){session.initialized=true;res.status(202).end();return;}if(body.method==='notifications/cancelled'){res.status(202).end();return;}res.status(400).end();return;}
    if(!session.initialized&&body.method!=='ping'){res.status(400).json(error(id,-32001,'Initialization incomplete'));return;}
    const key=JSON.stringify(id), fingerprint=hash(JSON.stringify([body.method,params]));const cached=session.requests.get(key);
    if(cached){if(cached.fingerprint!==fingerprint){res.status(409).json(error(id,-32600,'Request ID reused with different payload'));return;}res.json(await cached.response);return;}
    if(session.requests.size>=64||concurrent>=16){res.status(429).json(error(id,-32000,'Request limit'));return;}
    concurrent++;
    const result=(async():Promise<Rpc>=>{try{
      switch(body.method){
        case 'ping':return ok(id,{});
        case 'tools/list':await registry.probeSandbox();return ok(id,{tools:registry.list(session.write)});
        case 'resources/list':return ok(id,{resources:registry.listResources()});
        case 'resources/read':{if(typeof params.uri!=='string')return error(id,-32602,'URI required');try{return ok(id,{contents:[{uri:params.uri,mimeType:'application/json',text:JSON.stringify(registry.readResource(params.uri))}]});}catch{return error(id,-32002,'Resource not found');}}
        case 'tools/call':{if(typeof params.name!=='string'||(params.arguments!==undefined&&!object(params.arguments)))return error(id,-32602,'Invalid tool arguments');try{const data=await registry.call(params.name,(params.arguments??{}) as Record<string,unknown>,session.write);return ok(id,{content:[{type:'text',text:JSON.stringify(data??null)}],isError:false});}catch{return ok(id,{content:[{type:'text',text:'Tool unavailable, execution failed or arguments/permissions invalid.'}],isError:true});}}
        default:return error(id,-32601,'Method not found');
      }
    }catch{return error(id,-32603,'Internal error');}finally{concurrent--;}})();
    session.requests.set(key,{fingerprint,response:result});res.json(await result);
  });
}
