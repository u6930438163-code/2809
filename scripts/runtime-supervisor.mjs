/** Supervise only the app's own Node process. Never kill a foreign process.
 * A GitHub sync must first verify remote HEAD; the child then sends an IPC
 * request. Validate the exact candidate before restarting, not during checkout. */
import { spawn, spawnSync } from 'node:child_process';
const cwd=process.cwd();
const git=(args)=> {
  const r=spawnSync('git',args,{cwd,encoding:'utf8',timeout:8000,stdio:['ignore','pipe','ignore']});
  return r.status===0 ? r.stdout.trim() : null;
};
function revision(){
  const head=git(['rev-parse','--verify','HEAD']);
  return head && /^[a-f0-9]{40}$/.test(head) && git(['status','--porcelain','--untracked-files=no'])===''?head:null;
}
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
