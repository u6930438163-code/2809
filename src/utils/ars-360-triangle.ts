export type TriangleAxis='capabilities'|'performance'|'correctness';
export interface TriangleCriterion {id:string;axis:TriangleAxis;verdict:'PASS'|'FAIL'|'UNKNOWN';evidence?:string}
export function evaluateTriangle(criteria:readonly TriangleCriterion[]){
 const ids=new Set<string>();
 for(const c of criteria){
  if(!c.id.trim()||ids.has(c.id))throw new Error('Invalid criterion ID');
  ids.add(c.id);
  if(c.verdict!=='UNKNOWN'&&!c.evidence?.trim())throw new Error('Evidence required');
 }
 const axes=(['capabilities','performance','correctness'] as const).map(axis=>{
  const items=criteria.filter(c=>c.axis===axis);
  const passed=items.filter(c=>c.verdict==='PASS').length;
  const failed=items.filter(c=>c.verdict==='FAIL').length;
  return {axis,total:items.length,passed,failed,unknown:items.length-passed-failed,percent:items.length?100*passed/items.length:null};
 });
 return {axes,closed:axes.every(a=>a.total>0&&a.passed===a.total),globalPercent:axes.some(a=>a.percent===null)?null:axes.reduce((s,a)=>s+(a.percent??0),0)/3};
}
