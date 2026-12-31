import { execFile } from 'node:child_process';
import { lstat, readFile, readlink } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';

const CLI='/usr/local/bin/bastillactl';
const SOCKET='/run/bastilla-command.sock';
const ACTIONS={
  'host.status':null,'package.status':'package','service.status':'unit',
  'package.index_update':null,'package.install':'package','package.upgrade':'package',
  'service.start':'unit','service.stop':'unit','service.restart':'unit','service.reload':'unit',
  'service.enable':'unit','service.disable':'unit',
} as const;
type Action=keyof typeof ACTIONS;
type Mode='read'|'plan'|'run';
const ID=/^[a-f0-9]{32}$/;
const PACKAGE=/^[a-z0-9][a-z0-9+.-]{0,80}(?::[a-z0-9-]{1,24})?$/;
const UNIT=/^[A-Za-z0-9][A-Za-z0-9_.@:-]{0,120}\.service$/;
const READ=new Set<Action>(['host.status','package.status','service.status']);
export const ADMIN_READ_ACTIONS=[...READ];
export const ADMIN_MUTATION_ACTIONS=(Object.keys(ACTIONS) as Action[]).filter(a=>!READ.has(a));
const fail=(code:string)=>({ok:false,code});
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const asAction=(v:unknown):v is Action=>typeof v==='string'&&Object.hasOwn(ACTIONS,v);

/** Root owner grants stay outside chat. Only an explicit latest operator message can request execution of an already granted ID. */
export function approvedAdminId(message:string):string|null {
  const match=message.trim().match(/^(?:wykonaj zatwierdzon[ąa] operacj[ęe] (?:administracyjn[ąa]|root)|execute approved admin operation)\s+([a-f0-9]{32})\s*$/i);
  return match&&ID.test(match[1])?match[1]:null;
}
export function adminInvocation(mode:Mode, raw:Record<string,unknown>, explicitId:string|null) {
  if(!asAction(raw.action)) return null;
  const action=raw.action;const param=ACTIONS[action];const mutation=!READ.has(action);
  if((mode==='read')===mutation) return null;
  const keys=['action',...(param?[param]:[]),...(mode==='run'?['requestId']:[])];
  if(Object.keys(raw).length!==keys.length||keys.some(k=>!Object.hasOwn(raw,k)))return null;
  if(param&&(typeof raw[param]!=='string'||!(param==='package'?PACKAGE:UNIT).test(raw[param] as string)))return null;
  if(mode==='run'&&(!explicitId||raw.requestId!==explicitId||!ID.test(explicitId)))return null;
  const id=mode==='run'?explicitId!:randomBytes(16).toString('hex');
  const argv=[mode==='plan'?'plan':'run',action,...(param?['--'+param,raw[param] as string]:[]),'--id',id];
  return {action,param,id,argv,mutation};
}

async function bridgeReadiness() {
  if(process.env.BASTILLA_ADMIN_BRIDGE_ENABLED!=='true')return 'ADMIN_BRIDGE_DISABLED';
  if(process.platform!=='linux'||process.getuid?.()===0||!process.getuid)return 'ADMIN_DEDICATED_ACCOUNT_REQUIRED';
  try {
    const [os,pid,passwd,cli,sock]=await Promise.all([readFile('/etc/os-release','utf8'),readlink('/proc/1/exe'),readFile('/etc/passwd','utf8'),lstat(CLI),lstat(SOCKET)]);
    const user=passwd.split('\n').find(line=>line.startsWith('bastilla-agent:'))?.split(':');
    if(!/^ID=["']?debian["']?$/m.test(os)||!/^VERSION_ID=["']?13["']?$/m.test(os)||!pid.endsWith('/systemd'))return 'ADMIN_REAL_DEBIAN_REQUIRED';
    if(!user||Number(user[2])!==process.getuid())return 'ADMIN_DEDICATED_ACCOUNT_REQUIRED';
    if(!cli.isFile()||cli.uid!==0||(cli.mode&0o022)!==0||!sock.isSocket()||sock.uid!==0||(sock.mode&0o007)!==0)return 'ADMIN_UNSAFE_LOCAL_BROKER';
    return null;
  }catch{return 'ADMIN_LOCAL_BROKER_UNAVAILABLE';}
}

type Runner=(argv:string[])=>Promise<unknown>;
const runFile=promisify(execFile);
async function runBroker(argv:string[]) {
  // Fixed executable and argument vector, never a shell. Python client checks SO_PEERCRED.
  try {
    const {stdout}=await runFile(CLI,argv,{encoding:'utf8',timeout:335000,maxBuffer:65536,env:{PATH:'/usr/sbin:/usr/bin:/sbin:/bin',LANG:'C.UTF-8',HOME:'/nonexistent'}});
    return JSON.parse(stdout);
  }catch(err){
    const e=err as {stdout?:unknown;killed?:boolean};
    if(e.killed) return fail('ADMIN_OUTCOME_UNCERTAIN_VERIFY_STATE');
    // CLI emits a JSON denial on a nonzero exit; do not leak raw stderr.
    try{return typeof e.stdout==='string'?JSON.parse(e.stdout):fail('ADMIN_LOCAL_BROKER_UNAVAILABLE');}catch{return fail('ADMIN_OUTCOME_UNCERTAIN_VERIFY_STATE');}
  }
}
function filterReply(v:unknown, i:NonNullable<ReturnType<typeof adminInvocation>>,mode:Mode) {
  if(!record(v)||typeof v.ok!=='boolean'||typeof v.code!=='string'||!/^[A-Z0-9_]{1,80}$/.test(v.code))return fail('ADMIN_INVALID_BROKER_REPLY');
  if(!v.ok)return {ok:false,code:v.code,requestId:i.id,executed:v.executed===true,ownerApprovalRequired:i.mutation,verifyState:i.mutation};
  if(v.request_id!==i.id||v.action!==i.action||v.dry_run!==(mode==='plan'))return fail('ADMIN_INVALID_BROKER_REPLY');
  const result={ok:true,code:v.code,requestId:i.id,action:i.action,arguments:i.param?{[i.param]:i.argv[3]}:{},executed:v.executed===true,stateVerified:v.state_verified===true,ownerApprovalRequired:i.mutation,auditSha256:typeof v.audit_sha256==='string'&&/^[a-f0-9]{64}$/.test(v.audit_sha256)?v.audit_sha256:null};
  // The trusted root broker returns only typed metadata (never raw process output).
  if(mode==='plan') {
    if(!record(v.plan)||v.executed!==false||v.plan.execution_performed!==false)return fail('ADMIN_INVALID_BROKER_REPLY');
    return {...result,plan:{argv:Array.isArray(v.plan.argv)?v.plan.argv.filter(x=>typeof x==='string').slice(0,20):[],simulation:record(v.plan.simulation)?v.plan.simulation:null},nextStep:'Owner grants the exact action and request ID on a trusted local root terminal; chat cannot grant it.'};
  }
  return {...result,data:record(v.data)?v.data:{},evidence:record(v.evidence)?v.evidence:null};
}

export async function executeAdminChat(mode:Mode,args:Record<string,unknown>,explicitId:string|null,deps:{readiness?:typeof bridgeReadiness;runner?:Runner}={}) {
  const invocation=adminInvocation(mode,args,explicitId);
  if(!invocation)return fail('ADMIN_INVALID_OR_NOT_APPROVED');
  const blocked=await (deps.readiness??bridgeReadiness)();
  if(blocked)return fail(blocked);
  return filterReply(await(deps.runner??runBroker)(invocation.argv),invocation,mode);
}
