import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import test from 'node:test';
import { System2810CoordinatorDO } from './durableObject';
import { handleWorkerFetch } from './index';
import { callWorkerMcpTool } from './mcpServer';
import type { CfDurableObjectState, System2810Env } from './types';
import { createPreviewRelayAgent, SYSTEM_2810_EDGE, previewRelayCredentials } from '../server/previewRelay';
import { AISTUDIO_HOST, DEBIAN_HOST, RELAY_HOST_HEADER, RELAY_CREDENTIAL_HEADER } from '../src/lib/relayHosts';

// Exercise the real HTTP Worker and Durable Object against isolated cloned KV,
// including a lost persistence acknowledgement and DO restart (no live cloud).
const legacy = 'a'.repeat(43), ai = 'b'.repeat(43), debian = 'd'.repeat(43), client = 'c'.repeat(43);
const base = SYSTEM_2810_EDGE;
function fixture(overrides: Partial<System2810Env> = {}, sqlite?: DatabaseSync) {
  const kv = new Map<string, unknown>();
  const env: System2810Env = { RELAY_AGENT_TOKEN: legacy, RELAY_AISTUDIO_AGENT_TOKEN: ai,
    RELAY_DEBIAN_AGENT_TOKEN: debian, RELAY_CHATGPT_TOKEN: client, MCP_AUTH_TOKEN: 'm'.repeat(43), ...overrides };
  let failAggregate = false;
  const state: CfDurableObjectState = { id: { toString: () => 'host-routing-fixture' }, storage: {
    async get<T>(key: string) { return structuredClone(kv.get(key)) as T | undefined; },
    async put<T>(key: string, value: T) { if (key === 'preview_relay_v1' && failAggregate) { failAggregate = false; throw Error('simulated aggregate write failure'); } kv.set(key, structuredClone(value)); },
    async delete(key) { return kv.delete(key); }, async setAlarm() {},
    ...(sqlite?{sql:{exec<T>(query:string,...bindings:unknown[]){
      const stmt=sqlite.prepare(query);
      if(/^\s*SELECT/i.test(query)) return {toArray:()=>stmt.all(...bindings as any[]) as T[]};
      stmt.run(...bindings as any[]);return {toArray:()=>[] as T[]};
    }}}:{}),
  }};
  let coordinator = new System2810CoordinatorDO(state, env);
  env.SYSTEM_2810_DO = { idFromName: () => state.id, get: () => ({ fetch(input, init) {
    return coordinator.fetch(input instanceof Request ? input : new Request(String(input), init));
  }}) };
  const transport: typeof fetch = (input, init) => handleWorkerFetch(input instanceof Request ? input : new Request(String(input), init), env);
  const post = (route: string, token: string, body: unknown, headers: HeadersInit = {}) => transport(`${base}/api/relay/${route}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const poll = (token: string, body: unknown = {}) => post('agent/poll', token, body);
  const status = async () => (await transport(`${base}/api/relay/status`, { headers: { Authorization: `Bearer ${client}` } })).json() as Promise<any>;
  const ask = (id: string) => post('ask', client, { requestId: id, question: '17+25' });
  const result = (id: string) => post('result', client, { requestId: id });
  return { env, kv, post, poll, status, ask, result, transport,
    restart: () => { coordinator = new System2810CoordinatorDO(state, env); }, failNextAggregate: () => { failAggregate = true; } };
}
const textResult = { reply: '42', model: 'fixture-model', provider: 'fixture-provider' };
async function body(response: Response) { return await response.json() as any; }

test('legacy AI Studio remains the default; Debian heartbeat cannot take work without explicit primary selection', async () => {
  const f = fixture();
  const spoof = await f.post('agent/poll', legacy, { hostId: DEBIAN_HOST }, { [RELAY_HOST_HEADER]: DEBIAN_HOST, [RELAY_CREDENTIAL_HEADER]: '0'.repeat(64) });
  assert.equal(spoof.status, 403);
  assert.equal((await f.status()).agentOnline, false);
  assert.equal((await f.poll(debian, {})).status, 400);
  const standby = await body(await f.poll(debian, { hostId: DEBIAN_HOST }));
  assert.equal(standby.job, null);
  assert.equal((await f.status()).agentOnline, false);
  assert.equal((await f.status()).hosts.find((h:any) => h.hostId === DEBIAN_HOST).online, true);
  assert.equal((await f.poll(legacy)).status, 200);
  assert.equal((await f.status()).selectedHost, AISTUDIO_HOST);
  const id = 'legacy_compatibility1'; assert.equal((await f.ask(id)).status,202);
  assert.equal((await body(await f.poll(debian, {hostId:DEBIAN_HOST}))).job,null);
  const job = (await body(await f.poll(legacy))).job;
  assert.equal(job.hostId, AISTUDIO_HOST); assert.equal(job.fence, undefined);
  const complete = await f.post('agent/complete', legacy, {requestId:id, claim:job.claim, success:true, result:textResult});
  assert.equal(complete.status,200); assert.equal((await body(await f.result(id))).result.hostId,AISTUDIO_HOST);
  assert.equal(JSON.stringify(await f.status()).includes(legacy), false);
});

test('primary heartbeat selects Debian; competing polls, forged host, wrong fence, and completion retries cannot duplicate work', async t => {
  const f = fixture({ RELAY_PRIMARY_HOST: DEBIAN_HOST });
  const now = Date.now(); let clock = now;
  t.mock.method(Date, 'now', () => clock);
  await f.poll(legacy); assert.equal((await f.status()).selectedHost, AISTUDIO_HOST);
  await f.poll(debian, {hostId:DEBIAN_HOST}); assert.equal((await f.status()).selectedHost, DEBIAN_HOST);
  const id = 'primary_job_pinned_1'; await f.ask(id);
  const races = await Promise.all([f.poll(legacy),f.poll(debian,{hostId:DEBIAN_HOST}),f.poll(debian,{hostId:DEBIAN_HOST})]);
  const jobs = (await Promise.all(races.map(body))).flatMap(x => x.job ? [x.job] : []);
  assert.equal(jobs.length,1); const j = jobs[0]; assert.equal(j.hostId,DEBIAN_HOST); assert.ok(j.fence); assert.notEqual(j.claim,j.fence);
  const completion = {requestId:id,claim:j.claim,hostId:DEBIAN_HOST,fence:j.fence,success:true,result:textResult};
  assert.equal((await f.post('agent/complete',legacy,completion)).status,403);
  assert.equal((await f.post('agent/complete',debian,{...completion,fence:'wrong'})).status,409);
  assert.equal((await f.post('agent/complete',debian,{...completion,fence:undefined})).status,409);
  clock += 51_000;
  assert.equal((await body(await f.poll(legacy))).job,null); // no reassignment while Debian claim is active
  const status = await f.status(); assert.equal(status.selectedHost,AISTUDIO_HOST); assert.equal(status.activeClaimHost,DEBIAN_HOST);
  assert.equal((await f.post('agent/complete',debian,completion)).status,200);
  assert.equal((await f.post('agent/complete',debian,{...completion,result:{...textResult,reply:'wrong replacement'}})).status,200);
  assert.equal((await body(await f.result(id))).result.reply,'42');
  const nextId = 'backup_new_job_0001'; await f.ask(nextId);
  const next = (await body(await f.poll(ai,{hostId:AISTUDIO_HOST}))).job;
  assert.equal(next.hostId,AISTUDIO_HOST); assert.ok(next.fence);
  assert.equal((await f.post('agent/complete',ai,{requestId:nextId,claim:next.claim,fence:next.fence,hostId:AISTUDIO_HOST,success:true,result:textResult})).status,200);
});

test('expired ambiguous claim never moves hosts, even after payload retention and DO restart', async t => {
  const f = fixture({ RELAY_PRIMARY_HOST: DEBIAN_HOST });
  let clock = Date.now(); t.mock.method(Date,'now',()=>clock);
  await f.poll(debian,{hostId:DEBIAN_HOST});
  const id='ambiguous_expired_request1'; await f.ask(id);
  const j=(await body(await f.poll(debian,{hostId:DEBIAN_HOST}))).job;
  clock += 91_000; f.restart();
  assert.equal((await body(await f.poll(legacy))).job,null);
  const expired=await body(await f.result(id)); assert.equal(expired.state,'expired'); assert.equal(expired.hostId,DEBIAN_HOST);
  assert.equal((await f.post('agent/complete',debian,{requestId:id,claim:j.claim,hostId:DEBIAN_HOST,fence:j.fence,success:true,result:textResult})).status,409);
  clock += 25*3600_000; f.restart(); await f.poll(legacy);
  const duplicate=await f.ask(id); assert.equal(duplicate.status,409); assert.equal((await body(duplicate)).code,'REQUEST_ID_ALREADY_EXECUTED');
  assert.equal((await body(await f.poll(legacy))).job,null);
});

test('token rotation invalidates stale host heartbeat and cannot complete an old claim under a new token', async () => {
  const f=fixture({RELAY_PRIMARY_HOST:DEBIAN_HOST});
  await f.poll(legacy); await f.poll(debian,{hostId:DEBIAN_HOST});
  const id='rotated_token_job_123'; await f.ask(id);
  const j=(await body(await f.poll(debian,{hostId:DEBIAN_HOST}))).job;
  f.env.RELAY_DEBIAN_AGENT_TOKEN='new-token-'.repeat(6);
  const st=await f.status(); assert.equal(st.selectedHost,AISTUDIO_HOST); assert.equal(st.hosts.find((h:any)=>h.hostId===DEBIAN_HOST).online,false);
  const completion={requestId:id,claim:j.claim,fence:j.fence,hostId:DEBIAN_HOST,success:true,result:textResult};
  assert.equal((await f.post('agent/complete',debian,completion)).status,401);
  assert.equal((await f.post('agent/complete',f.env.RELAY_DEBIAN_AGENT_TOKEN,completion)).status,409);
  assert.equal((await body(await f.result(id))).state,'claimed');
});

test('separate host credentials cannot authenticate client MCP, and colliding host secrets fail closed', async () => {
  const f=fixture({RELAY_PRIMARY_HOST:DEBIAN_HOST});
  for(const token of [legacy,ai,debian]) {
    assert.equal((await f.transport(`${base}/api/relay/status`,{headers:{Authorization:`Bearer ${token}`}})).status,403);
    assert.equal((await f.transport(`${base}/mcp`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'ping'})})).status,403);
  }
  f.env.RELAY_DEBIAN_AGENT_TOKEN=legacy;
  assert.equal((await f.poll(legacy)).status,503);
  assert.equal((await f.status()).configError,'RELAY_TOKEN_SCOPE_COLLISION');
  assert.equal((await f.status()).agentOnline,false);
});

test('migrated legacy lease stays AI Studio-only; old scalar heartbeat is not evidence for the new configuration', async () => {
  const f=fixture({RELAY_PRIMARY_HOST:DEBIAN_HOST});
  const id='old_persisted_claim_1', claim='old-claim-token', now=Date.now();
  f.kv.set('preview_relay_v1',{lastPoll:now,lastRequest:now,windowStart:now,windowCount:1,jobs:[{id,digest:'legacy-digest',created:now,claimed:now,state:'claimed',claim}]});
  assert.equal((await f.status()).agentOnline,false);
  assert.equal((await body(await f.poll(debian,{hostId:DEBIAN_HOST}))).job,null);
  assert.equal((await f.post('agent/complete',debian,{requestId:id,claim,hostId:DEBIAN_HOST,fence:claim,success:true,result:textResult})).status,409);
  assert.equal((await f.post('agent/complete',legacy,{requestId:id,claim,success:true,result:textResult})).status,200);
});

test('partial persistence after writing an execution marker does not dispatch the job again', async () => {
  const f=fixture({RELAY_PRIMARY_HOST:DEBIAN_HOST}); await f.poll(debian,{hostId:DEBIAN_HOST});
  const id='partial-persist-marker1'; await f.ask(id); f.failNextAggregate();
  try { const res=await f.poll(debian,{hostId:DEBIAN_HOST}); assert.ok(!res.ok); } catch { /* simulated DO storage failure */ }
  f.restart();
  assert.equal((await body(await f.poll(debian,{hostId:DEBIAN_HOST}))).job,null);
  assert.equal((await body(await f.result(id))).state,'expired');
});

test('legacy direct path atomically reserves before inference, while explicit host routing cannot bypass the queue', async t => {
  const f=fixture({VLLM_BASE_URL:'https://trusted-vllm.example/v1',VLLM_MODEL:'openai/gpt-oss-20b'});
  let calls=0; let signalStart!:()=>void; let release!:()=>void;
  const started=new Promise<void>(r=>{signalStart=r;}); const pending=new Promise<void>(r=>{release=r;});
  t.mock.method(globalThis,'fetch',async()=>{calls++;signalStart();await pending;return Response.json({model:'openai/gpt-oss-20b',choices:[{message:{content:'42'}}]});});
  const args={requestId:'direct_atomic_request1',question:'17+25'};
  const first=callWorkerMcpTool('si2809_ask',args,f.env); await started;
  const second=await callWorkerMcpTool('si2809_ask',args,f.env); assert.equal(second.ok,false); assert.equal(calls,1);
  release(); assert.equal((await first).ok,true); assert.equal((await body(await f.result(args.requestId))).state,'done');
  f.env.RELAY_PRIMARY_HOST=DEBIAN_HOST;
  await f.poll(debian,{hostId:DEBIAN_HOST});
  const queued=await callWorkerMcpTool('si2809_ask',{requestId:'explicit_queue_request1',question:'17+25'},f.env);
  assert.equal(queued.ok,true); assert.equal((queued.output as any).state,'queued'); assert.equal(calls,1);
});

test('real Node agent uses explicit host credentials and fencing through Worker/DO; cannot execute an old unfenced response', async (t) => {
  const f=fixture({RELAY_PRIMARY_HOST:DEBIAN_HOST});
  let calls=0;
  const nodeEnv={PREVIEW_RELAY_EDGE_URL:base,RELAY_HOST_ID:DEBIAN_HOST,RELAY_DEBIAN_AGENT_TOKEN:debian};
  const relay=createPreviewRelayAgent(async()=>{calls++;return textResult;},f.transport,nodeEnv);
  t.after(()=>relay.stop());
  assert.equal(await relay.reconnect(),true); assert.equal(relay.getStatus().hostId,DEBIAN_HOST);
  const id='real_node_fenced_0001'; await f.ask(id); assert.equal(await relay.tick(),true);
  assert.equal(calls,1); assert.equal((await body(await f.result(id))).result.hostId,DEBIAN_HOST);
  assert.equal(previewRelayCredentials({RELAY_HOST_ID:DEBIAN_HOST,RELAY_AGENT_TOKEN:legacy,PREVIEW_RELAY_EDGE_URL:base}),null);
  assert.equal(previewRelayCredentials({...nodeEnv,PREVIEW_RELAY_EDGE_URL:undefined}),null);
  const old=createPreviewRelayAgent(async()=>{calls++;return textResult;},async()=>Response.json({ok:true,job:{requestId:'old_unfenced_result1',claim:'old-claim',question:'17+25'}}),nodeEnv);
  t.after(()=>old.stop()); assert.equal(await old.reconnect(),false); assert.equal(calls,1);
  assert.equal(old.getStatus().lastErrorCode,'RELAY_HOST_PROTOCOL_MISMATCH');
});

test('SQLite archives expired metadata without dropping history, result status or replay protections', async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const f=fixture({},db);let clock=Date.now();t.mock.method(Date,'now',()=>clock);await f.poll(legacy);
  const old=clock-23*3600_000;
  const jobs=Array.from({length:128},(_,i)=>({id:'archived_job_'+String(i).padStart(4,'0'),digest:'x',created:old,state:'done',finished:old,claimMarked:false}));
  const state=f.kv.get('preview_relay_v1') as any;f.kv.set('preview_relay_v1',{...state,jobs});
  const st=await f.status();assert.equal(st.capacity.retained,0);assert.equal(st.capacity.canAccept,true);
  assert.equal((db.prepare('SELECT COUNT(*) AS count FROM relay_archive_v1').get() as any).count,128);
  const hist=(await callWorkerMcpTool('si2809_history',{limit:50},f.env)).output as any;assert.equal(hist.totalRetained,128);assert.equal(hist.entries.length,50);
  assert.equal((await f.result(jobs[0].id)).status,410);
  assert.equal((await f.ask(jobs[0].id)).status,409);
  f.restart();assert.equal((await f.result(jobs[0].id)).status,410);
  assert.equal((await f.ask('archive_new_request_1')).status,202);
  clock+=3600_001;await f.poll(legacy);assert.equal((await f.result(jobs[0].id)).status,404);
  assert.equal((await f.ask(jobs[0].id)).status,409);
});
test('capacity reports retained metadata backpressure and retry time without deleting history or raising limits', async t => {
  const f=fixture();let clock=Date.now(); t.mock.method(Date,'now',()=>clock);
  await f.poll(legacy);
  const old=clock-23*3600_000;
  const jobs=Array.from({length:128},(_,i)=>({id:'retained_job_'+String(i).padStart(4,'0'),digest:'x',created:old,state:'done',finished:old,claimMarked:true}));
  const state=f.kv.get('preview_relay_v1') as any; f.kv.set('preview_relay_v1',{...state,jobs});
  const status=await f.status();assert.equal(status.capacity.retained,128);assert.deepEqual(status.capacity.blockers,['RETAINED_HISTORY_LIMIT']);assert.equal(status.capacity.retryAfterMs,3600_000);
  const a=await f.ask('capacity_new_request_1');assert.equal(a.status,429);assert.equal(a.headers.get('Retry-After'),'3600');const b=await body(a);assert.deepEqual(b.blockers,['RETAINED_HISTORY_LIMIT']);
  assert.equal((f.kv.get('preview_relay_v1') as any).jobs.length,128);
  clock+=3600_001;await f.poll(legacy);assert.equal((await f.status()).capacity.canAccept,true);assert.equal((await f.ask('capacity_new_request_1')).status,202);
});

test('capacity distinguishes active and minute limits without skipping existing bounds',async t=>{
  const f=fixture();let clock=Date.now();t.mock.method(Date,'now',()=>clock);await f.poll(legacy);
  for(let i=0;i<6;i++)assert.equal((await f.ask('rate_active_test_'+i)).status,202);
  const st=await f.status();assert.equal(st.capacity.active,6);assert.equal(st.capacity.rateUsed,6);
  assert.deepEqual(st.capacity.blockers,['MINUTE_RATE_LIMIT','ACTIVE_QUEUE_LIMIT']);assert.equal(st.capacity.retryAfterMs,90000);
  const denied=await f.ask('rate_active_test_7');assert.equal(denied.status,429);
  clock+=60_001;await f.poll(legacy);const now=await f.status();assert.equal(now.capacity.rateUsed,0);assert.deepEqual(now.capacity.blockers,['ACTIVE_QUEUE_LIMIT']); assert.equal(now.capacity.retained,6);
  assert.equal((await f.ask('rate_active_test_7')).status,429);
});

test('recent results retain capacity and payload while normal rate limit survives archival',async t=>{
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const f=fixture({},db);let clock=Date.now();t.mock.method(Date,'now',()=>clock);await f.poll(legacy);
  const old=clock-60_000;
  const jobs=Array.from({length:128},(_,i)=>({id:'recent_relay_job_'+String(i).padStart(4,'0'),digest:'x',created:old,state:'done',finished:old,result:{reply:'retained'},claimMarked:false}));
  const state=f.kv.get('preview_relay_v1') as any;f.kv.set('preview_relay_v1',{...state,jobs});
  assert.equal((await f.status()).capacity.retained,128);assert.equal((await f.result(jobs[0].id)).status,200);
  assert.equal((await f.ask('archive_recent_request1')).status,429);
  clock+=9*60_000+1;await f.poll(legacy);
  assert.equal((await f.status()).capacity.canAccept,true);assert.equal((await f.result(jobs[0].id)).status,410);
  for(let i=0;i<6;i++)assert.equal((await f.ask('archive_rate_test_'+i)).status,202);
  assert.equal((await f.ask('archive_rate_test_7')).status,429);
});

test('authenticated ARS28 verify runs in the real relay lifecycle, never sends work to model',async()=>{
 const f=fixture();await f.poll(legacy);
 const p={requestId:'ars28_verify_test_01',question:'ARS28 verify '+JSON.stringify({tasks:[{id:'x',kind:'linear',input:{a:3,b:5,c:2}}]})};
 assert.equal((await f.post('ask','bad-token',p)).status,401);
 const a=await f.post('ask',client,p);assert.equal(a.status,200);assert.equal((await body(a)).state,'done');
 const r=await body(await f.result(p.requestId));assert.equal(r.state,'done');assert.equal(JSON.parse(r.result.reply).answers.x,'-1');
 assert.equal(r.result.provider,'Local ARS28 verified reasoning engine');
 assert.equal((await body(await f.poll(legacy))).job,null);
 assert.equal((await f.post('ask',client,p)).status,200);
 assert.equal((await f.post('ask',client,{...p,question:p.question+' '})).status,409);
 assert.equal((await f.status()).capacity.rateUsed,1);
 for(let i=0;i<5;i++)assert.equal((await f.post('ask',client,{...p,requestId:'ars28_verified_rate_'+i})).status,200);
 assert.equal((await f.post('ask',client,{...p,requestId:'ars28_verified_rate_6'})).status,429);
});
