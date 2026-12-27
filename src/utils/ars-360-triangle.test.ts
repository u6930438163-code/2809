import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateTriangle, type TriangleCriterion } from './ars-360-triangle';
const complete:TriangleCriterion[]=(['capabilities','performance','correctness'] as const).map(axis=>({id:axis,axis,verdict:'PASS',evidence:'test fixture'}));
test('all three axes must pass to close',()=>{
 assert.equal(evaluateTriangle(complete).closed,true);
 assert.equal(evaluateTriangle(complete).globalPercent,100);
 const incomplete=complete.map(c=>c.axis==='performance'?{...c,verdict:'UNKNOWN' as const}:c);
 assert.equal(evaluateTriangle(incomplete).closed,false);
 assert.equal(evaluateTriangle(incomplete).axes[1].percent,0);
});
test('missing axis prevents global score',()=>{
 assert.equal(evaluateTriangle(complete.slice(0,2)).globalPercent,null);
 assert.equal(evaluateTriangle([]).closed,false);
});
test('evidence and unique identifiers are mandatory',()=>{
 assert.throws(()=>evaluateTriangle([{...complete[0],evidence:''}]),/Evidence/);
 assert.throws(()=>evaluateTriangle([complete[0],complete[0]]),/ID/);
});
