import test from 'node:test';
import assert from 'node:assert/strict';
import { createBastillaBackground } from './bastillaBackground';

function fixture() {
  const calls = { db:0, sync:0, relay:0 };
  return { calls, deps: {
    observe: () => (['operator','storage','mesh','model','memory'] as const).map(id=>({id,verdict:'KNOWN' as const,detail:'OK'})),
    maintain: () => { calls.db++; },
    sync: () => ({enabled:true, tokenConfigured:true, running:false, lastStatus:null}),
    relay: () => ({enabled:true, configured:true, running:false, online:false}),
    startSync: () => { calls.sync++; },
    startRelay: () => { calls.relay++; },
  }};
}

test('Bastilla starts once, supervises stopped services and stops on shutdown', t => {
  t.mock.timers.enable({apis:['setInterval']});
  const {calls,deps} = fixture();
  const agent = createBastillaBackground(deps);
  agent.start(); agent.start();
  assert.deepEqual(calls,{db:1,sync:1,relay:1});
  deps.sync = () => ({enabled:true,tokenConfigured:true,running:true,lastStatus:null});
  deps.relay = () => ({enabled:true,configured:true,running:true,online:true});
  t.mock.timers.tick(60_000);
  assert.equal(agent.status().cycles,2);
  assert.equal(agent.status().relay,'ONLINE');
  assert.deepEqual(calls,{db:1,sync:1,relay:1});
  agent.stop(); t.mock.timers.tick(60_000);
  assert.equal(agent.status().cycles,2);
  assert.equal(agent.status().running,false);
});

test('Bastilla respects opt-out and isolates maintenance failures', () => {
  const {deps,calls} = fixture();
  const off = createBastillaBackground(deps,false);
  off.start();
  assert.equal(off.status().cycles,0);
  const agent = createBastillaBackground({...deps,
    maintain: () => { throw Error('private'); },
    relay: () => ({...deps.relay(),enabled:false}),
    sync: () => ({...deps.sync(),tokenConfigured:false})});
  agent.start(); agent.stop();
  assert.equal(agent.status().database,'ERROR');
  assert.equal(agent.status().relay,'DISABLED');
  assert.equal(agent.status().sync,'UNCONFIGURED');
  assert.deepEqual(calls,{db:0,sync:0,relay:0});
});

test('0D keeps an independent relay repair eligible during a Git conflict', () => {
  const {deps,calls}=fixture();
  const agent=createBastillaBackground({...deps,sync:()=>({...deps.sync(),lastStatus:'CONFLICT_DIVERGED'})});
  agent.start();agent.stop();
  assert.equal(agent.status().sync,'CONFLICT');
  assert.deepEqual(calls,{db:1,sync:0,relay:1});
  assert.deepEqual(agent.status().plan?.selected,['relay']);
});

test('missing telemetry, a broken mesh or a failed intent log suppress restarts', () => {
  for (const mode of ['unobserved','broken','journal']) {
    const {deps,calls}=fixture();
    const agent=createBastillaBackground({...deps,
      observe:()=>mode==='unobserved'?[]:deps.observe().map(p=>p.id==='mesh'&&mode==='broken'?{...p,verdict:'CONFLICT' as const}:p),
      journal:()=>{if(mode==='journal')throw Error('locked');}});
    agent.start();agent.stop();
    assert.equal(calls.sync+calls.relay,0);
    if(mode==='journal') assert.equal(agent.status().journal,'ERROR');
  }
});

test('repeat attempts are bounded; pause continues observation only', () => {
  const {deps,calls}=fixture();
  const agent=createBastillaBackground(deps);
  agent.setPaused(true);agent.start();
  assert.deepEqual(calls,{db:0,sync:0,relay:0});
  agent.setPaused(false);agent.setPaused(true);agent.setPaused(false);
  assert.deepEqual(calls,{db:1,sync:1,relay:1});
  agent.stop();
});

test('0D never forwards free-form relay errors into the journal or model context', () => {
  const {deps}=fixture();
  const log:string[]=[];
  const agent=createBastillaBackground({...deps,
    relay:()=>({...deps.relay(),running:true,lastErrorCode:'untrusted text from transport'}),
    journal:v=>log.push(v)});
  agent.start();agent.stop();
  assert.ok(log.length);
  assert.ok(!JSON.stringify([agent.status(),log]).includes('untrusted text'));
});
