import { executeSubagentToolCall } from './subagentBridge';
import { executeAdminChat, ADMIN_MUTATION_ACTIONS } from './adminChatBridge';
import type { ExecutionDetail } from '../src/lib/types';

// SVL-style explicit commands. Never execute commands extracted from model replies.
import { isFixedSvlDiagnostic } from './diagnosticCatalog';
export { isFixedSvlDiagnostic } from './diagnosticCatalog';
const adminActions=new Set<string>(ADMIN_MUTATION_ACTIONS);
function adminArgs(action:string, target?:string) {
  if(!adminActions.has(action))return null;
  if(action==='package.index_update')return target===undefined?{action}:null;
  if(!target)return null;
  if(action.startsWith('package.'))return /^[a-z0-9][a-z0-9-]{0,80}$/.test(target)?{action,package:target}:null;
  return /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,120}\.service$/.test(target)?{action,unit:target}:null;
}
type Plan={kind:'admin';mode:'plan'|'run';args:Record<string,unknown>;approvalId:string|null};
type Tool={kind:'tool';name:string;args:Record<string,unknown>};
type Parsed=Plan|Tool|{kind:'help'}|{kind:'invalid';code:string};
export function parseSvlCommand(message:string):Parsed|null {
  const text=message.trim();
  if(!/^\/(?:\s*exec|propose|approve|status|tools|help|reject|proposals)(?:\s|$)/i.test(text)&&!/^![A-Za-z]/.test(text))return null;
  if(text.length>512||/[\r\n]/.test(text))return {kind:'invalid',code:'COMMAND_SINGLE_LINE_REQUIRED'};
  if(/^\/(?:tools|help)$/i.test(text))return {kind:'help'};
  if(/^\/status$/i.test(text))return {kind:'tool',name:'host_inspect',args:{}};
  const command=text.match(/^(?:\/\s*exec\s+|!)(.+)$/i);
  if(command){
    const fixed=command[1].trim();
    return isFixedSvlDiagnostic(fixed)?{kind:'tool',name:'exec_diagnostic_command',args:{command:fixed}}:{kind:'invalid',code:'DIAGNOSTIC_NOT_ALLOWLISTED'};
  }
  const plan=text.match(/^\/propose\s+([a-z.]+)(?:\s+(\S+))?$/i);
  if(plan){const args=adminArgs(plan[1],plan[2]);return args?{kind:'admin',mode:'plan',args,approvalId:null}:{kind:'invalid',code:'ADMIN_ACTION_NOT_SUPPORTED'};}
  const execute=text.match(/^\/approve\s+([a-f0-9]{32})\s+([a-z.]+)(?:\s+(\S+))?$/);
  if(execute){const args=adminArgs(execute[2],execute[3]);return args?{kind:'admin',mode:'run',args:{...args,requestId:execute[1]},approvalId:execute[1]}:{kind:'invalid',code:'ADMIN_ACTION_NOT_SUPPORTED'};}
  // Root approvals cannot be granted, listed or revoked by an unprivileged chat.
  return {kind:'invalid',code:'INVALID_OR_ROOT_TERMINAL_REQUIRED'};
}
const helpText='Polecenia SVL: /status, /tools, /exec uptime (także !uptime), /exec uname -r, /exec free -h, /exec df -h, /propose package.install jq, /approve ID package.install jq. /propose przygotowuje plan; /approve uruchamia tylko po osobnej, jednorazowej zgodzie właściciela udzielonej lokalnie. Brak dowolnej powłoki z czatu. Pełny terminal pozostaje osobnym, autoryzowanym widokiem.';
export async function executeSvlCommand(parsed:Parsed,deps:{tool?:typeof executeSubagentToolCall;admin?:typeof executeAdminChat}={}) {
  const started=Date.now();const details:ExecutionDetail[]=[];
  let content:string;
  if(parsed.kind==='help')content=helpText;
  else if(parsed.kind==='invalid')content='Polecenie nie zostało wykonane. '+parsed.code+'\n'+helpText;
  else if(parsed.kind==='tool'){
    try{
      const {output,detail}=await(deps.tool??executeSubagentToolCall)(parsed.name,parsed.args);
      details.push(detail);
      content='Rzeczywisty wynik narzędzia '+detail.tool+' · host: '+detail.hostId+' · exit: '+detail.exitCode+'\n'+JSON.stringify(output,null,2).slice(0,6000);
    }catch{content='Narzędzie nie zwróciło wyniku. Nie potwierdzono wykonania.';}
  }else{
    try{
      const result=await(deps.admin??executeAdminChat)(parsed.mode,parsed.args,parsed.approvalId);
      details.push({tool:parsed.mode==='plan'?'plus_admin_plan':'plus_admin_execute',command:String(parsed.args.action),hostId:'debian-local-broker',exitCode:result.ok?0:1,durationMs:Date.now()-started,output:JSON.stringify(result).slice(0,2000)});
      content=(parsed.mode==='plan'?'Wynik planu (nie wykonano mutacji).':'Wynik lokalnego brokera; po mutacji zweryfikuj stan.')+'\n'+JSON.stringify(result,null,2).slice(0,6000);
    }catch{content='Nie potwierdzono wyniku brokera. Nie ponawiaj automatycznie operacji.';}
  }
  return {content,provider:'Bastilla Command Engine · bez inferencji',modelId:'none',requestedAgent:'Bastilla Mitek · SVL Command Engine',
    fallbackUsed:false,fallbackReason:null,needsContinuation:false,exclusiveEngine:false,latencyMs:Date.now()-started,executionDetails:details};
}
