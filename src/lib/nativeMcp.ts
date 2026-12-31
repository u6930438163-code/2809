import express, { type Request, type Response } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import os from 'node:os';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { BASTILLA_AGENT, bastillaConfig, bastillaStatus, runBastillaTurn } from './bastillaChat';
import { collectNamedReports, namedReportIntent, namedReportCapabilities } from './bastillaNamedReports';
import { describeSphericalMcp, recordCapability, sphericalInput, SPHERICAL_TOOL, type Registry, type Scope } from './sphericalMcp';
import { PortalMeshRuntime, PORTAL_TOOL, portalInput } from './portalMesh';

const tokenPattern = /^[A-Za-z0-9._~+\/-]{32,512}={0,2}$/;
const digest = (x:string) => createHash('sha256').update(x).digest();
const equal = (a:string,b:string) => timingSafeEqual(digest(a),digest(b));
const otherCredentials = ['SVL_OPERATOR_TOKEN','SVL_AI_ACCESS_TOKEN','SVL_MCP_TOKEN','GEMINI_API_KEY','VLLM_API_KEY','GITHUB_TOKEN','BACKEND_AUTH_TOKEN','OPERATOR_TOKEN','RELAY_AGENT_TOKEN','RELAY_CHATGPT_TOKEN','MITEK_1_REPORT_TOKEN','EBON_HAWK_28_MCP_TOKEN'];
export function nativeMcpToken(env:NodeJS.ProcessEnv) {
  const value=env.MCP_AUTH_TOKEN;
  if(env.MCP_ENABLED==='false'||!value||!tokenPattern.test(value)||value.length>512||otherCredentials.some(key=>!!env[key]&&equal(value,env[key]!)))return null;
  return value;
}
function replyError(res:Response,status:number,code:number,message:string) {
  return res.status(status).json({jsonrpc:'2.0',id:null,error:{code,message}});
}
function safeHost(req:Request) {
  const host=req.get('host')?.toLowerCase()||'';
  const match=/^(localhost|127\.0\.0\.1)(?::([0-9]{1,5}))?$/.exec(host);
  return !!match&&(!match[2]||Number(match[2])===req.socket.localPort)&&['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'');
}
function localHostReport() {
  const cpus=os.cpus();const total=os.totalmem(),free=os.freemem();
  return {ok:true,target:'NATIVE_LOCAL_RUNTIME',hostname:os.hostname().slice(0,253),osName:os.type(),kernel:os.release(),architecture:os.arch(),cpuCores:cpus.length,ramTotalMb:Math.floor(total/1048576),ramFreeMb:Math.floor(free/1048576),uptimeSeconds:Math.floor(os.uptime()),checkedAt:new Date().toISOString(),note:'OS-reported resources of current local process environment, not proof of dedicated physical hardware or remote host.'};
}
const readonly={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
const empty=z.object({}).strict();
// Immutable schema definitions shared just as `empty` was; no request inputs or credentials cached.
const namedReportInput=z.object({name:z.enum(['Mitek_1','ebon_hawk_28'])}).strict();
const textChatInput=z.object({question:z.string().trim().min(1).max(4000)}).strict();
type Availability={scope:Scope;available:boolean;reason?:string;reportTargets?:Record<string,{available:boolean;reason?:string}>};
const cleanOutput=(payload:unknown,env:NodeJS.ProcessEnv)=>{
  const text=JSON.stringify(payload);
  const secrets=[env.MCP_AUTH_TOKEN,...otherCredentials.map(k=>env[k])].filter((x):x is string=>!!x&&x.length>=8);
  return secrets.reduce((value,secret)=>value.split(secret).join('[REDACTED]'),text);
};
function build(env:NodeJS.ProcessEnv,portal:PortalMeshRuntime,fetcher?:typeof fetch) {
  const mcp=new McpServer({name:'bastilla-os-native-mcp',version:'1.0.0'});
  // Record only successful SDK registrations, but defer schema serialization, hashing and
  // dynamic availability checks until the planner itself is called. Request-local closures
  // neither share MCP transports nor cache auth or environment decisions between requests.
  const describeRegistered:((registry:Registry)=>void)[]=[];
  function register<S extends z.ZodType>(name:string,config:{description:string;inputSchema:S;annotations:typeof readonly},meta:Availability|(()=>Availability),callback:(args:z.infer<S>)=>Promise<{content:{type:'text';text:string}[];isError?:boolean}>) {
    mcp.registerTool(name,config,callback as any);
    describeRegistered.push(registry=>recordCapability(registry,name,{...(typeof meta==='function'?meta():meta),description:config.description,inputSchema:z.toJSONSchema(config.inputSchema,{target:'draft-07'}),annotations:config.annotations}));
  }
  function materializeRegistry() {
    const registry:Registry=new Map();
    for(const describeTool of describeRegistered)describeTool(registry);
    return registry;
  }
  function describe(input:z.infer<typeof sphericalInput>) {return describeSphericalMcp(materializeRegistry(),input);}
  const status=()=>({ok:true,service:'bastilla-os-native-mcp',agent:BASTILLA_AGENT,localRuntime:true,auth:'dedicated-bearer',transport:'streamable-http',readOnly:env.MCP_TEXT_CHAT_ENABLED!=='true',textChatEnabled:env.MCP_TEXT_CHAT_ENABLED==='true',model:bastillaStatus(bastillaConfig(env)),checkedAt:new Date().toISOString()});
  const output=(payload:unknown)=>({content:[{type:'text' as const,text:cleanOutput(payload,env)}]});
  const add=(name:string,description:string,action:()=>unknown)=>register(name,{description,inputSchema:empty,annotations:readonly},{scope:'local-read',available:true},async()=>output(action()));
  add('svl_bridge_status','Status lokalnego serwera MCP; bez uruchamiania modelu.',status);
  add('svl_system_status','Status lokalnej aplikacji i rzeczywiste odczyty środowiska systemu.',()=>({...status(),host:localHostReport()}));
  add('svl_ai_status','Konfiguracja Bastilla Mitek oraz dowód ostatniej odpowiedzi; nie oznacza aktywnej inferencji.',()=>bastillaStatus(bastillaConfig(env)));
  add('svl_agents','Jedyna skonfigurowana persona; nie deklaruje procesu modelu jako aktywnego.',()=>({agents:[{name:BASTILLA_AGENT,workerStatus:'unverified'}],liveWorkersVerified:false}));
  add('host_inspect','Odczyt rzeczywistych zasobów aktualnego lokalnego hosta procesu; bez powłoki, GPU lub zdalnych założeń.',localHostReport);
  register('named_host_report',{description:'Odczyt wyłącznie określonej nazwy hosta z rejestru projektu. Wymaga jawnego włączenia raportów zewnętrznych. Bez powłoki i dowolnych URL.',inputSchema:namedReportInput,annotations:{...readonly,openWorldHint:true}},()=>({scope:'remote-report',available:env.MCP_NAMED_REPORTS_ENABLED==='true',...(env.MCP_NAMED_REPORTS_ENABLED!=='true'?{reason:'NAMED_REPORTS_DISABLED'}:{}),reportTargets:namedReportCapabilities(env)}),async({name})=>{
    if(env.MCP_NAMED_REPORTS_ENABLED!=='true')return { ...output({ok:false,code:'NAMED_REPORTS_DISABLED',name}),isError:true };
    try{return output(await collectNamedReports([name],{env,fetcher:fetcher||fetch}));}
    catch{return {...output({ok:false,code:'REPORT_UNAVAILABLE',name}),isError:true};}
  });
  if(env.MCP_TEXT_CHAT_ENABLED==='true')register('bastilla_ask',{
    description:'Jawne, jednorazowe pytanie tekstowe do Bastilla Mitek. Bez wykonania poleceń, dostępu do plików, historii operatora, zmian i dowolnych narzędzi. Używa wyłącznie skonfigurowanego silnika; nie gwarantuje bezpłatnej kwoty dostawcy.',
    inputSchema:textChatInput,annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:false,openWorldHint:true}},()=>{const provider=bastillaConfig(env);const enabled=env.MCP_TEXT_CHAT_ENABLED==='true';const configured=!!provider.geminiKey||!!provider.vllm;return {scope:'text-inference',available:enabled&&configured,...(!enabled?{reason:'TEXT_CHAT_DISABLED'}:!configured?{reason:'MODEL_NOT_CONFIGURED'}:{})};},async({question})=>{
      if(env.MCP_TEXT_CHAT_ENABLED!=='true')return {...output({ok:false,code:'TEXT_CHAT_DISABLED'}),isError:true};
      if(namedReportIntent(question).length&&env.MCP_NAMED_REPORTS_ENABLED!=='true')return {...output({ok:false,code:'NAMED_REPORTS_DISABLED'}),isError:true};
      try{const result=await runBastillaTurn({message:question,attachments:[],history:[]},{env,...(fetcher?{fetcher}:{})});return output({ok:true,agent:BASTILLA_AGENT,reply:result.text,evidence:result.evidence,fallbackReason:result.fallbackReason??null});}
      catch{return {...output({ok:false,code:'MODEL_UNAVAILABLE'}),isError:true};}
    });
  register(SPHERICAL_TOOL,{description:'Centralny odczyt katalogu rzeczywiście zarejestrowanych narzędzi MCP, ich geometrii S², jawnych relacji i tras. Antysfera pokazuje blokady. Nie wykonuje narzędzi ani nie rozszerza uprawnień.',inputSchema:sphericalInput,annotations:readonly},{scope:'planner',available:true},async(input)=>output(describe(input)));
  register(PORTAL_TOOL,{description:'Portal Mesh: rzeczywisty lokalny graf możliwości i plan najkrótszej autoryzowanej ścieżki. Zewnętrzny odczyt tylko na jawne probe_route, po konfiguracji istniejącego endpointu odczytu. Nie przekazuje danych ani nie zmienia sieci.',inputSchema:portalInput,annotations:{...readonly,idempotentHint:false,openWorldHint:true}},{scope:'planner',available:true},async(input)=>output(await portal.handle(materializeRegistry(),input,env)));
  for(const [name,uri,description,read] of [
    ['status','bastilla://status','Status lokalnego MCP',status],
    ['host','bastilla://host','Telemetria środowiska procesu',localHostReport],
    ['ai','bastilla://ai','Stan konfiguracji Bastilla Mitek',()=>bastillaStatus(bastillaConfig(env))],
  ] as const)mcp.registerResource(name,uri,{description,mimeType:'application/json'},async()=>({contents:[{uri,mimeType:'application/json',text:cleanOutput(read(),env)}]}));
  return mcp;
}

/** Mount only at /mcp, before nativeOperatorAuth. It owns every response under that prefix. */
export function createNativeMcpRouter(deps:{env?:NodeJS.ProcessEnv;fetcher?:typeof fetch}={}) {
  const env=deps.env||process.env, router=express.Router({caseSensitive:true,strict:true});
  let active=0;
  const portal=new PortalMeshRuntime();
  router.use((req,res,next)=>{
    res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    if(req.url!=='/'||req.originalUrl.includes('?'))return replyError(res,404,-32600,'Unknown MCP path');
    if(env.SVL_NATIVE_MODE!=='true')return replyError(res,404,-32601,'Native MCP not available');
    if(!safeHost(req))return replyError(res,403,-32001,'Loopback access required');
    const origin=req.get('origin');const host=req.get('host')?.toLowerCase();
    if(req.get('sec-fetch-site')==='cross-site'||(origin&&origin!==`http://${host}`&&origin!==`https://${host}`))return replyError(res,403,-32001,'Forbidden origin');
    const expected=nativeMcpToken(env);
    if(!expected)return replyError(res,503,-32002,'MCP is not configured');
    const supplied=/^Bearer ([A-Za-z0-9._~+\/-]{32,512}={0,2})$/.exec(req.get('authorization')||'')?.[1];
    if(!supplied||supplied.length>512||!equal(supplied,expected)){
      res.set('WWW-Authenticate','Bearer realm="Bastilla MCP"');return replyError(res,401,-32001,'Bearer authentication required');
    }
    if(req.method!=='POST'){res.set('Allow','POST');return replyError(res,405,-32600,'Method not allowed');}
    if(!req.is('application/json'))return replyError(res,415,-32600,'Expected application/json');
    next();
  });
  router.use(express.json({limit:'64kb',strict:true,inflate:false}));
  router.post('/',async(req,res)=>{
    // MCP Streamable HTTP requires one JSON-RPC message, not batch dispatch.
    if(!req.body||typeof req.body!=='object'||Array.isArray(req.body))return replyError(res,400,-32600,'Invalid MCP request');
    if(active>=8)return replyError(res,429,-32002,'MCP concurrency limit');
    active++;
    let server:McpServer|undefined;let transport:StreamableHTTPServerTransport|undefined;
    try{server=build(env,portal,deps.fetcher);transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});await server.connect(transport);await transport.handleRequest(req,res,req.body);}
    catch{if(!res.headersSent)replyError(res,500,-32603,'MCP request failed');}
    finally{await transport?.close().catch(()=>{});await server?.close().catch(()=>{});active--;}
  });
  router.use((_req,res)=>replyError(res,404,-32600,'Unknown MCP path'));
  router.use((error:any,_req:Request,res:Response,_next:express.NextFunction)=>{
    if(!res.headersSent)replyError(res,error?.status===413?413:error?.status===415?415:400,-32700,'Invalid or oversized JSON');
  });
  return router;
}
