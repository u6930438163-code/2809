import { getEvolutionStatus, runEvolutionCycle } from './index';
import { EXPERIMENT_IDS } from './experiments';

// Human-operated CLI; only fixed experiment identifiers accepted. Data directory is host config.
const args=process.argv.slice(2);
if(args.length===1 && args[0]==='--status'){
  const result=await getEvolutionStatus();console.log(JSON.stringify(result,null,2));if(!result.ok)process.exitCode=1;
}else if(args.length<=1 && (args.length===0||EXPERIMENT_IDS.includes(args[0] as typeof EXPERIMENT_IDS[number]))){
  const result=await runEvolutionCycle(args[0]?{experiment:args[0]}:{});console.log(JSON.stringify(result,null,2));if(!result.ok)process.exitCode=1;
}else{console.error('Usage: node --import tsx continuous-evolution/cli.ts [ars360-step-zero|asdns-step-zero|--status]');process.exitCode=2;}
