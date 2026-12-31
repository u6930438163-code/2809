export type AiProviderMode = 'gemini' | 'openai' | 'system2810';

export type ExecutionMode = 'confirm' | 'autonomous';

export type ToolRiskLevel = 'read-only' | 'mutating' | 'destructive';

export type ToolName =
  | 'run_powershell'
  | 'run_cmd'
  | 'system_info'
  | 'list_processes'
  | 'list_directory'
  | 'read_file'
  | 'write_file'
  | 'search_files'
  | 'open_path_or_url'
  | 'clipboard_read'
  | 'clipboard_write'
  | 'http_request';

export type ToolExecutionStatus =
  | 'awaiting_approval'
  | 'running'
  | 'success'
  | 'error'
  | 'rejected';

export interface ToolExecutionRecord {
  id: string;
  toolName: ToolName;
  args: Record<string, unknown>;
  commandPreview: string;
  riskLevel: ToolRiskLevel;
  riskReason?: string;
  status: ToolExecutionStatus;
  startedAt: string;
  finishedAt?: string;
  durationMs?: number;
  exitCode?: number | null;
  stdout?: string;
  stderr?: string;
  outputSummary?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  provider?: string;
  model?: string;
  toolCalls?: ToolExecutionRecord[];
  error?: boolean;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export interface AppSettingsStored {
  provider: AiProviderMode;
  executionMode: ExecutionMode;
  workingDirectory: string;
  geminiModel: string;
  openaiBaseUrl: string;
  openaiModel: string;
  system2810Url: string;
  minimizeToTray: boolean;
  /** Base64 encrypted blobs (safeStorage DPAPI or fallback) */
  geminiApiKeyEnc?: string;
  openaiApiKeyEnc?: string;
  system2810TokenEnc?: string;
}

export interface AppSettingsPublic {
  provider: AiProviderMode;
  executionMode: ExecutionMode;
  workingDirectory: string;
  geminiModel: string;
  openaiBaseUrl: string;
  openaiModel: string;
  system2810Url: string;
  minimizeToTray: boolean;
  hasGeminiApiKey: boolean;
  hasOpenaiApiKey: boolean;
  hasSystem2810Token: boolean;
  dpapiAvailable: boolean;
}

export interface AppSettingsUpdate {
  provider?: AiProviderMode;
  executionMode?: ExecutionMode;
  workingDirectory?: string;
  geminiModel?: string;
  openaiBaseUrl?: string;
  openaiModel?: string;
  system2810Url?: string;
  minimizeToTray?: boolean;
  /** Undefined = keep existing, empty string = clear, non-empty = save encrypted */
  geminiApiKey?: string;
  openaiApiKey?: string;
  system2810Token?: string;
}

export interface PendingApprovalPayload {
  runId: string;
  sessionId: string;
  approvalId: string;
  record: ToolExecutionRecord;
}

export type AgentEvent =
  | { type: 'run_started'; runId: string; sessionId: string }
  | { type: 'session_updated'; session: ChatSession }
  | { type: 'status_text'; runId: string; sessionId: string; text: string }
  | { type: 'tool_approval_required'; payload: PendingApprovalPayload }
  | { type: 'tool_updated'; runId: string; sessionId: string; messageId: string; record: ToolExecutionRecord }
  | { type: 'run_finished'; runId: string; sessionId: string; aborted?: boolean }
  | { type: 'run_error'; runId: string; sessionId: string; message: string };

export interface ConnectionTestResult {
  ok: boolean;
  provider: AiProviderMode;
  message: string;
  latencyMs: number;
  details?: string;
}

export interface RuntimeInfo {
  appVersion: string;
  platform: string;
  hostname: string;
  username: string;
  homeDir: string;
  shortcut: string;
}

export interface BastillaDesktopApi {
  getRuntimeInfo: () => Promise<RuntimeInfo>;
  getSettings: () => Promise<AppSettingsPublic>;
  updateSettings: (patch: AppSettingsUpdate) => Promise<AppSettingsPublic>;
  testConnection: () => Promise<ConnectionTestResult>;
  listSessions: () => Promise<ChatSession[]>;
  createSession: (title?: string) => Promise<ChatSession>;
  deleteSession: (sessionId: string) => Promise<ChatSession[]>;
  exportSessionMarkdown: (sessionId: string) => Promise<{ ok: boolean; filePath?: string; canceled?: boolean }>;
  selectDirectory: () => Promise<string | null>;
  sendMessage: (sessionId: string, text: string) => Promise<{ runId: string }>;
  resolveApproval: (approvalId: string, approved: boolean) => Promise<{ ok: boolean }>;
  abortRun: (runId: string) => Promise<{ ok: boolean }>;
  onAgentEvent: (listener: (event: AgentEvent) => void) => () => void;
  onNewMissionRequest: (listener: () => void) => () => void;
}
