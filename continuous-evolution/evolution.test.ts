import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { DeterministicStateMesh } from '../arsdns/stateMesh';
import { canonicalStringify, sha256 } from '../arsdns/types';
import { createEvolutionSupervisor, EVOLUTION_LIMITS, getEvolutionStatus, parseExperimentPlan, runEvolutionCycle } from './index';

const smallPlan={size:64,iterations:1,samples:5};
async function directory(t: {after(callback:()=>Promise<void>):void}){const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bastilla-evolution-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));return dir;}

test('closed plan rejects commands, arbitrary source, remote models and excessive budget',async(t)=>{
  const stateDirectory=await directory(t);
  for(const plan of [{experiment:'shell'},{code:'bad'},{prompt:'bad'},{samples:20},{size:99999},{iterations:20},{samples:NaN},[],null]){
    assert.throws(()=>parseExperimentPlan(plan));
    const result=await runEvolutionCycle(plan,{stateDirectory});assert.equal(result.ok,false);assert.equal(result.code,'INVALID_EVOLUTION_PLAN');
  }
  assert.deepEqual(await fs.readdir(stateDirectory),[]);
});

test('both allowlisted experiments run real isolated processes, compare exact outputs and persist WAL evidence',async(t)=>{
  const stateDirectory=await directory(t);
  for(const experiment of ['ars360-step-zero','asdns-step-zero']){
    const r=await runEvolutionCycle({...smallPlan,experiment},{stateDirectory});
    assert.equal(r.ok,true,JSON.stringify(r));assert.ok(r.report?.measurements);const report=r.report!;const m=report.measurements!;
    assert.equal(m.exactCases,m.totalCases);assert.ok(m.totalCases>=6);assert.equal(m.baselineOutputSha256,m.candidateOutputSha256);
    assert.equal(m.baselineMs.length,5);assert.equal(m.candidateMs.length,5);assert.ok(m.wallMs>0);assert.ok(m.peakRssKiB>0);
    assert.equal(report.scope,'SYNTHETIC_LOCAL_BENCHMARK');assert.equal(report.applied,false);assert.equal(report.liveModelVerified,false);
    assert.equal(r.evidenceSha256,sha256(canonicalStringify(report)));assert.equal(r.checkpointWal,true);
    const mesh=new DeterministicStateMesh(path.join(stateDirectory,'evolution.sqlite'));
    try{assert.deepEqual(mesh.getValue(`evolution/run/${report.runId}`),report);assert.equal(mesh.verifyIntegrity().valid,true);assert.equal(mesh.listEntries().find(e=>e.seq===r.ledgerSeq)?.evidenceDigest,r.evidenceSha256);}finally{mesh.close();}
  }
  const s=await getEvolutionStatus({stateDirectory});assert.equal(s.ok,true);assert.equal('todayAttempts' in s && s.todayAttempts,2);
});

test('persistent UTC-day quota and no overlapping cycle across callers',async(t)=>{
  const stateDirectory=await directory(t);
  const concurrent=await Promise.all([runEvolutionCycle(smallPlan,{stateDirectory}),runEvolutionCycle(smallPlan,{stateDirectory})]);
  assert.equal(concurrent.filter(r=>r.ok).length,1);assert.ok(concurrent.some(r=>r.code==='EVOLUTION_BUSY'||r.code==='EVIDENCE_RESERVATION_FAILED'));
  for(let i=1;i<EVOLUTION_LIMITS.cyclesPerUtcDay;i++)assert.equal((await runEvolutionCycle(smallPlan,{stateDirectory})).ok,true);
  const blocked=await runEvolutionCycle(smallPlan,{stateDirectory});assert.deepEqual(blocked,{ok:false,code:'DAILY_BUDGET_EXHAUSTED'});
  const status=await getEvolutionStatus({stateDirectory});assert.equal('todayAttempts' in status && status.todayAttempts,EVOLUTION_LIMITS.cyclesPerUtcDay);
});

test('tampered ledger fails closed before another experiment and supervisor is opt-in',async(t)=>{
  const stateDirectory=await directory(t);
  assert.equal((await runEvolutionCycle(smallPlan,{stateDirectory})).ok,true);
  const db=new DatabaseSync(path.join(stateDirectory,'evolution.sqlite'));
  try {db.exec("UPDATE mesh_ledger SET state_value_json='{}' WHERE seq=1");} finally{db.close();}
  assert.deepEqual(await runEvolutionCycle(smallPlan,{stateDirectory}),{ok:false,code:'EVIDENCE_INTEGRITY_FAILED'});
  const supervisor=createEvolutionSupervisor({stateDirectory});supervisor.start();assert.equal(supervisor.status().scheduled,false);assert.equal(supervisor.status().enabled,false);
  const bounded=createEvolutionSupervisor({enabled:true,intervalMs:1,stateDirectory});assert.equal(bounded.status().intervalMs,EVOLUTION_LIMITS.minIntervalMs);bounded.stop();
});
