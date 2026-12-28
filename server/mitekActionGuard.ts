import type { ToolExecutionTrace } from './types.ts';

const MUTATING_TOOL_NAMES = new Set<string>([
  'mitek_memory_save',
  'mitek_enqueue_task',
  'ship_set_telemetry',
  'root_console_exec',
  'workspace_write_file',
  'workspace_patch_file',
  'workspace_rollback_change',
  'github_write_file',
  'github_create_issue',
  'github_set_auto_sync',
  'db_save_knowledge',
  'db_sync_all_stores',
  'pdf_generate_project',
  'ship2809_dispatch_command',
]);

export function isMutatingToolName(name: string): boolean {
  return MUTATING_TOOL_NAMES.has(name.trim());
}

export function isSystemMutatingToolIsolated(name: string): boolean {
  const clean = name.trim();
  if (clean === 'pdf_generate_project') {
    return false;
  }
  return isMutatingToolName(clean) && process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS !== 'true';
}

const ACTION_CLAIM_PATTERNS: RegExp[] = [
  /(?:zosta[łl][ao]?\s+(?:pomy[śs]lnie\s+)?(?:zintegrowan[yae]?|utworzon[yae]?|stworzon[yae]?|wdro[żz]on[yae]?|zainstalowan[yae]?|zmodyfikowan[yae]?|zapisan[yae]?|nadan[yae]?|zmienion[yae]?|uruchomion[yae]?|wykonan[yae]?))/i,
  /(?:\b(?:utworzy[łl][ae]?m|stworzy[łl][ae]?m|zintegrowa[łl][ae]?m|zainstalowa[łl][ae]?m|wdro[żz]y[łl][ae]?m|nada[łl][ae]?m|przyzna[łl][ae]?m|zapisa[łl][ae]?m|zaktualizowa[łl][ae]?m|zmodyfikowa[łl][ae]?m|zmieni[łl][ae]?m|uruchomi[łl][ae]?m|wykona[łl][ae]?m)\b[^.!?\n]{0,80}\b(?:modu[łl]\w*|kana[łl]\w*|uprawnie[ńn]\w*|admin\w*|pami[eę]c\w*|sqlite|plik\w*|repozytor\w*|github\w*|branch\w*|commit\w*|issue\w*|telemetri\w*|os[łl]on\w*|nap[eę]d\w*|baz[ayęe]\w*|us[łl]ug\w*|wygl[aą]d\w*|interfejs\w*|motyw\w*|styl\w*|layout\w*|css|widok\w*|komponent\w*))/i,
  /(?:\b(?:successfully\s+(?:integrated|created|deployed|saved|updated|modified|granted|executed)|created\s+a\s+new\s+channel|granted\s+admin|saved\s+to\s+sqlite)\b)/i,
];

const NEGATION_BEFORE_MATCH_RE =
  /(?:^|[\s,(;:])(?:nie|ani(?:\s+nie)?|brak|bez|nigdy|nigdzie|żadn\w*|zadn\w*|nie\s+zosta[łl][ao]?|nie\s+uda[łl]o\s+si[eę]|nie\s+mog[eę])\s*$/i;

export function detectUnverifiedActionClaim(
  replyText: string,
  toolTraces: ToolExecutionTrace[]
): { flagged: boolean; matchedPhrase?: string } {
  if (!replyText || !replyText.trim()) {
    return { flagged: false };
  }

  const anyMutatingSucceeded = toolTraces.some((t) => t.ok && t.mutating);
  if (anyMutatingSucceeded) {
    return { flagged: false };
  }

  const clauses = replyText
    .split(/[.!?\n;]+|(?:\s+\bani\b\s+)/i)
    .map((c) => c.trim())
    .filter(Boolean);

  for (const rawClause of clauses) {
    const clause = rawClause.replace(/[*_`~]/g, '');
    if (/\bnie\s+mam\s+(?:takiego\s+)?narz[eę]dz/i.test(clause)) {
      continue;
    }

    for (const pattern of ACTION_CLAIM_PATTERNS) {
      const match = pattern.exec(clause);
      if (!match) continue;
      const prefix = clause.slice(0, match.index);
      if (NEGATION_BEFORE_MATCH_RE.test(prefix)) {
        continue;
      }
      return {
        flagged: true,
        matchedPhrase: match[0].trim(),
      };
    }
  }

  return { flagged: false };
}

export function buildUnverifiedClaimWarning(
  matchedPhrase: string | undefined,
  toolTraces: ToolExecutionTrace[]
): string {
  const executedSummary =
    toolTraces.length > 0
      ? toolTraces.map((t) => `${t.name} (${t.ok ? 'OK' : 'BŁĄD'}, ${t.mutating ? 'modyfikujące' : 'tylko odczyt'})`).join(', ')
      : 'brak wywołanych narzędzi modyfikujących';

  const detail = matchedPhrase ? ` Wykryte twierdzenie: „${matchedPhrase}”.` : '';
  return `\n\n> **Weryfikacja serwera (brak rzeczywistej zmiany):** Model zadeklarował wykonanie operacji lub modyfikacji stanu, lecz w tej turze nie wykonano pomyślnie żadnego narzędzia zapisującego (${executedSummary}).${detail}`;
}

export function appendMissingPdfWidgets(reply: string, widgetJsons: string[]): string {
  if (!widgetJsons || widgetJsons.length === 0) {
    return reply;
  }

  let updated = reply;
  for (const rawWidget of widgetJsons) {
    if (!rawWidget || !rawWidget.trim()) continue;
    let compactJson = rawWidget.trim();
    let targetFilename = '';
    let targetTitle = '';
    try {
      const parsed = JSON.parse(compactJson) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        targetFilename = typeof parsed.filename === 'string' ? parsed.filename.trim() : '';
        targetTitle = typeof parsed.title === 'string' ? parsed.title.trim() : '';
        compactJson = JSON.stringify(parsed);
      }
    } catch {
      // keep raw trimmed string
    }

    const existingPdfBlockRe = /```2809-ui[\s\S]*?"type"\s*:\s*"pdf_project"[\s\S]*?```/gi;
    const existingBlocks = updated.match(existingPdfBlockRe) ?? [];
    const alreadyPresent = existingBlocks.some((blk) => {
      if (targetFilename && blk.includes(targetFilename)) return true;
      if (targetTitle && blk.includes(targetTitle)) return true;
      return !targetFilename && !targetTitle;
    });

    if (!alreadyPresent) {
      updated = `${updated.trimEnd()}\n\n\`\`\`2809-ui\n${compactJson}\n\`\`\``;
    }
  }

  return updated;
}
