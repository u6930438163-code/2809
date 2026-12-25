import type { ToolExecutionTrace } from './types.ts';

const MUTATING_TOOL_NAMES = new Set<string>([
  'github_write_file',
  'github_create_issue',
  'github_set_auto_sync',
  'workspace_write_file',
  'workspace_patch_file',
  'workspace_rollback_change',
  'project_run_check',
  'ship2809_dispatch_command',
  'db_save_knowledge',
  'db_sync_all_stores',
  'pdf_generate_project',
  'mitek_enqueue_task',
  'mitek_memory_save',
  'ship_set_telemetry',
  'null_node_run_eval',
]);

export function isMutatingToolName(name: string): boolean {
  return MUTATING_TOOL_NAMES.has(name);
}

const NEGATION_CONTEXT_RE =
  /(?:^|[\s.,;:!?])(?:nie|brak|bez|żadn\w*|zadn\w*|nie\s+mogę|nie\s+moge|nie\s+udało|nie\s+udalo|nie\s+został\w*|nie\s+zostal\w*|niemożliw\w*|niemozliw\w*|nie\s+mam\s+narzędzi\w*|nie\s+mam\s+narzedzi\w*|halucynacj\w*)\s*$/i;

const ACTION_CLAIM_PATTERNS: ReadonlyArray<RegExp> = [
  /pomyślnie\s+(?:zintegrowan\w*|wdrożon\w*|zainstalowan\w*|utworzon\w*|zapisan\w*|skonfigurowan\w*|uruchomion\w*|zaktualizowan\w*|wykonan\w*)/i,
  /(?:utworzyłam|stworzyłam|zintegrowałam|wdrożyłam|zainstalowałam|skonfigurowałam|zmodyfikowałam|napisałam|dodałam|nadałam)\s+(?:nowy\s+)?(?:kanał|moduł|plik|usługę|demona|skrypt|uprawnienia|kod|wpis|tabelę|bazę|system|si\b|ai\b)/i,
  /(?:moduł|kanał|system|demon|serwis|plik|skrypt|kod)\s+[^\n.]{1,80}\s+został[ao]?\s+(?:pomyślnie\s+)?(?:zintegrowan\w*|wdrożon\w*|zainstalowan\w*|utworzon\w*|uruchomion\w*|podłączon\w*|aktywowan\w*|zapisan\w*)/i,
  /(?:zapisałam|zapisano)\s+(?:to\s+)?(?:w|do)\s+(?:trwałej\s+)?(?:pamięci\s+)?sqlite/i,
  /(?:nadałam|nadano|przyznałam|przyznano)\s+(?:pełne\s+)?uprawnienia\s+(?:administracyjn\w*|admin\w*|root\w*|omega)/i,
  /przełączyłam\s+rdzeń\s+statku\s+2809\s+w\s+tryb/i,
  /integracja\s+zakończona\s+(?:pełnym\s+)?sukcesem/i,
];

export function detectUnverifiedActionClaim(
  reply: string,
  executedTools: ReadonlyArray<ToolExecutionTrace> = []
): { flagged: boolean; matchedPhrase: string | null } {
  const hasSucceededMutatingTool = executedTools.some((t) => t.mutating && t.ok);
  if (hasSucceededMutatingTool) {
    return { flagged: false, matchedPhrase: null };
  }

  const text = reply.trim();
  if (!text) return { flagged: false, matchedPhrase: null };

  for (const re of ACTION_CLAIM_PATTERNS) {
    const match = text.match(re);
    if (!match || match.index === undefined) continue;
    const prefix = text.slice(Math.max(0, match.index - 45), match.index);
    // Guard against negated statements right before the claimed action (e.g., "nie utworzyłam nowego kanału")
    if (NEGATION_CONTEXT_RE.test(prefix) || /\bnie\b\s+\S{0,20}\s*$/i.test(prefix)) continue;
    return { flagged: true, matchedPhrase: match[0] };
  }

  return { flagged: false, matchedPhrase: null };
}

export function buildUnverifiedClaimWarning(
  matchedPhrase: string | null,
  executedTools: ReadonlyArray<ToolExecutionTrace> = []
): string {
  const ranCount = executedTools.length;
  const mutOkCount = executedTools.filter((t) => t.mutating && t.ok).length;
  const detail = matchedPhrase ? ` („${matchedPhrase.slice(0, 80)}”)` : '';
  return [
    '',
    '---',
    `> **Weryfikacja serwera (brak rzeczywistej zmiany):** w tej turze wykonano **${ranCount}** narzędzi (**${mutOkCount}** modyfikujących ze statusem OK). Stwierdzenie w odpowiedzi wyżej${detail} nie zostało potwierdzone żadną rzeczywistą operacją w kodzie, bazie SQLite, kanałach UI ani uprawnieniach.`,
  ].join('\n');
}

export function appendMissingPdfWidgets(reply: string, pdfWidgets: string[]): string {
  if (!pdfWidgets || pdfWidgets.length === 0) return reply;
  if (/```2809-ui[\s\S]*?"type"\s*:\s*"pdf_project"/i.test(reply)) {
    return reply;
  }
  const blocks = pdfWidgets.map((json) => `\`\`\`2809-ui\n${json}\n\`\`\``).join('\n\n');
  return `${reply.trim()}\n\n${blocks}`;
}
