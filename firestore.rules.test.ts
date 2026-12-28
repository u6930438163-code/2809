import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  BLUEPRINT_LIMITS,
  isValidFirestoreId,
  validateArs360SessionPayload,
  validateOperatorNotePayload,
} from './src/utils/firebaseValidators.ts';

const ROOT = process.cwd();
const rulesPath = fs.existsSync(path.join(ROOT, 'firestore.rules'))
  ? path.join(ROOT, 'firestore.rules')
  : path.join(ROOT, 'DRAFT_firestore.rules');
const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(path.join(ROOT, 'firebase-blueprint.json'), 'utf8')) as {
  entities: Record<string, { properties: Record<string, { maxLength?: number; pattern?: string }> }>;
  firestore: Record<string, { schema: { $ref: string }; description: string }>;
};

describe('Firestore Security Rules & Dirty Dozen TDD Verification', () => {
  it('enforces rules_version 2 and default-deny global safety net first', () => {
    assert.match(rulesText, /rules_version\s*=\s*'2';/);
    assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  });

  it('secures EVERY collection declared in firebase-blueprint.json', () => {
    const requiredMatches = [
      'match /users/{userId}',
      'match /private/{docId}',
      'match /ars360_sessions/{sessionId}',
      'match /evidence/{entryId}',
      'match /operator_notes/{noteId}',
      'match /admins/{adminId}',
    ];
    for (const m of requiredMatches) {
      assert.ok(rulesText.includes(m), `Missing security match block for ${m}`);
    }
    assert.equal(Object.keys(blueprint.firestore).length, 5);
  });

  it('Dirty Dozen #1 & #2: blocks unauthenticated writes and unverified-email admin spoofing', () => {
    assert.match(rulesText, /function isVerifiedSignedIn\(\)\s*\{[\s\S]*request\.auth\.token\.email_verified == true/);
    assert.match(rulesText, /function isAdmin\(\)\s*\{\s*return isVerifiedSignedIn\(\)/);
    assert.doesNotMatch(rulesText, /allow\s+(read|write|list|get|create|update|delete):\s*if\s+isSignedIn\(\)\s*;/);
  });

  it('Dirty Dozen #3, #4, #5: blocks ghost fields, foreign ownerId spoofing, and self-assigned admin role', () => {
    assert.match(rulesText, /data\.keys\(\)\.hasAll\(/);
    assert.match(rulesText, /data\.keys\(\)\.hasOnly\(/);
    assert.match(rulesText, /incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(/);
    assert.match(rulesText, /data\.ownerId == request\.auth\.uid/);
    assert.match(rulesText, /data\.role == 'operator'/);
  });

  it('Dirty Dozen #6, #7, #8: rejects 1.5KB poisoned IDs, oversized strings, and unbounded/non-string tags', () => {
    assert.equal(isValidFirestoreId('a'.repeat(1500)), false);
    assert.equal(isValidFirestoreId('bad/id?inject=1'), false);
    assert.equal(isValidFirestoreId('valid_doc-01'), true);

    const oversized = validateOperatorNotePayload({
      noteId: 'note_3',
      ownerId: 'uid_1',
      channelId: 'chan_gpt_oss',
      title: 'Test',
      content: 'x'.repeat(BLUEPRINT_LIMITS.NOTE_CONTENT_MAX + 1),
      tags: ['ok'],
      status: 'open',
    });
    assert.equal(oversized.ok, false);

    const tooManyTags = validateOperatorNotePayload({
      noteId: 'note_4',
      ownerId: 'uid_1',
      channelId: 'chan_gpt_oss',
      title: 'Test',
      content: 'Valid content',
      tags: ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9'],
      status: 'open',
    });
    assert.equal(tooManyTags.ok, false);

    const poisonedTagType = validateOperatorNotePayload({
      noteId: 'note_4b',
      ownerId: 'uid_1',
      channelId: 'chan_gpt_oss',
      title: 'Test',
      content: 'Valid content',
      tags: [12345],
      status: 'open',
    });
    assert.equal(poisonedTagType.ok, false);
    assert.match(rulesText, /tags\.size\(\) <= 8/);
    assert.match(rulesText, /tags\[0\] is string/);
  });

  it('Dirty Dozen #9, #10, #11, #12: enforces request.time, terminal locks, Master Gate + existsAfter, and PII isolation', () => {
    // #9 Strict server timestamps
    assert.match(rulesText, /incoming\(\)\.createdAt == request\.time/);
    assert.match(rulesText, /incoming\(\)\.updatedAt == request\.time/);
    // #10 Terminal state locking
    assert.match(rulesText, /existing\(\)\.status != 'archived'/);
    assert.match(rulesText, /existing\(\)\.status != 'completed'/);
    // #11 Pillar 1 Master Gate get() + Pillar 7 Atomicity existsAfter() + getAfter()
    assert.match(rulesText, /get\(\/databases\/\$\(database\)\/documents\/ars360_sessions\/\$\(sessionId\)\)\.data\.ownerId == request\.auth\.uid/);
    assert.match(rulesText, /existsAfter\(\/databases\/\$\(database\)\/documents\/ars360_sessions\/\$\(sessionId\)\)/);
    assert.match(rulesText, /getAfter\(\/databases\/\$\(database\)\/documents\/ars360_sessions\/\$\(sessionId\)\)\.data\.ownerId == request\.auth\.uid/);
    // #12 PII Split Collection isolation & Secure List Queries
    assert.match(rulesText, /match \/private\/\{docId\}[\s\S]*allow list: if false;/);
    assert.match(rulesText, /allow list: if isVerifiedSignedIn\(\)\s*&& \(existing\(\)\.ownerId == request\.auth\.uid \|\| isAdmin\(\)\);/);
  });

  it('keeps client validators synchronized with firebase-blueprint.json limits and chan_gpt_oss lock', () => {
    assert.equal(blueprint.entities.OperatorMissionNote.properties.content.maxLength, BLUEPRINT_LIMITS.NOTE_CONTENT_MAX);
    assert.equal(blueprint.entities.OperatorMissionNote.properties.title.maxLength, BLUEPRINT_LIMITS.NOTE_TITLE_MAX);
    assert.equal(blueprint.entities.Ars360OptimizationSession.properties.scopeName.maxLength, BLUEPRINT_LIMITS.SCOPE_NAME_MAX);

    const wrongChannel = validateOperatorNotePayload({
      noteId: 'n1',
      ownerId: 'u1',
      channelId: 'chan_other',
      title: 'Test',
      content: 'Body',
      tags: ['ars360'],
      status: 'open',
    });
    assert.equal(wrongChannel.ok, false);

    const validSession = validateArs360SessionPayload({
      sessionId: 'sess_1',
      ownerId: 'u1',
      scopeName: 'Scope v1: Core Loop',
      scopeVersion: 1,
      closed: true,
      adapterId: 'relational_join_0d',
      speedup: 14.5,
      improvementPct: 93.1,
      generalizationClass: 'CONDITIONAL_WIN',
      rollbackReady: true,
      ledgerEntriesCount: 12,
      ledgerVerified: true,
      status: 'active',
    });
    assert.equal(validSession.ok, true);
  });
});
