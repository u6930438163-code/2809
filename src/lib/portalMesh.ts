import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import { describeSphericalMcp, type Registry } from './sphericalMcp';
import { portalReportEndpoint, probeRegisteredReport } from './bastillaNamedReports';
import { createPortalReportTransport, validatePortalEndpoint, type TlsObservation } from './portalMeshTransport';

export const PORTAL_TOOL='portal_mesh';
const names=['Mitek_1','ebon_hawk_28'] as const;
type Name=(typeof names)[number];
export const portalInput=z.object({action:z.enum(['topology','route','probe_route']),tool:z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).optional(),scope:z.enum(['local-read','planner','remote-report']).optional(),target:z.enum(names).optional(),maxHops:z.number().int().min(1).max(4).optional()}).strict();
type Input=z.infer<typeof portalInput>;
const digest=(text:string|Buffer)=>createHash('sha256').update(text).digest('hex');
/** Original Portal Mesh p3 domain separator and fixed-size binary IDs; never fake K1 certificate membership. */
export function certificatePortalPoint(ids:readonly string[]):string|null {
  if(ids.length<2||ids.length>32||ids.some(x=>!/^[a-f0-9]{64}$/.test(x))||new Set(ids).size!==ids.length)return null;
  return digest(Buffer.concat([Buffer.from('ARS360/mesh/1'),...ids.slice().sort().map(id=>Buffer.from(id,'hex'))]));
}
export function certificatePortalState(point:string,k:bigint):string|null {
  if(!/^[a-f0-9]{64}$/.test(point)||k<0n||k>0xffffffffffffffffn)return null;
  const counter=Buffer.alloc(8);counter.writeBigUInt64BE(k);
  return digest(Buffer.concat([Buffer.from('ARS360/state/1'),Buffer.from(point,'hex'),counter]));
}
export type MeasuredEdge={from:string;to:string;roundTripMs:number;authorized:boolean;verified:boolean;scope:'remote-report'};
/** Bounded weighted shortest path. Track full simple paths, avoiding invalid pruning
 * of a cheaper-but-too-long or cycle-dependent prefix. All candidate edges must be measured. */
export function shortestMeasuredPath(edges:readonly MeasuredEdge[],start:string,target:string,maxHops=4){
  if(edges.length>128||!Number.isInteger(maxHops)||maxHops<1||maxHops>4)return null;
  const valid=edges.filter(e=>e.authorized&&e.verified&&e.scope==='remote-report'&&Number.isFinite(e.roundTripMs)&&e.roundTripMs>0);
  let frontier=[{path:[start],roundTripMs:0,hops:0}];
  const best=new Map<string,number>();
  while(frontier.length){
    frontier.sort((a,b)=>a.roundTripMs-b.roundTripMs||a.hops-b.hops||a.path.join('/').localeCompare(b.path.join('/')));
    const item=frontier.shift()!,last=item.path.at(-1)!;if(last===target)return item;
    if(item.hops>=maxHops)continue;
    const state=JSON.stringify(item.path);if((best.get(state)??Infinity)<=item.roundTripMs)continue;best.set(state,item.roundTripMs);
    for(const edge of valid)if(edge.from===last&&!item.path.includes(edge.to))frontier.push({path:[...item.path,edge.to],roundTripMs:item.roundTripMs+edge.roundTripMs,hops:item.hops+1});
    // Explicit complexity cap: no unbounded dense graph search, return HOLD instead of false optimum.
    if(frontier.length>4096||best.size>4096)return null;
  }
  return null;
}
interface Hold {failures:number;until:number;fingerprint:string}
type ProbeEvidence={evidence:Awaited<ReturnType<typeof probeRegisteredReport>>;tls:TlsObservation[]};
type MeasureReport=(name:Name,endpoint:URL,token:string,env:NodeJS.ProcessEnv)=>Promise<ProbeEvidence>;
const measureReport:MeasureReport=async(name,endpoint,token,env)=>{
  const tls:TlsObservation[]=[];
  try {return {evidence:await probeRegisteredReport(name,env,createPortalReportTransport(endpoint,name,token,tls)),tls};}
  catch {return {evidence:[],tls};}
};
/** Only bounded failure metadata is process-local; no credentials, no persistent queue or auto retry. */
export class PortalMeshRuntime {
  private readonly holds=new Map<Name,Hold>();
  private readonly pending=new Set<Name>();
  private readonly localId=digest('ARS360/local-capability/1\0'+randomUUID());
  // The native router uses the strict production transport; injection is only for local unit tests.
  constructor(private readonly measure:MeasureReport=measureReport){}
  private credentialKey(name:Name,endpoint:URL,env:NodeJS.ProcessEnv){
    // Never returned/logged. Changing configured endpoint/credential invalidates old quarantine decisions.
    return digest(JSON.stringify([name,endpoint.href,name==='Mitek_1'?env.MITEK_1_REPORT_TOKEN:env.EBON_HAWK_28_MCP_TOKEN,env.MCP_AUTH_TOKEN]));
  }
  private candidate(name:Name,env:NodeJS.ProcessEnv){
    const endpoint=portalReportEndpoint(name,env),token=name==='Mitek_1'?env.MITEK_1_REPORT_TOKEN?.trim():env.EBON_HAWK_28_MCP_TOKEN?.trim();
    if(env.MCP_NAMED_REPORTS_ENABLED!=='true')return {name,reason:'NAMED_REPORTS_DISABLED',eligible:false,endpoint:null};
    if(env.MCP_PORTAL_MESH_PROBES_ENABLED!=='true')return {name,reason:'PORTAL_PROBES_DISABLED',eligible:false,endpoint:null};
    if(!endpoint||!token||token.length<32||token.length>512||!(/^[A-Za-z0-9._~+\/-]{32,512}={0,2}$/).test(token))return {name,reason:'EXPLICIT_REPORT_ENDPOINT_OR_READ_TOKEN_MISSING',eligible:false,endpoint:null};
    const unrelated=['SVL_OPERATOR_TOKEN','SVL_AI_ACCESS_TOKEN','MCP_AUTH_TOKEN','SVL_MCP_TOKEN','GEMINI_API_KEY','VLLM_API_KEY','GITHUB_TOKEN','BACKEND_AUTH_TOKEN','OPERATOR_TOKEN','RELAY_AGENT_TOKEN','RELAY_CHATGPT_TOKEN',name==='Mitek_1'?'EBON_HAWK_28_MCP_TOKEN':'MITEK_1_REPORT_TOKEN'];
    if(unrelated.some(key=>!!env[key]&&env[key]?.trim()===token))return {name,reason:'REPORT_CREDENTIAL_SCOPE_CONFLICT',eligible:false,endpoint:null};
    if(!validatePortalEndpoint(endpoint))return {name,reason:'UNSAFE_ENDPOINT',eligible:false,endpoint:null};
    const key=this.credentialKey(name,endpoint,env),hold=this.holds.get(name);
    if(hold&&hold.fingerprint!==key)this.holds.delete(name);
    if(hold?.fingerprint===key&&hold.until>performance.now())return {name,reason:'HOLD',retryAfterMs:Math.ceil(hold.until-performance.now()),eligible:false,endpoint:null};
    if(this.pending.has(name))return {name,reason:'PROBE_IN_PROGRESS',eligible:false,endpoint:null};
    return {name,reason:'UNVERIFIED_EXPLICIT_PROBE_REQUIRED',eligible:true,endpoint,token,key};
  }
  private view(registry:Registry,env:NodeJS.ProcessEnv){
    const capabilities=[...registry.values()].map(({name,scope,available,reason,availabilityEvidence,schemaSha256})=>({name,scope,available,reason,availabilityEvidence,schemaSha256})).sort((a,b)=>a.name.localeCompare(b.name));
    return {localNode:{id:this.localId,idType:'LOCAL_CAPABILITY_PROCESS_SHA256',certificateId:null,verifiedBy:'authenticated native MCP SDK runtime'},
      topology:{observedNativeNodes:1,observedPersistentPeerSessions:0,completeGraphPotentialSessions:0,certificateMembership:0,certificatePortalPoint:null,certificateState:null,certificateStateReason:'WAITING_FOR_PEERS',edges:[] as MeasuredEdge[]},
      candidates:names.map(name=>{const c=this.candidate(name,env);return {name,eligible:c.eligible,reason:c.reason,...('retryAfterMs'in c?{retryAfterMs:c.retryAfterMs}:{}),verified:false};}),capabilities,
      physicalPathVerified:false,mutualTlsVerified:false,executionPlane:'NO_DATA_PLANE_FORWARDING_OR_REMOTE_WRITES',controlPlane:'LOCAL_NATIVE_MCP_PLANNING'};
  }
  async handle(registry:Registry,input:Input,env:NodeJS.ProcessEnv) {
    const requestId=randomUUID();
    const base={requestId,action:input.action,executed:false,physicalPathVerified:false,mutualTlsVerified:false,walDedup:'NOT_APPLICABLE_READ_ONLY_NO_TRANSFER'};
    const denied=(reason:string,extra:object={})=>({...base,ok:false,reason,selection:'HOLD',...extra});
    if(input.action==='topology')return Object.keys(input).some(k=>k!=='action')?denied('TOPOLOGY_ARGUMENTS_NOT_APPLICABLE'):{...base,ok:true,...this.view(registry,env)};
    if(input.action==='route'){
      if(input.target)return denied('EXPLICIT_PROBE_ROUTE_REQUIRED');
      if(!input.tool)return denied('TOOL_REQUIRED');
      const scope=input.scope||'local-read';if(scope==='remote-report')return denied('EXPLICIT_PROBE_ROUTE_REQUIRED');
      const target=registry.get(input.tool);if(!target)return denied('NOT_REGISTERED');
      if(target.scope!==scope)return denied('SCOPE_BOUNDARY');
      const plan=describeSphericalMcp(registry,{action:'route',target:input.tool,scope,maxHops:input.maxHops??4});
      if(!plan.ok)return denied('SPHERICAL_ROUTE_BLOCKED',{plan});
      const planId=digest(JSON.stringify(['ARS360/portal-plan/1',this.localId,scope,input.tool,target.schemaSha256]));
      return {...base,ok:true,planId,selection:'LOCAL_DIRECT',route:{nodes:[this.localId],networkHops:0,roundTripMs:null,transport:'native MCP local process'},capabilityPlan:plan,executionRequiresExplicitToolCall:true,note:'Zero external network hops does not mean zero time. This is a read-only plan, not an execution or absolute speed claim.'};
    }
    if(!input.target||input.tool||input.scope!=='remote-report')return denied('EXPLICIT_NAMED_REPORT_AND_SCOPE_REQUIRED');
    if(!registry.get('named_host_report')?.available)return denied('NAMED_REPORTS_DISABLED');
    const candidate=this.candidate(input.target,env);if(!candidate.eligible||!candidate.endpoint||!candidate.token||!candidate.key)return denied(candidate.reason,'retryAfterMs'in candidate?{retryAfterMs:candidate.retryAfterMs}:{});
    const name=input.target,key=candidate.key;this.pending.add(name);
    const started=performance.now();let tls:TlsObservation[]=[];
    let evidence:ProbeEvidence['evidence']=[];
    try{
      // Fixed registered target only. No user-supplied URL, no automatic background polling or fallback.
      ({evidence,tls}=await this.measure(name,candidate.endpoint,candidate.token,env));
    }catch{/* Failed measurement, never substitute fabricated data. */}
    finally{this.pending.delete(name);}
    const measuredMs=performance.now()-started;
    // Never use a measurement if endpoints or credentials were changed during the operation.
    const fresh=portalReportEndpoint(name,env);const configurationStillValid=!!fresh&&env.MCP_PORTAL_MESH_PROBES_ENABLED==='true'&&this.credentialKey(name,fresh,env)===key;
    const expectedSource=name==='Mitek_1'?'Mitek_1 authenticated /api/studio/status':'ebon_hawk_28 authenticated remote host_inspect';
    const applicationVerified=evidence.some(o=>o.source===expectedSource&&o.ok&&o.httpStatus===200);
    const certs=[...new Set(tls.map(o=>o.certificateSha256))];
    const verified=configurationStillValid&&applicationVerified&&certs.length===1&&tls.length>0&&tls.every(o=>o.tlsVersion==='TLSv1.3');
    // Output only safe measurement/result metadata, not report text, credential, DNS/IP or arbitrary raw payload.
    const proof={target:name,probeAttempted:true,applicationVerified,tlsServerVerified:certs.length===1&&tls.length>0,observedTls:tls.map(({status,elapsedMs,tlsVersion})=>({status,elapsedMs,tlsVersion})),elapsedMs:measuredMs,observedReports:evidence.map(({source,ok,httpStatus,code})=>({source,ok,httpStatus,code})),physicalHostVerified:false,remoteHostIdentityReported:verified&&name==='ebon_hawk_28'};
    if(!verified){
      if(!configurationStillValid)return denied('CONFIGURATION_CHANGED',{proof});
      const previous=this.holds.get(name);const failures=Math.min(16,(previous?.fingerprint===key?previous.failures:0)+1);const retryAfterMs=Math.min(60000,2000*2**(failures-1));this.holds.set(name,{failures,until:performance.now()+retryAfterMs,fingerprint:key});
      return denied('REMOTE_PATH_UNVERIFIED',{proof,retryAfterMs,note:'No automatic retry. Antysphere temporarily excludes this failed probe; no alternative authorized path was observed.'});
    }
    this.holds.delete(name);
    const remoteId=digest(JSON.stringify(['ARS360/report-surface/1',name,certs[0]]));
    const edge:MeasuredEdge={from:this.localId,to:remoteId,roundTripMs:measuredMs,scope:'remote-report',authorized:true,verified:true};
    const route=shortestMeasuredPath([edge],this.localId,remoteId,input.maxHops??4);if(!route)return denied('NO_MEASURED_AUTHORIZED_PATH',{proof});
    const planId=digest(JSON.stringify(['ARS360/portal-plan/1',this.localId,remoteId,'remote-report',name,'named_host_report']));
    return {...base,ok:true,planId,selection:'MEASURED_DIRECT_REPORT',probeExecuted:true,reportTool:'named_host_report',proof,remoteNode:{id:remoteId,idType:'AUTHENTICATED_REPORT_SURFACE_SHA256',tlsServerCertificateId:certs[0],certificateIdentityType:'SHA256_CERT_DER',notMutualTls:true},topology:{observedNativeNodes:1,observedReportSurfaces:1,edges:[edge],observedPersistentPeerSessions:0,certificateMembership:0,observedServerCertificates:1,certificatePortalPoint:null,certificateState:null,certificateStateReason:'WAITING_FOR_PEERS'},route:{...route,metric:'application transaction elapsed, DNS/TLS/HTTP/MCP included'},executionRequiresExplicitToolCall:true,note:'Only one direct read-only report path was observed. No remote write/relay execution, absolute physical shortest path or complete peer mesh is certified.'};
  }
}
