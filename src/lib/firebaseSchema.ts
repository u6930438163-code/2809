import blueprint from '../../firebase-blueprint.json';
import type { ChatMessage, InfrastructureProfile, Priorytet0Verification } from './types';

export type WorkspaceSection =
  | 'chat'
  | 'ebon_hawk_28'
  | 'terminal'
  | 'ars360'
  | 'mcp'
  | 'verification'
  | 'firebase';

export type CloudRecordCategory =
  | 'chat_snapshot'
  | 'system_note'
  | 'ars_checkpoint'
  | 'mcp_backup';

export type CloudRecordStatus = 'active' | 'archived';

const userProfileProps = blueprint.entities.UserPublicProfile.properties;
const userPrivateProps = blueprint.entities.UserPrivateInfo.properties;
const cloudRecordProps = blueprint.entities.CloudRecord.properties;

export const FIREBASE_LIMITS = {
  idMin: cloudRecordProps.id.minLength ?? 1,
  idMax: cloudRecordProps.id.maxLength ?? 128,
  idPattern: new RegExp(cloudRecordProps.id.pattern ?? '^[a-zA-Z0-9_\\-]+$'),
  displayNameMin: userProfileProps.displayName.minLength ?? 1,
  displayNameMax: userProfileProps.displayName.maxLength ?? 80,
  emailMin: userPrivateProps.email.minLength ?? 3,
  emailMax: userPrivateProps.email.maxLength ?? 254,
  emailPattern: new RegExp(userPrivateProps.email.pattern ?? '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'),
  titleMin: cloudRecordProps.title.minLength ?? 1,
  titleMax: cloudRecordProps.title.maxLength ?? 120,
  summaryMin: cloudRecordProps.summary.minLength ?? 1,
  summaryMax: cloudRecordProps.summary.maxLength ?? 4000,
  sourceHostMin: cloudRecordProps.sourceHost.minLength ?? 1,
  sourceHostMax: cloudRecordProps.sourceHost.maxLength ?? 64,
  tagsMaxCount: 5,
  tagMin: 1,
  tagMax: 24,
  tagPattern: /^[a-zA-Z0-9_\-]+$/,
  allowedCategories: [...(cloudRecordProps.category.enum ?? [])] as CloudRecordCategory[],
  allowedStatuses: [...(cloudRecordProps.status.enum ?? [])] as CloudRecordStatus[],
  allowedSections: [...(userProfileProps.preferredSection.enum ?? [])] as WorkspaceSection[],
} as const;

export interface CloudRecordDraft {
  title: string;
  category: CloudRecordCategory;
  summary: string;
  tags: string[] | string;
  sourceHost: string;
}

export interface SanitizedCloudRecordDraft {
  title: string;
  category: CloudRecordCategory;
  summary: string;
  tags: string[];
  sourceHost: string;
}

export function isValidFirestoreId(id: string): boolean {
  return (
    typeof id === 'string' &&
    id.length >= FIREBASE_LIMITS.idMin &&
    id.length <= FIREBASE_LIMITS.idMax &&
    FIREBASE_LIMITS.idPattern.test(id)
  );
}

export function generateRecordId(prefix = 'rec'): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 16) || 'rec';
  const rand = Math.random().toString(36).slice(2, 8);
  return `${safePrefix}_${Date.now()}_${rand}`;
}

export function sanitizeTag(raw: string): string {
  return raw
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9_\-]/g, '')
    .slice(0, FIREBASE_LIMITS.tagMax);
}

export function parseTagsInput(raw: string | string[]): string[] {
  const parts = Array.isArray(raw) ? raw : raw.split(',');
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const cleaned = sanitizeTag(String(part ?? ''));
    if (cleaned.length >= FIREBASE_LIMITS.tagMin && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
      if (out.length >= FIREBASE_LIMITS.tagsMaxCount) break;
    }
  }
  return out;
}

export function validateCloudRecordDraft(
  draft: CloudRecordDraft
): { ok: true; sanitized: SanitizedCloudRecordDraft } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const title = (draft.title ?? '').trim().slice(0, FIREBASE_LIMITS.titleMax);
  const summary = (draft.summary ?? '').trim().slice(0, FIREBASE_LIMITS.summaryMax);
  const sourceHost =
    (draft.sourceHost ?? '').trim().slice(0, FIREBASE_LIMITS.sourceHostMax) || 'system-2810';
  const tags = parseTagsInput(draft.tags);

  if (title.length < FIREBASE_LIMITS.titleMin) {
    errors.push('Tytuł rekordu nie może być pusty.');
  }
  if (!FIREBASE_LIMITS.allowedCategories.includes(draft.category)) {
    errors.push('Nieprawidłowa kategoria rekordu.');
  }
  if (summary.length < FIREBASE_LIMITS.summaryMin) {
    errors.push('Treść podsumowania nie może być pusta.');
  }
  if (sourceHost.length < FIREBASE_LIMITS.sourceHostMin) {
    errors.push('Nazwa hosta źródłowego jest wymagana.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    sanitized: {
      title,
      category: draft.category,
      summary,
      tags,
      sourceHost,
    },
  };
}

export function sanitizeUserDisplayName(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim().slice(0, FIREBASE_LIMITS.displayNameMax);
  return trimmed.length >= FIREBASE_LIMITS.displayNameMin ? trimmed : 'Operator SYSTEM 2810';
}

export function sanitizePreferredSection(section: string | null | undefined): WorkspaceSection {
  if (section && FIREBASE_LIMITS.allowedSections.includes(section as WorkspaceSection)) {
    return section as WorkspaceSection;
  }
  return 'chat';
}

export function buildChatSnapshotSummary(messages: ChatMessage[]): string {
  if (messages.length === 0) {
    return 'Brak wiadomości w bieżącej sesji czatu Bastilla Mitek.';
  }
  const recent = messages.slice(-12);
  const lines = recent.map((m) => {
    const roleLabel = m.role === 'user' ? 'OPERATOR' : 'BASTILLA';
    const compact = m.content.replace(/\s+/g, ' ').trim().slice(0, 260);
    return `[${roleLabel}] ${compact}`;
  });
  const header = `Migawka sesji (${messages.length} wiadomości łącznie, ostatnie ${recent.length}):\n`;
  return (header + lines.join('\n')).slice(0, FIREBASE_LIMITS.summaryMax);
}

export function buildSystemCheckpointSummary(
  infra: InfrastructureProfile | null,
  verification: Priorytet0Verification | null
): string {
  const parts = [
    `Host: ${infra?.hostname || 'localhost'} (${infra?.environmentClass || 'UNKNOWN'})`,
    `OS: ${infra?.osName || 'nieznany'}`,
    `API: ${verification?.API_CONNECTION_STATUS || 'brak'} · Provider: ${verification?.ACTUAL_PROVIDER || 'brak'}`,
    `Model: ${verification?.ACTUAL_MODEL_ID || 'brak'} · Latencja: ${verification?.REAL_RESPONSE_LATENCY || 'brak'}`,
    `Most ebon_hawk_28: ${verification?.EBON_HAWK_28_CONNECTION_STATUS || 'brak'}`,
    `Zarejestrowano: ${new Date().toISOString()}`,
  ];
  return parts.join('\n').slice(0, FIREBASE_LIMITS.summaryMax);
}
