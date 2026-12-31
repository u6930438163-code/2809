import { runAgentChatTurn } from './ai';
import { namedReportTurn } from './namedReportTurn';
type Input={origin:'operator'|'private-relay';question:string;message:string;history:Array<{role:'user'|'assistant';content:string}>;preferPrimary?:boolean;operatorRequestId?:string};
// Like the installed SVL_System BastillaOS session route, save the request at
// the server boundary, then dispatch centrally. A text relay is not an operator
// session. Nothing in model output or supplied history authorizes host tools.
export async function dispatchBastillaChat(input:Input,deps:{report?:typeof namedReportTurn;model?:typeof runAgentChatTurn}={}){
 const report=await (deps.report??namedReportTurn)(input.question);
 if(report)return report;
 const operator=input.origin==='operator';
 return (deps.model??runAgentChatTurn)({message:input.message,history:input.history,preferPrimary:input.preferPrimary,allowTools:operator,operatorChat:operator,operatorRequestId:operator?input.operatorRequestId:undefined});
}
