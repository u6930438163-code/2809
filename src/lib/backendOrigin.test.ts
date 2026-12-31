import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_CLOUDFLARE_BACKEND_ORIGIN,
  buildTerminalWebSocketUrl,
  isFirebaseHostingOrigin,
  isOperatorBackendUrl,
  resolveApiOrigin,
  resolveApiRequestUrl,
  resolveWsOrigin,
  validateBackendOrigin,
  validateWebSocketBaseOrigin,
} from './backendOrigin';

test('validateBackendOrigin enforces HTTPS on remote hosts and permits HTTP only for loopback', () => {
  assert.equal(
    validateBackendOrigin('https://system-2810.bastilla-u6930438163.workers.dev/path'),
    'https://system-2810.bastilla-u6930438163.workers.dev'
  );
  assert.equal(validateBackendOrigin('http://localhost:3000'), 'http://localhost:3000');
  assert.equal(validateBackendOrigin('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  assert.equal(validateBackendOrigin('http://evil.example'), null);
  assert.equal(validateBackendOrigin('javascript:alert(1)'), null);
  assert.equal(validateBackendOrigin('https://user:pass@example.com'), null);
});

test('validateWebSocketBaseOrigin maps HTTPS to WSS and rejects insecure non-loopback WS', () => {
  assert.equal(
    validateWebSocketBaseOrigin('https://origin.bastilla.pl/sub'),
    'wss://origin.bastilla.pl'
  );
  assert.equal(validateWebSocketBaseOrigin('wss://ws.bastilla.pl'), 'wss://ws.bastilla.pl');
  assert.equal(validateWebSocketBaseOrigin('http://127.0.0.1:3000'), 'ws://127.0.0.1:3000');
  assert.equal(validateWebSocketBaseOrigin('ws://remote.example:3000'), null);
});

test('resolveApiOrigin preserves same-origin locally and switches to Cloudflare backend on Firebase Hosting', () => {
  assert.equal(isFirebaseHostingOrigin('https://gen-lang-client-0695096289.web.app'), true);
  assert.equal(isFirebaseHostingOrigin('https://gen-lang-client-0695096289.firebaseapp.com'), true);
  assert.equal(isFirebaseHostingOrigin('https://localhost:3000'), false);

  assert.equal(
    resolveApiOrigin({ currentOrigin: 'http://localhost:3000' }),
    'http://localhost:3000'
  );
  assert.equal(
    resolveApiOrigin({ currentOrigin: 'https://gen-lang-client-0695096289.web.app' }),
    DEFAULT_CLOUDFLARE_BACKEND_ORIGIN
  );
  assert.equal(
    resolveApiOrigin({
      currentOrigin: 'https://gen-lang-client-0695096289.web.app',
      configuredApiBaseUrl: 'https://api.bastilla.example',
    }),
    'https://api.bastilla.example'
  );
});

test('resolveApiRequestUrl, isOperatorBackendUrl, and buildTerminalWebSocketUrl handle cross-origin Firebase Hosting cleanly', () => {
  const opts = {
    currentOrigin: 'https://gen-lang-client-0695096289.web.app',
  };
  assert.equal(
    resolveApiRequestUrl('/api/auth/status', opts),
    `${DEFAULT_CLOUDFLARE_BACKEND_ORIGIN}/api/auth/status`
  );
  assert.equal(
    resolveApiRequestUrl('/mcp', opts),
    `${DEFAULT_CLOUDFLARE_BACKEND_ORIGIN}/mcp`
  );
  // External assets or third-party URLs must not be rewritten or sent operator tokens
  assert.equal(resolveApiRequestUrl('/src/assets/logo.png', opts), '/src/assets/logo.png');
  assert.equal(isOperatorBackendUrl('/api/verify', opts), true);
  assert.equal(isOperatorBackendUrl(`${DEFAULT_CLOUDFLARE_BACKEND_ORIGIN}/api/verify`, opts), true);
  assert.equal(isOperatorBackendUrl('https://evil.example/api/verify', opts), false);

  assert.equal(resolveWsOrigin(opts), 'wss://system-2810.bastilla-u6930438163.workers.dev');
  assert.equal(
    buildTerminalWebSocketUrl(120, 40, 'tok_abc', {
      currentOrigin: 'https://gen-lang-client-0695096289.web.app',
      configuredWsBaseUrl: 'wss://ws-origin.bastilla.example',
    }),
    'wss://ws-origin.bastilla.example/ws/terminal?cols=120&rows=40&ticket=tok_abc'
  );
});
