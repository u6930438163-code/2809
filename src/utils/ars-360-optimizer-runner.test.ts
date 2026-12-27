import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SphereOptimizerRunner, type OptimizationTrial } from './ars-360-optimizer-runner';
function fixture(improve=true) {
 const calls:string[]=[];
 const trial:OptimizationTrial={
  async measureBaseline(){calls.push('baseline')},
  async applyCandidate(){calls.push('apply')},
  async measureCandidate(){return [{id:'latency',direction:'min',baseline:Array(5).fill(100),candidate:Array(5).fill(improve?80:120),maxRegression:0}]},
  async verify(){return {correctness:true,security:true}},
  async restoreBaseline(){calls.push('restore')},
  async commitCandidate(){calls.push('commit')}
 };
 return {trial,calls};
}
test('commits improved candidate',async()=>{
 const {trial,calls}=fixture();
 assert.equal((await new SphereOptimizerRunner().run(trial)).accepted,true);
 assert.deepEqual(calls,['baseline','apply','commit']);
});
test('restores rejected candidate',async()=>{
 const {trial,calls}=fixture(false);
 assert.equal((await new SphereOptimizerRunner().run(trial)).accepted,false);
 assert.deepEqual(calls,['baseline','apply','restore']);
});
test('restores after partial application error',async()=>{
 const {trial,calls}=fixture();
 trial.applyCandidate=async()=>{throw new Error('partial application')};
 await assert.rejects(new SphereOptimizerRunner().run(trial),/partial application/);
 assert.deepEqual(calls,['baseline','restore']);
});
