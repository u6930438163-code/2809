import {createHash} from 'node:crypto';
import {digestSpace,validateSpace} from './engine';

/**
 * ARS28 — 0D atemporal representation and resumable spherical route search.
 * Strict 0D deliberately erases chronological order, not data multiplicity.
 * Search operates ONLY on a supplied, bounded abstract graph. A new graph is
 * an explicit extension of the sphere, not an authority or new observation.
 * No host changes, shell, provider calls, privilege changes or external effects.
 */
const MAX_BYTES=32000, MAX_EVENTS=256, MAX_DEPTH=32, MAX_BATCH=4096, MAX_PATHS=8;
const cmp=(a:string,b:string)=>a<b?-1:a>b?1:0;
const sha=(domain:string,value:unknown)=>createHash('sha256').update(domain+'\0'+JSON.stringify(value)).digest('hex');
const bytes=(s:string)=>new TextEncoder().encode(s).length;
function fields(raw:unknown,required:string[],optional:string[]=[]):Record<string,unknown>{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('INVALID_FIELDS');
 const r=raw as Record<string,unknown>,keys=Object.keys(r);
 if(required.some(k=>!Object.hasOwn(r,k))||keys.some(k=>!required.includes(k)&&!optional.includes(k)))throw Error('INVALID_FIELDS');
 return r;
}
function bounded(x:unknown,min:number,max:number):number{
 if(typeof x!=='number'||!Number.isSafeInteger(x)||x<min||x>max)throw Error('INVALID_LIMIT');return x;
}
function normalize(x:unknown,depth=0):unknown{
 if(depth>MAX_DEPTH)throw Error('DEPTH_LIMIT');
 if(x===null||typeof x==='string'||typeof x==='boolean')return x;
 if(typeof x==='number'&&Number.isSafeInteger(x))return Object.is(x,-0)?0:x;
 if(Array.isArray(x))return x.map(v=>normalize(v,depth+1));
 if(x&&typeof x==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(x))){
  const result:Record<string,unknown>=Object.create(null);
  for(const k of Object.keys(x).sort(cmp))result[k]=normalize((x as Record<string,unknown>)[k],depth+1);
  return result;
 }
 throw Error('UNSUPPORTED_JSON_VALUE');
}
function factorial(n:number):bigint{let a=1n;for(let i=2;i<=n;i++)a*=BigInt(i);return a;}
export function atemporalPoint(raw:unknown){
 const r=fields(raw,['events']);
 if(!Array.isArray(r.events)||r.events.length>MAX_EVENTS)throw Error('EVENT_LIMIT');
 const count=new Map<string,number>();let size=0;
 for(const ev of r.events){
  const key=JSON.stringify(normalize(ev));size+=bytes(key);
  if(size>MAX_BYTES)throw Error('INPUT_LIMIT');count.set(key,(count.get(key)??0)+1);
 }
 const items=[...count].sort(([a],[b])=>cmp(a,b)).map(([key,n])=>({value:JSON.parse(key),count:n}));
 const total=factorial(r.events.length)/items.reduce((a,x)=>a*factorial(x.count),1n);
 const point={schema:'ARS28-0D/1',items};
 return {ok:true,engine:'ARS28-ATEMPORAL',scope:'ATEMPORAL_INFORMATION',point,pointId:sha('ARS28-0D/1',point),
  events:r.events.length,distinctEvents:items.length,possibleHistories:total.toString(),
  originalOrderRecoverable:total===1n,informationPreserved:'VALUES_AND_MULTIPLICITY_ONLY',
  timeCoordinate:false,externalActions:false,applied:false};
}
type Cursor={v:1;graphId:string;from:string;to:string;path:string[];next:number[]};
type Route={path:string[];cost:number};
export function exploreSphere(raw:unknown){
 const a=fields(raw,['space','from','to'],['batch','limit','cursor','scopeComplete']);
 const s=validateSpace(a.space),graphId=digestSpace(s),from=a.from,to=a.to;
 if(typeof from!=='string'||typeof to!=='string'||!s.nodes.some(n=>n.id===from)||!s.nodes.some(n=>n.id===to))throw Error('UNKNOWN_ENDPOINT');
 const batch=bounded(a.batch??256,1,MAX_BATCH),limit=bounded(a.limit??4,1,MAX_PATHS);
 if(a.scopeComplete!==undefined&&typeof a.scopeComplete!=='boolean')throw Error('INVALID_SCOPE');
 const scopeComplete=a.scopeComplete===true;
 const pass=new Set(s.nodes.filter(n=>n.state==='PASS').map(n=>n.id));
 const antisphere=s.nodes.filter(n=>!pass.has(n.id)).map(n=>({id:n.id,state:n.state}));
 const base={ok:true,engine:'ARS28-SPHERE-EXPAND',scope:'SUPPLIED_ABSTRACT_GRAPH',graphId,scopeComplete,externalActions:false,applied:false};
 if(!pass.has(from)||!pass.has(to)){
  if(a.cursor!==undefined)throw Error('INVALID_CURSOR');
  return {...base,status:'HOLD_UNVERIFIED_ENDPOINT',routes:[],cursor:null,expanded:0,antisphere,zeroStep:false};
 }
 // Zero-step identity: no graph edges or actions have to execute.
 if(from===to){
  if(a.cursor!==undefined)throw Error('INVALID_CURSOR');
  return {...base,status:'IDENTITY',routes:[{path:[from],cost:0}],cursor:null,expanded:0,antisphere,zeroStep:true};
 }
 // Exact reverse reachability over PASS nodes. The unreachable set is a proof
 // of absence of a route *within this graph*, never beyond the supplied scope.
 const reverse=new Map<string,string[]>(),adj=new Map<string,string[]>(),costs=new Map<string,number>();
 const usable=s.edges.filter(e=>pass.has(e.from)&&pass.has(e.to));
 for(const e of usable){
  (reverse.get(e.to)??reverse.set(e.to,[]).get(e.to)!).push(e.from);
  costs.set(e.from+'>'+e.to,e.cost);
 }
 const reachable=new Set<string>([to]),stack=[to];
 while(stack.length){for(const p of reverse.get(stack.pop()!)??[])if(!reachable.has(p)){reachable.add(p);stack.push(p);}}
 const eliminated=[...pass].filter(n=>!reachable.has(n)).sort(cmp);
 for(const e of usable)if(reachable.has(e.from)&&reachable.has(e.to))(adj.get(e.from)??adj.set(e.from,[]).get(e.from)!).push(e.to);
 for(const list of adj.values())list.sort(cmp);
 const pruning={method:'EXACT_REVERSE_REACHABILITY',eliminated,prunedEdges:s.edges.length-[...adj.values()].reduce((n,l)=>n+l.length,0)};
 if(!reachable.has(from)){
  if(a.cursor!==undefined)throw Error('INVALID_CURSOR');
  return {...base,status:scopeComplete?'NO_ROUTE_WITHIN_GRAPH':'HOLD_EXPAND_SPHERE',routes:[],cursor:null,expanded:0,antisphere,pruning,zeroStep:false};
 }
 let path=[from],next=[0];
 if(a.cursor!==undefined){
  const c=fields(a.cursor,['v','graphId','from','to','path','next']);
  if(c.v!==1||c.graphId!==graphId||c.from!==from||c.to!==to||!Array.isArray(c.path)||!Array.isArray(c.next)||
    c.path.length<1||c.path.length>s.nodes.length||c.next.length!==c.path.length||c.path[0]!==from||
    new Set(c.path).size!==c.path.length||c.path.some(p=>typeof p!=='string'||!pass.has(p)||!reachable.has(p)))throw Error('INVALID_CURSOR');
  path=c.path as string[];next=c.next.map((v,i)=>bounded(v,0,(adj.get(path[i])??[]).length));
  for(let i=0;i<path.length-1;i++)if(path[i]===to||next[i]<1||(adj.get(path[i])??[])[next[i]-1]!==path[i+1])throw Error('INVALID_CURSOR_PATH');
  if(path.at(-1)===to&&next.at(-1)!==0)throw Error('INVALID_CURSOR_PATH');
  path=[...path];next=[...next];
 }
 // Iterative DFS. Compact continuation contains a single stack, not an
 // exponentially growing queue. Each slice performs at most batch steps.
 // No cyclic routes; any reachable node has a simple path.
 const routes:Route[]=[];let expanded=0;
 while(path.length&&expanded<batch&&routes.length<limit){
  expanded++;
  const u=path.at(-1)!;
  if(u===to){
   const cost=path.slice(1).reduce((n,v,i)=>n+(costs.get(path[i]+'>'+v)??NaN),0);
   if(!Number.isSafeInteger(cost))throw Error('PROOF_REPLAY_FAILED');
   routes.push({path:[...path],cost});path.pop();next.pop();continue;
  }
  const opts=adj.get(u)??[],i=next.length-1;
  if(next[i]>=opts.length){path.pop();next.pop();continue;}
  const v=opts[next[i]++];
  if(path.includes(v))continue;
  path.push(v);next.push(0);
 }
 const cursor:Cursor|null=path.length?{v:1,graphId,from,to,path,next}:null;
 // A caller-supplied continuation is resumable state, NOT an independent proof
 // that prior alternatives were enumerated. New graph must start fresh.
 const status=routes.length?(cursor?'FOUND_AND_CONTINUE':'FOUND_WITHIN_GRAPH'):(cursor?'CONTINUE':scopeComplete?'ENUMERATION_FINISHED':'HOLD_EXPAND_SPHERE');
 return {...base,status,routes,cursor,expanded,antisphere,pruning,zeroStep:false,
  continuation:'RESUMABLE_BOUNDED_BATCH; NEW_VALIDATED_GRAPH_STARTS_NEW_SEARCH',
  exhaustiveGlobalClaim:false};
}
export function explicitAtemporalQuestion(question:string){
 const q=question.trim(),m=/^ars28\s+(timeless|explore)(?:\s|$)/i.exec(q);
 if(!m)return null;
 try{
  if(bytes(q)>MAX_BYTES)throw Error('INPUT_LIMIT');
  const raw=JSON.parse(q.slice(m[0].length).trim());
  return m[1].toLowerCase()==='timeless'?atemporalPoint(raw):exploreSphere(raw);
 }catch(e){return {ok:false,code:'INVALID_OR_UNSUPPORTED_ARS28_ATEMPORAL_INPUT',externalActions:false,applied:false};}
}
