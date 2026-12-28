import crypto from 'node:crypto';
import type { RootCommandReport, ToolExecutionTrace } from './types.ts';

export type CommandExecutionMode = 'auto' | 'gpt_oss_20b';
export type CommandSurface = 'chat' | 'computer' | 'root_console';

export interface ParsedGptOssDirective {
  isExplicitAiPrefix: boolean;
  isEmptyDirective: boolean;
  forceGptOss: boolean;
  cleanedCommand: string;
  routeReason:
    | 'explicit_ai_prefix'
    | 'explicit_command_mode'
    | 'natural_ai_project_command'
    | 'deterministic_or_chat';
}

const EXPLICIT_PREFIX_RE = /^\/?(?:ai|gpt-oss|gpt20b|gpt|cmd|exec)(?:\s+([\s\S]*))?$/i;

// Natural-language AI Studio workspace/project commands that deterministic CLI handlers shouldn't truncate
const NATURAL_PROJECT_AI_COMMAND_RE =
  /^(?:przeczytaj|odczytaj|edytuj|zmie[nń]|zmodyfikuj|utw[oó]rz|stw[oó]rz|napisz|zrefaktoryzuj|napraw|przeanalizuj|sprawd[zź]|uruchom|zbuduj|wykonaj|zdebuguj|audytuj|por[oó]wnaj)\s+(?:plik|pliki|kod|projekt|testy|typecheck|build|kompilacj|modu[łl]|repozytorium|katalog|server\/|src\/|scripts\/)/i;

export function parseGptOssCommandDirective(
  rawText: string,
  mode: CommandExecutionMode = 'auto'
): ParsedGptOssDirective {
  const trimmed = rawText.trim();
  const prefixMatch = trimmed.match(EXPLICIT_PREFIX_RE);

  if (prefixMatch) {
    // Require slash prefix OR multi-token command OR explicit gpt-oss/gpt20b/ai keyword
    const firstWord = trimmed.split(/\s+/)[0].toLowerCase();
    const isSlash = firstWord.startsWith('/');
    const hasArg = Boolean(prefixMatch[1]?.trim());
    const explicitWord =
      isSlash ||
      firstWord === 'gpt-oss' ||
      firstWord === 'gpt20b' ||
      (firstWord === 'ai' && hasArg) ||
      (firstWord === 'gpt' && hasArg);

    if (explicitWord) {
      const cleaned = (prefixMatch[1] ?? '').trim();
      return {
        isExplicitAiPrefix: true,
        isEmptyDirective: cleaned.length === 0,
        forceGptOss: cleaned.length > 0,
        cleanedCommand: cleaned,
        routeReason: 'explicit_ai_prefix',
      };
    }
  }

  if (mode === 'gpt_oss_20b') {
    return {
      isExplicitAiPrefix: false,
      isEmptyDirective: trimmed.length === 0,
      forceGptOss: trimmed.length > 0,
      cleanedCommand: trimmed,
      routeReason: 'explicit_command_mode',
    };
  }

  if (NATURAL_PROJECT_AI_COMMAND_RE.test(trimmed)) {
    return {
      isExplicitAiPrefix: false,
      isEmptyDirective: false,
      forceGptOss: true,
      cleanedCommand: trimmed,
      routeReason: 'natural_ai_project_command',
    };
  }

  return {
    isExplicitAiPrefix: false,
    isEmptyDirective: false,
    forceGptOss: false,
    cleanedCommand: trimmed,
    routeReason: 'deterministic_or_chat',
  };
}

export function buildGptOssCommandSystemNotice(
  commandText: string,
  surface: CommandSurface = 'chat'
): string {
  const surfaceLabel =
    surface === 'root_console'
      ? 'Konsola /root Debian 13 (Trixie) Bastilla_OS'
      : surface === 'computer'
        ? 'Komputer Pokładowy 2809 (Procesor Poleceń)'
        : 'Mostek i Czat AI Studio';

  return [
    `[TRYB PRZETWARZANIA POLECEŃ GPT-OSS 20B · ${surfaceLabel}]`,
    `Otrzymałeś polecenie systemowo-projektowe do wykonania w środowisku AI Studio: „${commandText.slice(0, 300)}”.`,
    'Zasady wykonania polecenia:',
    '1. Wywołuj realne narzędzia z zestawu 36 narzędzi zamiast zgadywać lub opisywać hipotetyczne działania:',
    '   - Pliki i kod projektu AI Studio: `workspace_list_files`, `workspace_search_code`, `workspace_read_file`, `workspace_write_file`, `workspace_patch_file`, `workspace_rollback_change`.',
    '   - Kontrole jakości projektu: `project_run_check` (`status`, `typecheck`, `test`, `build`).',
    '   - Konsola /root Debian 13 (Trixie) i VM: `root_console_exec`.',
    '   - Podsystemy Statku 2809 i pamięć: `ship2809_dispatch_command`, `ship_set_telemetry`, `null_node_run_eval`, `mitek_memory_save`, `mitek_memory_list`, `mitek_enqueue_task`.',
    '   - GitHub, Bazy Danych, Sieć, Cloudflare/MCP, PDF: `github_*`, `db_*`, `internet_*`, `cloudflare_and_mcp_status`, `pdf_generate_project`.',
    '2. Jeśli zadanie wymaga odczytu lub edycji pliku, najpierw go odczytaj (`workspace_read_file`), potem zmodyfikuj (`workspace_patch_file`/`workspace_write_file`), a na końcu zweryfikuj (`project_run_check`).',
    '3. Zwróć zwięzły, konkretny raport z faktycznych wyników wywołanych narzędzi. Jeśli narzędzie zwróciło błąd, podaj go wprost.',
  ].join('\n');
}

export function buildEmptyAiDirectiveHelp(status: {
  modelId: string;
  baseUrl: string;
  status: string;
  toolsCount: number;
}): string {
  return [
    '### Procesor Poleceń GPT-OSS 20B (AI Studio · SI Statku 2809)',
    `- **Model:** \`${status.modelId}\` (${status.baseUrl}) · **Status vLLM:** \`${status.status}\``,
    `- **Podpięte narzędzia wykonawcze:** **${status.toolsCount}** narzędzi AI Studio (pliki projektu R/W/Patch/Rollback, \`project_run_check\`, \`root_console_exec\`, \`ship2809_dispatch_command\`, \`ship_set_telemetry\`, \`null_node_run_eval\`, SQLite \`mitek_*\`/\`db_*\`, GitHub \`github_*\`, \`internet_*\`, \`pdf_generate_project\`).`,
    '',
    '**Przykłady użycia komendy `/ai`:**',
    '- `/ai sprawdź strukturę katalogu server i uruchom typecheck`',
    '- `/ai przeczytaj server/mitekLlm.ts i streść limity bezpieczeństwa`',
    '- `/ai ustaw osłony na 92% i uruchom diagnostykę null-node`',
    '- `/ai wykonaj w /root audyt aead i podsumuj stan usług`',
    '- `/ai wygeneruj wielostronicowy projekt pdf architektury AI Studio`',
  ].join('\n');
}

export function buildRootReportFromGptOssResult(params: {
  command: string;
  reply: string;
  modelId: string;
  latencyMs: number;
  toolTraces: ToolExecutionTrace[];
  cwd?: string;
}): RootCommandReport {
  const now = new Date().toISOString();
  const actions =
    params.toolTraces.length > 0
      ? params.toolTraces.map((trace, idx) => ({
          step: `GPT_OSS_${idx + 1}_${trace.name.toUpperCase()}`,
          target: trace.name,
          detail: `${trace.summary} (${trace.durationMs} ms${trace.mutating ? ', zapis/mutacja' : ', odczyt'})`,
          status: (trace.ok ? 'VERIFIED' : 'BLOCKED') as 'VERIFIED' | 'BLOCKED',
          durationMs: trace.durationMs,
        }))
      : [
          {
            step: 'GPT_OSS_20B_SYNTHESIS',
            target: params.modelId,
            detail: `Model ${params.modelId} przetworzył dyrektywę bez dodatkowych wywołań narzędziowych.`,
            status: 'DONE' as const,
            durationMs: params.latencyMs,
          },
        ];

  const subsystems = Array.from(
    new Set([
      'gpt-oss-20b',
      ...params.toolTraces.map((t) => {
        if (t.name.startsWith('workspace_') || t.name === 'project_run_check') return 'aistudio-workspace';
        if (t.name === 'root_console_exec') return 'debian13-root';
        if (t.name.startsWith('github_')) return 'github-sync';
        if (t.name.startsWith('db_') || t.name.startsWith('mitek_')) return 'sqlite-wal';
        return 'ship2809-core';
      }),
    ])
  );

  const anyFailed = params.toolTraces.some((t) => !t.ok);
  const stdoutLines = [
    `[GPT-OSS 20B · ${params.modelId}] Przetworzono polecenie (${params.latencyMs} ms, narzędzia: ${params.toolTraces.length})`,
    ...params.toolTraces.map(
      (t, i) => `  [${i + 1}] ${t.ok ? 'OK' : 'BŁĄD'} ${t.name} (${t.durationMs} ms) -> ${t.summary}`
    ),
    '',
    params.reply,
  ];

  return {
    reportId: `gpt-${crypto.randomBytes(4).toString('hex')}`,
    command: params.command,
    normalizedCommand: params.command.trim(),
    cwd: params.cwd ?? '/root',
    subagent: 'BASTILLA-OS-ORBITAL-CORE',
    executedAt: now,
    classification: 'AI_SUBAGENT',
    exitCode: anyFailed && params.toolTraces.every((t) => !t.ok) ? 1 : 0,
    durationMs: params.latencyMs,
    summary: `GPT-OSS 20B (${params.modelId}) wykonał polecenie z użyciem ${params.toolTraces.length} narzędzi AI Studio.`,
    actions,
    affectedSubsystems: subsystems,
    artifactsGenerated: [],
    stdout: stdoutLines.join('\n'),
  };
}
