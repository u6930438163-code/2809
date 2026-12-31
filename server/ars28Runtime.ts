import os from 'node:os';
import {buildParameterReport,type RuntimeObservation} from '../ars28/parameters';
import type {Priorytet0Verification} from '../src/lib/types';
import {inspectEvolution} from './evolutionTools';
export async function inspectArs28Parameters(input:{configured:boolean;verification:Priorytet0Verification|null}){
 const mem=process.memoryUsage(),v=input.verification;
 const evidence=await inspectEvolution().then(x=>x.evidence).catch(()=>null);
 let ledger:RuntimeObservation['ledger']='UNKNOWN';
 let candidate:RuntimeObservation['candidate']='UNKNOWN';
 let candidateImprovement:number|null=null;
 if(evidence?.ok===true){
  ledger='PASS';
  const r=evidence.latestReport;
  if(r?.scope==='SYNTHETIC_LOCAL_BENCHMARK'&&r.applied===false){
   if(r.outcome==='PROPOSAL_READY'&&r.measurements?.exactCases===r.measurements?.totalCases&&r.measurements&&r.measurements.totalCases>0){
    candidate='PASS';candidateImprovement=r.comparison?.improvementPercent??null;
   }else if(r.outcome==='NO_PROVEN_GAIN'||r.outcome==='REJECTED_REGRESSION')candidate='FAIL';
  }
 }else if(evidence?.code==='EVIDENCE_INTEGRITY_FAILED')ledger='FAIL';
 // Do not infer inference from a configured credential or historical provider label.
 const connection:RuntimeObservation['connection']=v?.API_CONNECTION_STATUS==='CONNECTED'&&v.AGENT_CONNECTION_STATUS==='GEMINI_ACTIVE'?'CONNECTED':
  v?.API_CONNECTION_STATUS==='ERROR'?'ERROR':v?.API_CONNECTION_STATUS==='UNCONFIGURED'?'UNCONFIGURED':'UNKNOWN';
 return buildParameterReport({checkedAt:v?.checkedAt??null,connection,latencyMs:v?.latencyMs??null,configured:input.configured,
  rssBytes:mem.rss,heapUsedBytes:mem.heapUsed,cpuLogical:os.availableParallelism(),uptimeSeconds:process.uptime(),ledger,candidate,candidateImprovement});
}
