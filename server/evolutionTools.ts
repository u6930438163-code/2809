import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { createEvolutionSupervisor, EVOLUTION_LIMITS, evolutionStateDirectory, getEvolutionStatus, runEvolutionCycle } from '../continuous-evolution';
const supervisor = createEvolutionSupervisor({enabled:process.env.BASTILLA_EVOLUTION_ENABLED==='true',intervalMs:3*60*60_000});
export const startEvolution=()=>supervisor.start();
export const stopEvolution=()=>supervisor.stop();
export async function inspectEvolution() {
  const state=supervisor.status();
  // Read-only status avoids initializing evidence DB for an unconfigured host.
  const file=path.join(evolutionStateDirectory(),'evolution.sqlite');
  const exists=await lstat(file).then(s=>s.isFile()&&!s.isSymbolicLink()).catch(()=>false);
  return {ok:true,supervisor:state,limits:EVOLUTION_LIMITS,evidence:exists?await getEvolutionStatus():null,appliesChanges:false};
}
export async function requestedEvolutionRun(args:Record<string,unknown>) {
  if(process.env.BASTILLA_EVOLUTION_ENABLED!=='true') return {ok:false,code:'EVOLUTION_NOT_ENABLED_ON_THIS_HOST'};
  return runEvolutionCycle(args);
}
