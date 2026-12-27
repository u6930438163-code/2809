import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateOptimization } from './ars-360-optimization';
const checks={correctness:true,security:true,rollbackReady:true};
const metric={id:'latency',direction:'min' as const,baseline:[100,100,100,100,100],candidate:[80,80,80,80,80],maxRegression:0};
test('accepts measured improvement',()=>{
 const r=evaluateOptimization([metric],checks);
 assert.equal(r.accepted,true);
 assert.equal(r.results[0].relative,0.2);
});
test('rejects unsafe candidates and regressions',()=>{
 for(const key of ['correctness','security','rollbackReady'] as const) assert.equal(evaluateOptimization([metric],{...checks,[key]:false}).accepted,false);
 assert.equal(evaluateOptimization([metric,{...metric,id:'memory',candidate:[120,120,120,120,120]}],checks).accepted,false);
 assert.equal(evaluateOptimization([{...metric,candidate:metric.baseline}],checks).accepted,false);
});
test('rejects invalid measurements',()=>{
 assert.throws(()=>evaluateOptimization([{...metric,candidate:[1]}],checks));
 assert.throws(()=>evaluateOptimization([{...metric,candidate:[NaN,1,1,1,1]}],checks));
 assert.throws(()=>evaluateOptimization([metric,metric],checks));
});
