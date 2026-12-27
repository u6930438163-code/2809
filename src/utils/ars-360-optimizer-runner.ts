import { evaluateOptimization, type OptimizationMetric } from './ars-360-optimization';
export interface OptimizationTrial {
  measureBaseline(): Promise<void>;
  applyCandidate(): Promise<void>;
  measureCandidate(): Promise<OptimizationMetric[]>;
  verify(): Promise<{correctness:boolean;security:boolean}>;
  restoreBaseline(): Promise<void>;
  commitCandidate(): Promise<void>;
}
// Trusted adapters must provide isolated trials, bounded operations and durable rollback.
export class SphereOptimizerRunner {
  private busy=false;
  async run(trial: OptimizationTrial) {
    if(this.busy) throw new Error('Optimization already running');
    this.busy=true;
    let restore=false;
    try {
      await trial.measureBaseline();
      restore=true;
      await trial.applyCandidate();
      const metrics=await trial.measureCandidate();
      const checks=await trial.verify();
      const result=evaluateOptimization(metrics,{...checks,rollbackReady:typeof trial.restoreBaseline==='function'});
      if(result.accepted) {
        await trial.commitCandidate();
        restore=false;
      }
      return result;
    } finally {
      try { if(restore) await trial.restoreBaseline(); }
      finally { this.busy=false; }
    }
  }
}
