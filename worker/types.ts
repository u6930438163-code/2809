export interface CfD1PreparedStatement {
  bind(...values: unknown[]): CfD1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ success: boolean; results: T[]; meta?: Record<string, unknown> }>;
  run(): Promise<{ success: boolean; meta?: Record<string, unknown> }>;
}

export interface CfD1Database {
  prepare(query: string): CfD1PreparedStatement;
  batch<T = unknown>(statements: CfD1PreparedStatement[]): Promise<Array<{ success: boolean; results?: T[] }>>;
}

export interface CfKVNamespace {
  get(key: string, options?: { type?: 'text' | 'json' }): Promise<string | unknown | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number; metadata?: Record<string, unknown> }
  ): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number }): Promise<{ keys: Array<{ name: string; expiration?: number }> }>;
}

export interface CfR2ObjectBody {
  key: string;
  size: number;
  etag?: string;
  uploaded?: Date;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface CfR2Bucket {
  get(key: string): Promise<CfR2ObjectBody | null>;
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<{ key: string; size: number; etag: string }>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number }): Promise<{
    objects: Array<{ key: string; size: number; etag: string; uploaded?: Date }>;
    truncated: boolean;
  }>;
}

export interface CfQueue {
  send(message: unknown): Promise<void>;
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

export interface CfDurableObjectStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
  setAlarm?(scheduledTime: number): Promise<void>;
  list<T = unknown>(options?: { prefix?: string; limit?: number }): Promise<Map<string, T>>;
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

export interface CfFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface CfScheduledController {
  cron: string;
  scheduledTime: number;
  noRetry?: () => void;
}

export interface CfExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface CfMessageBatch<T = unknown> {
  queue: string;
  messages: Array<{ id: string; timestamp: Date; body: T; ack(): void; retry(): void }>;
}

export interface ShipWorkerEnv {
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_WORKER_NAME?: string;
  BACKEND_AUTH_TOKEN?: string;
  MCP_AUTH_TOKEN?: string;
  MCP_ALLOW_WRITES?: string;
  MCP_WRITE_TOKEN?: string;
  RELAY_AGENT_TOKEN?: string;
  RELAY_CHATGPT_TOKEN?: string;
  ORIGIN_2809_URL?: string;
  ORIGIN_2809_ALLOWED_HOST?: string;
  ORIGIN_2809_TOKEN?: string;
  CF_ORIGIN_ACCESS_CLIENT_ID?: string;
  CF_ORIGIN_ACCESS_CLIENT_SECRET?: string;
  CF_ACCESS_CLIENT_ID?: string;
  CF_ACCESS_CLIENT_SECRET?: string;
  CF_AI_GATEWAY_URL?: string;
  ALLOWED_ORIGINS?: string;
  GITHUB_REPOSITORY?: string;
  GITHUB_BRANCH?: string;
  SHIP_KV?: CfKVNamespace;
  SHIP_DB?: CfD1Database;
  SHIP_R2?: CfR2Bucket;
  SHIP_QUEUE?: CfQueue;
  SHIP_AGENT_DO?: CfDurableObjectNamespace;
  ASSETS?: CfFetcher;
}
