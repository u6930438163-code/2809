import test from 'node:test';
import assert from 'node:assert/strict';
import blueprint from '../../firebase-blueprint.json';
import {
  buildChatSnapshotSummary,
  buildSystemCheckpointSummary,
  FIREBASE_LIMITS,
  isValidFirestoreId,
  parseTagsInput,
  sanitizePreferredSection,
  sanitizeUserDisplayName,
  validateCloudRecordDraft,
} from './firebaseSchema';

test('FIREBASE_LIMITS stay synchronized verbatim with firebase-blueprint.json', () => {
  assert.equal(FIREBASE_LIMITS.idMax, blueprint.entities.CloudRecord.properties.id.maxLength);
  assert.equal(FIREBASE_LIMITS.titleMax, blueprint.entities.CloudRecord.properties.title.maxLength);
  assert.equal(FIREBASE_LIMITS.summaryMax, blueprint.entities.CloudRecord.properties.summary.maxLength);
  assert.equal(FIREBASE_LIMITS.displayNameMax, blueprint.entities.UserPublicProfile.properties.displayName.maxLength);
  assert.deepEqual(FIREBASE_LIMITS.allowedCategories, blueprint.entities.CloudRecord.properties.category.enum);
});

test('isValidFirestoreId rejects invalid characters, empty strings, and >128 chars', () => {
  assert.equal(isValidFirestoreId('rec_1735000000_abc123'), true);
  assert.equal(isValidFirestoreId('user-uid-01'), true);
  assert.equal(isValidFirestoreId(''), false);
  assert.equal(isValidFirestoreId('bad/slash'), false);
  assert.equal(isValidFirestoreId('bad..dots'), false);
  assert.equal(isValidFirestoreId('a'.repeat(129)), false);
});

test('parseTagsInput enforces max 5 unique alphanumeric/underscore/hyphen tags up to 24 chars', () => {
  const tags = parseTagsInput('system_2810,  ars 360, bad!@#, system_2810, t3, t4, t5, t6');
  assert.equal(tags.length, 5);
  assert.deepEqual(tags, ['system_2810', 'ars_360', 'bad', 't3', 't4']);
  assert.equal(parseTagsInput('x'.repeat(50))[0].length, 24);
});

test('validateCloudRecordDraft truncates to blueprint limits and rejects empty title/summary', () => {
  const empty = validateCloudRecordDraft({
    title: '   ',
    category: 'system_note',
    summary: '',
    tags: [],
    sourceHost: '',
  });
  assert.equal(empty.ok, false);

  const oversized = validateCloudRecordDraft({
    title: 'T'.repeat(200),
    category: 'ars_checkpoint',
    summary: 'S'.repeat(5000),
    tags: 'tag1, tag2, tag3, tag4, tag5, tag6',
    sourceHost: 'H'.repeat(100),
  });
  assert.equal(oversized.ok, true);
  if (oversized.ok) {
    assert.equal(oversized.sanitized.title.length, FIREBASE_LIMITS.titleMax);
    assert.equal(oversized.sanitized.summary.length, FIREBASE_LIMITS.summaryMax);
    assert.equal(oversized.sanitized.sourceHost.length, FIREBASE_LIMITS.sourceHostMax);
    assert.equal(oversized.sanitized.tags.length, 5);
  }
});

test('sanitizeUserDisplayName and sanitizePreferredSection fall back safely', () => {
  assert.equal(sanitizeUserDisplayName(''), 'Operator SYSTEM 2810');
  assert.equal(sanitizeUserDisplayName('A'.repeat(120)).length, FIREBASE_LIMITS.displayNameMax);
  assert.equal(sanitizePreferredSection('firebase'), 'firebase');
  assert.equal(sanitizePreferredSection('unknown_tab'), 'chat');
});

test('buildChatSnapshotSummary and buildSystemCheckpointSummary stay bounded within summaryMax', () => {
  const longMsgs = Array.from({ length: 20 }, (_, i) => ({
    id: `m-${i}`,
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: 'X'.repeat(500),
    timestamp: new Date().toISOString(),
  }));
  const chatSummary = buildChatSnapshotSummary(longMsgs);
  assert.equal(chatSummary.length <= FIREBASE_LIMITS.summaryMax, true);
  assert.equal(chatSummary.includes('20 wiadomości'), true);

  const sysSummary = buildSystemCheckpointSummary(null, null);
  assert.equal(sysSummary.length <= FIREBASE_LIMITS.summaryMax, true);
  assert.equal(sysSummary.includes('Host:'), true);
});
