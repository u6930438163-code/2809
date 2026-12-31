import { collectNamedReports, namedReportIntent, renderNamedReports } from './namedHostReports';
import { execSshCommand } from './infra';
import { loadServerConfig, sanitizeOutput } from './config';
import type { ExecutionDetail } from '../src/lib/types';

export async function namedReportTurn(question:string) {
  const targets=namedReportIntent(question);
  if(!targets.length)return null;
  const started=Date.now();
  const results=await collectNamedReports(targets,{sshRead:execSshCommand});
  const cfg=loadServerConfig();
  const executionDetails:ExecutionDetail[]=results.flatMap(report=>report.observations.map(o=>({
    tool:'named_host_report',command:o.source,hostId:report.name,exitCode:o.ok?0:1,durationMs:o.durationMs??0,output:sanitizeOutput(JSON.stringify(o),cfg).slice(0,2000),
  })));
  return {content:sanitizeOutput(renderNamedReports(results),cfg),provider:'Bastilla Verified Report · bez inferencji',modelId:'none',requestedAgent:'Bastilla Mitek · raport hosta',fallbackUsed:false,fallbackReason:null,needsContinuation:false,exclusiveEngine:false,latencyMs:Date.now()-started,executionDetails};
}
