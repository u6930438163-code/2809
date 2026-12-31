import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import blueprint from './firebase-blueprint.json';

const rulesText = readFileSync(new URL('./firestore.rules', import.meta.url), 'utf8');

test('firestore.rules contains rules_version = 2 and Global Safety Net default deny', () => {
  assert.equal(rulesText.includes("rules_version = '2';"), true);
  assert.equal(/match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/.test(rulesText), true);
});

test('firestore.rules covers every collection declared in firebase-blueprint.json', () => {
  const paths = Object.keys(blueprint.firestore);
  assert.equal(paths.includes('/users/{userId}'), true);
  assert.equal(paths.includes('/users/{userId}/private/{docId}'), true);
  assert.equal(paths.includes('/users/{userId}/records/{recordId}'), true);
  assert.equal(paths.includes('/admins/{userId}'), true);

  assert.equal(rulesText.includes('match /users/{userId}'), true);
  assert.equal(rulesText.includes('match /private/{docId}'), true);
  assert.equal(rulesText.includes('match /records/{recordId}'), true);
  assert.equal(rulesText.includes('match /admins/{userId}'), true);
});

test('firestore.rules enforces Eight Pillars and Dirty Dozen defenses', () => {
  // 1. No blanket signed-in reads
  assert.equal(/allow\s+(read|list|get)\s*:\s*if\s+isSignedIn\(\)\s*;/.test(rulesText), false);
  // 2. Email verification enforced on writes and admin email check
  assert.equal(rulesText.includes('request.auth.token.email_verified == true'), true);
  assert.equal(rulesText.includes('isVerifiedUser()'), true);
  // 3. Validation helpers called on create & update
  assert.equal(rulesText.includes('isValidUserPublicProfile(incoming(), userId)'), true);
  assert.equal(rulesText.includes('isValidUserPrivateInfo(incoming(), userId)'), true);
  assert.equal(rulesText.includes('isValidCloudRecord(incoming(), userId, recordId)'), true);
  // 4. Strictly bounded keys (hasAll + hasOnly) + action-based affectedKeys
  assert.equal(rulesText.includes('data.keys().hasAll(['), true);
  assert.equal(rulesText.includes('data.keys().hasOnly(['), true);
  assert.equal(rulesText.includes('incoming().diff(existing()).affectedKeys().hasOnly(['), true);
  // 5. Terminal state locking on archived records
  assert.equal(rulesText.includes("existing().status != 'archived'"), true);
  // 6. Strict request.time timestamps & immutable createdAt/ownerId
  assert.equal(rulesText.includes('incoming().createdAt == request.time'), true);
  assert.equal(rulesText.includes('incoming().updatedAt == request.time'), true);
  assert.equal(rulesText.includes('incoming().createdAt == existing().createdAt'), true);
  assert.equal(rulesText.includes('incoming().ownerId == existing().ownerId'), true);
  // 7. Secure list query enforcement on resource.data
  assert.equal(
    rulesText.includes('allow list: if isSignedIn() && isOwner(userId) && resource.data.ownerId == request.auth.uid;'),
    true
  );
  // 8. Admin writes strictly forbidden via client SDK
  assert.equal(/match \/admins\/\{userId\}[\s\S]*allow list, write: if false;/.test(rulesText), true);
});
