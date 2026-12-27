import { collectSphereTelemetry } from './ars360Telemetry';
import { collectGpuTelemetry } from './ars360GpuTelemetry';
import { parseVllmTelemetry } from './ars360VllmTelemetry';
export async function collectGlobalSphereTelemetry(vllmMetricsBody?:string) {
 const [host,gpu]=await Promise.allSettled([collectSphereTelemetry(),collectGpuTelemetry()]);
 let vllm:ReturnType<typeof parseVllmTelemetry>|null=null;
 if(typeof vllmMetricsBody==='string') {
  try {vllm=parseVllmTelemetry(vllmMetricsBody);} catch {/* invalid input remains unknown */}
 }
 const h=host.status==='fulfilled'?host.value:null;
 const g=gpu.status==='fulfilled'?gpu.value:null;
 const criteria=[
  {id:'cpu',observed:h?.cpu.utilizationPercent!=null},
  {id:'ram',observed:h!=null&&h.memory.totalBytes>0},
  {id:'disk',observed:h?.disk!=null},
  {id:'gpu',observed:g?.devices.some(d=>d.utilizationPercent!=null&&d.memoryTotalMiB!=null)??false},
  {id:'vllm',observed:vllm?.status==='AVAILABLE'}
 ];
 return {measuredAt:new Date().toISOString(),host:h,gpu:g,vllm,criteria,
  observationCoveragePercent:100*criteria.filter(c=>c.observed).length/criteria.length,
  optimizationPercent:null};
}
