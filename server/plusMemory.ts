/**
 * Private, persistent knowledge and reminders for authenticated SYSTEM 2810.
 * A scope is assigned by the trusted server, never by an untrusted request body.
 * Notes are append-only and searched lexically; no embeddings or external API.
 * Scheduled jobs only materialize a local result. They never execute input text,
 * contact external systems or report delivery of a notification.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export class PlusMemoryError extends Error {
  constructor(public readonly code: 'INVALID_INPUT' | 'IDEMPOTENCY_CONFLICT' | 'STORAGE_LIMIT') {
    super(code);
    this.name = 'PlusMemoryError';
  }
}

export interface PlusNoteInput {
  idempotencyKey?: string;
  title: string;
  body: string;
}

export interface PlusNote {
  id: string;
  title: string;
  body: string;
  createdAt: string;
}

export interface PlusTaskInput {
  idempotencyKey?: string;
  kind: 'reminder' | 'memory_review';
  title: string;
  body?: string;
  dueAt: string;
}

export interface PlusTask {
  id: string;
  kind: PlusTaskInput['kind'];
  title: string;
  body: string;
  dueAt: string;
  status: 'scheduled' | 'completed';
  createdAt: string;
  completedAt: string | null;
  result: { kind: 'reminder'; message: string } | { kind: 'memory_review'; notesCount: number; recentTitles: string[] } | null;
}

const scopeLimit = 2000;
const totalLimit = 10000;
const dayMs = 86_400_000;

function invalid(): never { throw new PlusMemoryError('INVALID_INPUT'); }
function normalizedScope(scope: unknown): string {
  if (typeof scope !== 'string' || !/^[a-zA-Z0-9_.:-]{1,80}$/.test(scope)) invalid();
  return scope;
}
function boundedText(value: unknown, max: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.length > max || value.includes('\0')) invalid();
  const cleaned = value.trim();
  if (!allowEmpty && !cleaned) invalid();
  // Do not turn this database into an accidental credentials vault.
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+\/-]{20,}|\b(?:[A-Z0-9_]*(?:API_KEY|AUTH_TOKEN|PASSWORD|SECRET|ACCESS_TOKEN|REFRESH_TOKEN))\s*[:=]\s*['"]?[^\s'"]{12,}/i.test(cleaned)) invalid();
  return cleaned;
}
function idempotencyKey(value: unknown): string {
  if (value === undefined) return randomUUID();
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_.:-]{1,120}$/.test(value)) invalid();
  return value;
}
function cappedLimit(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > max) invalid();
  return value;
}
function fold(value: string): string {
  return value.normalize('NFKC').toLowerCase();
}
function parseDue(value: unknown, now: number): number {
  // Strict UTC/time-zone ISO 8601, not machine-locale-dependent dates.
  if (typeof value !== 'string' || value.length > 40 ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) invalid();
  const timestamp = Date.parse(value);
  // A small grace period permits clock drift, not unlimited backlog injection.
  if (!Number.isFinite(timestamp) || timestamp < now - 60_000 || timestamp > now + 366 * dayMs) invalid();
  return timestamp;
}
type Row = Record<string, unknown>;
function asNote(row: Row): PlusNote {
  return { id: String(row.id), title: String(row.title), body: String(row.body), createdAt: String(row.created_at) };
}
function asTask(row: Row): PlusTask {
  return {
    id: String(row.id), kind: row.kind as PlusTaskInput['kind'], title: String(row.title), body: String(row.body),
    dueAt: new Date(Number(row.due_at)).toISOString(), status: row.status as PlusTask['status'],
    createdAt: String(row.created_at), completedAt: row.completed_at == null ? null : String(row.completed_at),
    result: row.result == null ? null : JSON.parse(String(row.result)),
  };
}

export function createPlusMemoryStore(
  dbPath = path.join(path.resolve(process.env.BASTILLA_DATA_DIR || path.join(process.cwd(), 'data')), 'plus-memory.db'),
  now: () => number = Date.now,
) {
  // DB path is deployment configuration or an injected test path, not request data.
  if (dbPath !== ':memory:') {
    dbPath = path.resolve(dbPath);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
    // Create with restrictive permissions before SQLite opens it (including WAL files).
    const fd = fs.openSync(dbPath, fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_WRONLY, 0o600);
    fs.closeSync(fd);
    if (process.platform !== 'win32') fs.chmodSync(dbPath, 0o600);
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS plus_notes (
      id TEXT PRIMARY KEY, scope TEXT NOT NULL, request_key TEXT NOT NULL,
      title TEXT NOT NULL, body TEXT NOT NULL, search_text TEXT NOT NULL,
      created_at TEXT NOT NULL, UNIQUE(scope, request_key)
    );
    CREATE INDEX IF NOT EXISTS plus_notes_scope_created ON plus_notes(scope, created_at DESC);
    CREATE TABLE IF NOT EXISTS plus_scheduled_tasks (
      id TEXT PRIMARY KEY, scope TEXT NOT NULL, request_key TEXT NOT NULL,
      kind TEXT NOT NULL CHECK(kind IN ('reminder','memory_review')), title TEXT NOT NULL, body TEXT NOT NULL,
      due_at INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('scheduled','completed')),
      created_at TEXT NOT NULL, completed_at TEXT, result TEXT, UNIQUE(scope, request_key)
    );
    CREATE INDEX IF NOT EXISTS plus_tasks_due ON plus_scheduled_tasks(status, due_at, id);
    CREATE INDEX IF NOT EXISTS plus_tasks_scope_created ON plus_scheduled_tasks(scope, created_at DESC);
  `);

  function tx<T>(fn: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function room(table: 'plus_notes' | 'plus_scheduled_tasks', scope: string) {
    // table is an internal fixed union, scope is always a bound SQL parameter.
    const perScope = Number(db.prepare(`SELECT count(*) AS n FROM ${table} WHERE scope=?`).get(scope)?.n);
    const total = Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
    if (perScope >= scopeLimit || total >= totalLimit) throw new PlusMemoryError('STORAGE_LIMIT');
  }

  function saveNote(scope: string, input: PlusNoteInput): PlusNote {
    scope = normalizedScope(scope);
    if (!input || typeof input !== 'object' || Array.isArray(input)) invalid();
    const key = idempotencyKey(input.idempotencyKey);
    const title = boundedText(input.title, 160);
    const body = boundedText(input.body, 4000);
    return tx(() => {
      const prev = db.prepare('SELECT * FROM plus_notes WHERE scope=? AND request_key=?').get(scope, key);
      if (prev) {
        if (prev.title !== title || prev.body !== body) throw new PlusMemoryError('IDEMPOTENCY_CONFLICT');
        return asNote(prev);
      }
      room('plus_notes', scope);
      const note = { id: randomUUID(), title, body, createdAt: new Date(now()).toISOString() };
      db.prepare('INSERT INTO plus_notes(id,scope,request_key,title,body,search_text,created_at) VALUES (?,?,?,?,?,?,?)')
        .run(note.id, scope, key, title, body, fold(title + '\n' + body), note.createdAt);
      return note;
    });
  }

  function searchNotes(scope: string, query = '', limit = 10): PlusNote[] {
    scope = normalizedScope(scope);
    if (typeof query !== 'string' || query.length > 300 || query.includes('\0')) invalid();
    limit = cappedLimit(limit, 20);
    const terms = [...new Set(fold(query).split(/\s+/u).filter(Boolean))];
    if (terms.length > 10) invalid();
    const filters = terms.map(() => ' AND instr(search_text, ?) > 0').join('');
    return db.prepare(`SELECT id,title,body,created_at FROM plus_notes WHERE scope=?${filters}
      ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(scope, ...terms, limit).map(asNote);
  }

  function scheduleTask(scope: string, input: PlusTaskInput): PlusTask {
    scope = normalizedScope(scope);
    if (!input || typeof input !== 'object' || Array.isArray(input)) invalid();
    const key = idempotencyKey(input.idempotencyKey);
    const title = boundedText(input.title, 160);
    const body = input.body === undefined ? '' : boundedText(input.body, 2000, true);
    if (input.kind !== 'reminder' && input.kind !== 'memory_review') invalid();
    // Parse existing idempotent retry even when the original due time has passed.
    return tx(() => {
      const prev = db.prepare('SELECT * FROM plus_scheduled_tasks WHERE scope=? AND request_key=?').get(scope, key);
      const due = parseDue(input.dueAt, prev ? Number(prev.due_at) : now());
      if (prev) {
        if (prev.kind !== input.kind || prev.title !== title || prev.body !== body || prev.due_at !== due) {
          throw new PlusMemoryError('IDEMPOTENCY_CONFLICT');
        }
        return asTask(prev);
      }
      room('plus_scheduled_tasks', scope);
      const task: PlusTask = {
        id: randomUUID(), kind: input.kind, title, body, dueAt: new Date(due).toISOString(),
        status: 'scheduled', createdAt: new Date(now()).toISOString(), completedAt: null, result: null,
      };
      db.prepare(`INSERT INTO plus_scheduled_tasks(id,scope,request_key,kind,title,body,due_at,status,created_at)
        VALUES (?,?,?,?,?,?,?,'scheduled',?)`).run(task.id, scope, key, task.kind, title, body, due, task.createdAt);
      return task;
    });
  }

  function listTasks(scope: string, limit = 20): PlusTask[] {
    scope = normalizedScope(scope);
    limit = cappedLimit(limit, 50);
    return db.prepare('SELECT * FROM plus_scheduled_tasks WHERE scope=? ORDER BY created_at DESC, rowid DESC LIMIT ?')
      .all(scope, limit).map(asTask);
  }

  function runDue(limit = 20): PlusTask[] {
    limit = cappedLimit(limit, 50);
    // Materialization and marking complete happen atomically. Multiple workers,
    // a duplicate timer tick, or a crash cannot re-run a committed job.
    return tx(() => {
      const due = db.prepare(`SELECT * FROM plus_scheduled_tasks WHERE status='scheduled' AND due_at <= ?
        ORDER BY due_at,id LIMIT ?`).all(now(), limit);
      const out: PlusTask[] = [];
      const finish = db.prepare("UPDATE plus_scheduled_tasks SET status='completed',completed_at=?,result=? WHERE id=? AND status='scheduled'");
      for (const row of due) {
        const task = asTask(row);
        const scope = String(row.scope);
        const result: PlusTask['result'] = task.kind === 'reminder'
          ? { kind: 'reminder', message: task.body || task.title }
          : {
              kind: 'memory_review',
              notesCount: Number(db.prepare('SELECT count(*) AS n FROM plus_notes WHERE scope=?').get(scope)?.n),
              recentTitles: db.prepare('SELECT title FROM plus_notes WHERE scope=? ORDER BY created_at DESC, rowid DESC LIMIT 10')
                .all(scope).map(r => String(r.title)),
            };
        const completedAt = new Date(now()).toISOString();
        if (Number(finish.run(completedAt, JSON.stringify(result), task.id).changes)) {
          out.push({ ...task, status: 'completed', completedAt, result });
        }
      }
      return out;
    });
  }

  function status(scope: string) {
    scope = normalizedScope(scope);
    const counts = db.prepare(`SELECT count(*) AS total,
      coalesce(sum(CASE WHEN status='scheduled' THEN 1 ELSE 0 END),0) AS scheduled,
      coalesce(sum(CASE WHEN status='completed' THEN 1 ELSE 0 END),0) AS completed
      FROM plus_scheduled_tasks WHERE scope=?`).get(scope);
    return {
      notesCount: Number(db.prepare('SELECT count(*) AS n FROM plus_notes WHERE scope=?').get(scope)?.n),
      tasksCount: Number(counts?.total), scheduledCount: Number(counts?.scheduled), completedCount: Number(counts?.completed),
      storage: dbPath === ':memory:' ? 'sqlite-memory' as const : 'sqlite-wal' as const,
      search: 'lexical' as const,
    };
  }
  return { saveNote, searchNotes, scheduleTask, listTasks, runDue, status, close: () => db.close() };
}

export type PlusMemoryStore = ReturnType<typeof createPlusMemoryStore>;

let defaultStore: PlusMemoryStore | undefined;
/** Lazy: importing this module in tests or tooling does not open a database. */
export function getPlusMemoryStore(): PlusMemoryStore {
  return defaultStore ??= createPlusMemoryStore();
}

/** The local scheduler only creates local records; use the authenticated UI to read them. */
export function startPlusMemoryAutomation(store: PlusMemoryStore, enabled = true, intervalMs = 30_000) {
  if (!Number.isInteger(intervalMs) || intervalMs < 1000 || intervalMs > 300_000) invalid();
  let timer: ReturnType<typeof setInterval> | undefined;
  let completedCount = 0;
  let lastRun: string | null = null;
  let lastError: string | null = null;
  function tick() {
    try {
      completedCount += store.runDue().length;
      lastError = null;
    } catch {
      // Do not expose paths, credentials, or SQL exceptions in status.
      lastError = 'PLUS_SCHEDULER_FAILED';
    } finally { lastRun = new Date().toISOString(); }
  }
  if (enabled) {
    timer = setInterval(tick, intervalMs);
    timer.unref();
    tick();
  }
  return {
    status: () => ({ enabled, running: timer !== undefined, completedCount, lastRun, lastError }),
    stop: () => { if (timer !== undefined) clearInterval(timer); timer = undefined; },
  };
}
