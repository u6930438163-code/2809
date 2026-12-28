import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { collectOnboardComputerTelemetry, processEncryptedShipTurn } from './shipComputer.ts';
import {
  computeAntiSphereMetrics,
  maskPublicComputerTelemetry,
  matchServerHoneypot,
  ShipDefenseSystem,
} from './stealthDefense.ts';
import { ShipStateStore } from './store.ts';
import { VpnEndToEndGateway } from './vpnTunnel.ts';

test('matchServerHoneypot detects sensitive and obfuscated probe paths while ignoring legitimate app routes', () => {
  assert.equal(matchServerHoneypot('/.env')?.id, 'HP-WEB-ENV');
  assert.equal(matchServerHoneypot('/%2eenv')?.id, 'HP-WEB-ENV');
  assert.equal(matchServerHoneypot('///.env')?.id, 'HP-WEB-ENV');
  assert.equal(matchServerHoneypot('/foo/../.env.production')?.id, 'HP-WEB-ENV');
  assert.equal(matchServerHoneypot('/.aws/credentials')?.id, 'HP-WEB-ENV');
  assert.equal(matchServerHoneypot('/.git/config')?.id, 'HP-WEB-GIT');
  assert.equal(matchServerHoneypot('/.ssh/id_rsa')?.id, 'HP-WEB-GIT');
  assert.equal(matchServerHoneypot('/wp-login.php')?.id, 'HP-WEB-ADMIN');
  assert.equal(matchServerHoneypot('/phpinfo.php')?.id, 'HP-WEB-ADMIN');
  assert.equal(matchServerHoneypot('/api/debug/keys')?.id, 'HP-WEB-DEBUG');
  assert.equal(matchServerHoneypot('/actuator/env')?.id, 'HP-WEB-DEBUG');
  assert.equal(matchServerHoneypot('/swagger-ui.html')?.id, 'HP-WEB-DEBUG');

  assert.equal(matchServerHoneypot('/'), null);
  assert.equal(matchServerHoneypot('/api/vpn/handshake'), null);
  assert.equal(matchServerHoneypot('/api/vpn/packet'), null);
  assert.equal(matchServerHoneypot('/src/App.tsx'), null);
});

test('ShipDefenseSystem verifies cryptographic selfTestToken and rejects spoofed static tokens', () => {
  const defense = new ShipDefenseSystem();
  const validToken = defense.getSelfTestToken();
  assert.ok(validToken.length >= 20);
  assert.equal(defense.verifySelfTestToken(validToken), true);
  assert.equal(defense.verifySelfTestToken('1'), false);
  assert.equal(defense.verifySelfTestToken(''), false);
  assert.equal(defense.verifySelfTestToken(undefined), false);
});

test('ShipDefenseSystem quarantines external honeypot probes but not authorized self-tests', () => {
  const defense = new ShipDefenseSystem();
  const trap = matchServerHoneypot('/.env');
  assert.ok(trap);

  // Authorized self-test logs event without quarantining client IP
  const selfTestEvent = defense.recordServerHoneypotHit({
    trap,
    path: '/.env',
    method: 'GET',
    rawIp: '127.0.0.1',
    userAgent: 'SelfTest',
    isSelfTest: true,
    nowMs: 1_000,
  });
  assert.equal(selfTestEvent.quarantined, false);
  assert.equal(defense.isQuarantined('127.0.0.1', 2_000).blocked, false);

  // External probe triggers quarantine
  const attackEvent = defense.recordServerHoneypotHit({
    trap,
    path: '/.env',
    method: 'GET',
    rawIp: '203.0.113.42',
    userAgent: 'BadScanner/1.0',
    isSelfTest: false,
    nowMs: 5_000,
  });
  assert.equal(attackEvent.quarantined, true);
  assert.equal(defense.isQuarantined('203.0.113.42', 6_000).blocked, true);
  assert.equal(defense.getOverview(6_000).activeQuarantineCount, 1);

  const cleared = defense.clearQuarantine();
  assert.equal(cleared, 1);
  assert.equal(defense.isQuarantined('203.0.113.42', 7_000).blocked, false);
});

test('Anti-Sphere Shield achieves zero cross-section and 4π sr coverage at 100% PHANTOM_ZERO_TRACE', () => {
  const full = computeAntiSphereMetrics({
    enabled: true,
    phaseInversionPct: 100,
    cloakMode: 'PHANTOM_ZERO_TRACE',
    decoyEchoesActive: true,
  });
  assert.equal(full.radarCrossSectionSqM, 0);
  assert.equal(full.sphericalNullCoveragePct, 100);
  assert.equal(full.leakageAngleDeg, 0);
  assert.equal(full.httpFingerprintMasked, true);
  assert.ok(full.stealthAttenuationDb <= -99);

  const disabled = computeAntiSphereMetrics({
    enabled: false,
    phaseInversionPct: 0,
    cloakMode: 'STANDARD',
    decoyEchoesActive: false,
  });
  assert.ok(disabled.radarCrossSectionSqM > 40);
  assert.equal(disabled.leakageAngleDeg, 360);
  assert.equal(disabled.httpFingerprintMasked, false);
});

test('maskPublicComputerTelemetry masks host metadata when cloaked and reveals in STANDARD', () => {
  const raw = collectOnboardComputerTelemetry();
  const masked = maskPublicComputerTelemetry(raw, 'PHANTOM_ZERO_TRACE');
  assert.equal(masked.hostname, 'masked-node-2809');
  assert.equal(masked.platform, 'cloaked');
  assert.equal(masked.hostInterfaces.length, 0);

  const standard = maskPublicComputerTelemetry(raw, 'STANDARD');
  assert.equal(standard.hostname, raw.hostname);
});

test('deterministic obrona and honeypot test commands emit interactive 2809-ui widgets', async () => {
  const tmpDir = path.join(os.tmpdir(), `ship-2809-def-${Date.now()}`);
  const store = new ShipStateStore(tmpDir);
  const vpn = new VpnEndToEndGateway();

  const res = await processEncryptedShipTurn({
    text: 'obrona',
    target: 'chan_gpt_oss',
    vpnSeq: 1,
    tunnel: vpn.getPublicState(),
    store,
  });
  assert.equal(res.messagesAppended.length, 2);
  assert.match(res.messagesAppended[1].content, /```2809-ui/);
  assert.match(res.messagesAppended[1].content, /Tarcza Antysferyczna/);

  const drill = await processEncryptedShipTurn({
    text: 'honeypot test',
    target: 'chan_gpt_oss',
    vpnSeq: 2,
    tunnel: vpn.getPublicState(),
    store,
  });
  assert.match(drill.messagesAppended[1].content, /przechwycony przez honeypot/i);
});
