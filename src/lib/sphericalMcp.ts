import { createHash } from 'node:crypto';
import { z } from 'zod';

export const SPHERICAL_TOOL='spherical_mcp';
export const scopes=['local-read','remote-report','text-inference','planner'] as const;
export type Scope=(typeof scopes)[number];
const scopeSchema=z.enum(scopes);
const capabilityId=z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
// The official SDK publishes an object input schema. Runtime validates conditional fields separately.
export const sphericalInput=z.object({
  action:z.enum(['catalog','route']),target:capabilityId.optional(),start:capabilityId.optional(),scope:scopeSchema.optional(),maxHops:z.number().int().min(1).max(4).optional(),reportTarget:z.enum(['Mitek_1','ebon_hawk_28']).optional(),
}).strict();
export type SphericalRequest=z.infer<typeof sphericalInput>;
type CapabilityMeta={scope:Scope;available:boolean;reason?:string;description:string;inputSchema:object;annotations:object;reportTargets?:Record<string,{available:boolean;reason?:string}>};
export type Capability=CapabilityMeta & {name:string;registered:true;vector:[number,number,number];schemaSha256:string;availabilityEvidence:'registered-and-local'|'configured-not-probed'|'blocked'};
export type Registry=Map<string,Capability>;
const canonical=(value:unknown):string=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':value!==null&&typeof value==='object'?'{'+Object.keys(value as object).sort().map(key=>JSON.stringify(key)+':'+canonical((value as Record<string,unknown>)[key])).join(',')+'}':JSON.stringify(value)??'null';
const sha=(text:string)=>createHash('sha256').update(text).digest('hex');
/** Register only after the actual SDK registration succeeded. Metadata is never sourced from the model. */
export function recordCapability(registry:Registry,name:string,meta:CapabilityMeta){
  if(registry.has(name)||registry.size>=32)throw Error('MCP catalog limit or duplicate registration');
  const schemaSha256=sha(canonical(meta.inputSchema));
  // Deterministic coordinates from stable semantic metadata; authorization/configuration changes do not move a node.
  const digest=createHash('sha256').update(canonical({name,scope:meta.scope,description:meta.description,schemaSha256,annotations:meta.annotations})).digest();
  const u=digest.readUInt32BE(0)/0x100000000,v=digest.readUInt32BE(4)/0x100000000;
  const z=2*u-1,theta=2*Math.PI*v,r=Math.sqrt(Math.max(0,1-z*z));
  const vector:[number,number,number]=[r*Math.cos(theta),r*Math.sin(theta),z];
  registry.set(name,{name,...meta,registered:true,vector,schemaSha256,availabilityEvidence:!meta.available?'blocked':meta.scope==='remote-report'||meta.scope==='text-inference'?'configured-not-probed':'registered-and-local'});
}
export function angularDistance(a:Capability,b:Capability){
  return Math.acos(Math.max(-1,Math.min(1,a.vector.reduce((sum,value,i)=>sum+value*b.vector[i]!,0))))*180/Math.PI;
}
// Documented data-coverage edges. Only explicit same-scope relations count as substitutes.
// svl_system_status returns both host telemetry and the entire bridge status; bridge status embeds ai status.
const covering:readonly [string,string][]=[['host_inspect','svl_system_status'],['svl_bridge_status','svl_system_status'],['svl_ai_status','svl_bridge_status'],['svl_ai_status','svl_system_status']];
type Edge={from:string;to:string;kind:'entry'|'return-to-entry'|'covers-result';angleDegrees:number};
function graph(registry:Registry){
  const edges:Edge[]=[];
  const insert=(from:string,to:string,kind:Edge['kind'])=>{
    const a=registry.get(from),b=registry.get(to);
    if(!a?.available||!b?.available||from===to)return;
    if(a.scope!=='planner'&&b.scope!=='planner'&&a.scope!==b.scope)return;
    edges.push({from,to,kind,angleDegrees:angularDistance(a,b)});
  };
  for(const node of registry.values())if(node.name!==SPHERICAL_TOOL){insert(SPHERICAL_TOOL,node.name,'entry');insert(node.name,SPHERICAL_TOOL,'return-to-entry');}
  for(const [from,to] of covering)insert(from,to,'covers-result');
  return edges.sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to));
}
function snapshot(registry:Registry){
  const nodes=[...registry.values()].sort((a,b)=>a.name.localeCompare(b.name));
  const edges=graph(registry);
  const antisphere={unavailable:nodes.filter(node=>!node.available).map(node=>({name:node.name,reason:node.reason||'UNAVAILABLE'})),blockedLinks:nodes.flatMap(a=>nodes.filter(b=>a.name!==b.name&&(!a.available||!b.available||a.scope!=='planner'&&b.scope!=='planner'&&a.scope!==b.scope)).map(b=>({from:a.name,to:b.name,reason:!a.available||!b.available?'UNAVAILABLE_CAPABILITY':'SCOPE_BOUNDARY'}))),blockedReportTargets:nodes.flatMap(node=>Object.entries(node.reportTargets||{}).filter(([,target])=>!target.available).map(([name,target])=>({tool:node.name,name,reason:target.reason||'UNAVAILABLE'})))};
  return {center:{coordinate:[0,0,0],entryTool:SPHERICAL_TOOL},nodes,edges,antisphere,graphSha256:sha(canonical({nodes,edges})),executed:false,proof:'Successful native MCP SDK registration only; provider reachability and inference are not tested by the planner.',geometry:'Unit sphere S², deterministic hashed metadata; angles describe capability markers (the entry tool also has a surface marker), not semantic similarity or authority.'};
}
function boundedPath(registry:Registry,edges:Edge[],start:string,target:string,scope:Scope,maxHops:number){
  const valid=(id:string)=>{const node=registry.get(id);return !!node?.available&&(node.scope===scope||node.scope==='planner');};
  if(!valid(start)||!valid(target))return null;
  // Breadth-first by hop count with angular sum as deterministic tie-breaker; no loops or crossing scope.
  let frontier:{nodes:string[];angleDegrees:number}[]=[{nodes:[start],angleDegrees:0}];
  const visited=new Map<string,number>();
  for(let depth=0;depth<=maxHops;depth++){
    frontier.sort((a,b)=>a.angleDegrees-b.angleDegrees||a.nodes.join('/').localeCompare(b.nodes.join('/')));
    const next:typeof frontier=[];
    for(const entry of frontier){const last=entry.nodes.at(-1)!;if(last===target)return {path:entry.nodes,hops:entry.nodes.length-1,angleDegrees:entry.angleDegrees};
      if((visited.get(last)??Infinity)<=depth)continue;visited.set(last,depth);
      if(depth===maxHops)continue;
      for(const edge of edges)if(edge.from===last&&valid(edge.to)&&!entry.nodes.includes(edge.to))next.push({nodes:[...entry.nodes,edge.to],angleDegrees:entry.angleDegrees+edge.angleDegrees});
    }
    frontier=next;
  }
  return null;
}
export function describeSphericalMcp(registry:Registry,input:SphericalRequest){
  const state=snapshot(registry);
  if(input.action==='catalog')return Object.keys(input).some(k=>k!=='action')?{ok:false,reason:'CATALOG_ARGUMENTS_NOT_APPLICABLE',executed:false}:{ok:true,action:'catalog',...state};
  if(!input.target)return {ok:false,reason:'TARGET_REQUIRED',executed:false};
  const scope=input.scope||'local-read',maxHops=input.maxHops??3;
  const start=input.start||SPHERICAL_TOOL,target=registry.get(input.target),source=registry.get(start);
  const base={action:'route',target:input.target,start,scope,graphSha256:state.graphSha256,executed:false,alternatives:[] as unknown[]};
  const denied=(reason:string)=>({...base,ok:false,reason,antisphere:{from:start,to:input.target,reason}});
  if(!target||!source)return denied('NOT_REGISTERED');
  if(!source.available||!target.available)return denied(target.reason||source.reason||'UNAVAILABLE_CAPABILITY');
  if(target.scope!==scope&&target.scope!=='planner'||source.scope!==scope&&source.scope!=='planner')return denied('SCOPE_BOUNDARY');
  if(input.reportTarget&&target.name!=='named_host_report')return denied('REPORT_TARGET_NOT_APPLICABLE');
  if(target.name==='named_host_report'){
    if(!input.reportTarget)return denied('REPORT_TARGET_REQUIRED');
    const selected=target.reportTargets?.[input.reportTarget];if(!selected?.available)return denied(selected?.reason||'REPORT_TARGET_UNAVAILABLE');
  }
  const route=boundedPath(registry,state.edges,start,input.target,scope,maxHops);
  if(!route)return denied('NO_ROUTE_WITHIN_BOUND');
  // Alternatives only explicit result coverage, same scope, no new remote/inference action or side-effect.
  const alternatives=scope==='local-read'?covering.filter(([from])=>from===target.name).flatMap(([,name])=>{
    const replacement=registry.get(name);if(!replacement?.available||replacement.scope!==scope)return [];
    const alternative=boundedPath(registry,state.edges,start,name,scope,maxHops);
    return alternative?[{tool:name,...alternative,inputSchema:replacement.inputSchema,reason:'DOCUMENTED_SUPERSET_OF_REQUESTED_RESULT',additionalData:true}]:[];
  }).sort((a,b)=>a.hops-b.hops||a.angleDegrees-b.angleDegrees||a.tool.localeCompare(b.tool)):[];
  return {...base,ok:true,tool:target.name,...route,inputSchema:target.inputSchema,...(input.reportTarget?{reportTarget:input.reportTarget}:{}),alternatives,executionRequiresExplicitToolCall:true,note:'Route is a plan only. Paths do not execute intermediate tools, grant access, or prove remote reachability.'};
}
