const allowed = new Set(['vllm:num_requests_running','vllm:num_requests_waiting','vllm:kv_cache_usage_perc','vllm:gpu_cache_usage_perc','vllm:generation_tokens_total','vllm:prompt_tokens_total','vllm:time_to_first_token_seconds_sum','vllm:time_to_first_token_seconds_count','vllm:e2e_request_latency_seconds_sum','vllm:e2e_request_latency_seconds_count']);
export function parseVllmTelemetry(body:string) {
 if(body.length>2_000_000) throw new Error('Metrics payload too large');
 const metrics:Record<string,{labels:string;value:number}[]>=Object.create(null);
 for(const line of body.split(/\r?\n/)){
  const match=/^([\w:]+)(\{.*\})?\s+([^\s]+)(?:\s+\d+)?\s*$/.exec(line);
  if(!match||!allowed.has(match[1])) continue;
  const value=Number(match[3]);
  if(!Number.isFinite(value)||value<0) continue;
  (metrics[match[1]]??=[]).push({labels:match[2]??'',value});
 }
 return {measuredAt:new Date().toISOString(),status:Object.keys(metrics).length?'AVAILABLE':'UNKNOWN',metrics};
}
