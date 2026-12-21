import {existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';

const remote = 'https://github.com/u6930438163-code/2809.git';
const ref = 'refs/remotes/origin/main';
const token = process.env.GITHUB_TOKEN;
if (!token || !/^[\w]+$/.test(token)) throw Error('Brak poprawnego GITHUB_TOKEN');
const env = {...process.env, GIT_TERMINAL_PROMPT:'0'};
delete env.GITHUB_TOKEN;
function git(...args) {
  const net = ['push','fetch'].includes(args[0]);
  const opts = {...env};
  if (net) {
    opts.GIT_CONFIG_COUNT = '1';
    opts.GIT_CONFIG_KEY_0 = 'http.' + remote + '.extraHeader';
    opts.GIT_CONFIG_VALUE_0 = 'Authorization: Basic ' + Buffer.from('x-access-token:'+token).toString('base64');
  }
  try {
    return execFileSync('git',['-c','core.hooksPath=/dev/null','-c','http.followRedirects=false',...args],
      {env:opts,stdio:'pipe',encoding:'utf8',timeout:45000}).trim();
  } catch { throw Error('Git: '+args[0]+' — sprawdź dostęp, sieć i konflikty'); }
}
function checkWorkspace(){
  const allowed = [remote, remote.slice(0,-4)];
  for (const marker of ['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-merge','rebase-apply','sequencer']) {
    if (existsSync(git('rev-parse','--git-path',marker))) throw Error('Trwa operacja Git: '+marker);
  }
  if(git('branch','--show-current')!=='main' || !allowed.includes(git('remote','get-url','origin')) ||
     !allowed.includes(git('remote','get-url','--push','origin')) || git('rev-parse','--show-prefix'))
    throw Error('Wymagany katalog główny 2809, main i origin HTTPS');
  if(git('status','--porcelain','--untracked-files=normal')) throw Error('Lokalne zmiany oczekują na commit');
}
function cycle(){
  checkWorkspace();
  git('fetch','--no-tags',remote,'refs/heads/main:'+ref);
  checkWorkspace();
  const local=git('rev-parse','HEAD'), upstream=git('rev-parse',ref);
  if(local===upstream) return console.log('2809 OK',local);
  const base=git('merge-base',local,upstream);
  if(base!==upstream){
    if(base===local) git('merge','--ff-only',upstream);
    else {
      git('merge-tree','--write-tree',local,upstream);
      git('-c','user.name=2809 Sync','-c','user.email=2809@localhost','merge','--no-edit',upstream);
    }
  }
  const head=git('rev-parse','HEAD');
  if(head!==upstream) git('push',remote,head+':refs/heads/main');
  console.log('2809 OK',head);
}
do {
  try {cycle()} catch(e) {
    console.error(e.message);
    if(process.argv.includes('--once')) process.exitCode=1;
  }
  if(process.argv.includes('--once')) break;
  await sleep(60000);
} while(true);
