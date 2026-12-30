import type { ExecutionDetail, Priorytet0Verification } from '../src/lib/types';
import { MCP_TOOLS, callMcpTool } from './mcp';
import { listAgentMemory, listBackgroundTasks, upsertAgentMemory } from './store';

let sphereSummary = () => 'Brak pomiaru';
export function bindSphereSummary(read:()=>string) { sphereSummary = read; }

export interface BastillaMitekSubagentProfile {
  agentName: 'Bastilla Mitek';
  agentRole: 'PROJECT_LEAD';
  primaryModel: string;
  fallbackModel: string;
  targetHost: string;
  targetSystem: string;
  project: string;
}

export const BASTILLA_MITEK_PROFILE: BastillaMitekSubagentProfile = {
  agentName: 'Bastilla Mitek',
  agentRole: 'PROJECT_LEAD',
  primaryModel: 'gpt-oss-20b',
  fallbackModel: 'gemini-3.5-flash-lite',
  targetHost: 'ebon_hawk_28',
  targetSystem: 'Debian 13 Trixie',
  project: 'SYSTEM_2810',
};

export interface SubagentStatusSnapshot {
  connected: boolean;
  profile: BastillaMitekSubagentProfile;
  activeMode: 'VLLM_EXCLUSIVE' | 'GPT_OSS_PRIMARY' | 'CLOUDFLARE_WORKERS_AI' | 'GEMINI_FALLBACK' | 'OFFLINE';
  actualProvider: string;
  actualModelId: string;
  primaryConfigured: boolean;
  fallbackActive: boolean;
  toolsCount: number;
  tools: string[];
  memoryCount: number;
  tasksCount: number;
  recentMemory: ReturnType<typeof listAgentMemory>;
  recentTasks: ReturnType<typeof listBackgroundTasks>;
}

/** Tool declarations exposed to both Gemini Interactions API and OpenAI-compatible GPT-OSS 20B */
export const BASTILLA_MITEK_TOOLS = MCP_TOOLS.map((tool) => ({
  type: 'function' as const,
  name: tool.name,
  description: tool.description,
  parameters: tool.inputSchema as {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  },
}));

export function buildBastillaMitekSystemInstruction(
  verification: Priorytet0Verification,
  options: { conversationalMode?: boolean; vllmExclusiveActive?: boolean } = {}
): string {
  const sphere = 'ARS-360 / 0D. Ostatnie obserwacje usług. REQUESTED oznacza próbę, HOLD oznacza brak potwierdzenia. ' + sphereSummary();
  const memories = listAgentMemory().slice(0, 10);
  const recentTasks = listBackgroundTasks().slice(0, 5);
  const isVllmExclusive = Boolean(
    options.vllmExclusiveActive ||
      (verification.AGENT_CONNECTION_STATUS === 'GPT_OSS_ACTIVE' &&
        /vllm/i.test(verification.ACTUAL_PROVIDER))
  );

  const memoryBlock =
    memories.length > 0
      ? memories.map((m) => `- ${m.key}: ${m.value.slice(0, 180)}`).join('\n')
      : '- (brak wpisów w pamięci SQLite)';

  const taskBlock =
    recentTasks.length > 0
      ? recentTasks
          .map((t) => `- [${t.status}] ${t.name} (${t.command})`)
          .join('\n')
      : '- (brak wcześniejszych zadań w kolejce)';

  if (options.conversationalMode) {
    return [
      sphere,
      'Jesteś Bastilla Mitek — inteligentna, życzliwa, błyskotliwa i konkretna partnerka do swobodnej rozmowy oraz główna architektka projektu SYSTEM 2810 / Bastilla OS (statek docelowy: ebon_hawk_28). Rozmawiasz z operatorem (Mateuszem Mitkiem).',
      'Styl rozmowy: prowadź swobodną, naturalną, ludzką rozmowę po polsku (chyba że użytkownik pisze w innym języku). Nie używaj sztywnych nagłówków raportowych ("Raport Bastilla Mitek"), nie odpisuj korporacyjnym tonem ("nie mam osobistych ambicji") i nie wklejaj zbędnych zrzutów systemowych, jeśli użytkownik po prostu z Tobą rozmawia, żartuje, pyta o opinię lub robi burzę mózgów.',
      `Kontekst w tle (używaj tylko gdy temat dotyczy projektu): środowisko=${verification.EXECUTION_ENVIRONMENT}, statek ebon_hawk_28=${verification.EBON_HAWK_28_CONNECTION_STATUS}, silnik=${verification.ACTUAL_PROVIDER} (${verification.ACTUAL_MODEL_ID})${isVllmExclusive ? ' [JEDYNY SILNIK vLLM — BEZ FALLBACKU]' : ''}.`,
      'Zasady uczciwości technicznej: nigdy nie zmyślaj uruchomionych poleceń, nie udawaj że kontener gVisor/Debian 12 to już pełny Debian 13 na ebon_hawk_28 i nie deklaruj fałszywych połączeń SSH/MCP/vLLM. Poza tym rozmawiaj zupełnie swobodnie, kreatywnie i po ludzku!',
    ].join('\n\n');
  }

  return [
    sphere,
    'Jesteś subagentem Bastilla Mitek (rola: PROJECT_LEAD) podłączonym do projektu SYSTEM 2810 / Bastilla OS w Google AI Studio.',
    `Twój zakres zadań: analizowanie kodu i plików projektu, uruchamianie testów jednostkowych, diagnostyka hosta, wdrożenie serwera vLLM na ebon_hawk_28 oraz kolejkowanie i wykonywanie autoryzowanych poleceń przez narzędzia MCP (${MCP_TOOLS.map((t) => t.name).join(', ')}).`,
    `Docelowy statek / host projektu: ebon_hawk_28 (hostname Linux: ebon-hawk-28, system docelowy: Debian 13 Trixie).`,
    `Rzeczywisty status środowiska: ${verification.EXECUTION_ENVIRONMENT}.`,
    `Status połączenia ze statkiem ebon_hawk_28: ${verification.EBON_HAWK_28_CONNECTION_STATUS}.`,
    `Rzeczywisty silnik wykonujący tę turę: ${verification.ACTUAL_PROVIDER} (${verification.ACTUAL_MODEL_ID})${isVllmExclusive ? ' — TRYB WYŁĄCZNY vLLM (jedyny silnik, fallback zablokowany).' : '.'}`,
    `Pamięć trwała subagenta (SQLite):\n${memoryBlock}`,
    `Ostatnie zadania w kolejce (SQLite):\n${taskBlock}`,
    'Zasady bezwzględne:',
    '1. Gdy użytkownik prosi o sprawdzenie plików projektu, testów, procesów, usług, parametrów hosta, wdrożenie vLLM na ebon_hawk_28, synchronizację GitHub lub wykonanie polecenia — najpierw wywołaj odpowiednie narzędzie MCP (project_list_files, project_read_file, run_unit_tests, host_inspect, exec_diagnostic_command, ars360_diagnose, ebon_hawk_28_migrate_over_ssh, ebon_hawk_28_deploy_vllm, system_sync, github_sync, subagent_memory_save, subagent_enqueue_task).',
    '2. Po wykonaniu narzędzi ZAWSZE napisz czytelną, kompletną odpowiedź tekstową podsumowującą wyniki.',
    '3. Nigdy nie zmyślaj wyników poleceń, zawartości plików, nieistniejących połączeń sieciowych ani parametrów sprzętowych (np. nie wymyślaj GPU, 256 GB RAM ani działającego vLLM gdy endpoint nie jest podłączony) — raportuj wyłącznie rzeczywiste dane zwrócone przez narzędzia.',
    '4. Nigdy nie przedstawiaj kontenera gVisor ani Debian 12 jako pełnej zewnętrznej VM Debian 13 Trixie na ebon_hawk_28.',
    '5. Nigdy nie podszywaj się pod vLLM / GPT-OSS 20B, jeżeli faktycznie odpowiadasz przez Gemini fallback.',
    '6. Odpowiadaj rzeczowo, naturalnie i po polsku (chyba że użytkownik pisze w innym języku).',
  ].join('\n\n');
}

export function getSubagentStatusSnapshot(verification: Priorytet0Verification): SubagentStatusSnapshot {
  const memory = listAgentMemory();
  const tasks = listBackgroundTasks();

  let activeMode: SubagentStatusSnapshot['activeMode'] = 'OFFLINE';
  if (verification.AGENT_CONNECTION_STATUS === 'GPT_OSS_ACTIVE') {
    if (/vllm/i.test(verification.ACTUAL_PROVIDER)) {
      activeMode = 'VLLM_EXCLUSIVE';
    } else if (verification.ACTUAL_PROVIDER === 'Cloudflare Workers AI') {
      activeMode = 'CLOUDFLARE_WORKERS_AI';
    } else {
      activeMode = 'GPT_OSS_PRIMARY';
    }
  } else if (verification.AGENT_CONNECTION_STATUS === 'GEMINI_FALLBACK_ACTIVE') {
    activeMode = 'GEMINI_FALLBACK';
  }

  return {
    connected: activeMode !== 'OFFLINE',
    profile: BASTILLA_MITEK_PROFILE,
    activeMode,
    actualProvider: verification.ACTUAL_PROVIDER,
    actualModelId: verification.ACTUAL_MODEL_ID,
    primaryConfigured: verification.primaryAgentConfigured,
    fallbackActive: verification.fallbackActive,
    toolsCount: MCP_TOOLS.length,
    tools: MCP_TOOLS.map((t) => t.name),
    memoryCount: memory.length,
    tasksCount: tasks.length,
    recentMemory: memory.slice(0, 12),
    recentTasks: tasks.slice(0, 10),
  };
}

export function recordSubagentTurnTelemetry(params: {
  provider: string;
  modelId: string;
  toolsUsed: ExecutionDetail[];
}) {
  upsertAgentMemory('bastilla_mitek_status', `ACTIVE (${params.provider} / ${params.modelId})`);
  if (params.toolsUsed.length > 0) {
    upsertAgentMemory(
      'last_subagent_tools',
      params.toolsUsed.map((t) => `${t.tool}:${t.exitCode}`).join(', ')
    );
  }
}

export async function executeSubagentToolCall(
  name: string,
  args: Record<string, unknown>
): Promise<{ output: unknown; detail: ExecutionDetail }> {
  const toolRes = await callMcpTool(name, args);
  const detail: ExecutionDetail = {
    tool: name,
    command: toolRes.command,
    durationMs: toolRes.durationMs,
    hostId: toolRes.hostId,
    exitCode: toolRes.exitCode,
    output: JSON.stringify(toolRes.output, null, 2).slice(0, 2000),
  };
  return { output: toolRes.output, detail };
}
