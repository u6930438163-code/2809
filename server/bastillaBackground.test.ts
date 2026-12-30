import test from 'node:test';
import assert from 'node:assert/strict';
import { createBastillaBackground } from './bastillaBackground';

function fixture() {
  const calls = { db:0, sync:0, relay:0 };
  return { calls, deps: {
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
