import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { listWorkspaceFilesSafe, readWorkspaceFileSafe } from './aiTools.ts';
import {
  BastillaAiStudioSubagent,
  scrubSecretsFromText,
  shipBastillaSubagent,
} from './bastillaSubagent.ts';
import { initializeSqliteWal } from './sqliteWal.ts';
import type {
  BastillaSubagentCheckKind,
  ChatModelTelemetry,
  GptOssMissionRecord,
  GptOssMissionStatus,
  GptOssMissionStep,
  GptOssSubagentProvider,
  GptOssSubagentProviderMode,
  GptOssSubagentTelemetry,
} from './types.ts';

export const GPT_OSS_SUBAGENT_ID = 'GPT-OSS-20B-MISSION-SUBAGENT' as const;
export const DEFAULT_VLLM_GPT_OSS_MODEL = 'openai/gpt-oss-20b' as const;
export const DEFAULT_OLLAMA_GPT_OSS_MODEL = 'gpt-oss:20b' as const;
const DEFAULT_VLLM_BASE_URL = 'http://127.0.0.1:8100';
const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
const CONTEXT_TOKENS = 32768;
const MAX_OUTPUT_TOKENS = 6144;
const MAX_TOOL_ROUNDS_HARD = 10;
const MAX_TOOL_CALLS_PER_MISSION = 25;
const MAX_DIRECTIVE_CHARS = 4000;
const MAX_TITLE_CHARS = 140;
const MAX_TOOL_RESULT_CHARS = 14_000;

const ALLOWED_GPT_OSS_MODELS = new Set([
  'openai/gpt-oss-20b',
  'openai/gpt-oss-20b:latest',
  'gpt-oss:20b',
  'gpt-oss:20b:latest',
  'gpt-oss-20b',
]);

export interface GptOssToolSpec {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, unknown>;
      required?: string[];
    };
  };
}

interface SubagentChatToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  rawArguments: string;
}

interface SubagentChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  name?: string;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: {
      name: string;
      arguments: string;
    };
  }>;
}

interface ProviderTurnResponse {
  provider: GptOssSubagentProvider;
  modelId: string;
  content: string;
  toolCalls: SubagentChatToolCall[];
  completionTokens: number | null;
  evalDurationNs: number | null;
}

export interface CreateGptOssMissionInput {
  title?: string;
  directive: string;
  allowWrite?: boolean;
  providerMode?: GptOssSubagentProviderMode;
  maxRounds?: number;
}

export interface GptOssSubagentOptions {
  workspaceRoot?: string;
  dbFileName?: string;
  subagent?: BastillaAiStudioSubagent;
  transport?: typeof fetch;
  vllmBaseUrl?: string;
  ollamaBaseUrl?: string;
  vllmModel?: string;
  ollamaModel?: string;
}

export function isAllowedGptOss20bModel(name?: string | null): boolean {
  if (typeof name !== 'string') return false;
  return ALLOWED_GPT_OSS_MODELS.has(name.trim().toLowerCase());
}

export function resolveSafeLoopbackEndpoint(
  raw: string | undefined,
  fallback: string,
  envName: string
): string {
  const candidate = (raw || fallback).trim() || fallback;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Nieprawidłowy format adresu ${envName}.`);
  }
  if (
    parsed.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname.toLowerCase()) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== '/'
  ) {
    throw new Error(`${envName} musi wskazywać wyłącznie lokalny adres loopback HTTP.`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function stripGptOssReasoningTokens(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>\s*/gi, '')
    .replace(/<\|channel\|>analysis<\|message\|>[\s\S]*?(?=<\|(?:end|start|channel|return)\|>|$)/gi, '')
    .replace(/<\|channel\|>(?:final|commentary)(?:\s+[^<|]*)?<\|message\|>/gi, '')
    .replace(/<\|(?:start|end|return|channel|message|constrain|call|assistant|user|system|thought)[^|>]*\|>/gi, '')
    .trim();
}

export function getGptOssSubagentTools(allowWrite: boolean): GptOssToolSpec[] {
  const readTools: GptOssToolSpec[] = [
    {
      type: 'function',
      function: {
        name: 'workspace_list_files',
        description: 'Listuje pliki i podkatalogi w repozytorium projektu (bez .git, node_modules i sekretów .env).',
        parameters: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'Względna ścieżka katalogu, np. "", "server", "src", "docs".',
            },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'workspace_read_file',
        description: 'Odczytuje treść UTF-8 pliku źródłowego z repozytorium (maks. 128 kB; blokuje .env i klucze).',
        parameters: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'Względna ścieżka pliku, np. "package.json" lub "server/gptOssSubagent.ts".',
            },
          },
          required: ['path'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'workspace_search_code',
        description: 'Przeszukuje pliki źródłowe projektu pod kątem frazy lub nazwy symbolu.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Fraza do wyszukania (maks. 120 znaków).',
            },
            path: {
              type: 'string',
              description: 'Opcjonalny podkatalog, np. "server" lub "src".',
            },
            maxResults: {
              type: 'number',
              description: 'Limit liczby trafień (1–60, domyślnie 30).',
            },
          },
          required: ['query'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'project_run_check',
        description: allowWrite
          ? 'Uruchamia autoryzowaną kontrolę projektu: "status", "typecheck" (tsc --noEmit), "test" (npm test) lub "build" (npm run build).'
          : 'Uruchamia kontrolę projektu bez zapisu artefaktów: "status", "typecheck" (tsc --noEmit) lub "test" (npm test).',
        parameters: {
          type: 'object',
          properties: {
            check: {
              type: 'string',
              enum: allowWrite ? ['status', 'typecheck', 'test', 'build'] : ['status', 'typecheck', 'test'],
              description: 'Rodzaj kontroli projektu.',
            },
          },
          required: ['check'],
        },
      },
    },
  ];

  if (!allowWrite) {
    return readTools;
  }

  const writeTools: GptOssToolSpec[] = [
    {
      type: 'function',
      function: {
        name: 'workspace_write_file',
        description:
          'Tworzy lub nadpisuje plik tekstowy w repozytorium z automatycznym snapshotem rollback (changeId). Chroni .env, .git, data i metadata.json.',
        parameters: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'Względna ścieżka pliku do zapisania.',
            },
            content: {
              type: 'string',
              description: 'Pełna zawartość UTF-8 pliku.',
            },
          },
          required: ['path', 'content'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'workspace_patch_file',
        description:
          'Wprowadza punktową zmianę (searchText -> replaceText) w istniejącym pliku projektu z automatycznym snapshotem rollback (changeId).',
        parameters: {
          type: 'object',
          properties: {
            path: {
              type: 'string',
              description: 'Względna ścieżka istniejącego pliku.',
            },
            searchText: {
              type: 'string',
              description: 'Dokładny fragment do zamiany.',
            },
            replaceText: {
              type: 'string',
              description: 'Nowy fragment tekstu.',
            },
            replaceAll: {
              type: 'boolean',
              description: 'Czy podmienić wszystkie wystąpienia.',
            },
          },
          required: ['path', 'searchText', 'replaceText'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'workspace_rollback_change',
        description: 'Cofa wcześniejszą zmianę pliku na podstawie identyfikatora snapshotu changeId.',
        parameters: {
          type: 'object',
          properties: {
            changeId: {
              type: 'string',
              description: 'Identyfikator snapshotu zwrócony przez workspace_write_file lub workspace_patch_file.',
            },
          },
          required: ['changeId'],
        },
      },
    },
  ];

  return [...readTools, ...writeTools];
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function deriveTitle(directive: string, explicitTitle?: string): string {
  const cleanExplicit = (explicitTitle ?? '').trim().replace(/\s+/g, ' ');
  if (cleanExplicit) return cleanExplicit.slice(0, MAX_TITLE_CHARS);
  const firstLine = directive.trim().split(/\r?\n/)[0] || 'Misja GPT-OSS 20B';
  return firstLine.replace(/\s+/g, ' ').slice(0, 72);
}

function normalizeProviderMode(raw?: string): GptOssSubagentProviderMode {
  if (raw === 'vllm' || raw === 'ollama' || raw === 'auto') return raw;
  return 'auto';
}

function clampMaxRounds(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 6;
  return Math.max(1, Math.min(MAX_TOOL_ROUNDS_HARD, Math.round(raw)));
}

function parseToolCallArguments(raw: unknown): { args: Record<string, unknown>; rawText: string } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    return { args: obj, rawText: JSON.stringify(obj) };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { args: {}, rawText: '{}' };
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { args: parsed as Record<string, unknown>, rawText: trimmed };
      }
    } catch {
      // fall through with empty object
    }
    return { args: {}, rawText: trimmed };
  }
  return { args: {}, rawText: '{}' };
}

function buildVllmHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  const apiKey = (process.env.VLLM_API_KEY || '').trim();
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

function buildMissionSystemPrompt(mission: GptOssMissionRecord, workspaceName: string): string {
  const toolModeLine = mission.allowWrite
    ? 'Masz pełny bezpieczny dostęp do narzędzi projektu: odczyt/listowanie/wyszukiwanie, bezpieczny zapis i patch z automatycznym rollbackiem (changeId) oraz kontrole status/typecheck/test/build.'
    : 'Działasz w trybie tylko do odczytu i diagnostyki (listowanie, odczyt, wyszukiwanie, status/typecheck/test). Nie modyfikuj plików.';

  return [
    `Jesteś autonomicznym **Subagentem Misji GPT-OSS 20B** (\`${GPT_OSS_SUBAGENT_ID}\`) osadzonym na pokładzie węzła statku **Alex_1** (Debian GNU/Linux 13 Trixie · Binarna Hiperprzestrzeń · transport VPN-E2E + PHANTOM_ZERO_TRACE) w aplikacji SYSTEM 2809 dla repozytorium \`${workspaceName}\`.`,
    toolModeLine,
    '',
    'Rzeczywiste moduły SI/AI dostępne w repozytorium (do odczytu i wykorzystania w misjach):',
    '- `ARS-360` (`src/utils/ars-360.ts`) — Algebra Relacyjna Sferyczna 360° (R = 0)',
    '- `UDA-0` (`src/core/uda-0.ts`) — Uniwersalny Algorytm Bezwymiarowy UDA-0 v2.0',
    '- `SI_Lambda / Algebra 97` (`src/core/bastilla-os.ts`) — rdzeń Bastilla_OS V67/V69, SSP, BHR, Mesh MOS, Omega',
    '- `Spherical Null-Node` (`src/core/spherical-null-node.ts`) — sferyczna równowaga SO(3), Merkle SHA-256, HMAC NN28',
    '- `Node-0` (`server/node0-coordinator.ts`) — koordynator węzła bazowego Node-0',
    '- `Bastilla Mitek` (`server/bastillaMitek.ts`) — lokalny moduł orkiestracji, kolejka i pamięć SQLite WAL',
    '- `MCP` (`server/mcpHost.ts`) — serwer protokołu MCP Streamable HTTP z autoryzacją bearer',
    '- `GPT-OSS 20B Subagent` (`server/gptOssSubagent.ts`) — autonomiczny wykonawca misji R/W z rollbackiem',
    '- `Alex_1 Binary Hyperspace` (`server/alex1HyperspaceEngine.ts`) — silnik binarnej hiperprzestrzeni 64-bit, Hamming(7,4)/XOR, vLLM GPU+CPU i klient Debian 13',
    '- `Archiwum aktualizacji SI (30 dni)` (`docs/SI-UPDATES-2026-12.md`, `docs/SI-UPDATES-2026-12.json`) — pobrany rejestr aktualizacji SI z 13 repozytoriów `u6930438163-code` (w tym `2809`, `Mitek_1 / Lambda_SI_Starship_2809`, `Shadow`, `System_Anastazja_Eira`, `Anastazja_Os`, `System_central`, `Repozytorium_Shadow`, `Project_linux_client`)',
    '',
    'Zasady realizacji misji:',
    '1. Odpowiadaj po polsku (lub w języku dyrektywy), konkretnie i z pełną uczciwością inżynierską.',
    '2. Zawsze najpierw zbierz realny kontekst narzędziami (`workspace_list_files`, `workspace_search_code`, `workspace_read_file`), zamiast zgadywać zawartość repozytorium.',
    '3. Nigdy nie wymyślaj wyników narzędzi ani nie twierdź, że wykonałeś akcję lub test, jeśli nie masz realnego wyniku wywołania narzędzia.',
    '4. Jeśli modyfikujesz pliki (`workspace_write_file` / `workspace_patch_file`), zachowaj istniejące komentarze i po zmianach zweryfikuj projekt przez `project_run_check` (`typecheck` / `test`). W raporcie końcowym podaj ścieżki zmienionych plików oraz ich identyfikatory snapshotów `changeId` (do ewentualnego rollbacku).',
    '5. Zakończ misję zwięzłym raportem w Markdown: podsumowanie wyniku, wykonane kroki/zmiany, wyniki weryfikacji i ewentualne otwarte ryzyka.',
  ].join('\n');
}

export class GptOssSubagentEngine {
  private readonly workspaceRoot: string;
  private readonly dbPath: string;
  private readonly db: DatabaseSync;
  private readonly subagent: BastillaAiStudioSubagent;
  private readonly defaultTransport: typeof fetch;
  private readonly vllmBaseUrlOverride?: string;
  private readonly ollamaBaseUrlOverride?: string;
  private readonly vllmModelOverride?: string;
  private readonly ollamaModelOverride?: string;

  private vllmStatus: ChatModelTelemetry['status'] = 'UNVERIFIED';
  private ollamaStatus: ChatModelTelemetry['status'] = 'UNVERIFIED';
  private vllmDetectedModel: string | null = null;
  private ollamaDetectedModel: string | null = null;
  private activeProvider: GptOssSubagentProvider | null = null;
  private lastError: string | null = null;

  private runningMissionId: string | null = null;
  private activeAbortController: AbortController | null = null;
  private draining = false;
  private closed = false;
  private onChangeCallback: (() => void) | null = null;

  constructor(options: GptOssSubagentOptions = {}) {
    this.workspaceRoot = options.workspaceRoot ?? process.cwd();
    this.subagent = options.subagent ?? shipBastillaSubagent;
    this.defaultTransport = options.transport ?? globalThis.fetch;
    this.vllmBaseUrlOverride = options.vllmBaseUrl;
    this.ollamaBaseUrlOverride = options.ollamaBaseUrl;
    this.vllmModelOverride = options.vllmModel;
    this.ollamaModelOverride = options.ollamaModel;

    const dataDir = path.join(this.workspaceRoot, 'data');
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.dbPath = path.join(dataDir, options.dbFileName ?? 'gpt-oss-subagent.sqlite');
    this.db = new DatabaseSync(this.dbPath);
    try {
      fs.chmodSync(this.dbPath, 0o600);
    } catch {
      // ignore on filesystems that don't support chmod
    }
    this.initSchema();
    this.recoverInterruptedMissions();
  }

  private initSchema(): void {
    initializeSqliteWal(this.db);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS gpt_oss_missions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        directive TEXT NOT NULL,
        status TEXT NOT NULL,
        provider TEXT,
        provider_mode TEXT NOT NULL DEFAULT 'auto',
        model_id TEXT NOT NULL,
        allow_write INTEGER NOT NULL DEFAULT 1,
        max_rounds INTEGER NOT NULL DEFAULT 6,
        rounds_used INTEGER NOT NULL DEFAULT 0,
        result TEXT,
        error TEXT,
        steps_json TEXT NOT NULL DEFAULT '[]',
        change_ids_json TEXT NOT NULL DEFAULT '[]',
        latency_ms INTEGER,
        tokens_per_second REAL,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_gpt_oss_missions_created
        ON gpt_oss_missions (created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_gpt_oss_missions_status
        ON gpt_oss_missions (status, created_at ASC);
    `);
  }

  private recoverInterruptedMissions(): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `
        UPDATE gpt_oss_missions
        SET status = 'FAILED',
            error = COALESCE(error, 'Przerwano przez restart serwera przed zakończeniem misji.'),
            completed_at = COALESCE(completed_at, ?),
            updated_at = ?
        WHERE status = 'RUNNING'
        `
      )
      .run(now, now);
  }

  public setOnChange(cb: (() => void) | null): void {
    this.onChangeCallback = cb;
  }

  private notifyChanged(): void {
    try {
      this.onChangeCallback?.();
    } catch {
      // ignore listener errors
    }
  }

  public getVllmBaseUrl(): string {
    return resolveSafeLoopbackEndpoint(
      this.vllmBaseUrlOverride ?? process.env.VLLM_BASE_URL,
      DEFAULT_VLLM_BASE_URL,
      'VLLM_BASE_URL'
    );
  }

  public getOllamaBaseUrl(): string {
    return resolveSafeLoopbackEndpoint(
      this.ollamaBaseUrlOverride ?? process.env.OLLAMA_BASE_URL,
      DEFAULT_OLLAMA_BASE_URL,
      'OLLAMA_BASE_URL'
    );
  }

  private getConfiguredVllmModel(): string {
    const candidate = (this.vllmModelOverride ?? process.env.VLLM_MODEL ?? DEFAULT_VLLM_GPT_OSS_MODEL).trim();
    if (!isAllowedGptOss20bModel(candidate)) {
      throw new Error(
        `VLLM_MODEL musi wskazywać model GPT-OSS 20B (np. openai/gpt-oss-20b; otrzymano: ${candidate}).`
      );
    }
    return candidate;
  }

  private getConfiguredOllamaModel(): string {
    const candidate = (this.ollamaModelOverride ?? DEFAULT_OLLAMA_GPT_OSS_MODEL).trim();
    if (!isAllowedGptOss20bModel(candidate)) {
      throw new Error(`Model Ollama musi wskazywać GPT-OSS 20B (otrzymano: ${candidate}).`);
    }
    return candidate;
  }

  public getActiveModelId(): string {
    if (this.activeProvider === 'vllm' && this.vllmDetectedModel) return this.vllmDetectedModel;
    if (this.activeProvider === 'ollama' && this.ollamaDetectedModel) return this.ollamaDetectedModel;
    try {
      return this.getConfiguredVllmModel();
    } catch {
      return DEFAULT_VLLM_GPT_OSS_MODEL;
    }
  }

  private mapRow(row: Record<string, unknown>): GptOssMissionRecord {
    const providerRaw = typeof row.provider === 'string' ? row.provider : null;
    const provider: GptOssSubagentProvider | null =
      providerRaw === 'vllm' || providerRaw === 'ollama' ? providerRaw : null;

    return {
      id: String(row.id),
      title: String(row.title),
      directive: String(row.directive),
      status: String(row.status) as GptOssMissionStatus,
      provider,
      providerMode: normalizeProviderMode(typeof row.provider_mode === 'string' ? row.provider_mode : 'auto'),
      modelId: String(row.model_id),
      allowWrite: Number(row.allow_write) !== 0,
      maxRounds: Number(row.max_rounds ?? 6),
      roundsUsed: Number(row.rounds_used ?? 0),
      result: typeof row.result === 'string' ? row.result : null,
      error: typeof row.error === 'string' ? row.error : null,
      steps: safeJsonParse<GptOssMissionStep[]>(String(row.steps_json ?? '[]'), []),
      changeIds: safeJsonParse<string[]>(String(row.change_ids_json ?? '[]'), []),
      latencyMs: typeof row.latency_ms === 'number' ? row.latency_ms : null,
      tokensPerSecond: typeof row.tokens_per_second === 'number' ? row.tokens_per_second : null,
      createdAt: String(row.created_at),
      startedAt: typeof row.started_at === 'string' ? row.started_at : null,
      completedAt: typeof row.completed_at === 'string' ? row.completed_at : null,
      updatedAt: String(row.updated_at),
    };
  }

  public getMission(id: string): GptOssMissionRecord | null {
    const clean = id.trim();
    if (!clean) return null;
    const row = this.db
      .prepare('SELECT * FROM gpt_oss_missions WHERE id = ?')
      .get(clean) as Record<string, unknown> | undefined;
    return row ? this.mapRow(row) : null;
  }

  public listMissions(limit = 20): GptOssMissionRecord[] {
    const bounded = Math.max(1, Math.min(100, Math.floor(limit)));
    const rows = this.db
      .prepare('SELECT * FROM gpt_oss_missions ORDER BY created_at DESC LIMIT ?')
      .all(bounded) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRow(r));
  }

  public getMissionCounts(): Record<GptOssMissionStatus, number> {
    const counts: Record<GptOssMissionStatus, number> = {
      QUEUED: 0,
      RUNNING: 0,
      COMPLETED: 0,
      FAILED: 0,
      CANCELLED: 0,
    };
    const rows = this.db
      .prepare('SELECT status, COUNT(*) AS cnt FROM gpt_oss_missions GROUP BY status')
      .all() as Array<{ status?: string; cnt?: number }>;
    for (const r of rows) {
      const st = r.status as GptOssMissionStatus | undefined;
      if (st && Object.hasOwn(counts, st)) {
        counts[st] = Number(r.cnt ?? 0);
      }
    }
    return counts;
  }

  public createMission(input: CreateGptOssMissionInput): GptOssMissionRecord {
    const directive = (input.directive ?? '').trim();
    if (!directive) {
      throw new Error('Treść misji dla subagenta GPT-OSS 20B nie może być pusta.');
    }
    if (directive.length > MAX_DIRECTIVE_CHARS) {
      throw new Error(`Treść misji przekracza limit ${MAX_DIRECTIVE_CHARS} znaków.`);
    }

    const providerMode = normalizeProviderMode(input.providerMode);
    const allowWrite = input.allowWrite !== false;
    const maxRounds = clampMaxRounds(input.maxRounds);
    const title = deriveTitle(directive, input.title);
    const now = new Date().toISOString();
    const id = `goss-${crypto.randomBytes(5).toString('hex')}`;
    const modelId =
      providerMode === 'ollama'
        ? this.ollamaDetectedModel ?? DEFAULT_OLLAMA_GPT_OSS_MODEL
        : this.getActiveModelId();

    this.db
      .prepare(
        `
        INSERT INTO gpt_oss_missions (
          id, title, directive, status, provider, provider_mode, model_id,
          allow_write, max_rounds, rounds_used, result, error,
          steps_json, change_ids_json, latency_ms, tokens_per_second,
          created_at, started_at, completed_at, updated_at
        ) VALUES (?, ?, ?, 'QUEUED', NULL, ?, ?, ?, ?, 0, NULL, NULL, '[]', '[]', NULL, NULL, ?, NULL, NULL, ?)
        `
      )
      .run(
        id,
        title,
        directive,
        providerMode,
        modelId,
        allowWrite ? 1 : 0,
        maxRounds,
        now,
        now
      );

    this.subagent.registerMission(`GPT-OSS 20B [${id}]: ${title}`);
    const created = this.getMission(id)!;
    this.notifyChanged();
    return created;
  }

  private saveMission(mission: GptOssMissionRecord): void {
    this.db
      .prepare(
        `
        UPDATE gpt_oss_missions
        SET status = ?,
            provider = ?,
            model_id = ?,
            rounds_used = ?,
            result = ?,
            error = ?,
            steps_json = ?,
            change_ids_json = ?,
            latency_ms = ?,
            tokens_per_second = ?,
            started_at = ?,
            completed_at = ?,
            updated_at = ?
        WHERE id = ?
        `
      )
      .run(
        mission.status,
        mission.provider,
        mission.modelId,
        mission.roundsUsed,
        mission.result,
        mission.error,
        JSON.stringify(mission.steps),
        JSON.stringify(mission.changeIds),
        mission.latencyMs,
        mission.tokensPerSecond,
        mission.startedAt,
        mission.completedAt,
        mission.updatedAt,
        mission.id
      );
  }

  public deleteMission(id: string): { ok: boolean; error?: string } {
    const mission = this.getMission(id);
    if (!mission) {
      return { ok: false, error: `Nie znaleziono misji ${id}.` };
    }
    if (mission.status === 'RUNNING' || this.runningMissionId === mission.id) {
      return { ok: false, error: `Misja ${id} jest w trakcie wykonywania — najpierw ją anuluj.` };
    }
    this.db.prepare('DELETE FROM gpt_oss_missions WHERE id = ?').run(mission.id);
    this.notifyChanged();
    return { ok: true };
  }

  public cancelMission(id: string): { ok: boolean; mission?: GptOssMissionRecord; error?: string } {
    const mission = this.getMission(id);
    if (!mission) {
      return { ok: false, error: `Nie znaleziono misji ${id}.` };
    }
    if (mission.status === 'COMPLETED' || mission.status === 'CANCELLED') {
      return { ok: false, mission, error: `Misja ${id} ma już status ${mission.status}.` };
    }
    const now = new Date().toISOString();
    mission.status = 'CANCELLED';
    mission.error = 'Misja została anulowana przez operatora.';
    mission.completedAt = now;
    mission.updatedAt = now;
    this.saveMission(mission);

    if (this.runningMissionId === mission.id && this.activeAbortController) {
      this.activeAbortController.abort(new Error('MISSION_CANCELLED'));
    }
    this.notifyChanged();
    return { ok: true, mission };
  }

  public rollbackChange(changeId: string) {
    const res = this.subagent.rollbackChange(changeId, this.workspaceRoot);
    this.notifyChanged();
    return res;
  }

  private async probeVllm(transport: typeof fetch): Promise<{
    status: ChatModelTelemetry['status'];
    modelId: string | null;
    error: string | null;
  }> {
    let baseUrl: string;
    let configuredModel: string;
    try {
      baseUrl = this.getVllmBaseUrl();
      configuredModel = this.getConfiguredVllmModel();
    } catch (err) {
      return {
        status: 'ERROR',
        modelId: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    try {
      const res = await transport(`${baseUrl}/v1/models`, {
        method: 'GET',
        headers: buildVllmHeaders(),
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) {
        return {
          status: 'OFFLINE',
          modelId: null,
          error: `vLLM ${baseUrl} zwrócił HTTP ${res.status}.`,
        };
      }
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const models = Array.isArray(data.data) ? data.data : [];
      const exact = models.find(
        (m) => typeof m.id === 'string' && m.id.trim().toLowerCase() === configuredModel.toLowerCase()
      );
      const matched = exact ?? models.find((m) => isAllowedGptOss20bModel(m.id));
      if (!matched?.id) {
        return {
          status: 'MISSING_MODEL',
          modelId: null,
          error: `Serwer vLLM (${baseUrl}) nie udostępnia modelu ${configuredModel}.`,
        };
      }
      return {
        status: 'READY',
        modelId: matched.id.trim(),
        error: null,
      };
    } catch (err) {
      const msg = scrubSecretsFromText(err instanceof Error ? err.message : String(err));
      return {
        status: 'OFFLINE',
        modelId: null,
        error: `vLLM (${baseUrl}) offline: ${msg.slice(0, 120)}`,
      };
    }
  }

  private async probeOllama(transport: typeof fetch): Promise<{
    status: ChatModelTelemetry['status'];
    modelId: string | null;
    error: string | null;
  }> {
    let baseUrl: string;
    let configuredModel: string;
    try {
      baseUrl = this.getOllamaBaseUrl();
      configuredModel = this.getConfiguredOllamaModel();
    } catch (err) {
      return {
        status: 'ERROR',
        modelId: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    try {
      const res = await transport(`${baseUrl}/api/tags`, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) {
        return {
          status: 'OFFLINE',
          modelId: null,
          error: `Ollama ${baseUrl} zwróciła HTTP ${res.status}.`,
        };
      }
      const data = (await res.json()) as { models?: Array<{ name?: string; model?: string }> };
      const models = Array.isArray(data.models) ? data.models : [];
      const found = models.find((m) => isAllowedGptOss20bModel(m.name) || isAllowedGptOss20bModel(m.model));
      const matchedId = found?.name?.trim() || found?.model?.trim() || null;
      if (!matchedId) {
        return {
          status: 'MISSING_MODEL',
          modelId: null,
          error: `Ollama (${baseUrl}) nie ma pobranego modelu ${configuredModel}. Uruchom: ollama pull gpt-oss:20b.`,
        };
      }
      return {
        status: 'READY',
        modelId: matchedId,
        error: null,
      };
    } catch (err) {
      const msg = scrubSecretsFromText(err instanceof Error ? err.message : String(err));
      return {
        status: 'OFFLINE',
        modelId: null,
        error: `Ollama (${baseUrl}) offline: ${msg.slice(0, 120)}`,
      };
    }
  }

  public async checkAvailability(transport: typeof fetch = this.defaultTransport): Promise<GptOssSubagentTelemetry> {
    const [vllm, ollama] = await Promise.all([this.probeVllm(transport), this.probeOllama(transport)]);
    this.vllmStatus = vllm.status;
    this.vllmDetectedModel = vllm.modelId;
    this.ollamaStatus = ollama.status;
    this.ollamaDetectedModel = ollama.modelId;

    if (vllm.status === 'READY' && vllm.modelId) {
      this.activeProvider = 'vllm';
      this.lastError = null;
    } else if (ollama.status === 'READY' && ollama.modelId) {
      this.activeProvider = 'ollama';
      this.lastError = null;
    } else {
      this.activeProvider = null;
      this.lastError = [vllm.error, ollama.error].filter(Boolean).join(' · ') || 'Brak dostępnego serwera GPT-OSS 20B.';
    }

    this.notifyChanged();
    return this.getTelemetry();
  }

  private async resolveProviderForMission(
    mode: GptOssSubagentProviderMode,
    transport: typeof fetch
  ): Promise<{ provider: GptOssSubagentProvider; modelId: string }> {
    if (mode === 'vllm') {
      const vllm = await this.probeVllm(transport);
      this.vllmStatus = vllm.status;
      this.vllmDetectedModel = vllm.modelId;
      if (vllm.status === 'READY' && vllm.modelId) {
        this.activeProvider = 'vllm';
        this.lastError = null;
        return { provider: 'vllm', modelId: vllm.modelId };
      }
      this.lastError = vllm.error;
      throw new Error(
        vllm.error ||
          'Serwer vLLM z modelem openai/gpt-oss-20b jest niedostępny. Uruchom npm run model:setup na hoście z GPU.'
      );
    }

    if (mode === 'ollama') {
      const ollama = await this.probeOllama(transport);
      this.ollamaStatus = ollama.status;
      this.ollamaDetectedModel = ollama.modelId;
      if (ollama.status === 'READY' && ollama.modelId) {
        this.activeProvider = 'ollama';
        this.lastError = null;
        return { provider: 'ollama', modelId: ollama.modelId };
      }
      this.lastError = ollama.error;
      throw new Error(
        ollama.error ||
          'Serwer Ollama z modelem gpt-oss:20b jest niedostępny. Uruchom ollama serve oraz ollama pull gpt-oss:20b.'
      );
    }

    // auto: prefer vLLM, fallback to Ollama
    const vllm = await this.probeVllm(transport);
    this.vllmStatus = vllm.status;
    this.vllmDetectedModel = vllm.modelId;
    if (vllm.status === 'READY' && vllm.modelId) {
      this.activeProvider = 'vllm';
      this.lastError = null;
      return { provider: 'vllm', modelId: vllm.modelId };
    }

    const ollama = await this.probeOllama(transport);
    this.ollamaStatus = ollama.status;
    this.ollamaDetectedModel = ollama.modelId;
    if (ollama.status === 'READY' && ollama.modelId) {
      this.activeProvider = 'ollama';
      this.lastError = null;
      return { provider: 'ollama', modelId: ollama.modelId };
    }

    this.activeProvider = null;
    const detail = [vllm.error, ollama.error].filter(Boolean).join(' · ');
    this.lastError = detail;
    throw new Error(
      `Nie wykryto uruchomionego lokalnego modelu GPT-OSS 20B (ani vLLM, ani Ollama). ${detail} Uruchom vLLM (npm run model:setup) lub Ollama (ollama pull gpt-oss:20b).`
    );
  }

  private async callProviderTurn(params: {
    provider: GptOssSubagentProvider;
    modelId: string;
    messages: SubagentChatMessage[];
    tools?: GptOssToolSpec[];
    transport: typeof fetch;
    signal: AbortSignal;
  }): Promise<ProviderTurnResponse> {
    if (params.provider === 'vllm') {
      const baseUrl = this.getVllmBaseUrl();
      const body: Record<string, unknown> = {
        model: params.modelId,
        messages: params.messages,
        stream: false,
        max_tokens: MAX_OUTPUT_TOKENS,
        temperature: 0.35,
        top_p: 0.9,
      };
      if (params.tools && params.tools.length > 0) {
        body.tools = params.tools;
        body.tool_choice = 'auto';
      }

      const res = await params.transport(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: buildVllmHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.any([params.signal, AbortSignal.timeout(240_000)]),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`vLLM /v1/chat/completions zwrócił HTTP ${res.status}.`);
      }
      const data = (await res.json()) as {
        model?: string;
        choices?: Array<{
          message?: {
            role?: string;
            content?: string | null;
            tool_calls?: Array<{
              id?: string;
              function?: { name?: string; arguments?: unknown };
            }>;
          };
        }>;
        usage?: { completion_tokens?: number };
      };
      const msg = data.choices?.[0]?.message;
      if (!msg || msg.role !== 'assistant') {
        throw new Error('vLLM zwrócił nieprawidłową odpowiedź asystenta dla GPT-OSS 20B.');
      }
      const rawCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      const toolCalls: SubagentChatToolCall[] = rawCalls
        .filter((tc) => typeof tc.function?.name === 'string' && tc.function.name.trim().length > 0)
        .map((tc, idx) => {
          const parsed = parseToolCallArguments(tc.function?.arguments);
          return {
            id: tc.id || `goss_call_${idx}_${Date.now()}`,
            name: tc.function!.name!.trim(),
            arguments: parsed.args,
            rawArguments: parsed.rawText,
          };
        });

      return {
        provider: 'vllm',
        modelId: typeof data.model === 'string' && isAllowedGptOss20bModel(data.model) ? data.model : params.modelId,
        content: typeof msg.content === 'string' ? stripGptOssReasoningTokens(msg.content) : '',
        toolCalls,
        completionTokens: typeof data.usage?.completion_tokens === 'number' ? data.usage.completion_tokens : null,
        evalDurationNs: null,
      };
    }

    // Ollama /api/chat with optional tools
    const baseUrl = this.getOllamaBaseUrl();
    const ollamaMessages = params.messages.map((m) => {
      if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) {
        return {
          role: 'assistant',
          content: m.content,
          tool_calls: m.tool_calls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.function.name,
              arguments: parseToolCallArguments(tc.function.arguments).args,
            },
          })),
        };
      }
      if (m.role === 'tool') {
        return {
          role: 'tool',
          content: m.content,
          ...(m.name ? { tool_name: m.name } : {}),
        };
      }
      return { role: m.role, content: m.content };
    });

    const body: Record<string, unknown> = {
      model: params.modelId,
      messages: ollamaMessages,
      stream: false,
      think: 'medium',
      options: { num_ctx: CONTEXT_TOKENS, num_predict: MAX_OUTPUT_TOKENS, temperature: 0.35 },
      keep_alive: '5m',
    };
    if (params.tools && params.tools.length > 0) {
      body.tools = params.tools;
    }

    const res = await params.transport(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.any([params.signal, AbortSignal.timeout(240_000)]),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error(`Ollama /api/chat zwróciła HTTP ${res.status}.`);
    }
    const data = (await res.json()) as {
      model?: string;
      done?: boolean;
      message?: {
        role?: string;
        content?: string;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: unknown };
        }>;
      };
      eval_count?: number;
      eval_duration?: number;
    };
    if (!data.message || data.message.role !== 'assistant') {
      throw new Error('Ollama zwróciła nieprawidłową odpowiedź asystenta dla gpt-oss:20b.');
    }

    const rawCalls = Array.isArray(data.message.tool_calls) ? data.message.tool_calls : [];
    const toolCalls: SubagentChatToolCall[] = rawCalls
      .filter((tc) => typeof tc.function?.name === 'string' && tc.function.name.trim().length > 0)
      .map((tc, idx) => {
        const parsed = parseToolCallArguments(tc.function?.arguments);
        return {
          id: tc.id || `goss_ollama_${idx}_${Date.now()}`,
          name: tc.function!.name!.trim(),
          arguments: parsed.args,
          rawArguments: parsed.rawText,
        };
      });

    return {
      provider: 'ollama',
      modelId: typeof data.model === 'string' && isAllowedGptOss20bModel(data.model) ? data.model : params.modelId,
      content: typeof data.message.content === 'string' ? stripGptOssReasoningTokens(data.message.content) : '',
      toolCalls,
      completionTokens: typeof data.eval_count === 'number' ? data.eval_count : null,
      evalDurationNs: typeof data.eval_duration === 'number' ? data.eval_duration : null,
    };
  }

  private async executeMissionTool(
    toolName: string,
    args: Record<string, unknown>,
    allowWrite: boolean,
    round: number
  ): Promise<{ output: unknown; step: GptOssMissionStep; changeId?: string }> {
    const started = Date.now();
    const mkStep = (
      target: string,
      ok: boolean,
      summary: string,
      changeId?: string
    ): GptOssMissionStep => ({
      id: `stp-${crypto.randomBytes(4).toString('hex')}`,
      ts: new Date().toISOString(),
      round,
      tool: toolName,
      target: target.slice(0, 120),
      ok,
      durationMs: Math.max(1, Date.now() - started),
      summary: scrubSecretsFromText(summary).slice(0, 220),
      ...(changeId ? { changeId } : {}),
    });

    switch (toolName) {
      case 'workspace_list_files': {
        const sub = typeof args.path === 'string' ? args.path : '';
        const res = listWorkspaceFilesSafe(this.workspaceRoot, sub);
        this.subagent.recordExecution({
          tool: toolName,
          target: sub || '/',
          ok: res.ok,
          durationMs: Math.max(1, Date.now() - started),
          summary: res.ok
            ? `GPT-OSS 20B wylistował ${res.entries?.length ?? 0} pozycji w ${res.path}.`
            : res.error || 'Błąd listowania.',
        });
        return {
          output: res,
          step: mkStep(
            sub || '/',
            res.ok,
            res.ok ? `Wylistowano ${res.entries?.length ?? 0} pozycji w ${res.path}.` : res.error || 'Błąd listowania.'
          ),
        };
      }

      case 'workspace_read_file': {
        const filePath = typeof args.path === 'string' ? args.path : '';
        const res = readWorkspaceFileSafe(this.workspaceRoot, filePath);
        this.subagent.recordExecution({
          tool: toolName,
          target: filePath || '/',
          ok: res.ok,
          durationMs: Math.max(1, Date.now() - started),
          summary: res.ok
            ? `GPT-OSS 20B odczytał ${res.path} (${res.size ?? 0} B).`
            : res.error || 'Błąd odczytu.',
        });
        return {
          output: res,
          step: mkStep(
            filePath || '/',
            res.ok,
            res.ok ? `Odczytano ${res.path} (${res.size ?? 0} B).` : res.error || 'Błąd odczytu.'
          ),
        };
      }

      case 'workspace_search_code': {
        const query = typeof args.query === 'string' ? args.query : '';
        const sub = typeof args.path === 'string' ? args.path : '';
        const maxResults = typeof args.maxResults === 'number' ? args.maxResults : 30;
        const res = this.subagent.searchCode(query, sub, maxResults, this.workspaceRoot);
        return {
          output: res,
          step: mkStep(
            `${sub || '/'} (${query.slice(0, 40)})`,
            res.ok,
            res.ok
              ? `Znaleziono ${res.matches.length} trafień w ${res.scannedFiles} plikach.`
              : res.error || 'Błąd wyszukiwania.'
          ),
        };
      }

      case 'workspace_write_file': {
        if (!allowWrite) {
          const denied = { ok: false, error: 'Ta misja działa w trybie tylko do odczytu (allowWrite=false).' };
          return { output: denied, step: mkStep(String(args.path ?? ''), false, denied.error) };
        }
        const filePath = typeof args.path === 'string' ? args.path : '';
        const content = typeof args.content === 'string' ? args.content : '';
        const res = this.subagent.writeFile(filePath, content, this.workspaceRoot);
        return {
          output: res,
          changeId: res.ok ? res.changeId : undefined,
          step: mkStep(
            res.path || filePath,
            res.ok,
            res.ok
              ? `${res.existedBefore ? 'Zaktualizowano' : 'Utworzono'} ${res.path} (${res.bytesWritten ?? 0} B, snapshot ${res.changeId}).`
              : res.error || 'Błąd zapisu.',
            res.changeId
          ),
        };
      }

      case 'workspace_patch_file': {
        if (!allowWrite) {
          const denied = { ok: false, error: 'Ta misja działa w trybie tylko do odczytu (allowWrite=false).' };
          return { output: denied, step: mkStep(String(args.path ?? ''), false, denied.error) };
        }
        const filePath = typeof args.path === 'string' ? args.path : '';
        const searchText = typeof args.searchText === 'string' ? args.searchText : '';
        const replaceText = typeof args.replaceText === 'string' ? args.replaceText : '';
        const replaceAll = Boolean(args.replaceAll);
        const res = this.subagent.patchFile(filePath, searchText, replaceText, replaceAll, this.workspaceRoot);
        return {
          output: res,
          changeId: res.ok ? res.changeId : undefined,
          step: mkStep(
            res.path || filePath,
            res.ok,
            res.ok
              ? `Zastosowano patch (${res.replacements ?? 1}×) w ${res.path} (snapshot ${res.changeId}).`
              : res.error || 'Błąd patchowania.',
            res.changeId
          ),
        };
      }

      case 'workspace_rollback_change': {
        if (!allowWrite) {
          const denied = { ok: false, error: 'Ta misja działa w trybie tylko do odczytu (allowWrite=false).' };
          return { output: denied, step: mkStep(String(args.changeId ?? ''), false, denied.error) };
        }
        const changeId = typeof args.changeId === 'string' ? args.changeId.trim() : '';
        const res = this.subagent.rollbackChange(changeId, this.workspaceRoot);
        return {
          output: res,
          step: mkStep(
            res.path || changeId,
            res.ok,
            res.ok
              ? `Cofnięto zmianę ${changeId} (${res.action ?? 'restored'}): ${res.path ?? ''}.`
              : res.error || 'Błąd rollbacku.',
            changeId
          ),
        };
      }

      case 'project_run_check': {
        const rawCheck = typeof args.check === 'string' ? args.check.trim().toLowerCase() : 'status';
        const allowed: BastillaSubagentCheckKind[] = allowWrite
          ? ['status', 'typecheck', 'test', 'build']
          : ['status', 'typecheck', 'test'];
        if (!allowed.includes(rawCheck as BastillaSubagentCheckKind)) {
          const denied = {
            ok: false,
            error: `Niedozwolona kontrola "${rawCheck}". Dozwolone: ${allowed.join(', ')}.`,
          };
          return { output: denied, step: mkStep(rawCheck, false, denied.error) };
        }
        const res = await this.subagent.runProjectCheck(rawCheck as BastillaSubagentCheckKind, this.workspaceRoot);
        return {
          output: res,
          step: mkStep(rawCheck, res.ok, res.summary),
        };
      }

      default: {
        const err = { ok: false, error: `Nieautoryzowane lub nieznane narzędzie subagenta: ${toolName}` };
        return { output: err, step: mkStep(toolName, false, err.error) };
      }
    }
  }

  public async executeMission(
    missionId: string,
    options?: { transport?: typeof fetch }
  ): Promise<GptOssMissionRecord> {
    if (this.closed) {
      throw new Error('Silnik subagenta GPT-OSS 20B został zamknięty.');
    }
    if (this.runningMissionId && this.runningMissionId !== missionId) {
      throw new Error(`Inna misja (${this.runningMissionId}) jest aktualnie wykonywana.`);
    }

    const mission = this.getMission(missionId);
    if (!mission) {
      throw new Error(`Nie znaleziono misji o ID ${missionId}.`);
    }
    if (mission.status === 'RUNNING') {
      throw new Error(`Misja ${missionId} jest już w trakcie wykonywania.`);
    }

    const transport = options?.transport ?? this.defaultTransport;
    const abortController = new AbortController();
    this.runningMissionId = mission.id;
    this.activeAbortController = abortController;

    const startedAt = new Date().toISOString();
    const startedMs = performance.now();
    mission.status = 'RUNNING';
    mission.startedAt = startedAt;
    mission.completedAt = null;
    mission.error = null;
    mission.result = null;
    mission.roundsUsed = 0;
    mission.steps = [];
    mission.changeIds = [];
    mission.latencyMs = null;
    mission.tokensPerSecond = null;
    mission.updatedAt = startedAt;
    this.saveMission(mission);
    this.notifyChanged();

    try {
      const resolved = await this.resolveProviderForMission(mission.providerMode, transport);
      mission.provider = resolved.provider;
      mission.modelId = resolved.modelId;
      mission.updatedAt = new Date().toISOString();
      this.saveMission(mission);
      this.notifyChanged();

      const tools = getGptOssSubagentTools(mission.allowWrite);
      const messages: SubagentChatMessage[] = [
        { role: 'system', content: buildMissionSystemPrompt(mission, path.basename(this.workspaceRoot)) },
        {
          role: 'user',
          content: [
            `MISJA [${mission.id}]: ${mission.title}`,
            '',
            mission.directive,
          ].join('\n'),
        },
      ];

      let finalContent = '';
      let lastTokens: number | null = null;
      let lastEvalDurationNs: number | null = null;
      let totalToolCalls = 0;

      for (let round = 1; round <= mission.maxRounds; round += 1) {
        if (abortController.signal.aborted) {
          throw new Error('MISSION_CANCELLED');
        }
        mission.roundsUsed = round;
        const turn = await this.callProviderTurn({
          provider: resolved.provider,
          modelId: resolved.modelId,
          messages,
          tools,
          transport,
          signal: abortController.signal,
        });

        mission.modelId = turn.modelId;
        if (turn.completionTokens !== null) lastTokens = turn.completionTokens;
        if (turn.evalDurationNs !== null) lastEvalDurationNs = turn.evalDurationNs;

        if (turn.toolCalls.length === 0) {
          finalContent = turn.content;
          break;
        }

        if (totalToolCalls + turn.toolCalls.length > MAX_TOOL_CALLS_PER_MISSION) {
          throw new Error(`Przekroczono limit ${MAX_TOOL_CALLS_PER_MISSION} wywołań narzędzi w jednej misji.`);
        }

        messages.push({
          role: 'assistant',
          content: turn.content,
          tool_calls: turn.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: tc.rawArguments,
            },
          })),
        });

        for (const tc of turn.toolCalls) {
          if (abortController.signal.aborted) {
            throw new Error('MISSION_CANCELLED');
          }
          totalToolCalls += 1;
          const execRes = await this.executeMissionTool(tc.name, tc.arguments, mission.allowWrite, round);
          mission.steps = [...mission.steps, execRes.step];
          if (execRes.changeId && !mission.changeIds.includes(execRes.changeId)) {
            mission.changeIds = [...mission.changeIds, execRes.changeId];
          }
          mission.updatedAt = new Date().toISOString();
          this.saveMission(mission);
          this.notifyChanged();

          const serialized = scrubSecretsFromText(JSON.stringify(execRes.output ?? null));
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: tc.name,
            content:
              serialized.length > MAX_TOOL_RESULT_CHARS
                ? `${serialized.slice(0, MAX_TOOL_RESULT_CHARS)}...`
                : serialized,
          });
        }
      }

      if (!finalContent.trim()) {
        if (abortController.signal.aborted) {
          throw new Error('MISSION_CANCELLED');
        }
        messages.push({
          role: 'user',
          content:
            'Wszystkie zaplanowane wywołania narzędzi zostały zakończone. Sformułuj teraz końcowy raport misji w Markdown na podstawie uzyskanych wyników.',
        });
        const synth = await this.callProviderTurn({
          provider: resolved.provider,
          modelId: resolved.modelId,
          messages,
          tools: undefined,
          transport,
          signal: abortController.signal,
        });
        finalContent = synth.content;
        if (synth.completionTokens !== null) lastTokens = synth.completionTokens;
        if (synth.evalDurationNs !== null) lastEvalDurationNs = synth.evalDurationNs;
      }

      const cleanedReply = scrubSecretsFromText(finalContent.trim());
      if (!cleanedReply) {
        throw new Error('Model GPT-OSS 20B zwrócił pusty raport końcowy misji.');
      }

      const latestState = this.getMission(mission.id);
      if (latestState?.status === 'CANCELLED' || abortController.signal.aborted) {
        return latestState ?? mission;
      }

      const latencyMs = Math.max(1, Math.round(performance.now() - startedMs));
      const tokensPerSecond =
        lastTokens !== null && lastEvalDurationNs !== null && lastEvalDurationNs > 0
          ? Number((lastTokens / (lastEvalDurationNs / 1e9)).toFixed(2))
          : lastTokens !== null && latencyMs > 0
            ? Number((lastTokens / (latencyMs / 1000)).toFixed(2))
            : null;

      const completedAt = new Date().toISOString();
      mission.status = 'COMPLETED';
      mission.result = cleanedReply;
      mission.error = null;
      mission.latencyMs = latencyMs;
      mission.tokensPerSecond = tokensPerSecond;
      mission.completedAt = completedAt;
      mission.updatedAt = completedAt;
      this.saveMission(mission);
      this.notifyChanged();
      return mission;
    } catch (err) {
      const latestState = this.getMission(mission.id);
      const isCancelled =
        latestState?.status === 'CANCELLED' ||
        abortController.signal.aborted ||
        (err instanceof Error && err.message === 'MISSION_CANCELLED');

      const completedAt = new Date().toISOString();
      mission.latencyMs = Math.max(1, Math.round(performance.now() - startedMs));
      mission.completedAt = completedAt;
      mission.updatedAt = completedAt;

      if (isCancelled) {
        mission.status = 'CANCELLED';
        mission.error = 'Misja została anulowana przez operatora.';
      } else {
        mission.status = 'FAILED';
        mission.error = scrubSecretsFromText(err instanceof Error ? err.message : String(err)).slice(0, 600);
      }
      this.saveMission(mission);
      this.notifyChanged();
      return mission;
    } finally {
      if (this.runningMissionId === mission.id) {
        this.runningMissionId = null;
        this.activeAbortController = null;
      }
    }
  }

  public dispatchMissionAsync(
    input: CreateGptOssMissionInput,
    options?: { transport?: typeof fetch }
  ): GptOssMissionRecord {
    const created = this.createMission(input);
    this.scheduleDrain(options);
    return created;
  }

  public startMissionAsync(missionId: string, options?: { transport?: typeof fetch }): GptOssMissionRecord {
    const mission = this.getMission(missionId);
    if (!mission) {
      throw new Error(`Nie znaleziono misji ${missionId}.`);
    }
    if (mission.status === 'RUNNING') {
      return mission;
    }
    const now = new Date().toISOString();
    mission.status = 'QUEUED';
    mission.error = null;
    mission.updatedAt = now;
    this.saveMission(mission);
    this.notifyChanged();
    this.scheduleDrain(options);
    return mission;
  }

  private scheduleDrain(options?: { transport?: typeof fetch }): void {
    if (this.draining || this.closed) return;
    this.draining = true;
    queueMicrotask(() => {
      void this.drainQueue(options);
    });
  }

  private async drainQueue(options?: { transport?: typeof fetch }): Promise<void> {
    try {
      while (!this.closed) {
        if (this.runningMissionId) break;
        const nextRow = this.db
          .prepare("SELECT id FROM gpt_oss_missions WHERE status = 'QUEUED' ORDER BY created_at ASC LIMIT 1")
          .get() as { id?: string } | undefined;
        if (!nextRow?.id) break;
        await this.executeMission(nextRow.id, options);
      }
    } finally {
      this.draining = false;
    }
  }

  public getTelemetry(): GptOssSubagentTelemetry {
    let vllmUrl = DEFAULT_VLLM_BASE_URL;
    let ollamaUrl = DEFAULT_OLLAMA_BASE_URL;
    try {
      vllmUrl = this.getVllmBaseUrl();
    } catch {
      // fallback default
    }
    try {
      ollamaUrl = this.getOllamaBaseUrl();
    } catch {
      // fallback default
    }

    const providerStatus: ChatModelTelemetry['status'] = this.runningMissionId
      ? 'GENERATING'
      : this.activeProvider === 'vllm'
        ? this.vllmStatus
        : this.activeProvider === 'ollama'
          ? this.ollamaStatus
          : this.vllmStatus === 'MISSING_MODEL' || this.ollamaStatus === 'MISSING_MODEL'
            ? 'MISSING_MODEL'
            : this.vllmStatus === 'UNVERIFIED' && this.ollamaStatus === 'UNVERIFIED'
              ? 'UNVERIFIED'
              : 'OFFLINE';

    return {
      agentId: GPT_OSS_SUBAGENT_ID,
      modelId: this.getActiveModelId(),
      activeProvider: this.activeProvider,
      providerStatus,
      vllmBaseUrl: vllmUrl,
      ollamaBaseUrl: ollamaUrl,
      vllmStatus: this.vllmStatus,
      ollamaStatus: this.ollamaStatus,
      lastError: this.lastError,
      tools: getGptOssSubagentTools(true).map((t) => t.function.name),
      runningMissionId: this.runningMissionId,
      counts: this.getMissionCounts(),
      missions: this.listMissions(20),
      snapshots: this.subagent.getTelemetry().snapshots,
      updatedAt: new Date().toISOString(),
    };
  }

  public close(): void {
    this.closed = true;
    this.activeAbortController?.abort(new Error('SUBAGENT_SHUTDOWN'));
    try {
      this.db.close();
    } catch {
      // already closed
    }
  }
}

export const shipGptOssSubagent = new GptOssSubagentEngine();
