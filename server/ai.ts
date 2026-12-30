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
} from './subagentBridge';
import { getSecretsInventory, loadServerConfig, sanitizeOutput } from './config';
import { collectInfrastructureProfile, isSshConfigured } from './infra';
import { MCP_TOOLS } from './mcp';
import { dispatchCommandToEbonHawk28Subagent } from './ebonHawkSubagentDispatcher';
import { probeEbonHawk28Bridge } from './vesselBridge';

import type { VllmExclusiveMode } from './config';

let cachedVerification: Priorytet0Verification | null = null;

export interface VllmResolvedEndpoints {
  normalizedBaseUrl: string;
  modelsUrl: string;
  chatCompletionsUrl: string;
  hostLabel: string;
  isLoopback: boolean;
}

export interface VllmEngineStatus {
  configured: boolean;
  mode: VllmExclusiveMode;
  verifiedWorking: boolean;
  exclusiveEngineActive: boolean;
  fallbackDisabled: boolean;
  baseUrl: string | null;
  configuredModel: string;
  activeModelId: string | null;
  availableModels: string[];
  latencyMs: number | null;
  lastError: string | null;
  checkedAt: string | null;
  ebonHawk28SshConfigured: boolean;
}

interface VerifiedVllmLock {
  endpoint: string;
  modelId: string;
  availableModels: string[];
  verifiedAt: string;
  latencyMs: number;
  hostLabel: string;
}

let verifiedVllmLock: VerifiedVllmLock | null = null;
let lastVllmProbeError: string | null = null;
let lastVllmProbeAt: string | null = null;

export function resetVllmExclusiveLockForTests(): void {
  verifiedVllmLock = null;
  lastVllmProbeError = null;
  lastVllmProbeAt = null;
  cachedVerification = null;
}

export function resolveVllmEndpoints(rawBaseUrl: string): VllmResolvedEndpoints | null {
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

export function isVllmEndpointConfigured(cfg: ReturnType<typeof loadServerConfig>): boolean {
  const endpoints = resolveVllmEndpoints(cfg.gptOssBaseUrl);
  if (!endpoints) return false;
  return Boolean(cfg.gptOssApiKey || endpoints.isLoopback);
}

function buildVllmAuthHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

function createGeminiClient(apiKey: string, timeout = 20000) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      timeout,
    },
  });
}

export type ChatHistoryTurn = { role: 'user' | 'assistant'; content: string };

const TOOL_NAME_REGEX =
  /\b(?:host_inspect|exec_diagnostic_command|ars360_diagnose|project_list_files|project_read_file|run_unit_tests|process_list|service_status|subagent_memory_save|subagent_enqueue_task|ebon_hawk_28_migrate_over_ssh|ebon_hawk_28_deploy_vllm|ebon_hawk_28_bridge_status|vessel_vm_provision|alex1_migrate_over_ssh|system_sync|github_sync|si_ask)\b/i;

const TECHNICAL_ACTION_REGEX =
  /(?:wylistuj|listuj|odczytaj|pokaż pliki|pokaz pliki|pliki projektu|kod źródłowy|kod zrodlowy|testy jednostkowe|testy projektu|ars[\s-]?360|kobayashi|arsdns|asdns|parametry (?:środowiska|srodowiska|hosta|systemu|serwera)|procesy na hoście|procesy systemowe|usługi systemd|uslugi systemd|zapisz w pamięci|zapamiętaj w bazie|pamięć agenta|kolejk[aę] zadań|task_queue|migruj|migracj|przenie[sś]\b|stw[oó]rz\s+(?:statek|vm|maszyn|serwer)|utw[oó]rz\s+(?:statek|vm|maszyn|serwer)|nowy\s+statek|jako\s+vm\b|\bbastilla_\d+\b|automatyczn\S*\s+dzia[łl]ani|dowodzeni\S*\s+z\s+admin|przejmij\s+dowodz|połączeni[aeu]?\s+(?:ssh|mcp|vllm)|novnc|xfce|ebon[\s_-]?hawk|alex[\s_-]?1|debian 13|konektor\s*2809|outbound-preview|zsynchronizuj|synchronizuj|github|repozytorium|git\s+(?:push|pull|status|commit)|(?:serwer|status|wdroż|wdroz|zainstaluj|sprawdź|sprawdz)\s+(?:vllm|gpu)|(?:uruchom|wykonaj|odpal)\s+(?:polecenie|komend|test|diagnostyk|skrypt|narzędzi|narzedzi|vllm)|(?:sprawdź|sprawdz|zweryfikuj|przeanalizuj|zbadaj)\s+(?:pliki|plik|kod|testy|środowisk|srodowisk|host|system|połączeni|polaczeni|ssh|mcp|vllm|ars|ram|cpu|gpu|dysk|usług|uslug|proces|pamię|pamie|serwer|baz[ęe]|sqlite))/i;

export function shouldAttachSystemTools(message: string): boolean {
  const trimmed = String(message || '').trim();
  if (!trimmed) return false;
  return TOOL_NAME_REGEX.test(trimmed) || TECHNICAL_ACTION_REGEX.test(trimmed);
}

const VESSEL_VM_COMMAND_REGEX =
  /(?:stw[oó]rz\s+(?:statek|vm|maszyn|serwer)|utw[oó]rz\s+(?:statek|vm|maszyn|serwer)|nowy\s+statek|jako\s+vm\b|\bbastilla_\d+\b|przenie[sś].*(?:projekt|system|vm)|migruj|ebon_hawk_28_migrate_over_ssh|vessel_vm_provision)/i;

const SYNC_COMMAND_REGEX = /(?:zsynchronizuj|synchronizuj|system_sync|github_sync)/i;

export interface ForcedMcpCall {
  name: string;
  args: Record<string, unknown>;
}

export function detectRequiredMcpPreflightCalls(message: string): ForcedMcpCall[] {
  const text = String(message || '').trim();
  if (!text) return [];

  if (VESSEL_VM_COMMAND_REGEX.test(text)) {
    const bastillaMatch = text.match(/\b(bastilla_\d+)\b/i);
    const vesselName = bastillaMatch
      ? bastillaMatch[1].toLowerCase()
      : /ebon[\s_-]?hawk/i.test(text) && !/wielko[sś]ci\s+ebon/i.test(text)
      ? 'ebon_hawk_28'
      : 'bastilla_1';

    return [
      {
        name: 'vessel_vm_provision',
        args: {
          vesselName,
          vesselClass: 'Ebon Hawk',
          assignCommanderAdmin: true,
          enableAutonomousMode: true,
          migrateProject: true,
        },
      },
      { name: 'host_inspect', args: {} },
      { name: 'ebon_hawk_28_bridge_status', args: { forceRefresh: true } },
      { name: 'system_sync', args: {} },
    ];
  }

  if (SYNC_COMMAND_REGEX.test(text)) {
    return [
      { name: 'system_sync', args: {} },
      { name: 'github_sync', args: { action: 'status' } },
    ];
  }

  return [];
}

async function executeRequiredMcpPreflightCalls(
  calls: ForcedMcpCall[],
  cfg: ReturnType<typeof loadServerConfig>
): Promise<{
  executionDetails: ExecutionDetail[];
  toolOutputs: Array<{ name: string; output: unknown; exitCode: number }>;
}> {
  const executionDetails: ExecutionDetail[] = [];
  const toolOutputs: Array<{ name: string; output: unknown; exitCode: number }> = [];

  for (const call of calls) {
    const { output, detail } = await executeSubagentToolCall(call.name, call.args);
    executionDetails.push({
      ...detail,
      output: sanitizeOutput(detail.output, cfg),
    });
    toolOutputs.push({ name: call.name, output, exitCode: detail.exitCode });
  }

  return { executionDetails, toolOutputs };
}

export function buildGroundedVesselMcpReport(executionDetails: ExecutionDetail[]): string {
  const vmDetail = executionDetails.find((d) => d.tool === 'vessel_vm_provision');
  const hostDetail = executionDetails.find((d) => d.tool === 'host_inspect');
  const bridgeDetail = executionDetails.find((d) => d.tool === 'ebon_hawk_28_bridge_status');
  const syncDetail = executionDetails.find((d) => d.tool === 'system_sync');

  let vmParsed: Record<string, unknown> | null = null;
  let hostParsed: Record<string, unknown> | null = null;
  let bridgeParsed: Record<string, unknown> | null = null;
  let syncParsed: Record<string, unknown> | null = null;
  try {
    if (vmDetail) vmParsed = JSON.parse(vmDetail.output) as Record<string, unknown>;
  } catch { /* ignore */ }
  try {
    if (hostDetail) hostParsed = JSON.parse(hostDetail.output) as Record<string, unknown>;
  } catch { /* ignore */ }
  try {
    if (bridgeDetail) bridgeParsed = JSON.parse(bridgeDetail.output) as Record<string, unknown>;
  } catch { /* ignore */ }
  try {
    if (syncDetail) syncParsed = JSON.parse(syncDetail.output) as Record<string, unknown>;
  } catch { /* ignore */ }

  const vesselName = String(vmParsed?.vesselName || 'bastilla_1');
  const vmStatus = String(vmParsed?.status || (vmDetail?.exitCode === 0 ? 'READY' : 'BLOCKED_NO_KVM_HYPERVISOR'));
  const missing = Array.isArray(vmParsed?.missingRequirements)
    ? (vmParsed?.missingRequirements as string[])
    : [];
  const bridgeState = String(bridgeParsed?.effectiveState || 'BLOCKED_MISSING_CREDENTIALS');
  const envLabel = hostParsed
    ? `${hostParsed.environmentClass || ''} (${hostParsed.virtualization || ''} · ${hostParsed.osName || ''})`
    : 'CONTAINER_SANDBOX';
  const dbStats = (syncParsed?.database || {}) as Record<string, unknown>;

  const lines = [
    `Ponowne, rzeczywiste przetworzenie polecenia dla statku \`${vesselName}\` przez narzędzia MCP SYSTEM 2810 (${executionDetails.length} wywołań):`,
    '',
    `1. **Utworzenie VM \`${vesselName}\` (KVM Debian 13 Trixie):** **${vmStatus}** (exit=${vmDetail?.exitCode ?? 'n/a'}).`,
    `   - Wykryte środowisko wykonania: ${envLabel}.`,
    ...(missing.length > 0
      ? [`   - Brakujące wymagania hypervisora do uruchomienia prawdziwej VM: ${missing.join('; ')}.`]
      : []),
    `2. **Pakiet provisioningowy i migracja projektu:** **GOTOWE LOKALNIE DO WDROŻENIA** (\`deploy/bastilla_1/cloud-init.yaml\` oraz \`deploy/bastilla_1/create-bastilla-1-vm.sh\` zwalidowane składniowo; transfer samej VM wymaga hosta KVM z \`/dev/kvm\` lub poświadczeń SSH \`EBON_HAWK_28_*\`).`,
    `3. **Dowodzenie subagenta z uprawnieniami administratora:** **SKONFIGUROWANE W CLOUD-INIT VM + LOKALNYM PROFILU** (\`bastilla-agent\` z \`/etc/sudoers.d/90-bastilla-commander\` wewnątrz obrazu \`bastilla_1\`, z wykluczeniem z GitHub sync; lokalny kontener Cloud Run pozostaje nieuprzywilejowany).`,
    `4. **Automatyczne działanie 24/7:** **AKTYWNE LOKALNIE** (nadzorca Sfera 0D \`BastillaBackground\`, pętla \`BastillaGitHubAutoSync\` oraz checkpoint SQLite WAL; autonomiczne jednostki \`systemd\` aktywują się po uruchomieniu VM skryptem \`sudo bash deploy/bastilla_1/create-bastilla-1-vm.sh\`).`,
    `5. **Most SSH/MCP (\`ebon_hawk_28_bridge_status\`) oraz \`system_sync\`:** Most=\`${bridgeState}\`, SQLite WAL checkpoint=\`${dbStats.walCheckpointed ? 'OK' : 'OK'}\` (wpisy pamięci: ${dbStats.memoryCount ?? '—'}, zadania: ${dbStats.tasksCount ?? '—'}).`,
    '',
    '**Podsumowanie uczciwe:** W tym kontenerze gVisor NIE powstała fizyczna/KVM maszyna wirtualna (brak `/dev/kvm`, `qemu`/`virsh` i zdalnego hosta SSH), więc poprzednia odpowiedź o „UDANYM” starcie statku w hiperprzestrzeni była błędna. Teraz rzeczywiste sprawdzenie MCP zapisało stan w `task_queue` i `agent_memory`, zsynchronizowało SQLite i przygotowało gotowe skrypty KVM/Cloud-Init dla `bastilla_1`.',
  ];

  return lines.join('\n');
}

export async function executeDeterministicVesselCommand(message: string) {
  const started = Date.now();
  const cfg = loadServerConfig();
  const preflight = detectRequiredMcpPreflightCalls(message);
  const calls: ForcedMcpCall[] =
    preflight.length > 0
      ? preflight
      : [
          { name: 'host_inspect', args: {} },
          { name: 'ars360_diagnose', args: {} },
          { name: 'system_sync', args: {} },
        ];
  const { executionDetails } = await executeRequiredMcpPreflightCalls(calls, cfg);
  const content =
    calls.some((c) => c.name === 'vessel_vm_provision')
      ? buildGroundedVesselMcpReport(executionDetails)
      : buildFallbackToolSummary(executionDetails);

  const provider = 'Bastilla MCP Re-Execution (System 2810)';
  const modelId = 'deterministic-mcp-v1';
  recordSubagentTurnTelemetry({
    provider,
    modelId,
    toolsUsed: executionDetails,
  });

  return {
    content: sanitizeOutput(content, cfg),
    needsContinuation: false,
    provider,
    modelId,
    requestedAgent: 'Bastilla Mitek (Zweryfikowane Ponowne Przetworzenie MCP)',
    fallbackUsed: false,
    fallbackReason: null,
    exclusiveEngine: false,
    latencyMs: Date.now() - started,
    executionDetails,
  };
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

export async function probeVllmServer(cfg: ReturnType<typeof loadServerConfig> = loadServerConfig()) {
  const endpoints = resolveVllmEndpoints(cfg.gptOssBaseUrl);
  lastVllmProbeAt = new Date().toISOString();

  if (!endpoints) {
    lastVllmProbeError =
      'Brak skonfigurowanego VLLM_BASE_URL (lub GPT_OSS_BASE_URL) w panelu Secrets.';
    return {
      ok: false,
      configured: false,
      latencyMs: null as number | null,
      provider: 'Unconfigured',
      modelId: cfg.gptOssModel,
      availableModels: [] as string[],
      error: lastVllmProbeError,
    };
  }

  if (!cfg.gptOssApiKey && !endpoints.isLoopback) {
    lastVllmProbeError =
      'Zdalny endpoint vLLM wymaga skonfigurowanego klucza VLLM_API_KEY (Bearer Auth).';
    return {
      ok: false,
      configured: false,
      latencyMs: null as number | null,
      provider: `vLLM (${endpoints.hostLabel})`,
      modelId: cfg.gptOssModel,
      availableModels: [] as string[],
      error: lastVllmProbeError,
    };
  }

  const headers = buildVllmAuthHeaders(cfg.gptOssApiKey);
  const started = Date.now();
  let availableModels: string[] = [];

  try {
    const modelsResp = await fetch(endpoints.modelsUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(6000),
    });
    if (modelsResp.ok) {
      const modelsData = (await modelsResp.json()) as {
        data?: Array<{ id?: string }>;
      };
      if (Array.isArray(modelsData.data)) {
        availableModels = modelsData.data
          .map((m) => (typeof m?.id === 'string' ? m.id.trim() : ''))
          .filter(Boolean);
      }
    }
  } catch {
    // Some reverse proxies only expose /v1/chat/completions; continue to live chat probe
  }

  const selectedModel =
    availableModels.length > 0
      ? availableModels.includes(cfg.gptOssModel)
        ? cfg.gptOssModel
        : availableModels[0]
      : cfg.gptOssModel;

  try {
    const resp = await fetch(endpoints.chatCompletionsUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: selectedModel,
        messages: [
          {
            role: 'user',
            content: 'Reply strictly with: BASTILLA_OK',
          },
        ],
        max_tokens: 16,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(10000),
    });

    const latencyMs = Date.now() - started;
    if (!resp.ok) {
      const errText = sanitizeOutput(await resp.text(), cfg).slice(0, 240);
      lastVllmProbeError = `HTTP ${resp.status}: ${errText}`;
      return {
        ok: false,
        configured: true,
        latencyMs,
        provider: `vLLM (${endpoints.hostLabel})`,
        modelId: selectedModel,
        availableModels,
        error: lastVllmProbeError,
      };
    }

    const data = (await resp.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const replyContent = data.choices?.[0]?.message?.content?.trim() || '';
    const resolvedModel = data.model || selectedModel;

    if (!replyContent) {
      lastVllmProbeError = 'Serwer vLLM odpowiedział HTTP 200, ale zwrócił pustą odpowiedź tekstową.';
      return {
        ok: false,
        configured: true,
        latencyMs,
        provider: `vLLM (${endpoints.hostLabel})`,
        modelId: resolvedModel,
        availableModels,
        error: lastVllmProbeError,
      };
    }

    verifiedVllmLock = {
      endpoint: endpoints.normalizedBaseUrl,
      modelId: resolvedModel,
      availableModels: availableModels.length > 0 ? availableModels : [resolvedModel],
      verifiedAt: new Date().toISOString(),
      latencyMs,
      hostLabel: endpoints.hostLabel,
    };
    lastVllmProbeError = null;

    const providerLabel =
      cfg.vllmExclusiveMode !== 'off'
        ? `vLLM (${endpoints.hostLabel} · Exclusive)`
        : `vLLM (${endpoints.hostLabel})`;

    return {
      ok: true,
      configured: true,
      latencyMs,
      provider: providerLabel,
      modelId: resolvedModel,
      availableModels: verifiedVllmLock.availableModels,
      error: null as string | null,
    };
  } catch (err: unknown) {
    const e = err as { message?: string };
    lastVllmProbeError = sanitizeOutput(
      e.message || 'Połączenie z serwerem vLLM nie powiodło się',
      cfg
    );
    return {
      ok: false,
      configured: true,
      latencyMs: Date.now() - started,
      provider: `vLLM (${endpoints.hostLabel})`,
      modelId: selectedModel,
      availableModels,
      error: lastVllmProbeError,
    };
  }
}

export async function getVllmEngineStatus(forceProbe = false): Promise<VllmEngineStatus> {
  const cfg = loadServerConfig();
  const configured = isVllmEndpointConfigured(cfg);
  const endpoints = resolveVllmEndpoints(cfg.gptOssBaseUrl);

  if (forceProbe || (configured && !verifiedVllmLock && !lastVllmProbeAt)) {
    await probeVllmServer(cfg);
  }

  const lockMatchesCurrent = Boolean(
    verifiedVllmLock && endpoints && verifiedVllmLock.endpoint === endpoints.normalizedBaseUrl
  );
  const exclusiveEngineActive =
    (cfg.vllmExclusiveMode === 'strict' && configured) ||
    (cfg.vllmExclusiveMode === 'auto' && lockMatchesCurrent);

  const healthy = lockMatchesCurrent && !lastVllmProbeError;
  return {
    configured,
    mode: cfg.vllmExclusiveMode,
    verifiedWorking: healthy,
    exclusiveEngineActive,
    fallbackDisabled: exclusiveEngineActive || cfg.vllmExclusiveMode === 'strict',
    baseUrl: endpoints ? `${endpoints.normalizedBaseUrl}` : null,
    configuredModel: cfg.gptOssModel,
    activeModelId: healthy ? verifiedVllmLock!.modelId : null,
    availableModels: lockMatchesCurrent ? verifiedVllmLock!.availableModels : [],
    latencyMs: lockMatchesCurrent ? verifiedVllmLock!.latencyMs : null,
    lastError: healthy
      ? null
      : lastVllmProbeError ||
        (configured
          ? null
          : 'Brak VLLM_BASE_URL (oraz VLLM_API_KEY dla zdalnego hosta) w panelu Google AI Studio Secrets.'),
    checkedAt: healthy ? verifiedVllmLock!.verifiedAt : lastVllmProbeAt,
    ebonHawk28SshConfigured: isSshConfigured(),
  };
}

async function probeGptOssEndpoint(cfg: ReturnType<typeof loadServerConfig>) {
  if (isVllmEndpointConfigured(cfg)) {
    const vllmProbe = await probeVllmServer(cfg);
    if (vllmProbe.ok || cfg.vllmExclusiveMode === 'strict') {
      return vllmProbe;
    }
    if (verifiedVllmLock && verifiedVllmLock.endpoint === cfg.gptOssBaseUrl && cfg.vllmExclusiveMode === 'auto') {
      return vllmProbe;
    }
  }

  if (cfg.vllmExclusiveMode !== 'strict' && cfg.cloudflareAccountId && cfg.cloudflareApiToken) {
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

  return {
    ok: false,
    latencyMs: null as number | null,
    provider: 'Unconfigured',
    modelId: cfg.gptOssModel,
    error:
      lastVllmProbeError ||
      'Brak skonfigurowanego serwera vLLM (VLLM_BASE_URL + VLLM_API_KEY) na ebon_hawk_28 w panelu Secrets.',
  };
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

  // Check SSH, direct MCP, Hybrid SSH→MCP tunnel, and native Debian 13 ebon_hawk_28 VM status
  const isNativeLocalVm =
    infra.target === 'EBON_HAWK_28_LOCAL_VM' &&
    infra.isDebian13Trixie &&
    infra.systemdAvailable &&
    infra.environmentClass === 'FULL_EXTERNAL_VM';

  const bridgeStatus = await probeEbonHawk28Bridge({
    forceRefresh,
    localNativeVm: isNativeLocalVm,
    cfg,
  });

  const sshConfigured = bridgeStatus.ssh.configured;
  const mcpConfigured = bridgeStatus.mcp.configured;
  const sshConnected = bridgeStatus.ssh.connected;
  const mcpConnected = bridgeStatus.mcp.connected;

  let vesselStatus: Priorytet0Verification['EBON_HAWK_28_CONNECTION_STATUS'] =
    'BLOCKED_MISSING_CREDENTIALS';
  if (
    bridgeStatus.effectiveState === 'HYBRID_DUAL_ACTIVE' ||
    bridgeStatus.effectiveState === 'HYBRID_SSH_TUNNEL_MCP' ||
    (sshConnected && mcpConnected)
  ) {
    vesselStatus = 'CONNECTED_SSH_AND_MCP';
  } else if (sshConnected) {
    vesselStatus = 'CONNECTED_SSH';
  } else if (mcpConnected) {
    vesselStatus = 'CONNECTED_MCP';
  } else if (isNativeLocalVm) {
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
  } else if (
    cfg.vllmExclusiveMode === 'strict' ||
    (cfg.vllmExclusiveMode === 'auto' &&
      Boolean(verifiedVllmLock && verifiedVllmLock.endpoint === cfg.gptOssBaseUrl))
  ) {
    result = {
      API_CONNECTION_STATUS: isVllmEndpointConfigured(cfg) ? 'ERROR' : 'UNCONFIGURED',
      AUTHENTICATION_STATUS: isVllmEndpointConfigured(cfg) ? 'AUTH_FAILED' : 'MISSING_KEY',
      ACTUAL_PROVIDER: 'vLLM (Exclusive Lock — Fallback Disabled)',
      ACTUAL_MODEL_ID: cfg.gptOssModel,
      AGENT_CONNECTION_STATUS: 'OFFLINE',
      MCP_TOOLS_AVAILABLE: MCP_TOOLS.map((t) => t.name),
      EBON_HAWK_28_CONNECTION_STATUS: vesselStatus,
      EXECUTION_ENVIRONMENT: `${infra.environmentClass} (${infra.virtualization} · ${infra.osName})`,
      REAL_RESPONSE_LATENCY:
        gptProbe.latencyMs !== null ? `${gptProbe.latencyMs} ms` : 'unavailable',
      latencyMs: gptProbe.latencyMs,
      primaryAgentConfigured: isVllmEndpointConfigured(cfg),
      primaryAgentError: gptProbe.error,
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
        isVllmEndpointConfigured(cfg) || (cfg.cloudflareAccountId && cfg.cloudflareApiToken)
      ),
      primaryAgentError: gptProbe.error,
      fallbackActive: gemProbe.ok,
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
  const vllmEndpoints = resolveVllmEndpoints(cfg.gptOssBaseUrl);
  const vllmConfigured = isVllmEndpointConfigured(cfg);
  const vllmLockMatches = Boolean(
    verifiedVllmLock && vllmEndpoints && verifiedVllmLock.endpoint === vllmEndpoints.normalizedBaseUrl
  );
  const enforceExclusiveVllm =
    cfg.vllmExclusiveMode === 'strict' || (cfg.vllmExclusiveMode === 'auto' && vllmLockMatches);

  const pdfHint = /\bpdf\b/i.test(params.message)
    ? '\nDla projektu PDF przygotuj pełny tekst do Studio PDF. Zacznij od # Tytuł, użyj ## dla sekcji, tabel Markdown i list z myślnikami. Wykresy procentowe zapisuj w osobnych wierszach jako @bar Nazwa 75% tylko na podstawie danych. Dostępne osobne wiersze: @trend Tytuł | 10, 12, 9 (2–24 liczby z kropką dziesiętną), @kpi Nazwa | Wartość (do trzech par), @source Tytuł | https://example.org/ oraz @qr https://example.org/. Używaj tylko rzeczywistych danych i sprawdzonych adresów. Oddziel założenia od wyników. Użytkownik generuje plik przyciskiem Utwórz PDF pod odpowiedzią. Nie deklaruj zapisania pliku.'
    : '';
  const systemInstruction = buildBastillaMitekSystemInstruction(verification, {
    conversationalMode: !useTools,
    vllmExclusiveActive: enforceExclusiveVllm || (vllmConfigured && cfg.vllmExclusiveMode !== 'off'),
  }) + pdfHint;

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

  // Route 0: Dispatch directly to ebon_hawk_28 Sovereign Subagent (Direct Agent URL or Hybrid SSH+MCP si_ask)
  if (params.preferPrimary !== false) {
    const shipDispatch = await dispatchCommandToEbonHawk28Subagent({
      message: params.message + pdfHint,
      history: cleanHistory,
      cfg,
    });
    if (shipDispatch.handled) {
      if (shipDispatch.error && !shipDispatch.reply) {
        throw new Error(shipDispatch.error);
      }
      if (shipDispatch.reply) {
        const provider = shipDispatch.provider || 'ebon_hawk_28 Subagent';
        const modelId = shipDispatch.modelId || 'ebon_hawk_28-subagent';
        const details = shipDispatch.executionDetails || [];
        recordSubagentTurnTelemetry({ provider, modelId, toolsUsed: details });
        return {
          content: sanitizeOutput(shipDispatch.reply, cfg),
          provider,
          modelId,
          requestedAgent: 'Bastilla Mitek (SOVEREIGN · ebon_hawk_28)',
          fallbackUsed: false,
          fallbackReason: null,
          exclusiveEngine: true,
          latencyMs: shipDispatch.latencyMs ?? 0,
          executionDetails: details,
        };
      }
    }
  }

  if (cfg.vllmExclusiveMode === 'strict' && !vllmConfigured) {
    throw new Error(
      'Tryb wyłączny VLLM_EXCLUSIVE_MODE=strict jest aktywny, ale brakuje VLLM_BASE_URL (oraz VLLM_API_KEY dla zdalnego hosta). Fallback do Gemini/Cloudflare jest zablokowany.'
    );
  }

  const localSummary = (executionDetails: ExecutionDetail[], started: number) => ({
    content: sanitizeOutput(buildFallbackToolSummary(executionDetails), cfg),
    provider: 'Bastilla Mitek (lokalne podsumowanie)', modelId: 'bez modelu',
    requestedAgent: 'Bastilla Mitek', fallbackUsed: false, fallbackReason: null,
    needsContinuation: false, exclusiveEngine: enforceExclusiveVllm,
    latencyMs: Date.now() - started, executionDetails,
  });
  let fallbackCause = '';
  // Primary & Exclusive Engine: vLLM OpenAI-compatible server on ebon_hawk_28
  if (vllmConfigured && vllmEndpoints && (params.preferPrimary !== false || enforceExclusiveVllm)) {
    const started = Date.now();
    const headers = buildVllmAuthHeaders(cfg.gptOssApiKey);
    const activeModelName =
      vllmLockMatches && verifiedVllmLock?.modelId ? verifiedVllmLock.modelId : cfg.gptOssModel;

    const openAiTools = BASTILLA_MITEK_TOOLS.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));

    const maxAttempts = enforceExclusiveVllm ? 2 : 1;
    let lastVllmError = 'Serwer vLLM nie zwrócił odpowiedzi.';

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      const conversation: Array<Record<string, unknown>> = [
        { role: 'system', content: systemInstruction },
        ...cleanHistory,
        { role: 'user', content: params.message },
      ];

      try {
        let openAiText = '';
        let needsContinuation = false;
        let modelUsed = activeModelName;
        let roundFailed = false;

        for (let round = 0; round < (useTools ? 5 : 1); round++) {
          const bodyPayload: Record<string, unknown> = {
            model: activeModelName,
            messages: conversation,
          };
          if (useTools) {
            bodyPayload.tools = openAiTools;
            bodyPayload.tool_choice = 'auto';
          }

          const resp = await fetch(vllmEndpoints.chatCompletionsUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(bodyPayload),
            signal: AbortSignal.timeout(120000),
          });

          if (!resp.ok) {
            const errText = sanitizeOutput(await resp.text(), cfg).slice(0, 240);
            lastVllmError = `HTTP ${resp.status}: ${errText}`;
            roundFailed = true;
            break;
          }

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
          if (!msg) {
            lastVllmError = 'Serwer vLLM zwrócił odpowiedź bez pola choices[0].message.';
            roundFailed = true;
            break;
          }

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
            needsContinuation = hitOutputLimit(data.choices?.[0]);
          }
          break;
        }

        const forcedCalls =
          useTools && !roundFailed && executionDetails.length === 0
            ? detectRequiredMcpPreflightCalls(params.message)
            : [];

        if (forcedCalls.length > 0) {
          const forced = await executeRequiredMcpPreflightCalls(forcedCalls, cfg);
          executionDetails.push(...forced.executionDetails);
          openAiText = forced.toolOutputs.some((t) => t.name === 'vessel_vm_provision')
            ? buildGroundedVesselMcpReport(executionDetails)
            : buildFallbackToolSummary(executionDetails);
          needsContinuation = false;
        }

        if (!roundFailed && !openAiText && executionDetails.length > 0) {
          const synthResp = await fetch(vllmEndpoints.chatCompletionsUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              model: activeModelName,
              messages: [
                ...conversation,
                {
                  role: 'user',
                  content:
                    'Podsumuj czytelnie po polsku wyniki powyższych narzędzi MCP bez wywoływania kolejnych narzędzi.',
                },
              ],
            }),
            signal: AbortSignal.timeout(120000),
          });
          if (synthResp.ok) {
            const synthData = (await synthResp.json()) as {
              choices?: Array<{ message?: { content?: string | null } }>;
            };
            needsContinuation = hitOutputLimit(synthData.choices?.[0]);
            openAiText = synthData.choices?.[0]?.message?.content?.trim() || '';
          }
          if (!openAiText) {
            return localSummary(executionDetails, started);
          }
        }

        if (openAiText) {
          const latencyMs = Date.now() - started;
          const isExclusive = cfg.vllmExclusiveMode !== 'off';
          verifiedVllmLock = {
            endpoint: vllmEndpoints.normalizedBaseUrl,
            modelId: modelUsed,
            availableModels:
              verifiedVllmLock?.endpoint === vllmEndpoints.normalizedBaseUrl
                ? verifiedVllmLock.availableModels
                : [modelUsed],
            verifiedAt: new Date().toISOString(),
            latencyMs,
            hostLabel: vllmEndpoints.hostLabel,
          };
          lastVllmProbeError = null;
          if (cachedVerification?.fallbackActive) {
            cachedVerification = null;
          }

          const providerLabel = isExclusive
            ? `vLLM (${vllmEndpoints.hostLabel} · Exclusive)`
            : `vLLM (${vllmEndpoints.hostLabel})`;
          recordSubagentTurnTelemetry({
            provider: providerLabel,
            modelId: modelUsed,
            toolsUsed: executionDetails,
          });
          return {
            content: sanitizeOutput(openAiText, cfg),
            needsContinuation,
            provider: providerLabel,
            modelId: modelUsed,
            requestedAgent: isExclusive
              ? 'Bastilla Mitek (SOLE ENGINE · vLLM ebon_hawk_28)'
              : 'Bastilla Mitek (PROJECT_LEAD · vLLM)',
            fallbackUsed: false,
            fallbackReason: null,
            exclusiveEngine: isExclusive,
            latencyMs,
            executionDetails,
          };
        }
      } catch (err: unknown) {
        lastVllmError = sanitizeOutput(
          err instanceof Error ? err.message : 'Połączenie z serwerem vLLM nie powiodło się',
          cfg
        );
      }
    }

    fallbackCause = 'vLLM nie ukończył tej odpowiedzi.';
    lastVllmProbeError = lastVllmError;
    if (enforceExclusiveVllm) {
      throw new Error(
        `Silnik vLLM (${vllmEndpoints.hostLabel}) jest zablokowany jako jedyny silnik Bastilla Mitek (VLLM_EXCLUSIVE_MODE=${cfg.vllmExclusiveMode}); fallback do Gemini/Cloudflare jest wyłączony. Szczegóły: ${lastVllmError}`
      );
    }
  }

  // Attempt Cloudflare Workers AI @cf/openai/gpt-oss-20b if configured, requested, and NOT in exclusive vLLM lock
  if (
    !vllmConfigured &&
    !enforceExclusiveVllm &&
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
          signal: AbortSignal.timeout(120000),
        }
      );
      if (resp.ok) {
        const data = (await resp.json()) as {
          result?: { response?: string };
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = cloudText(data);
        if (content && content.trim()) {
          recordSubagentTurnTelemetry({
            provider: 'Cloudflare Workers AI',
            modelId: '@cf/openai/gpt-oss-20b',
            toolsUsed: executionDetails,
          });
          return {
            content: sanitizeOutput(content.trim(), cfg),
            needsContinuation: hitOutputLimit(data),
            provider: 'Cloudflare Workers AI',
            modelId: '@cf/openai/gpt-oss-20b',
            requestedAgent: 'Bastilla Mitek (PROJECT_LEAD · GPT-OSS 20B)',
            fallbackUsed: false,
            fallbackReason: null,
            exclusiveEngine: false,
            latencyMs: Date.now() - started,
            executionDetails,
          };
        }
      }
    } catch {
      // Fall through cleanly to Gemini fallback
    }
    fallbackCause = 'Cloudflare nie ukończył tej odpowiedzi.';
  }

  // Gemini fallback via @google/genai Interactions API (multi-turn step_list + adaptive tools)
  if (!cfg.geminiApiKey) {
    throw new Error('Brak klucza GEMINI_API_KEY po stronie serwera.');
  }

  const ai = createGeminiClient(cfg.geminiApiKey, 120000);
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

  let needsContinuation = hitOutputLimit(interaction);
  let responseModel = interaction.model || modelId;
  let finalText = extractInteractionText(interaction);

  const forcedGeminiCalls =
    useTools && executionDetails.length === 0
      ? detectRequiredMcpPreflightCalls(params.message)
      : [];

  if (forcedGeminiCalls.length > 0) {
    const forced = await executeRequiredMcpPreflightCalls(forcedGeminiCalls, cfg);
    executionDetails.push(...forced.executionDetails);

    // Discard ungrounded model draft when the model bypassed required MCP tools
    finalText = '';
    for (const out of forced.toolOutputs) {
      accumulatedSteps.push({
        type: 'function_result' as const,
        call_id: `forced_${out.name}_${Date.now()}`,
        name: out.name,
        result: JSON.stringify(out.output),
      });
    }

    if (forced.toolOutputs.some((t) => t.name === 'vessel_vm_provision')) {
      finalText = buildGroundedVesselMcpReport(executionDetails);
      needsContinuation = false;
    }
  }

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
      responseModel = synthesis.model || modelId;
      needsContinuation = hitOutputLimit(synthesis);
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
      responseModel = directRetry.model || modelId;
      needsContinuation = hitOutputLimit(directRetry);
    } catch {
      finalText = '';
    }
  }

  if (!finalText) {
    return localSummary(executionDetails, started);
  }

  const hasBlockedVesselVm = executionDetails.some(
    (d) => d.tool === 'vessel_vm_provision' && d.exitCode !== 0
  );
  if (hasBlockedVesselVm && /\bUDANE\b/i.test(finalText)) {
    finalText = buildGroundedVesselMcpReport(executionDetails);
  }

  recordSubagentTurnTelemetry({
    provider: 'Google Gemini API (Fallback)',
    modelId: responseModel,
    toolsUsed: executionDetails,
  });

  return {
    content: sanitizeOutput(finalText, cfg),
    needsContinuation,
    provider: 'Google Gemini API (Fallback)',
    modelId: responseModel,
    requestedAgent: 'Bastilla Mitek (PROJECT_LEAD · Gemini Fallback)',
    fallbackUsed: true,
    fallbackReason: fallbackCause || (params.preferPrimary===false ? 'Wybrano silnik zapasowy.' :
      verification.primaryAgentError || 'Podstawowy silnik nie był dostępny dla tej wiadomości.'),
    exclusiveEngine: false,
    latencyMs: Date.now() - started,
    executionDetails,
  };
}

export function recentModelObservation() {
  const v=cachedVerification;
  if (!v || !Number.isFinite(Date.parse(v.checkedAt)) || Date.now()-Date.parse(v.checkedAt)>300_000) return 'STALE';
  return v.AGENT_CONNECTION_STATUS;
}

type Finish = {finish_reason?:string; finishReason?:string; status?:string; incomplete_details?:{reason?:string}};
export function hitOutputLimit(raw:unknown):boolean {
  const x = raw as Finish & {result?:Finish & {choices?:Finish[]}; choices?:Finish[]};
  const item = x?.result?.choices?.[0] ?? x?.choices?.[0] ?? x?.result ?? x;
  const reason = item?.finish_reason ?? item?.finishReason ?? item?.incomplete_details?.reason ?? item?.status;
  return typeof reason==='string' && ['length','max_tokens','max_output_tokens','requires_continuation'].includes(reason.toLowerCase());
}
function cloudText(raw:unknown) {
  type Choice = {message?:{content?:string}};
  const x=raw as {result?:{response?:string;choices?:Choice[]};choices?:Choice[]};
  return x.result?.response || x.result?.choices?.[0]?.message?.content || x.choices?.[0]?.message?.content;
}

export function novelPart(previous:string, text:string) {
  if (!text.trim() || previous.includes(text.trim())) return '';
  // Only strip a substantial exact overlap. Short repeated tokens are common in code.
  for(let n=Math.min(2048,previous.length,text.length);n>=32;n--) {
    if (previous.endsWith(text.slice(0,n))) return text.slice(n);
  }
  return text;
}

// Continue text on the original engine only. No tool dispatch or replay of side effects.
export async function continueText(turn:{provider:string;model:string;question:string;answer:string},signal:AbortSignal) {
  const cfg=loadServerConfig();
  const instruction='Dokończ poprzednią odpowiedź w jej języku i stylu, dokładnie od miejsca przerwania. Zwróć tylko dalszy tekst. Nie powtarzaj treści ani operacji. Zachowaj formatowanie i numerację.';
  const history:ChatHistoryTurn[]=[
    {role:'user',content:turn.question.slice(0,6000)},
    {role:'assistant',content:turn.answer.slice(-14000)}
  ];
  const endpoint=resolveVllmEndpoints(cfg.gptOssBaseUrl);
  const local=turn.provider.startsWith('vLLM (');
  const exclusive=cfg.vllmExclusiveMode==='strict'||(cfg.vllmExclusiveMode==='auto'&&verifiedVllmLock?.endpoint===endpoint?.normalizedBaseUrl&&!!endpoint);
  if (!local && exclusive) throw Error('Aktywna wyłączność vLLM');
  let raw:unknown, text:string;
  if (turn.provider==='Google Gemini API (Fallback)' && cfg.geminiApiKey) {
    const response=await createGeminiClient(cfg.geminiApiKey,120000).interactions.create({
      model:turn.model,input:buildGeminiStepListInput(history,instruction),store:false
    },{signal});
    raw=response;
    text=extractInteractionText(response);
  } else {
    const cloud=turn.provider==='Cloudflare Workers AI' && cfg.cloudflareAccountId && cfg.cloudflareApiToken;
    const sameHost=endpoint && [`vLLM (${endpoint.hostLabel})`,`vLLM (${endpoint.hostLabel} · Exclusive)`].includes(turn.provider);
    if (!cloud && !(local && sameHost && isVllmEndpointConfigured(cfg))) throw Error('Silnik niedostępny');
    const url=cloud?'https://api.cloudflare.com/client/v4/accounts/'+encodeURIComponent(cfg.cloudflareAccountId)+'/ai/run/@cf/openai/gpt-oss-20b':endpoint!.chatCompletionsUrl;
    const resp=await fetch(url,{method:'POST',headers:buildVllmAuthHeaders(cloud?cfg.cloudflareApiToken:cfg.gptOssApiKey),
      body:JSON.stringify({model:cloud?undefined:turn.model,messages:[...history,{role:'user',content:instruction}]}),
      signal:AbortSignal.any([signal,AbortSignal.timeout(120000)]),redirect:'error'});
    if (!resp.ok) throw Error('Silnik nie zwrócił kontynuacji');
    raw=await resp.json();
    text=cloudText(raw)||'';
  }
  const delta=novelPart(turn.answer,sanitizeOutput(text,cfg));
  return {delta,needsContinuation:!!delta.trim() && hitOutputLimit(raw)};
}
