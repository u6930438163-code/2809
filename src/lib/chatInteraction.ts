import type { ChatMessage } from './types';
import { parseRelayObservation } from './commandCenterStatus';

export const QUICK_CHAT_PROMPTS = [
  { label: 'Stan systemu', text: 'Podaj aktualny stan systemu oraz wskaż dane, które pochodzą z rzeczywistych pomiarów.' },
  { label: 'Analiza repozytorium', text: 'Przeanalizuj bieżący stan repozytorium, testów i usterek bez modyfikowania plików.' },
  { label: 'Stan administracji', text: 'Sprawdź status konta bastilla-agent i lokalnego brokera root.' },
  { label: 'Diagnostyka ARS-360', text: 'Podaj aktualny odczyt ARS-360 i wskaż ograniczenia dostępnych pomiarów.' },
] as const;

export const FOLLOW_UP_PROMPTS = [
  { label: 'Rozwiń', text: 'Rozwiń ostatnią odpowiedź i podaj szczegółowe uzasadnienie.' },
  { label: 'Zweryfikuj', text: 'Zweryfikuj ostatnią odpowiedź na podstawie rzeczywistych dostępnych odczytów; wskaż niepotwierdzone informacje.' },
  { label: 'Podsumuj', text: 'Podsumuj ostatnią odpowiedź w punktach, oddzielając ustalenia od dalszych kroków.' },
] as const;

export type ReceiptState = 'ok' | 'blocked' | 'error' | 'unknown';
export function receiptState(exitCode: unknown): ReceiptState {
  if (typeof exitCode !== 'number' || !Number.isInteger(exitCode)) return 'unknown';
  if (exitCode === 0) return 'ok';
  if (exitCode === 126) return 'blocked';
  return 'error';
}
export function summarizeReceipts(details: ChatMessage['executionDetails']) {
  const values = Array.isArray(details) ? details : [];
  return values.reduce((totals, value) => {
    totals[receiptState(value?.exitCode)]++;
    return totals;
  }, { ok: 0, blocked: 0, error: 0, unknown: 0 });
}
export function appendSuggestion(current: string, suggestion: string): string {
  return current.trim() ? current.trimEnd() + '\n\n' + suggestion : suggestion;
}

export const QUICK_DIAGNOSTICS = [
  { id: 'mcp', label: 'MCP', path: '/api/mcp/status' },
  { id: 'relay', label: 'Most relay', path: '/api/relay/status?edge=0' },
] as const;
export type DiagnosticId = typeof QUICK_DIAGNOSTICS[number]['id'];
export type DiagnosticResult = { state: 'ok' | 'warning' | 'unknown'; text: string };
export function describeDiagnostic(id: DiagnosticId, input: unknown, now = Date.now()): DiagnosticResult {
  const invalid = {state:'unknown', text:'Nie rozpoznano odpowiedzi serwera.'} as const;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return invalid;
  const r = input as Record<string, unknown>;
  if (id === 'relay') {
    const relay = parseRelayObservation(r, now);
    if (!relay) return invalid;
    if (relay.online) return {state:'ok',text:'Lokalny relay raportuje świeże potwierdzenie kontaktu. Nie jest to test odpowiedzi modelu.'};
    return {state:'warning',text:relay.configured ? 'Brak świeżego potwierdzenia połączenia relay.' + (relay.lastErrorCode ? ' ' + relay.lastErrorCode : '') : 'Relay nie jest skonfigurowany.'};
  }
  if (typeof r.enabled !== 'boolean') return invalid;
  if (!r.enabled) return {state:'warning',text:'MCP jest wyłączony.'};
  const count = Number.isSafeInteger(r.toolsCount) && (r.toolsCount as number)>=0 ? r.toolsCount : 'nieznana liczba';
  return {state:'ok',text:`Backend zgłasza aktywny MCP; liczba narzędzi: ${count}. Nie potwierdza to zdalnej sesji ani inferencji.`};
}

/** An admin receipt is only a plan. The button prepares an exact draft, never grants or sends. */
export function adminPlanDraft(detail:{tool?:unknown;output?:unknown;exitCode?:unknown}):string|null {
  if(detail.tool!=='plus_admin_plan'||detail.exitCode!==0||typeof detail.output!=='string')return null;
  try {
    const r=JSON.parse(detail.output);
    if(r?.ok!==true||r.executed!==false||r.ownerApprovalRequired!==true||!['DRY_RUN_PLANNED','DRY_RUN_SIMULATED'].includes(r.code)||typeof r.requestId!=='string'||!/^[a-f0-9]{32}$/.test(r.requestId))return null;
    return 'Wykonaj zatwierdzoną operację root '+r.requestId;
  }catch{return null;}
}
