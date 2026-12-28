import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  canonicalStringify,
  sha256,
  type MeshCommitInput,
  type MeshEntry,
  type MeshIntegrityReport,
  type MeshRollbackResult,
} from './types';

export const GENESIS_HASH = '0'.repeat(64);

export class MeshConflictError extends Error {
  constructor(
    public readonly expectedHeadHash: string,
    public readonly actualHeadHash: string
  ) {
    super(
      `Mesh CAS conflict: expected head=${expectedHeadHash.slice(0, 12)}..., actual=${actualHeadHash.slice(0, 12)}...`
    );
    this.name = 'MeshConflictError';
  }
}

interface RawLedgerRow {
  seq: number;
  prev_hash: string;
  state_hash: string;
  agent_id: string;
  task_id: string;
  state_key: string;
  state_value_json: string;
  depends_on_json: string;
  evidence_digest: string;
  rollback_of_seq: number | null;
  created_at: string;
}

function rowToEntry(row: RawLedgerRow): MeshEntry {
  return {
    seq: Number(row.seq),
    prevHash: row.prev_hash,
    stateHash: row.state_hash,
    agentId: row.agent_id,
    taskId: row.task_id,
    stateKey: row.state_key,
    stateValue: JSON.parse(row.state_value_json),
    dependsOnSeqs: JSON.parse(row.depends_on_json) as number[],
    evidenceDigest: row.evidence_digest,
    rollbackOfSeq: row.rollback_of_seq === null ? null : Number(row.rollback_of_seq),
    createdAt: row.created_at,
  };
}

function computeEntryHash(fields: {
  seq: number;
  prevHash: string;
  agentId: string;
  taskId: string;
  stateKey: string;
  stateValue: unknown;
  dependsOnSeqs: number[];
  evidenceDigest: string;
  rollbackOfSeq: number | null;
  createdAt: string;
}): string {
  return sha256(canonicalStringify(fields));
}

/**
 * WAL-Backed Cryptographically Verifiable State Mesh (SQLite WAL + SHA-256 Hash Chain).
 * Eliminates multi-agent race conditions via BEGIN IMMEDIATE + Optimistic CAS,
 * and supports deterministic point-in-time state reconstruction and rollback.
 */
export class DeterministicStateMesh {
  private readonly db: DatabaseSync;
  private readonly walMode: string;

  constructor(public readonly dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    const modeRow = this.db.prepare('PRAGMA journal_mode = WAL').get() as
      | { journal_mode?: string }
      | undefined;
    this.walMode = String(modeRow?.journal_mode || 'memory');
    this.db.exec(`
      PRAGMA synchronous = FULL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS mesh_ledger (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        prev_hash TEXT NOT NULL,
        state_hash TEXT NOT NULL UNIQUE,
        agent_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        state_key TEXT NOT NULL,
        state_value_json TEXT NOT NULL,
        depends_on_json TEXT NOT NULL,
        evidence_digest TEXT NOT NULL,
        rollback_of_seq INTEGER,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mesh_kv (
        state_key TEXT PRIMARY KEY,
        state_value_json TEXT NOT NULL,
        head_seq INTEGER NOT NULL,
        state_hash TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  getHead(): { seq: number; hash: string } {
    const row = this.db
      .prepare('SELECT seq, state_hash FROM mesh_ledger ORDER BY seq DESC LIMIT 1')
      .get() as { seq: number; state_hash: string } | undefined;
    if (!row) {
      return { seq: 0, hash: GENESIS_HASH };
    }
    return { seq: Number(row.seq), hash: row.state_hash };
  }

  getValue<T = unknown>(stateKey: string): T | undefined {
    const row = this.db
      .prepare('SELECT state_value_json FROM mesh_kv WHERE state_key = ?')
      .get(stateKey) as { state_value_json: string } | undefined;
    return row ? (JSON.parse(row.state_value_json) as T) : undefined;
  }

  getAllActiveState(): Record<string, unknown> {
    const rows = this.db
      .prepare('SELECT state_key, state_value_json FROM mesh_kv ORDER BY state_key ASC')
      .all() as Array<{ state_key: string; state_value_json: string }>;
    const out: Record<string, unknown> = {};
    for (const row of rows) {
      out[row.state_key] = JSON.parse(row.state_value_json);
    }
    return out;
  }

  listEntries(limit = 100): MeshEntry[] {
    const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit)));
    const rows = this.db
      .prepare('SELECT * FROM mesh_ledger ORDER BY seq ASC LIMIT ?')
      .all(safeLimit) as unknown as RawLedgerRow[];
    return rows.map(rowToEntry);
  }

  appendCommit(input: MeshCommitInput): MeshEntry {
    const dependsOnSeqs = [...(input.dependsOnSeqs ?? [])].sort((a, b) => a - b);
    const rollbackOfSeq = input.rollbackOfSeq ?? null;
    const createdAt = new Date().toISOString();
    const stateValueJson = canonicalStringify(input.stateValue ?? null);
    const canonicalValue = JSON.parse(stateValueJson);
    const dependsOnJson = JSON.stringify(dependsOnSeqs);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const head = this.getHead();
      if (input.expectedHeadHash && input.expectedHeadHash !== head.hash) {
        throw new MeshConflictError(input.expectedHeadHash, head.hash);
      }

      for (const depSeq of dependsOnSeqs) {
        const exists = this.db
          .prepare('SELECT 1 AS ok FROM mesh_ledger WHERE seq = ?')
          .get(depSeq) as { ok?: number } | undefined;
        if (!exists?.ok) {
          throw new Error(`Missing dependency commit seq=${depSeq} in mesh_ledger`);
        }
      }

      const nextSeq = head.seq + 1;
      const stateHash = computeEntryHash({
        seq: nextSeq,
        prevHash: head.hash,
        agentId: input.agentId,
        taskId: input.taskId,
        stateKey: input.stateKey,
        stateValue: canonicalValue,
        dependsOnSeqs,
        evidenceDigest: input.evidenceDigest,
        rollbackOfSeq,
        createdAt,
      });

      this.db
        .prepare(
          `INSERT INTO mesh_ledger (
            seq, prev_hash, state_hash, agent_id, task_id, state_key,
            state_value_json, depends_on_json, evidence_digest, rollback_of_seq, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          nextSeq,
          head.hash,
          stateHash,
          input.agentId,
          input.taskId,
          input.stateKey,
          stateValueJson,
          dependsOnJson,
          input.evidenceDigest,
          rollbackOfSeq,
          createdAt
        );

      this.db
        .prepare(
          `INSERT INTO mesh_kv (state_key, state_value_json, head_seq, state_hash, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(state_key) DO UPDATE SET
             state_value_json = excluded.state_value_json,
             head_seq = excluded.head_seq,
             state_hash = excluded.state_hash,
             updated_at = excluded.updated_at`
        )
        .run(input.stateKey, stateValueJson, nextSeq, stateHash, createdAt);

      this.db.exec('COMMIT');

      return {
        seq: nextSeq,
        prevHash: head.hash,
        stateHash,
        agentId: input.agentId,
        taskId: input.taskId,
        stateKey: input.stateKey,
        stateValue: canonicalValue,
        dependsOnSeqs,
        evidenceDigest: input.evidenceDigest,
        rollbackOfSeq,
        createdAt,
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  /**
   * Reconstructs exact deterministic state map as of sequence `targetSeq`
   * by replaying verified entries (including prior rollback checkpoints).
   */
  getSnapshotAt(targetSeq: number): Map<string, { value: unknown; seq: number; stateHash: string }> {
    const rows = this.db
      .prepare('SELECT * FROM mesh_ledger WHERE seq <= ? ORDER BY seq ASC')
      .all(targetSeq) as unknown as RawLedgerRow[];
    const state = new Map<string, { value: unknown; seq: number; stateHash: string }>();

    for (const row of rows) {
      const entry = rowToEntry(row);
      if (entry.rollbackOfSeq !== null && entry.stateKey === '__mesh_rollback__') {
        const restored = this.getSnapshotAt(entry.rollbackOfSeq);
        state.clear();
        for (const [k, v] of restored.entries()) {
          state.set(k, v);
        }
      } else {
        state.set(entry.stateKey, {
          value: entry.stateValue,
          seq: entry.seq,
          stateHash: entry.stateHash,
        });
      }
    }
    return state;
  }

  /**
   * Deterministically rolls back `mesh_kv` to `targetSeq` inside a transaction
   * and appends an immutable cryptographic rollback checkpoint commit.
   */
  rollbackToSequence(targetSeq: number, requestedBy: string, reason: string): MeshRollbackResult {
    const targetRow = this.db
      .prepare('SELECT seq FROM mesh_ledger WHERE seq = ?')
      .get(targetSeq) as { seq?: number } | undefined;
    if (!targetRow?.seq) {
      throw new Error(`Cannot rollback: sequence seq=${targetSeq} does not exist`);
    }

    const snapshot = this.getSnapshotAt(targetSeq);
    const createdAt = new Date().toISOString();
    const rollbackPayload = { targetSeq, requestedBy, reason, restoredKeys: snapshot.size };
    const rollbackValueJson = canonicalStringify(rollbackPayload);
    const evidenceDigest = sha256(rollbackValueJson);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const head = this.getHead();
      const nextSeq = head.seq + 1;
      const stateHash = computeEntryHash({
        seq: nextSeq,
        prevHash: head.hash,
        agentId: requestedBy,
        taskId: `rollback:${targetSeq}`,
        stateKey: '__mesh_rollback__',
        stateValue: JSON.parse(rollbackValueJson),
        dependsOnSeqs: [targetSeq],
        evidenceDigest,
        rollbackOfSeq: targetSeq,
        createdAt,
      });

      this.db.exec('DELETE FROM mesh_kv');
      const insertKv = this.db.prepare(
        `INSERT INTO mesh_kv (state_key, state_value_json, head_seq, state_hash, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const [key, item] of snapshot.entries()) {
        insertKv.run(key, canonicalStringify(item.value), item.seq, item.stateHash, createdAt);
      }

      this.db
        .prepare(
          `INSERT INTO mesh_ledger (
            seq, prev_hash, state_hash, agent_id, task_id, state_key,
            state_value_json, depends_on_json, evidence_digest, rollback_of_seq, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          nextSeq,
          head.hash,
          stateHash,
          requestedBy,
          `rollback:${targetSeq}`,
          '__mesh_rollback__',
          rollbackValueJson,
          JSON.stringify([targetSeq]),
          evidenceDigest,
          targetSeq,
          createdAt
        );

      this.db.exec('COMMIT');
      const walCheckpointed = this.checkpointWal();

      return {
        ok: true,
        rolledBackToSeq: targetSeq,
        newCommitSeq: nextSeq,
        newHeadHash: stateHash,
        restoredKeysCount: snapshot.size,
        walCheckpointed,
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  /** Walks the entire hash chain from seq=1..head and checks cryptographic integrity. */
  verifyIntegrity(): MeshIntegrityReport {
    const rows = this.db
      .prepare('SELECT * FROM mesh_ledger ORDER BY seq ASC')
      .all() as unknown as RawLedgerRow[];

    let expectedPrevHash = GENESIS_HASH;
    let expectedSeq = 1;

    for (const row of rows) {
      const entry = rowToEntry(row);
      if (entry.seq !== expectedSeq) {
        return {
          valid: false,
          totalEntries: rows.length,
          headSeq: expectedSeq - 1,
          headHash: expectedPrevHash,
          walMode: this.walMode,
          brokenAtSeq: entry.seq,
          reason: `Sequence gap: expected seq=${expectedSeq}, got seq=${entry.seq}`,
        };
      }
      if (entry.prevHash !== expectedPrevHash) {
        return {
          valid: false,
          totalEntries: rows.length,
          headSeq: entry.seq - 1,
          headHash: expectedPrevHash,
          walMode: this.walMode,
          brokenAtSeq: entry.seq,
          reason: `Broken prevHash link at seq=${entry.seq}`,
        };
      }

      const recomputed = computeEntryHash({
        seq: entry.seq,
        prevHash: entry.prevHash,
        agentId: entry.agentId,
        taskId: entry.taskId,
        stateKey: entry.stateKey,
        stateValue: entry.stateValue,
        dependsOnSeqs: entry.dependsOnSeqs,
        evidenceDigest: entry.evidenceDigest,
        rollbackOfSeq: entry.rollbackOfSeq,
        createdAt: entry.createdAt,
      });

      if (recomputed !== entry.stateHash) {
        return {
          valid: false,
          totalEntries: rows.length,
          headSeq: entry.seq - 1,
          headHash: expectedPrevHash,
          walMode: this.walMode,
          brokenAtSeq: entry.seq,
          reason: `Tampered payload detected: SHA-256 mismatch at seq=${entry.seq}`,
        };
      }

      expectedPrevHash = entry.stateHash;
      expectedSeq++;
    }

    return {
      valid: true,
      totalEntries: rows.length,
      headSeq: rows.length,
      headHash: expectedPrevHash,
      walMode: this.walMode,
      brokenAtSeq: null,
      reason: null,
    };
  }

  checkpointWal(): boolean {
    if (this.dbPath === ':memory:') return true;
    const res = this.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get() as
      | { busy?: number }
      | undefined;
    return res ? Number(res.busy ?? 0) === 0 : true;
  }

  close(): void {
    this.db.close();
  }

  /** Exposed strictly for tamper-detection tests */
  unsafeRawExecForTest(sql: string, ...params: Array<string | number | null>): void {
    this.db.prepare(sql).run(...params);
  }
}
