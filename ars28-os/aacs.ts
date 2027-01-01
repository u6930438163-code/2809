import {explicitVerifiedQuestion} from '../ars28/verified';
import {mapSphere} from '../ars28/closure';
const MAX_INPUT=32000, TTL=60_000, MAX_NEGATIVE=64;
/** AACS compiles only exact, deterministic rejected inputs. HOLD and live
 * service state are never cached as proof of absence. An exact match, not a
 * common prefix, is needed; no persistent private input cache is created. */
export class Aacs {
 private readonly negatives=new Map<string,number>();
 private hits=0;private misses=0;
 constructor(private readonly now=()=>Date.now()){}
 status(){return {ok:true,engine:'ARS28-OS',scope:'LOCAL_PURE_REASONING',capabilities:['verify','sphere','status'],aacs:{negativeEntries:this.negatives.size,hits:this.hits,misses:this.misses,ttlMs:TTL,capacity:MAX_NEGATIVE},externalActions:false,subjectiveConsciousness:'UNKNOWN'};}
 handle(question:unknown){
  if(typeof question!=='string'||new TextEncoder().encode(question).length>MAX_INPUT)return {ok:false,code:'INPUT_LIMIT',externalActions:false};
  const q=question.trim(),now=this.now();
  for(const [key,until] of this.negatives)if(until<=now)this.negatives.delete(key);
  if(/^ars28\s+status[.!?]?$/i.test(q))return this.status();
  // Cache only small exact explicit reasoning requests, never arbitrary chat.
  if(!/^ars28\s+(verify|sphere)(?:\s|$)/i.test(q))return {ok:false,code:'PLAN_REQUIRED',externalActions:false};
  if(this.negatives.has(q)){this.hits++;return {ok:false,code:'AACS_PREVIOUS_DETERMINISTIC_REJECTION',externalActions:false};}
  this.misses++;
  let result:unknown;
  if(/^ars28\s+sphere(?:\s|$)/i.test(q)){
   try{const x=JSON.parse(q.slice(q.indexOf('{')));if(!x||Object.keys(x).some(k=>!['space','options'].includes(k))||!Object.hasOwn(x,'space'))throw Error('INVALID_FIELDS');result={ok:true,...mapSphere(x.space,x.options)};}catch{result={ok:false,code:'INVALID_OR_UNVERIFIED_SPHERE_INPUT',externalActions:false};}
  }else result=explicitVerifiedQuestion(q);
  if(result&&typeof result==='object'&&'ok'in result&&result.ok===false&&q.length<=512){
   if(this.negatives.size>=MAX_NEGATIVE)this.negatives.delete(this.negatives.keys().next().value!);
   this.negatives.set(q,now+TTL);
  }
  return result;
 }
}
