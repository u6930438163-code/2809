/**
 * Blueprint-Synchronized Firestore Payload Validators (Validation Synchronicity)
 *
 * Every maxLength, minLength, enum, and regex pattern below mirrors
 * firebase-blueprint.json and firestore.rules verbatim.
 */

export const BLUEPRINT_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  ID_MIN: 1,
  ID_MAX: 128,
  HEX_PATTERN: /^[a-f0-9]+$/,
  HEX_MIN: 16,
  HEX_MAX: 128,
  CALLSIGN_PATTERN: /^[A-Za-z0-9_\- ]+$/,
  CALLSIGN_MIN: 2,
  CALLSIGN_MAX: 32,
  DISPLAY_NAME_MIN: 1,
  DISPLAY_NAME_MAX: 80,
  EMAIL_PATTERN: /^[^@\s]+@[^@\s]+\.[^@\s]+$/,
  EMAIL_MIN: 3,
  EMAIL_MAX: 254,
  SCOPE_NAME_MIN: 1,
  SCOPE_NAME_MAX: 160,
  EVENT_TYPE_MIN: 1,
  EVENT_TYPE_MAX: 64,
  SUMMARY_MIN: 1,
  SUMMARY_MAX: 500,
  NOTE_TITLE_MIN: 1,
  NOTE_TITLE_MAX: 120,
  NOTE_CONTENT_MIN: 1,
  NOTE_CONTENT_MAX: 2000,
  TAGS_MAX_COUNT: 8,
  TAG_MIN: 1,
  TAG_MAX: 32,
  ADAPTER_IDS: [
    'relational_join_0d',
    'deterministic_lru_cache',
    'symbolic_descriptor_adaptive',
    'adaptive_batch_pipeline',
  ] as const,
  GENERALIZATION_CLASSES: ['UNIVERSAL_WIN', 'CONDITIONAL_WIN', 'REJECTED'] as const,
  PROVENANCE_LABELS: ['MEASURED', 'HISTORICAL', 'MODEL', 'PLAN'] as const,
  SESSION_STATUSES: ['active', 'archived'] as const,
  NOTE_STATUSES: ['open', 'completed'] as const,
  LOCKED_CHANNEL_ID: 'chan_gpt_oss' as const,
  ALLOWED_CHANNEL_IDS: ['chan_gpt_oss', 'chan_bastilla_mitek'] as const,
} as const;

export function isValidFirestoreId(id: string): boolean {
  return (
    typeof id === 'string' &&
    id.length >= BLUEPRINT_LIMITS.ID_MIN &&
    id.length <= BLUEPRINT_LIMITS.ID_MAX &&
    BLUEPRINT_LIMITS.ID_PATTERN.test(id)
  );
}

export function sanitizeFirestoreId(raw: string, fallbackPrefix = 'doc'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, BLUEPRINT_LIMITS.ID_MAX);
  return cleaned.length >= 1 ? cleaned : `${fallbackPrefix}_${Date.now()}`;
}

export function sanitizeCallsign(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_\- ]/g, '').trim().slice(0, BLUEPRINT_LIMITS.CALLSIGN_MAX);
  return cleaned.length >= BLUEPRINT_LIMITS.CALLSIGN_MIN ? cleaned : 'CMD-2809';
}

export function sanitizeDisplayName(raw: string): string {
  const cleaned = raw.trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  return cleaned.length >= BLUEPRINT_LIMITS.DISPLAY_NAME_MIN ? cleaned : 'Operator 2809';
}

export function sanitizeNoteTags(rawTags: readonly string[]): string[] {
  const out: string[] = [];
  for (const t of rawTags) {
    const clean = t.trim().slice(0, BLUEPRINT_LIMITS.TAG_MAX);
    if (clean.length >= BLUEPRINT_LIMITS.TAG_MIN && !out.includes(clean)) {
      out.push(clean);
    }
    if (out.length >= BLUEPRINT_LIMITS.TAGS_MAX_COUNT) break;
  }
  return out;
}

export interface ValidationResult {
  ok: boolean;
  reason?: string;
}

export function validateOperatorNotePayload(payload: {
  noteId: string;
  ownerId: string;
  channelId: string;
  title: string;
  content: string;
  tags: unknown;
  status: string;
}): ValidationResult {
  if (!isValidFirestoreId(payload.noteId)) return { ok: false, reason: 'Invalid noteId format or length' };
  if (!isValidFirestoreId(payload.ownerId)) return { ok: false, reason: 'Invalid ownerId format' };
  if (!BLUEPRINT_LIMITS.ALLOWED_CHANNEL_IDS.includes(payload.channelId as 'chan_gpt_oss' | 'chan_bastilla_mitek')) {
    return { ok: false, reason: 'channelId must be chan_gpt_oss or chan_bastilla_mitek' };
  }
  if (
    typeof payload.title !== 'string' ||
    payload.title.length < BLUEPRINT_LIMITS.NOTE_TITLE_MIN ||
    payload.title.length > BLUEPRINT_LIMITS.NOTE_TITLE_MAX
  ) {
    return { ok: false, reason: `title length must be ${BLUEPRINT_LIMITS.NOTE_TITLE_MIN}..${BLUEPRINT_LIMITS.NOTE_TITLE_MAX}` };
  }
  if (
    typeof payload.content !== 'string' ||
    payload.content.length < BLUEPRINT_LIMITS.NOTE_CONTENT_MIN ||
    payload.content.length > BLUEPRINT_LIMITS.NOTE_CONTENT_MAX
  ) {
    return { ok: false, reason: `content length must be ${BLUEPRINT_LIMITS.NOTE_CONTENT_MIN}..${BLUEPRINT_LIMITS.NOTE_CONTENT_MAX}` };
  }
  if (!Array.isArray(payload.tags) || payload.tags.length > BLUEPRINT_LIMITS.TAGS_MAX_COUNT) {
    return { ok: false, reason: `tags must be an array of at most ${BLUEPRINT_LIMITS.TAGS_MAX_COUNT} items` };
  }
  for (const tag of payload.tags) {
    if (typeof tag !== 'string' || tag.length < BLUEPRINT_LIMITS.TAG_MIN || tag.length > BLUEPRINT_LIMITS.TAG_MAX) {
      return { ok: false, reason: `each tag must be a string of ${BLUEPRINT_LIMITS.TAG_MIN}..${BLUEPRINT_LIMITS.TAG_MAX} chars` };
    }
  }
  if (!BLUEPRINT_LIMITS.NOTE_STATUSES.includes(payload.status as 'open' | 'completed')) {
    return { ok: false, reason: 'Invalid note status' };
  }
  return { ok: true };
}

export function validateArs360SessionPayload(payload: {
  sessionId: string;
  ownerId: string;
  scopeName: string;
  scopeVersion: number;
  closed: boolean;
  adapterId: string;
  speedup: number;
  improvementPct: number;
  generalizationClass: string;
  rollbackReady: boolean;
  ledgerEntriesCount: number;
  ledgerVerified: boolean;
  status: string;
}): ValidationResult {
  if (!isValidFirestoreId(payload.sessionId)) return { ok: false, reason: 'Invalid sessionId' };
  if (!isValidFirestoreId(payload.ownerId)) return { ok: false, reason: 'Invalid ownerId' };
  if (
    typeof payload.scopeName !== 'string' ||
    payload.scopeName.length < BLUEPRINT_LIMITS.SCOPE_NAME_MIN ||
    payload.scopeName.length > BLUEPRINT_LIMITS.SCOPE_NAME_MAX
  ) {
    return { ok: false, reason: 'Invalid scopeName length' };
  }
  if (!Number.isInteger(payload.scopeVersion) || payload.scopeVersion < 1 || payload.scopeVersion > 10000) {
    return { ok: false, reason: 'Invalid scopeVersion' };
  }
  if (!BLUEPRINT_LIMITS.ADAPTER_IDS.includes(payload.adapterId as (typeof BLUEPRINT_LIMITS.ADAPTER_IDS)[number])) {
    return { ok: false, reason: 'Invalid adapterId' };
  }
  if (!Number.isFinite(payload.speedup) || payload.speedup < 0 || payload.speedup > 1000000) {
    return { ok: false, reason: 'Invalid speedup' };
  }
  if (!Number.isFinite(payload.improvementPct) || payload.improvementPct < -1000 || payload.improvementPct > 100) {
    return { ok: false, reason: 'Invalid improvementPct' };
  }
  if (
    !BLUEPRINT_LIMITS.GENERALIZATION_CLASSES.includes(
      payload.generalizationClass as (typeof BLUEPRINT_LIMITS.GENERALIZATION_CLASSES)[number]
    )
  ) {
    return { ok: false, reason: 'Invalid generalizationClass' };
  }
  if (!BLUEPRINT_LIMITS.SESSION_STATUSES.includes(payload.status as 'active' | 'archived')) {
    return { ok: false, reason: 'Invalid status' };
  }
  return { ok: true };
}
