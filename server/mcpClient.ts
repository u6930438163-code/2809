import type { McpTool, McpToolRegistry } from './mcpTools.ts';
import type { MitekLlmToolDeclaration } from './mitekLlm.ts';
import type { ToolExecutionTrace, LinuxTerminalTrace } from './types.ts';
const ACCEPT='application/json, text/event-stream';
const PROTOCOL='2025-11-25';
// Only the application-owned local MCP transport, not a model-selected URL.
export class LocalMcpClient {
  private session:string|null=null;private version=PROTOCOL;private id=0;
  constructor(private readonly url:string,private readonly token:string,private readonly transport:typeof fetch=fetch){
    const u=new URL(url);if(u.protocol!=='http:'||!['127.0.0.1','[::1]','localhost'].includes(u.hostname)||u.pathname!=='/mcp'||u.username||u.password||u.search||u.hash||token.length<32)throw new Error('Invalid local MCP configuration');
  }
  private headers(){return {Authorization:`Bearer ${this.token}`,Accept:ACCEPT,'Content-Type':'application/json',...(this.session?{'Mcp-Session-Id':this.session,'Mcp-Protocol-Version':this.version}:{})};}
  private async request(method:string,params:Record<string,unknown>={},notification=false){
    const id=++this.id;
    const response=await this.transport(this.url,{method:'POST',headers:this.headers(),body:JSON.stringify({jsonrpc:'2.0',...(notification?{}:{id}),method,params}),redirect:'error',signal:AbortSignal.timeout(method==='tools/call'&&params.name==='si_ask'?40_000:15_000)});
    if(notification){if(response.status!==202)throw new Error('MCP notification rejected');return null;}
    if(!response.ok)throw new Error(`MCP HTTP ${response.status}`);
    const reader=response.body?.getReader();if(!reader)throw new Error('Empty MCP response');
    let body='',size=0;const decoder=new TextDecoder();
    let data:any;
    const sse=Boolean(response.headers.get('content-type')?.includes('text/event-stream'));
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>256*1024)throw new Error('MCP response too large');body+=decoder.decode(value,{stream:true});if(sse){let end:number;while((end=body.search(/\r?\n\r?\n/))>=0){const event=body.slice(0,end);body=body.slice(end).replace(/^\r?\n\r?\n/,'');const payload=event.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(payload){const eventData=JSON.parse(payload);if(eventData.id===id){data=eventData;break;}}}if(data)break;}}body+=decoder.decode();if(!sse)data=JSON.parse(body);}finally{await reader.cancel().catch(()=>{});}
    if(data?.jsonrpc!=='2.0'||data.id!==id||data.error||!Object.hasOwn(data,'result'))throw new Error('Invalid MCP response');
    if(method==='initialize'){const sid=response.headers.get('Mcp-Session-Id');if(!sid||sid.length>128||!['2025-11-25','2025-06-18','2025-03-26'].includes(data.result.protocolVersion))throw new Error('Unsupported MCP session');this.session=sid;this.version=data.result.protocolVersion;}
    return data.result;
  }
  async initialize(){this.session=null;await this.request('initialize',{protocolVersion:PROTOCOL,capabilities:{},clientInfo:{name:'2809-local-client',version:'1.0.0'}});await this.request('notifications/initialized',{},true);}
  private async withSessionRecovery<T>(fn:()=>Promise<T>):Promise<T>{try{return await fn();}catch(err){if(err instanceof Error&&err.message==='MCP HTTP 404'){await this.initialize();return fn();}throw err;}}
  async ping(){return this.withSessionRecovery(()=>this.request('ping'));}
  async listTools():Promise<McpTool[]>{const result=await this.withSessionRecovery(()=>this.request('tools/list'));if(!Array.isArray(result?.tools)||result.tools.length>32)throw new Error('Invalid MCP tool list');return result.tools;}
  async listResources(){return this.withSessionRecovery(()=>this.request('resources/list'));}
  async readResource(uri:string){return this.withSessionRecovery(()=>this.request('resources/read',{uri}));}
  async callTool(name:string,args:Record<string,unknown>){return this.request('tools/call',{name,arguments:args});}
  async close(){if(!this.session)return;try{await this.transport(this.url,{method:'DELETE',headers:this.headers(),redirect:'error',signal:AbortSignal.timeout(2000)});}finally{this.session=null;}}
}
// Only terminal results from the registered MCP tool are accepted as execution evidence.
export function makeMcpTrace(name:string,value:unknown,passed:boolean,durationMs:number):ToolExecutionTrace {
  const v=value as Partial<LinuxTerminalTrace>|null;
  const terminal=name==='linux_terminal_info'&&v&&v.source==='actual local Linux host'&&typeof v.command==='string'&&typeof v.requested==='string'&&typeof v.stdout==='string'&&typeof v.stderr==='string'&&typeof v.ok==='boolean'&&(v.account===null||typeof v.account==='string')&&(v.uid===null||(Number.isInteger(v.uid)&&Number(v.uid)>0))&&(v.exitCode===null||Number.isInteger(v.exitCode)) ? {
    ok:v.ok,requested:v.requested.slice(0,40),command:v.command.slice(0,100),account:v.account?.slice(0,80)??null,uid:v.uid??null,stdout:v.stdout.slice(0,16384),stderr:v.stderr.slice(0,4096),exitCode:v.exitCode??null,source:'actual local Linux host' as const,...(typeof v.note==='string'?{note:v.note.slice(0,200)}:{})
  } : undefined;
  const ok=passed&&(name==='linux_terminal_info'?Boolean(terminal?.ok&&terminal.exitCode===0&&terminal.uid!==null):!(value&&typeof value==='object'&&(value as {ok?:boolean}).ok===false));
  return {name,ok,mutating:false,durationMs,summary:ok?'MCP: rzeczywisty wynik':'MCP: niepowodzenie lub brak potwierdzenia',...(terminal?{terminal}:{})};
}
let localRegistry:McpToolRegistry|null=null;
export function registerLocalMcpRegistry(registry:McpToolRegistry){localRegistry=registry;}
const allowed=new Set(['system_diagnostics','linux_terminal_info','files_list','files_read','memory_read','memory_list','tasks_status','github_main_head','ars360_relation','lambda_algebra97','python_eval','javascript_eval']);
const basicAllowed=new Set(['system_diagnostics','linux_terminal_info','tasks_status','github_main_head','ars360_relation','lambda_algebra97']);
export async function connectMcpConversation(operatorAuthorized=false):Promise<{tools:MitekLlmToolDeclaration[];execute:(name:string,args:Record<string,unknown>)=>Promise<{result:unknown;trace:ToolExecutionTrace}>;close:()=>Promise<void>}> {
  const permitted=operatorAuthorized?allowed:basicAllowed;
  if(process.env.MCP_CLIENT_MODE==='local-api'){
    const registry=localRegistry;if(!registry||process.env.MCP_ENABLED!=='true')throw new Error('Local MCP API unavailable');
    await registry.probeSandbox();const catalog=registry.list(false).filter(t=>permitted.has(t.name)&&t.annotations.readOnlyHint);
    // Same typed registry and argument validation as MCP HTTP. No external URL,
    // browser credential, or loopback connection needed inside AI Studio.
    return {tools:catalog.map(t=>({type:'function',name:t.name,description:t.description,parameters:t.inputSchema})),execute:async(name,args)=>{
      const start=Date.now();if(!catalog.some(d=>d.name===name))return {result:{ok:false,error:'Local MCP API permission denied'},trace:{name,ok:false,mutating:false,durationMs:0,summary:'permission denied'}};
      try{const result=await registry.call(name,args,false);return {result,trace:makeMcpTrace(name,result,true,Date.now()-start)};}catch{return {result:{ok:false,error:'Local MCP API tool failed'},trace:{name,ok:false,mutating:false,durationMs:Date.now()-start,summary:'Local MCP API failure'}};}
    },close:async()=>{}};
  }
  const port=Number(process.env.PORT||3000);if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid MCP port');
  const client=new LocalMcpClient(`http://127.0.0.1:${port}/mcp`,process.env.MCP_AUTH_TOKEN||'');
  try{
    await client.initialize();const catalog=(await client.listTools()).filter(t=>permitted.has(t.name)&&t.annotations?.readOnlyHint===true);
    return {tools:catalog.map(t=>({type:'function',name:t.name,description:t.description,parameters:t.inputSchema})),execute:async(name,args)=>{
      const start=Date.now();if(!catalog.some(d=>d.name===name))return {result:{ok:false,error:'MCP permission denied'},trace:{name,ok:false,mutating:false,durationMs:0,summary:'permission denied'}};
      try{const response=await client.callTool(name,args);const passed=response?.isError===false&&Array.isArray(response.content);let value:unknown=response?.content; if(passed&&response.content.length===1&&typeof response.content[0]?.text==='string'){try{value=JSON.parse(response.content[0].text);}catch{value=response.content[0].text;}}
        return {result:passed?value:{ok:false,error:'MCP tool reported failure'},trace:makeMcpTrace(name,value,passed,Date.now()-start)};
      }catch{return {result:{ok:false,error:'MCP request failed; not retried'},trace:{name,ok:false,mutating:false,durationMs:Date.now()-start,summary:'MCP error'}};}
    },close:()=>client.close()};
  }catch(e){await client.close().catch(()=>{});throw e;}
}
