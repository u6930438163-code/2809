import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { GPT_OSS_ENGINE_TAG, GptOssEngine, GptOssError } from './gpt-oss-engine.ts';
import { mockGptOss } from './gpt-oss-test-fixture.ts';
import { processEncryptedShipTurn, processAutonomousPulse } from './ship-computer.ts';
import { ShipStateStore } from './ship-state-store.ts';
import { VpnEndToEndGateway } from './vpn-tunnel.ts';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpt-oss-test-'));
  return { store: new ShipStateStore(dir), tunnel: new VpnEndToEndGateway().getPublicState(),
    cleanup: () => fs.rmSync(dir, {recursive:true, force:true}) };
}

test('chat calls only the local exact model, carries history, and emits one response for every target', async () => {
  const {store,tunnel,cleanup} = fixture();
  const {model,calls} = mockGptOss('Finalna odpowiedź.');
  try {
    let seq = 0;
    for (const target of ['ship_2809','bridge','onboard_computer'] as const) {
      const result = await processEncryptedShipTurn({text:'Co potrafisz?', target, vpnSeq: ++seq, tunnel, store, modelClient:model});
      assert.equal(result.messagesAppended.length, 2);
      assert.equal(result.messagesAppended[1].role, 'ship');
      assert.equal(result.messagesAppended[1].engine, GPT_OSS_ENGINE_TAG);
      assert.equal(result.messagesAppended[1].content, 'Finalna odpowiedź.');
      assert.doesNotMatch(result.messagesAppended[1].content, /PRIVATE_TEST_REASONING/);
    }
    await processEncryptedShipTurn({text:'Rozwiń odpowiedź',target:'ship_2809', vpnSeq:++seq,tunnel,store,modelClient:model});
    assert.equal(calls.length, 4);
    for (const call of calls) {
      assert.equal(call.url, 'http://127.0.0.1:11434/api/chat');
      assert.equal(call.body.model, 'gpt-oss:20b');
      assert.equal(call.body.stream, false);
    }
    assert.ok(calls[3].body.messages.some((m: any) => m.role === 'assistant' && m.content === 'Finalna odpowiedź.'));
    assert.equal(model.getTelemetry().tokensPerSecond, 25);
    assert.equal(model.getTelemetry().totalCalls, 4);
    store.clearMessages('ship_2809');
    await processEncryptedShipTurn({text:'Nowa rozmowa',target:'ship_2809',vpnSeq:++seq,tunnel,store,modelClient:model});
    assert.equal(calls[4].body.messages.filter((m:any)=>m.role==='assistant').length,0);
  } finally { cleanup(); }
});

test('missing model, bad response, and network error never create fallback assistant messages', async () => {
  const {store,tunnel,cleanup} = fixture();
  try {
    const transports: (typeof fetch)[] = [
      async () => new Response(null,{status:404}),
      async () => Response.json({model:'other:latest',done:true,message:{role:'assistant',content:'wrong model'}}),
      async () => Response.json({model:'gpt-oss:20b',done:true,message:{role:'assistant',content:'',thinking:'not final'}}),
      async () => { throw new Error('network unavailable'); },
    ];
    const initial = JSON.stringify(store.getState());
    for (const transport of transports) {
      const model = new GptOssEngine(transport);
      await assert.rejects(processEncryptedShipTurn({text:'Hello',target:'ship_2809',vpnSeq:1,tunnel,store,modelClient:model}), GptOssError);
      assert.equal(JSON.stringify(store.getState()),initial);
      await assert.rejects(processAutonomousPulse({target:'ship_2809',vpnSeq:2,tunnel,store,modelClient:model}),GptOssError);
      assert.equal(JSON.stringify(store.getState()),initial);
    }
  } finally {cleanup();}
});

test('legacy engine switches are rejected without inference; local system commands stay labeled', async()=>{
  const {store,tunnel,cleanup} = fixture();
  const {model,calls} = mockGptOss();
  try {
    for(const text of ['engine gemini','gemini on','vllm model another-model','vllm quant awq','engine local']){
      const res = await processEncryptedShipTurn({text,target:'ship_2809',vpnSeq:1,tunnel,store,modelClient:model});
      assert.equal(res.messagesAppended[1].role,'system');
      assert.match(res.messagesAppended[1].content,/GPT-OSS 20B/);
    }
    assert.equal(calls.length,0);
    const system = await processEncryptedShipTurn({text:'shields 75',target:'bridge',vpnSeq:2,tunnel,store,modelClient:model});
    assert.equal(system.shipTelemetry.shieldStrengthPct,75);
    assert.equal(system.messagesAppended[1].role,'system');
  } finally {cleanup();}
});

test('only loopback is permitted and availability is confirmed using exact local tag', async()=>{
  const {model} = mockGptOss();
  assert.equal((await model.checkAvailability()).status,'READY');
  const missing = new GptOssEngine(async()=>Response.json({models:[{name:'gpt-oss:20b-cloud'}]}));
  assert.equal((await missing.checkAvailability()).status,'MISSING_MODEL');
  let outbound = false;
  const external = new GptOssEngine(async()=>{outbound=true;return Response.json({});},'https://ollama.com');
  assert.equal((await external.checkAvailability()).status,'OFFLINE');
  assert.equal(outbound,false);
});
