import { GoogleGenAI } from '@google/genai';
import type {
  ExecutionDetail,
  Priorytet0Verification,
} from '../src/lib/types';
import {
  BASTILLA_MITEK_TOOLS,
  buildBastillaMitekSystemInstruction,
  executeSubagentToolCall,
  recordSubagentTurnTelemetry,
} from './bastillaMitek';
import { getSecretsInventory, loadServerConfig, sanitizeOutput } from './config';
import { collectInfrastructureProfile, isSshConfigured, execSshCommand } from './infra';
import { MCP_TOOLS } from './mcp';

let cachedVerification: Priorytet0Verification | null = null;

function createGeminiClient(apiKey: string) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout: 20000,
    },
  });
}

export type ChatHistoryTurn = { role: 'user' | 'assistant'; content: string };

const TOOL_NAME_REGEX =
  /\b(?:host_inspect|exec_diagnostic_command|ars360_diagnose|project_list_files|project_read_file|run_unit_tests|process_list|service_status|subagent_memory_save|subagent_enqueue_task|ebon_hawk_28_migrate_over_ssh|alex1_migrate_over_ssh|system_sync|github_sync|si_ask)\b/i;

const TECHNICAL_ACTION_REGEX =
  /(?:wylistuj|listuj|odczytaj|pokaż pliki|pokaz pliki|pliki projektu|kod źródłowy|kod zrodlowy|testy jednostkowe|testy projektu|ars[\s-]?360|kobayashi|arsdns|asdns|parametry (?:środowiska|srodowiska|hosta|systemu|serwera)|procesy na hoście|procesy systemowe|usługi systemd|uslugi systemd|zapisz w pamięci|zapamiętaj w bazie|pamięć agenta|kolejk[aę] zadań|task_queue|migruj|migracj|połączeni[aeu]?\s+(?:ssh|mcp)|novnc|xfce|ebon[\s_-]?hawk|alex[\s_-]?1|debian 13|konektor\s*2809|outbound-preview|zsynchronizuj|synchronizuj|github|repozytorium|git\s+(?:push|pull|status|commit)|(?:uruchom|wykonaj|odpal)\s+(?:polecenie|komend|test|diagnostyk|skrypt|narzędzi|narzedzi)|(?:sprawdź|sprawdz|zweryfikuj|przeanalizuj|zbadaj)\s+(?:pliki|plik|kod|testy|środowisk|srodowisk|host|system|połączeni|polaczeni|ssh|mcp|ars|ram|cpu|dysk|usług|uslug|proces|pamię|pamie|serwer|baz[ęe]|sqlite))/i;

export function shouldAttachSystemTools(message: string): boolean {
  const trimmed = String(message || '').trim();
  if (!trimmed) return false;
  return TOOL_NAME_REGEX.test(trimmed) || TECHNICAL_ACTION_REGEX.test(trimmed);
}

export type GeminiStepItem =
  | { type: 'user_input'; content: Array<{ type: 'text'; text: string }> }
  | { type: 'model_output'; content: Array<{ type: 'text'; text: string }> };

export function buildGeminiStepListInput(
  history: ChatHistoryTurn[],
  currentMessage: string
): string | GeminiStepItem[] {
  const current = String(currentMessage || '').trim();
  const validHistory = (Array.isArray(history) ? history : [])
    .filter((m) => {
      if (!m || typeof m.content !== 'string') return false;
      const t = m.content.trim();
      if (!t) return false;
      if (m.role === 'assistant' && t === 'Brak odpowiedzi tekstowej z modelu Gemini.') return false;
      if (m.role === 'assistant' && t.startsWith('Błąd wykonania:')) return false;
      return true;
    })
    .slice(-10)
    .map((m) => ({
      role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
      content: m.content.trim(),
    }));

  while (
    validHistory.length > 0 &&
    validHistory[validHistory.length - 1].role === 'user' &&
    validHistory[validHistory.length - 1].content === current
  ) {
    validHistory.pop();
  }

  if (validHistory.length === 0) {
    return current;
  }

  const steps: GeminiStepItem[] = validHistory.map((m) =>
    m.role === 'user'
      ? { type: 'user_input' as const, content: [{ type: 'text' as const, text: m.content }] }
      : { type: 'model_output' as const, content: [{ type: 'text' as const, text: m.content }] }
  );
  steps.push({ type: 'user_input', content: [{ type: 'text', text: current }] });
  return steps;
}

export function extractInteractionText(interaction: {
  output_text?: unknown;
  outputs?: unknown;
  steps?: unknown;
} | null | undefined): string {
  if (!interaction) return '';
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }

  if (Array.isArray(interaction.outputs)) {
    const outParts: string[] = [];
    for (const out of interaction.outputs) {
      if (out && typeof out === 'object') {
        const record = out as Record<string, unknown>;
        if (typeof record.text === 'string' && record.text.trim()) {
          outParts.push(record.text.trim());
        } else if (Array.isArray(record.content)) {
          for (const part of record.content) {
            if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
              const t = String((part as Record<string, unknown>).text).trim();
              if (t) outParts.push(t);
            }
          }
        }
      }
    }
    if (outParts.length > 0) return outParts.join('\n\n');
  }

  if (Array.isArray(interaction.steps)) {
    const stepParts: string[] = [];
    for (let i = interaction.steps.length - 1; i >= 0; i--) {
      const step = interaction.steps[i];
      if (!step || typeof step !== 'object') continue;
      const rec = step as Record<string, unknown>;
      if (rec.type === 'function_call' || rec.type === 'function_result' || rec.type === 'user_input') {
        if (stepParts.length > 0) break;
        continue;
      }
      if ((rec.type === 'text' || rec.type === 'model_output') && typeof rec.text === 'string' && rec.text.trim()) {
        stepParts.unshift(rec.text.trim());
      } else if (Array.isArray(rec.content)) {
        const texts = rec.content
          .map((c) => (c && typeof c === 'object' && typeof (c as Record<string, unknown>).text === 'string'
            ? String((c as Record<string, unknown>).text).trim()
            : ''))
          .filter(Boolean);
        if (texts.length > 0) stepParts.unshift(texts.join('\n'));
      }
    }
    if (stepParts.length > 0) return stepParts.join('\n\n');
  }

  return '';
}

export function buildFallbackToolSummary(executionDetails: ExecutionDetail[]): string {
  if (executionDetails.length === 0) {
    return 'Przepraszam, nie udało się tym razem wygenerować pełnej odpowiedzi tekstowej. Napisz jeszcze raz lub rozwiń pytanie, a odpowiem od razu.';
  }
  const lines = executionDetails.map((d) => {
    const compactOutput = d.output.replace(/\s+/g, ' ').slice(0, 320);
    return `- \`${d.tool}\` (exit=${d.exitCode}, host=${d.hostId}, ${d.durationMs} ms): ${compactOutput}`;
  });
  return [
    `Wykonałam ${executionDetails.length} operacji narzędziowych MCP w tej turze:`,
    ...lines,
  ].join('\n');
}

async function probeGptOssEndpoint(cfg: ReturnType<typeof loadServerConfig>) {
  if ((!cfg.gptOssApiKey || !cfg.gptOssBaseUrl) && cfg.cloudflareAccountId && cfg.cloudflareApiToken) {
    const started = Date.now();
    try {
      const resp = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.cloudflareAccountId)}/ai/run/@cf/openai/gpt-oss-20b`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.cloudflareApiToken}`,
          },
          body: JSON.stringify({
            messages: [{ role: 'user', content: 'Reply strictly with: BASTILLA_OK' }],
            max_tokens: 16,
          }),
          signal: AbortSignal.timeout(8000),
        }
      );
      const latencyMs = Date.now() - started;
      if (resp.ok) {
        return {
          ok: true,
          latencyMs,
          provider: 'Cloudflare Workers AI',
          modelId: '@cf/openai/gpt-oss-20b',
          error: null as string | null,
        };
      }
      const errText = sanitizeOutput(await resp.text(), cfg).slice(0, 240);
      return {
        ok: false,
        latencyMs,
        provider: 'Cloudflare Workers AI',
        modelId: '@cf/openai/gpt-oss-20b',
        error: `Cloudflare HTTP ${resp.status}: ${errText}`,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        provider: 'Cloudflare Workers AI',
        modelId: '@cf/openai/gpt-oss-20b',
        error: sanitizeOutput(err instanceof Error ? err.message : 'Cloudflare connection failed', cfg),
      };
    }
  }

  if (!cfg.gptOssApiKey || !cfg.gptOssBaseUrl) {
    return {
      ok: false,
      latencyMs: null as number | null,
      provider: 'Unconfigured',
      modelId: cfg.gptOssModel,
      error:
        'Brak wymaganych sekretów GPT_OSS_API_KEY/GPT_OSS_BASE_URL (lub CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN) w panelu Secrets.',
    };
  }

  const started = Date.now();
  const endpoint = cfg.gptOssBaseUrl.endsWith('/chat/completions')
    ? cfg.gptOssBaseUrl
    : `${cfg.gptOssBaseUrl}/chat/completions`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.gptOssApiKey}`,
      },
      body: JSON.stringify({
        model: cfg.gptOssModel,
        messages: [
          {
            role: 'user',
            content: 'Reply strictly with: BASTILLA_OK',
          },
        ],
        max_tokens: 16,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    const latencyMs = Date.now() - started;
    if (!resp.ok) {
      const errText = sanitizeOutput(await resp.text(), cfg).slice(0, 240);
      return {
        ok: false,
        latencyMs,
        provider: new URL(cfg.gptOssBaseUrl).hostname,
        modelId: cfg.gptOssModel,
        error: `HTTP ${resp.status}: ${errText}`,
      };
    }

    const data = (await resp.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };

    return {
      ok: Boolean(data.choices?.[0]?.message?.content),
      latencyMs,
      provider: new URL(cfg.gptOssBaseUrl).hostname,
      modelId: data.model || cfg.gptOssModel,
      error: null as string | null,
    };
  } catch (err: unknown) {
    const e = err as { message?: string };
    return {
      ok: false,
      latencyMs: Date.now() - started,
      provider: cfg.gptOssBaseUrl,
      modelId: cfg.gptOssModel,
      error: sanitizeOutput(e.message || 'Połączenie z GPT-OSS nie powiodło się', cfg),
    };
  }
}

async function probeGeminiFallback(cfg: ReturnType<typeof loadServerConfig>) {
  if (!cfg.geminiApiKey) {
    return {
      ok: false,
      latencyMs: null as number | null,
      modelId: 'none',
      error: 'Brak klucza GEMINI_API_KEY w zmiennych środowiskowych serwera.',
    };
  }

  const ai = createGeminiClient(cfg.geminiApiKey);
  const candidates: Array<{ model: string; thinking: 'minimal' | 'low' }> = [
    { model: 'gemini-3.5-flash-lite', thinking: 'minimal' },
    { model: 'gemini-helium', thinking: 'minimal' },
    { model: 'gemini-4-hydrogen', thinking: 'low' },
  ];

  for (const item of candidates) {
    const started = Date.now();
    try {
      const interaction = await ai.interactions.create({
        model: item.model,
        input: 'Odpowiedz jednym słowem: GOTOWY',
        generation_config: { thinking_level: item.thinking },
        store: false,
      });
      const latencyMs = Date.now() - started;
      if (interaction.output_text) {
        return {
          ok: true,
          latencyMs,
          modelId: item.model,
          error: null as string | null,
        };
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (item.model === candidates[candidates.length - 1].model) {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          modelId: item.model,
          error: sanitizeOutput(msg, cfg),
        };
      }
    }
  }

  return {
    ok: false,
    latencyMs: null,
    modelId: 'gemini-3.5-flash-lite',
    error: 'Nie uzyskano odpowiedzi z Gemini Interactions API.',
  };
}

export async function runPriorytet0Verification(
  forceRefresh = false
): Promise<Priorytet0Verification> {
  if (!forceRefresh && cachedVerification) {
    return cachedVerification;
  }

  const cfg = loadServerConfig();
  const secrets = getSecretsInventory(cfg);
  const infra = await collectInfrastructureProfile();

  // Check SSH, remote MCP, and native Debian 13 ebon_hawk_28 VM status independently
  const sshConfigured = isSshConfigured();
  const mcpConfigured = Boolean(cfg.vesselMcpUrl && cfg.vesselMcpToken);
  let sshConnected = false;
  let mcpConnected = false;

  if (sshConfigured) {
    const sshProbe = await execSshCommand('echo SSH_OK', 4000);
    sshConnected = sshProbe.exitCode === 0;
  }
  if (mcpConfigured) {
    try {
      const resp = await fetch(`${cfg.vesselMcpUrl}/health`, {
        headers: { Authorization: `Bearer ${cfg.vesselMcpToken}` },
        signal: AbortSignal.timeout(4000),
      });
      mcpConnected = resp.ok;
    } catch {
      mcpConnected = false;
    }
  }

  let vesselStatus: Priorytet0Verification['EBON_HAWK_28_CONNECTION_STATUS'] =
    'BLOCKED_MISSING_CREDENTIALS';
  if (sshConnected && mcpConnected) {
    vesselStatus = 'CONNECTED_SSH_AND_MCP';
  } else if (sshConnected) {
    vesselStatus = 'CONNECTED_SSH';
  } else if (mcpConnected) {
    vesselStatus = 'CONNECTED_MCP';
  } else if (
    infra.target === 'EBON_HAWK_28_LOCAL_VM' &&
    infra.isDebian13Trixie &&
    infra.systemdAvailable &&
    infra.environmentClass === 'FULL_EXTERNAL_VM'
  ) {
    vesselStatus = 'CONNECTED_LOCAL_VM';
  } else if (sshConfigured || mcpConfigured) {
    vesselStatus = 'UNREACHABLE';
  }

  // Probe Primary GPT-OSS 20B first; fall back to Gemini only if unavailable
  const gptProbe = await probeGptOssEndpoint(cfg);
  let result: Priorytet0Verification;

  if (gptProbe.ok) {
    result = {
      API_CONNECTION_STATUS: 'CONNECTED',
      AUTHENTICATION_STATUS: 'AUTHENTICATED',
      ACTUAL_PROVIDER: gptProbe.provider,
      ACTUAL_MODEL_ID: gptProbe.modelId,
      AGENT_CONNECTION_STATUS: 'GPT_OSS_ACTIVE',
      MCP_TOOLS_AVAILABLE: MCP_TOOLS.map((t) => t.name),
      EBON_HAWK_28_CONNECTION_STATUS: vesselStatus,
      EXECUTION_ENVIRONMENT: `${infra.environmentClass} (${infra.virtualization} · ${infra.osName})`,
      REAL_RESPONSE_LATENCY: `${gptProbe.latencyMs} ms`,
      latencyMs: gptProbe.latencyMs,
      primaryAgentConfigured: true,
      primaryAgentError: null,
      fallbackActive: false,
      environmentClass: infra.environmentClass,
      sshConnected,
      mcpConnected,
      graphicsDesktopUrl: cfg.vesselNovncUrl || null,
      secrets,
      checkedAt: new Date().toISOString(),
    };
  } else {
    const gemProbe = await probeGeminiFallback(cfg);
    result = {
      API_CONNECTION_STATUS: gemProbe.ok
        ? 'FALLBACK_CONNECTED'
        : cfg.geminiApiKey
        ? 'ERROR'
        : 'UNCONFIGURED',
      AUTHENTICATION_STATUS: gemProbe.ok
        ? 'AUTHENTICATED'
        : cfg.geminiApiKey
        ? 'AUTH_FAILED'
        : 'MISSING_KEY',
      ACTUAL_PROVIDER: gemProbe.ok ? 'Google Gemini API (Fallback)' : 'Unavailable',
      ACTUAL_MODEL_ID: gemProbe.ok ? gemProbe.modelId : 'none',
      AGENT_CONNECTION_STATUS: gemProbe.ok ? 'GEMINI_FALLBACK_ACTIVE' : 'OFFLINE',
      MCP_TOOLS_AVAILABLE: MCP_TOOLS.map((t) => t.name),
      EBON_HAWK_28_CONNECTION_STATUS: vesselStatus,
      EXECUTION_ENVIRONMENT: `${infra.environmentClass} (${infra.virtualization} · ${infra.osName})`,
      REAL_RESPONSE_LATENCY:
        gemProbe.latencyMs !== null ? `${gemProbe.latencyMs} ms` : 'unavailable',
      latencyMs: gemProbe.latencyMs,
      primaryAgentConfigured: Boolean(
        (cfg.gptOssApiKey && cfg.gptOssBaseUrl) || (cfg.cloudflareAccountId && cfg.cloudflareApiToken)
      ),
      primaryAgentError: gptProbe.error,
      fallbackActive: true,
      environmentClass: infra.environmentClass,
      sshConnected,
      mcpConnected,
      graphicsDesktopUrl: cfg.vesselNovncUrl || null,
      secrets,
      checkedAt: new Date().toISOString(),
    };
  }

  cachedVerification = result;
  return result;
}

export async function runAgentChatTurn(params: {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  preferPrimary?: boolean;
}) {
  const cfg = loadServerConfig();
  const verification = await runPriorytet0Verification(false);
  const executionDetails: ExecutionDetail[] = [];

  const useTools = shouldAttachSystemTools(params.message);
  const systemInstruction = buildBastillaMitekSystemInstruction(verification, {
    conversationalMode: !useTools,
  });

  const cleanHistory = (Array.isArray(params.history) ? params.history : [])
    .filter(
      (m) =>
        m &&
        typeof m.content === 'string' &&
        m.content.trim().length > 0 &&
        m.content.trim() !== 'Brak odpowiedzi tekstowej z modelu Gemini.' &&
        !m.content.trim().startsWith('Błąd wykonania:')
    )
    .slice(-10);

  // Attempt Cloudflare Workers AI @cf/openai/gpt-oss-20b if configured & requested
  if (
    (!cfg.gptOssApiKey || !cfg.gptOssBaseUrl) &&
    cfg.cloudflareAccountId &&
    cfg.cloudflareApiToken &&
    params.preferPrimary !== false
  ) {
    const started = Date.now();
    try {
      const resp = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfg.cloudflareAccountId)}/ai/run/@cf/openai/gpt-oss-20b`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.cloudflareApiToken}`,
          },
          body: JSON.stringify({
            messages: [
              { role: 'system', content: systemInstruction },
              ...cleanHistory,
              { role: 'user', content: params.message },
            ],
          }),
          signal: AbortSignal.timeout(15000),
        }
      );
      if (resp.ok) {
        const data = (await resp.json()) as {
          result?: { response?: string };
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = data.result?.response || data.choices?.[0]?.message?.content;
        if (content && content.trim()) {
          recordSubagentTurnTelemetry({
            provider: 'Cloudflare Workers AI',
            modelId: '@cf/openai/gpt-oss-20b',
            toolsUsed: executionDetails,
          });
          return {
            content: sanitizeOutput(content.trim(), cfg),
            provider: 'Cloudflare Workers AI',
            modelId: '@cf/openai/gpt-oss-20b',
            requestedAgent: 'Bastilla Mitek (PROJECT_LEAD · GPT-OSS 20B)',
            fallbackUsed: false,
            fallbackReason: null,
            latencyMs: Date.now() - started,
            executionDetails,
          };
        }
      }
    } catch {
      // Fall through cleanly to Gemini fallback
    }
  }

  // Attempt OpenAI-compatible GPT-OSS 20B with optional Bastilla Mitek tool calling if configured
  if (cfg.gptOssApiKey && cfg.gptOssBaseUrl && params.preferPrimary !== false) {
    const started = Date.now();
    const endpoint = cfg.gptOssBaseUrl.endsWith('/chat/completions')
      ? cfg.gptOssBaseUrl
      : `${cfg.gptOssBaseUrl}/chat/completions`;

    const openAiTools = BASTILLA_MITEK_TOOLS.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));

    const conversation: Array<Record<string, unknown>> = [
      { role: 'system', content: systemInstruction },
      ...cleanHistory,
      { role: 'user', content: params.message },
    ];

    try {
      let openAiText = '';
      let modelUsed = cfg.gptOssModel;

      for (let round = 0; round < (useTools ? 5 : 1); round++) {
        const bodyPayload: Record<string, unknown> = {
          model: cfg.gptOssModel,
          messages: conversation,
        };
        if (useTools) {
          bodyPayload.tools = openAiTools;
          bodyPayload.tool_choice = 'auto';
        }

        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.gptOssApiKey}`,
          },
          body: JSON.stringify(bodyPayload),
          signal: AbortSignal.timeout(20000),
        });

        if (!resp.ok) break;
        const data = (await resp.json()) as {
          model?: string;
          choices?: Array<{
            message?: {
              content?: string | null;
              tool_calls?: Array<{
                id?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
          }>;
        };

        if (data.model) modelUsed = data.model;
        const msg = data.choices?.[0]?.message;
        if (!msg) break;

        if (useTools && Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
          conversation.push({
            role: 'assistant',
            content: msg.content || null,
            tool_calls: msg.tool_calls,
          });
          for (const tc of msg.tool_calls) {
            const toolName = tc.function?.name || '';
            let parsedArgs: Record<string, unknown> = {};
            try {
              parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
            } catch {
              parsedArgs = {};
            }
            const { output, detail } = await executeSubagentToolCall(toolName, parsedArgs);
            executionDetails.push({
              ...detail,
              output: sanitizeOutput(detail.output, cfg),
            });
            conversation.push({
              role: 'tool',
              tool_call_id: tc.id || `call_${Date.now()}`,
              name: toolName,
              content: JSON.stringify(output),
            });
          }
          continue;
        }

        if (msg.content && msg.content.trim()) {
          openAiText = msg.content.trim();
        }
        break;
      }

      if (!openAiText && executionDetails.length > 0) {
        const synthResp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.gptOssApiKey}`,
          },
          body: JSON.stringify({
            model: cfg.gptOssModel,
            messages: [
              ...conversation,
              {
                role: 'user',
                content:
                  'Podsumuj czytelnie po polsku wyniki powyższych narzędzi MCP bez wywoływania kolejnych narzędzi.',
              },
            ],
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (synthResp.ok) {
          const synthData = (await synthResp.json()) as {
            choices?: Array<{ message?: { content?: string | null } }>;
          };
          openAiText = synthData.choices?.[0]?.message?.content?.trim() || '';
        }
        if (!openAiText) {
          openAiText = buildFallbackToolSummary(executionDetails);
        }
      }

      if (openAiText) {
        const providerHost = new URL(cfg.gptOssBaseUrl).hostname;
        recordSubagentTurnTelemetry({
          provider: providerHost,
          modelId: modelUsed,
          toolsUsed: executionDetails,
        });
        return {
          content: sanitizeOutput(openAiText, cfg),
          provider: providerHost,
          modelId: modelUsed,
          requestedAgent: 'Bastilla Mitek (PROJECT_LEAD · GPT-OSS 20B)',
          fallbackUsed: false,
          fallbackReason: null,
          latencyMs: Date.now() - started,
          executionDetails,
        };
      }
    } catch {
      // Fall through cleanly to Gemini fallback
    }
  }

  // Gemini fallback via @google/genai Interactions API (multi-turn step_list + adaptive tools)
  if (!cfg.geminiApiKey) {
    throw new Error('Brak klucza GEMINI_API_KEY po stronie serwera.');
  }

  const ai = createGeminiClient(cfg.geminiApiKey);
  const started = Date.now();
  const modelId =
    verification.ACTUAL_MODEL_ID && verification.ACTUAL_MODEL_ID !== 'none' && verification.fallbackActive
      ? verification.ACTUAL_MODEL_ID
      : 'gemini-3.5-flash-lite';

  const geminiInput = buildGeminiStepListInput(cleanHistory, params.message);
  const seedSteps =
    typeof geminiInput === 'string'
      ? [{ type: 'user_input' as const, content: [{ type: 'text' as const, text: geminiInput }] }]
      : geminiInput;

  let interaction = await ai.interactions.create({
    model: modelId,
    input: geminiInput,
    system_instruction: systemInstruction,
    ...(useTools ? { tools: BASTILLA_MITEK_TOOLS } : {}),
    store: false,
  });

  let accumulatedSteps = [...(interaction.steps ?? [])];

  if (useTools) {
    // Execute up to 5 rounds of real MCP/project/SQLite tool calls requested by Bastilla Mitek
    for (let round = 0; round < 5; round++) {
      const calls = (interaction.steps ?? []).filter(
        (s): s is Extract<typeof s, { type: 'function_call' }> => s.type === 'function_call'
      );
      if (calls.length === 0) break;

      const resultSteps = await Promise.all(
        calls.map(async (call) => {
          const { output, detail } = await executeSubagentToolCall(
            call.name,
            (call.arguments as Record<string, unknown>) || {}
          );
          executionDetails.push({
            ...detail,
            output: sanitizeOutput(detail.output, cfg),
          });

          return {
            type: 'function_result' as const,
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(output),
          };
        })
      );

      interaction = await ai.interactions.create({
        model: modelId,
        input: [...seedSteps, ...accumulatedSteps, ...resultSteps],
        system_instruction: systemInstruction,
        tools: BASTILLA_MITEK_TOOLS,
        store: false,
      });
      accumulatedSteps = [...accumulatedSteps, ...resultSteps, ...(interaction.steps ?? [])];
    }
  }

  let finalText = extractInteractionText(interaction);

  // Guarantee non-empty synthesis if tool rounds ended without a final text block
  if (!finalText && executionDetails.length > 0) {
    try {
      const synthesis = await ai.interactions.create({
        model: modelId,
        input: [
          ...seedSteps,
          ...accumulatedSteps,
          {
            type: 'user_input' as const,
            content: [
              {
                type: 'text' as const,
                text: 'Na podstawie powyższych wyników narzędzi MCP napisz czytelną, kompletną odpowiedź tekstową dla operatora po polsku. Nie wywołuj już żadnych narzędzi.',
              },
            ],
          },
        ],
        system_instruction: systemInstruction,
        store: false,
      });
      finalText = extractInteractionText(synthesis);
    } catch {
      finalText = '';
    }
  }

  if (!finalText && executionDetails.length === 0) {
    try {
      const directRetry = await ai.interactions.create({
        model: modelId,
        input: geminiInput,
        system_instruction: systemInstruction,
        store: false,
      });
      finalText = extractInteractionText(directRetry);
    } catch {
      finalText = '';
    }
  }

  if (!finalText) {
    finalText = buildFallbackToolSummary(executionDetails);
  }

  recordSubagentTurnTelemetry({
    provider: 'Google Gemini API (Fallback)',
    modelId,
    toolsUsed: executionDetails,
  });

  return {
    content: sanitizeOutput(finalText, cfg),
    provider: 'Google Gemini API (Fallback)',
    modelId,
    requestedAgent: 'Bastilla Mitek (PROJECT_LEAD · Gemini Fallback)',
    fallbackUsed: true,
    fallbackReason:
      verification.primaryAgentError ||
      'Endpoint GPT-OSS 20B nie jest skonfigurowany w Secrets; Bastilla Mitek działa na zweryfikowanym fallbacku Gemini.',
    latencyMs: Date.now() - started,
    executionDetails,
  };
}
