import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  auth,
  type ConnectionTestResult,
  signInWithGooglePopup,
  signOutFirebase,
  testConnection,
} from '../lib/firebase';
import type { WorkspaceSection } from '../lib/firebaseSchema';
import {
  type CloudRecordItem,
  type CloudUserProfile,
  ensureUserDocuments,
  subscribeToUserRecords,
  updateUserPreferences,
} from '../lib/firebaseStore';

interface FirebaseContextValue {
  authReady: boolean;
  user: User | null;
  profile: CloudUserProfile | null;
  records: CloudRecordItem[];
  recordsLoading: boolean;
  connection: ConnectionTestResult;
  authBusy: boolean;
  authError: string | null;
  firestoreError: string | null;
  clearErrors: () => void;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  retestConnection: () => Promise<void>;
  saveUserPreferences: (patch: {
    displayName?: string;
    preferredSection?: WorkspaceSection;
  }) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<CloudUserProfile | null>(null);
  const [records, setRecords] = useState<CloudRecordItem[]>([]);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [firestoreError, setFirestoreError] = useState<string | null>(null);
  const [connection, setConnection] = useState<ConnectionTestResult>({
    status: 'offline',
    detail: 'Inicjalizacja testu połączenia Firestore...',
    checkedAt: '',
  });

  const retestConnection = useCallback(async () => {
    const result = await testConnection();
    setConnection(result);
  }, []);

  useEffect(() => {
    void retestConnection();
  }, [retestConnection]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      // Clear previous account's records on every auth transition, including account switching.
      setProfile(null);
      setRecords([]);
      setRecordsLoading(Boolean(nextUser));
    });
    return unsubscribe;
  }, []);

  const uid = user?.uid ?? null;

  useEffect(() => {
    if (!authReady || !uid || !user) {
      return;
    }

    let cancelled = false;
    let unsubscribeRecords: (() => void) | null = null;
    setRecordsLoading(true);
    setFirestoreError(null);

    void ensureUserDocuments(user)
      .then((loadedProfile) => {
        if (cancelled) return;
        setProfile(loadedProfile);
        unsubscribeRecords = subscribeToUserRecords(
          uid,
          (items) => {
            if (!cancelled) {
              setRecords(items);
              setRecordsLoading(false);
            }
          },
          (err) => {
            if (!cancelled) {
              setFirestoreError(err.message);
              setRecordsLoading(false);
            }
          }
        );
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setFirestoreError(err instanceof Error ? err.message : String(err));
          setRecordsLoading(false);
        }
      });

    return () => {
      cancelled = true;
      if (unsubscribeRecords) {
        unsubscribeRecords();
      }
    };
  }, [authReady, uid, user]);

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    setFirestoreError(null);
    try {
      await signInWithGooglePopup();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Nie udało się zalogować przez Google.';
      if (msg.includes('popup-closed-by-user')) {
        setAuthError('Okno logowania Google zostało zamknięte przed ukończeniem autoryzacji.');
      } else if (msg.includes('popup-blocked')) {
        setAuthError('Przeglądarka zablokowała okno logowania Google. Zezwól na wyskakujące okna.');
      } else {
        setAuthError(msg);
      }
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOutFirebase();
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Błąd wylogowania Firebase.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const saveUserPreferences = useCallback(
    async (patch: { displayName?: string; preferredSection?: WorkspaceSection }) => {
      if (!uid) return;
      try {
        await updateUserPreferences(uid, patch);
        setProfile((prev) =>
          prev
            ? {
                ...prev,
                ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
                ...(patch.preferredSection !== undefined
                  ? { preferredSection: patch.preferredSection }
                  : {}),
                updatedAtIso: new Date().toISOString(),
              }
            : prev
        );
      } catch (err: unknown) {
        setFirestoreError(err instanceof Error ? err.message : String(err));
        throw err;
      }
    },
    [uid]
  );

  const clearErrors = useCallback(() => {
    setAuthError(null);
    setFirestoreError(null);
  }, []);

  return (
    <FirebaseContext.Provider
      value={{
        authReady,
        user,
        profile,
        records,
        recordsLoading,
        connection,
        authBusy,
        authError,
        firestoreError,
        clearErrors,
        signInWithGoogle,
        signOutUser,
        retestConnection,
        saveUserPreferences,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase musi być użyte wewnątrz FirebaseProvider.');
  }
  return ctx;
}
