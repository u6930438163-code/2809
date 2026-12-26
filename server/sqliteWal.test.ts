import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { initializeSqliteWal } from './sqliteWal.ts';
const exec = promisify(execFile);

test('eight independent Mitek processes can initialize a fresh shared WAL and persist all writes', { timeout: 30_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), '2809-wal-race-'));
  try {
    const moduleUrl = new URL('./bastillaMitek.ts', import.meta.url).href;
    const loaderUrl = import.meta.resolve('tsx');
    const childScript = `import { bastillaMitekEngine } from ${JSON.stringify(moduleUrl)};
      const key = process.argv[1];
      bastillaMitekEngine.setMemory(key, 'verified', ['wal-test']);
      bastillaMitekEngine.close();`;
    await Promise.all(Array.from({ length: 8 }, (_, i) => exec(process.execPath,
      ['--import', loaderUrl, '--input-type=module', '-e', childScript, `wal-${i}`],
      { cwd: root, timeout: 20_000, maxBuffer: 64 * 1024 })));
    const db = new DatabaseSync(path.join(root, 'data', 'bastilla-mitek.sqlite'));
    try {
      initializeSqliteWal(db);
      assert.equal((db.prepare('PRAGMA journal_mode').get() as any).journal_mode, 'wal');
      assert.deepEqual(db.prepare("SELECT key, value FROM mitek_memory WHERE key LIKE 'wal-%' ORDER BY key").all().map(row => [row.key,row.value]), Array.from({length:8},(_,i)=>[`wal-${i}`,'verified']));
    } finally { db.close(); }
  } finally { await rm(root,{recursive:true,force:true}); }
});
