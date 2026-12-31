import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPlusMemoryStore, startPlusMemoryAutomation, PlusMemoryError, type PlusTaskInput } from './plusMemory';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-plus-memory-'));
  const dbPath = path.join(dir, 'memory.db');
  let epoch = Date.parse('2026-12-31T12:00:00Z');
  return {
    dir, dbPath, clock: () => epoch,
    advance: (ms: number) => { epoch += ms; },
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function code(expected: PlusMemoryError['code']) {
  return (error: unknown) => error instanceof PlusMemoryError && error.code === expected;
}

test('Plus memory persists append-only scoped notes, idempotency and Unicode lexical search across restart', () => {
  const f = fixture();
  let db = createPlusMemoryStore(f.dbPath, f.clock);
  try {
    const original = db.saveNote('operator', { title: 'Żółć', body: 'Bastilla Mitek: Pamięć trwała', idempotencyKey: 'note.one' });
    assert.equal(db.saveNote('operator', { title: 'Żółć', body: 'Bastilla Mitek: Pamięć trwała', idempotencyKey: 'note.one' }).id, original.id);
    assert.throws(() => db.saveNote('operator', { title: 'Zmienione', body: 'inne', idempotencyKey: 'note.one' }), code('IDEMPOTENCY_CONFLICT'));
    db.saveNote('other', { title: 'Private', body: 'Bastilla', idempotencyKey: 'note.one' });
    assert.equal(db.status('operator').notesCount, 1);
    db.close();
    db = createPlusMemoryStore(f.dbPath, f.clock);
    assert.deepEqual(db.searchNotes('operator', 'PAMIĘĆ BASTILLA'), [original]);
    assert.deepEqual(db.searchNotes('operator', 'ŻÓŁĆ'), [original]);
    assert.deepEqual(db.searchNotes('operator', 'Private'), []);
    assert.deepEqual(db.searchNotes('other', 'trwała'), []);
    assert.deepEqual(db.searchNotes('operator', "' OR 1=1 --"), []);
    assert.equal(db.status('operator').storage, 'sqlite-wal');
    if (process.platform !== 'win32') assert.equal(fs.statSync(f.dbPath).mode & 0o777, 0o600);
  } finally { db.close(); f.cleanup(); }
});

test('Plus memory bounds inputs, rejects credential patterns and invalid scopes', () => {
  const db = createPlusMemoryStore(':memory:');
  try {
    assert.throws(() => db.saveNote('a; DROP TABLE', { title: 'x', body: 'n' }), code('INVALID_INPUT'));
    assert.throws(() => db.saveNote('operator', { title: 'x', body: 'x'.repeat(4001) }), code('INVALID_INPUT'));
    assert.throws(() => db.saveNote('operator', { title: '', body: 'n' }), code('INVALID_INPUT'));
    assert.throws(() => db.saveNote('operator', { title: 'x', body: 'API_KEY=TEST_CREDENTIAL_0123456789' }), code('INVALID_INPUT'));
    assert.throws(() => db.searchNotes('operator', '', 21), code('INVALID_INPUT'));
    assert.throws(() => db.searchNotes('operator', '1 2 3 4 5 6 7 8 9 10 11'), code('INVALID_INPUT'));
    assert.equal(db.status('operator').notesCount, 0);
  } finally { db.close(); }
});

test('Durable due tasks process exactly once with scoped local results and no input execution', () => {
  const f = fixture();
  let db = createPlusMemoryStore(f.dbPath, f.clock);
  try {
    db.saveNote('operator', { title: 'Only operator note', body: 'test' });
    db.saveNote('other', { title: 'Other private note', body: 'test' });
    const input: PlusTaskInput = {
      kind: 'reminder', title: 'Review research', body: 'echo literal text',
      dueAt: new Date(f.clock() + 5000).toISOString(), idempotencyKey: 'my-reminder-1',
    };
    const task = db.scheduleTask('operator', input);
    assert.equal(db.scheduleTask('operator', input).id, task.id);
    assert.throws(() => db.scheduleTask('operator', { ...input, title: 'Changed' }), code('IDEMPOTENCY_CONFLICT'));
    db.scheduleTask('operator', { kind: 'memory_review', title: 'Review notes', dueAt: input.dueAt });
    db.scheduleTask('other', { kind: 'reminder', title: 'Other reminder', dueAt: input.dueAt });
    assert.deepEqual(db.runDue(), []);
    assert.equal(db.status('operator').scheduledCount, 2);
    db.close();

    f.advance(6000);
    db = createPlusMemoryStore(f.dbPath, f.clock);
    const results = db.runDue();
    assert.equal(results.length, 3);
    assert.deepEqual(results.find(r => r.id === task.id)?.result, { kind: 'reminder', message: 'echo literal text' });
    assert.deepEqual(results.find(r => r.kind === 'memory_review')?.result, { kind: 'memory_review', notesCount: 1, recentTitles: ['Only operator note'] });
    assert.equal(db.listTasks('operator').length, 2);
    assert.equal(db.listTasks('other').length, 1);
    assert.equal(db.status('operator').completedCount, 2);
    assert.deepEqual(db.runDue(), []);
    db.close();

    // Retry an old request well after its due time and after another restart.
    f.advance(120000);
    db = createPlusMemoryStore(f.dbPath, f.clock);
    assert.equal(db.scheduleTask('operator', input).id, task.id);
    assert.deepEqual(db.runDue(), []);
    assert.equal(db.status('operator').scheduledCount, 0);
  } finally { db.close(); f.cleanup(); }
});

test('Scheduler handles only safe task types and can be disabled or stopped', () => {
  const db = createPlusMemoryStore(':memory:', () => Date.parse('2026-12-31T12:00:00Z'));
  try {
    const input = { kind: 'exec', title: 'Not allowed', dueAt: '2026-12-31T12:00:00Z' } as unknown as PlusTaskInput;
    assert.throws(() => db.scheduleTask('operator', input), code('INVALID_INPUT'));
    assert.throws(() => db.scheduleTask('operator', { ...input, kind: 'reminder', dueAt: 'tomorrow' }), code('INVALID_INPUT'));
    assert.throws(() => db.scheduleTask('operator', { ...input, kind: 'reminder', dueAt: '2026-12-30T12:00:00Z' }), code('INVALID_INPUT'));
    assert.throws(() => db.scheduleTask('operator', { ...input, kind: 'reminder', dueAt: '2028-12-31T12:00:00Z' }), code('INVALID_INPUT'));
    const due = db.scheduleTask('operator', { title: 'Local note', kind: 'reminder', dueAt: '2026-12-31T12:00:00Z' });
    const off = startPlusMemoryAutomation(db, false);
    assert.equal(off.status().running, false);
    assert.equal(db.listTasks('operator')[0].status, 'scheduled');
    const on = startPlusMemoryAutomation(db, true);
    try {
      assert.equal(on.status().running, true);
      assert.equal(on.status().lastError, null);
      assert.equal(on.status().completedCount, 1);
      assert.equal(db.listTasks('operator')[0].id, due.id);
      assert.equal(db.listTasks('operator')[0].status, 'completed');
    } finally { on.stop(); }
    assert.equal(on.status().running, false);
  } finally { db.close(); }
});
