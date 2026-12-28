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
        const response = await fetch('/index.html', {
          cache: 'no-store',
          signal: AbortSignal.timeout(6000),
        });
        if (!response.ok || response.redirected) return;
        const html = await response.text();
        const next = new DOMParser()
          .parseFromString(html, 'text/html')
          .querySelector(selector)
          ?.getAttribute('src');
        if (!next || next === current || !/^\/assets\/[\w.-]+\.js$/.test(next)) return;
        const asset = await fetch(next, {
          method: 'HEAD',
          cache: 'no-store',
          signal: AbortSignal.timeout(6000),
        });
        if (closed || !asset.ok || !asset.headers.get('content-type')?.includes('javascript')) return;
        const dirty =
          Boolean(document.querySelector('[data-pending-files="true"],[contenteditable="true"]')) ||
          Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea,input')).some(
            (el) =>
              !el.matches('[type=hidden],[type=checkbox],[type=radio],[type=range],[type=button]') &&
              Boolean(el.value)
          );
        if (!canReload(block.current, dirty, !document.hidden)) {
          setPending(true);
          return;
        }
        window.location.reload();
      } catch {
        // Ignore transient network errors while checking for a newer deployed build.
      } finally {
        checking = false;
      }
    }

    const onWake = () => {
      void check();
    };
    const timer = window.setInterval(onWake, 30_000);
    window.addEventListener('ship-reconnected', onWake);
    window.addEventListener('online', onWake);
    document.addEventListener('visibilitychange', onWake);
    return () => {
      closed = true;
      window.clearInterval(timer);
      window.removeEventListener('ship-reconnected', onWake);
      window.removeEventListener('online', onWake);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, []);

  return pending;
}
