import {explicitVerifiedQuestion} from './verified';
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
 const verified=explicitVerifiedQuestion(q);if(verified!==null)return verified;
 if(/^ars28\s+status[.!?]?$/i.test(q))return {ok:true,scope:'ABSTRACT_DIGITAL_SPACE',engine:'ARS28',available:true,verifiedReasoning:true,atemporalPoint:true,resumableSphereSearch:true,applied:false,externalActions:false,arbitraryCode:false,
  operations:['translate','rotate','scale','link','unlink'],goalKinds:['route','compactness'],states:['PASS','FAIL','UNKNOWN','CONFLICT'],liveModelVerified:false};
 if(!/^ars28\s+\{/i.test(q))return null;
 if(Buffer.byteLength(q,'utf8')>256*1024)return {ok:false,code:'INPUT_LIMIT',applied:false};
 try{return planArs28(JSON.parse(q.slice(q.indexOf('{'))));}catch{return {ok:false,code:'INVALID_JSON',applied:false};}
}
