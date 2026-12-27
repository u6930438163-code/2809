import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run=promisify(execFile);
export async function collectGpuTelemetry() {
 try {
  const {stdout}=await run('nvidia-smi',['--query-gpu=index,memory.total,memory.used,utilization.gpu,temperature.gpu','--format=csv,noheader,nounits'],{timeout:3000,maxBuffer:65536,encoding:'utf8',windowsHide:true});
  const parse=(s:string)=>{const v=Number(s.trim());return s.trim()&&Number.isFinite(v)&&v>=0?v:null};
  const devices=stdout.trim().split(/\r?\n/).filter(Boolean).map(line=>{
   const [index,total,used,utilization,temperature]=line.split(',').map(parse);
   return {index:index??null,memoryTotalMiB:total??null,memoryUsedMiB:used??null,utilizationPercent:utilization??null,temperatureC:temperature??null};
  });
  return {measuredAt:new Date().toISOString(),status:devices.length?'AVAILABLE':'UNKNOWN',devices};
 } catch {return {measuredAt:new Date().toISOString(),status:'UNKNOWN',devices:[]};}
}
