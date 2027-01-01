import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ChatChannel, ChatMessage } from '../src/lib/types';

export interface BackgroundTask {
  id: string;
  name: string;
  command: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  retries: number;
  maxRetries: number;
  lastOutput: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentMemoryEntry {
  key: string;
  value: string;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.env.BASTILLA_DATA_DIR || path.join(process.cwd(), 'data'));
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'bastilla-state.db');

const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'bastilla',
    provider TEXT,
    model_id TEXT,
    requested_agent TEXT,
    fallback_used INTEGER DEFAULT 0,
    fallback_reason TEXT,
    latency_ms INTEGER,
    execution_details TEXT,
    timestamp TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agent_memory (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS task_queue (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    command TEXT NOT NULL,
    status TEXT NOT NULL,
    retries INTEGER DEFAULT 0,
    max_retries INTEGER DEFAULT 3,
    last_output TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS operator_auth (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS operator_sessions (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
`);

try {
  db.exec(`ALTER TABLE chat_messages ADD COLUMN channel TEXT NOT NULL DEFAULT 'bastilla'`);
} catch {
  // Column already exists
}

export function getDatabasePath(): string {
  return DB_PATH;
}

export function getClaimedOperatorHash(): string | null {
  const row = db
    .prepare('SELECT password_hash FROM operator_auth WHERE id = 1')
    .get() as { password_hash?: string } | undefined;
  return row?.password_hash ? String(row.password_hash) : null;
}

export function claimOperatorHashOnce(passwordHash: string): boolean {
  const res = db
    .prepare('INSERT OR IGNORE INTO operator_auth (id, password_hash, created_at) VALUES (1, ?, ?)')
    .run(passwordHash, new Date().toISOString());
  return Number(res.changes) > 0;
}

export function saveOperatorSession(tokenHash: string, expiresAt: number): void {
  db.prepare(
    'INSERT OR REPLACE INTO operator_sessions (token_hash, expires_at, created_at) VALUES (?, ?, ?)'
  ).run(tokenHash, expiresAt, new Date().toISOString());
}

export function hasValidOperatorSession(tokenHash: string, now = Date.now()): boolean {
  const row = db
    .prepare('SELECT expires_at FROM operator_sessions WHERE token_hash = ?')
    .get(tokenHash) as { expires_at?: number } | undefined;
  if (!row || typeof row.expires_at !== 'number') return false;
  if (row.expires_at <= now) {
    db.prepare('DELETE FROM operator_sessions WHERE token_hash = ?').run(tokenHash);
    return false;
  }
  return true;
}

export function deleteOperatorSession(tokenHash: string): void {
  db.prepare('DELETE FROM operator_sessions WHERE token_hash = ?').run(tokenHash);
}

export function pruneExpiredOperatorSessions(now = Date.now()): void {
  db.prepare('DELETE FROM operator_sessions WHERE expires_at <= ?').run(now);
}

const INVALID_CHAT_STUBS = new Set(['Brak odpowiedzi tekstowej z modelu Gemini.']);

export function isInvalidChatStub(msg: Pick<ChatMessage, 'role' | 'content'>): boolean {
  const trimmed = String(msg.content || '').trim();
  if (!trimmed) return true;
  return msg.role === 'assistant' && INVALID_CHAT_STUBS.has(trimmed);
}

function normalizeChatChannel(raw: unknown): ChatChannel {
  return raw === 'ars28' ? 'ars28' : 'bastilla';
}

export function isRapidDuplicateMessage(
  candidate: Pick<ChatMessage, 'id' | 'role' | 'content' | 'timestamp' | 'channel'>,
  existing: Array<Pick<ChatMessage, 'id' | 'role' | 'content' | 'timestamp' | 'channel'>>,
  windowMs = 15000
): boolean {
  const candidateText = String(candidate.content || '').trim();
  const candidateTime = Date.parse(candidate.timestamp);
  const candidateChannel = normalizeChatChannel(candidate.channel);

  return existing.some((item) => {
    if (item.id === candidate.id) return true;
    if (normalizeChatChannel(item.channel) !== candidateChannel) return false;
    if (item.role !== candidate.role) return false;
    if (String(item.content || '').trim() !== candidateText) return false;
    const itemTime = Date.parse(item.timestamp);
    if (Number.isNaN(candidateTime) || Number.isNaN(itemTime)) return false;
    return Math.abs(candidateTime - itemTime) <= windowMs;
  });
}

export function deduplicateChatMessages(messages: ChatMessage[], windowMs = 15000): ChatMessage[] {
  const result: ChatMessage[] = [];
  for (const msg of messages) {
    if (isInvalidChatStub(msg)) continue;
    if (isRapidDuplicateMessage(msg, result, windowMs)) continue;
    result.push(msg);
  }
  return result;
}

export function listChatMessages(): ChatMessage[] {
  const rows = db
    .prepare(
      `SELECT id, role, content, channel, provider, model_id, requested_agent, fallback_used, fallback_reason, latency_ms, execution_details, timestamp
       FROM chat_messages ORDER BY timestamp ASC, rowid ASC`
    )
    .all() as Array<Record<string, unknown>>;

  const mapped: ChatMessage[] = rows.map((r) => ({
    id: String(r.id),
    role: r.role === 'user' ? 'user' : 'assistant',
    content: String(r.content),
    channel: normalizeChatChannel(r.channel),
    provider: r.provider ? String(r.provider) : undefined,
    modelId: r.model_id ? String(r.model_id) : undefined,
    requestedAgent: r.requested_agent ? String(r.requested_agent) : undefined,
    fallbackUsed: Boolean(r.fallback_used),
    fallbackReason: r.fallback_reason ? String(r.fallback_reason) : null,
    latencyMs: typeof r.latency_ms === 'number' ? r.latency_ms : undefined,
    executionDetails: r.execution_details
      ? JSON.parse(String(r.execution_details))
      : undefined,
    timestamp: String(r.timestamp),
  }));

  return deduplicateChatMessages(mapped);
}

export function saveChatMessage(msg: ChatMessage) {
  if (isInvalidChatStub(msg)) return;
  db.prepare(
    `INSERT OR REPLACE INTO chat_messages
      (id, role, content, channel, provider, model_id, requested_agent, fallback_used, fallback_reason, latency_ms, execution_details, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    msg.id,
    msg.role,
    msg.content,
    normalizeChatChannel(msg.channel),
    msg.provider ?? null,
    msg.modelId ?? null,
    msg.requestedAgent ?? null,
    msg.fallbackUsed ? 1 : 0,
    msg.fallbackReason ?? null,
    msg.latencyMs ?? null,
    msg.executionDetails ? JSON.stringify(msg.executionDetails) : null,
    msg.timestamp
  );
}

export function syncClientChatMessages(clientMessages: ChatMessage[]): {
  inserted: number;
  messages: ChatMessage[];
} {
  let inserted = 0;
  if (Array.isArray(clientMessages)) {
    const existing = listChatMessages();
    const stmt = db.prepare(
      `INSERT OR IGNORE INTO chat_messages
        (id, role, content, channel, provider, model_id, requested_agent, fallback_used, fallback_reason, latency_ms, execution_details, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const msg of clientMessages) {
      if (!msg || !msg.id || !msg.content || !msg.timestamp) continue;
      if (isInvalidChatStub(msg)) continue;
      if (isRapidDuplicateMessage(msg, existing)) continue;

      const channel = normalizeChatChannel(msg.channel);
      const res = stmt.run(
        msg.id,
        msg.role === 'user' ? 'user' : 'assistant',
        msg.content,
        channel,
        msg.provider ?? null,
        msg.modelId ?? null,
        msg.requestedAgent ?? null,
        msg.fallbackUsed ? 1 : 0,
        msg.fallbackReason ?? null,
        msg.latencyMs ?? null,
        msg.executionDetails ? JSON.stringify(msg.executionDetails) : null,
        msg.timestamp
      );
      if (res.changes > 0) {
        inserted++;
        existing.push({ ...msg, channel });
      }
    }
  }
  return { inserted, messages: listChatMessages() };
}

export function maintainBastillaDatabase() {
  pruneExpiredOperatorSessions();
  db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
}

export function checkpointDatabase() {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  return {
    walCheckpointed: true,
    dbPath: DB_PATH,
    messagesCount: listChatMessages().length,
    memoryCount: listAgentMemory().length,
    tasksCount: listBackgroundTasks().length,
  };
}

export function clearChatMessages(channel?: ChatChannel) {
  if (channel) {
    db.prepare('DELETE FROM chat_messages WHERE channel = ?').run(normalizeChatChannel(channel));
    return;
  }
  db.exec('DELETE FROM chat_messages');
}

export function listAgentMemory(): AgentMemoryEntry[] {
  const rows = db
    .prepare('SELECT key, value, updated_at FROM agent_memory ORDER BY updated_at DESC')
    .all() as Array<{ key: string; value: string; updated_at: string }>;
  return rows.map((r) => ({ key: r.key, value: r.value, updatedAt: r.updated_at }));
}

export function upsertAgentMemory(key: string, value: string) {
  db.prepare(
    'INSERT OR REPLACE INTO agent_memory (key, value, updated_at) VALUES (?, ?, ?)'
  ).run(key, value, new Date().toISOString());
}

export function listBackgroundTasks(): BackgroundTask[] {
  const rows = db
    .prepare('SELECT * FROM task_queue ORDER BY created_at DESC LIMIT 50')
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    command: String(r.command),
    status: (String(r.status) as BackgroundTask['status']) || 'pending',
    retries: Number(r.retries) || 0,
    maxRetries: Number(r.max_retries) || 3,
    lastOutput: String(r.last_output || ''),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  }));
}

export function enqueueTask(name: string, command: string, maxRetries = 3): BackgroundTask {
  const now = new Date().toISOString();
  const task: BackgroundTask = {
    id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    command,
    status: 'pending',
    retries: 0,
    maxRetries,
    lastOutput: '',
    createdAt: now,
    updatedAt: now,
  };
  db.prepare(
    `INSERT INTO task_queue (id, name, command, status, retries, max_retries, last_output, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    task.id,
    task.name,
    task.command,
    task.status,
    task.retries,
    task.maxRetries,
    task.lastOutput,
    task.createdAt,
    task.updatedAt
  );
  return task;
}

export function updateTaskResult(
  id: string,
  status: BackgroundTask['status'],
  lastOutput: string,
  retries: number
) {
  db.prepare(
    'UPDATE task_queue SET status = ?, last_output = ?, retries = ?, updated_at = ? WHERE id = ?'
  ).run(status, lastOutput, retries, new Date().toISOString(), id);
}

function scrubSecretsInValue(val: string): string {
  let res = val;
  for (const [k, v] of Object.entries(process.env)) {
    if (/KEY|TOKEN|PASSWORD|SECRET|CREDENTIAL/i.test(k) && v && v.length >= 8) {
      res = res.split(v).join('[REDACTED]');
    }
  }
  return res;
}

export function exportFullState(clientStorage?: Record<string, unknown>) {
  return {
    exportedAt: new Date().toISOString(),
    project: 'SYSTEM_2810',
    databaseEngine: 'node:sqlite',
    databasePath: DB_PATH,
    chatMessages: listChatMessages().map((m) => ({
      ...m,
      content: scrubSecretsInValue(m.content),
    })),
    agentMemory: listAgentMemory().map((entry) => ({
      ...entry,
      value: scrubSecretsInValue(entry.value),
    })),
    taskQueue: listBackgroundTasks().map((t) => ({
      ...t,
      command: scrubSecretsInValue(t.command),
      lastOutput: scrubSecretsInValue(t.lastOutput),
    })),
    clientStorage: clientStorage || {},
  };
}

export function importFullState(payload: {
  chatMessages?: ChatMessage[];
  agentMemory?: AgentMemoryEntry[];
  taskQueue?: BackgroundTask[];
}) {
  let importedChats = 0;
  let importedMemory = 0;
  let importedTasks = 0;

  if (Array.isArray(payload.chatMessages)) {
    for (const msg of payload.chatMessages) {
      if (msg && msg.id && msg.content && msg.timestamp) {
        saveChatMessage(msg);
        importedChats++;
      }
    }
  }
  if (Array.isArray(payload.agentMemory)) {
    for (const mem of payload.agentMemory) {
      if (mem && mem.key && typeof mem.value === 'string') {
        upsertAgentMemory(mem.key, mem.value);
        importedMemory++;
      }
    }
  }
  if (Array.isArray(payload.taskQueue)) {
    for (const t of payload.taskQueue) {
      if (t && t.id && t.name && t.command) {
        db.prepare(
          `INSERT OR IGNORE INTO task_queue (id, name, command, status, retries, max_retries, last_output, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          t.id,
          t.name,
          t.command,
          t.status || 'pending',
          t.retries || 0,
          t.maxRetries || 3,
          t.lastOutput || '',
          t.createdAt || new Date().toISOString(),
          t.updatedAt || new Date().toISOString()
        );
        importedTasks++;
      }
    }
  }

  return { importedChats, importedMemory, importedTasks };
}

// Separate bounded log. Never imported as chat memory or model-generated commands.
db.exec('CREATE TABLE IF NOT EXISTS sphere_events(seq INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL)');
export function recordSphereEvent(payload:string) {
  db.prepare('INSERT INTO sphere_events(payload) VALUES (?)').run(payload);
  db.exec('DELETE FROM sphere_events WHERE seq <= (SELECT MAX(seq)-360 FROM sphere_events)');
}
export function sphereHistory() {
  const events=db.prepare('SELECT seq,payload FROM sphere_events ORDER BY seq DESC LIMIT 12').all();
  return events.map(r=>({seq:Number(r.seq),...JSON.parse(String(r.payload))}));
}

// Link a generated reply to its prompt. No client-supplied provider or chat history on resume.
db.exec('CREATE TABLE IF NOT EXISTS chat_turns (answer_id TEXT PRIMARY KEY, question_id TEXT NOT NULL)');
export function linkChatTurn(answerId:string, questionId:string) {
  db.prepare('INSERT OR REPLACE INTO chat_turns VALUES (?,?)').run(answerId,questionId);
}
export function readChatTurn(id:string) {
  return db.prepare(`SELECT a.content AS answer, q.content AS question, a.provider, a.model_id AS model
    FROM chat_turns t JOIN chat_messages a ON a.id=t.answer_id JOIN chat_messages q ON q.id=t.question_id
    WHERE a.role='assistant' AND q.role='user' AND t.answer_id=?`).get(id) as
    {answer:string;question:string;provider:string;model:string}|undefined;
}
export function appendReply(id:string, previous:string, delta:string, elapsed:number) {
  return db.prepare(`UPDATE chat_messages SET content=content || ?, latency_ms=COALESCE(latency_ms,0)+?
    WHERE id=? AND role='assistant' AND content=?`).run(delta,elapsed,id,previous).changes===1;
}

// Durable research experiment log for Bastilla Mitek (bounded, deterministic SHA-256).
db.exec(`
  CREATE TABLE IF NOT EXISTS research_results (
    run_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    executed_at TEXT NOT NULL
  );
`);

export function saveResearchResult(record: {
  runId: string;
  projectId: string;
  sha256: string;
  executedAt: string;
  payload: unknown;
}): void {
  const payloadJson = JSON.stringify(record.payload ?? {});
  db.prepare(
    'INSERT OR REPLACE INTO research_results (run_id, project_id, payload_json, sha256, executed_at) VALUES (?, ?, ?, ?, ?)'
  ).run(record.runId, record.projectId, payloadJson, record.sha256, record.executedAt);
  db.exec(
    'DELETE FROM research_results WHERE run_id NOT IN (SELECT run_id FROM research_results ORDER BY executed_at DESC LIMIT 100)'
  );
}

export function listResearchResults(projectId?: string, limit = 20): Array<{
  runId: string;
  projectId: string;
  sha256: string;
  executedAt: string;
  result: unknown;
}> {
  const safeLimit = Math.max(1, Math.min(50, Math.round(limit)));
  const rows = projectId
    ? (db
        .prepare(
          'SELECT run_id, project_id, payload_json, sha256, executed_at FROM research_results WHERE project_id = ? ORDER BY executed_at DESC LIMIT ?'
        )
        .all(projectId.trim().toLowerCase(), safeLimit) as Array<Record<string, unknown>>)
    : (db
        .prepare(
          'SELECT run_id, project_id, payload_json, sha256, executed_at FROM research_results ORDER BY executed_at DESC LIMIT ?'
        )
        .all(safeLimit) as Array<Record<string, unknown>>);
  return rows.map((r) => {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(String(r.payload_json || 'null'));
    } catch {
      parsed = null;
    }
    return {
      runId: String(r.run_id),
      projectId: String(r.project_id),
      sha256: String(r.sha256),
      executedAt: String(r.executed_at),
      result: parsed,
    };
  });
}

