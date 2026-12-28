import type { MitekConversationRequest, MitekConversationResult } from './mitekLlm.ts';
import { redactConfiguredSecrets } from './security.ts';
import type { ChatEngineMode, GeminiEngineTelemetry } from './types.ts';

export const GEMINI_CHAT_MODEL = 'gemini-3.5-flash-lite' as const;
export const GEMINI_CHAT_MODEL_LABEL = 'Gemini 3.5 Flash Lite (WYŁĄCZONY — STRICT GPT-OSS 20B)' as const;
export const GEMINI_CHAT_SDK_LABEL = 'DISABLED (STRICT GPT-OSS 20B ONLY)' as const;
export const GEMINI_DEFAULT_THINKING_LEVEL: GeminiEngineTelemetry['thinkingLevel'] = 'minimal';

export interface GeminiInteractionStepLike {
  type: string;
  id?: string;
  name?: string;
  arguments?: Record<string, unknown> | string;
  content?: Array<{ type: string; text?: string }>;
  text?: string;
  [key: string]: unknown;
}

export interface GeminiInteractionResponseLike {
  id?: string;
  status?: string;
  output_text?: string;
  steps?: GeminiInteractionStepLike[];
}

export interface GeminiInteractionsClientLike {
  interactions: {
    create: (params: Record<string, unknown>) => Promise<GeminiInteractionResponseLike>;
  };
}

export class GeminiChatError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 403, code = 'GEMINI_DISABLED') {
    super(redactConfiguredSecrets(message));
    this.name = 'GeminiChatError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function formatGeminiError(_err: unknown): GeminiChatError {
  return new GeminiChatError(
    'Silnik Gemini jest trwale wyłączony. Jedynym dozwolonym modelem czatu, MCP i API jest GPT-OSS 20B (openai/gpt-oss-20b / @cf/openai/gpt-oss-20b).',
    403,
    'GEMINI_DISABLED'
  );
}

export class ShipGeminiChatEngine {
  private chatEngineMode: ChatEngineMode = 'LOCAL_VLLM_ONLY';
  private thinkingLevel: GeminiEngineTelemetry['thinkingLevel'] = GEMINI_DEFAULT_THINKING_LEVEL;
  private status: GeminiEngineTelemetry['status'] = 'LOCAL_ONLY';
  private lastError: string | null = 'Gemini jest trwale wyłączony (GPT-OSS 20B ONLY).';

  public isConfigured(): boolean {
    return false;
  }

  public getChatEngineMode(): ChatEngineMode {
    return 'LOCAL_VLLM_ONLY';
  }

  public setChatEngineMode(mode: ChatEngineMode): ChatEngineMode {
    if (mode !== 'LOCAL_VLLM_ONLY') {
      throw new GeminiChatError(
        'Silnik Gemini jest trwale wyłączony. Jedynym dozwolonym silnikiem jest GPT-OSS 20B (LOCAL_VLLM_ONLY).',
        403,
        'GEMINI_DISABLED'
      );
    }
    this.chatEngineMode = 'LOCAL_VLLM_ONLY';
    this.status = 'LOCAL_ONLY';
    return this.chatEngineMode;
  }

  public setThinkingLevel(level: GeminiEngineTelemetry['thinkingLevel']): void {
    this.thinkingLevel = level;
  }

  public getTelemetry(): GeminiEngineTelemetry {
    return {
      modelId: GEMINI_CHAT_MODEL,
      modelLabel: GEMINI_CHAT_MODEL_LABEL,
      sdk: GEMINI_CHAT_SDK_LABEL,
      chatEngineMode: 'LOCAL_VLLM_ONLY',
      configured: false,
      status: this.status,
      thinkingLevel: this.thinkingLevel,
      totalCalls: 0,
      lastLatencyMs: null,
      lastInteractionId: null,
      lastError: this.lastError,
    };
  }

  public async generateReply(
    _req: MitekConversationRequest,
    _clientOverride?: GeminiInteractionsClientLike
  ): Promise<MitekConversationResult> {
    this.status = 'LOCAL_ONLY';
    this.lastError = 'Gemini jest trwale wyłączony (GPT-OSS 20B ONLY).';
    throw new GeminiChatError(
      'Silnik Gemini jest trwale wyłączony. Jedynym dozwolonym modelem czatu, MCP i API jest GPT-OSS 20B (openai/gpt-oss-20b / @cf/openai/gpt-oss-20b).',
      403,
      'GEMINI_DISABLED'
    );
  }
}

export const shipGeminiChatEngine = new ShipGeminiChatEngine();
