import { useEffect, useRef, useState } from 'react';
import { canReload } from './utils/liveSync';

// Compare the deployed Vite entry, never the source commit or a build in progress.
export function useLiveRelease(blocked: boolean) {
  const block = useRef(blocked);
  block.current = blocked;
  const [pending, setPending] = useState(false);
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const selector = 'script[type="module"][src]';
    const current = document.querySelector(selector)?.getAttribute('src');
    if (!current) return;
    let closed = false;
    let checking = false;
    async function check() {
      if (checking || closed || document.hidden) return;
      checking = true;
      try {
        const response = await fetch('/index.html', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
        if (!response.ok || response.redirected) return;
        const html = await response.text();
        const next = new DOMParser().parseFromString(html, 'text/html').querySelector(selector)?.getAttribute('src');
        if (!next || next === current || !/^\/assets\/[\w.-]+\.js$/.test(next)) return;
        const asset = await fetch(next, {method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(6000)});
        if (closed || !asset.ok || !asset.headers.get('content-type')?.includes('javascript')) return;
        const dirty = Boolean(document.querySelector('[data-pending-files="true"],[contenteditable="true"]')) ||
          Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea,input')).some(el =>
            !el.matches('[type=hidden],[type=checkbox],[type=radio],[type=range],[type=button]') && !!el.value);
        if (!canReload(block.current, dirty, !document.hidden) || sessionStorage.getItem('2809-reload') === next) {
          setPending(true);
          return;
        }
        sessionStorage.setItem('2809-reload', next);
        window.location.reload();
      } catch { /* Offline or deployment still in progress. */ }
      finally { checking = false; }
    }
    const timer = window.setInterval(check, 15000);
    window.addEventListener('online', check);
    window.addEventListener('ship-reconnected', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      closed = true;
      window.clearInterval(timer);
      window.removeEventListener('online', check);
      window.removeEventListener('ship-reconnected', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return pending;
}
