import { loadServerConfig, sanitizeOutput, type ServerConfig } from './config';

export const CLOUDFLARE_GPT_OSS_MODEL = '@cf/openai/gpt-oss-20b';
export const CLOUDFLARE_GPT_OSS_PROVIDER = 'Cloudflare Workers AI';
export const VLLM_DEFAULT_GPT_OSS_MODEL = 'openai/gpt-oss-20b';

export interface OpenAiToolDeclaration {
  type: 'function';
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface GptOssMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: {
      name: string;
      arguments: string;
    };
  }>;
}

export interface ParsedGptOssToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  rawArguments: string;
}

export interface ParsedGptOssTurn {
  content: string;
  toolCalls: ParsedGptOssToolCall[];
  model: string | null;
  finishReason: string | null;
  raw: unknown;
}

export type GptOssTarget =
  | {
      kind: 'vllm';
      provider: string;
      model: string;
      chatCompletionsUrl: string;
      modelsUrl: string;
      apiKey: string;
      hostLabel: string;
      isLoopback: boolean;
    }
  | {
      kind: 'cloudflare_workers_ai';
      provider: string;
      model: string;
      chatCompletionsUrl: string;
      responsesUrl: string;
      apiKey: string;
      accountId: string;
    };

export function resolveOpenAiCompatibleEndpoints(rawBaseUrl: string) {
  const trimmed = String(rawBaseUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  const hostname = parsed.hostname.toLowerCase();
  const isLoopback =
    hostname === '127.0.0.1' ||
    hostname === 'localhost' ||
    hostname === '::1' ||
    hostname === '[::1]';
  const hostLabel = parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;

  let chatCompletionsUrl: string;
  let modelsUrl: string;
  if (/\/chat\/completions$/i.test(trimmed)) {
    chatCompletionsUrl = trimmed;
    modelsUrl = trimmed.replace(/\/chat\/completions$/i, '/models');
  } else if (/\/v1$/i.test(trimmed)) {
    chatCompletionsUrl = `${trimmed}/chat/completions`;
    modelsUrl = `${trimmed}/models`;
  } else {
    chatCompletionsUrl = `${trimmed}/v1/chat/completions`;
    modelsUrl = `${trimmed}/v1/models`;
  }

  return {
    normalizedBaseUrl: trimmed,
    modelsUrl,
    chatCompletionsUrl,
    hostLabel,
    isLoopback,
  };
}

export function resolveGptOssTarget(cfg: ServerConfig = loadServerConfig()): GptOssTarget | null {
  const vllm = resolveOpenAiCompatibleEndpoints(cfg.gptOssBaseUrl);
  if (vllm && (cfg.gptOssApiKey || vllm.isLoopback)) {
    return {
      kind: 'vllm',
      provider: `vLLM (${vllm.hostLabel} · GPT-OSS 20B Exclusive)`,
      model: cfg.gptOssModel || VLLM_DEFAULT_GPT_OSS_MODEL,
      chatCompletionsUrl: vllm.chatCompletionsUrl,
      modelsUrl: vllm.modelsUrl,
      apiKey: cfg.gptOssApiKey,
      hostLabel: vllm.hostLabel,
      isLoopback: vllm.isLoopback,
    };
  }

  if (cfg.cloudflareAccountId && cfg.cloudflareApiToken) {
    const base = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.cloudflareAccountId)}/ai/v1`;
    return {
      kind: 'cloudflare_workers_ai',
      provider: CLOUDFLARE_GPT_OSS_PROVIDER,
      model: CLOUDFLARE_GPT_OSS_MODEL,
      chatCompletionsUrl: `${base}/chat/completions`,
      responsesUrl: `${base}/responses`,
      apiKey: cfg.cloudflareApiToken,
      accountId: cfg.cloudflareAccountId,
    };
  }

  return null;
}

export function toOpenAiTools(tools: OpenAiToolDeclaration[]) {
  return tools.map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

function safeParseToolArgs(raw: unknown): { parsed: Record<string, unknown>; rawText: string } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return {
      parsed: raw as Record<string, unknown>,
      rawText: JSON.stringify(raw),
    };
  }
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (!str) return { parsed: {}, rawText: '{}' };
  try {
    const parsed = JSON.parse(str) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { parsed: parsed as Record<string, unknown>, rawText: str };
    }
  } catch {
    // Fall through with empty args object
  }
  return { parsed: {}, rawText: str };
}

function extractTextFromContentField(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const block of content) {
      if (typeof block === 'string') {
        if (block.trim()) parts.push(block.trim());
      } else if (block && typeof block === 'object') {
        const b = block as { type?: string; text?: string; output_text?: string };
        if (b.type === 'reasoning' || b.type === 'thinking') continue;
        const t = typeof b.text === 'string' ? b.text : typeof b.output_text === 'string' ? b.output_text : '';
        if (t.trim()) parts.push(t.trim());
      }
    }
    return parts.join('\n').trim();
  }
  return '';
}

export function parseGptOssResponse(raw: unknown): ParsedGptOssTurn {
  const root = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const data = (
    root.result && typeof root.result === 'object' && !Array.isArray(root.result)
      ? root.result
      : root
  ) as Record<string, unknown>;

  const model = typeof data.model === 'string' ? data.model : typeof root.model === 'string' ? root.model : null;

  // 1. Standard OpenAI Chat Completions format
  if (Array.isArray(data.choices) && data.choices.length > 0) {
    const choice = (data.choices[0] || {}) as {
      finish_reason?: string;
      message?: {
        content?: unknown;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: unknown };
          name?: string;
          arguments?: unknown;
        }>;
      };
    };
    const msg = choice.message || {};
    const content = extractTextFromContentField(msg.content);
    const toolCalls: ParsedGptOssToolCall[] = Array.isArray(msg.tool_calls)
      ? msg.tool_calls
          .map((tc, idx) => {
            const name = tc?.function?.name || tc?.name || '';
            if (!name) return null;
            const args = safeParseToolArgs(tc?.function?.arguments ?? tc?.arguments);
            return {
              id: tc?.id || `call_${idx}_${Date.now()}`,
              name,
              arguments: args.parsed,
              rawArguments: args.rawText,
            };
          })
          .filter((x): x is ParsedGptOssToolCall => Boolean(x))
      : [];
    return {
      content,
      toolCalls,
      model,
      finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
      raw,
    };
  }

  // 2. OpenAI / Cloudflare Responses API format
  const finishReason =
    typeof data.status === 'string'
      ? data.status === 'incomplete'
        ? ((data.incomplete_details as { reason?: string } | undefined)?.reason ?? 'incomplete')
        : data.status
      : null;

  const toolCalls: ParsedGptOssToolCall[] = [];
  const messageTexts: string[] = [];

  if (Array.isArray(data.output)) {
    for (const item of data.output) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as {
        type?: string;
        role?: string;
        call_id?: string;
        id?: string;
        name?: string;
        arguments?: unknown;
        content?: unknown;
        text?: string;
      };
      if (entry.type === 'function_call' && typeof entry.name === 'string' && entry.name) {
        const args = safeParseToolArgs(entry.arguments);
        toolCalls.push({
          id: entry.call_id || entry.id || `call_${toolCalls.length}_${Date.now()}`,
          name: entry.name,
          arguments: args.parsed,
          rawArguments: args.rawText,
        });
      } else if (entry.type === 'message' || entry.role === 'assistant') {
        const t = extractTextFromContentField(entry.content ?? entry.text);
        if (t) messageTexts.push(t);
      } else if (entry.type === 'output_text' && typeof entry.text === 'string' && entry.text.trim()) {
        messageTexts.push(entry.text.trim());
      }
    }
  }

  const directText =
    typeof data.output_text === 'string' && data.output_text.trim()
      ? data.output_text.trim()
      : typeof data.response === 'string' && data.response.trim()
      ? data.response.trim()
      : messageTexts.join('\n\n').trim();

  return {
    content: directText,
    toolCalls,
    model,
    finishReason,
    raw,
  };
}

function buildResponsesInputFromMessages(messages: GptOssMessage[]) {
  const instructions = messages
    .filter((m) => m.role === 'system' && typeof m.content === 'string' && m.content.trim())
    .map((m) => m.content!.trim())
    .join('\n\n');

  const items: Array<Record<string, unknown>> = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role === 'user') {
      items.push({ role: 'user', content: m.content || '' });
    } else if (m.role === 'assistant') {
      if (m.content) {
        items.push({ role: 'assistant', content: m.content });
      }
      if (Array.isArray(m.tool_calls)) {
        for (const tc of m.tool_calls) {
          items.push({
            type: 'function_call',
            call_id: tc.id,
            name: tc.function.name,
            arguments: tc.function.arguments,
          });
        }
      }
    } else if (m.role === 'tool') {
      items.push({
        type: 'function_call_output',
        call_id: m.tool_call_id || `call_${Date.now()}`,
        output: m.content || '',
      });
    }
  }

  return { instructions, items };
}

export async function requestGptOssTurn(params: {
  target: GptOssTarget;
  messages: GptOssMessage[];
  tools?: OpenAiToolDeclaration[];
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
  cfg?: ServerConfig;
}): Promise<ParsedGptOssTurn> {
  const cfg = params.cfg ?? loadServerConfig();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.target.apiKey) {
    headers.Authorization = `Bearer ${params.target.apiKey}`;
  }

  const timeoutSignal = AbortSignal.timeout(params.timeoutMs ?? 60_000);
  const signal = params.signal ? AbortSignal.any([params.signal, timeoutSignal]) : timeoutSignal;

  const hasTools = Array.isArray(params.tools) && params.tools.length > 0;
  const chatBody: Record<string, unknown> = {
    model: params.target.model,
    messages: params.messages,
    max_tokens: params.maxTokens ?? 2048,
    temperature: params.temperature ?? 0.4,
    stream: false,
  };
  if (hasTools) {
    chatBody.tools = toOpenAiTools(params.tools!);
    chatBody.tool_choice = 'auto';
  }

  const chatResp = await fetch(params.target.chatCompletionsUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify(chatBody),
    signal,
  });

  if (chatResp.ok) {
    const json = (await chatResp.json()) as unknown;
    const parsed = parseGptOssResponse(json);
    if (parsed.content || parsed.toolCalls.length > 0) {
      return parsed;
    }
    // If Cloudflare returned empty content on chat/completions (e.g., reasoning-only), try Responses API
    if (params.target.kind !== 'cloudflare_workers_ai') {
      return parsed;
    }
  } else if (params.target.kind !== 'cloudflare_workers_ai') {
    const errText = sanitizeOutput(await chatResp.text(), cfg).slice(0, 320);
    throw new Error(`vLLM HTTP ${chatResp.status}: ${errText}`);
  } else {
    // Capture Cloudflare chat/completions error before attempting Responses API fallback
    const firstErrStatus = chatResp.status;
    const firstErrBody = sanitizeOutput(await chatResp.text(), cfg).slice(0, 320);
    if (firstErrStatus === 401 || firstErrStatus === 403 || firstErrStatus === 429) {
      throw new Error(`Cloudflare Workers AI HTTP ${firstErrStatus}: ${firstErrBody}`);
    }
  }

  // Cloudflare Workers AI Responses API path (/ai/v1/responses)
  if (params.target.kind === 'cloudflare_workers_ai') {
    const { instructions, items } = buildResponsesInputFromMessages(params.messages);
    const responsesBody: Record<string, unknown> = {
      model: params.target.model,
      input: items.length === 1 && items[0].role === 'user' ? items[0].content : items,
      ...(instructions ? { instructions } : {}),
      reasoning: { effort: 'low' },
      max_output_tokens: params.maxTokens ?? 2048,
    };
    if (hasTools) {
      responsesBody.tools = params.tools!.map((t) => ({
        type: 'function',
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      }));
    }
    const resp2 = await fetch(params.target.responsesUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(responsesBody),
      signal,
    });
    if (!resp2.ok) {
      const errText = sanitizeOutput(await resp2.text(), cfg).slice(0, 320);
      throw new Error(`Cloudflare Workers AI HTTP ${resp2.status}: ${errText}`);
    }
    const json2 = (await resp2.json()) as unknown;
    return parseGptOssResponse(json2);
  }

  throw new Error('Nie uzyskano odpowiedzi z silnika GPT-OSS 20B.');
}

export async function probeCloudflareGptOss20b(cfg: ServerConfig = loadServerConfig()) {
  if (!cfg.cloudflareAccountId || !cfg.cloudflareApiToken) {
    return {
      ok: false,
      configured: false,
      latencyMs: null as number | null,
      provider: CLOUDFLARE_GPT_OSS_PROVIDER,
      modelId: CLOUDFLARE_GPT_OSS_MODEL,
      error: 'Brak CLOUDFLARE_ACCOUNT_ID lub CLOUDFLARE_API_TOKEN w Secrets.',
    };
  }

  const target: GptOssTarget = {
    kind: 'cloudflare_workers_ai',
    provider: CLOUDFLARE_GPT_OSS_PROVIDER,
    model: CLOUDFLARE_GPT_OSS_MODEL,
    chatCompletionsUrl: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.cloudflareAccountId)}/ai/v1/chat/completions`,
    responsesUrl: `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.cloudflareAccountId)}/ai/v1/responses`,
    apiKey: cfg.cloudflareApiToken,
    accountId: cfg.cloudflareAccountId,
  };

  const started = Date.now();
  try {
    const turn = await requestGptOssTurn({
      target,
      messages: [
        { role: 'system', content: 'Respond concisely.' },
        { role: 'user', content: 'Reply strictly with: BASTILLA_OK' },
      ],
      maxTokens: 256,
      temperature: 0,
      timeoutMs: 15_000,
      cfg,
    });
    const latencyMs = Date.now() - started;
    if (turn.content) {
      return {
        ok: true,
        configured: true,
        latencyMs,
        provider: CLOUDFLARE_GPT_OSS_PROVIDER,
        modelId: turn.model || CLOUDFLARE_GPT_OSS_MODEL,
        error: null as string | null,
      };
    }
    return {
      ok: false,
      configured: true,
      latencyMs,
      provider: CLOUDFLARE_GPT_OSS_PROVIDER,
      modelId: turn.model || CLOUDFLARE_GPT_OSS_MODEL,
      error: 'Cloudflare Workers AI (@cf/openai/gpt-oss-20b) odpowiedział HTTP 200, ale bez treści tekstowej.',
    };
  } catch (err: unknown) {
    return {
      ok: false,
      configured: true,
      latencyMs: Date.now() - started,
      provider: CLOUDFLARE_GPT_OSS_PROVIDER,
      modelId: CLOUDFLARE_GPT_OSS_MODEL,
      error: sanitizeOutput(err instanceof Error ? err.message : String(err), cfg),
    };
  }
}
