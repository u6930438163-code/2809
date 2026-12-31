import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function until(fn:()=>boolean,timeout=12000){const t=Date.now();while(!fn()){if(Date.now()-t>timeout)throw Error('timeout waiting for supervised fixture');await wait(50);}}
test('supervisor restarts its own child only after validated new local revision',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'bastilla-supervisor-test-'));
  const git=(...args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  let child:ReturnType<typeof spawn>|undefined;
  try{
    fs.copyFileSync(path.resolve('scripts/runtime-supervisor.mjs'),path.join(root,'supervisor.mjs'));
    fs.symlinkSync(path.resolve('node_modules'),path.join(root,'node_modules'),'dir');
    fs.writeFileSync(path.join(root,'.gitignore'),'node_modules\nready.json\nreload\n');
    fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({type:'module',scripts:{lint:'node -e "process.exit(0)"',build:'node -e "process.exit(0)"',test:'node -e "process.exit(0)"'}}));
    fs.writeFileSync(path.join(root,'server.ts'),`
      import fs from 'node:fs'; import {execFileSync} from 'node:child_process';
      fs.writeFileSync('ready.json',JSON.stringify({pid:process.pid,sha:process.env.BASTILLA_RUNNING_SHA}));
      setInterval(()=>{if(fs.existsSync('reload')){fs.unlinkSync('reload');const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();process.send?.({type:'bastilla-sync-applied',sha});}},50);
      process.once('SIGTERM',()=>process.exit(0));
    `);
    git('init','-b','main');git('config','user.name','fixture');git('config','user.email','fixture@example.test');git('add','.');git('commit','-m','initial');
    const before=git('rev-parse','HEAD'); child=spawn(process.execPath,['supervisor.mjs'],{cwd:root,stdio:'ignore'});
    const ready=()=>{try{return JSON.parse(fs.readFileSync(path.join(root,'ready.json'),'utf8'))}catch{return {}}};
    await until(()=>ready().sha===before);const oldPid=ready().pid;
    fs.writeFileSync(path.join(root,'changed.txt'),'new revision');git('add','changed.txt');git('commit','-m','new revision');const after=git('rev-parse','HEAD');
    fs.writeFileSync(path.join(root,'reload'),'trigger');
    await until(()=>ready().sha===after);
    assert.notEqual(ready().pid,oldPid);assert.equal(ready().sha,after);
  }finally{if(child&&child.exitCode===null){child.kill('SIGTERM');await Promise.race([new Promise<void>(r=>child!.once('exit',()=>r())),wait(9000)]);if(child.exitCode===null)child.kill('SIGKILL');}fs.rmSync(root,{recursive:true,force:true});}
});

test('supervisor preserves running backend when pre-restart tests fail',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'bastilla-supervisor-fail-'));
  const git=(...args:string[])=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  let child:ReturnType<typeof spawn>|undefined;
  try{
    fs.copyFileSync(path.resolve('scripts/runtime-supervisor.mjs'),path.join(root,'supervisor.mjs'));
    fs.symlinkSync(path.resolve('node_modules'),path.join(root,'node_modules'),'dir');
    fs.writeFileSync(path.join(root,'.gitignore'),'node_modules\nready.json\nreload\n');
    fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({type:'module',scripts:{lint:'node -e "process.exit(0)"',build:'node -e "process.exit(0)"',test:'node -e "process.exit(1)"'}}));
    fs.writeFileSync(path.join(root,'server.ts'),`
      import fs from 'node:fs'; import {execFileSync} from 'node:child_process';
      fs.writeFileSync('ready.json',JSON.stringify({pid:process.pid,sha:process.env.BASTILLA_RUNNING_SHA}));
      setInterval(()=>{if(fs.existsSync('reload')){fs.unlinkSync('reload');const sha=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();process.send?.({type:'bastilla-sync-applied',sha});}},50);
      process.once('SIGTERM',()=>process.exit(0));
    `);
    git('init','-b','main');git('config','user.name','fixture');git('config','user.email','fixture@example.test');git('add','.');git('commit','-m','initial');
    const before=git('rev-parse','HEAD'); child=spawn(process.execPath,['supervisor.mjs'],{cwd:root,stdio:'ignore'});
    const ready=()=>{try{return JSON.parse(fs.readFileSync(path.join(root,'ready.json'),'utf8'))}catch{return {}}};
    await until(()=>ready().sha===before);const oldPid=ready().pid;
    fs.writeFileSync(path.join(root,'changed.txt'),'broken revision');git('add','changed.txt');git('commit','-m','broken revision');
    fs.writeFileSync(path.join(root,'reload'),'trigger');
    await wait(1200);
    assert.equal(ready().pid,oldPid);
    assert.equal(ready().sha,before);
  }finally{if(child&&child.exitCode===null){child.kill('SIGTERM');await Promise.race([new Promise<void>(r=>child!.once('exit',()=>r())),wait(9000)]);if(child.exitCode===null)child.kill('SIGKILL');}fs.rmSync(root,{recursive:true,force:true});}
});

test('supervisor recovers missing tracked files on cold boot without overwriting existing local files',async()=>{
  const fx=fs.mkdtempSync(path.join(os.tmpdir(),'bastilla-supervisor-recover-'));
  const bare=path.join(fx,'bare.git'), seed=path.join(fx,'seed'), ws=path.join(fx,'ws');
  const git=(dir:string,...args:string[])=>execFileSync('git',args,{cwd:dir,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  let child:ReturnType<typeof spawn>|undefined;
  try{
    fs.mkdirSync(bare);fs.mkdirSync(seed);fs.mkdirSync(path.join(ws,'server'),{recursive:true});
    git(bare,'init','--bare','-b','main');
    git(seed,'init','-b','main');git(seed,'config','user.name','f');git(seed,'config','user.email','f@e.test');
    fs.mkdirSync(path.join(seed,'server'));
    fs.writeFileSync(path.join(seed,'server','missingMod.ts'),'export const ok = true;\n');
    fs.writeFileSync(path.join(seed,'server.ts'),`import { ok } from './server/missingMod';\nimport fs from 'node:fs';\nfs.writeFileSync('booted.json', JSON.stringify({ ok, sha: process.env.BASTILLA_RUNNING_SHA || '' }));\nprocess.once('SIGTERM',()=>process.exit(0));\n`);
    git(seed,'add','.');git(seed,'commit','-m','seed');git(seed,'remote','add','origin',bare);git(seed,'push','origin','main');
    const upstream=git(seed,'rev-parse','HEAD');
    // Simulate container hibernation: .git and server/missingMod.ts dropped, existing server.ts kept intact
    fs.copyFileSync(path.resolve('scripts/runtime-supervisor.mjs'),path.join(ws,'supervisor.mjs'));
    fs.symlinkSync(path.resolve('node_modules'),path.join(ws,'node_modules'),'dir');
    fs.writeFileSync(path.join(ws,'server.ts'),`import { ok } from './server/missingMod';\nimport fs from 'node:fs';\nfs.writeFileSync('booted.json', JSON.stringify({ ok, localPreserved: true, sha: process.env.BASTILLA_RUNNING_SHA || '' }));\nprocess.once('SIGTERM',()=>process.exit(0));\n`);
    child=spawn(process.execPath,['supervisor.mjs'],{cwd:ws,stdio:'ignore',env:{...process.env,BASTILLA_SUPERVISOR_REMOTE_URL:bare}});
    const booted=()=>{try{return JSON.parse(fs.readFileSync(path.join(ws,'booted.json'),'utf8'))}catch{return {}}};
    await until(()=>booted().ok===true);
    assert.equal(booted().localPreserved,true);
    assert.equal(fs.readFileSync(path.join(ws,'server','missingMod.ts'),'utf8'),'export const ok = true;\n');
    assert.equal(booted().sha,''); // local server.ts differed -> left uncommitted for safe sync
    assert.ok(upstream.length===40);
  }finally{if(child&&child.exitCode===null){child.kill('SIGTERM');await Promise.race([new Promise<void>(r=>child!.once('exit',()=>r())),wait(9000)]);if(child.exitCode===null)child.kill('SIGKILL');}fs.rmSync(fx,{recursive:true,force:true});}
});
