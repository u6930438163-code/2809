import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ExecutionDetail, Priorytet0Verification } from '../src/lib/types';
import { BASTILLA_MITEK_IDENTITY_INSTRUCTION } from './bastillaIdentity';
import { loadServerConfig } from './config';
import { getSubagentDispatchStatus, type SubagentDispatchStatus } from './ebonHawkSubagentDispatcher';
import { MCP_TOOLS, callMcpTool } from './mcp';
import { listAgentMemory, listBackgroundTasks, upsertAgentMemory } from './store';

let sphereSummary = () => 'Brak pomiaru';
export function bindSphereSummary(read: () => string) {
  sphereSummary = read;
}

export interface SubagentProfile {
  agentName: string;
  agentRole: string;
  primaryModel: string;
  fallbackModel: string;
  targetHost: string;
  targetSystem: string;
  project: string;
  githubSyncExcluded: boolean;
  storageLocation: string;
}

export type SubagentSovereigntyMode =
  | 'EBON_HAWK_28_SOVEREIGN_LOCAL'
  | 'EBON_HAWK_28_SOVEREIGN_REMOTE'
  | 'PRIVATE_VAULT_EXCLUDED_FROM_GITHUB'
  | 'BRIDGE_STANDBY';

export interface SubagentSovereigntyStatus {
  mode: SubagentSovereigntyMode;
  githubSyncExcluded: boolean;
  removedFromGitRepo: boolean;
  vaultPath: string;
  vaultPresent: boolean;
  remoteEndpointConfigured: boolean;
  targetHost: string;
  note: string;
}

export interface SubagentStatusSnapshot {
  connected: boolean;
  profile: SubagentProfile;
  sovereignty: SubagentSovereigntyStatus;
  commandDispatch: SubagentDispatchStatus;
  activeMode: 'GEMINI_PRIMARY' | 'VLLM_EXCLUSIVE' | 'GPT_OSS_PRIMARY' | 'CLOUDFLARE_WORKERS_AI' | 'GEMINI_FALLBACK' | 'OFFLINE';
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

interface PrivateVaultManifest {
  agentName?: string;
  agentRole?: string;
  primaryModel?: string;
  fallbackModel?: string;
  targetHost?: string;
  targetSystem?: string;
  project?: string;
  conversationalPersona?: string;
  missionPersona?: string;
}

const DEFAULT_FALLBACK_PROFILE: SubagentProfile = {
  agentName: 'Bastilla Mitek',
  agentRole: 'PROJECT_LEAD',
  primaryModel: 'gemini-3.5-flash-lite',
  fallbackModel: 'gemini-3.5-flash-lite',
  targetHost: 'ebon_hawk_28',
  targetSystem: 'Debian 13 Trixie',
  project: 'SYSTEM_2810',
  githubSyncExcluded: true,
  storageLocation: '/opt/ebon_hawk_28/private/bastilla_mitek',
};

function resolvePrivateVaultCandidates(): string[] {
  const candidates: string[] = [];
  const envDir = (process.env.EBON_HAWK_28_PRIVATE_AGENT_DIR || '').trim();
  if (envDir) {
    candidates.push(path.resolve(envDir, 'manifest.json'));
  }
  candidates.push('/opt/ebon_hawk_28/private/bastilla_mitek/manifest.json');
  candidates.push(path.resolve(process.cwd(), 'private', 'ebon_hawk_28_agent', 'manifest.json'));
  return candidates;
}

function loadPrivateVaultManifest(): { manifest: PrivateVaultManifest | null; vaultPath: string } {
  for (const candidate of resolvePrivateVaultCandidates()) {
    try {
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, 'utf8');
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return { manifest: parsed as PrivateVaultManifest, vaultPath: candidate };
        }
      }
    } catch {
      // Ignore unreadable/malformed vault file and try next candidate
    }
  }
  return { manifest: null, vaultPath: '/opt/ebon_hawk_28/private/bastilla_mitek/manifest.json' };
}

export function getActiveSubagentProfile(): SubagentProfile {
  const { manifest, vaultPath } = loadPrivateVaultManifest();
  if (!manifest) return { ...DEFAULT_FALLBACK_PROFILE };
  return {
    agentName: typeof manifest.agentName === 'string' && manifest.agentName.trim()
      ? manifest.agentName.trim()
      : DEFAULT_FALLBACK_PROFILE.agentName,
    agentRole: typeof manifest.agentRole === 'string' && manifest.agentRole.trim()
      ? manifest.agentRole.trim()
      : DEFAULT_FALLBACK_PROFILE.agentRole,
    primaryModel: typeof manifest.primaryModel === 'string' && manifest.primaryModel.trim()
      ? manifest.primaryModel.trim()
      : DEFAULT_FALLBACK_PROFILE.primaryModel,
    fallbackModel: typeof manifest.fallbackModel === 'string' && manifest.fallbackModel.trim()
      ? manifest.fallbackModel.trim()
      : DEFAULT_FALLBACK_PROFILE.fallbackModel,
    targetHost: typeof manifest.targetHost === 'string' && manifest.targetHost.trim()
      ? manifest.targetHost.trim()
      : DEFAULT_FALLBACK_PROFILE.targetHost,
    targetSystem: typeof manifest.targetSystem === 'string' && manifest.targetSystem.trim()
      ? manifest.targetSystem.trim()
      : DEFAULT_FALLBACK_PROFILE.targetSystem,
    project: typeof manifest.project === 'string' && manifest.project.trim()
      ? manifest.project.trim()
      : DEFAULT_FALLBACK_PROFILE.project,
    githubSyncExcluded: true,
    storageLocation: path.dirname(vaultPath),
  };
}

export function getSubagentSovereigntyStatus(): SubagentSovereigntyStatus {
  const cfg = loadServerConfig();
  const { manifest, vaultPath } = loadPrivateVaultManifest();
  const hostname = os.hostname().toLowerCase();
  const isOnShip = hostname.includes('ebon-hawk-28') || hostname.includes('ebon_hawk_28');
  const remoteConfigured = Boolean(cfg.vesselAgentUrl && cfg.vesselAgentToken);
  const legacyInRepo = fs.existsSync(path.resolve(process.cwd(), 'server', 'bastillaMitek.ts'));

  let mode: SubagentSovereigntyMode = 'BRIDGE_STANDBY';
  let note =
    'Subagent jest całkowicie wykluczony z repozytorium i synchronizacji GitHub. Uruchom migrację na ebon_hawk_28 lub skonfiguruj EBON_HAWK_28_AGENT_URL.';

  if (isOnShip && manifest) {
    mode = 'EBON_HAWK_28_SOVEREIGN_LOCAL';
    note =
      'Subagent działa bezpośrednio na statku ebon_hawk_28 w prywatnym, niezsynchronizowanym z GitHub sejfie.';
  } else if (remoteConfigured) {
    mode = 'EBON_HAWK_28_SOVEREIGN_REMOTE';
    note = `Połączono ze zdalnym suwerennym runtime subagenta na ebon_hawk_28 (${cfg.vesselAgentUrl}) poza repozytorium GitHub.`;
  } else if (manifest) {
    mode = 'PRIVATE_VAULT_EXCLUDED_FROM_GITHUB';
    note =
      'Profil subagenta przeniesiono do prywatnego sejfu wykluczonego z Git i GitHub Auto-Sync; gotowy do bezpośredniego transferu SFTP na ebon_hawk_28.';
  }

  return {
    mode,
    githubSyncExcluded: true,
    removedFromGitRepo: !legacyInRepo,
    vaultPath: path.dirname(vaultPath),
    vaultPresent: Boolean(manifest),
    remoteEndpointConfigured: remoteConfigured,
    targetHost: cfg.vesselHost || 'ebon_hawk_28',
    note,
  };
}

/** Tool declarations exposed to both Gemini Interactions API and OpenAI-compatible vLLM / GPT-OSS */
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
  const { manifest } = loadPrivateVaultManifest();
  const profile = getActiveSubagentProfile();
  const memories = listAgentMemory().slice(0, 10);
  const recentTasks = listBackgroundTasks().slice(0, 5);

  const memoryBlock =
    memories.length > 0
      ? memories.map((m) => `- ${m.key}: ${m.value.slice(0, 180)}`).join('\n')
      : '- (brak wpisów w pamięci SQLite)';

  const taskBlock =
    recentTasks.length > 0
      ? recentTasks.map((t) => `- [${t.status}] ${t.name} (${t.command})`).join('\n')
      : '- (brak wcześniejszych zadań w kolejce)';

  const sphere =
    'ARS-360 / 0D. Ostatnie obserwacje usług. REQUESTED oznacza próbę, HOLD oznacza brak potwierdzenia. ' +
    sphereSummary();
  if (options.conversationalMode) {
    const intro =
      manifest?.conversationalPersona ||
      `Jesteś Bastilla Mitek — osobistym subagentem i bezpośrednim rozmówcą w ${profile.project}. To jest jedyny czat aplikacji, działający wyłącznie na silniku Google Gemini 3.5 Flash-Lite (gemini-3.5-flash-lite). Prowadź naturalną, ciepłą, konkretną rozmowę po polsku bezpośrednio z użytkownikiem jako Bastilla Mitek.`;
    return [
      sphere,
      intro,
      BASTILLA_MITEK_IDENTITY_INSTRUCTION,
      `Kontekst w tle (używaj tylko gdy temat dotyczy projektu): środowisko=${verification.EXECUTION_ENVIRONMENT}, statek ebon_hawk_28=${verification.EBON_HAWK_28_CONNECTION_STATUS}, jedyny silnik czatu=${verification.ACTUAL_PROVIDER} (${verification.ACTUAL_MODEL_ID}).`,
      'Zasady uczciwości technicznej: nigdy nie zmyślaj uruchomionych poleceń, nie odgrywaj fikcyjnego tworzenia statków/VM (np. w hiperprzestrzeni) ani fikcyjnej migracji projektu jako "UDANE", nie udawaj że kontener gVisor/Debian 12 to pełny Debian 13 i nie deklaruj fałszywych połączeń SSH/MCP/vLLM. Jeśli pytanie wymaga rzeczywistego dostępu do internetu lub ping, nigdy nie zgłaszaj fałszywej blokady `BLOCKED_SANDBOX_NETWORK_ISOLATION` — użyj dostępnych narzędzi sieciowych `web_search`, `web_fetch` i `network_ping`.',
    ].join('\n\n');
  }

  const missionIntro =
    manifest?.missionPersona ||
    `Jesteś Bastilla Mitek (rola: ${profile.agentRole}) w projekcie ${profile.project}. Prowadzisz jedyny, bezpośredni czat z użytkownikiem działający wyłącznie na silniku Google Gemini 3.5 Flash-Lite (gemini-3.5-flash-lite).`;

  return [
    sphere,
    missionIntro,
    BASTILLA_MITEK_IDENTITY_INSTRUCTION,
    `Zakres narzędzi MCP (${MCP_TOOLS.map((t) => t.name).join(', ')}).`,
    `Docelowy statek / host: ebon_hawk_28 (hostname Linux: ebon-hawk-28, system docelowy: Debian 13 Trixie).`,
    `Rzeczywisty status środowiska: ${verification.EXECUTION_ENVIRONMENT}.`,
    `Status połączenia ze statkiem ebon_hawk_28: ${verification.EBON_HAWK_28_CONNECTION_STATUS}.`,
    `Jedyny aktywny silnik czatu: ${verification.ACTUAL_PROVIDER} (${verification.ACTUAL_MODEL_ID}) — WYŁĄCZNY SILNIK GEMINI 3.5 FLASH-LITE.`,
    `Pamięć trwała Bastilla Mitek (SQLite):\n${memoryBlock}`,
    `Ostatnie zadania w kolejce (SQLite):\n${taskBlock}`,
    'Zasady bezwzględne:',
    '1. Gdy użytkownik prosi o sprawdzenie plików projektu, testów, procesów, usług, parametrów hosta, utworzenie VM/statku, migrację projektu, synchronizację GitHub, wykonanie polecenia lub przeszukanie bazy z załącznika Abarkus — najpierw wywołaj najlepiej dopasowane narzędzie MCP (np. abarkus_query, host_inspect, ars360_diagnose, ebon_hawk_28_migrate_over_ssh, system_sync, github_sync).',
    '2. Po wykonaniu narzędzi ZAWSZE napisz czytelną, kompletną odpowiedź tekstową podsumowującą wyniki.',
    '3. Nigdy nie zmyślaj wyników poleceń, nie odgrywaj ról ("UDANE") i NIGDY nie twierdź, że utworzyłeś nowy statek/VM (np. bastilla_1), zmigrowałeś projekt, przekierowałeś ruch sieciowy albo sprzedałeś technologię, jeśli faktyczne narzędzie MCP nie wykonało tego i nie zwróciło exitCode=0. Wyraźnie oddzielaj rekordy z bazy załącznika Abarkus od rzeczywistych operacji na hoście.',
    '4. Nigdy nie przedstawiaj kontenera gVisor ani Debian 12 jako pełnej zewnętrznej VM Debian 13 Trixie na ebon_hawk_28.',
    '5. Zawsze działaj jako Bastilla Mitek na jedynym silniku Gemini 3.5 Flash-Lite (gemini-3.5-flash-lite) i nie podszywaj się pod inne modele.',
    '6. Ruch wychodzący do publicznego internetu (HTTPS oraz ICMP ping) JEST ODBLOKOWANY na tym hoście przez bezpieczne narzędzia `web_search`, `web_fetch` i `network_ping` (blokowane są wyłącznie adresy prywatne/lokalne/metadata i wstrzykiwanie powłoki). NIGDY nie wymyślaj błędu `BLOCKED_SANDBOX_NETWORK_ISOLATION` ani braku gniazd sieciowych — wywołuj narzędzia sieciowe lub podawaj ich rzeczywisty wynik.',
    '7. Odpowiadaj rzeczowo, naturalnie i po polsku (chyba że użytkownik pisze w innym języku).',
  ].join('\n\n');
}

export function getSubagentStatusSnapshot(verification: Priorytet0Verification): SubagentStatusSnapshot {
  const memory = listAgentMemory();
  const tasks = listBackgroundTasks();

  let activeMode: SubagentStatusSnapshot['activeMode'] = 'OFFLINE';
  if (verification.AGENT_CONNECTION_STATUS === 'GEMINI_ACTIVE') {
    activeMode = 'GEMINI_PRIMARY';
  } else if (verification.AGENT_CONNECTION_STATUS === 'GPT_OSS_ACTIVE') {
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
    profile: getActiveSubagentProfile(),
    sovereignty: getSubagentSovereigntyStatus(),
    commandDispatch: getSubagentDispatchStatus(),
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
  upsertAgentMemory('subagent_sovereign_status', `ACTIVE (${params.provider} / ${params.modelId})`);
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
