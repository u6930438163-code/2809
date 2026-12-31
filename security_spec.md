# SYSTEM 2810 — Firestore Security Specification & Red Team Audit

## 1. Data Invariants & Master Source of Truth
1. **Operator Identity (`users/{userId}`)**:
   - Every user profile document is strictly keyed by `request.auth.uid` (`uid == userId == request.auth.uid`).
   - Client creations may only assign `role: "operator"`. Elevated admin status is strictly derived from `/admins/{uid}` (client write forbidden) or the verified bootstrapped operator email (`request.auth.token.email == 'mmitek515@gmail.com' && request.auth.token.email_verified == true`).
2. **PII Isolation (`users/{userId}/private/info`)**:
   - `email` and verification flags never exist in `users/{userId}`.
   - Only `docId == 'info'` is permitted, requires parent `exists(/databases/$(database)/documents/users/$(userId))`, and `get` / `write` are restricted to `isOwner(userId) || isAdmin()`. `list` is explicitly `false`.
3. **Cloud Sync Records (`users/{userId}/records/{recordId}`)**:
   - Every record belongs strictly to `userId` (`ownerId == userId == request.auth.uid`, `id == recordId`).
   - Requires parent user profile existence (`Master Gate`) on `create` and `update`.
   - New records must start with `status == 'active'` and exact `request.time` server timestamps (`createdAt`, `updatedAt`).
   - Updates are partitioned by action (`edit` vs `archive`), enforce immutable `id`, `ownerId`, and `createdAt`, and enforce **Terminal State Locking** once `status == 'archived'` (non-admins cannot unarchive or mutate archived records).
   - `tags` is strictly bounded to `<= 5` items, each `1..24` chars matching `^[a-zA-Z0-9_\-]+$`, with all indices `0..4` type- and regex-validated.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow/Ghost Field on User Create**: `{ uid, displayName, role: "operator", preferredSection: "chat", isVerified: true, createdAt, updatedAt }` -> Rejected by `hasOnly(...)`.
2. **Self-Assigned Admin Role**: `{ uid, displayName, role: "admin", preferredSection: "chat", createdAt, updatedAt }` -> Rejected by `role in ['operator']`.
3. **Cross-Owner Impersonation**: Creating `/users/victim/records/rec1` with `ownerId: "attacker"` or authenticated as `"attacker"` -> Rejected by `isOwner(userId)` & `data.ownerId == userId`.
4. **Orphaned Subcollection Write**: Creating `/users/{uid}/records/rec1` before `/users/{uid}` exists -> Rejected by `exists(/databases/$(database)/documents/users/$(userId))`.
5. **Poisoned Path ID**: Writing `/users/{uid}/records/invalid..id!$` or >128 chars -> Rejected by `isValidId(recordId)`.
6. **Fake Client Timestamp**: Sending historical or future `createdAt`/`updatedAt` instead of `serverTimestamp()` -> Rejected by `== request.time`.
7. **Immutable Field Tampering**: Updating `createdAt` or `ownerId` on an existing `CloudRecord` -> Rejected by `incoming().ownerId == existing().ownerId` and `affectedKeys().hasOnly(...)`.
8. **Terminal State Bypass**: Editing `summary` or reverting `status: 'active'` after `existing().status == 'archived'` -> Rejected by `existing().status != 'archived'`.
9. **Value Poisoning / Oversight**: Updating whitelisted `summary` with a boolean or >4000-char string -> Rejected by `isValidCloudRecord(...)`.
10. **Array Overflow / Type Poisoning**: Sending 6 tags or `tags: ["ok", 123]` -> Rejected by `isValidTagsList(tags)`.
11. **PII Leak Attempt**: Reading `/users/{otherUid}/private/info` as a non-owner authenticated user -> Rejected by `isOwner(userId) || isAdmin()`.
12. **Unverified Email / Spoofed Admin Claim**: Writing with `email_verified: false` or forging `admins/{uid}` write -> Rejected by `isVerifiedUser()` and `match /admins/{userId} { allow write: if false; }`.

## 3. Red Team Audit Verdict & Rule Verification
- **Shadow Update Test**: PASS (`hasAll` + `hasOnly` in every validation helper + `affectedKeys().hasOnly(...)` in every update branch).
- **Email Spoofing Test**: PASS (`email_verified == true` verified in both `isVerifiedUser()` and `isAdmin()`).
- **PII Blanket Test**: PASS (`users/{userId}/private/info` isolated from `users/{userId}`, `allow list: if false`, `allow get: if isOwner(userId) || isAdmin()`).
- **Query Trust Test**: PASS (`allow list` on `records` explicitly checks `isOwner(userId) && resource.data.ownerId == request.auth.uid`).
- **Update-Gap & Denial-of-Wallet Test**: PASS (Evaluation order: Auth -> `isValidId` & `isValid[Entity]` -> `exists` parent lookup; `isValid[Entity]` wraps every update block).
