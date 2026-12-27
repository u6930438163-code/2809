import { collectCachedSphereTelemetry } from './ars360GlobalTelemetry';
import { evaluateTriangle, type TriangleCriterion } from '../src/utils/ars-360-triangle';
export async function collectTriangleStatus(){
 const snapshot=await collectCachedSphereTelemetry();
 const criteria:TriangleCriterion[]=snapshot.criteria.map(c=>({
  id:'telemetry:'+c.id,axis:'capabilities',verdict:c.observed?'PASS':'UNKNOWN',
  evidence:c.observed?'Observed telemetry at '+snapshot.measuredAt:undefined
 }));
 criteria.push(
  {id:'benchmark:latency',axis:'performance',verdict:'UNKNOWN'},
  {id:'benchmark:task-success',axis:'performance',verdict:'UNKNOWN'},
  {id:'verification:regression',axis:'correctness',verdict:'UNKNOWN'},
  {id:'verification:rollback',axis:'correctness',verdict:'UNKNOWN'}
 );
 return {scope:'initial-runtime-observation-v1',measuredAt:snapshot.measuredAt,criteria,...evaluateTriangle(criteria)};
}
