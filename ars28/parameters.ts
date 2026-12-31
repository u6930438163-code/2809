import {sphere,digestSpace} from './engine';
import type {Node,Evidence,Space} from './engine';

type Parameter={id:string;state:Evidence;scope:string;value:string|number|null;source:string};
export type RuntimeObservation={
 checkedAt:string|null;connection:'CONNECTED'|'ERROR'|'UNCONFIGURED'|'UNKNOWN';latencyMs:number|null;
 configured:boolean;rssBytes:number;heapUsedBytes:number;cpuLogical:number;uptimeSeconds:number;
 ledger:'PASS'|'FAIL'|'UNKNOWN';candidate:'PASS'|'FAIL'|'UNKNOWN';candidateImprovement:number|null;
};
export function buildParameterReport(o:RuntimeObservation, now=Date.now()){
 const age=o.checkedAt===null?NaN:now-Date.parse(o.checkedAt);
 const fresh=Number.isFinite(age)&&age>=0&&age<=300000;
 const connection:Evidence=!fresh||o.connection==='UNKNOWN'?'UNKNOWN':o.connection==='CONNECTED'?'PASS':'FAIL';
 const finite=(v:number|null)=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
 const p:Parameter[]=[
  {id:'runtime',state:'PASS',scope:'application_host',value:'ARS28 report executed',source:'local_function'},
  {id:'model_configuration',state:o.configured?'PASS':'FAIL',scope:'configuration_only',value:o.configured?'configured':'missing',source:'host_config_flag'},
  {id:'live_model_inference',state:connection,scope:'last_probe_only',value:connection==='PASS'?'response_observed':connection==='FAIL'?'probe_not_ready':null,source:'fresh_cached_probe'},
  {id:'model_latency',state:connection==='PASS'&&finite(o.latencyMs)?'PASS':'UNKNOWN',scope:'last_probe_only',value:connection==='PASS'&&finite(o.latencyMs)?o.latencyMs:null,source:'fresh_cached_probe'},
  {id:'rss_bytes',state:finite(o.rssBytes)?'PASS':'UNKNOWN',scope:'local_node_process',value:finite(o.rssBytes)?o.rssBytes:null,source:'process.memoryUsage'},
  {id:'heap_used_bytes',state:finite(o.heapUsedBytes)?'PASS':'UNKNOWN',scope:'local_node_process',value:finite(o.heapUsedBytes)?o.heapUsedBytes:null,source:'process.memoryUsage'},
  {id:'logical_cpu_count',state:finite(o.cpuLogical)?'PASS':'UNKNOWN',scope:'visible_host',value:finite(o.cpuLogical)?o.cpuLogical:null,source:'os.availableParallelism'},
  {id:'uptime_seconds',state:finite(o.uptimeSeconds)?'PASS':'UNKNOWN',scope:'local_node_process',value:finite(o.uptimeSeconds)?o.uptimeSeconds:null,source:'process.uptime'},
  {id:'evolution_ledger_integrity',state:o.ledger,scope:'local_existing_ledger',value:null,source:'evolution_status'},
  {id:'local_candidate_gain',state:o.ledger==='PASS'?o.candidate:'UNKNOWN',scope:'synthetic_local_candidate_not_applied',value:o.ledger==='PASS'&&o.candidate==='PASS'&&finite(o.candidateImprovement)?o.candidateImprovement:null,source:'evolution_status'},
  ...['general_reasoning','coding_accuracy','mathematical_generalization','creativity','memory_quality','model_token_cost','model_weights','subjective_consciousness'].map(id=>({id,state:'UNKNOWN' as const,scope:'unmeasured_model_property',value:null,source:'no_independent_evidence'}))
 ];
 const space:Space={nodes:p.map((x,i):Node=>({id:x.id,state:x.state,position:[i,0,0]})),edges:[]};
 // ARS28 sphere uses actual observations with explicitly bounded scope.
 // No numeric aggregate of state coverage is presented as intelligence.
 const classification=sphere(space);
 return {scope:'ARS28_EVIDENCE_BASED_PARAMETER_REPORT',asOf:new Date(now).toISOString(),probeFresh:fresh,parameters:p,graphScope:classification.scope,sphere:classification.sphere,antisphere:classification.antisphere,
  graphSha256:digestSpace(space),modelWeightsChanged:false,autoApplied:false,
  priorities:[...(connection==='PASS'?[]:['verify_model_response']),...(o.ledger==='PASS'?[]:['verify_local_evidence_ledger']), 'benchmark_reasoning_coding_math_memory_on_heldout_data','evaluate_end_to_end_latency_and_resource_usage'],
  limits:['local process metrics are not GPU or total model resources','candidate result is not a deployment','UNKNOWN is not a failure or evidence of consciousness']};
}
export function ars28ParameterQuestion(q:string){
 return /^(?:ars28\s+(?:parametry|samoocena|self.?model|parameters)|(?:pokaż|pokaz|sprawdź|sprawdz|przedstaw)\s+(?:aktualne\s+)?(?:parametry|samoocenę|samoocene)\s+(?:bastill[ęaei]|ars28))[.!?]?$/i.test(q.trim());
}
/** Select only the ARS28 tool family for explicitly requested digital graph work.
 * General chat retains the existing permissioned command pipeline. */
export function ars28DigitalIntent(q:string){
 return /\bars28\b/i.test(q)||/(?:przestrze[ńn]|relacj[eęia]).{0,35}cyfrow|cyfrow.{0,35}(?:przestrze[ńn]|relacj[eęia])/i.test(q);
}
