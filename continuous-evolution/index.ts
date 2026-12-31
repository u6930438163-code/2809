import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID, createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { DeterministicStateMesh } from '../arsdns/stateMesh';
import { canonicalStringify, sha256 } from '../arsdns/types';
import { parseExperimentPlan, type ExperimentPlan, type ExperimentMeasurements } from './experiments';
export { parseExperimentPlan, EXPERIMENT_IDS, DEFAULT_PLAN } from './experiments';

const exec = promisify(execFile);
const DAY_CAP=8, LEDGER_CAP=20_000, LEASE_MS=120_000;
const WORKER_TIMEOUT_MS=15_000, HEAP_MIB=64, MAX_OUTPUT=64*1024;
const MIN_INTERVAL_MS=30*60_000;
const BUDGET_KEY='evolution/budget';
const ENGINE_ID='bastilla-continuous-evolution';
const FIXED_ENTRY=fileURLToPath(new URL('./worker.ts', import.meta.url));
const digestPattern=/^[0-9a-f]{64}$/;
interface Budget { day: string; attempts: number; activeRun: string|null; leaseUntil: number; lastRunId?: string|null }
export const EVOLUTION_LIMITS=Object.freeze({cyclesPerUtcDay:DAY_CAP,ledgerEntriesMax:LEDGER_CAP,workerTimeoutMs:WORKER_TIMEOUT_MS,maxOldSpaceMiB:HEAP_MIB,maxOutputBytes:MAX_OUTPUT,minIntervalMs:MIN_INTERVAL_MS,networkUsed:false,autoApply:false});
export type EvolutionOutcome = 'PROPOSAL_READY'|'NO_PROVEN_GAIN'|'REJECTED_REGRESSION'|'BLOCKED';
export interface EvolutionReport {
  schemaVersion: 1;
  runId: string;
  plan: ExperimentPlan;
  scope: 'SYNTHETIC_LOCAL_BENCHMARK';
  outcome: EvolutionOutcome;
  reason: string;
  sourceBundleSha256: string|null;
  measurements: ExperimentMeasurements|null;
  comparison: {baselineMedianMs:number;candidateMedianMs:number;improvementPercent:number;pairedWins:number;baselineMadMs:number;candidateMadMs:number}|null;
  applied: false;
  liveModelVerified: false;
  completedAt: string;
}
export interface EvolutionRunResult { ok:boolean; code:string; report?:EvolutionReport; evidenceSha256?:string; ledgerSeq?:number; checkpointWal?:boolean }
export interface EvolutionOptions { /** Trusted operator-supplied path, never pass values from an MCP/HTTP request. */ stateDirectory?:string }
export function evolutionStateDirectory(env:NodeJS.ProcessEnv=process.env) {return path.join(path.resolve(env.BASTILLA_DATA_DIR||path.join(process.cwd(),'data')),'continuous-evolution');}
const defaultDirectory=(options:EvolutionOptions)=>path.resolve(options.stateDirectory||evolutionStateDirectory());
const utcDay=()=>new Date().toISOString().slice(0,10);

async function openMesh(options:EvolutionOptions):Promise<DeterministicStateMesh> {
  const dir=defaultDirectory(options); await fs.mkdir(dir,{recursive:true,mode:0o700});
  const dbPath=path.join(dir,'evolution.sqlite');
  // Refuse existing symlinks/non-regular paths. Data location is host configuration, not user input.
  for(const name of [dbPath,dbPath+'-wal',dbPath+'-shm']){
    const stat=await fs.lstat(name).catch(e=>{if(e?.code==='ENOENT')return null;throw e;});
    if(stat && (!stat.isFile()||stat.isSymbolicLink())) throw new Error('EVIDENCE_PATH_INVALID');
  }
  const mesh=new DeterministicStateMesh(dbPath);
  try{await fs.chmod(dbPath,0o600);return mesh;} catch(e){mesh.close();throw e;}
}
function readBudget(mesh:DeterministicStateMesh): Budget {
  const value=mesh.getValue<Budget>(BUDGET_KEY);
  if(!value) return {day:utcDay(),attempts:0,activeRun:null,leaseUntil:0,lastRunId:null};
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value.day) || !Number.isInteger(value.attempts) || value.attempts<0 || value.attempts>DAY_CAP || (value.activeRun!==null && (typeof value.activeRun!=='string'||value.activeRun.length>64)) || !Number.isFinite(value.leaseUntil) || (value.lastRunId!==undefined && value.lastRunId!==null && (typeof value.lastRunId!=='string'||value.lastRunId.length>64)))throw new Error('EVIDENCE_BUDGET_INVALID');
  return value;
}
function reserve(mesh:DeterministicStateMesh,runId:string,plan:ExperimentPlan):{ok:boolean;code:string}{
  const head=mesh.getHead();
  if(head.seq>=LEDGER_CAP-4) return{ok:false,code:'LEDGER_CAPACITY'};
  if(!mesh.verifyIntegrity().valid) return{ok:false,code:'EVIDENCE_INTEGRITY_FAILED'};
  const old=readBudget(mesh),now=Date.now();
  if(old.activeRun && old.leaseUntil>now) return{ok:false,code:'EVOLUTION_BUSY'};
  const attempts=old.day===utcDay()?old.attempts:0;
  if(attempts>=DAY_CAP) return{ok:false,code:'DAILY_BUDGET_EXHAUSTED'};
  const value:Budget={day:utcDay(),attempts:attempts+1,activeRun:runId,leaseUntil:now+LEASE_MS,lastRunId:old.lastRunId??null};
  mesh.appendCommit({agentId:ENGINE_ID,taskId:runId,stateKey:BUDGET_KEY,stateValue:value,expectedHeadHash:head.hash,evidenceDigest:sha256(canonicalStringify({event:'budget-reserved',plan,value,previousExpiredRun:old.activeRun}))});
  if(!mesh.checkpointWal()) return {ok:false,code:'EVIDENCE_CHECKPOINT_BUSY'};
  return{ok:true,code:'RESERVED'};
}

function median(values:number[]):number {const a=[...values].sort((a,b)=>a-b);const mid=Math.floor(a.length/2);return a.length%2?a[mid]:(a[mid-1]+a[mid])/2;}
function measurementsValid(data:unknown,plan:ExperimentPlan):data is ExperimentMeasurements {
  if(!data || typeof data!=='object' || Array.isArray(data))return false;
  const r=data as ExperimentMeasurements;
  const numeric=(n:unknown):n is number=>typeof n==='number' && Number.isFinite(n) && n>=0;
  if(canonicalStringify(r.plan)!==canonicalStringify(plan)||!digestPattern.test(r.corpusSha256)||!digestPattern.test(r.baselineOutputSha256)||!digestPattern.test(r.candidateOutputSha256)||!Number.isInteger(r.exactCases)||!Number.isInteger(r.totalCases)||r.totalCases<1||r.totalCases>20||r.exactCases<0||r.exactCases>r.totalCases)return false;
  if(!Array.isArray(r.baselineMs)||!Array.isArray(r.candidateMs)||!r.baselineMs.every(numeric)||!r.candidateMs.every(numeric))return false;
  const expected=r.exactCases===r.totalCases?plan.samples:0;
  if(r.baselineMs.length!==expected||r.candidateMs.length!==expected||![r.wallMs,r.cpuUserMicros,r.cpuSystemMicros,r.peakRssKiB].every(numeric)||typeof r.nodeVersion!=='string'||r.nodeVersion.length>30)return false;
  return true;
}

/** Fixed, bundled worker. Node's permission mode blocks filesystem writes and child process creation.
 * It is NOT a sandbox for hostile code: only the reviewed registry may be bundled/run. */
async function isolatedExperiment(plan:ExperimentPlan):Promise<{sourceBundleSha256:string;measurements:ExperimentMeasurements}> {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'bastilla-evolution-'));
  try{
    const result=await build({entryPoints:[FIXED_ENTRY],bundle:true,platform:'node',format:'esm',target:'node22',write:false,logLevel:'silent',sourcemap:false});
    if(result.outputFiles.length!==1)throw new Error('EVOLUTION_BUNDLE_FAILED');
    const program=result.outputFiles[0].contents;
    if(program.byteLength>1024*1024)throw new Error('EVOLUTION_BUNDLE_LIMIT');
    const file=path.join(temp,'experiment.mjs');await fs.writeFile(file,program,{mode:0o600,flag:'wx'});
    const sourceBundleSha256=createHash('sha256').update(program).digest('hex');
    const {stdout}=await exec(process.execPath,[`--max-old-space-size=${HEAP_MIB}`,'--max-semi-space-size=4','--permission',`--allow-fs-read=${temp}`,file,JSON.stringify(plan)],{cwd:temp,env:{LANG:'C',TZ:'UTC',HOME:temp,TMPDIR:temp},timeout:WORKER_TIMEOUT_MS,maxBuffer:MAX_OUTPUT,killSignal:'SIGKILL',windowsHide:true,encoding:'utf8'});
    const measurements:unknown=JSON.parse(stdout);
    if(!measurementsValid(measurements,plan))throw new Error('EVOLUTION_MALFORMED_EVIDENCE');
    return {sourceBundleSha256,measurements};
  } finally {await fs.rm(temp,{recursive:true,force:true});}
}

function evaluateReport(runId:string,plan:ExperimentPlan,sourceBundleSha256:string|null,measurements:ExperimentMeasurements|null,reason?:string):EvolutionReport {
  let outcome:EvolutionOutcome='BLOCKED',comparison:EvolutionReport['comparison']=null;
  let detail=reason||'NO_MEASUREMENT';
  if(measurements){
    if(measurements.exactCases!==measurements.totalCases || measurements.baselineOutputSha256!==measurements.candidateOutputSha256){outcome='REJECTED_REGRESSION';detail='CORRECTNESS_MISMATCH';}
    else {
      const baseline=median(measurements.baselineMs),candidate=median(measurements.candidateMs);
      const baselineMad=median(measurements.baselineMs.map(v=>Math.abs(v-baseline))),candidateMad=median(measurements.candidateMs.map(v=>Math.abs(v-candidate)));
      const improvement=baseline>0?100*(baseline-candidate)/baseline:0;
      const pairedWins=measurements.baselineMs.filter((v,i)=>measurements.candidateMs[i]<v).length;
      comparison={baselineMedianMs:baseline,candidateMedianMs:candidate,improvementPercent:improvement,pairedWins,baselineMadMs:baselineMad,candidateMadMs:candidateMad};
      const reliable=baseline>=0.01 && baselineMad<=baseline*0.25 && candidateMad<=Math.max(candidate,0.01)*0.25;
      if(reliable && improvement>=10 && pairedWins>=Math.ceil(plan.samples*0.8)){outcome='PROPOSAL_READY';detail='EXACT_FIXTURES_AND_MEASURED_LOCAL_GAIN_REVIEW_REQUIRED';}
      else {outcome='NO_PROVEN_GAIN';detail=reliable?'GAIN_THRESHOLD_NOT_MET':'NOISY_OR_SHORT_BENCHMARK';}
    }
  }
  return {schemaVersion:1,runId,plan,scope:'SYNTHETIC_LOCAL_BENCHMARK',outcome,reason:detail,sourceBundleSha256,measurements,comparison,applied:false,liveModelVerified:false,completedAt:new Date().toISOString()};
}

/** Reserve persistent budget, execute once, record an evidence-only proposal, never modify project source. */
export async function runEvolutionCycle(input:unknown={},options:EvolutionOptions={}):Promise<EvolutionRunResult> {
  let plan:ExperimentPlan;
  try{plan=parseExperimentPlan(input);}catch{return{ok:false,code:'INVALID_EVOLUTION_PLAN'};}
  const runId=randomUUID();let mesh:DeterministicStateMesh|undefined;
  try{
    mesh=await openMesh(options);
    const reservation=reserve(mesh,runId,plan);
    if(!reservation.ok){mesh.close();return reservation;}
  }catch{mesh?.close();return{ok:false,code:'EVIDENCE_RESERVATION_FAILED'};}
  let report:EvolutionReport;
  try{
    const r=await isolatedExperiment(plan);
    report=evaluateReport(runId,plan,r.sourceBundleSha256,r.measurements);
  }catch(e){const code=(e as {code?:unknown; killed?:boolean})?.killed?'EXPERIMENT_TIMEOUT_OR_RESOURCE_LIMIT':'EXPERIMENT_FAILED';report=evaluateReport(runId,plan,null,null,code);}
  try{
    const evidenceSha256=sha256(canonicalStringify(report));
    const current=readBudget(mesh),head=mesh.getHead();
    if(current.activeRun!==runId || current.leaseUntil<Date.now() || !mesh.verifyIntegrity().valid)return{ok:false,code:'EVIDENCE_LEASE_EXPIRED_OR_INVALID'};
    const entry=mesh.appendCommit({agentId:ENGINE_ID,taskId:runId,stateKey:`evolution/run/${runId}`,stateValue:report,expectedHeadHash:head.hash,evidenceDigest:evidenceSha256});
    const value={...current,activeRun:null,leaseUntil:0,lastRunId:runId};
    mesh.appendCommit({agentId:ENGINE_ID,taskId:runId,stateKey:BUDGET_KEY,stateValue:value,expectedHeadHash:entry.stateHash,evidenceDigest:sha256(canonicalStringify({event:'cycle-complete',runId,evidenceSha256,value}))});
    const intact=mesh.verifyIntegrity().valid,checkpointWal=mesh.checkpointWal();
    if(!intact||!checkpointWal)return{ok:false,code:'EVIDENCE_CHECKPOINT_FAILED'};
    return{ok:report.outcome!=='BLOCKED',code:report.outcome,report,evidenceSha256,ledgerSeq:entry.seq,checkpointWal};
  }catch{return{ok:false,code:'EVIDENCE_COMMIT_FAILED'};}
  finally{mesh.close();}
}

export async function getEvolutionStatus(options:EvolutionOptions={}) {
  let mesh:DeterministicStateMesh|undefined;
  try{mesh=await openMesh(options);const budget=readBudget(mesh),head=mesh.getHead();if(head.seq>=LEDGER_CAP)return{ok:false,code:'LEDGER_CAPACITY',limits:EVOLUTION_LIMITS};const integrity=mesh.verifyIntegrity();const latestReport=integrity.valid && budget.lastRunId?mesh.getValue<EvolutionReport>(`evolution/run/${budget.lastRunId}`)??null:null;return{ok:integrity.valid,code:integrity.valid?'EVIDENCE_OK':'EVIDENCE_INTEGRITY_FAILED',todayAttempts:budget.day===utcDay()?budget.attempts:0,activeRun:budget.leaseUntil>Date.now()?budget.activeRun:null,latestReport,latestEvidenceSha256:latestReport?sha256(canonicalStringify(latestReport)):null,head,limits:EVOLUTION_LIMITS};}
  catch{return{ok:false,code:'EVIDENCE_UNAVAILABLE',limits:EVOLUTION_LIMITS};}finally{mesh?.close();}
}

/** Opt-in periodic supervisor; persisted reservation survives restart. No action when disabled. */
export function createEvolutionSupervisor(options:EvolutionOptions & {enabled?:boolean;intervalMs?:number}={}) {
  const enabled=options.enabled===true;
  const intervalMs=Number.isFinite(options.intervalMs)?Math.max(MIN_INTERVAL_MS,Math.min(24*3600_000,options.intervalMs!)):MIN_INTERVAL_MS;
  let timer:ReturnType<typeof setInterval>|undefined,running=false,last:EvolutionRunResult|undefined,cycles=0;
  async function tick(){if(!enabled||!timer||running)return;running=true;try{last=await runEvolutionCycle({experiment:cycles++%2?'asdns-step-zero':'ars360-step-zero'},options);}finally{running=false;}}
  return{start(){if(enabled&&!timer){timer=setInterval(()=>void tick(),intervalMs);timer.unref?.();void tick();}},stop(){if(timer)clearInterval(timer);timer=undefined;},status:()=>({enabled,scheduled:Boolean(timer),running,intervalMs,lastCode:last?.code??null,lastCompletion:last?.report?.completedAt??null})};
}
