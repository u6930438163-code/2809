import os from 'node:os';
import { statfs } from 'node:fs/promises';
export async function collectSphereTelemetry(directory=process.cwd()) {
 const start=os.cpus();
 const memory={totalBytes:os.totalmem(),freeBytes:os.freemem(),processRssBytes:process.memoryUsage().rss};
 let disk:{totalBytes:number;availableBytes:number}|null=null;
 try { const s=await statfs(directory); disk={totalBytes:s.blocks*s.bsize,availableBytes:s.bavail*s.bsize}; } catch { /* unknown */ }
 await new Promise<void>(resolve=>setTimeout(resolve,250));
 const end=os.cpus();
 const sum=(cpus:ReturnType<typeof os.cpus>)=>cpus.reduce((a,c)=>({idle:a.idle+c.times.idle,total:a.total+Object.values(c.times).reduce((x,y)=>x+y,0)}),{idle:0,total:0});
 const a=sum(start),b=sum(end),delta=b.total-a.total;
 const utilizationPercent=start.length===end.length&&delta>0?100*(1-(b.idle-a.idle)/delta):null;
 return {measuredAt:new Date().toISOString(),scope:'node-host-visible',cpu:{logicalCores:end.length,utilizationPercent},memory,disk,gpu:null,vllm:null};
}
