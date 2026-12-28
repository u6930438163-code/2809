import { collectTriangleStatus } from './ars360TriangleStatus.ts';
import { collectCachedSphereTelemetry } from './ars360GlobalTelemetry.ts';
import fs from 'node:fs/promises';
import { node0Capabilities, node0Hash, node0Run, node0GoalPlan, node0FastPlan, node0LearnCost, type Node0Edge } from './node0-coordinator.ts';
import { constants as F } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ars360Engine } from '../src/utils/ars-360.ts';
import { SILambdaBastillaEngine } from '../src/core/bastilla-os.ts';
import type { MitekMemoryEntry } from './bastillaMitek.ts';
import { getProviderStatus, redactConfiguredSecrets } from './providerRouter.ts';
import { LINUX_COMMANDS, runLinuxDiagnostic, type LinuxCommand } from './linuxTerminal.ts';
import { ars360SelfOptService } from './ars360SelfOptimizationService.ts';
const exec = promisify(execFile);
const MAX_FILE=32*1024;
const safeFilename=/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,75}\.(txt|md|json|csv)$/;
const safeMemoryKey=/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const str=(maxLength:number)=>({type:'string',maxLength});
const num={type:'number'};
export interface McpTool {name:string;description:string;inputSchema:{type:'object';properties:Record<string,unknown>;required?:string[];additionalProperties:false};annotations:{readOnlyHint:boolean;destructiveHint:boolean;idempotentHint:boolean;openWorldHint:boolean}}
export type ToolArgs=Record<string,unknown>;
export interface McpMemory { getMemory(key:string):MitekMemoryEntry|null; setMemory(key:string,value:string,tags?:string[]):MitekMemoryEntry; listMemory(limit?:number):MitekMemoryEntry[]; runDiagnostics?():{queueCounts:Record<string,number>}; }
const descriptor=(name:string,description:string,properties:Record<string,unknown>={},required:string[]=[],write=false,external=false):McpTool=>({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint:!write,destructiveHint:false,idempotentHint:true,openWorldHint:external}});
const readTools=[
  descriptor('ars360_triangle_status','Read scoped evidence-based capability, performance and correctness criteria; unknowns are not verified improvements.'),
  descriptor('ars360_telemetry','Read actual local CPU, RAM, disk and NVIDIA GPU telemetry. Missing measurements remain unknown.'),
  descriptor('ars360_global_telemetry','Read actual host CPU RAM disk and GPU metrics; unavailable values remain unknown.'),
  descriptor('system_diagnostics','Measured host OS and server process diagnostics (not remote VM or simulated telemetry).'),
  descriptor('linux_terminal_info','Real local Linux diagnostics using a non-root account: uname, uptime, memory, whoami, ifconfig (ip fallback if missing), ip_addr. Returns actual stdout/stderr, command, account, UID and exit code; no shell or arbitrary arguments.',{command:{type:'string',enum:[...LINUX_COMMANDS]}},['command']),
  descriptor('files_list','List text files in the dedicated MCP workspace (not the host/project directory).'),
  descriptor('files_read','Read a bounded UTF-8 text file from the dedicated MCP workspace.',{name:str(90)},['name']),
  descriptor('memory_list','List recent keys of MCP-namespaced entries in persistent SQLite.'),
  descriptor('tasks_status','Read existing persistent task queue counts; never dispatch jobs.'),
  descriptor('memory_read','Read one MCP-namespaced persistent memory entry in existing SQLite.',{key:str(64)},['key']),
  descriptor('github_main_head','Read the actual public GitHub main HEAD of u6930438163-code/2809. No mutations or token exposure.',{},[],false,true),
  descriptor('ars360_relation','Run the existing ARS-360 mathematical relation on two numeric angles.',{a:num,b:num},['a','b']),
  descriptor('ars360_self_opt_status','Read-only ARS-360 Self-Optimization MAX Dual Triangle, Antisphere, and Evidence Ledger status.'),
  descriptor('lambda_algebra97','Run existing Lambda SI Algebra 97 on two finite scalar inputs.',{x:num,sum:num},['x','sum']),
];
const node0Tools=[
  descriptor('node0_compose_fast','Find a bounded, minimum-estimated-cost read-only tool route and optionally execute it. source/target are catalog names; argsJson is per-tool base arguments; edgesJson can propose from,to,outputPath,inputKey,costMs hypotheses; mode plan or execute. No writes or elevated access.',{source:str(90),target:str(90),argsJson:str(12000),edgesJson:str(12000),maxHops:num,mode:{type:'string',enum:['plan','execute']},policy:{type:'string',enum:['explore','verified-only']}},['source','target']),
  descriptor('node0_goal_plan','Generate a measured experiment and improvement instructions from a goal (e.g. improve GPT-OSS-20B task success by 10% relative). Maps known tools, untested hypotheses, excluded actions, conflicts and stopping rules. Does not change the model or claim improvement.',{goal:str(2000),targetPct:num,targetValue:num,metric:str(120),unit:str(40),direction:{type:'string',enum:['increase','decrease']},baseline:num,metricMin:num,metricMax:num,maxIterations:num},['goal']),
  descriptor('node0_capabilities','Show before/after counts, newly registered functions, reviewed composable tools and unverified flow candidates. No extra permissions.'),
  descriptor('node0_sha256','Compute SHA-256 of provided UTF-8 text locally; returns actual digest and byte length.',{text:str(MAX_FILE)},['text']),
  descriptor('node0_run_readonly','Execute a 1–6 step read-only MCP plan and return verified tool-to-tool flows. Optional parallelism 1–3; independent read-only steps overlap, dependencies are enforced. Call node0_capabilities first. planJson: {"steps":[{"id":"a","tool":"system_diagnostics","args":{}},{"id":"b","tool":"node0_sha256","args":{"text":{"$from":"a","path":["architecture"]}}}]}. Only reviewed read primitives, no writes, code execution or recursive model calls.',{planJson:str(12000)},['planJson']),
];
const writeTools=[descriptor('files_create','Create a new bounded text file in the dedicated workspace. Never overwrite an existing different file.',{name:str(90),content:str(MAX_FILE)},['name','content'],true),descriptor('memory_create','Create immutable MCP-namespaced memory in existing SQLite. Does not overwrite other data.',{key:str(64),value:str(4096)},['key','value'],true)];
const askTool=descriptor('si_ask','Send a bounded textual question to the actual configured 2809 conversation model. Supply only context you intend to share; no privileged commands, no simulated reply.',{question:str(2000),context:str(8000)},['question'],false,true);
askTool.annotations.idempotentHint=false;
const codeTools=[descriptor('python_eval','Run short Python in an isolated Linux process, no network, project files or secrets.',{code:str(4096)},['code']),descriptor('javascript_eval','Run short JavaScript in an isolated Linux process, no network, project files or secrets.',{code:str(4096)},['code'])];
const resources=[{uri:'2809://diagnostics',name:'Measured local diagnostics',mimeType:'application/json'},{uri:'2809://providers',name:'Verified provider status',mimeType:'application/json'}];
function validate(d:McpTool,args:ToolArgs) {
  for(const key of Object.keys(args)) if(!Object.hasOwn(d.inputSchema.properties,key)) throw new Error('Unknown argument');
  for(const key of d.inputSchema.required??[]) if(!Object.hasOwn(args,key)) throw new Error('Missing argument');
  for(const [k,v] of Object.entries(args)) {
    const spec=d.inputSchema.properties[k] as {type?:string;maxLength?:number;enum?:string[]};
    if(spec.type==='string'&&(typeof v!=='string'||(spec.maxLength!==undefined&&Buffer.byteLength(v)>spec.maxLength)|| (spec.enum&&!spec.enum.includes(v)))) throw new Error('Invalid string argument');
    if(spec.type==='number'&&(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1e12)) throw new Error('Invalid numeric argument');
  }
}
function redact(s:string) {return redactConfiguredSecrets(s);}
function diagnostics(){return {source:'actual local host',platform:os.platform(),release:os.release(),architecture:os.arch(),uptimeSeconds:Math.floor(os.uptime()),processUptimeSeconds:Math.floor(process.uptime()),memoryBytes:{total:os.totalmem(),free:os.freemem(),rss:process.memoryUsage().rss},nodeVersion:process.version,checkedAt:new Date().toISOString()};}
// Do not use node:vm, a normal child process, or an unisolated interpreter.
// A real namespace sandbox is required and probed on this host.
async function isolated(language:'python'|'javascript',code:string) {
  const runtime=language==='python'?'/usr/bin/python3':(/^\/usr\//.test(process.execPath)?process.execPath:'/usr/bin/node');
  const rootArgs=['--unshare-all','--die-with-parent','--new-session','--clearenv','--setenv','PATH','/usr/bin','--ro-bind','/usr','/usr','--ro-bind-try','/lib','/lib','--ro-bind-try','/lib64','/lib64','--proc','/proc','--dev','/dev','--tmpfs','/tmp','--chdir','/tmp'];
  const codeArgs=language==='python'?['-I','-S','-c',code]:['--max-old-space-size=64','--no-addons','-e',code];
  // prlimit applies bounded CPU, file descriptors, file size and process count. No user arguments reach the shell.
  const result=await exec('/usr/bin/prlimit',['--cpu=2','--nofile=64','--fsize=65536','--nproc=32','--','/usr/bin/bwrap',...rootArgs,runtime,...codeArgs],{env:{PATH:'/usr/bin'},timeout:4000,maxBuffer:16384,killSignal:'SIGKILL'});
  return {stdout:redact(result.stdout),stderr:redact(result.stderr),source:'isolated local process',exitCode:0};
}
export class McpToolRegistry {
  private sandbox:{python:boolean;javascript:boolean;checkedAt:string|null}={python:false,javascript:false,checkedAt:null};
  private sandboxPending=false;
  private readonly node0Evidence=new Set<string>();
  private readonly node0Routes=new Map<string,Node0Edge>();
  constructor(private readonly root:string,private readonly memory:McpMemory,private readonly transport:typeof fetch=fetch,private readonly askModel?:(question:string,context:string)=>Promise<unknown>) {}
  async probeSandbox(){
    if(process.env.MCP_ENABLE_SANDBOX!=='true') return this.sandbox;
    if(this.sandboxPending || (this.sandbox.checkedAt && Date.now()-Date.parse(this.sandbox.checkedAt)<60_000)) return this.sandbox;
    this.sandboxPending=true;
    try {const outcomes=await Promise.allSettled([isolated('python','print(314159)'),isolated('javascript','console.log(314159)')]); this.sandbox={python:outcomes[0].status==='fulfilled'&&outcomes[0].value.stdout.trim()==='314159',javascript:outcomes[1].status==='fulfilled'&&outcomes[1].value.stdout.trim()==='314159',checkedAt:new Date().toISOString()};return this.sandbox;} finally {this.sandboxPending=false;}
  }
  list(write:boolean){return [...readTools,...node0Tools,...(this.askModel&&process.env.MCP_SI_ASK_ENABLED==='true'?[askTool]:[]),...(write?writeTools:[]),...(process.env.MCP_ENABLE_SANDBOX==='true'?codeTools.filter(t=>t.name==='python_eval'?this.sandbox.python:this.sandbox.javascript):[])];}
  status(){return {tools:this.list(false).map(t=>t.name),writeToolsEnabled:process.env.MCP_ALLOW_WRITES==='true'&&Boolean(process.env.MCP_WRITE_TOKEN&&process.env.MCP_WRITE_TOKEN.length>=32&&process.env.MCP_WRITE_TOKEN!==process.env.MCP_AUTH_TOKEN),sandbox:this.sandbox};}
  listResources(){return resources;}
  readResource(uri:string){if(uri==='2809://diagnostics')return diagnostics();if(uri==='2809://providers')return getProviderStatus();throw new Error('Unknown resource');}
  private async workspace(){
    // Flat names only, local data outside Git synchronization. Reject symlinked root or parent.
    const data=path.join(this.root,'data');const dir=path.join(data,'mcp-workspace');
    await fs.mkdir(data,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
    if(!(await fs.lstat(data)).isDirectory()||await fs.realpath(data)!==data)throw new Error('Invalid workspace');
    await fs.mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
    if(!(await fs.lstat(dir)).isDirectory()||await fs.realpath(dir)!==dir)throw new Error('Invalid workspace');
    return dir;
  }
  private async filePath(name:unknown){if(typeof name!=='string'||!safeFilename.test(name))throw new Error('Invalid file name');return path.join(await this.workspace(),name);}
  private async readFile(name:unknown){const fd=await fs.open(await this.filePath(name),F.O_RDONLY|F.O_NOFOLLOW|F.O_NONBLOCK);try{const st=await fd.stat();if(!st.isFile()||st.nlink!==1||st.size>MAX_FILE)throw new Error('Unsupported file');const buf=Buffer.alloc(MAX_FILE+1);const {bytesRead}=await fd.read(buf,0,buf.length,0);if(bytesRead>MAX_FILE)throw new Error('File too large');return new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,bytesRead));}finally{await fd.close();}}
  async call(name:string,args:ToolArgs,write=false):Promise<unknown>{
    const d=this.list(write).find(t=>t.name===name);if(!d)throw new Error('Tool not available or permission denied');validate(d,args);
    switch(name){
      case 'ars360_triangle_status':return collectTriangleStatus();
      case 'ars360_telemetry':return collectCachedSphereTelemetry();
      case 'ars360_global_telemetry':return collectCachedSphereTelemetry();
      case 'node0_goal_plan':return node0GoalPlan({goal:redact(String(args.goal)),...(typeof args.targetPct==='number'?{targetPct:args.targetPct}:{}),...(typeof args.targetValue==='number'?{targetValue:args.targetValue}:{}),...(typeof args.unit==='string'?{unit:args.unit}:{}),...(typeof args.direction==='string'?{direction:args.direction}:{}),...(typeof args.metricMin==='number'?{metricMin:args.metricMin}:{}),...(typeof args.metricMax==='number'?{metricMax:args.metricMax}:{}),...(typeof args.metric==='string'?{metric:redact(args.metric)}:{}),...(typeof args.baseline==='number'?{baseline:args.baseline}:{}),...(typeof args.maxIterations==='number'?{maxIterations:args.maxIterations}:{})},this.list(false),this.node0Evidence);
      case 'node0_capabilities':return node0Capabilities(this.list(false),this.node0Evidence);
      case 'node0_sha256':{const text=String(args.text);if(redact(text)!==text)throw new Error('Secret-like content rejected');return node0Hash(text);}
      case 'node0_compose_fast':{
        const plan=node0FastPlan({source:String(args.source),target:String(args.target),...(typeof args.argsJson==='string'?{argsJson:args.argsJson}:{}),...(typeof args.edgesJson==='string'?{edgesJson:args.edgesJson}:{}),...(typeof args.maxHops==='number'?{maxHops:args.maxHops}:{}),...(typeof args.policy==='string'?{policy:args.policy}:{})},this.list(false),[...this.node0Routes.values()]);
        if(!plan.ok||args.mode!=='execute'||!plan.planJson)return plan;
        const execution=await this.call('node0_run_readonly',{planJson:plan.planJson},false);
        return {...plan,ok:Boolean((execution as {ok?:boolean}).ok),execution};
      }
      case 'node0_run_readonly':{
        const report=await node0Run(String(args.planJson),this.list(false),(n,a)=>this.call(n,a,false));
        for(const flow of report.flows){
          if(flow.state!=='VERIFIED')continue;
          const from=report.steps.find(s=>s.id===flow.from)?.tool,toStep=report.steps.find(s=>s.id===flow.to),to=toStep?.tool;
          if(from&&to&&from!==to){
            this.node0Evidence.add(JSON.stringify([from,to]));
            if(flow.inputPath.length===1&&typeof flow.inputPath[0]==='string'){
              const key=JSON.stringify([from,to,flow.path,flow.inputPath[0]]);
              if(this.node0Routes.has(key)||this.node0Routes.size<256)this.node0Routes.set(key,node0LearnCost({from,to,outputPath:flow.path as (string|number)[],inputKey:flow.inputPath[0],costMs:Math.max(1,toStep?.durationMs??1),measured:true},this.node0Routes.get(key)));
            }
          }
        }
        return report;
      }
      case 'si_ask':{if(!this.askModel||!String(args.question).trim())throw new Error('Model query unavailable');return this.askModel(redact(String(args.question)),redact(String(args.context??'')));}
      case 'system_diagnostics':return diagnostics();
      case 'linux_terminal_info':return runLinuxDiagnostic(args.command as LinuxCommand);
      case 'files_list':return (await fs.readdir(await this.workspace(),{withFileTypes:true})).filter(e=>e.isFile()&&safeFilename.test(e.name)).slice(0,100).map(e=>e.name);
      case 'files_read':return {name:args.name,content:redact(await this.readFile(args.name))};
      case 'files_create':{const target=await this.filePath(args.name);const content=String(args.content);if((await fs.readdir(path.dirname(target))).length>=100){try{if(await this.readFile(args.name)===content)return {created:false,unchanged:true,name:args.name};}catch{}throw new Error('Workspace file limit');}if(redact(content)!==content)throw new Error('Secret-like content rejected');let fd;try{fd=await fs.open(target,F.O_WRONLY|F.O_CREAT|F.O_EXCL|F.O_NOFOLLOW,0o600);}catch(e:any){if(e.code==='EEXIST'&&await this.readFile(args.name)===content)return {created:false,unchanged:true,name:args.name};throw new Error('File already exists or is inaccessible');}try{await fd.writeFile(content,'utf8');await fd.sync();}finally{await fd.close();}return {created:true,name:args.name};}
      case 'memory_list':return this.memory.listMemory(200).filter(e=>e.key.startsWith('mcp:')).slice(0,50).map(e=>({key:e.key.slice(4),updatedAt:e.updatedAt}));
      case 'tasks_status':{const counts=this.memory.runDiagnostics?.().queueCounts;if(!counts)throw new Error('Task queue unavailable');return {source:'existing SQLite queue',counts,checkedAt:new Date().toISOString()};}
      case 'memory_read':{const k=String(args.key);if(!safeMemoryKey.test(k))throw new Error('Invalid key');const entry=this.memory.getMemory('mcp:'+k);return entry?{key:k,value:redact(entry.value),updatedAt:entry.updatedAt}:null;}
      case 'memory_create':{const k=String(args.key),value=String(args.value);if(!safeMemoryKey.test(k)||redact(value)!==value)throw new Error('Invalid memory entry');const prior=this.memory.getMemory('mcp:'+k);if(prior){if(prior.value!==value)throw new Error('Memory already exists');return {created:false,unchanged:true,key:k};}const entry=this.memory.setMemory('mcp:'+k,value,['mcp']);return {created:true,key:k,updatedAt:entry.updatedAt};}
      case 'github_main_head':{
        const target='u6930438163-code/2809';
        let apiError='GitHub API unavailable';
        try{
          const token=process.env.GITHUB_TOKEN?.trim();
          const configured=process.env.GITHUB_REPOSITORY?.trim()||target;
          const headers:Record<string,string>={Accept:'application/vnd.github+json','User-Agent':'2809-MCP'};
          if(token&&configured===target)headers.Authorization=`Bearer ${token}`;
          const response=await this.transport(`https://api.github.com/repos/${target}/commits/main`,{headers,redirect:'error',signal:AbortSignal.timeout(6000)});
          if(!response.ok){apiError=`GitHub API HTTP ${response.status}`;throw new Error(apiError);}
          const data=await response.json() as {sha?:string};if(!/^[a-f0-9]{40}$/.test(data.sha??''))throw new Error('Invalid GitHub response');
          return {repository:target,branch:'main',sha:data.sha,method:'github-api',verifiedAt:new Date().toISOString()};
        }catch{
          // Public repository only; fixed command, no credentials, no checkout, no mutations.
          const env:NodeJS.ProcessEnv={PATH:'/usr/bin',LANG:'C',HOME:'/nonexistent',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',GIT_ASKPASS:'/bin/false'};
          for(const k of ['HTTPS_PROXY','HTTP_PROXY','ALL_PROXY','NO_PROXY','https_proxy','http_proxy','all_proxy','no_proxy'])if(process.env[k])env[k]=process.env[k];
          const {stdout}=await exec('/usr/bin/git',['-c','credential.helper=','-c','protocol.allow=never','-c','protocol.https.allow=always','ls-remote','--exit-code','--refs',`https://github.com/${target}.git`,'refs/heads/main'],{cwd:'/tmp',env,timeout:6000,maxBuffer:4096});
          const match=stdout.trim().match(/^([a-f0-9]{40})\s+refs\/heads\/main$/);if(!match)throw new Error(apiError);
          return {repository:target,branch:'main',sha:match[1],method:'git-ls-remote',apiStatus:apiError,verifiedAt:new Date().toISOString()};
        }
      }
      case 'ars360_relation':return ars360Engine.R(ars360Engine.createPoint('a',Number(args.a),null),ars360Engine.createPoint('b',Number(args.b),null));
      case 'ars360_self_opt_status':return ars360SelfOptService.getStatus();
      case 'lambda_algebra97':return new SILambdaBastillaEngine().algebra97(Number(args.x),Number(args.sum));
      case 'python_eval':case 'javascript_eval':return isolated(name==='python_eval'?'python':'javascript',String(args.code));
      default:throw new Error('Unknown tool');
    }
  }
}
