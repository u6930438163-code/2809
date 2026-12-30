import { runOuroborosCycleCheck, runStepZeroElimination, runExactAntichain,
  runSharedBarrierHypergraph, buildImplicitRepairDag, solveMinCostRepairPlan } from '../src/lib/ars360';
import { validateSwarmDag } from '../arsdns/ouroboros';
import type { Ars360FaultNode } from '../src/lib/types';

export type Verdict = 'KNOWN'|'EXCLUDED'|'HOLD'|'CONFLICT';
export type Sector = 'storage'|'database'|'mesh'|'operator'|'sync'|'relay'|'model'|'memory';
export type Point = {id:Sector; verdict:Verdict; detail:string; restart?:boolean};
const requires:Record<Sector,Sector[]> = {
  storage:[],database:['storage'],mesh:['storage'],operator:[],sync:['database','mesh','operator','memory'],
  relay:['database','mesh','operator','memory'],model:[],memory:[]
};

// Root barriers, not every downstream symptom, can enter the current repair round.
export function planSphere(points:Point[], paused=false) {
  const full = points.map(p=>({id:p.id, agentId:'Bastilla Mitek', dependsOn:requires[p.id]}));
  const stable = new Set(points.map(p=>p.id)).size === Object.keys(requires).length &&
    points.length === Object.keys(requires).length && runOuroborosCycleCheck(full).stable &&
    validateSwarmDag(full).stable;
  const faults:Ars360FaultNode[] = points.map(p=>({
    id:p.id,component:p.id,description:p.detail,barrier:p.verdict,dependsOn:requires[p.id],
    zeroImpact:p.verdict==='KNOWN' || (p.verdict==='EXCLUDED' && !['operator','mesh','database','storage'].includes(p.id)),
    severity:p.verdict==='CONFLICT'?'critical':'medium',repairCost:1,
    reversible:false,ramDeltaMb:0,cpuDeltaPct:0,
  }));
  const zero=runStepZeroElimination(faults);
  const roots=runExactAntichain(zero.retained);
  const candidates=zero.retained.filter(f=>roots.includes(f.id) &&
    (f.id==='sync'||f.id==='relay') && points.some(p=>p.id===f.id && p.verdict==='HOLD' && p.restart));
  const steps=buildImplicitRepairDag(candidates);
  const selection=solveMinCostRepairPlan(steps,stable && !paused ? 2 : 0);
  return {stable,roots,pruned:zero.prunedIds,groups:runSharedBarrierHypergraph(zero.retained),
    selected:steps.filter(s=>selection.selectedStepIds.includes(s.id)).map(s=>s.targetNodeId)};
}
