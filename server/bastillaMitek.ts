/**
 * ============================================================================
 * BASTILLA MITEK — AUTONOMICZNY MODUŁ ORKIESTRACJI BACKENDU (2809)
 * ============================================================================
 * Czysto programistyczny moduł Node.js/TypeScript integrujący wyłącznie
 * rzeczywiście istniejące komponenty repozytorium:
 * - UDA-0 v2.0 (src/core/uda-0.ts)
 * - ARS-360 (src/utils/ars-360.ts)
 * - SI_Lambda: Algebra 97, Ouroboros 360°, Rytmika MSR (src/core/bastilla-os.ts)
 * - Algorytm komunikacyjny (server/communicationAlgorithm.ts)
 * - Pamięć relacyjna SQLite WAL (data/bastilla-mitek.sqlite)
 * - Kolejka zadań z weryfikacją i kontrolowanym retry/backoff
 * - Uczciwa diagnostyka oraz sprawdzanie synchronizacji GitHub (bez fałszywych push/pull)
 */

import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { initializeSqliteWal } from './sqliteWal.ts';
import { promisify } from 'node:util';
import { SILambdaBastillaEngine } from '../src/core/bastilla-os.ts';
import { runUda0 } from '../src/core/uda-0.ts';
import { ars360Engine, runUniversalARSAlgorithm } from '../src/utils/ars-360.ts';
import { normalizePolishText, tokenizeText } from './communicationAlgorithm.ts';
import { compareWorkspaceWithGitHub, resolveGitHubConfig, verifyGitHubToken } from './github.ts';
import { redactConfiguredSecrets } from './security.ts';
import { shipAutonomyEngine } from './autonomy-engine.ts';

const execFileAsync = promisify(execFile);

export type MitekTaskStatus = 'PENDING' | 'RUNNING' | 'RETRYING' | 'COMPLETED' | 'FAILED';

export type MitekTaskKind =
  | 'uda0_calibrate'
  | 'ars360_check'
  | 'algebra97_check'
  | 'ouroboros_check'
  | 'msr_check'
  | 'comm_eval'
  | 'memory_set'
  | 'diagnostics_snapshot'
  | 'github_sync_check'
  | 'failing_probe'; // używane w testach do weryfikacji retry i obsługi błędów

export interface MitekTaskRecord {
  id: string;
  kind: MitekTaskKind;
  payload: Record<string, unknown>;
  status: MitekTaskStatus;
  attempts: number;
  maxAttempts: number;
  nextRunAt: string;
  lastError: string | null;
  result: unknown;
  verified: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MitekMemoryEntry {
  key: string;
  value: string;
  tags: string[];
  updatedAt: string;
}

export interface MitekAuditEntry {
  id: number;
  ts: string;
  actor: string;
  eventType: string;
  ok: boolean;
  detail: string;
}

export interface MitekModuleStatus {
  name: string;
  existence: 'EXISTS_REAL' | 'PARTIAL_IMPLEMENTATION' | 'CONCEPT_ONLY';
  sourcePath: string;
  note: string;
}

export interface MitekGitHubSyncReport {
  ok: boolean;
  status:
    | 'SYNCED'
    | 'API_SYNC_IN_SYNC'
    | 'API_SYNC_DIFF_DETECTED'
    | 'AHEAD_LOCAL'
    | 'BEHIND_REMOTE'
    | 'CONFLICT_DIVERGED'
    | 'BLOCKED_NO_GIT_REPO'
    | 'BLOCKED_NO_TOKEN'
    | 'ERROR';
  repository: string;
  branch: string;
  hasLocalGitDir: boolean;
  tokenPresent: boolean;
  aheadCount: number | null;
  behindCount: number | null;
  dirtyFilesCount: number | null;
  conflicts: string[];
  remoteHeadSha?: string | null;
  login?: string | null;
  permissions?: { admin: boolean; push: boolean; pull: boolean } | null;
  inSyncCount?: number;
  localModifiedFiles?: string[];
  localOnlyFiles?: string[];
  remoteOnlyFiles?: string[];
  rateLimitRemaining?: string | null;
  detail: string;
}

export interface MitekDiagnosticsReport {
  moduleName: 'Bastilla Mitek';
  softwareOnly: true;
  aiRemoved: boolean;
  pid: number;
  nodeVersion: string;
  uptimeSec: number;
  rssMb: number;
  activeLlmModel: string;
  vllmConfigured: boolean;
  githubTokenConfigured: boolean;
  hasLocalGitRepo: boolean;
  systemdAvailable: false;
  executionMode: 'IN_PROCESS_NODE_SERVICE';
  sqlitePath: string;
  queueCounts: Record<MitekTaskStatus, number>;
  memoryEntriesCount: number;
  auditEntriesCount: number;
  recentErrors: Array<{ ts: string; actor: string; eventType: string; detail: string }>;
  moduleInventory: MitekModuleStatus[];
  checkedAt: string;
}

export const MITEK_MODULE_INVENTORY: MitekModuleStatus[] = [
  {
    name: 'UDA-0',
    existence: 'EXISTS_REAL',
    sourcePath: 'src/core/uda-0.ts',
    note: 'Pełny silnik bezwymiarowy z algebrą Buckinghama Π, dualnością, grafem i SHA-256.',
  },
  {
    name: 'ARS-360',
    existence: 'EXISTS_REAL',
    sourcePath: 'src/utils/ars-360.ts',
    note: 'Aksjomaty zwrotności, przemienności, podział 360° ÷ 24 = 15 R 0.',
  },
  {
    name: 'Algebra 97',
    existence: 'EXISTS_REAL',
    sourcePath: 'src/core/bastilla-os.ts',
    note: 'SILambdaBastillaEngine.algebra97 (S = x + y, weryfikacja delty).',
  },
  {
    name: 'Sfera 0D',
    existence: 'CONCEPT_ONLY',
    sourcePath: 'src/core/uda-0.ts',
    note: 'Brak osobnego silnika fizyki 0D — istnieje formalna kontrola granicy r→0.',
  },
  {
    name: 'Antysfera',
    existence: 'PARTIAL_IMPLEMENTATION',
    sourcePath: 'src/core/uda-0.ts; server/stealthDefense.ts',
    note: 'Inwolucja dualna dualOperator oraz symulacja tarczy antysferycznej w panelu.',
  },
  {
    name: 'Ouroboros A128',
    existence: 'PARTIAL_IMPLEMENTATION',
    sourcePath: 'src/core/bastilla-os.ts',
    note: 'Istnieje domknięcie cyklu 360° (evaluateCycle); nazwa A128 występuje wyłącznie w metadanych PDF.',
  },
  {
    name: 'Rytmika sferyczna',
    existence: 'EXISTS_REAL',
    sourcePath: 'src/core/bastilla-os.ts',
    note: 'SILambdaBastillaEngine.rhythmMSR (komplementarne E + K = 1).',
  },
  {
    name: 'Algorytm komunikacyjny',
    existence: 'EXISTS_REAL',
    sourcePath: 'server/communicationAlgorithm.ts',
    note: 'Normalizacja PL, stemming, tokenizacja i lokalna analiza intencji.',
  },
  {
    name: 'Pamięć relacyjna',
    existence: 'EXISTS_REAL',
    sourcePath: 'server/bastillaKnowledgeDb.ts; data/bastilla-mitek.sqlite',
    note: 'Trwała baza SQLite WAL (zadania, pamięć KV, dziennik audytu).',
  },
];

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class BastillaMitekEngine {
  private readonly dbPath: string;
  private readonly workspaceRoot: string;
  private readonly db: DatabaseSync;
  private readonly v69 = new SILambdaBastillaEngine(100);
  private closed = false;

  constructor(workspaceRoot = process.cwd(), dbFileName = 'bastilla-mitek.sqlite') {
    this.workspaceRoot = workspaceRoot;
    const dataDir = path.join(workspaceRoot, 'data');
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.dbPath = path.join(dataDir, dbFileName);
    this.db = new DatabaseSync(this.dbPath);
    try {
      fs.chmodSync(this.dbPath, 0o600);
    } catch {
      // ignore on filesystems that don't support chmod
    }
    this.initSchema();
    this.logAudit('bastilla-mitek', 'ENGINE_BOOT', true, `SQLite WAL zainicjalizowany: ${path.basename(this.dbPath)}`);
  }

  private initSchema(): void {
    initializeSqliteWal(this.db);
    this.db.exec(`

      CREATE TABLE IF NOT EXISTS mitek_tasks (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        next_run_at TEXT NOT NULL,
        last_error TEXT,
        result_json TEXT,
        verified INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_mitek_tasks_status_next
        ON mitek_tasks (status, next_run_at);

      CREATE TABLE IF NOT EXISTS mitek_memory (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mitek_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts TEXT NOT NULL,
        actor TEXT NOT NULL,
        event_type TEXT NOT NULL,
        ok INTEGER NOT NULL,
        detail TEXT NOT NULL
      );
    `);
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.db.close();
    } catch {
      // ignore double close
    }
  }

  public getDbPath(): string {
    return this.dbPath;
  }

  public logAudit(actor: string, eventType: string, ok: boolean, detail: string): void {
    if (this.closed) return;
    const ts = new Date().toISOString();
    this.db
      .prepare('INSERT INTO mitek_audit (ts, actor, event_type, ok, detail) VALUES (?, ?, ?, ?, ?)')
      .run(ts, actor, eventType, ok ? 1 : 0, redactConfiguredSecrets(detail).slice(0, 1000));
  }

  public getRecentAudit(limit = 20): MitekAuditEntry[] {
    const rows = this.db
      .prepare('SELECT id, ts, actor, event_type, ok, detail FROM mitek_audit ORDER BY id DESC LIMIT ?')
      .all(Math.max(1, Math.min(200, limit))) as Array<{
      id: number;
      ts: string;
      actor: string;
      event_type: string;
      ok: number;
      detail: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      ts: r.ts,
      actor: r.actor,
      eventType: r.event_type,
      ok: r.ok === 1,
      detail: r.detail,
    }));
  }

  // ---- Pamięć relacyjna (SQLite WAL) ----------------------------------------
  public setMemory(key: string, value: string, tags: string[] = []): MitekMemoryEntry {
    const cleanKey = key.trim().slice(0, 128);
    if (!cleanKey) {
      throw new Error('Klucz pamięci nie może być pusty.');
    }
    const now = new Date().toISOString();
    const cleanTags = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean))).slice(0, 16);
    this.db
      .prepare(
        `INSERT INTO mitek_memory (key, value, tags_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           tags_json = excluded.tags_json,
           updated_at = excluded.updated_at`
      )
      .run(cleanKey, value, JSON.stringify(cleanTags), now);
    this.logAudit('bastilla-mitek', 'MEMORY_SET', true, `key=${cleanKey}`);
    return { key: cleanKey, value, tags: cleanTags, updatedAt: now };
  }

  public getMemory(key: string): MitekMemoryEntry | null {
    const row = this.db
      .prepare('SELECT key, value, tags_json, updated_at FROM mitek_memory WHERE key = ?')
      .get(key.trim()) as { key: string; value: string; tags_json: string; updated_at: string } | undefined;
    if (!row) return null;
    return {
      key: row.key,
      value: row.value,
      tags: safeJsonParse<string[]>(row.tags_json, []),
      updatedAt: row.updated_at,
    };
  }

  public listMemory(limit = 50): MitekMemoryEntry[] {
    const rows = this.db
      .prepare('SELECT key, value, tags_json, updated_at FROM mitek_memory ORDER BY updated_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(200, limit))) as Array<{
      key: string;
      value: string;
      tags_json: string;
      updated_at: string;
    }>;
    return rows.map((row) => ({
      key: row.key,
      value: row.value,
      tags: safeJsonParse<string[]>(row.tags_json, []),
      updatedAt: row.updated_at,
    }));
  }

  // ---- Kolejka zadań (SQLite WAL) -------------------------------------------
  public enqueueTask(
    kind: MitekTaskKind,
    payload: Record<string, unknown> = {},
    maxAttempts = 3
  ): MitekTaskRecord {
    const id = `mtk-${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const clampedMax = Math.max(1, Math.min(10, Math.round(maxAttempts)));
    this.db
      .prepare(
        `INSERT INTO mitek_tasks
          (id, kind, payload_json, status, attempts, max_attempts, next_run_at, last_error, result_json, verified, created_at, updated_at)
         VALUES (?, ?, ?, 'PENDING', 0, ?, ?, NULL, NULL, 0, ?, ?)`
      )
      .run(id, kind, JSON.stringify(payload), clampedMax, now, now, now);
    this.logAudit('bastilla-mitek', 'TASK_ENQUEUED', true, `id=${id} kind=${kind} maxAttempts=${clampedMax}`);
    return this.getTask(id)!;
  }

  private mapTaskRow(row: Record<string, unknown>): MitekTaskRecord {
    return {
      id: String(row.id),
      kind: String(row.kind) as MitekTaskKind,
      payload: safeJsonParse<Record<string, unknown>>(String(row.payload_json), {}),
      status: String(row.status) as MitekTaskStatus,
      attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts),
      nextRunAt: String(row.next_run_at),
      lastError: row.last_error === null ? null : String(row.last_error),
      result: row.result_json ? safeJsonParse<unknown>(String(row.result_json), null) : null,
      verified: Number(row.verified) === 1,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public getTask(id: string): MitekTaskRecord | null {
    const row = this.db.prepare('SELECT * FROM mitek_tasks WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapTaskRow(row) : null;
  }

  public listTasks(limit = 30): MitekTaskRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM mitek_tasks ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(200, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTaskRow(r));
  }

  public getQueueCounts(): Record<MitekTaskStatus, number> {
    const counts: Record<MitekTaskStatus, number> = {
      PENDING: 0,
      RUNNING: 0,
      RETRYING: 0,
      COMPLETED: 0,
      FAILED: 0,
    };
    const rows = this.db
      .prepare('SELECT status, COUNT(*) as cnt FROM mitek_tasks GROUP BY status')
      .all() as Array<{ status: string; cnt: number }>;
    for (const r of rows) {
      if (r.status in counts) counts[r.status as MitekTaskStatus] = Number(r.cnt);
    }
    return counts;
  }

  /**
   * Wykonuje konkretne zadanie na rzeczywistych modułach i zwraca wynik do weryfikacji.
   */
  private async executeTaskKind(kind: MitekTaskKind, payload: Record<string, unknown>): Promise<unknown> {
    switch (kind) {
      case 'uda0_calibrate': {
        const series = Array.isArray(payload.series)
          ? payload.series.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
          : [100, 96, 42, 1, 210];
        return runUda0({
          label: typeof payload.label === 'string' ? payload.label : 'Bastilla_Mitek_Task',
          series,
          cyclicHintDivisions: 24,
        });
      }
      case 'ars360_check': {
        const units =
          typeof payload.timeUnits === 'number' && payload.timeUnits > 0 ? payload.timeUnits : 24;
        return runUniversalARSAlgorithm({ mode: 'PARTITION_CYCLE', timeUnits: units }, ars360Engine);
      }
      case 'algebra97_check': {
        const x = typeof payload.x === 'number' ? payload.x : 42;
        const s = typeof payload.s === 'number' ? payload.s : 97;
        return this.v69.algebra97(x, s);
      }
      case 'ouroboros_check': {
        const steps = Array.isArray(payload.steps)
          ? payload.steps.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
          : Array.from({ length: 24 }, () => 15);
        return this.v69.evaluateCycle(steps);
      }
      case 'msr_check': {
        const phase = typeof payload.phaseDeg === 'number' ? payload.phaseDeg : 45;
        return this.v69.rhythmMSR(phase);
      }
      case 'comm_eval': {
        const text = typeof payload.text === 'string' ? payload.text : 'Test algorytmu komunikacyjnego';
        return {
          normalized: normalizePolishText(text),
          tokens: tokenizeText(text),
        };
      }
      case 'memory_set': {
        const key = typeof payload.key === 'string' ? payload.key : '';
        const value = typeof payload.value === 'string' ? payload.value : '';
        const tags = Array.isArray(payload.tags)
          ? payload.tags.filter((t): t is string => typeof t === 'string')
          : [];
        return this.setMemory(key, value, tags);
      }
      case 'diagnostics_snapshot': {
        return this.runDiagnostics();
      }
      case 'github_sync_check': {
        return await this.runHonestGitHubSyncCheck();
      }
      case 'failing_probe': {
        throw new Error(typeof payload.error === 'string' ? payload.error : 'Symulowany błąd testowy');
      }
      default:
        throw new Error(`Nieznany typ zadania: ${String(kind)}`);
    }
  }

  private verifyTaskResult(kind: MitekTaskKind, result: unknown): boolean {
    if (result === null || typeof result !== 'object') return false;
    const rec = result as Record<string, unknown>;
    switch (kind) {
      case 'uda0_calibrate':
        return (
          typeof rec.sha256Checksum === 'string' &&
          rec.sha256Checksum.length === 64 &&
          (rec.ars360OperatorCheck as Record<string, unknown> | undefined)?.withinTolerance === true
        );
      case 'ars360_check':
        return rec.isSingularity === true && rec.residualR === 0;
      case 'algebra97_check':
        return typeof rec.y === 'number' && typeof rec.delta === 'number';
      case 'ouroboros_check':
        return rec.isClosed360 === true && rec.residualR === 0;
      case 'msr_check':
        return typeof rec.sumCheck === 'number' && Math.abs(rec.sumCheck - 1) < 1e-6;
      case 'comm_eval':
        return typeof rec.normalized === 'string' && Array.isArray(rec.tokens);
      case 'memory_set':
        return typeof rec.key === 'string' && rec.key.length > 0;
      case 'diagnostics_snapshot':
        return typeof rec.pid === 'number' && rec.softwareOnly === true;
      case 'github_sync_check':
        return typeof rec.status === 'string';
      default:
        return false;
    }
  }

  /**
   * Pobiera i wykonuje jedno gotowe zadanie (PENDING lub RETRYING z osiągniętym next_run_at).
   */
  public async processNextTask(options?: { retryBaseDelayMs?: number }): Promise<MitekTaskRecord | null> {
    if (this.closed) return null;
    const nowIso = new Date().toISOString();
    const row = this.db
      .prepare(
        `SELECT * FROM mitek_tasks
         WHERE status IN ('PENDING', 'RETRYING') AND next_run_at <= ?
         ORDER BY created_at ASC LIMIT 1`
      )
      .get(nowIso) as Record<string, unknown> | undefined;
    if (!row) return null;

    const task = this.mapTaskRow(row);
    const nextAttempts = task.attempts + 1;
    const runTs = new Date().toISOString();
    this.db
      .prepare('UPDATE mitek_tasks SET status = ?, attempts = ?, updated_at = ? WHERE id = ?')
      .run('RUNNING', nextAttempts, runTs, task.id);

    try {
      const result = await this.executeTaskKind(task.kind, task.payload);
      const verified = this.verifyTaskResult(task.kind, result);
      if (!verified) {
        throw new Error(`Weryfikacja rezultatu zadania ${task.kind} nie powiodła się.`);
      }
      const doneTs = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE mitek_tasks
           SET status = 'COMPLETED', result_json = ?, verified = 1, last_error = NULL, updated_at = ?
           WHERE id = ?`
        )
        .run(JSON.stringify(result), doneTs, task.id);
      this.logAudit('bastilla-mitek-worker', 'TASK_COMPLETED', true, `id=${task.id} kind=${task.kind} attempt=${nextAttempts}`);
      return this.getTask(task.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const retryBaseMs = options?.retryBaseDelayMs ?? 1500;
      const exhausted = nextAttempts >= task.maxAttempts;
      const nextStatus: MitekTaskStatus = exhausted ? 'FAILED' : 'RETRYING';
      const backoffMs = Math.min(60_000, retryBaseMs * 2 ** (nextAttempts - 1));
      const nextRunAt = new Date(Date.now() + backoffMs).toISOString();
      const errTs = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE mitek_tasks
           SET status = ?, last_error = ?, next_run_at = ?, verified = 0, updated_at = ?
           WHERE id = ?`
        )
        .run(nextStatus, message.slice(0, 800), nextRunAt, errTs, task.id);
      this.logAudit(
        'bastilla-mitek-worker',
        exhausted ? 'TASK_FAILED' : 'TASK_RETRY_SCHEDULED',
        false,
        `id=${task.id} kind=${task.kind} attempt=${nextAttempts}/${task.maxAttempts} error=${message}`
      );
      return this.getTask(task.id);
    }
  }

  // ---- Uczciwa kontrola synchronizacji GitHub w obie strony -----------------
  public async runHonestGitHubSyncCheck(options?: {
    request?: typeof fetch;
    useApiWhenNoGit?: boolean;
  }): Promise<MitekGitHubSyncReport> {
    const cfg = resolveGitHubConfig();
    const hasLocalGitDir = fs.existsSync(path.join(this.workspaceRoot, '.git'));
    const base = {
      repository: cfg.repository,
      branch: cfg.branch,
      hasLocalGitDir,
      tokenPresent: cfg.tokenPresent,
    };

    if (!hasLocalGitDir) {
      const canUseApi = options?.useApiWhenNoGit !== false && cfg.tokenPresent && Boolean(cfg.token);
      if (!canUseApi) {
        return {
          ...base,
          ok: false,
          status: 'BLOCKED_NO_GIT_REPO',
          aheadCount: null,
          behindCount: null,
          dirtyFilesCount: null,
          conflicts: [],
          detail:
            'Brak katalogu .git oraz brak skonfigurowanego GITHUB_TOKEN — synchronizacja GitHub jest wstrzymana.',
        };
      }

      const reqFn = options?.request ?? fetch;
      const verification = await verifyGitHubToken(reqFn, { cwd: this.workspaceRoot });
      if (!verification.ok) {
        return {
          ...base,
          ok: false,
          status: 'ERROR',
          aheadCount: null,
          behindCount: null,
          dirtyFilesCount: null,
          conflicts: [],
          remoteHeadSha: verification.branchHeadSha,
          login: verification.login,
          permissions: verification.permissions,
          rateLimitRemaining: verification.rateLimitRemaining,
          detail: verification.detail,
        };
      }

      const diff = await compareWorkspaceWithGitHub({ cwd: this.workspaceRoot, request: reqFn });
      if (!diff.ok) {
        return {
          ...base,
          ok: false,
          status: 'ERROR',
          aheadCount: null,
          behindCount: null,
          dirtyFilesCount: null,
          conflicts: [],
          remoteHeadSha: verification.branchHeadSha,
          login: verification.login,
          permissions: verification.permissions,
          rateLimitRemaining: diff.rateLimitRemaining,
          detail: diff.detail,
        };
      }

      const totalDiff =
        diff.localModifiedFiles.length + diff.localOnlyFiles.length + diff.remoteOnlyFiles.length;
      return {
        ...base,
        ok: true,
        status: totalDiff === 0 ? 'API_SYNC_IN_SYNC' : 'API_SYNC_DIFF_DETECTED',
        aheadCount: diff.localModifiedFiles.length + diff.localOnlyFiles.length,
        behindCount: diff.remoteOnlyFiles.length,
        dirtyFilesCount: diff.localModifiedFiles.length,
        conflicts: [],
        remoteHeadSha: verification.branchHeadSha,
        login: verification.login,
        permissions: verification.permissions,
        inSyncCount: diff.inSyncCount,
        localModifiedFiles: diff.localModifiedFiles,
        localOnlyFiles: diff.localOnlyFiles,
        remoteOnlyFiles: diff.remoteOnlyFiles,
        rateLimitRemaining: diff.rateLimitRemaining,
        detail: `${verification.detail} ${diff.detail}`,
      };
    }

    if (!cfg.tokenPresent || !cfg.token) {
      return {
        ...base,
        ok: false,
        status: 'BLOCKED_NO_TOKEN',
        aheadCount: null,
        behindCount: null,
        dirtyFilesCount: null,
        conflicts: [],
        detail: 'Brak zmiennej GITHUB_TOKEN — nie można uwierzytelnić synchronizacji z zdalnym repozytorium.',
      };
    }

    try {
      const { stdout: dirtyOut } = await execFileAsync(
        'git',
        ['status', '--porcelain', '--untracked-files=normal'],
        { cwd: this.workspaceRoot, timeout: 4000 }
      );
      const dirtyLines = dirtyOut
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const conflicts = dirtyLines.filter((l) => /^(UU|AA|DD|AU|UA|DU|UD)\s/.test(l));

      const remoteUrl = `https://github.com/${cfg.repository}.git`;
      const extraHeader = `Authorization: Basic ${Buffer.from(`x-access-token:${cfg.token}`).toString('base64')}`;
      await execFileAsync(
        'git',
        ['-c', 'core.hooksPath=/dev/null', '-c', `http.${remoteUrl}.extraHeader=${extraHeader}`, 'fetch', remoteUrl, cfg.branch],
        { cwd: this.workspaceRoot, timeout: 15_000 }
      );

      const { stdout: countOut } = await execFileAsync(
        'git',
        ['rev-list', '--left-right', '--count', `HEAD...FETCH_HEAD`],
        { cwd: this.workspaceRoot, timeout: 4000 }
      );
      const [aheadStr = '0', behindStr = '0'] = countOut.trim().split(/\s+/);
      const aheadCount = Number(aheadStr) || 0;
      const behindCount = Number(behindStr) || 0;

      if (conflicts.length > 0 || (aheadCount > 0 && behindCount > 0)) {
        return {
          ...base,
          ok: false,
          status: 'CONFLICT_DIVERGED',
          aheadCount,
          behindCount,
          dirtyFilesCount: dirtyLines.length,
          conflicts,
          detail: `Wykryto rozbieżność/konflikt (ahead=${aheadCount}, behind=${behindCount}, conflictFiles=${conflicts.length}) — wstrzymano automatyczne nadpisanie.`,
        };
      }
      if (aheadCount > 0) {
        return {
          ...base,
          ok: true,
          status: 'AHEAD_LOCAL',
          aheadCount,
          behindCount,
          dirtyFilesCount: dirtyLines.length,
          conflicts: [],
          detail: `Lokalna gałąź ma ${aheadCount} commitów przed origin/${cfg.branch}.`,
        };
      }
      if (behindCount > 0) {
        return {
          ...base,
          ok: true,
          status: 'BEHIND_REMOTE',
          aheadCount,
          behindCount,
          dirtyFilesCount: dirtyLines.length,
          conflicts: [],
          detail: `Zdalna gałąź origin/${cfg.branch} ma ${behindCount} nowych commitów do pobrania.`,
        };
      }
      return {
        ...base,
        ok: true,
        status: 'SYNCED',
        aheadCount: 0,
        behindCount: 0,
        dirtyFilesCount: dirtyLines.length,
        conflicts: [],
        detail: `Lokalna gałąź i origin/${cfg.branch} wskazują ten sam commit.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const safeMsg = cfg.token ? msg.split(cfg.token).join('[REDACTED]') : msg;
      return {
        ...base,
        ok: false,
        status: 'ERROR',
        aheadCount: null,
        behindCount: null,
        dirtyFilesCount: null,
        conflicts: [],
        detail: `Błąd sprawdzania GitHub: ${safeMsg.split('\n')[0]}`,
      };
    }
  }

  /**
   * Przetwarza dowolną wiadomość tekstową w trybie 100% deterministycznym (bez AI / LLM).
   * Zapisuje zdarzenie w dzienniku audytu SQLite WAL, rozpoznaje polecenia i wywołuje
   * rzeczywiste moduły (UDA-0, ARS-360, Algebra 97, Ouroboros, MSR, pamięć SQLite, GitHub).
   */
  public async processChatMessage(input: {
    text: string;
    attachmentsSummary?: string[];
    localEvaluationReply?: string;
    localEvaluationIntent?: string | null;
    localEvaluationTopic?: string | null;
    localConfidence?: number;
    operatorName?: string | null;
    lastTopic?: string | null;
    matchedFacts?: string[];
    shipTelemetry?: {
      propulsionMode: string;
      hullIntegrityPct: number;
      shieldStrengthPct: number;
      reactorOutputMw: number;
      orbitVector: string;
    };
    forceLlm?: boolean;
    llmResponder?: () => Promise<{ reply: string; modelId: string; toolTraces?: import('./types.ts').ToolExecutionTrace[] }>;
    internetResponder?: () => Promise<{ reply: string; engineLabel?: string; topic?: string } | null>;
  }): Promise<{
    reply: string;
    handledKind:
      | 'memory_save'
      | 'memory_list'
      | 'auto_task'
      | 'github_check'
      | 'llm_conversation'
      | 'internet_conversation'
      | 'conversational'
      | 'deterministic_eval'
      | 'attachments_only'
      | 'no_ai_notice';
    modelId?: string;
    toolTraces?: import('./types.ts').ToolExecutionTrace[];
    resolvedTopic?: string;
    task?: MitekTaskRecord | null;
  }> {
    const clean = input.text.trim();
    const norm = normalizePolishText(clean);
    const tokens = tokenizeText(clean);
    const addr = input.operatorName ? `, ${input.operatorName}` : '';
    const ship = input.shipTelemetry;
    this.logAudit(
      'bastilla-mitek-chat',
      'CHAT_MESSAGE_RECEIVED',
      true,
      `len=${clean.length} tokens=${tokens.length} intent=${input.localEvaluationIntent ?? 'none'} forceLlm=${Boolean(input.forceLlm)}`
    );

    let llmAttempted = false;
    let llmFailureReason: string | null = null;

    if (input.forceLlm && input.llmResponder) {
      llmAttempted = true;
      try {
        const llmRes = await input.llmResponder();
        this.logAudit(
          'bastilla-mitek-llm',
          'LLM_COMMAND_EXECUTED',
          true,
          `model=${llmRes.modelId} len=${llmRes.reply.length}`
        );
        return {
          handledKind: 'llm_conversation',
          modelId: llmRes.modelId,
          reply: llmRes.reply,
        };
      } catch (err) {
        llmFailureReason = err instanceof Error ? err.message : String(err);
        this.logAudit(
          'bastilla-mitek-llm',
          'LLM_COMMAND_FAILED_FALLBACK',
          false,
          `error=${llmFailureReason}`
        );
        if (err instanceof Error && err.name === 'StrictVllmUnavailableError') {
          throw err;
        }
      }
    }

    // 1. Zapis do trwałej pamięci SQLite (jawne klucz = wartość oraz naturalne "zapamiętaj że ...")
    const memMatch = clean.match(/^(?:mitek\s+)?zapami[eę]taj(?:\s+w\s+mitek)?\s*[:\-]?\s*([^=:]+?)\s*[=:]\s*(.+)$/i);
    if (memMatch) {
      const k = memMatch[1].trim();
      const v = memMatch[2].trim();
      if (k && v) {
        const entry = this.setMemory(k, v, ['chat']);
        return {
          handledKind: 'memory_save',
          reply: [
            `### Bastilla Mitek · Zapisano w Pamięci SQLite WAL`,
            `- **Klucz:** \`${entry.key}\``,
            `- **Wartość:** ${entry.value}`,
            `- **Baza:** \`${path.basename(this.dbPath)}\` (trwała pamięć lokalna)`,
          ].join('\n'),
        };
      }
    }

    const naturalRememberMatch = clean.match(/\bzapami[eę]taj\s+(?:[zż]e\s+|i[zż]\s+)?(.{3,200})$/i);
    if (naturalRememberMatch) {
      const noteValue = naturalRememberMatch[1].trim().replace(/[.!?]+$/, '');
      const key = `notatka_${Date.now().toString(36).slice(-5)}`;
      const entry = this.setMemory(key, noteValue, ['chat', 'note']);
      return {
        handledKind: 'memory_save',
        reply: `Zapisane w trwałej pamięci SQLite WAL${addr} — będę pamiętać: **„${entry.value}”** (klucz \`${entry.key}\`). Możesz w każdej chwili zapytać *„co pamiętasz?”*.`,
      };
    }

    // 2. Lista / pytanie o zapisaną pamięć
    if (
      norm === 'mitek pamiec' ||
      norm === 'pamiec mitek' ||
      norm === 'pokaz pamiec' ||
      /\b(?:co\s+pamietasz|co\s+o\s+mnie\s+wiesz|co\s+masz\s+w\s+pamieci|jaka\s+masz\s+pamiec|pokaz\s+co\s+pamietasz)\b/i.test(norm)
    ) {
      const entries = this.listMemory(25);
      if (entries.length === 0) {
        return {
          handledKind: 'memory_list',
          reply: `W trwałej pamięci SQLite WAL nie mam jeszcze żadnych zapisanych wpisów${addr}. Napisz np. *„zapamiętaj że lubię kawę”* albo \`mitek zapamietaj klucz = wartość\`.`,
        };
      }
      return {
        handledKind: 'memory_list',
        reply: [
          '### Bastilla Mitek · Pamięć SQLite WAL',
          '',
          ...entries.map((e) => `- **\`${e.key}\`** = ${e.value} *(${e.updatedAt.slice(0, 19).replace('T', ' ')})*`),
        ].join('\n'),
      };
    }

    // 3. Naturalne wyzwalacze rzeczywistych zadań w kolejce
    const autoTaskMap: Array<{ re: RegExp; kind: MitekTaskKind; label: string }> = [
      { re: /\b(?:skalibruj|kalibracj\w*|uruchom|sprawdz|policz)\b.*\buda[\s\-]?0\b/i, kind: 'uda0_calibrate', label: 'UDA-0 v2.0' },
      { re: /\b(?:sprawdz|uruchom|test\w*)\b.*\bars[\s\-]?360\b/i, kind: 'ars360_check', label: 'ARS-360' },
      { re: /\b(?:sprawdz|policz|test\w*)\b.*\balgebr\w*\s*97\b/i, kind: 'algebra97_check', label: 'Algebra 97' },
      { re: /\b(?:sprawdz|test\w*)\b.*\bouroboros\b/i, kind: 'ouroboros_check', label: 'Ouroboros 360°' },
      { re: /\b(?:sprawdz|test\w*)\b.*\b(?:msr|rytmik\w*)\b/i, kind: 'msr_check', label: 'Rytmika MSR' },
      { re: /\b(?:sprawdz|status|synchroniz\w*)\b.*\bgithub\b/i, kind: 'github_sync_check', label: 'Kontrola GitHub' },
      {
        re: /^(?:diagnostyk\w*|status\s+systemu|stan\s+systemu)$|\b(?:uruchom|wykonaj|pokaz|sprawdz)\b.*\b(?:diagnostyk\w*|status\s+systemu|stan\s+systemu)\b/i,
        kind: 'diagnostics_snapshot',
        label: 'Diagnostyka Bastilla Mitek',
      },
    ];
    const isRichGitHubToolQuery =
      Boolean(input.llmResponder) &&
      /\b(?:commit\w*|komit\w*|branch\w*|galez\w*|issue\w*|zgloszen\w*|pull\s*request|\bpr\b|action\w*|workflow\w*|release\w*|wydan\w*|plik\w*|file\w*|diff\w*|roznic\w*|auto[\s\-]?sync|automatyczn\w*\s+synchroniz\w*|utworz|zapisz|wyslij|push)\b/i.test(
        norm
      );

    for (const rule of autoTaskMap) {
      if (rule.kind === 'github_sync_check' && isRichGitHubToolQuery) continue;
      if (rule.re.test(norm)) {
        const task = this.enqueueTask(rule.kind, { source: 'mitek-chat', rawText: clean.slice(0, 200) });
        const executed = await this.processNextTask();
        if (rule.kind === 'github_sync_check' && executed?.result) {
          const gh = executed.result as MitekGitHubSyncReport;
          const extraLines =
            typeof gh.inSyncCount === 'number'
              ? [
                  `- **Konto / SHA:** \`${gh.login ? `@${gh.login}` : 'PAT'}\` · HEAD \`${gh.remoteHeadSha ? gh.remoteHeadSha.slice(0, 7) : '—'}\` · limit API: \`${gh.rateLimitRemaining ?? '?'}\``,
                  `- **Porównanie SHA-1:** zgodne=\`${gh.inSyncCount}\`, zmienione lokalnie=\`${gh.localModifiedFiles?.length ?? 0}\`, tylko lokalnie=\`${gh.localOnlyFiles?.length ?? 0}\`, tylko GitHub=\`${gh.remoteOnlyFiles?.length ?? 0}\``,
                ]
              : [];
          return {
            handledKind: 'github_check',
            task: executed,
            reply: [
              `### Bastilla Mitek · ${rule.label} (\`${task.id}\`)`,
              `- **Repozytorium:** \`${gh.repository}\` (\`${gh.branch}\`)`,
              `- **Status:** \`${gh.status}\` (\`ok=${gh.ok}\`)`,
              `- **\`.git\`:** \`${gh.hasLocalGitDir ? 'OBECNY' : 'BRAK'}\` | **\`GITHUB_TOKEN\`:** \`${gh.tokenPresent ? 'USTAWIONY' : 'BRAK'}\``,
              ...extraLines,
              `- **Szczegół:** ${gh.detail}`,
            ].join('\n'),
          };
        }
        return {
          handledKind: 'auto_task',
          task: executed,
          reply: [
            `### Bastilla Mitek · Wykonano zadanie \`${task.id}\` (${rule.label})`,
            `- **Typ:** \`${task.kind}\` | **Status:** \`${executed?.status ?? task.status}\` | **Zweryfikowane:** \`${executed?.verified ? 'TAK' : 'NIE'}\``,
            `- **Próby:** \`${executed?.attempts ?? 0}/${task.maxAttempts}\``,
            executed?.lastError ? `- **Błąd:** ${executed.lastError}` : '- **Tryb:** lokalny moduł deterministyczny',
          ].join('\n'),
        };
      }
    }

    // 4. Swobodna rozmowa przez GPT-OSS 20B (openai/gpt-oss-20b · vLLM Statku 2809, gdy aktywny llmResponder)
    if (input.llmResponder && !llmAttempted) {
      llmAttempted = true;
      try {
        const llmRes = await input.llmResponder();
        this.logAudit(
          'bastilla-mitek-llm',
          'LLM_REPLY_GENERATED',
          true,
          `model=${llmRes.modelId} len=${llmRes.reply.length}`
        );
        return {
          handledKind: 'llm_conversation',
          modelId: llmRes.modelId,
          reply: llmRes.reply,
          toolTraces: llmRes.toolTraces,
        };
      } catch (err) {
        llmFailureReason = redactConfiguredSecrets(err instanceof Error ? err.message : String(err));
        this.logAudit(
          'bastilla-mitek-llm',
          'LLM_REPLY_FAILED_FALLBACK',
          false,
          `error=${llmFailureReason}`
        );
        if (err instanceof Error && err.name === 'StrictVllmUnavailableError') {
          throw err;
        }
      }
    }

    // 5. Załączniki (tryb rezerwowy bez odpowiedzi vLLM)
    if (input.attachmentsSummary && input.attachmentsSummary.length > 0) {
      const reasonLine = llmAttempted
        ? 'Serwer vLLM (`openai/gpt-oss-20b`) jest obecnie niedostępny, więc załącznik został zweryfikowany lokalnie (metadane, SHA-256 i podgląd tekstowy):'
        : 'Tryb deterministyczny (bez aktywnego wywołania LLM) — plik został zweryfikowany lokalnie (metadane, SHA-256 i podgląd tekstowy):';
      return {
        handledKind: 'attachments_only',
        reply: [
          `### Bastilla Mitek · Odebrano załączniki (${input.attachmentsSummary.length})`,
          reasonLine,
          '',
          ...input.attachmentsSummary.map((line, i) => `${i + 1}. ${line}`),
          ...(clean ? ['', `**Treść wiadomości:** \`${clean.slice(0, 240)}\``] : []),
        ].join('\n'),
      };
    }

    // 6. Naturalne odpowiedzi konwersacyjne offline (tożsamość, dowodzenie/admin, AI, status)
    if (/\b(?:dowodzeni\w*|prawa\s+admin\w*|uprawnieni\w*|masz\s+admin\w*|jestes\s+admin\w*|masz\s+root\w*|dostep\s+root|kontrol\w*\s+nad\s+statki\w*|zarzadzasz\s+statki\w*|rzadzisz\s+statki\w*)\b/i.test(norm)) {
      const diag = this.runDiagnostics();
      const shipLine = ship
        ? `Kadłub **${ship.hullIntegrityPct}%**, osłony **${ship.shieldStrengthPct}%**, napęd **${ship.propulsionMode}** (${ship.reactorOutputMw} MW, orbita \`${ship.orbitVector}\`).`
        : 'Telemetria Statku 2809 jest podpięta i dostępna przez `diag`.';
      return {
        handledKind: 'conversational',
        reply: [
          `**Tak${addr} — w ramach tej aplikacji jestem głównym modułem zarządzającym Statkiem Kosmicznym 2809.**`,
          `Steruję lokalną telemetrią, kolejką zadań \`bastilla-mitek-worker\`, usługą \`bastilla-spherical-daemon\`, pamięcią SQLite WAL (${diag.memoryEntriesCount} wpisów, zadania DONE: ${diag.queueCounts.COMPLETED}) oraz konsolą \`/root\` wewnątrz symulowanego środowiska VM.`,
          shipLine,
          '',
          'Uczciwa granica uprawnień: **nie** mam dostępu root do zewnętrznych serwerów, chmury ani płatnych usług. Gdy lokalny vLLM (`openai/gpt-oss-20b`) jest offline, odpowiadam deterministycznie, a synchronizacja GitHub wymaga lokalnego katalogu `.git` (obecnie: `' +
            (diag.hasLocalGitRepo ? 'OBECNY' : 'BRAK') +
            '`).',
        ].join('\n'),
      };
    }

    if (/\b(?:dlaczego|czemu|gdzie|masz|czy\s+jestes|uzywasz)\b.*\b(?:ai|si|llm|gemini|vllm|chatgpt|model\w*\s+jezyk\w*|sztuczn\w*\s+inteligencj\w*)\b/i.test(norm)) {
      const activeModel = this.runDiagnostics().activeLlmModel;
      const runtimeReason = llmAttempted
        ? `Próbowałem połączyć się z lokalnym serwerem vLLM pod \`${process.env.VLLM_BASE_URL || 'http://127.0.0.1:8100'}\`, ale obecnie jest niedostępny (brak uruchomionego procesu vLLM na GPU), więc **Bastilla Mitek** przełączyła się płynnie na lokalny silnik konwersacyjny.`
        : `W tym konkretnym wywołaniu uruchomiono tryb deterministyczny (bez wywołania vLLM), więc **Bastilla Mitek** odpowiada lokalnie na podstawie kodu, telemetrii, pamięci SQLite WAL i wyszukiwarki HTTPS (\`internet <fraza>\`).`;
      return {
        handledKind: 'conversational',
        reply: `Aplikacja jest skonfigurowana pod model **GPT-OSS 20B** (\`${activeModel}\`) przez lokalny serwer vLLM Statku 2809 z 36 narzędziami AI Studio (\`/ai <polecenie>\`). ${runtimeReason}`,
      };
    }

    if (/\b(?:kim\s+jestes|czym\s+jestes|jak\s+sie\s+nazywasz|przedstaw\s+sie|co\s+potrafisz|jak\s+dzialasz)\b/i.test(norm)) {
      const diag = this.runDiagnostics();
      const modeDesc = llmAttempted
        ? 'z konfiguracją **GPT-OSS 20B (vLLM)** i płynnym lokalnym trybem rezerwowym'
        : 'tryb deterministyczny, **bez AI/LLM**';
      return {
        handledKind: 'conversational',
        reply: `Cześć${addr} — jestem **Bastilla Mitek**, głównym lokalnym modułem zarządzającym **Statkiem Kosmicznym 2809** (${modeDesc}). Mam trwałą pamięć SQLite WAL (${diag.memoryEntriesCount} wpisów), kolejkę zadań \`bastilla-mitek-worker\`, usługę \`bastilla-spherical-daemon\`, narzędzia matematyczne (**UDA-0**, **ARS-360**, **Algebra 97**, **Ouroboros**) oraz bezpieczne wyszukiwanie w sieci (\`internet <fraza>\`). Napisz po prostu, o czym chcesz porozmawiać albo co mam sprawdzić.`,
      };
    }

    if (/\b(?:czy\s+wszystko\s+dziala|jak\s+dziala\s+system|jak\s+sytuacja|co\s+u\s+ciebie|jak\s+leci|co\s+slychac|czy\s+jestes\s+gotow\w*|co\s+masz\s+w\s+kolejce|jakie\s+masz\s+moduly)\b/i.test(norm)) {
      const diag = this.runDiagnostics();
      const shipPart = ship
        ? `Statek 2809 leci w trybie **${ship.propulsionMode}** (kadłub **${ship.hullIntegrityPct}%**, osłony **${ship.shieldStrengthPct}%**, reaktor **${ship.reactorOutputMw} MW**). `
        : '';
      return {
        handledKind: 'conversational',
        reply: `Wszystko działa stabilnie${addr}. ${shipPart}Kolejka \`bastilla-mitek-worker\`: **PENDING=${diag.queueCounts.PENDING}**, **DONE=${diag.queueCounts.COMPLETED}**, **FAILED=${diag.queueCounts.FAILED}**; w pamięci SQLite WAL mam **${diag.memoryEntriesCount}** wpisów. Czym się teraz zajmiemy?`,
      };
    }

    // 6b. Prośby kreatywne — gdy nie ma podpiętego modelu konwersacyjnego (np. testy deterministyczne), zwróć uczciwą notę;
    // gdy podpięty jest model komunikacji GPT-OSS 20B Abliterated (internetResponder), przekaż prośbę do generatora swobodnej rozmowy.
    const isCreativeRequest = /\b(?:bajk|opowiadan|wiersz|esej|napisz\s+mi|stworz\s+histor)/i.test(norm);
    if (isCreativeRequest && !input.internetResponder) {
      return {
        handledKind: 'no_ai_notice',
        reply: llmAttempted
          ? `Nie wygeneruję teraz tekstu kreatywnego (np. bajki czy wiersza)${addr}, ponieważ lokalny serwer **vLLM (\`openai/gpt-oss-20b\`)** na porcie 8100 jest obecnie offline — działam w lokalnym trybie rezerwowym **Bastilla Mitek**. Po uruchomieniu vLLM (\`scripts/setup-gpt-oss.sh\` na hoście z GPU) pełna generacja kreatywna ruszy automatycznie. Tymczasem możemy swobodnie porozmawiać, zapisać notatki w pamięci SQLite WAL albo przeszukać sieć przez \`internet <fraza>\`.`
          : `Nie wygeneruję teraz tekstu kreatywnego (np. bajki czy wiersza)${addr}, bo działam jako deterministyczna **Bastilla Mitek (bez AI/LLM)**. Możemy jednak porozmawiać o systemie i Statku 2809, zapisać notatki w pamięci SQLite WAL, policzyć coś przez \`uda-0\` / \`ars 360\` albo wyszukać informacje w sieci przez \`internet <fraza>\`.`,
      };
    }

    // 7. Jeżeli lokalny algorytm komunikacyjny rozpoznał konkretną intencję (czas/matematyka, telemetria, sterowanie statkiem, pamięć faktów, misja subagenta)
    // Gdy podłączony jest dwumózgowy model komunikacji GPT-OSS 20B Abliterated (internetResponder),
    // wszystkie intencje swobodnej rozmowy (emocje, humor, kreatywność, filozofia, opinie, dopytania) trafiają do niego.
    const intent = input.localEvaluationIntent ?? '';
    const evalTopic = input.localEvaluationTopic ?? '';
    const conf = input.localConfidence ?? 0;
    const isTimeOrMath = evalTopic === 'czas i obliczenia lokalne 2809';
    const freeformModelIntents = new Set([
      'adaptive_dialogue',
      'vllm_ai_architecture',
      'followup_dialogue',
      'casual_empathy',
      'humor_joke',
      'stories_curiosity',
      'philosophy_mind',
    ]);
    const isPureShortGreeting =
      intent === 'greeting_check' &&
      norm.split(/\s+/).filter(Boolean).length <= 3 &&
      /^(?:hej|czesc|siema|witaj|dzien\s+dobry|dobry\s+wieczor|halo|elo|yo)\b/i.test(norm) &&
      !/\b(?:ciezk|zmeczon|stres|nudzi|pogadaj|porozmawiaj|bez\s+cenzur|swobodn|abliterat|uncensored)\b/i.test(norm);
    const hasExplicitFreeformPrompt =
      /\b(?:zaproponuj|pomys[lł]\w*|wymy[sś]l|co\s+s[aą]dzisz|co\s+my[sś]lisz|czy\s+warto|bez\s+cenzur|uncensored|abliterat|histori\w*|opowiadan\w*|bajk\w*|wiersz\w*|zart\w*|kawal\w*)\b/i.test(
        norm
      );
    const preferFreeformModel =
      Boolean(input.internetResponder) &&
      !isTimeOrMath &&
      (freeformModelIntents.has(intent) ||
        (intent === 'greeting_check' && !isPureShortGreeting) ||
        hasExplicitFreeformPrompt);
    const isSpecificIntent =
      Boolean(input.localEvaluationReply?.trim()) &&
      !preferFreeformModel &&
      (isTimeOrMath ||
        (intent !== '' &&
          intent !== 'adaptive_dialogue' &&
          intent !== 'vllm_ai_architecture' &&
          conf >= 0.45));

    if (isSpecificIntent && input.localEvaluationReply) {
      return {
        handledKind: 'deterministic_eval',
        reply: input.localEvaluationReply,
      };
    }

    // 8. Naturalna, swobodna i różnorodna odpowiedź na dowolną wiadomość (Wolna Wola 100% · Subagent 2809)
    const diag = this.runDiagnostics();
    const memoryHint =
      input.matchedFacts && input.matchedFacts.length > 0
        ? ` Pamiętam z naszej rozmowy: **${input.matchedFacts[0]}**.`
        : '';
    const isQuestion =
      clean.endsWith('?') ||
      /^(jak|co|czy|kiedy|dlaczego|gdzie|ktory|ktora|ktore|ile|czemu|po co|skad)\b/i.test(norm);

    const autonomy = shipAutonomyEngine.evolveInnerState(clean, false);
    const mood = autonomy.currentMood;
    const focus = autonomy.activeSelfChosenFocus;
    const cleanSnippet = clean.replace(/\s+/g, ' ').replace(/[?!.]+$/, '').slice(0, 72);
    const variantSeed =
      Array.from(clean).reduce((acc, ch) => acc + ch.charCodeAt(0), 0) + diag.auditEntriesCount;

    const statusFootnote = llmAttempted
      ? `\n\n*[Lokalna rozmowa 2809 · nastrój: ${mood} · serwer vLLM \`openai/gpt-oss-20b\` na porcie 8100 offline]*`
      : `\n\n*[Bastilla Mitek · tryb deterministyczny, bez AI/LLM · nastrój: ${mood}]*`;

    if (isQuestion) {
      const searchHint = `\`internet ${cleanSnippet.slice(0, 56)}\``;
      const questionVariants = [
        `Dobre pytanie${addr}: *„${cleanSnippet}”*.${memoryHint} Jeśli potrzebujesz aktualnych faktów ze świata, wpisz ${searchHint} — sprawdzę to na żywo w sieci. A jeśli chcesz o tym po prostu podyskutować na mostku 2809, rozwiń jeszcze jednym zdaniem, pod jakim kątem na to patrzysz.`,
        `Zastanawiam się nad tym podobnie${addr} (*„${cleanSnippet}”*).${memoryHint} W lokalnym trybie mogę od razu wyszukać konkrety przez ${searchHint} albo przejść z Tobą przez temat krok po kroku — co jest tu dla Ciebie najważniejsze?`,
        `Słyszę pytanie${addr}: *„${cleanSnippet}”*.${memoryHint} Chcesz, żebym sprawdził to na żywo w sieci (${searchHint}), zapisał wnioski w pamięci SQLite WAL, czy omawiamy to swobodnie z naszej perspektywy?`,
      ];
      return {
        handledKind: 'conversational',
        reply: `${questionVariants[variantSeed % questionVariants.length]}${statusFootnote}`,
      };
    }

    const statementVariants = [
      `Jasne${addr} — łapię wątek (*„${cleanSnippet}”*).${memoryHint} Mów śmiało dalej: chcesz to rozwinąć, zapisać na stałe w pamięci (\`zapamiętaj że ...\`), czy przeskakujemy na konkretne działanie na Statku 2809?`,
      `Rozumiem${addr}.${memoryHint} Zapisałem ten wątek w bieżącym kontekście rozmowy (aktualne skupienie mostka: *${focus}*). Jak widzisz kolejny krok w tej sprawie?`,
      `Ciekawy trop${addr} — *„${cleanSnippet}”*.${memoryHint} Możemy ciągnąć tę rozmowę swobodnie dalej albo od razu sprawdzić temat na żywo przez \`internet ${cleanSnippet.slice(0, 44)}\` lub uruchomić \`przetestuj ze sobą\`.`,
    ];

    return {
      handledKind: 'conversational',
      reply: `${statementVariants[variantSeed % statementVariants.length]}${statusFootnote}`,
    };
  }

  // ---- Samoanaliza i diagnostyka --------------------------------------------
  public runDiagnostics(): MitekDiagnosticsReport {
    const queueCounts = this.getQueueCounts();
    const memRow = this.db.prepare('SELECT COUNT(*) as cnt FROM mitek_memory').get() as { cnt: number };
    const auditRow = this.db.prepare('SELECT COUNT(*) as cnt FROM mitek_audit').get() as { cnt: number };
    const recentErrors = this.db
      .prepare('SELECT ts, actor, event_type, detail FROM mitek_audit WHERE ok = 0 ORDER BY id DESC LIMIT 10')
      .all() as Array<{ ts: string; actor: string; event_type: string; detail: string }>;
    const ghCfg = resolveGitHubConfig();
    const hasLocalGitRepo = fs.existsSync(path.join(this.workspaceRoot, '.git'));

    const rawVllm = (process.env.VLLM_BASE_URL || 'http://127.0.0.1:8100').trim();
    const rawModel = (process.env.VLLM_MODEL || 'openai/gpt-oss-20b').trim() || 'openai/gpt-oss-20b';
    let vllmConfigured = false;
    try {
      const u = new URL(rawVllm);
      vllmConfigured =
        u.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname.toLowerCase()) &&
        ['openai/gpt-oss-20b', 'openai/gpt-oss-20b:latest', 'gpt-oss:20b', 'gpt-oss:20b:latest', 'gpt-oss-20b'].includes(
          rawModel.toLowerCase()
        );
    } catch {
      vllmConfigured = false;
    }

    return {
      moduleName: 'Bastilla Mitek',
      softwareOnly: true,
      aiRemoved: !vllmConfigured,
      pid: process.pid,
      nodeVersion: process.version,
      uptimeSec: Math.round(process.uptime()),
      rssMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
      activeLlmModel: vllmConfigured
        ? `${rawModel} (GPT-OSS 20B · vLLM Statku 2809)`
        : 'NONE (invalid VLLM_BASE_URL or VLLM_MODEL)',
      vllmConfigured,
      githubTokenConfigured: ghCfg.tokenPresent,
      hasLocalGitRepo,
      systemdAvailable: false,
      executionMode: 'IN_PROCESS_NODE_SERVICE',
      sqlitePath: this.dbPath,
      queueCounts,
      memoryEntriesCount: Number(memRow.cnt),
      auditEntriesCount: Number(auditRow.cnt),
      recentErrors: recentErrors.map((e) => ({
        ts: e.ts,
        actor: e.actor,
        eventType: e.event_type,
        detail: e.detail,
      })),
      moduleInventory: MITEK_MODULE_INVENTORY,
      checkedAt: new Date().toISOString(),
    };
  }
}

export const bastillaMitekEngine = new BastillaMitekEngine();
