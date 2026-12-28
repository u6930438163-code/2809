import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import {
  auth,
  db,
  FIREBASE_RUNTIME_META,
  formatFirestoreQuotaNotice,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testConnection,
  type FirestoreConnectionState,
} from '../firebase';
import {
  BLUEPRINT_LIMITS,
  sanitizeCallsign,
  sanitizeDisplayName,
  sanitizeFirestoreId,
  sanitizeNoteTags,
  validateArs360SessionPayload,
  validateOperatorNotePayload,
} from '../utils/firebaseValidators';
import type {
  EvaluationSphereReport,
  OptimizationTrialReport,
} from '../core/ars360-self-optimization';

export interface CloudArs360Session {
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
  status: 'active' | 'archived';
  updatedAt?: Timestamp | null;
}

export interface CloudOperatorNote {
  noteId: string;
  ownerId: string;
  channelId: 'chan_gpt_oss' | 'chan_bastilla_mitek';
  title: string;
  content: string;
  tags: string[];
  status: 'open' | 'completed';
  updatedAt?: Timestamp | null;
}

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  connectionState: FirestoreConnectionState;
  projectId: string;
  firestoreDatabaseId: string;
  sessions: CloudArs360Session[];
  notes: CloudOperatorNote[];
  syncBusy: boolean;
  lastSyncMessage: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutOperator: () => Promise<void>;
  refreshSessions: () => Promise<void>;
  saveArs360SessionToCloud: (
    sphere: EvaluationSphereReport,
    trial: OptimizationTrialReport
  ) => Promise<string | null>;
  archiveArs360Session: (sessionId: string) => Promise<void>;
  deleteArs360Session: (sessionId: string) => Promise<void>;
  createOperatorNote: (title: string, content: string, tags: string[], channelId?: 'chan_gpt_oss' | 'chan_bastilla_mitek') => Promise<void>;
  completeOperatorNote: (noteId: string) => Promise<void>;
  deleteOperatorNote: (noteId: string) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<FirestoreConnectionState>('checking');

  const [sessions, setSessions] = useState<CloudArs360Session[]>([]);
  const [notes, setNotes] = useState<CloudOperatorNote[]>([]);
  const [syncBusy, setSyncBusy] = useState(false);
  const [lastSyncMessage, setLastSyncMessage] = useState<string | null>(null);

  const syncedUidRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    void testConnection().then((state) => {
      if (active) setConnectionState(state);
    });
    return () => {
      active = false;
    };
  }, []);

  // Ensure public profile (/users/{uid}) & PII split doc (/users/{uid}/private/info) exist once per login
  const syncOperatorProfile = useCallback(async (u: User) => {
    if (!u.emailVerified || syncedUidRef.current === u.uid) return;
    syncedUidRef.current = u.uid;
    const publicPath = `users/${u.uid}`;
    const privatePath = `users/${u.uid}/private/info`;
    try {
      const publicRef = doc(db, 'users', u.uid);
      const snap = await getDoc(publicRef);
      const displayName = sanitizeDisplayName(u.displayName || u.email?.split('@')[0] || 'Operator 2809');
      const callsign = sanitizeCallsign(`OP-${u.uid.slice(0, 6).toUpperCase()}`);
      if (!snap.exists()) {
        await setDoc(publicRef, {
          uid: u.uid,
          displayName,
          callsign,
          role: 'operator',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      if (u.email && BLUEPRINT_LIMITS.EMAIL_PATTERN.test(u.email)) {
        const privRef = doc(db, 'users', u.uid, 'private', 'info');
        const privSnap = await getDoc(privRef);
        if (!privSnap.exists()) {
          await setDoc(privRef, {
            uid: u.uid,
            email: u.email.slice(0, BLUEPRINT_LIMITS.EMAIL_MAX),
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (err) {
      const quotaMsg = formatFirestoreQuotaNotice(err);
      if (quotaMsg) {
        setAuthError(quotaMsg);
        return;
      }
      handleFirestoreError(err, OperationType.WRITE, `${publicPath} | ${privatePath}`);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        syncedUidRef.current = null;
        setSessions([]);
        setNotes([]);
      } else {
        void syncOperatorProfile(nextUser).catch((err) => {
          setAuthError(err instanceof Error ? err.message : 'Błąd synchronizacji profilu Firebase.');
        });
      }
    });
    return unsub;
  }, [syncOperatorProfile]);

  const uid = user?.uid ?? null;
  const emailVerified = Boolean(user?.emailVerified);

  // One-time bounded read of user's ARS-360 sessions on auth ready
  const refreshSessions = useCallback(async () => {
    if (!authReady || !uid || !emailVerified) return;
    const path = 'ars360_sessions';
    try {
      const q = query(
        collection(db, path),
        where('ownerId', '==', uid),
        orderBy('updatedAt', 'desc'),
        limit(20)
      );
      const snap = await getDocs(q);
      const list: CloudArs360Session[] = snap.docs.map((d) => d.data() as CloudArs360Session);
      setSessions(list);
    } catch (err) {
      const quotaMsg = formatFirestoreQuotaNotice(err);
      if (quotaMsg) {
        setAuthError(quotaMsg);
        return;
      }
      handleFirestoreError(err, OperationType.LIST, path);
    }
  }, [authReady, uid, emailVerified]);

  useEffect(() => {
    if (!authReady || !uid || !emailVerified) return;
    void refreshSessions().catch((err) => {
      setAuthError(err instanceof Error ? err.message : 'Błąd odczytu sesji Firestore.');
    });
  }, [authReady, uid, emailVerified, refreshSessions]);

  // Live bounded subscription for Operator Mission Notes (strictly gated on authReady && uid)
  useEffect(() => {
    if (!authReady || !uid || !emailVerified) return;
    const path = 'operator_notes';
    const liveQuery = query(
      collection(db, path),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(25)
    );
    const unsubscribe = onSnapshot(
      liveQuery,
      (snapshot) => {
        const items: CloudOperatorNote[] = snapshot.docs.map((d) => d.data() as CloudOperatorNote);
        setNotes(items);
      },
      (error) => {
        const quotaMsg = formatFirestoreQuotaNotice(error);
        if (quotaMsg) {
          setAuthError(quotaMsg);
          return;
        }
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );
    return unsubscribe;
  }, [authReady, uid, emailVerified]);

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      setLastSyncMessage('Zalogowano pomyślnie przez Google Auth (Firebase).');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Logowanie Google nie powiodło się.';
      setAuthError(msg);
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOutOperator = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOut(auth);
      setLastSyncMessage('Wylogowano z sesji Firebase.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Błąd wylogowania.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const saveArs360SessionToCloud = useCallback(
    async (sphere: EvaluationSphereReport, trial: OptimizationTrialReport): Promise<string | null> => {
      if (!uid || !emailVerified) {
        setAuthError('Zaloguj się zweryfikowanym kontem Google, aby zapisać sesję ARS-360 w Firestore.');
        return null;
      }
      const sessionId = sanitizeFirestoreId(`ars360_${trial.adapterId}_${Date.now()}`);
      const payload = {
        sessionId,
        ownerId: uid,
        scopeName: sphere.scopeName.slice(0, BLUEPRINT_LIMITS.SCOPE_NAME_MAX),
        scopeVersion: Math.max(1, Math.min(10000, Math.floor(sphere.scopeVersion))),
        closed: Boolean(sphere.closed),
        adapterId: trial.adapterId,
        speedup: Number.isFinite(trial.speedup) ? Number(trial.speedup) : 0,
        improvementPct: Number.isFinite(trial.improvementPct) ? Number(trial.improvementPct) : 0,
        generalizationClass: trial.generalizationClass,
        rollbackReady: Boolean(trial.rollbackReady),
        ledgerEntriesCount: Math.max(0, Math.floor(sphere.ledgerEntriesCount)),
        ledgerVerified: Boolean(sphere.ledgerVerified),
        status: 'active' as const,
      };
      const check = validateArs360SessionPayload(payload);
      if (!check.ok) {
        setAuthError(`Walidacja schematu odrzuciła zapis: ${check.reason}`);
        return null;
      }

      setSyncBusy(true);
      setAuthError(null);
      const path = `ars360_sessions/${sessionId}`;
      try {
        // Atomic batch: create parent session AND initial append-only evidence entry (Pillar 7 Atomicity)
        const batch = writeBatch(db);
        const sessionRef = doc(db, 'ars360_sessions', sessionId);
        batch.set(sessionRef, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const latestLedger = sphere.recentLedger[sphere.recentLedger.length - 1];
        const entryId = sanitizeFirestoreId(`ev_${latestLedger?.seq ?? 0}_${Date.now()}`);
        const evidenceRef = doc(db, 'ars360_sessions', sessionId, 'evidence', entryId);
        batch.set(evidenceRef, {
          entryId,
          sessionId,
          ownerId: uid,
          seq: Math.max(0, latestLedger?.seq ?? 0),
          eventType: (latestLedger?.eventType || 'OUROBOROS_TRIAL_DECISION').slice(0, BLUEPRINT_LIMITS.EVENT_TYPE_MAX),
          provenance: latestLedger?.provenance || 'MEASURED',
          summary: `${trial.adapterId}: ${trial.baselineMedianMs}ms -> ${trial.candidateMedianMs}ms (${trial.speedup}x, ${trial.generalizationClass})`.slice(
            0,
            BLUEPRINT_LIMITS.SUMMARY_MAX
          ),
          entryHash: (latestLedger?.entryHash || 'a'.repeat(32)).toLowerCase().slice(0, 128),
          prevHash: (latestLedger?.prevHash || '0'.repeat(32)).toLowerCase().slice(0, 128),
          createdAt: serverTimestamp(),
        });

        await batch.commit();
        setLastSyncMessage(`Zapisano sesję ${sessionId} + wpis Evidence Ledger atomowo w Firestore.`);
        await refreshSessions();
        return sessionId;
      } catch (err) {
        const quotaMsg = formatFirestoreQuotaNotice(err);
        if (quotaMsg) {
          setAuthError(quotaMsg);
          return null;
        }
        handleFirestoreError(err, OperationType.WRITE, path);
      } finally {
        setSyncBusy(false);
      }
    },
    [uid, emailVerified, refreshSessions]
  );

  const archiveArs360Session = useCallback(
    async (sessionId: string) => {
      if (!uid || !emailVerified) return;
      const path = `ars360_sessions/${sessionId}`;
      setSyncBusy(true);
      try {
        await updateDoc(doc(db, 'ars360_sessions', sessionId), {
          status: 'archived',
          updatedAt: serverTimestamp(),
        });
        setLastSyncMessage(`Zarchiwizowano sesję ${sessionId} (stan terminalny zablokowany regułami).`);
        await refreshSessions();
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      } finally {
        setSyncBusy(false);
      }
    },
    [uid, emailVerified, refreshSessions]
  );

  const deleteArs360Session = useCallback(
    async (sessionId: string) => {
      if (!uid || !emailVerified) return;
      const path = `ars360_sessions/${sessionId}`;
      setSyncBusy(true);
      try {
        await deleteDoc(doc(db, 'ars360_sessions', sessionId));
        setLastSyncMessage(`Usunięto sesję ${sessionId} z Firestore.`);
        await refreshSessions();
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      } finally {
        setSyncBusy(false);
      }
    },
    [uid, emailVerified, refreshSessions]
  );

  const createOperatorNote = useCallback(
    async (
      title: string,
      content: string,
      rawTags: string[],
      channelId: 'chan_gpt_oss' | 'chan_bastilla_mitek' = 'chan_bastilla_mitek'
    ) => {
      if (!uid || !emailVerified) {
        setAuthError('Zaloguj się kontem Google, aby zapisać notatkę misji w Firestore.');
        return;
      }
      const noteId = sanitizeFirestoreId(`note_${Date.now()}`);
      const payload = {
        noteId,
        ownerId: uid,
        channelId,
        title: title.trim().slice(0, BLUEPRINT_LIMITS.NOTE_TITLE_MAX),
        content: content.trim().slice(0, BLUEPRINT_LIMITS.NOTE_CONTENT_MAX),
        tags: sanitizeNoteTags(rawTags),
        status: 'open' as const,
      };
      const check = validateOperatorNotePayload(payload);
      if (!check.ok) {
        setAuthError(`Walidacja notatki: ${check.reason}`);
        return;
      }
      setSyncBusy(true);
      setAuthError(null);
      const path = `operator_notes/${noteId}`;
      try {
        await setDoc(doc(db, 'operator_notes', noteId), {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setLastSyncMessage(`Zapisano notatkę misji ${noteId} (kanał ${channelId}).`);
      } catch (err) {
        const quotaMsg = formatFirestoreQuotaNotice(err);
        if (quotaMsg) {
          setAuthError(quotaMsg);
          return;
        }
        handleFirestoreError(err, OperationType.CREATE, path);
      } finally {
        setSyncBusy(false);
      }
    },
    [uid, emailVerified]
  );

  const completeOperatorNote = useCallback(
    async (noteId: string) => {
      if (!uid || !emailVerified) return;
      const path = `operator_notes/${noteId}`;
      setSyncBusy(true);
      try {
        await updateDoc(doc(db, 'operator_notes', noteId), {
          status: 'completed',
          updatedAt: serverTimestamp(),
        });
        setLastSyncMessage(`Oznaczono notatkę ${noteId} jako zakończoną (stan terminalny).`);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      } finally {
        setSyncBusy(false);
      }
    },
    [uid, emailVerified]
  );

  const deleteOperatorNote = useCallback(
    async (noteId: string) => {
      if (!uid || !emailVerified) return;
      const path = `operator_notes/${noteId}`;
      setSyncBusy(true);
      try {
        await deleteDoc(doc(db, 'operator_notes', noteId));
        setLastSyncMessage(`Usunięto notatkę ${noteId}.`);
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      } finally {
        setSyncBusy(false);
      }
    },
    [uid, emailVerified]
  );

  return (
    <FirebaseContext.Provider
      value={{
        user,
        authReady,
        authBusy,
        authError,
        connectionState,
        projectId: FIREBASE_RUNTIME_META.projectId,
        firestoreDatabaseId: FIREBASE_RUNTIME_META.firestoreDatabaseId,
        sessions,
        notes,
        syncBusy,
        lastSyncMessage,
        signInWithGoogle,
        signOutOperator,
        refreshSessions,
        saveArs360SessionToCloud,
        archiveArs360Session,
        deleteArs360Session,
        createOperatorNote,
        completeOperatorNote,
        deleteOperatorNote,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
};

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) throw new Error('useFirebase must be used inside FirebaseProvider');
  return ctx;
}
