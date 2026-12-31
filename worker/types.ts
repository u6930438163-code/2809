export interface CfFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface CfDurableObjectId {
  toString(): string;
}

export interface CfDurableObjectStub {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface CfDurableObjectNamespace {
  idFromName(name: string): CfDurableObjectId;
  get(id: CfDurableObjectId): CfDurableObjectStub;
}

export interface CfSqlCursor<T = Record<string, unknown>> {
  toArray(): T[];
}

export interface CfSqlStorage {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): CfSqlCursor<T>;
}

export interface CfDurableObjectStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  setAlarm?(scheduledTime: number): Promise<void>;
  sql?: CfSqlStorage;
}

export interface CfWebSocket extends WebSocket {
  serializeAttachment?(attachment: unknown): void;
  deserializeAttachment?(): unknown;
}

export interface CfDurableObjectState {
  id: CfDurableObjectId;
  storage: CfDurableObjectStorage;
  acceptWebSocket?(ws: WebSocket, tags?: string[]): void;
  getWebSockets?(tag?: string): CfWebSocket[];
  blockConcurrencyWhile?<T>(callback: () => Promise<T>): Promise<T>;
}

export interface CfExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface CfKvNamespace {
  get(key: string, type?: 'text' | 'json'): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number }): Promise<{ keys: Array<{ name: string; expiration?: number }> }>;
}

export interface CfD1Result<T = Record<string, unknown>> {
  results?: T[];
  success: boolean;
  meta?: Record<string, unknown>;
}

export interface CfD1PreparedStatement {
  bind(...values: unknown[]): CfD1PreparedStatement;
  all<T = Record<string, unknown>>(): Promise<CfD1Result<T>>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<CfD1Result>;
}

export interface CfD1Database {
  prepare(query: string): CfD1PreparedStatement;
}

export interface System2810Env {
  ASSETS?: CfFetcher;
  SYSTEM_2810_DO?: CfDurableObjectNamespace;
  SYSTEM_2810_KV?: CfKvNamespace;
  SYSTEM_2810_DB?: CfD1Database;

  CLOUDFLARE_WORKER_NAME?: string;
  GITHUB_REPOSITORY?: string;
  GITHUB_BRANCH?: string;
  LEGACY_WORKER_URL?: string;
  CLOUDFLARE_ALLOWED_ORIGINS?: string;
  FIREBASE_HOSTING_ORIGIN?: string;

  // Worker Secrets (never committed to repo)
  OPERATOR_TOKEN?: string;
  MCP_AUTH_TOKEN?: string;
  MCP_WRITE_TOKEN?: string;
  RELAY_AGENT_TOKEN?: string; // legacy AI Studio only
  RELAY_AISTUDIO_AGENT_TOKEN?: string;
  RELAY_DEBIAN_AGENT_TOKEN?: string;
  RELAY_PRIMARY_HOST?: string;
  RELAY_CHATGPT_TOKEN?: string;

  // Optional Cloudflare Tunnel origin pointing to independent Node backend (SYSTEM 2810 fallback / PDF / SSH / vLLM)
  ORIGIN_2809_URL?: string;
  ORIGIN_2809_ALLOWED_HOST?: string;
  ORIGIN_2809_TOKEN?: string;
  CF_ORIGIN_ACCESS_CLIENT_ID?: string;
  CF_ORIGIN_ACCESS_CLIENT_SECRET?: string;

  // vLLM (GPT-OSS 20B) + fallback inference configuration
  VLLM_BASE_URL?: string;
  VLLM_API_KEY?: string;
  VLLM_MODEL?: string;
  GPT_OSS_BASE_URL?: string;
  GPT_OSS_API_KEY?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_API_TOKEN?: string;
  GEMINI_API_KEY?: string;
}
