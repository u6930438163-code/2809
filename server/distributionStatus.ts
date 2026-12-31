import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import os from 'node:os';
const exec = promisify(execFile);
const UNIT = 'bastilla-autonomous.service';
const PACKAGE = 'bastilla-os-core';

// Fixed read-only probes. Never execute strings supplied by a model or client.
async function probe(binary:string, args:string[]):Promise<string|null> {
  try { const result=await exec(binary,args,{timeout:2000,maxBuffer:16384,env:{PATH:'/usr/bin:/bin',LANG:'C',LC_ALL:'C'},encoding:'utf8'}); return result.stdout.trim(); }
  catch { return null; }
}
function releaseValue(text:string,key:string):string|null {
  const match=text.match(new RegExp(`^${key}=(.*)$`,'m'));
  if(!match) return null;
  return match[1].replace(/^"|"$/g,'').slice(0,200);
}
export async function inspectDistribution() {
  const [release,pid1,cgroup,service,installed,virtualization]=await Promise.all([
    readFile('/etc/os-release','utf8').catch(()=>''),
    readFile('/proc/1/comm','utf8').catch(()=>''),
    readFile('/proc/1/cgroup','utf8').catch(()=>''),
    probe('/usr/bin/systemctl',['show',UNIT,'--no-pager','--property=LoadState,ActiveState,SubState']),
    probe('/usr/bin/dpkg-query',['-W','-f=${db:Status-Abbrev} ${Version}',PACKAGE]),
    probe('/usr/bin/systemd-detect-virt',[])
  ]);
  const properties=Object.fromEntries((service??'').split('\n').map(line=>line.split('=',2)).filter(pair=>pair.length===2));
  const packageVersion=installed?.startsWith('ii ') ? installed.slice(3).trim().slice(0,80) : null;
  const osId=releaseValue(release,'ID'); const osVersion=releaseValue(release,'VERSION_ID');
  const systemdPid1=pid1.trim()==='systemd';
  return {
    ok:true, checkedAt:new Date().toISOString(), scope:'current application host only',
    os:{id:osId,version:osVersion,prettyName:releaseValue(release,'PRETTY_NAME'),kernel:os.release(),architecture:os.arch()},
    resources:{logicalCpu:os.availableParallelism(),memoryBytes:os.totalmem()},
    runtime:{systemdPid1,virtualization:virtualization||null,containerHint:/docker|kubepods|containerd|lxc/.test(cgroup)||!systemdPid1},
    distribution:{package:PACKAGE,installedVersion:packageVersion,installed:packageVersion!==null,
      daemon:{unit:UNIT,load:properties.LoadState??'unknown',active:properties.ActiveState??'unknown',sub:properties.SubState??'unknown',verifiedRunning:systemdPid1&&properties.LoadState==='loaded'&&properties.ActiveState==='active'&&properties.SubState==='running'}},
    independentHostVerified:false, ownerRootVerified:false, note:'Local observation only; neither a bootable image, deployment, independent hosting nor owner privileges are proven by this response.'
  };
}
