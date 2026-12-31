/** Fixed read-only host registry. The model cannot select arbitrary URLs, tokens, shell, or tools. */
type Name='Mitek_1'|'ebon_hawk_28';
type Fetcher=typeof fetch;
type SshRead=(command:string,timeoutMs:number)=>Promise<{stdout:string;stderr:string;exitCode:number;durationMs:number}>;
type Observation={source:string;ok:boolean;httpStatus?:number;exitCode?:number;durationMs?:number;code?:string;data?:unknown};
const MITEK='https://mitek-1.bastilla-u6930438163.workers.dev';
const REPO='https://api.github.com/repos/u6930438163-code/Mitek_1';
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const clean=(v:unknown,max=240)=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,max):undefined;
export function namedReportIntent(question:string):Name[] {
  const q=question.trim();
  if(q.length>2000||/^nie\s/i.test(q)||!/(raport|telemetri|diagnostyk|status|stan|parametr|zasob|zasób|health)/i.test(q))return [];
  return [...(/\bmitek[-_ ]?1\b/i.test(q)?['Mitek_1' as const]:[]),...(/\bebon[-_ ]hawk[-_ ]28\b/i.test(q)?['ebon_hawk_28' as const]:[])];
}
async function readJson(r:Response) {
  const reader=r.body?.getReader();if(!reader)return null;
  let bytes=0,s='';const dec=new TextDecoder();
  try{for(;;){const {value,done}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>65536){await reader.cancel();return null;}s+=dec.decode(value,{stream:true});}s+=dec.decode();
    if(r.headers.get('content-type')?.includes('text/event-stream')){for(const l of s.split('\n'))if(l.startsWith('data:')){try{const v=JSON.parse(l.slice(5));if(obj(v)&&(Object.hasOwn(v,'result')||Object.hasOwn(v,'error')))return v;}catch{}}return null;}
    return JSON.parse(s);
  }catch{return null;}finally{reader.releaseLock();}
}
function pick(v:unknown,keys:string[]){if(!obj(v))return {};const out:Record<string,unknown>={};for(const k of keys){const a=v[k];if(typeof a==='string')out[k]=clean(a);else if(typeof a==='boolean'||typeof a==='number'&&Number.isFinite(a))out[k]=a;}return out;}
async function getObservation(transport:Fetcher,url:string,source:string,keys:string[],token?:string,parse=true):Promise<Observation>{
  const started=Date.now();
  try{const r=await transport(url,{method:'GET',headers:{Accept:'application/json','User-Agent':'Bastilla2810-report',...(token?{Authorization:'Bearer '+token}:{})},redirect:'error',signal:AbortSignal.timeout(6000)});
    if(!parse||!r.ok){await r.body?.cancel();return {source,ok:r.ok,httpStatus:r.status,durationMs:Date.now()-started,...(!r.ok?{code:'HTTP_'+r.status}:{})};}
    const data=await readJson(r);if(!obj(data))return {source,ok:false,httpStatus:r.status,durationMs:Date.now()-started,code:'NOT_JSON'};
    return {source,ok:data.ok!==false,httpStatus:r.status,durationMs:Date.now()-started,data:pick(data,keys),...(data.ok===false?{code:'REMOTE_REPORTED_FAILURE'}:{})};
  }catch{return {source,ok:false,durationMs:Date.now()-started,code:'UNREACHABLE'};}
}
// The existing Mitek_1 Worker has an authenticated read-only machine endpoint;
// /api/health and /api/status are browser-session paths, not bearer-token APIs.
async function mitekStudioStatus(fetcher:Fetcher,token?:string):Promise<Observation>{
  const source='Mitek_1 authenticated /api/studio/status',started=Date.now();
  try{
    const r=await fetcher(MITEK+'/api/studio/status',{method:'GET',headers:{Accept:'application/json','User-Agent':'Bastilla2810-report',...(token?{Authorization:'Bearer '+token}:{})},redirect:'error',signal:AbortSignal.timeout(6000)});
    if(!r.ok||!token){await r.body?.cancel();return {source,ok:false,httpStatus:r.status,durationMs:Date.now()-started,code:!r.ok?'HTTP_'+r.status:'READ_TOKEN_NOT_CONFIGURED'};}
    const data=await readJson(r);
    if(!obj(data)||!obj(data.worker)||!obj(data.github)||data.worker.source!=='Cloudflare Workers'||typeof data.worker.text!=='string'||typeof data.github.text!=='string')return {source,ok:false,httpStatus:r.status,durationMs:Date.now()-started,code:'INVALID_STUDIO_STATUS'};
    // Extract only known machine facts, not arbitrary remote text, secrets or purported VM telemetry.
    const worker=data.worker.text,git=data.github.text;
    const deployed=/^Wersja wdrożona: ([a-f0-9]{40})$/m.exec(worker)?.[1];
    const sha=/^main: ([a-f0-9]{40})$/m.exec(git)?.[1];
    const kv=/^Magazyn KV: (skonfigurowany|brak)$/m.exec(worker)?.[1];
    const vm=/^VM i terminal: brak połączenia$/m.test(worker)?'NOT_CONNECTED':'UNVERIFIED';
    return {source,ok:true,httpStatus:r.status,durationMs:Date.now()-started,data:{deployedSha:deployed??null,mainSha:sha??null,versionsMatch:deployed&&sha?deployed===sha:null,kvConfigured:kv?kv==='skonfigurowany':null,vm}};
  }catch{return {source,ok:false,durationMs:Date.now()-started,code:'UNREACHABLE'};}
}
async function mitekReport(env:NodeJS.ProcessEnv,fetcher:Fetcher):Promise<Observation[]>{
  const token=env.MITEK_1_REPORT_TOKEN?.trim();const auth=token&&token.length>=32?token:undefined;
  const [site,studio,repo,head]=await Promise.all([
    getObservation(fetcher,MITEK+'/','Mitek_1 Worker /',[],undefined,false),
    mitekStudioStatus(fetcher,auth),
    getObservation(fetcher,REPO,'GitHub Mitek_1 repository',['full_name','default_branch','pushed_at','visibility','archived']),
    getObservation(fetcher,REPO+'/commits/main','GitHub Mitek_1 main',['sha']),
  ]);
  return [site,studio,repo,head,{source:'Mitek_1 privileged host access',ok:false,code:auth?'NO_VERIFIED_VM_TELEMETRY_ENDPOINT':'READ_TOKEN_NOT_CONFIGURED'}];
}
function explicitMcpUrl(env:NodeJS.ProcessEnv):URL|null{
  const raw=env.EBON_HAWK_28_MCP_URL?.trim();if(!raw)return null;
  try{const url=new URL(raw);if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||/^(localhost|127\.|0\.|169\.254\.|metadata(?:\.|$)|\[?::1\]?)/i.test(url.hostname))return null;
    if(/^(system-2810|ship-2809-edge)\./i.test(url.hostname)||url.hostname.endsWith('.chatgpt.site'))return null;
    if(url.pathname==='/'||url.pathname==='')url.pathname='/api/mcp';
    if(!/\/(?:api\/)?mcp\/?$/.test(url.pathname))return null;
    return url;
  }catch{return null;}
}
async function mcpReport(url:URL,token:string,fetcher:Fetcher):Promise<Observation[]>{
  const obs:Observation[]=[];let session:string|null=null,version='2025-03-26';
  const requestId=()=>Math.floor(Math.random()*1e9);
  async function rpc(method:string,params:Record<string,unknown>,notify=false){
    const started=Date.now();
    try{
      const r=await fetcher(url.href,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':version,...(session?{'Mcp-Session-Id':session}:{})},body:JSON.stringify({jsonrpc:'2.0',...(!notify?{id:requestId()}:{}),method,params}),redirect:'error',signal:AbortSignal.timeout(6500)});
      const sid=r.headers.get('Mcp-Session-Id');if(sid&&sid.length<=256&&!/[\x00-\x1f]/.test(sid))session=sid;
      if(notify||!r.ok){await r.body?.cancel();return {ok:r.ok,status:r.status,result:null,durationMs:Date.now()-started};}
      const data=await readJson(r);return {ok:obj(data)&&!data.error&&Object.hasOwn(data,'result'),status:r.status,result:obj(data)?data.result:null,durationMs:Date.now()-started};
    }catch{return {ok:false,status:0,result:null,durationMs:Date.now()-started};}
  }
  const init=await rpc('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'bastilla-named-report',version:'1.0.0'}});
  obs.push({source:'ebon_hawk_28 authenticated MCP initialize',ok:init.ok,httpStatus:init.status||undefined,durationMs:init.durationMs});if(!init.ok)return obs;
  if(obj(init.result)&&typeof init.result.protocolVersion==='string'&&/^[0-9-]{10}$/.test(init.result.protocolVersion))version=init.result.protocolVersion;
  await rpc('notifications/initialized',{},true);
  const list=await rpc('tools/list',{});const names=list.ok&&obj(list.result)&&Array.isArray(list.result.tools)?list.result.tools.filter(obj).map(t=>t.name):[];
  obs.push({source:'ebon_hawk_28 MCP tools/list',ok:list.ok,httpStatus:list.status||undefined,durationMs:list.durationMs,data:{hostInspectAvailable:names.includes('host_inspect')}});
  if(!names.includes('host_inspect'))return obs;
  const call=await rpc('tools/call',{name:'host_inspect',arguments:{}});
  let result=call.result;
  // Standard MCP envelope or the existing 2810 JSON text result. Never return arbitrary text or raw payloads.
  if(obj(result)&&Array.isArray(result.content)){
    const first=result.content.find(x=>obj(x)&&x.type==='text'&&typeof x.text==='string');
    try{if(obj(first))result=JSON.parse(String(first.text));else result=null;}catch{result=null;}
  }
  if(obj(result)&&result.ok===false){obs.push({source:'ebon_hawk_28 remote host_inspect',ok:false,code:'REMOTE_TOOL_ERROR'});return obs;}
  if(obj(result)&&obj(result.output))result=result.output;
  const fields=pick(result,['hostname','target','environmentClass','osName','osVersionId','kernel','architecture','cpuModel','cpuCores','ramTotalMb','ramUsedMb','ramFreeMb','gpu','diskTotalGb','diskUsedGb','diskAvailGb','diskUsePercent','systemdAvailable','virtualization']);
  const target=(fields.target??'')+'',host=(fields.hostname??'')+'';
  // Reject a local/other host or ambiguous identity rather than attribute its metrics to Ebon Hawk.
  const verified=call.ok&&Object.keys(fields).length>3&&target!=='LOCAL_SANDBOX'&&/ebon[-_]hawk[-_]28/i.test(host);
  obs.push({source:'ebon_hawk_28 authenticated remote host_inspect',ok:verified,httpStatus:call.status||undefined,durationMs:call.durationMs,...(verified?{data:fields}:{code:'REMOTE_HOST_NOT_VERIFIED'})});return obs;
}
async function ebonReport(env:NodeJS.ProcessEnv,fetcher:Fetcher,sshRead?:SshRead):Promise<Observation[]>{
  const obs:Observation[]=[];const url=explicitMcpUrl(env);const token=env.EBON_HAWK_28_MCP_TOKEN?.trim();
  if(url&&token&&token.length>=32)obs.push(...await mcpReport(url,token,fetcher));
  else obs.push({source:'ebon_hawk_28 authenticated MCP',ok:false,code:'EXPLICIT_MCP_URL_OR_READ_TOKEN_MISSING'});
  if(obs.some(o=>o.ok&&o.source.includes('host_inspect')))return obs;
  // Only an explicit Ebon Hawk SSH target, not an Alex alias, and a pinned host identity.
  if(!sshRead||!env.EBON_HAWK_28_HOST?.trim()||!env.EBON_HAWK_28_SSH_USER?.trim()||!env.EBON_HAWK_28_SSH_PRIVATE_KEY?.trim()||!/^SHA256:[A-Za-z0-9+/]{43}$/.test(env.VESSEL_SSH_HOST_SHA256?.trim()??'')){
    obs.push({source:'ebon_hawk_28 pinned SSH',ok:false,code:'SSH_TARGET_CREDENTIALS_OR_HOST_KEY_PIN_MISSING'});return obs;
  }
  try{
    const identity=await sshRead('hostname',5000);
    if(identity.exitCode!==0||!/^ebon[-_]hawk[-_]28(?:\.[A-Za-z0-9.-]+)?$/i.test(identity.stdout.trim())){obs.push({source:'ebon_hawk_28 pinned SSH hostname',ok:false,exitCode:identity.exitCode,durationMs:identity.durationMs,code:'REMOTE_HOST_NOT_VERIFIED'});return obs;}
    obs.push({source:'ebon_hawk_28 pinned SSH hostname',ok:true,exitCode:0,durationMs:identity.durationMs,data:{hostname:clean(identity.stdout.trim())}});
    const commands=['uname -r','cat /etc/os-release','nproc','free -m','df -h /','uptime','ps -p 1 -o comm=','nvidia-smi --query-gpu=name,memory.total --format=csv,noheader'];
    for(let i=0;i<commands.length;i+=3){const group=commands.slice(i,i+3);const results=await Promise.all(group.map(c=>sshRead(c,4000).catch(()=>({exitCode:1,stdout:'',stderr:'',durationMs:0}))));for(let j=0;j<group.length;j++){const v=results[j];obs.push({source:'ebon_hawk_28 SSH '+group[j],ok:v.exitCode===0,exitCode:v.exitCode,durationMs:v.durationMs,...(v.exitCode===0?{data:clean(v.stdout,1800)}:{code:'REMOTE_READ_FAILED'})});}}
  }catch{obs.push({source:'ebon_hawk_28 pinned SSH',ok:false,code:'SSH_UNREACHABLE'});}
  return obs;
}
export async function collectNamedReports(names:Name[],deps:{env?:NodeJS.ProcessEnv;fetcher?:Fetcher;sshRead?:SshRead}={}) {
  const env=deps.env??process.env,fetcher=deps.fetcher??fetch;
  return Promise.all([...new Set(names)].slice(0,2).map(async(name)=>({name,checkedAt:new Date().toISOString(),observations:name==='Mitek_1'?await mitekReport(env,fetcher):await ebonReport(env,fetcher,deps.sshRead),note:'Dane pochodzą z rzeczywistych odczytów lub jawnych błędów. Brak danych nie jest dowodem braku hosta; raport nie zawiera symulowanej telemetrii.'})));
}
export function renderNamedReports(reports:Awaited<ReturnType<typeof collectNamedReports>>) {
  return reports.map(r=>['RAPORT RZECZYWISTY: '+r.name+' · '+r.checkedAt,...r.observations.map(o=>'- '+o.source+': '+(o.ok?'OK':'NIEPOTWIERDZONE')+(o.httpStatus?' · HTTP '+o.httpStatus:'')+(typeof o.exitCode==='number'?' · exit '+o.exitCode:'')+(typeof o.durationMs==='number'?' · '+o.durationMs+' ms':'')+(o.code?' · '+o.code:'')+(o.data!==undefined?' · '+JSON.stringify(o.data):'')),r.note].join('\n')).join('\n\n');
}
