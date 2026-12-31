import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-store-test-'));
process.env.BASTILLA_DATA_DIR = tempDir;

test('syncClientChatMessages merges without duplicating and checkpointDatabase flushes WAL cleanly', async () => {
  const { checkpointDatabase, saveChatMessage, syncClientChatMessages } = await import('./store');

  saveChatMessage({
    id: 'srv-1',
    role: 'user',
    content: 'Existing server message',
    timestamp: '2026-12-28T10:00:00.000Z',
  });

  const merged = syncClientChatMessages([
    {
      id: 'srv-1',
      role: 'user',
      content: 'Duplicate should be ignored',
      timestamp: '2026-12-28T10:00:00.000Z',
    },
    {
      id: 'cli-2',
      role: 'assistant',
      content: 'Client-side chat message',
      timestamp: '2026-12-28T10:01:00.000Z',
    },
  ]);

  assert.equal(merged.inserted, 1);
  assert.equal(merged.messages.length, 2);
  assert.equal(merged.messages[0].content, 'Existing server message');
  assert.equal(merged.messages[1].content, 'Client-side chat message');

  // Rapid duplicate (different client ID, same role + content within 15s) and broken Gemini stub must be ignored
  const duplicateMerged = syncClientChatMessages([
    {
      id: 'srv-other-id',
      role: 'user',
      content: 'Existing server message',
      timestamp: '2026-12-28T10:00:04.000Z',
    },
    {
      id: 'bad-stub-1',
      role: 'assistant',
      content: 'Brak odpowiedzi tekstowej z modelu Gemini.',
      timestamp: '2026-12-28T10:02:00.000Z',
    },
  ]);

  assert.equal(duplicateMerged.inserted, 0);
  assert.equal(duplicateMerged.messages.length, 2);

  const ck = checkpointDatabase();
  assert.equal(ck.walCheckpointed, true);
  assert.equal(ck.messagesCount, 2);

  const {reserveOperatorChat,settleOperatorChat}=await import('./store');
  assert.deepEqual(reserveOperatorChat('request1','digest1'),{state:'new'});
  assert.deepEqual(reserveOperatorChat('request1','digest1'),{state:'pending'});
  assert.deepEqual(reserveOperatorChat('request1','digest2'),{state:'conflict'});
  settleOperatorChat('request1',{provider:'actual',content:'observed'});
  assert.deepEqual(reserveOperatorChat('request1','digest1'),{state:'done',receipt:{provider:'actual',content:'observed'}});
  assert.deepEqual(reserveOperatorChat('request2','digest2'),{state:'new'});
  settleOperatorChat('request2',null);
  assert.deepEqual(reserveOperatorChat('request2','digest2'),{state:'failed'});
  fs.rmSync(tempDir, { recursive: true, force: true });
});
