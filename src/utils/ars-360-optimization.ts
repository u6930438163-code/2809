export interface OptimizationMetric {
  id: string;
  direction: 'min' | 'max';
  baseline: number[];
  candidate: number[];
  maxRegression: number;
}
const median = (values: number[]) => {
  const sorted = [...values].sort((a,b)=>a-b);
  const mid = Math.floor(sorted.length/2);
  return sorted.length % 2 ? sorted[mid] : sorted[mid-1]/2+sorted[mid]/2;
};
export function evaluateOptimization(metrics: OptimizationMetric[], checks: {correctness:boolean; security:boolean; rollbackReady:boolean}) {
  if (!metrics.length || new Set(metrics.map(m=>m.id)).size !== metrics.length) throw new Error('Unique metrics required');
  const results = metrics.map(m=>{
    if (!m.id.trim() || !['min','max'].includes(m.direction) || m.baseline.length < 5 || m.candidate.length !== m.baseline.length ||
      [...m.baseline,...m.candidate].some(v=>!Number.isFinite(v)||v<0) ||
      !Number.isFinite(m.maxRegression)||m.maxRegression<0||m.maxRegression>1) throw new Error('Invalid benchmark');
    const before=median(m.baseline), after=median(m.candidate);
    const delta=m.direction==='min'?before-after:after-before;
    const relative=before===0?null:delta/before;
    return {id:m.id,before,after,relative,improved:delta>0,regressed:delta<0&&(relative===null||relative < -m.maxRegression)};
  });
  const accepted=checks.correctness===true && checks.security===true && checks.rollbackReady===true &&
    results.some(r=>r.improved) && results.every(r=>!r.regressed);
  return {accepted,results,action:accepted?'ACCEPT_CANDIDATE':'KEEP_BASELINE'};
}
