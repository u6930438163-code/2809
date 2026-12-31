import test from 'node:test';
import assert from 'node:assert/strict';
import { requestedPlusTools,createPlusChatExecutor } from './plusChatTools';
import { createPlusMemoryStore } from './plusMemory';
test('natural language selects integrations, not from an unrelated message',()=>{
  assert.ok(requestedPlusTools('Zapamiętaj że mam Debian').has('plus_memory_save_note'));
  assert.ok(requestedPlusTools('Wygeneruj dla mnie dokument DOCX').has('plus_document_generate'));
  assert.ok(requestedPlusTools('Zaplanuj przypomnienie jutro').has('plus_task_schedule'));
  assert.ok(requestedPlusTools('Sprawdź nieprzeczytane w Gmail').has('plus_gmail_unread_summary'));
  assert.ok(requestedPlusTools('Sprawdź audyt CVE').has('plus_cve_audit'));
  assert.equal(requestedPlusTools('Opowiedz dowcip').size,0);
});
test('chat-only memory writes need a requested intent, and are idempotent',async()=>{
  const store=createPlusMemoryStore(':memory:');
  try{
    const deny=createPlusChatExecutor(new Set(),'turn-no',{store});
    assert.equal((await deny('plus_memory_save_note',{title:'N',body:'B'})).detail.exitCode,1);
    const allow=createPlusChatExecutor(requestedPlusTools('Zapamiętaj to'),'turn-yes',{store});
    assert.equal((await allow('plus_memory_save_note',{title:'Test',body:'Notatka'})).detail.exitCode,0);
    assert.equal((await allow('plus_memory_save_note',{title:'Test',body:'Notatka'})).detail.exitCode,1);
    assert.equal(store.status('operator').notesCount,1);
  }finally{store.close();}
});
test('Gmail chat tool never returns the mailbox address or message metadata',async()=>{
  const exec=createPlusChatExecutor(new Set(['plus_gmail_unread_summary']),'turn',{gmail:async()=>({ok:true,connected:true,account:'fixture@gmail.com',scope:'metadata-read-only',messages:[{id:'secret-id',subject:'private',from:'private'}]})});
  const result=await exec('plus_gmail_unread_summary',{});
  assert.equal(result.detail.exitCode,0);
  assert.ok(JSON.stringify(result).includes('"unreadFoundUpToFive":1'));
  for(const s of ['fixture@gmail.com','secret-id','subject','from'])assert.ok(!JSON.stringify(result).includes(s));
});
