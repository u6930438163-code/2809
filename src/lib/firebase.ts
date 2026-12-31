import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import {
  GoogleAuthProvider,
  getAuth,
  signInWithPopup,
  signOut,
  type UserCredential,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';

interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
  oAuthClientId?: string;
  recaptchaSiteKey?: string;
}

const configModules = import.meta.glob('../../firebase-applet-config.json', {
  eager: true,
  import: 'default',
}) as Record<string, FirebaseAppletConfig>;

const bundledConfig = Object.values(configModules)[0];

const firebaseConfig: FirebaseAppletConfig = bundledConfig ?? {
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  firestoreDatabaseId: import.meta.env.VITE_FIREBASE_DATABASE_ID || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
};

export const firebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.firestoreDatabaseId
);

export const firebaseApp = initializeApp(
  firebaseConfigured
    ? firebaseConfig
    : {
        projectId: 'unconfigured',
        appId: 'unconfigured',
        apiKey: 'unconfigured',
        authDomain: 'unconfigured.firebaseapp.com',
      }
);
// A public reCAPTCHA v3 site key specifically registered for Firebase App Check.
// Enforcement is enabled separately in the Firebase console after monitoring.
const appCheckSiteKey = String(import.meta.env.VITE_FIREBASE_APP_CHECK_SITE_KEY || '').trim();
export const appCheckState: 'configured' | 'disabled' | 'error' = (() => {
  if (!firebaseConfigured || !appCheckSiteKey || typeof window === 'undefined') return 'disabled';
  try {
    initializeAppCheck(firebaseApp, {
      provider: new ReCaptchaV3Provider(appCheckSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
    return 'configured';
  } catch {
    return 'error';
  }
})();
export const db = getFirestore(
  firebaseApp,
  firebaseConfig.firestoreDatabaseId || '(default)'
);
export const auth = getAuth(firebaseApp);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_INFO = {
  projectId: firebaseConfig.projectId,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
  authDomain: firebaseConfig.authDomain,
} as const;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  _path: string | null
): never {
  // Do not expose UID, address, provider info, document paths or raw SDK errors in logs/UI.
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unknown';
  const safeCode = /^[a-zA-Z0-9_/-]{1,80}$/.test(code) ? code : 'unknown';
  console.error('Firestore operation failed', operationType, safeCode);
  throw new Error('Firestore: ' + operationType + ' (' + safeCode + ')');
}

export interface ConnectionTestResult {
  status: 'connected' | 'offline' | 'error';
  detail: string;
  checkedAt: string;
}

export async function testConnection(): Promise<ConnectionTestResult> {
  const checkedAt = new Date().toISOString();
  if (!firebaseConfigured) return { status: 'error', detail: 'Firebase nie jest skonfigurowany.', checkedAt };
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return {
      status: 'connected',
      detail: 'Połączenie z serwerem Firestore aktywne.',
      checkedAt,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return {
        status: 'offline',
        detail: 'Klient Firestore jest offline — sprawdź konfigurację lub sieć.',
        checkedAt,
      };
    }
    if (
      message.includes('Missing or insufficient permissions') ||
      message.includes('permission-denied')
    ) {
      return {
        status: 'connected',
        detail: 'Serwer Firestore odpowiada (reguły bezpieczeństwa aktywne).',
        checkedAt,
      };
    }
    return {
      status: 'error',
      detail: message,
      checkedAt,
    };
  }
}

export async function signInWithGooglePopup(): Promise<UserCredential> {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutFirebase(): Promise<void> {
  return signOut(auth);
}
