import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import {FirebaseProvider} from './components/FirebaseProvider.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <FirebaseProvider>
      <App />
    </FirebaseProvider>
  </ErrorBoundary>
);

// Register only on the dedicated Firebase Hosting domains, never on the AI Studio preview or Cloudflare.
if (import.meta.env.PROD && 'serviceWorker' in navigator &&
    ['gen-lang-client-0695096289.web.app', 'gen-lang-client-0695096289.firebaseapp.com'].includes(location.hostname)) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/firebase-pwa-sw.js').catch(() => {});
  });
}
