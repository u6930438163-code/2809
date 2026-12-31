import {mapSphere,CLOSURE_LIMITS} from './closure';
import {searchRelations,SEARCH_LIMITS} from './search';
import {optimize} from './engine';
export const ARS28_SCHEMA={
 type:'object',properties:{
  space:{type:'object',properties:{
    nodes:{type:'array',maxItems:128,items:{type:'object',properties:{id:{type:'string'},position:{type:'array',items:{type:'integer'},minItems:3,maxItems:3},state:{type:'string',enum:['PASS','FAIL','UNKNOWN','CONFLICT']}},required:['id','position','state'],additionalProperties:false}},
    edges:{type:'array',maxItems:1024,items:{type:'object',properties:{from:{type:'string'},to:{type:'string'},cost:{type:'integer'}},required:['from','to','cost'],additionalProperties:false}}
  },required:['nodes','edges'],additionalProperties:false},
  goal:{type:'object',properties:{kind:{type:'string',enum:['route','compactness']},from:{type:'string'},to:{type:'string'}},required:['kind'],additionalProperties:false},
  candidates:{type:'array',maxItems:64,items:{type:'array',maxItems:32,items:{type:'object',properties:{op:{type:'string',enum:['translate','rotate','scale','link','unlink']},by:{type:'array',items:{type:'integer'}},axis:{type:'string',enum:['x','y','z']},quarterTurns:{type:'integer'},factor:{type:'integer'},from:{type:'string'},to:{type:'string'},cost:{type:'integer'}},required:['op'],additionalProperties:false}}}
 },required:['space','goal','candidates'],additionalProperties:false
};
export const ARS28_SEARCH_SCHEMA={type:'object',properties:{
 space:ARS28_SCHEMA.properties.space,goal:ARS28_SCHEMA.properties.goal,
 palette:{type:'array',minItems:1,maxItems:SEARCH_LIMITS.palette,items:ARS28_SCHEMA.properties.candidates.items.items},
 options:{type:'object',properties:{maxDepth:{type:'integer',minimum:1,maximum:SEARCH_LIMITS.depth},maxAttempts:{type:'integer',minimum:1,maximum:SEARCH_LIMITS.attempts}},additionalProperties:false}
},required:['space','goal','palette'],additionalProperties:false};
export const ARS28_SPHERE_SCHEMA={type:'object',properties:{space:ARS28_SCHEMA.properties.space,options:{type:'object',properties:{maxRounds:{type:'integer',minimum:1,maximum:CLOSURE_LIMITS.rounds},offset:{type:'integer',minimum:0,maximum:16256},limit:{type:'integer',minimum:1,maximum:CLOSURE_LIMITS.pageSize}},additionalProperties:false}},required:['space'],additionalProperties:false};
export function sphereArs28(args:unknown){
 try{
  if(!args||typeof args!=='object'||Array.isArray(args)||!Object.hasOwn(args,'space')||Object.keys(args).some(k=>!['space','options'].includes(k)))throw Error('INVALID_FIELDS');
  if(Buffer.byteLength(JSON.stringify(args),'utf8')>256*1024)throw Error('INPUT_LIMIT');
  const a=args as Record<string,unknown>;return {ok:true,...mapSphere(a.space,a.options as {maxRounds?:number;offset?:number;limit?:number}|undefined)};
 }catch{return {ok:false,code:'INVALID_OR_UNSUPPORTED_ARS28_SPHERE',applied:false,scope:'ABSTRACT_DIGITAL_SPACE'};}
}
export function searchArs28(args:unknown){
 try{
   if(!args||typeof args!=='object'||Array.isArray(args)||!['space','goal','palette'].every(k=>Object.hasOwn(args,k))||
      Object.keys(args).some(k=>!['space','goal','palette','options'].includes(k)))throw Error('INVALID_FIELDS');
   if(Buffer.byteLength(JSON.stringify(args),'utf8')>256*1024)throw Error('INPUT_LIMIT');
   const a=args as Record<string,unknown>;return {ok:true,...searchRelations(a.space,a.goal,a.palette,a.options as {maxDepth?:number;maxAttempts?:number}|undefined)};
 }catch{return {ok:false,code:'INVALID_OR_UNSUPPORTED_ARS28_SEARCH',applied:false,scope:'ABSTRACT_DIGITAL_SPACE'};}
}
export function planArs28(args:unknown){
 try{
   if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).length!==3||
      !['space','goal','candidates'].every(k=>Object.hasOwn(args,k)))throw Error('INVALID_FIELDS');
   if(Buffer.byteLength(JSON.stringify(args),'utf8')>256*1024)throw Error('INPUT_LIMIT');
   const a=args as Record<string,unknown>;return {ok:true,...optimize(a.space,a.goal,a.candidates)};
 }catch{return {ok:false,code:'INVALID_OR_UNSUPPORTED_ARS28_PLAN',applied:false,scope:'ABSTRACT_DIGITAL_SPACE'};}
}
export function explicitArs28Question(question:string){
 const q=question.trim();
 if(/^ars28\s+status[.!?]?$/i.test(q))return {ok:true,scope:'ABSTRACT_DIGITAL_SPACE',engine:'ARS28-v2',searchLimits:SEARCH_LIMITS,sphereLimits:CLOSURE_LIMITS,available:true,applied:false,externalActions:false,arbitraryCode:false,
  operations:['translate','rotate','scale','link','unlink'],goalKinds:['route','compactness'],states:['PASS','FAIL','UNKNOWN','CONFLICT'],liveModelVerified:false};
 const sphere=/^ars28\s+sphere\s+\{/i.test(q);
 const search=/^ars28\s+search\s+\{/i.test(q);
 if(!sphere&&!search&&!/^ars28\s+\{/i.test(q))return null;
 if(Buffer.byteLength(q,'utf8')>256*1024)return {ok:false,code:'INPUT_LIMIT',applied:false};
 try{const payload=JSON.parse(q.slice(q.indexOf('{')));return sphere?sphereArs28(payload):search?searchArs28(payload):planArs28(payload);}catch{return {ok:false,code:'INVALID_JSON',applied:false};}
}
