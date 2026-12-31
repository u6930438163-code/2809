/** Supervise only the app's own Node process. Never kill a foreign process.
 * A GitHub sync must first verify remote HEAD; the child then sends an IPC
 * request. Validate the exact candidate before restarting, not during checkout. */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
const cwd=process.cwd();
const git=(args,extraEnv={})=> {
  const r=spawnSync('git',['-c','core.hooksPath=/dev/null','-c','core.quotePath=false','-c','http.followRedirects=false',...args],{
    cwd,encoding:'utf8',timeout:15000,stdio:['ignore','pipe','ignore'],env:{...process.env,GIT_TERMINAL_PROMPT:'0',...extraEnv}
  });
  return r.status===0 ? r.stdout : null;
};
function gitTrim(args,extraEnv={}){ const out=git(args,extraEnv); return out===null?null:out.trim(); }
function gitAuthEnv(remoteUrl,token){
  const env={};
  if(remoteUrl&&token&&remoteUrl.startsWith('https://')){
    env.GIT_CONFIG_COUNT='1';
    env.GIT_CONFIG_KEY_0=`http.${remoteUrl}.extraHeader`;
    env.GIT_CONFIG_VALUE_0=`Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  }
  return env;
}
function isSafeBootPath(rel){
  if(!rel||rel.startsWith('/')||rel.includes('..')||/[\x00-\x1f]/.test(rel))return false;
  if(/(?:^|\/)(?:\.git|\.env(?:\..*)?|data|private|node_modules)(?:\/|$)/i.test(rel))return false;
  return true;
}
function recoverMissingFilesIfNoGit(){
  if(fs.existsSync(path.join(cwd,'.git'))||!fs.existsSync(path.join(cwd,'server.ts')))return;
  const repo=(process.env.GITHUB_REPO||'u6930438163-code/2809').trim();
  const branch=(repo.toLowerCase()==='u6930438163-code/2809'&&process.env.GITHUB_BRANCH?.trim()==='system-2810')?'main':(process.env.GITHUB_BRANCH?.trim()||'main');
  const remoteUrl=(process.env.BASTILLA_SUPERVISOR_REMOTE_URL||`https://github.com/${repo}.git`).trim();
  const token=(process.env.GITHUB_TOKEN||'').trim();
  if(!process.env.BASTILLA_SUPERVISOR_REMOTE_URL&&(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)||!/^[A-Za-z0-9._/-]+$/.test(branch)||branch.includes('..')))return;
  const auth=gitAuthEnv(remoteUrl,token);
  if(gitTrim(['init','-b',branch])===null)return;
  gitTrim(['config','user.name','SYSTEM 2810 AutoSync']);
  gitTrim(['config','user.email','sync@system2810.local']);
  gitTrim(['remote','add','origin',remoteUrl]);
  if(gitTrim(['fetch','--no-tags',remoteUrl,`refs/heads/${branch}:refs/remotes/origin/${branch}`],auth)===null)return;
  const upstream=gitTrim(['rev-parse','--verify',`refs/remotes/origin/${branch}`]);
  if(!upstream||!/^[a-f0-9]{40}$/.test(upstream))return;
  const rawList=git(['ls-tree','-r','-z','--name-only',upstream]);
  if(rawList===null)return;
  const missing=rawList.split('\0').filter(f=>isSafeBootPath(f)&&!fs.existsSync(path.resolve(cwd,f)));
  for(let i=0;i<missing.length;i+=100){
    git(['checkout',upstream,'--', ...missing.slice(i,i+100)]);
  }
  if(missing.length>0)console.log(`BASTILLA_BOOT_RECOVERED_MISSING_FILES=${missing.length}`);
  // Only anchor HEAD automatically when the workspace matches upstream cleanly;
  // otherwise let BastillaGitHubAutoSync merge/quarantine diffs safely.
  if(gitTrim(['read-tree',upstream])!==null&&gitTrim(['-c','core.fileMode=false','diff','--quiet',upstream])!==null){
    gitTrim(['update-ref',`refs/heads/${branch}`,upstream]);
    gitTrim(['symbolic-ref','HEAD',`refs/heads/${branch}`]);
  }else{
    try{fs.rmSync(path.join(cwd,'.git','index'),{force:true});}catch{}
  }
}
function revision(){
  const head=gitTrim(['rev-parse','--verify','HEAD']);
  return head && /^[a-f0-9]{40}$/.test(head) && gitTrim(['-c','core.fileMode=false','status','--porcelain','--untracked-files=no'])===''?head:null;
}
recoverMissingFilesIfNoGit();
let child=null, stopping=false, pending=false, restartSha=null;
let crashes=[];
function start(){
  const running=revision();
  child=spawn(process.execPath,['--import','tsx','server.ts'],{
    cwd,env:{...process.env,BASTILLA_RUNTIME_SUPERVISED:'1',BASTILLA_RUNNING_SHA:running||''},stdio:['inherit','inherit','inherit','ipc']
  });
  const launched=child;
  launched.on('message',message=>{
    if(stopping || pending || launched!==child || !message || message.type!=='bastilla-sync-applied') return;
    if(typeof message.sha!=='string' || !/^[a-f0-9]{40}$/.test(message.sha) || message.sha===running || revision()!==message.sha) return;
    pending=true;
    const candidate=message.sha;
    // Run the two project checks in the parent, while the old backend keeps
    // serving. A failed or concurrently changed candidate stays pending.
    void (async()=>{
      const check=(script)=>new Promise(resolve=>{
        const proc=spawn('npm',['run',script],{cwd,stdio:'inherit',env:{...process.env,GITHUB_AUTO_SYNC:'false',RELAY_ENABLED:'false',BASTILLA_BACKGROUND_ENABLED:'false'}});
        const timer=setTimeout(()=>proc.kill('SIGTERM'),120000);
        proc.once('error',()=>{clearTimeout(timer);resolve(false)});
        proc.once('exit',code=>{clearTimeout(timer);resolve(code===0)});
      });
      if(!await check('lint') || revision()!==candidate || !await check('build') || revision()!==candidate || !await check('test') || revision()!==candidate || child!==launched || stopping){
        pending=false;console.error('BASTILLA_RESTART_BLOCKED: validation failed or revision changed');return;
      }
      restartSha=candidate;
      console.log('BASTILLA_RESTART_VALIDATED '+candidate);
      launched.kill('SIGTERM');
      const timer=setTimeout(()=>{if(child===launched && launched.exitCode===null)launched.kill('SIGKILL')},8000);timer.unref();
    })();
  });
  launched.once('error',err=>{console.error('BASTILLA_RUNTIME_START_ERROR',err.message);process.exitCode=1;});
  launched.once('exit',(code,signal)=>{
    if(child!==launched)return;
    child=null;
    if(stopping){process.exit(code??0);}
    if(restartSha){restartSha=null;pending=false;crashes=[];start();return;}
    pending=false;
    const now=Date.now(); crashes=crashes.filter(t=>now-t<60000);crashes.push(now);
    if(crashes.length>3){console.error('BASTILLA_RUNTIME_RESTART_LIMIT',code,signal);process.exit(1);}
    setTimeout(()=>{if(!stopping)start();},1000);
  });
}
function stop(){
  if(stopping)return;stopping=true;
  if(!child)process.exit(0);
  const old=child;old.kill('SIGTERM');
  setTimeout(()=>{if(old.exitCode===null)old.kill('SIGKILL')},8000).unref();
}
process.once('SIGINT',stop);
process.once('SIGTERM',stop);
start();
