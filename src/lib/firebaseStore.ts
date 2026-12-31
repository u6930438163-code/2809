import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  type CloudRecordCategory,
  type CloudRecordDraft,
  type CloudRecordStatus,
  FIREBASE_LIMITS,
  generateRecordId,
  isValidFirestoreId,
  sanitizePreferredSection,
  sanitizeUserDisplayName,
  validateCloudRecordDraft,
  type WorkspaceSection,
} from './firebaseSchema';

export interface CloudUserProfile {
  uid: string;
  displayName: string;
  role: 'operator';
  preferredSection: WorkspaceSection;
  createdAtIso: string | null;
  updatedAtIso: string | null;
}

export interface CloudRecordItem {
  id: string;
  ownerId: string;
  title: string;
  category: CloudRecordCategory;
  summary: string;
  status: CloudRecordStatus;
  tags: string[];
  sourceHost: string;
  createdAtIso: string | null;
  updatedAtIso: string | null;
  updatedAtMs: number;
}

function timestampToIso(value: unknown): { iso: string | null; ms: number } {
  if (value instanceof Timestamp) {
    return { iso: value.toDate().toISOString(), ms: value.toMillis() };
  }
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    const date = (value as { toDate: () => Date }).toDate();
    return { iso: date.toISOString(), ms: date.getTime() };
  }
  return { iso: null, ms: 0 };
}

export async function ensureUserDocuments(
  user: User,
  preferredSection: WorkspaceSection = 'chat'
): Promise<CloudUserProfile> {
  if (!isValidFirestoreId(user.uid)) {
    throw new Error('Nieprawidłowy identyfikator użytkownika Firebase.');
  }

  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const displayName = sanitizeUserDisplayName(user.displayName || user.email?.split('@')[0]);
  const safeSection = sanitizePreferredSection(preferredSection);

  let existingProfile: Record<string, unknown> | null = null;
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      existingProfile = snap.data();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  if (!existingProfile) {
    try {
      await setDoc(userRef, {
        uid: user.uid,
        displayName,
        role: 'operator',
        preferredSection: safeSection,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, userPath);
    }
  }

  if (user.email && FIREBASE_LIMITS.emailPattern.test(user.email)) {
    const privatePath = `users/${user.uid}/private/info`;
    const privateRef = doc(db, 'users', user.uid, 'private', 'info');
    let existingPrivate: Record<string, unknown> | null = null;
    try {
      const privateSnap = await getDoc(privateRef);
      if (privateSnap.exists()) {
        existingPrivate = privateSnap.data();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, privatePath);
    }

    const normalizedEmail = user.email.slice(0, FIREBASE_LIMITS.emailMax);
    if (!existingPrivate) {
      try {
        await setDoc(privateRef, {
          uid: user.uid,
          email: normalizedEmail,
          emailVerified: Boolean(user.emailVerified),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, privatePath);
      }
    } else if (
      existingPrivate.email !== normalizedEmail ||
      existingPrivate.emailVerified !== Boolean(user.emailVerified)
    ) {
      try {
        await updateDoc(privateRef, {
          email: normalizedEmail,
          emailVerified: Boolean(user.emailVerified),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, privatePath);
      }
    }
  }

  const created = timestampToIso(existingProfile?.createdAt);
  const updated = timestampToIso(existingProfile?.updatedAt);
  return {
    uid: user.uid,
    displayName:
      typeof existingProfile?.displayName === 'string'
        ? existingProfile.displayName
        : displayName,
    role: 'operator',
    preferredSection: sanitizePreferredSection(
      typeof existingProfile?.preferredSection === 'string'
        ? existingProfile.preferredSection
        : safeSection
    ),
    createdAtIso: created.iso,
    updatedAtIso: updated.iso,
  };
}

export async function updateUserPreferences(
  userId: string,
  patch: { displayName?: string; preferredSection?: WorkspaceSection }
): Promise<void> {
  if (!isValidFirestoreId(userId)) {
    throw new Error('Nieprawidłowy identyfikator użytkownika.');
  }
  const userPath = `users/${userId}`;
  const userRef = doc(db, 'users', userId);
  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (patch.displayName !== undefined) {
    updates.displayName = sanitizeUserDisplayName(patch.displayName);
  }
  if (patch.preferredSection !== undefined) {
    updates.preferredSection = sanitizePreferredSection(patch.preferredSection);
  }
  try {
    await updateDoc(userRef, updates);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }
}

export function subscribeToUserRecords(
  userId: string,
  onData: (records: CloudRecordItem[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  if (!isValidFirestoreId(userId)) {
    onError(new Error('Nieprawidłowy identyfikator użytkownika dla subskrypcji Firestore.'));
    return () => {};
  }

  const recordsPath = `users/${userId}/records`;
  const q = query(
    collection(db, 'users', userId, 'records'),
    where('ownerId', '==', userId),
    limit(50)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: CloudRecordItem[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        const created = timestampToIso(data.createdAt);
        const updated = timestampToIso(data.updatedAt);
        return {
          id: typeof data.id === 'string' ? data.id : docSnap.id,
          ownerId: typeof data.ownerId === 'string' ? data.ownerId : userId,
          title: typeof data.title === 'string' ? data.title : '(bez tytułu)',
          category: FIREBASE_LIMITS.allowedCategories.includes(data.category)
            ? data.category
            : 'system_note',
          summary: typeof data.summary === 'string' ? data.summary : '',
          status: data.status === 'archived' ? 'archived' : 'active',
          tags: Array.isArray(data.tags)
            ? data.tags.filter((t): t is string => typeof t === 'string').slice(0, FIREBASE_LIMITS.tagsMaxCount)
            : [],
          sourceHost: typeof data.sourceHost === 'string' ? data.sourceHost : 'system-2810',
          createdAtIso: created.iso,
          updatedAtIso: updated.iso,
          updatedAtMs: updated.ms || created.ms,
        };
      });
      items.sort((a, b) => b.updatedAtMs - a.updatedAtMs || b.id.localeCompare(a.id));
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, recordsPath);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createCloudRecord(
  user: User,
  draft: CloudRecordDraft
): Promise<string> {
  if (!isValidFirestoreId(user.uid)) {
    throw new Error('Nieprawidłowy identyfikator użytkownika.');
  }
  const validation = validateCloudRecordDraft(draft);
  if (!validation.ok) {
    throw new Error(validation.errors.join(' '));
  }

  await ensureUserDocuments(user);

  const recordId = generateRecordId('rec');
  const recordPath = `users/${user.uid}/records/${recordId}`;
  const recordRef = doc(db, 'users', user.uid, 'records', recordId);

  try {
    await setDoc(recordRef, {
      id: recordId,
      ownerId: user.uid,
      title: validation.sanitized.title,
      category: validation.sanitized.category,
      summary: validation.sanitized.summary,
      status: 'active',
      tags: validation.sanitized.tags,
      sourceHost: validation.sanitized.sourceHost,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return recordId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, recordPath);
  }
}

export async function updateCloudRecord(
  userId: string,
  recordId: string,
  draft: CloudRecordDraft
): Promise<void> {
  if (!isValidFirestoreId(userId) || !isValidFirestoreId(recordId)) {
    throw new Error('Nieprawidłowy identyfikator rekordu.');
  }
  const validation = validateCloudRecordDraft(draft);
  if (!validation.ok) {
    throw new Error(validation.errors.join(' '));
  }

  const recordPath = `users/${userId}/records/${recordId}`;
  const recordRef = doc(db, 'users', userId, 'records', recordId);
  try {
    await updateDoc(recordRef, {
      title: validation.sanitized.title,
      category: validation.sanitized.category,
      summary: validation.sanitized.summary,
      tags: validation.sanitized.tags,
      sourceHost: validation.sanitized.sourceHost,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, recordPath);
  }
}

export async function archiveCloudRecord(
  userId: string,
  recordId: string
): Promise<void> {
  if (!isValidFirestoreId(userId) || !isValidFirestoreId(recordId)) {
    throw new Error('Nieprawidłowy identyfikator rekordu.');
  }
  const recordPath = `users/${userId}/records/${recordId}`;
  const recordRef = doc(db, 'users', userId, 'records', recordId);
  try {
    await updateDoc(recordRef, {
      status: 'archived',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, recordPath);
  }
}

export async function deleteCloudRecord(
  userId: string,
  recordId: string
): Promise<void> {
  if (!isValidFirestoreId(userId) || !isValidFirestoreId(recordId)) {
    throw new Error('Nieprawidłowy identyfikator rekordu.');
  }
  const recordPath = `users/${userId}/records/${recordId}`;
  const recordRef = doc(db, 'users', userId, 'records', recordId);
  try {
    await deleteDoc(recordRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, recordPath);
  }
}
