import test from 'node:test';
import assert from 'node:assert/strict';
import {buildParameterReport,ars28DigitalIntent,ars28ParameterQuestion,type RuntimeObservation} from './parameters';
const now=Date.parse('2026-01-01T10:00:00Z');
const o:RuntimeObservation={configured:true,checkedAt:null,connection:'UNKNOWN',latencyMs:null,rssBytes:123,heapUsedBytes:45,cpuLogical:2,uptimeSeconds:3,ledger:'UNKNOWN',candidate:'UNKNOWN',candidateImprovement:null};
const find=(r:ReturnType<typeof buildParameterReport>,id:string)=>r.parameters.find(x=>x.id===id)!;
test('configured model is not inference and all unmeasured cognitive parameters remain unknown',()=>{
 const r=buildParameterReport(o,now);
 assert.equal(find(r,'model_configuration').state,'PASS');
 for(const id of ['live_model_inference','general_reasoning','coding_accuracy','mathematical_generalization','creativity','memory_quality','model_weights','subjective_consciousness'])assert.equal(find(r,id).state,'UNKNOWN');
 assert.equal(r.modelWeightsChanged,false);assert.equal(r.autoApplied,false);
 assert.equal(r.sphere.length+r.antisphere.length,r.parameters.length);
});
test('fresh probe is scoped; stale and future probes cannot establish inference',()=>{
 for(const seconds of [-301,1]){
  const r=buildParameterReport({...o,checkedAt:new Date(now+seconds*1000).toISOString(),connection:'CONNECTED',latencyMs:20},now);
  assert.equal(find(r,'live_model_inference').state,'UNKNOWN');assert.equal(find(r,'model_latency').value,null);
 }
 const r=buildParameterReport({...o,checkedAt:new Date(now-1000).toISOString(),connection:'CONNECTED',latencyMs:20},now);
 assert.equal(find(r,'live_model_inference').state,'PASS');assert.equal(find(r,'model_latency').value,20);assert.equal(find(r,'general_reasoning').state,'UNKNOWN');
});
test('unverified ledger never promotes candidate, no deployment claim',()=>{
 const r=buildParameterReport({...o,ledger:'FAIL',candidate:'PASS',candidateImprovement:99},now);
 assert.equal(find(r,'local_candidate_gain').state,'UNKNOWN');
 assert.equal(find(r,'local_candidate_gain').value,null);
 const q=buildParameterReport({...o,ledger:'PASS',candidate:'PASS',candidateImprovement:12},now);
 assert.equal(find(q,'local_candidate_gain').scope,'synthetic_local_candidate_not_applied');assert.equal(q.autoApplied,false);
});
test('ordinary natural language can select safe ARS28 workflow without requiring a slash command',()=>{
 assert.equal(ars28DigitalIntent('Zmień relacje przestrzeni cyfrowej'),true);
 assert.equal(ars28DigitalIntent('pokaż ars28'),true);
 assert.equal(ars28DigitalIntent('wyślij maila'),false);
 assert.equal(ars28ParameterQuestion('pokaż parametry Bastilli'),true);
 assert.equal(ars28ParameterQuestion('ARS28 samoocena'),true);
 assert.equal(ars28ParameterQuestion('Pokaż hasło operatora'),false);
});
