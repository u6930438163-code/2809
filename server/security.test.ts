import { mockGptOss } from './gpt-oss-test-fixture.ts';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildContentSecurityPolicy,
  getUpgradeClientIp,
  isPrivateProxyIp,
  isSafeHttpUrl,
  normalizeClientIp,
  resolveTrustProxy,
  SlidingWindowRateLimiter,
} from './security.ts';
import { processEncryptedShipTurn } from './ship-computer.ts';
import { ShipStateStore } from './ship-state-store.ts';
import { isTrustedOrigin, VpnEndToEndGateway } from './vpn-tunnel.ts';

test('isTrustedOrigin rejects foreign .run.app and non-http origins, allows matching host', () => {
  assert.equal(isTrustedOrigin('https://attacker-evil.run.app', 'my-app.run.app', undefined), false);
  assert.equal(isTrustedOrigin('https://evil.googleusercontent.com', 'my-app.run.app', undefined), false);
  assert.equal(isTrustedOrigin('javascript:alert(1)', 'localhost:3000', undefined), false);
  assert.equal(isTrustedOrigin('https://my-app.run.app', 'my-app.run.app', undefined), true);
  assert.equal(isTrustedOrigin('https://my-app.run.app', 'internal:3000', 'my-app.run.app'), true);
  assert.equal(isTrustedOrigin('http://localhost:3000', 'localhost:3000', undefined), true);
  assert.equal(isTrustedOrigin('http://127.0.0.1:3000', 'my-app.run.app', undefined), false);
});

test('SlidingWindowRateLimiter enforces request limits and evicts oldest keys when bounded', () => {
  const limiter = new SlidingWindowRateLimiter({ windowMs: 1000, maxRequests: 2, maxKeys: 2 });
  assert.equal(limiter.check('ip-1', 100).allowed, true);
  assert.equal(limiter.check('ip-1', 200).allowed, true);

  const blocked = limiter.check('ip-1', 300);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.retryAfterSeconds >= 1);

  // Window passes -> allowed again
  assert.equal(limiter.check('ip-1', 1200).allowed, true);

  // Bounded key eviction
  limiter.check('ip-2', 1300);
  limiter.check('ip-3', 1400);
  assert.equal(limiter.check('ip-3', 1450).allowed, true);
});

test('buildContentSecurityPolicy stays iframe-compatible and blocks object-src', () => {
  const cspProd = buildContentSecurityPolicy(true);
  assert.match(cspProd, /object-src 'none'/);
  assert.doesNotMatch(cspProd, /frame-ancestors 'none'/);
  assert.doesNotMatch(cspProd, /unsafe-eval/);
});

test('isSafeHttpUrl rejects dangerous schemes and protocol-relative URLs', () => {
  assert.equal(isSafeHttpUrl('https://example.com/docs'), true);
  assert.equal(isSafeHttpUrl('mailto:pilot@ship2809.example'), true);
  assert.equal(isSafeHttpUrl('/local-path'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeHttpUrl('//evil.example/payload'), false);
  assert.equal(isSafeHttpUrl('/\\evil.example/payload'), false);
  assert.equal(isSafeHttpUrl('/\n/evil.example/payload'), false);
});

test('normalizeClientIp, isPrivateProxyIp, getUpgradeClientIp, and resolveTrustProxy block spoofing', () => {
  assert.equal(normalizeClientIp('::ffff:127.0.0.1'), '127.0.0.1');
  assert.equal(normalizeClientIp('not-an-ip;drop'), 'unknown');
  assert.equal(isPrivateProxyIp('172.16.0.1'), true);
  assert.equal(isPrivateProxyIp('172.31.255.254'), true);
  assert.equal(isPrivateProxyIp('172.217.1.1'), false);
  assert.equal(isPrivateProxyIp('8.8.8.8'), false);
  assert.equal(getUpgradeClientIp({ 'x-forwarded-for': '203.0.113.5, 198.51.100.7' }, '172.217.1.1'), '172.217.1.1');
  assert.equal(getUpgradeClientIp({ 'x-forwarded-for': '203.0.113.5, bogus' }, '127.0.0.1'), '203.0.113.5');
  assert.equal(resolveTrustProxy(undefined), 'loopback, linklocal, uniquelocal');
  assert.equal(resolveTrustProxy('false'), false);
  assert.equal(resolveTrustProxy('2'), 2);
});

test('processEncryptedShipTurn preserves long message length (>12,000 chars) without truncation', async () => {
  const tmpDir = path.join(os.tmpdir(), `ship-2809-len-${Date.now()}`);
  const store = new ShipStateStore(tmpDir);
  const vpn = new VpnEndToEndGateway();
  const longMessage = 'Raport orbitalny Statku 2809 — ' + 'A'.repeat(12_500) + ' — KONIEC_RAPORTU';

  const { model, calls } = mockGptOss();
  const result = await processEncryptedShipTurn({
    modelClient: model,
    text: longMessage,
    target: 'ship_2809',
    vpnSeq: 1,
    tunnel: vpn.getPublicState(),
    store,
  });

  assert.equal(calls[0].body.messages.at(-1).content, longMessage);
  assert.equal(result.messagesAppended[0].content.length, longMessage.length);
  assert.ok(result.messagesAppended[0].content.endsWith('KONIEC_RAPORTU'));
});
