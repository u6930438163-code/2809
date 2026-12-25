-- Statek Kosmiczny 2809 · Cloudflare D1 Schema (Parameterized SQL only)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS ship_memory (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'ship',
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT 'system'
);

CREATE TABLE IF NOT EXISTS ship_messages (
  id TEXT PRIMARY KEY,
  target TEXT NOT NULL,
  role TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  content TEXT NOT NULL,
  engine TEXT NOT NULL,
  vpn_seq INTEGER NOT NULL DEFAULT 0,
  ts TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ship_messages_target_ts ON ship_messages (target, ts DESC);

CREATE TABLE IF NOT EXISTS system_events (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  level TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload_json TEXT,
  ts TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_system_events_ts ON system_events (ts DESC);

CREATE TABLE IF NOT EXISTS mcp_audit_log (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  method TEXT NOT NULL,
  tool_name TEXT,
  status TEXT NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  ts TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mcp_audit_ts ON mcp_audit_log (ts DESC);

CREATE TABLE IF NOT EXISTS async_jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  result_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_async_jobs_status ON async_jobs (status, created_at DESC);
