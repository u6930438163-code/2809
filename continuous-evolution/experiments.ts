import { runStepZeroElimination } from '../src/lib/ars360';
import type { Ars360FaultNode } from '../src/lib/types';
import { StepZeroFilter } from '../arsdns/stepZero';
import { canonicalStringify, sha256, type StepZeroDecision, type SwarmNodeSpec } from '../arsdns/types';

// Closed registry of reviewed, deterministic, non-network experiments only.
export const EXPERIMENT_IDS = ['ars360-step-zero', 'asdns-step-zero'] as const;
export type ExperimentId = typeof EXPERIMENT_IDS[number];
export interface ExperimentPlan { experiment: ExperimentId; samples: number; size: number; iterations: number }
export const DEFAULT_PLAN: ExperimentPlan = { experiment: 'ars360-step-zero', samples: 7, size: 1024, iterations: 3 };
export function parseExperimentPlan(value: unknown): ExperimentPlan {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_EVOLUTION_PLAN');
  const o = value as Record<string, unknown>;
  if (Object.keys(o).some(k => !['experiment','samples','size','iterations'].includes(k))) throw new Error('INVALID_EVOLUTION_PLAN');
  const { experiment = DEFAULT_PLAN.experiment, samples = DEFAULT_PLAN.samples, size = DEFAULT_PLAN.size, iterations = DEFAULT_PLAN.iterations } = o;
  const range = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
  if (!EXPERIMENT_IDS.includes(experiment as ExperimentId) || !range(samples, 5, 9) || !range(size, 64, 4096) || !range(iterations, 1, 5)) throw new Error('INVALID_EVOLUTION_PLAN');
  return { experiment: experiment as ExperimentId, samples, size, iterations };
}

/** Candidate, NOT applied to production ARS-360. Fuses the retained IDs pass. */
function arsCandidate(nodes: Ars360FaultNode[]) {
  const retained: Ars360FaultNode[] = [], retainedIds: string[] = [], prunedIds: string[] = [];
  for (const n of nodes) {
    if (n.zeroImpact) prunedIds.push(n.id);
    else { retained.push(n); retainedIds.push(n.id); }
  }
  return { totalCandidates: nodes.length, prunedCount: prunedIds.length, retainedIds, prunedIds, retained };
}
function arsCorpus(size: number, pattern: number): Ars360FaultNode[] {
  return Array.from({length:size}, (_,i) => ({
    id: `test-${i}`, component:'synthetic-component', severity:'low', description:'Local synthetic fixture',
    barrier:'NONE', dependsOn:i && i%5 === 0 ? [`test-${i-1}`] : [], repairCost:i%3,
    ramDeltaMb:0, cpuDeltaPct:0, reversible:true,
    ...(pattern===3 && i%3===0 ? {} : {zeroImpact: pattern===1 || (pattern===2 && i%3===0) || (pattern===3 && i%3===1)}),
  }));
}

type Batch = { at: number; nodes: SwarmNodeSpec[] };
function asdnsCorpus(size: number, pattern: number): Batch[] {
  const generate = (offset: number) => Array.from({ length:size }, (_,i): SwarmNodeSpec => {
    const n=i+offset;
    return { id:`node-${n}`, agentId:`agent-${n%3}`, dependsOn:i>0?[`node-${n-1}`]:[],
      ...(pattern===0 ? {prompt:`unique-${n}`} : {prompt: n%17===0?'  ':`repeated-${n%23}`}),
      ...(pattern===2 ? {idempotencyKey:`key-${n%4}`} : {}), zeroImpact:pattern===1 && n%19===0 };
  });
  return [{at:0,nodes:generate(0)}, {at:100,nodes:generate(size)}, {at:16_000,nodes:generate(size*2)}];
}
function asdnsBaseline(batches: Batch[]) {
  let now=0;
  const filter = new StepZeroFilter(15_000, () => now);
  return batches.map(b => {now=b.at;return filter.evaluate(b.nodes);});
}
/** Candidate, NOT applied to production ASDNS. Reuses hashes of exact repeated canonical inputs. */
function asdnsCandidate(batches: Batch[]): StepZeroDecision[] {
  const seen = new Map<string, number>(), hashMemo = new Map<string,string>();
  return batches.map(({at,nodes}) => {
    for (const [k,v] of seen) if(at-v>15_000) seen.delete(k);
    const retained: SwarmNodeSpec[] = [], retainedIds=new Set<string>(), pruned:StepZeroDecision['pruned']=[];
    let dedupHits=0;
    for (const n of nodes) {
      if(n.zeroImpact) {pruned.push({id:n.id,reason:'ZERO_IMPACT_PROBE'});continue;}
      if(typeof n.prompt==='string' && !n.prompt.trim()) {pruned.push({id:n.id,reason:'EMPTY_PROMPT'});continue;}
      const canonical=canonicalStringify({agentId:n.agentId,prompt:n.prompt??n.id,idempotencyKey:n.idempotencyKey??null});
      let sig=hashMemo.get(canonical);
      if(sig===undefined){sig=sha256(canonical);hashMemo.set(canonical,sig);}
      const old=seen.get(sig);
      if(old!==undefined && at-old<=15_000){dedupHits++;pruned.push({id:n.id,reason:'DUPLICATE_IN_WINDOW'});continue;}
      seen.set(sig,at);retained.push(n);retainedIds.add(n.id);
    }
    return {retained:retained.map(n=>({...n,dependsOn:n.dependsOn.filter(dep=>retainedIds.has(dep))})),pruned,dedupHits,estimatedTokensSaved:pruned.length*450};
  });
}

export interface ExperimentMeasurements {
  plan: ExperimentPlan;
  corpusSha256: string;
  baselineOutputSha256: string;
  candidateOutputSha256: string;
  exactCases: number;
  totalCases: number;
  baselineMs: number[];
  candidateMs: number[];
  wallMs: number;
  cpuUserMicros: number;
  cpuSystemMicros: number;
  peakRssKiB: number;
  nodeVersion: string;
}

/** Actual execution only: measured local timings, with explicitly synthetic inputs. */
export function executeExperiment(plan: ExperimentPlan): ExperimentMeasurements {
  const start=process.hrtime.bigint(), cpuBefore=process.cpuUsage();
  const isArs=plan.experiment==='ars360-step-zero';
  const corpus = isArs ? [arsCorpus(0,0),arsCorpus(1,1),arsCorpus(8,0),arsCorpus(8,1),arsCorpus(9,2),arsCorpus(17,3),arsCorpus(plan.size,2)]
    : [asdnsCorpus(0,0),asdnsCorpus(1,0),asdnsCorpus(8,0),asdnsCorpus(8,1),asdnsCorpus(40,2),asdnsCorpus(plan.size,1)];
  const baseline = (x: typeof corpus[number]): unknown => isArs ? runStepZeroElimination(x as Ars360FaultNode[]) : asdnsBaseline(x as Batch[]);
  const candidate = (x: typeof corpus[number]): unknown => isArs ? arsCandidate(x as Ars360FaultNode[]) : asdnsCandidate(x as Batch[]);
  const baselineOutputs = corpus.map(c=>canonicalStringify(baseline(c)));
  const candidateOutputs = corpus.map(c=>canonicalStringify(candidate(c)));
  const exactCases=baselineOutputs.filter((v,i)=>v===candidateOutputs[i]).length;
  const last=corpus[corpus.length-1];
  const baselineMs:number[]=[],candidateMs:number[]=[];
  // Paired samples, alternating order after two warmup calls. Timing excludes hashing/output serialization.
  const measure=(fn: typeof baseline)=>{
    const t=process.hrtime.bigint();
    let result:unknown;
    for(let i=0;i<plan.iterations;i++) result=fn(last);
    const elapsed=Number(process.hrtime.bigint()-t)/1e6/plan.iterations;
    return {elapsed,result};
  };
  if(exactCases===corpus.length){
    baseline(last);candidate(last);candidate(last);baseline(last);
    for(let i=0;i<plan.samples;i++){
      const first=measure(i%2===0?baseline:candidate),second=measure(i%2===0?candidate:baseline);
      const b=i%2===0?first:second,c=i%2===0?second:first;
      if(canonicalStringify(b.result)!==baselineOutputs.at(-1) || canonicalStringify(c.result)!==candidateOutputs.at(-1)) throw new Error('TIMED_OUTPUT_REGRESSION');
      baselineMs.push(b.elapsed);candidateMs.push(c.elapsed);
    }
  }
  const cpu=process.cpuUsage(cpuBefore);
  return {plan,corpusSha256:sha256(canonicalStringify(corpus)),baselineOutputSha256:sha256(canonicalStringify(baselineOutputs)),candidateOutputSha256:sha256(canonicalStringify(candidateOutputs)),exactCases,totalCases:corpus.length,baselineMs,candidateMs,wallMs:Number(process.hrtime.bigint()-start)/1e6,cpuUserMicros:cpu.user,cpuSystemMicros:cpu.system,peakRssKiB:process.resourceUsage().maxRSS,nodeVersion:process.version};
}
