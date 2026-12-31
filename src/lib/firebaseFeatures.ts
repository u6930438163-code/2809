import { firebaseApp, firebaseConfigured } from './firebase';

export interface FirebaseFeatureSettings {
  notice: string;
  quickSnapshots: boolean;
  status: 'defaults' | 'loaded' | 'unavailable';
}

export const initialFirebaseFeatures: FirebaseFeatureSettings = {
  notice: '',
  quickSnapshots: true,
  status: 'defaults',
};

export async function fetchFirebaseFeatures(): Promise<FirebaseFeatureSettings> {
  if (!firebaseConfigured || typeof window === 'undefined') return { ...initialFirebaseFeatures, status: 'unavailable' };
  try {
    const { getRemoteConfig, isSupported, fetchAndActivate, getValue } = await import('firebase/remote-config');
    if (!await isSupported()) return { ...initialFirebaseFeatures, status: 'unavailable' };
    const remote = getRemoteConfig(firebaseApp);
    remote.settings.minimumFetchIntervalMillis = 12 * 60 * 60 * 1000;
    remote.defaultConfig = { bastilla_dashboard_notice: '', bastilla_quick_snapshots_enabled: true };
    await fetchAndActivate(remote);
    return {
      notice: getValue(remote, 'bastilla_dashboard_notice').asString().slice(0, 300),
      quickSnapshots: getValue(remote, 'bastilla_quick_snapshots_enabled').asBoolean(),
      status: 'loaded',
    };
  } catch {
    return { ...initialFirebaseFeatures, status: 'unavailable' };
  }
}

// Performance collection is opt-in at deployment. Never send custom chat traces,
// auth values, or document content; do not enable before reviewing the data collected.
export async function initializeFirebasePerformance(): Promise<'enabled' | 'disabled' | 'unavailable'> {
  if (!firebaseConfigured || import.meta.env.VITE_FIREBASE_PERFORMANCE_ENABLED !== 'true' || typeof window === 'undefined') return 'disabled';
  try {
    const { getPerformance } = await import('firebase/performance');
    getPerformance(firebaseApp);
    return 'enabled';
  } catch {
    return 'unavailable';
  }
}
