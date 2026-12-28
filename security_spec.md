# SYSTEM 2810 · Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants & Master Source of Truth

1. **Identity & Email Verification Gate**: Every authenticated read/write requires `request.auth != null && request.auth.token.email_verified == true`.
2. **PII Split-Collection Isolation**: Operator PII (`email`) is stored strictly in `/users/{userId}/private/info` and is never placed in public documents. Both `/users/{userId}` and `/users/{userId}/private/{docId}` are readable only by `isOwner(userId)` or `isAdmin()`.
3. **Master Gate (Relational Sync)**: Every evidence record at `/ars360_sessions/{sessionId}/evidence/{entryId}` is subordinate to its parent `/ars360_sessions/{sessionId}` document. Read/write access fetches the parent via `get(...)` and verifies `parent.data.ownerId == request.auth.uid` (and `existsAfter(...)` on create for atomicity).
4. **Validation Synchronicity**: Every `maxLength`, `minLength`, `enum`, and `pattern` regex from `firebase-blueprint.json` is mirrored verbatim in `firestore.rules` and in client-side payload validators (`src/utils/firebaseValidators.ts`).
5. **Strict Server Timestamps & Immortal Fields**: `createdAt == request.time` on create; `updatedAt == request.time` on update; `ownerId`, `uid`, `sessionId`, `noteId`, and `createdAt` are immutable after create.
6. **Terminal State Locking**: Once an `Ars360OptimizationSession` reaches `status == 'archived'` or an `OperatorMissionNote` reaches `status == 'completed'`, non-admin updates are permanently rejected.
7. **Append-Only Evidence Ledger**: `/ars360_sessions/{sessionId}/evidence/{entryId}` forbids client `update` and `delete` (immutable audit chain).
8. **Single Channel Lock**: `OperatorMissionNote.channelId` is strictly constrained to `'chan_gpt_oss'`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)

| # | Attack Vector | Target Path | Malicious Payload / Context | Rule Pillar Defending |
|---|---|---|---|---|
| 1 | **Unauthenticated Write** | `/operator_notes/note_1` | `auth = null`, valid note body | Master Auth Gate (`isVerifiedSignedIn()`) |
| 2 | **Unverified Email Admin Spoof** | `/users/victim/private/info` | `email = 'mmitek515@gmail.com'`, `email_verified = false` | Verified Email Check inside `isAdmin()` |
| 3 | **Shadow / Ghost Field Injection** | `/operator_notes/note_2` | Valid fields + `"isAdmin": true` | `hasOnly([...])` on create & `affectedKeys().hasOnly(...)` on update |
| 4 | **Identity Spoofing (Foreign Owner)** | `/ars360_sessions/sess_1` | `auth.uid = 'u1'`, `ownerId = 'u2'` | `data.ownerId == request.auth.uid` |
| 5 | **Privilege Escalation (Self-Assigned Role)** | `/users/u1` | `role = 'admin'` on create | `data.role == 'operator'` |
| 6 | **ID Poisoning (1.5 KB Path ID)** | `/operator_notes/<1500-char-id>` | Invalid/oversized document ID | `isValidId(noteId)` (`size <= 128`, regex) |
| 7 | **Denial-of-Wallet Oversized String** | `/operator_notes/note_3` | `content` length `2001` (> 2000) | Mandatory `.size()` check |
| 8 | **Unbounded / Poisoned Tags Array** | `/operator_notes/note_4` | `tags` with 9 items or non-string `[123]` | Pillar 5 Total Array Guarding (`size <= 8` + `tags[0] is string`) |
| 9 | **Client Forged Timestamp** | `/operator_notes/note_5` | `createdAt = clientTimestamp != request.time` | Pillar 13 Temporal Integrity (`request.time`) |
| 10 | **Terminal State Mutation** | `/operator_notes/note_done` | Updating note whose `existing().status == 'completed'` | Terminal State Lock (`existing().status != 'completed'`) |
| 11 | **Orphaned / Cross-Tenant Evidence Write** | `/ars360_sessions/other_sess/evidence/ev_1` | Writing evidence under another user's session | Pillar 1 Master Gate `get()` + Pillar 7 `existsAfter()` |
| 12 | **PII Cross-User Read / Blanket List** | `/users/victim/private/info` & unscoped `list` on `/operator_notes` | Authenticated non-owner `u2` reading `u1`'s PII or listing all notes | Pillar 6 PII Isolation + Pillar 8 Secure List (`existing().ownerId == request.auth.uid`) |
