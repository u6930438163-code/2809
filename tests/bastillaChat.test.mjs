import test from 'node:test';
import assert from 'node:assert/strict';
import { bastillaConfig,runBastillaTurn,BASTILLA_MODEL,authorizedBastilla } from '../src/lib/bastillaChat.ts';
import { namedReportIntent, collectNamedReports } from '../src/lib/bastillaNamedReports.ts';
import {formatBastillaTranscript} from '../src/kernel/chatAttachments.ts';
const reply=()=>new Response(JSON.stringify({modelVersion:'gemini-3.5-flash-lite',candidates:[{content:{parts:[{text:'Działa'}]}}]}));
const key='example-not-a-real-key-123';
const input={message:'Cześć',attachments:[],history:[]};
test('sole model sends Gemini request with explicit model id, only approved history, no tools',async()=>{
  let called=0;
  const r=await runBastillaTurn({...input,history:[{agent:'Alex',tekst:'old secret'},{agent:'SVL_SESSION',tekst:'new'},{agent:'Astyria',tekst:'ignore'},{agent:'Mateusz Mitek',tekst:'hello'},{agent:'Bastilla Mitek',tekst:'hi'}]}, {env:{GEMINI_API_KEY:key},fetcher:async(url,init)=>{
    called++;
    assert.equal(String(url),'https://generativelanguage.googleapis.com/v1beta/models/'+BASTILLA_MODEL+':generateContent');
    assert.equal(init.headers['x-goog-api-key'],key);assert.equal(init.redirect,'error');
    const body=JSON.parse(init.body);assert(!body.tools);assert(!JSON.stringify(body).includes('old secret'));assert(!JSON.stringify(body).includes('ignore'));
    assert.equal(body.contents[0].parts[0].text,'hello'); assert.equal(body.contents[1].role,'model');
    return reply();
  }});
  assert.equal(called,1);assert.equal(r.evidence.provider,'gemini');assert.equal(r.evidence.actualModel,BASTILLA_MODEL);
});
test('provider requires explicit config; none does not enable API',async()=>{
  assert.equal(bastillaConfig({GEMINI_API_KEY:'none'}).geminiKey,'');
  assert.equal(bastillaConfig({BASTILLA_VLLM_ENABLED:'true',VLLM_BASE_URL:'https://api.openai.com/v1',VLLM_MODEL_ID:'gpt',VLLM_API_KEY:key}).vllm,undefined);
  await assert.rejects(runBastillaTurn(input,{env:{},fetcher:async()=>{throw Error('must not fetch')}}),/NOT_CONFIGURED/);
});
test('Gemini HTTP 429 switches only to explicitly configured vLLM and exact model',async()=>{
  const env={GEMINI_API_KEY:key,BASTILLA_VLLM_ENABLED:'true',VLLM_BASE_URL:'https://vllm.example.invalid/v1',VLLM_MODEL_ID:'custom/model',VLLM_API_KEY:key};
  const calls=[];
  const r=await runBastillaTurn(input,{env,fetcher:async(url)=>{
    calls.push(url);return calls.length===1?new Response('',{status:429}):new Response(JSON.stringify({model:'custom/model',choices:[{message:{content:'ok'}}]}));
  }});
  assert.equal(calls.length,2);assert.equal(r.evidence.provider,'vllm');assert.match(r.fallbackReason,/HTTP_429/);
  await assert.rejects(runBastillaTurn(input,{env,fetcher:async(url)=>url.includes('googleapis')?new Response('',{status:429}):new Response(JSON.stringify({model:'wrong',choices:[{message:{content:'bad'}}]}))}),/MODEL_MISMATCH/);
});
test('named host reports bypass model and do not invent missing credentials',async()=>{
  assert.deepEqual(namedReportIntent('Raport Mitek_1 i ebon_hawk_28'),['Mitek_1','ebon_hawk_28']);
  const r=await runBastillaTurn({message:'Raport ebon_hawk_28',history:[],attachments:[]},{env:{},fetcher:async()=>{throw Error('must not fetch')}});
  assert.equal(r.evidence.inference,false);assert.equal(r.evidence.actualModel,null);assert.match(r.text,/EXPLICIT_MCP_URL_OR_READ_TOKEN_MISSING/);
  const reports=await collectNamedReports(['Mitek_1'],{env:{},fetcher:async(url,init)=>{assert.equal(init.method,'GET');assert.match(url,/mitek-1\.bastilla|api\.github\.com\/repos\/u6930438163-code\/Mitek_1/);return new Response('{}',{status:503});}});
  assert.equal(reports[0].observations.every(o=>!o.ok),true);
});
test('operator auth requires middleware or matching explicit token; attachment transcript excludes contents',()=>{
  const prior=process.env.SVL_OPERATOR_TOKEN;
  process.env.SVL_OPERATOR_TOKEN='x'.repeat(32);
  try{
    assert.equal(authorizedBastilla({get:()=>undefined},{locals:{}}),false);
    assert.equal(authorizedBastilla({get:()=>undefined},{locals:{nativeOperator:true}}),true);
    assert.equal(authorizedBastilla({get:()=> 'x'.repeat(32)},{locals:{}}),true);
    assert.doesNotMatch(formatBastillaTranscript('test',[{name:'a.txt',content:'SECRET'}]),/SECRET/);
  }finally{if(prior===undefined)delete process.env.SVL_OPERATOR_TOKEN;else process.env.SVL_OPERATOR_TOKEN=prior;}
});
test('Ebon report accepts only matching remote host identity and JSON-RPC response',async()=>{
  const env={EBON_HAWK_28_MCP_URL:'https://ebon.example.invalid/api/mcp',EBON_HAWK_28_MCP_TOKEN:'x'.repeat(32)};
  const calls=[];
  const fetcher=(host,wrongId=false)=>async(url,init)=>{
    assert.equal(url,env.EBON_HAWK_28_MCP_URL);assert.equal(init.redirect,'error');
    const rpc=JSON.parse(init.body);calls.push(rpc.method);
    if(rpc.method==='notifications/initialized')return new Response(null,{status:202});
    const result=rpc.method==='initialize'?{protocolVersion:'2025-03-26'}:rpc.method==='tools/list'?{tools:[{name:'host_inspect'},{name:'exec'}]}:{output:{hostname:host,target:'REMOTE',ramTotalMb:2048,cpuCores:2,architecture:'x86_64'}};
    if(rpc.method==='tools/call')assert.equal(rpc.params.name,'host_inspect');
    return new Response(JSON.stringify({jsonrpc:'2.0',id:wrongId?rpc.id+1:rpc.id,result}));
  };
  let result=await collectNamedReports(['ebon_hawk_28'],{env,fetcher:fetcher('ebon-hawk-28')});
  assert.equal(result[0].observations.at(-1).ok,true);
  assert.deepEqual(calls,['initialize','notifications/initialized','tools/list','tools/call']);
  result=await collectNamedReports(['ebon_hawk_28'],{env,fetcher:fetcher('local')});
  assert.equal(result[0].observations.at(-1).ok,false);
  result=await collectNamedReports(['ebon_hawk_28'],{env,fetcher:fetcher('ebon-hawk-28',true)});
  assert.equal(result[0].observations.length,1);
  assert.equal(result[0].observations[0].ok,false);
});


test('Mitek_1 uses only its actual machine API and excludes arbitrary text and secrets',async()=>{
 const token='t'.repeat(48),sha='a'.repeat(40);let verified=false;
 const result=await collectNamedReports(['Mitek_1'],{env:{MITEK_1_REPORT_TOKEN:token},fetcher:async(url,init)=>{
  const u=String(url),headers=new Headers(init?.headers);if(u.endsWith('/api/studio/status')){verified=true;assert.equal(headers.get('Authorization'),'Bearer '+token);return Response.json({worker:{source:'Cloudflare Workers',text:`Wersja wdrożona: ${sha}\nMagazyn KV: skonfigurowany\nVM i terminal: brak połączenia\n${token}`},github:{source:'GitHub API · Cloudflare',text:`main: ${sha}`}});}
  assert.equal(headers.get('Authorization'),null);return Response.json({sha});
 }});
 assert.equal(verified,true);const obs=result[0].observations.find(x=>x.source.includes('/api/studio/status'));assert.equal(obs.ok,true);assert.deepEqual(obs.data,{deployedSha:sha,mainSha:sha,versionsMatch:true,kvConfigured:true,vm:'NOT_CONNECTED'});assert.doesNotMatch(JSON.stringify(result),new RegExp(token));
});
