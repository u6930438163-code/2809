import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-store-test-'));
process.env.BASTILLA_DATA_DIR = tempDir;

test('syncClientChatMessages merges without duplicating and checkpointDatabase flushes WAL cleanly', async () => {
  const { checkpointDatabase, clearChatMessages, listChatMessages, saveChatMessage, syncClientChatMessages } = await import('./store');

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

  const channelMessage = syncClientChatMessages([
    {
      id: 'ars28-1',
      role: 'user',
      content: 'Existing server message',
      channel: 'ars28',
      timestamp: '2026-12-28T10:00:00.000Z',
    },
  ]);
  assert.equal(channelMessage.inserted, 1);
  assert.equal(channelMessage.messages.find((message) => message.id === 'ars28-1')?.channel, 'ars28');
  clearChatMessages('ars28');
  assert.equal(listChatMessages().some((message) => message.channel === 'ars28'), false);
  assert.equal(listChatMessages().length, 2);

  const ck = checkpointDatabase();
  assert.equal(ck.walCheckpointed, true);
  assert.equal(ck.messagesCount, 2);

  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('exportFullState redacts environment secrets from state dumps', async () => {
  const secretDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-scrub-test-'));
  const oldDataDir = process.env.BASTILLA_DATA_DIR;
  process.env.BASTILLA_DATA_DIR = secretDir;

  const secretToken = 'sec_' + 'x'.repeat(40);
  process.env.OPERATOR_TOKEN = secretToken;

  const { saveChatMessage, exportFullState } = await import('./store');
  saveChatMessage({
    id: 'sec-msg-1',
    role: 'user',
    content: `My secret token is ${secretToken} and should not leak`,
    timestamp: '2026-12-28T10:05:00.000Z',
  });

  const exported = exportFullState();
  const exportedJson = JSON.stringify(exported);
  assert.ok(!exportedJson.includes(secretToken), 'Exported state must not contain environment secret');
  assert.ok(exportedJson.includes('[REDACTED]'), 'Exported state must contain redacted placeholder');

  if (oldDataDir) process.env.BASTILLA_DATA_DIR = oldDataDir;
  else delete process.env.BASTILLA_DATA_DIR;
  delete process.env.OPERATOR_TOKEN;
  fs.rmSync(secretDir, { recursive: true, force: true });
});

