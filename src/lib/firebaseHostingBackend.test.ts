import test from 'node:test';
import assert from 'node:assert/strict';
import { isFirebaseHosted, resolveFirebaseApiTarget } from './firebaseHostingBackend';

const hosted = 'https://gen-lang-client-0695096289.web.app';
const edge = 'https://system-2810.bastilla-u6930438163.workers.dev';
test('rewrites only the authorized Firebase origin and same-origin API paths', () => {
  assert.equal(isFirebaseHosted(hosted), true);
  assert.equal(resolveFirebaseApiTarget('/api/chat?stream=1', hosted)?.href, edge + '/api/chat?stream=1');
  assert.equal(resolveFirebaseApiTarget('/api/auth/status', 'https://gen-lang-client-0695096289.firebaseapp.com')?.origin, edge);
  assert.equal(resolveFirebaseApiTarget('/api/chat', edge), null);
  assert.equal(resolveFirebaseApiTarget('https://evil.example/api/chat', hosted), null);
  assert.equal(resolveFirebaseApiTarget('//evil.example/api/chat', hosted), null);
  assert.equal(resolveFirebaseApiTarget('/assets/main.js', hosted), null);
  assert.equal(resolveFirebaseApiTarget('/api/chat', hosted + '.evil.example'), null);
});
