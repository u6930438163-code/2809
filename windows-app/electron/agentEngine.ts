import crypto from 'node:crypto';
import os from 'node:os';
import type {
  AgentEvent,
  AiProviderMode,
  ChatMessage,
  ChatSession,
  ConnectionTestResult,
  ToolExecutionRecord,
  ToolName,
} from '../shared/types';
import { buildCommandPreview, classifyToolRisk, requiresApproval } from './security';
import { parseSlashCommand, SLASH_COMMANDS_HELP_MD } from './slashCommands';
import type { DesktopStorage } from './storage';
import { executeTool, WINDOWS_TOOL_DEFINITIONS, type ToolRuntimeHooks } from './tools';

const MAX_AGENT_STEPS = 10;

export function buildBastillaSystemPrompt(workingDirectory: string): string {
  return [
    'Jesteś Bastilla Mitek — osobisty asystent i Project Lead (PROJECT_LEAD / SYSTEM 2810) działający jako natywna aplikacja desktopowa na komputerze Windows operatora.',
    '',
    'Styl i zasady działania:',
    '- Odpowiadaj po polsku (chyba że operator pisze w innym języku) — naturalnie, rzeczowo, ciepło i konkretnie.',
    '- Masz do dyspozycji zestaw realnych narzędzi systemowych Windows (PowerShell, CMD, diagnostyka, procesy, pliki, wyszukiwanie, otwieranie aplikacji/URL, schowek, HTTP).',
    '- Kiedy operator prosi o wykonanie czynności na komputerze (sprawdzenie systemu, plików, procesów, uruchomienie programu, stworzenie skryptu, diagnostykę sieci itp.), ZAWSZE używaj odpowiednich narzędzi zamiast zgadywać lub odpowiadać teoretycznie.',
    '- Jeśli preferujesz sprawdzenie stanu przed zmianą, zacznij od narzędzi tylko-do-odczytu (system_info, list_directory, read_file, list_processes, search_files).',
    '- Bezwzględna uczciwość techniczna: nigdy nie zmyślaj wyników poleceń. Jeśli narzędzie zwróciło błąd albo operator odrzucił wykonanie polecenia, raportuj to wprost i zaproponuj bezpieczną alternatywę.',
    '- Po wykonaniu poleceń podaj czytelne, zwięzłe podsumowanie wyników i następny krok, jeśli jest potrzebny.',
    '',
    `Środowisko lokalne: host=${os.hostname()}, platforma=${process.platform}, domyślny katalog roboczy=${workingDirectory}.`,
  ].join('\n');
}

interface PendingApprovalEntry {
  resolve: (approved: boolean) => void;
  runId: string;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

function isValidToolName(name: string): name is ToolName {
  return WINDOWS_TOOL_DEFINITIONS.some((t) => t.name === name);
}

function buildAutoTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Nowa misja';
  return clean.length > 44 ? `${clean.slice(0, 44)}…` : clean;
}

function buildGeminiToolDeclarations() {
  return [
    {
      functionDeclarations: WINDOWS_TOOL_DEFINITIONS.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: {
          type: 'OBJECT',
          properties: Object.fromEntries(
            Object.entries(tool.parameters.properties).map(([key, prop]) => [
              key,
              {
                type: prop.type.toUpperCase(),
                description: prop.description,
                ...(prop.enum ? { enum: prop.enum } : {}),
              },
            ])
          ),
          ...(tool.parameters.required ? { required: tool.parameters.required } : {}),
        },
      })),
    },
  ];
}

function buildOpenAITools() {
  return WINDOWS_TOOL_DEFINITIONS.map((tool) => ({
    type: 'function' as const,
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export interface AgentEngineOptions {
  storage: DesktopStorage;
  emit: (event: AgentEvent) => void;
  hooks?: ToolRuntimeHooks;
  fetchImpl?: typeof fetch;
}

export class BastillaAgentEngine {
  private readonly storage: DesktopStorage;
  private readonly emit: (event: AgentEvent) => void;
  private readonly hooks: ToolRuntimeHooks;
  private readonly fetchImpl: typeof fetch;
  private readonly activeRuns = new Map<string, AbortController>();
  private readonly pendingApprovals = new Map<string, PendingApprovalEntry>();

  constructor(options: AgentEngineOptions) {
    this.storage = options.storage;
    this.emit = options.emit;
    this.hooks = options.hooks ?? {};
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  resolveApproval(approvalId: string, approved: boolean): boolean {
    const entry = this.pendingApprovals.get(approvalId);
    if (!entry) return false;
    this.pendingApprovals.delete(approvalId);
    entry.resolve(approved);
    return true;
  }

  abortRun(runId: string): boolean {
    const controller = this.activeRuns.get(runId);
    if (!controller) return false;
    controller.abort();
    for (const [approvalId, entry] of this.pendingApprovals.entries()) {
      if (entry.runId === runId) {
        this.pendingApprovals.delete(approvalId);
        entry.resolve(false);
      }
    }
    return true;
  }

  private waitForApproval(
    runId: string,
    sessionId: string,
    record: ToolExecutionRecord,
    signal: AbortSignal
  ): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    const approvalId = `apr-${crypto.randomBytes(6).toString('hex')}`;
    return new Promise<boolean>((resolve) => {
      const onAbort = () => {
        if (this.pendingApprovals.has(approvalId)) {
          this.pendingApprovals.delete(approvalId);
          resolve(false);
        }
      };
      signal.addEventListener('abort', onAbort, { once: true });

      this.pendingApprovals.set(approvalId, {
        runId,
        resolve: (approved: boolean) => {
          signal.removeEventListener('abort', onAbort);
          resolve(approved);
        },
      });

      this.emit({
        type: 'tool_approval_required',
        payload: { runId, sessionId, approvalId, record },
      });
    });
  }

  private persistAndEmitSession(session: ChatSession): ChatSession {
    const saved = this.storage.upsertSession(session);
    this.emit({ type: 'session_updated', session: saved });
    return saved;
  }

  async runUserMessage(sessionId: string, rawText: string): Promise<{ runId: string }> {
    const text = rawText.trim();
    if (!text) {
      throw new Error('Wiadomość nie może być pusta.');
    }

    let session = this.storage.getSession(sessionId);
    if (!session) {
      session = this.storage.createSession(buildAutoTitle(text));
    }

    const runId = `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const controller = new AbortController();
    this.activeRuns.set(runId, controller);

    const parsedSlash = parseSlashCommand(text);
    if (parsedSlash.kind === 'clear') {
      session.messages = [];
      this.persistAndEmitSession(session);
      this.activeRuns.delete(runId);
      this.emit({ type: 'run_finished', runId, sessionId: session.id });
      return { runId };
    }

    if (session.messages.length === 0 && session.title === 'Nowa misja') {
      session.title = buildAutoTitle(text);
    }

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };
    session.messages.push(userMsg);
    session = this.persistAndEmitSession(session);

    this.emit({ type: 'run_started', runId, sessionId: session.id });

    // Execute turn asynchronously so IPC returns runId immediately and streams updates
    void this.executeTurn(runId, session, text, parsedSlash, controller.signal).finally(() => {
      this.activeRuns.delete(runId);
    });

    return { runId };
  }

  /**
   * Synchronous-awaitable helper for tests and programmatic callers.
   */
  async runUserMessageAndWait(sessionId: string, rawText: string): Promise<ChatSession> {
    const text = rawText.trim();
    let session = this.storage.getSession(sessionId);
    if (!session) {
      session = this.storage.createSession(buildAutoTitle(text));
    }
    const runId = `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const controller = new AbortController();
    this.activeRuns.set(runId, controller);

    const parsedSlash = parseSlashCommand(text);
    if (parsedSlash.kind === 'clear') {
      session.messages = [];
      session = this.persistAndEmitSession(session);
      this.activeRuns.delete(runId);
      return session;
    }

    if (session.messages.length === 0 && session.title === 'Nowa misja') {
      session.title = buildAutoTitle(text);
    }

    session.messages.push({
      id: `u-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    });
    session = this.persistAndEmitSession(session);

    try {
      await this.executeTurn(runId, session, text, parsedSlash, controller.signal);
    } finally {
      this.activeRuns.delete(runId);
    }
    return this.storage.getSession(session.id) ?? session;
  }

  private async executeTurn(
    runId: string,
    session: ChatSession,
    text: string,
    parsedSlash: ReturnType<typeof parseSlashCommand>,
    signal: AbortSignal
  ): Promise<void> {
    try {
      if (parsedSlash.kind === 'help') {
        session.messages.push({
          id: `a-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          role: 'assistant',
          content: SLASH_COMMANDS_HELP_MD,
          timestamp: new Date().toISOString(),
          provider: 'Komendy lokalne',
          model: 'offline-ready',
        });
        this.persistAndEmitSession(session);
        this.emit({ type: 'run_finished', runId, sessionId: session.id });
        return;
      }

      if (parsedSlash.kind === 'invalid') {
        session.messages.push({
          id: `a-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
          role: 'assistant',
          content: parsedSlash.message,
          timestamp: new Date().toISOString(),
          provider: 'Komendy lokalne',
          error: true,
        });
        this.persistAndEmitSession(session);
        this.emit({ type: 'run_finished', runId, sessionId: session.id });
        return;
      }

      if (parsedSlash.kind === 'tool') {
        await this.executeDirectSlashTool(runId, session, parsedSlash.toolName, parsedSlash.args, signal);
        this.emit({ type: 'run_finished', runId, sessionId: session.id, aborted: signal.aborted });
        return;
      }

      const settings = this.storage.readStoredSettings();
      const secrets = this.storage.getSecrets();

      if (settings.provider === 'gemini') {
        if (!secrets.geminiApiKey) {
          this.appendConfigRequiredMessage(
            session,
            'Brak skonfigurowanego klucza **Google Gemini API**.\n\nOtwórz **Ustawienia** (prawy górny róg) i wklej swój klucz Gemini API, albo przełącz się na lokalny serwer **OpenAI / vLLM / Ollama** lub **SYSTEM 2810**.\n\nPamiętaj, że bez klucza API możesz od razu używać komend bezpośrednich: `/sysinfo`, `/ps <komenda>`, `/cmd <komenda>`, `/ls`, `/read`, `/procs`, `/open` (wpisz `/help`).'
          );
          this.emit({ type: 'run_finished', runId, sessionId: session.id });
          return;
        }
        await this.runGeminiLoop(runId, session, settings.geminiModel, secrets.geminiApiKey, signal);
      } else if (settings.provider === 'openai') {
        await this.runOpenAILoop(
          runId,
          session,
          settings.openaiBaseUrl,
          settings.openaiModel,
          secrets.openaiApiKey,
          signal
        );
      } else {
        await this.runSystem2810Bridge(
          runId,
          session,
          text,
          settings.system2810Url,
          secrets.system2810Token,
          signal
        );
      }

      this.emit({ type: 'run_finished', runId, sessionId: session.id, aborted: signal.aborted });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (signal.aborted) {
        this.emit({ type: 'run_finished', runId, sessionId: session.id, aborted: true });
        return;
      }
      session.messages.push({
        id: `a-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        role: 'assistant',
        content: `Wystąpił błąd podczas przetwarzania polecenia:\n\n\`\`\`text\n${msg}\n\`\`\``,
        timestamp: new Date().toISOString(),
        error: true,
      });
      this.persistAndEmitSession(session);
      this.emit({ type: 'run_error', runId, sessionId: session.id, message: msg });
      this.emit({ type: 'run_finished', runId, sessionId: session.id });
    }
  }

  private appendConfigRequiredMessage(session: ChatSession, content: string): void {
    session.messages.push({
      id: `a-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      role: 'assistant',
      content,
      timestamp: new Date().toISOString(),
      provider: 'Bastilla Desktop',
    });
    this.persistAndEmitSession(session);
  }

  private async runSingleToolWithPolicy(params: {
    runId: string;
    session: ChatSession;
    assistantMsg: ChatMessage;
    toolName: ToolName;
    args: Record<string, unknown>;
    signal: AbortSignal;
    isExplicitSlash: boolean;
  }): Promise<{ record: ToolExecutionRecord; modelPayload: Record<string, unknown> }> {
    const { runId, session, assistantMsg, toolName, args, signal, isExplicitSlash } = params;
    const settings = this.storage.readStoredSettings();
    const risk = classifyToolRisk(toolName, args);
    const needsApproval = requiresApproval(risk, settings.executionMode, isExplicitSlash);

    const record: ToolExecutionRecord = {
      id: `tc-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      toolName,
      args,
      commandPreview: buildCommandPreview(toolName, args),
      riskLevel: risk.level,
      riskReason: risk.reason,
      status: needsApproval ? 'awaiting_approval' : 'running',
      startedAt: new Date().toISOString(),
    };

    if (!assistantMsg.toolCalls) assistantMsg.toolCalls = [];
    assistantMsg.toolCalls.push(record);
    this.persistAndEmitSession(session);
    this.emit({ type: 'tool_updated', runId, sessionId: session.id, messageId: assistantMsg.id, record });

    if (needsApproval) {
      this.emit({
        type: 'status_text',
        runId,
        sessionId: session.id,
        text: `Oczekiwanie na zatwierdzenie: ${toolName}...`,
      });
      const approved = await this.waitForApproval(runId, session.id, record, signal);
      if (!approved) {
        record.status = 'rejected';
        record.finishedAt = new Date().toISOString();
        record.durationMs = 0;
        record.outputSummary = signal.aborted
          ? 'Anulowano przez przerwanie misji.'
          : 'Operator odrzucił wykonanie tego polecenia.';
        this.persistAndEmitSession(session);
        this.emit({ type: 'tool_updated', runId, sessionId: session.id, messageId: assistantMsg.id, record });
        return {
          record,
          modelPayload: {
            ok: false,
            rejectedByUser: true,
            message: record.outputSummary,
          },
        };
      }
      record.status = 'running';
      this.persistAndEmitSession(session);
      this.emit({ type: 'tool_updated', runId, sessionId: session.id, messageId: assistantMsg.id, record });
    }

    this.emit({
      type: 'status_text',
      runId,
      sessionId: session.id,
      text: `Wykonywanie narzędzia ${toolName}...`,
    });

    const result = await executeTool(toolName, args, {
      workingDirectory: settings.workingDirectory,
      signal,
      hooks: {
        ...this.hooks,
        fetchImpl: this.hooks.fetchImpl ?? this.fetchImpl,
      },
    });

    record.status = result.ok ? 'success' : 'error';
    record.finishedAt = new Date().toISOString();
    record.durationMs = result.durationMs;
    record.exitCode = result.exitCode;
    record.stdout = result.stdout;
    record.stderr = result.stderr;
    record.outputSummary = result.summary;

    this.persistAndEmitSession(session);
    this.emit({ type: 'tool_updated', runId, sessionId: session.id, messageId: assistantMsg.id, record });

    return {
      record,
      modelPayload: {
        ok: result.ok,
        exitCode: result.exitCode,
        summary: result.summary,
        stdout: result.stdout,
        stderr: result.stderr,
        durationMs: result.durationMs,
      },
    };
  }

  private async executeDirectSlashTool(
    runId: string,
    session: ChatSession,
    toolName: ToolName,
    args: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<void> {
    const assistantMsg: ChatMessage = {
      id: `a-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
      provider: 'Komenda bezpośrednia',
      model: 'Windows Local',
      toolCalls: [],
    };
    session.messages.push(assistantMsg);
    this.persistAndEmitSession(session);

    const { record } = await this.runSingleToolWithPolicy({
      runId,
      session,
      assistantMsg,
      toolName,
      args,
      signal,
      isExplicitSlash: true,
    });

    if (record.status === 'rejected') {
      assistantMsg.content = `Polecenie \`${record.commandPreview}\` zostało **odrzucone** — nic nie zostało uruchomione.`;
    } else if (record.status === 'success') {
      assistantMsg.content = record.outputSummary || 'Polecenie zostało wykonane pomyślnie.';
    } else {
      assistantMsg.content = `Polecenie zakończyło się błędem (${record.outputSummary ?? 'sprawdź szczegóły na karcie poniżej'}).`;
      assistantMsg.error = true;
    }

    this.persistAndEmitSession(session);
  }

  private buildPriorHistory(session: ChatSession): Array<{ role: 'user' | 'assistant'; content: string }> {
    return session.messages
      .slice(-24)
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim().length > 0)
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }));
  }

  private async runGeminiLoop(
    runId: string,
    session: ChatSession,
    model: string,
    apiKey: string,
    signal: AbortSignal
  ): Promise<void> {
    const settings = this.storage.readStoredSettings();
    const assistantMsg: ChatMessage = {
      id: `a-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
      provider: 'Google Gemini',
      model,
      toolCalls: [],
    };

    const contents: GeminiContent[] = this.buildPriorHistory(session).map((m) => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.content }],
    }));

    session.messages.push(assistantMsg);
    this.persistAndEmitSession(session);

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const tools = buildGeminiToolDeclarations();

    for (let step = 0; step < MAX_AGENT_STEPS; step++) {
      if (signal.aborted) {
        assistantMsg.content = assistantMsg.content || 'Misja została przerwana przez operatora.';
        this.persistAndEmitSession(session);
        return;
      }

      this.emit({
        type: 'status_text',
        runId,
        sessionId: session.id,
        text: step === 0 ? `Bastilla analizuje polecenie (${model})...` : `Bastilla analizuje wyniki krok ${step + 1}...`,
      });

      const resp = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: buildBastillaSystemPrompt(settings.workingDirectory) }],
          },
          contents,
          tools,
          generationConfig: {
            temperature: 0.25,
          },
        }),
        signal,
      });

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`Gemini API HTTP ${resp.status}: ${errBody.slice(0, 500)}`);
      }

      const data = (await resp.json()) as {
        candidates?: Array<{
          content?: { role?: string; parts?: GeminiPart[] };
          finishReason?: string;
        }>;
      };

      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const textParts = parts
        .filter((p) => typeof p.text === 'string' && !p.thought)
        .map((p) => p.text!.trim())
        .filter(Boolean);
      const functionCalls = parts.filter((p) => Boolean(p.functionCall?.name));

      if (textParts.length > 0) {
        assistantMsg.content = assistantMsg.content
          ? `${assistantMsg.content}\n\n${textParts.join('\n')}`
          : textParts.join('\n');
        this.persistAndEmitSession(session);
      }

      if (functionCalls.length === 0) {
        if (!assistantMsg.content.trim()) {
          assistantMsg.content = 'Gotowe — model nie zwrócił dodatkowego komentarza tekstowego.';
          this.persistAndEmitSession(session);
        }
        return;
      }

      contents.push({
        role: 'model',
        parts,
      });

      const responseParts: GeminiPart[] = [];
      for (const fcPart of functionCalls) {
        if (signal.aborted) break;
        const call = fcPart.functionCall!;
        if (!isValidToolName(call.name)) {
          responseParts.push({
            functionResponse: {
              name: call.name,
              response: { ok: false, error: `Nieznane narzędzie: ${call.name}` },
            },
          });
          continue;
        }
        const args = call.args && typeof call.args === 'object' ? call.args : {};
        const { modelPayload } = await this.runSingleToolWithPolicy({
          runId,
          session,
          assistantMsg,
          toolName: call.name,
          args,
          signal,
          isExplicitSlash: false,
        });
        responseParts.push({
          functionResponse: {
            name: call.name,
            response: modelPayload,
          },
        });
      }

      contents.push({
        role: 'user',
        parts: responseParts,
      });
    }

    assistantMsg.content =
      (assistantMsg.content ? `${assistantMsg.content}\n\n` : '') +
      `Osiągnięto maksymalny limit ${MAX_AGENT_STEPS} kroków narzędziowych w jednej turze. Możesz poprosić mnie o kontynuację.`;
    this.persistAndEmitSession(session);
  }

  private async runOpenAILoop(
    runId: string,
    session: ChatSession,
    baseUrl: string,
    model: string,
    apiKey: string,
    signal: AbortSignal
  ): Promise<void> {
    const settings = this.storage.readStoredSettings();
    const assistantMsg: ChatMessage = {
      id: `a-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      role: 'assistant',
      content: '',
      timestamp: new Date().toISOString(),
      provider: 'OpenAI / vLLM / Ollama',
      model,
      toolCalls: [],
    };

    const messages: OpenAIMessage[] = [
      { role: 'system', content: buildBastillaSystemPrompt(settings.workingDirectory) },
      ...this.buildPriorHistory(session).map((m) => ({
        role: m.role,
        content: m.content,
      })),
    ];

    session.messages.push(assistantMsg);
    this.persistAndEmitSession(session);

    const normalizedBase = baseUrl.replace(/\/+$/, '');
    const endpoint = normalizedBase.endsWith('/chat/completions')
      ? normalizedBase
      : `${normalizedBase}/chat/completions`;
    const tools = buildOpenAITools();

    for (let step = 0; step < MAX_AGENT_STEPS; step++) {
      if (signal.aborted) {
        assistantMsg.content = assistantMsg.content || 'Misja została przerwana przez operatora.';
        this.persistAndEmitSession(session);
        return;
      }

      this.emit({
        type: 'status_text',
        runId,
        sessionId: session.id,
        text: step === 0 ? `Bastilla przetwarza polecenie (${model})...` : `Krok analizy ${step + 1} (${model})...`,
      });

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const resp = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages,
          tools,
          tool_choice: 'auto',
          temperature: 0.25,
        }),
        signal,
      });

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        throw new Error(`OpenAI-compatible API HTTP ${resp.status}: ${errBody.slice(0, 500)}`);
      }

      const data = (await resp.json()) as {
        choices?: Array<{
          message?: {
            role?: string;
            content?: string | null;
            tool_calls?: Array<{
              id: string;
              type: 'function';
              function: { name: string; arguments: string };
            }>;
          };
        }>;
      };

      const msg = data.choices?.[0]?.message;
      const content = typeof msg?.content === 'string' ? msg.content.trim() : '';
      const toolCalls = Array.isArray(msg?.tool_calls) ? msg!.tool_calls : [];

      if (content) {
        assistantMsg.content = assistantMsg.content ? `${assistantMsg.content}\n\n${content}` : content;
        this.persistAndEmitSession(session);
      }

      if (toolCalls.length === 0) {
        if (!assistantMsg.content.trim()) {
          assistantMsg.content = 'Gotowe — model zakończył przetwarzanie.';
          this.persistAndEmitSession(session);
        }
        return;
      }

      messages.push({
        role: 'assistant',
        content: msg?.content ?? null,
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        if (signal.aborted) break;
        const fnName = tc.function?.name ?? '';
        let parsedArgs: Record<string, unknown> = {};
        try {
          const rawArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
          if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
            parsedArgs = rawArgs as Record<string, unknown>;
          }
        } catch {
          parsedArgs = {};
        }

        if (!isValidToolName(fnName)) {
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            name: fnName,
            content: JSON.stringify({ ok: false, error: `Nieznane narzędzie: ${fnName}` }),
          });
          continue;
        }

        const { modelPayload } = await this.runSingleToolWithPolicy({
          runId,
          session,
          assistantMsg,
          toolName: fnName,
          args: parsedArgs,
          signal,
          isExplicitSlash: false,
        });

        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          name: fnName,
          content: JSON.stringify(modelPayload),
        });
      }
    }

    assistantMsg.content =
      (assistantMsg.content ? `${assistantMsg.content}\n\n` : '') +
      `Osiągnięto limit ${MAX_AGENT_STEPS} kroków narzędziowych. Napisz „kontynuuj”, jeśli mam działać dalej.`;
    this.persistAndEmitSession(session);
  }

  private async runSystem2810Bridge(
    runId: string,
    session: ChatSession,
    text: string,
    baseUrl: string,
    operatorToken: string,
    signal: AbortSignal
  ): Promise<void> {
    this.emit({
      type: 'status_text',
      runId,
      sessionId: session.id,
      text: `Łączenie z backendem SYSTEM 2810 (${baseUrl})...`,
    });

    const endpoint = `${baseUrl.replace(/\/+$/, '')}/api/chat`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (operatorToken) {
      headers.Authorization = `Bearer ${operatorToken}`;
      headers['X-Operator-Token'] = operatorToken;
    }

    const priorHistory = this.buildPriorHistory(session).slice(0, -1);
    const resp = await this.fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: text,
        history: priorHistory,
      }),
      signal,
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`SYSTEM 2810 HTTP ${resp.status}: ${errBody.slice(0, 500)}`);
    }

    const data = (await resp.json()) as {
      aiMessage?: {
        content?: string;
        provider?: string;
        modelId?: string;
        executionDetails?: Array<{
          tool?: string;
          command?: string;
          exitCode?: number;
          durationMs?: number;
          output?: string;
        }>;
      };
      content?: string;
    };

    const replyContent = data.aiMessage?.content ?? data.content ?? 'Brak odpowiedzi tekstowej z backendu SYSTEM 2810.';
    const remoteTools: ToolExecutionRecord[] = (data.aiMessage?.executionDetails ?? []).map((d, idx) => ({
      id: `remote-${Date.now()}-${idx}`,
      toolName: 'http_request',
      args: { tool: d.tool ?? 'remote', command: d.command ?? '' },
      commandPreview: `[SYSTEM 2810] ${d.tool ?? 'tool'}: ${d.command ?? ''}`,
      riskLevel: 'read-only',
      status: d.exitCode === 0 || d.exitCode === undefined ? 'success' : 'error',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: d.durationMs ?? 0,
      exitCode: d.exitCode ?? 0,
      stdout: d.output ?? '',
      outputSummary: `Zdalne narzędzie ${d.tool ?? 'SYSTEM 2810'}`,
    }));

    session.messages.push({
      id: `a-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      role: 'assistant',
      content: replyContent,
      timestamp: new Date().toISOString(),
      provider: data.aiMessage?.provider ?? 'SYSTEM 2810 Backend',
      model: data.aiMessage?.modelId ?? '2810-bridge',
      toolCalls: remoteTools.length > 0 ? remoteTools : undefined,
    });
    this.persistAndEmitSession(session);
  }

  async testConnection(): Promise<ConnectionTestResult> {
    const settings = this.storage.readStoredSettings();
    const secrets = this.storage.getSecrets();
    const provider: AiProviderMode = settings.provider;
    const started = Date.now();

    try {
      if (provider === 'gemini') {
        if (!secrets.geminiApiKey) {
          return {
            ok: false,
            provider,
            message: 'Brak zapisanego klucza Google Gemini API.',
            latencyMs: Date.now() - started,
          };
        }
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(settings.geminiModel)}`;
        const resp = await this.fetchImpl(url, {
          headers: { 'x-goog-api-key': secrets.geminiApiKey },
        });
        const latencyMs = Date.now() - started;
        if (!resp.ok) {
          const text = await resp.text().catch(() => '');
          return {
            ok: false,
            provider,
            message: `Błąd autoryzacji lub modelu Gemini (HTTP ${resp.status}).`,
            latencyMs,
            details: text.slice(0, 300),
          };
        }
        return {
          ok: true,
          provider,
          message: `Połączono z Google Gemini (${settings.geminiModel}) w ${latencyMs} ms.`,
          latencyMs,
        };
      }

      if (provider === 'openai') {
        const base = settings.openaiBaseUrl.replace(/\/+$/, '');
        const url = `${base}/models`;
        const headers: Record<string, string> = {};
        if (secrets.openaiApiKey) headers.Authorization = `Bearer ${secrets.openaiApiKey}`;
        const resp = await this.fetchImpl(url, { headers });
        const latencyMs = Date.now() - started;
        if (!resp.ok) {
          return {
            ok: false,
            provider,
            message: `Serwer OpenAI-compatible zwrócił HTTP ${resp.status} pod ${url}.`,
            latencyMs,
          };
        }
        return {
          ok: true,
          provider,
          message: `Połączono z ${base} (model: ${settings.openaiModel}) w ${latencyMs} ms.`,
          latencyMs,
        };
      }

      const healthUrl = `${settings.system2810Url.replace(/\/+$/, '')}/api/health`;
      const headers: Record<string, string> = {};
      if (secrets.system2810Token) {
        headers.Authorization = `Bearer ${secrets.system2810Token}`;
        headers['X-Operator-Token'] = secrets.system2810Token;
      }
      const resp = await this.fetchImpl(healthUrl, { headers });
      const latencyMs = Date.now() - started;
      if (!resp.ok) {
        return {
          ok: false,
          provider,
          message: `Backend SYSTEM 2810 zwrócił HTTP ${resp.status} pod ${healthUrl}.`,
          latencyMs,
        };
      }
      return {
        ok: true,
        provider,
        message: `Połączono z backendem SYSTEM 2810 (${settings.system2810Url}) w ${latencyMs} ms.`,
        latencyMs,
      };
    } catch (error) {
      return {
        ok: false,
        provider,
        message: `Nie udało się połączyć: ${error instanceof Error ? error.message : String(error)}`,
        latencyMs: Date.now() - started,
      };
    }
  }
}
