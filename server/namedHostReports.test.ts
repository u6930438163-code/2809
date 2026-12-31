import test from 'node:test';
import assert from 'node:assert/strict';
import { namedReportIntent, collectNamedReports, renderNamedReports } from './namedHostReports';
test('report intent is scoped to recognized names in current question',()=>{
 assert.deepEqual(namedReportIntent('Raport ze statku Mitek_1'),['Mitek_1']);
 assert.deepEqual(namedReportIntent('Status ebon_hawk_28'),['ebon_hawk_28']);
 assert.deepEqual(namedReportIntent('Nie podawaj raportu Mitek_1'),[]);
 assert.deepEqual(namedReportIntent('Raport z https://169.254.169.254'),[]);
});
test('Mitek_1 report checks fixed endpoints and reports actual HTTP 401 without guessing telemetry',async()=>{
 const token='x'.repeat(48);let seen=0;
 const r=await collectNamedReports(['Mitek_1'],{env:{MITEK_1_REPORT_TOKEN:token},fetcher:async(url,init)=>{
   seen++;
   const u=String(url);assert.equal(init?.redirect,'error');
   const headers=new Headers(init?.headers);
   if(u.includes('workers.dev/api/')){assert.equal(headers.get('Authorization'),'Bearer '+token);return new Response('',{status:401});}
   assert.equal(headers.get('Authorization'),null);
   if(u.includes('/commits/'))return Response.json({sha:'abc',secret:token});
   if(u.includes('api.github.com'))return Response.json({full_name:'u6930438163-code/Mitek_1',default_branch:'main'});
   return new Response('OK');
 }});
 assert.equal(seen,4);const text=renderNamedReports(r);assert.match(text,/HTTP 401/);assert.match(text,/NO_VERIFIED_VM_TELEMETRY_ENDPOINT/);assert.doesNotMatch(text,new RegExp(token));assert.doesNotMatch(text,/GPU|ramTotal/);
});
test('no explicit Ebon Hawk endpoint and pinned SSH means no network or misleading local metrics',async()=>{
 let called=0;
 const r=await collectNamedReports(['ebon_hawk_28'],{env:{MCP_SERVER_URL:'https://system-2810.bastilla-u6930438163.workers.dev/mcp'},fetcher:async()=>{called++;throw Error()},sshRead:async()=>{called++;throw Error()}});
 assert.equal(called,0);assert.match(renderNamedReports(r),/SSH_TARGET_CREDENTIALS_OR_HOST_KEY_PIN_MISSING/);
});
test('authenticated MCP report initializes, lists and calls only host_inspect; wrong host is rejected',async()=>{
 const env={EBON_HAWK_28_MCP_URL:'https://ebon.example.test/mcp',EBON_HAWK_28_MCP_TOKEN:'x'.repeat(48)};
 for(const wrong of [false,true]){
  const calls:string[]=[];
  const r=await collectNamedReports(['ebon_hawk_28'],{env,fetcher:async(u,init)=>{
   assert.equal(String(u),env.EBON_HAWK_28_MCP_URL);assert.equal(init?.redirect,'error');const req=JSON.parse(String(init?.body));calls.push(req.method);
   if(req.method==='initialize')return Response.json({jsonrpc:'2.0',id:req.id,result:{protocolVersion:'2025-03-26'}});
   if(req.method==='notifications/initialized')return new Response(null,{status:202});
   if(req.method==='tools/list')return Response.json({result:{tools:[{name:'host_inspect'},{name:'dangerous'}]}});
   assert.equal(req.method,'tools/call');assert.equal(req.params.name,'host_inspect');
   return Response.json({result:{content:[{type:'text',text:JSON.stringify({ok:true,output:{hostname:wrong?'sandbox':'ebon-hawk-28',target:wrong?'LOCAL_SANDBOX':'EBON_HAWK_28_REMOTE',osName:'Debian GNU/Linux 13',kernel:'6.x',cpuCores:8,ramTotalMb:32768}})}]}});
  }});
  assert.deepEqual(calls,['initialize','notifications/initialized','tools/list','tools/call']);
  const result=r[0].observations.find(o=>o.source.includes('remote host_inspect'))!;assert.equal(result.ok,!wrong);if(wrong)assert.equal(result.data,undefined);
 }
});

test('Mitek_1 bearer status uses the real studio endpoint and extracts only bounded facts',async()=>{
 const token='t'.repeat(48),sha='a'.repeat(40);let verified=false;
 const result=await collectNamedReports(['Mitek_1'],{env:{MITEK_1_REPORT_TOKEN:token},fetcher:async(url,init)=>{
  const u=String(url),headers=new Headers(init?.headers);if(u.endsWith('/api/studio/status')){verified=true;assert.equal(headers.get('Authorization'),'Bearer '+token);return Response.json({worker:{source:'Cloudflare Workers',text:`Wersja wdrożona: ${sha}\nMagazyn KV: skonfigurowany\nVM i terminal: brak połączenia\n${token}`},github:{source:'GitHub API · Cloudflare',text:`main: ${sha}`}});}
  assert.equal(headers.get('Authorization'),null);return Response.json({sha});
 }});
 assert.equal(verified,true);const obs=result[0].observations.find(x=>x.source.includes('/api/studio/status'))!;assert.equal(obs.ok,true);assert.deepEqual(obs.data,{deployedSha:sha,mainSha:sha,versionsMatch:true,kvConfigured:true,vm:'NOT_CONNECTED'});assert.doesNotMatch(renderNamedReports(result),new RegExp(token));
});
