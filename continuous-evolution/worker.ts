import { executeExperiment, parseExperimentPlan } from './experiments';
// Entrypoint is bundled by the parent into a private temporary directory. No dynamic code or user prompt.
try {
  if(process.argv.length!==3 || (process.argv[2]?.length||0)>500) throw new Error('INVALID_EVOLUTION_PLAN');
  const plan=parseExperimentPlan(JSON.parse(process.argv[2]));
  process.stdout.write(JSON.stringify(executeExperiment(plan)));
} catch { process.stderr.write('EVOLUTION_EXPERIMENT_FAILED'); process.exitCode=1; }
