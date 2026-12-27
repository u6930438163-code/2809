import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import { redactConfiguredSecrets } from './providerRouter.ts';

const exec = promisify(execFile);
export const LINUX_COMMANDS = ['uname', 'uptime', 'memory', 'whoami', 'ifconfig', 'ip_addr'] as const;
export type LinuxCommand = typeof LINUX_COMMANDS[number];
export interface LinuxTerminalResult {
  ok: boolean;
  requested: LinuxCommand;
  command: string;
  account: string | null;
  uid: number | null;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  source: 'actual local Linux host';
  note?: string;
}
const ENV = { PATH: '/usr/bin:/usr/sbin:/bin:/sbin', LANG: 'C', LC_ALL: 'C', HOME: '/nonexistent' };
const options = { env: ENV, cwd: '/tmp', timeout: 2500, maxBuffer: 16_384, killSignal: 'SIGKILL' as const };
const fixed: Record<LinuxCommand, { paths: string[]; argv: string[]; display: string }> = {
  uname: {paths:['/usr/bin/uname'],argv:['-srm'],display:'uname -srm'},
  uptime: {paths:['/usr/bin/uptime'],argv:['-p'],display:'uptime -p'},
  memory: {paths:['/usr/bin/free'],argv:['-b'],display:'free -b'},
  whoami: {paths:['/usr/bin/id'],argv:['-un'],display:'id -un'},
  ifconfig: {paths:['/usr/sbin/ifconfig','/sbin/ifconfig'],argv:['-a'],display:'ifconfig -a'},
  ip_addr: {paths:['/usr/sbin/ip','/sbin/ip','/usr/bin/ip'],argv:['-brief','addr','show'],display:'ip -brief addr show'},
};
async function executable(paths:string[]):Promise<string|null>{
  for(const p of paths){try{await access(p,constants.X_OK);return p;}catch{}}
  return null;
}
export function parseDirectLinuxCommand(text:string):LinuxCommand|null {
  const match=text.trim().toLowerCase().match(/^(?:(?:wykonaj|uruchom|run)\s+)?(?:terminal\s+)?(ifconfig(?:\s+-a)?|ip(?:\s+-brief)?\s+addr(?:\s+show)?|whoami|id\s+-un|uname(?:\s+-srm)?|uptime(?:\s+-p)?|free(?:\s+-b)?)$/);
  if(!match)return null;
  const command=match[1].split(/\s+/)[0];
  return command==='ip'?'ip_addr':command==='id'?'whoami':command==='free'?'memory':command as LinuxCommand;
}
async function identity(){
  if(process.platform!=='linux'||typeof process.getuid!=='function')throw new Error('Linux required');
  const current=os.userInfo(), configured=process.env.MCP_LINUX_USER?.trim();
  if(configured&&!/^[a-z_][a-z0-9_-]{0,31}$/.test(configured))throw new Error('Invalid MCP_LINUX_USER');
  if(current.uid!==0){
    if(configured&&configured!==current.username)throw new Error('MCP_LINUX_USER does not match the non-root service account');
    return {account:current.username,uid:current.uid,wrap:(binary:string,argv:string[])=>({binary,argv})};
  }
  if(!configured||configured==='root')throw new Error('Root service: set MCP_LINUX_USER to an existing non-root Linux account');
  const uid=Number((await exec('/usr/bin/id',['-u',configured],options)).stdout.trim());
  const gid=Number((await exec('/usr/bin/id',['-g',configured],options)).stdout.trim());
  if(!Number.isSafeInteger(uid)||uid<1||!Number.isSafeInteger(gid)||gid<1)throw new Error('Non-root UID/GID required');
  if(!(await executable(['/usr/bin/setpriv'])))throw new Error('setpriv unavailable; refusing root execution');
  return {account:configured,uid,wrap:(binary:string,argv:string[])=>({binary:'/usr/bin/setpriv',argv:['--reuid',String(uid),'--regid',String(gid),'--clear-groups','--inh-caps=-all','--ambient-caps=-all','--bounding-set=-all','--no-new-privs','--',binary,...argv]})};
}

export async function runLinuxDiagnostic(requested:LinuxCommand):Promise<LinuxTerminalResult>{
  if(!LINUX_COMMANDS.includes(requested))throw new Error('Unknown Linux diagnostic');
  let spec=fixed[requested];
  const base:LinuxTerminalResult={ok:false,requested,command:spec.display,account:null,uid:null,stdout:'',stderr:'',exitCode:null,source:'actual local Linux host'};
  let user:Awaited<ReturnType<typeof identity>>;
  try{user=await identity();base.account=user.account;base.uid=user.uid;}catch{
    return {...base,stderr:process.platform!=='linux'?'Linux host unavailable':'Non-root account unavailable or incorrectly configured; check MCP_LINUX_USER.'};
  }
  let binary=await executable(spec.paths);
  if(!binary&&requested==='ifconfig'){
    spec=fixed.ip_addr;binary=await executable(spec.paths);
    if(binary){base.command=spec.display;base.note='ifconfig (net-tools) is not installed; executed ip -brief addr show instead.';}
  }
  if(!binary)return {...base,stderr:'Requested diagnostic executable is not installed.'};
  const command=user.wrap(binary,spec.argv);
  try{
    const result=await exec(command.binary,command.argv,options);
    return {...base,ok:true,exitCode:0,stdout:redactConfiguredSecrets(result.stdout),stderr:redactConfiguredSecrets(result.stderr)};
  }catch(e){
    const err=e as {code?:unknown;stdout?:unknown;stderr?:unknown;killed?:boolean};
    return {...base,exitCode:typeof err.code==='number'?err.code:null,
      stdout:typeof err.stdout==='string'?redactConfiguredSecrets(err.stdout).slice(0,16384):'',
      stderr:typeof err.stderr==='string'&&err.stderr.trim()?redactConfiguredSecrets(err.stderr).slice(0,4096):err.killed?'Diagnostic timed out or exceeded output limit.':'Diagnostic process failed.'};
  }
}
