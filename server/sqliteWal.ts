import type { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';

// SQLite's transition from rollback journal to WAL may report SQLITE_BUSY
// immediately when several processes initialize the same new database. Set the
// busy handler before any lock-taking statement and retry only BUSY/LOCKED.
// This helper is for synchronous startup, not arbitrary runtime operations.
export function initializeSqliteWal(db: DatabaseSync): void {
  db.exec('PRAGMA busy_timeout = 5000;');
  const deadline = performance.now() + 6_000;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; ; attempt++) {
    try {
      const row = db.prepare('PRAGMA journal_mode = WAL').get() as { journal_mode?: string } | undefined;
      if (row?.journal_mode?.toLowerCase() !== 'wal') {
        throw new Error('SQLite did not enter WAL mode');
      }
      db.exec('PRAGMA synchronous = NORMAL;');
      return;
    } catch (error) {
      const sqliteError = error as { errcode?: number } | null;
      const code = sqliteError?.errcode;
      // Extended SQLite result codes preserve the primary code in the low byte.
      const primary = typeof code === 'number' ? code & 0xff : -1;
      const remaining = deadline - performance.now();
      if ((primary !== 5 && primary !== 6) || remaining <= 0 || attempt >= 7) throw error;
      // Synchronous constructor: sleep only on a real transient lock, with a
      // bounded backoff; the owning process can release its lock independently.
      Atomics.wait(wait, 0, 0, Math.min(remaining, 25 * 2 ** attempt, 400));
    }
  }
}
