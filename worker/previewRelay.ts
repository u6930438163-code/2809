import {buildWorkerCorsHeaders,constantTimeSecretEquals,extractBearerToken,isWorkerJsonContentType,isWorkerRequestOriginAllowed,readBoundedRequestText,verifyWorkerApiAuth} from './security';
import type {CfDurableObjectStorage,ShipWorkerEnv} from './types';

// Only explicit text questions to the existing SI. No arbitrary path, shell,
// file, memory mutation or remote command is accepted over this relay.
const PATHS=new Map([['/api/relay/ask','POST'],['/api/relay/result','POST'],['/api/relay/status','GET'],['/api/relay/agent/poll','POST'],['/api/relay/agent/complete','POST']]);
export const isPreviewRelayPath=(path:string)=>PATHS.has(path);
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9_-]{16,128}$/.test(id);
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const bounded=(s:unknown,n:number):s is string=>typeof s==='string'&&s.length<=n;
const reply=(status:number,code:string)=>Response.json({ok:false,code},{status});
export async function forwardPreviewRelay(req:Request,env:ShipWorkerEnv):Promise<Response>{
  const path=new URL(req.url).pathname,headers=buildWorkerCorsHeaders(req,env);const fail=(s:number,c:string)=>Response.json({ok:false,code:c},{status:s,headers});
  if(!PATHS.has(path)||PATHS.get(path)!==req.method)return fail(405,'METHOD_NOT_ALLOWED');
  if(!isWorkerRequestOriginAllowed(req,env))return fail(403,'ORIGIN_DENIED');
  const agentToken=env.RELAY_AGENT_TOKEN?.trim()||'',clientToken=env.MCP_AUTH_TOKEN?.trim()||'';
  if(agentToken.length<32||clientToken.length<32||agentToken===clientToken||agentToken===env.BACKEND_AUTH_TOKEN||agentToken===env.MCP_WRITE_TOKEN)return fail(503,'RELAY_UNCONFIGURED');
  const agent=path.startsWith('/api/relay/agent/');
  if(agent){if(req.headers.has('origin')||!await constantTimeSecretEquals(extractBearerToken(req),agentToken))return fail(401,'AGENT_AUTH_REQUIRED');}
  else{
    // Optional distinct credential for the owner-private ChatGPT Site only.
    // It never authorizes MCP storage, WebSocket, origin API, or agent poll/complete.
    const site=env.RELAY_CHATGPT_TOKEN?.trim()||'',bearer=extractBearerToken(req);
    const siteAllowed=site.length>=32&&![agentToken,clientToken,env.BACKEND_AUTH_TOKEN,env.MCP_WRITE_TOKEN].includes(site)&&await constantTimeSecretEquals(bearer,site);
    const scopedEnv=siteAllowed?{...env,MCP_AUTH_TOKEN:site}:env;
    const auth=await verifyWorkerApiAuth(req,scopedEnv,'mcp');if(!auth.authorized)return fail(auth.status,auth.code);
    if(!await constantTimeSecretEquals(bearer,siteAllowed?site:clientToken))return fail(403,'READ_TOKEN_REQUIRED');
  }
  if(!env.SHIP_AGENT_DO)return fail(503,'RELAY_STORAGE_UNAVAILABLE');
  let body: string|undefined;
  if(req.method==='POST'){
    if(!isWorkerJsonContentType(req))return fail(415,'JSON_REQUIRED');
    const boundedBody=await readBoundedRequestText(req,64*1024);if(!boundedBody.ok)return fail(413,'PAYLOAD_TOO_LARGE');body=boundedBody.text;
  }
  try{const id=env.SHIP_AGENT_DO.idFromName('ship-2809-preview-relay-v1');const res=await env.SHIP_AGENT_DO.get(id).fetch(`https://do.internal/do/relay/${path.slice('/api/relay/'.length)}`,{method:req.method,headers:{'Content-Type':'application/json'},body});
    return new Response(res.body,{status:res.status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}});
  }catch{return fail(503,'RELAY_UNAVAILABLE');}
}
type Job={host?:boolean;id:string;digest:string;created:number;state:'queued'|'claimed'|'done'|'failed'|'expired';question?:string;context?:string;claim?:string;claimed?:number;result?:unknown;finished?:number};
type State={lastHost?:number;lastPoll:number;lastRequest:number;windowStart:number;windowCount:number;jobs:Job[]};
const KEY='preview_relay_v1', MAX_JOBS=128, RETENTION=24*3600_000, CONTENT_TTL=10*60_000, ACTIVE_TTL=90_000, ONLINE_TTL=50_000;
async function digest(v:unknown){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v))))).map(b=>b.toString(16).padStart(2,'0')).join('');}
export class PreviewRelayCoordinator {
  private tail:Promise<unknown>=Promise.resolve();
  constructor(private readonly storage:CfDurableObjectStorage,private readonly now=()=>Date.now()){}
  private serialized<T>(fn:()=>Promise<T>):Promise<T>{const run=this.tail.then(fn,fn);this.tail=run.catch(()=>{});return run;}
  private async load():Promise<State>{const now=this.now();const s=await this.storage.get<State>(KEY)??{lastPoll:0,lastRequest:0,windowStart:0,windowCount:0,jobs:[]};s.jobs=s.jobs.filter(j=>now-j.created<RETENTION);for(const j of s.jobs){if((j.state==='queued'||j.state==='claimed')&&now-j.created>=ACTIVE_TTL){j.state='expired';j.finished=now;delete j.question;delete j.context;delete j.claim;}if(j.finished&&now-j.finished>=CONTENT_TTL){delete j.result;delete j.question;delete j.context;delete j.claim;}}return s;}
  private async save(s:State){await this.storage.put(KEY,s);if(this.storage.setAlarm&&s.jobs.length){const now=this.now();const next=Math.min(...s.jobs.map(j=>Math.min(j.created+RETENTION,j.state==='queued'||j.state==='claimed'?j.created+ACTIVE_TTL:j.result!==undefined?(j.finished??j.created)+CONTENT_TTL:j.created+RETENTION)));await this.storage.setAlarm(Math.max(now+1000,next));}}
  alarm(){return this.serialized(async()=>{const s=await this.load();await this.save(s);});}
  fetch(req:Request):Promise<Response>{return this.serialized(async()=>{const p=new URL(req.url).pathname.slice('/do/relay/'.length),now=this.now(),s=await this.load();
    if(p==='status'&&req.method==='GET'){await this.save(s);return Response.json({ok:true,mode:'outbound-preview',agentOnline:s.lastPoll>0&&now-s.lastPoll<ONLINE_TTL,lastContactAt:s.lastPoll?new Date(s.lastPoll).toISOString():null,source:'authenticated preview poll; not a model health check'});}
    if(req.method!=='POST')return reply(405,'METHOD_NOT_ALLOWED');let b:unknown;try{b=await req.json();}catch{return reply(400,'INVALID_JSON');}if(!record(b))return reply(400,'INVALID_REQUEST');
    if(p==='ask'){
      if(!validId(b.requestId)||!bounded(b.question,2000)||!b.question.trim()||!(b.context===undefined||bounded(b.context,8000)))return reply(400,'INVALID_QUESTION');
      const id=b.requestId,q=b.question,c=String(b.context??''),hash=await digest([q,c]);const old=s.jobs.find(j=>j.id===id);
      if(old){await this.save(s);return old.digest!==hash?reply(409,'REQUEST_ID_CONFLICT'):Response.json({ok:true,requestId:id,state:old.state},{status:old.state==='done'?200:202});}
      const cmd=q.trim(), host=cmd.startsWith('/2809');
      const available=!!s.lastHost && now-s.lastHost<ONLINE_TTL;
      const online=!!s.lastPoll && now-s.lastPoll<ONLINE_TTL;
      const local=cmd==='/2809 bridge'||cmd==='/2809 help';
      const supported=['/2809 cpu','/2809 ram','/2809 gpu','/2809 uptime','/2809 vllm'];
      if(host && (c.trim() || (!local && !supported.includes(cmd)))) return reply(400,'INVALID_COMMAND_OR_CONTEXT');
      if(!host&&!online)return reply(503,'PREVIEW_OFFLINE');
      if(now-s.windowStart>=60_000){s.windowStart=now;s.windowCount=0;}
      if(s.windowCount>=4||s.jobs.length>=MAX_JOBS||s.jobs.filter(j=>['queued','claimed'].includes(j.state)).length>=4)return reply(429,'RELAY_LIMIT');
      s.windowCount++;s.lastRequest=now;
      if(local || (host&&!available)){
        const replyText=JSON.stringify({bridgeVersion:2,agentOnline:online,hostDiagnostics:available,
          ...(cmd==='/2809 help'?{commands:['/2809 bridge','/2809 help',...supported]}:{}),
          ...(!local?{error:'HOST_DIAGNOSTICS_OFFLINE'}:{})});
        s.jobs.push({id,digest:hash,created:now,finished:now,state:'done',
          result:{provider:'bridge-2809',model:'none',source:'relay coordinator',reply:replyText}});
        await this.save(s);
        return Response.json({ok:true,requestId:id,state:'done'});
      }
      s.jobs.push({id,host,digest:hash,created:now,state:'queued',question:q,context:c});await this.save(s);return Response.json({ok:true,requestId:id,state:'queued'},{status:202});
    }
    if(p==='result'){
      if(!validId(b.requestId))return reply(400,'INVALID_ID');const j=s.jobs.find(x=>x.id===b.requestId);await this.save(s);if(!j)return reply(404,'UNKNOWN_REQUEST');if(j.state==='done'&&j.result===undefined)return reply(410,'RESULT_EXPIRED');return Response.json({ok:j.state!=='failed'&&j.state!=='expired',requestId:j.id,state:j.state,...(j.state==='done'?{result:j.result}:j.state==='failed'?{code:'MODEL_UNAVAILABLE'}:j.state==='expired'?{code:'REQUEST_EXPIRED'}:{})},{status:['queued','claimed'].includes(j.state)?202:200});
    }
    if(p==='agent/poll'){
      const capable=b.hostDiagnostics===true;
      if(capable)s.lastHost=now;
      s.lastPoll=now;const j=s.jobs.some(x=>x.state==='claimed')?undefined:s.jobs.find(x=>x.state==='queued'&&(!x.host||capable));if(!j){await this.save(s);return Response.json({ok:true,job:null});}j.state='claimed';j.claim=crypto.randomUUID();j.claimed=now;const job={requestId:j.id,claim:j.claim,question:j.question,context:j.context};delete j.question;delete j.context;await this.save(s);return Response.json({ok:true,job});
    }
    if(p==='agent/complete'){
      if(!validId(b.requestId)||!bounded(b.claim,100)||typeof b.success!=='boolean')return reply(400,'INVALID_COMPLETION');const j=s.jobs.find(x=>x.id===b.requestId);if(!j||j.claim!==b.claim)return reply(409,'STALE_CLAIM');if(j.state==='done'||j.state==='failed')return Response.json({ok:true,state:j.state});if(j.state!=='claimed')return reply(409,'STALE_CLAIM');
      if(b.success&&(!record(b.result)||!bounded(b.result.reply,12000)||!bounded(b.result.model,200)||!bounded(b.result.provider,100)))return reply(400,'INVALID_RESULT');
      if(b.success && record(b.result)){
        const diagnostic=b.result.provider==='host-diagnostics' && b.result.model==='none';
        if(j.host?!diagnostic:(b.result.provider==='host-diagnostics'||b.result.provider==='bridge-2809'))
          return reply(409,'RESULT_SOURCE_MISMATCH');
      }
      j.state=b.success?'done':'failed';j.finished=now;if(b.success){const result=b.result as Record<string,unknown>;j.result={reply:result.reply,model:result.model,provider:result.provider,source:j.host?'host diagnostic':'configured model'};}await this.save(s);return Response.json({ok:true,state:j.state});
    }
    return reply(404,'UNKNOWN_RELAY_PATH');
  });}
}
