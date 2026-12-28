import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import type { VmEncryptionProfileId, VpnTunnelPublicState } from './types.ts';
import {
  isSealedVmVaultEnvelope,
  ShipVmEncryptionEngine,
  shipVmEncryption,
} from './vmEncryptionEngine.ts';
import { shipVmHypervisor } from './vmMigrationEngine.ts';

function makeTempStore(): { store: ShipStateStore; dir: string; filePath: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-crypto-'));
  const filePath = path.join(dir, 'data', 'ship2809-state.json');
  const store = new ShipStateStore(dir);
  return {
    store,
    dir,
    filePath,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function makeFakeTunnel(): VpnTunnelPublicState {
  return {
    tunnelId: 'vpn-test-crypto',
    status: 'connected',
    transport: 'vpn-e2e',
    cipher: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM',
    onlyVpnAllowed: true,
    cleartextBlocked: true,
    clientVpnIp: '10.28.9.10',
    shipVpnIp: '10.28.9.1',
    computerVpnIp: '10.28.9.2',
    clientFingerprint: 'aa:bb',
    peerFingerprint: 'cc:dd',
    txPackets: 1,
    rxPackets: 1,
    blockedAttempts: 0,
    establishedAt: new Date().toISOString(),
    lastPacketAt: new Date().toISOString(),
    externalWireGuard: {
      configured: false,
      endpoint: null,
      detectedHostInterfaces: [],
    },
  };
}

test('ShipVmEncryptionEngine boots in QUANTUM_CASCADE_MAX (512-bit Dual-AEAD) and round-trips all 3 profiles', () => {
  const engine = new ShipVmEncryptionEngine();
  const initial = engine.getState();

  assert.equal(initial.enabled, true);
  assert.equal(initial.profileId, 'QUANTUM_CASCADE_MAX');
  assert.equal(initial.effectiveKeyBits, 512);
  assert.equal(initial.layersCount, 2);
  assert.equal(initial.keyEpoch, 1);
  assert.equal(initial.diskVaultSealed, true);
  assert.equal(initial.tamperDetectionVerified, true);
  assert.match(initial.keyFingerprint, /^[0-9A-F]{8}:[0-9A-F]{8}:[0-9A-F]{8}$/);

  const profiles: VmEncryptionProfileId[] = [
    'QUANTUM_CASCADE_MAX',
    'AES_256_GCM_HARDWARE',
    'CHACHA20_POLY1305_PURE',
  ];

  const payload = {
    vm: 'vm-2809-live',
    secret: 'Tajny ładunek orbitalny 2809 · Ω-4π',
    metrics: [1, 2, 3, 4],
  };

  for (const profile of profiles) {
    const state = engine.setProfile(profile);
    assert.equal(state.profileId, profile);
    assert.equal(state.tamperDetectionVerified, true);

    const envelope = engine.sealJson(payload, `test-${profile}`);
    assert.equal(isSealedVmVaultEnvelope(envelope), true);
    assert.equal(envelope.profile, profile);
    assert.equal(envelope.keyEpoch, state.keyEpoch);
    assert.ok(!envelope.ciphertextB64.includes('Tajny'));

    const restored = engine.unsealJson<typeof payload>(envelope);
    assert.deepEqual(restored, payload);
  }
});

test('ShipVmEncryptionEngine strictly rejects tampered ciphertext, auth tag, IV, or AAD context', () => {
  const engine = new ShipVmEncryptionEngine();
  const envelope = engine.sealJson({ confidential: 'statek-2809-core' }, 'aad-strict-test');

  // 1. Tampered ciphertext
  const badCipher = Buffer.from(envelope.ciphertextB64, 'base64');
  badCipher[0] ^= 0x01;
  assert.throws(() => engine.unsealEnvelope({ ...envelope, ciphertextB64: badCipher.toString('base64') }));

  // 2. Tampered outer auth tag
  const badTag = Buffer.from(envelope.outerTagB64, 'base64');
  badTag[badTag.length - 1] ^= 0x80;
  assert.throws(() => engine.unsealEnvelope({ ...envelope, outerTagB64: badTag.toString('base64') }));

  // 3. Tampered IV
  const badIv = Buffer.from(envelope.outerIvB64, 'base64');
  badIv[0] ^= 0xff;
  assert.throws(() => engine.unsealEnvelope({ ...envelope, outerIvB64: badIv.toString('base64') }));

  // 4. Tampered AAD context
  assert.throws(() => engine.unsealEnvelope({ ...envelope, aadContext: 'aad-spoofed' }));
});

test('ShipVmEncryptionEngine key rotation enforces forward secrecy and updates epoch & fingerprint', () => {
  const engine = new ShipVmEncryptionEngine();
  const before = engine.getState();
  const oldEnvelope = engine.sealJson({ epoch: 1, data: 'old-vm-snapshot' }, 'fs-test');

  const after = engine.rotateKeys();
  assert.equal(after.keyEpoch, before.keyEpoch + 1);
  assert.notEqual(after.keyFingerprint, before.keyFingerprint);
  assert.equal(after.tamperDetectionVerified, true);

  // Old epoch envelope must no longer decrypt after master key zeroization + rotation
  assert.throws(() => engine.unsealJson(oldEnvelope));

  // New epoch seals and unseals cleanly
  const freshEnvelope = engine.sealJson({ epoch: 2, data: 'new-vm-snapshot' }, 'fs-test');
  assert.equal(freshEnvelope.keyEpoch, after.keyEpoch);
  assert.deepEqual(engine.unsealJson(freshEnvelope), { epoch: 2, data: 'new-vm-snapshot' });
});

test('ShipStateStore seals persisted VM state on disk with 0600 permissions and zero plaintext leakage', () => {
  const { store, dir, filePath, cleanup } = makeTempStore();
  try {
    const secretMarker = 'TOP_SECRET_VM_MEMORY_MARKER_2809_XYZ';
    store.appendMessage({
      id: 'msg-crypto-test-1',
      target: 'chan_gpt_oss',
      role: 'user',
      senderName: 'Ty',
      content: secretMarker,
      ts: new Date().toISOString(),
      vpnSeq: 1,
      tunnelId: 'vpn-test-crypto',
      engine: 'vpn-e2e-test',
    });

    const stat = fs.statSync(filePath);
    assert.equal(stat.mode & 0o777, 0o600);

    const rawText = fs.readFileSync(filePath, 'utf8');
    assert.equal(rawText.includes(secretMarker), false, 'Plaintext must never appear in disk vault');

    const parsed = JSON.parse(rawText) as unknown;
    assert.equal(isSealedVmVaultEnvelope(parsed), true);

    // Reload via a second store instance using the active encryption engine
    const reloaded = new ShipStateStore(dir);
    const msgs = reloaded.getMessages('chan_gpt_oss');
    assert.ok(msgs.some((m) => m.content === secretMarker));

    // Rotate master key and reseal vault on disk
    const epochBefore = shipVmEncryption.getState().keyEpoch;
    shipVmHypervisor.rotateEncryptionKeys();
    store.resealVault();

    const resealedRaw = fs.readFileSync(filePath, 'utf8');
    assert.equal(resealedRaw.includes(secretMarker), false);
    const resealedEnv = JSON.parse(resealedRaw);
    assert.equal(isSealedVmVaultEnvelope(resealedEnv), true);
    assert.equal(resealedEnv.keyEpoch, epochBefore + 1);

    const reloadedAfterRotation = new ShipStateStore(dir);
    assert.ok(reloadedAfterRotation.getMessages('chan_gpt_oss').some((m) => m.content === secretMarker));
  } finally {
    cleanup();
  }
});

test('Deterministic chat commands szyfrowanie vm and rotacja kluczy emit 2809-ui cards and rotate keys', async () => {
  const { store, cleanup } = makeTempStore();
  try {
    const res = await processEncryptedShipTurn({
      text: 'szyfrowanie vm',
      target: 'chan_gpt_oss',
      vpnSeq: 40,
      tunnel: makeFakeTunnel(),
      store,
    });

    assert.equal(res.messagesAppended.length, 2);
    const reply = res.messagesAppended[1];
    assert.ok(reply.content.includes('```2809-ui'));
    assert.ok(reply.content.includes('Dual-AEAD Cascade'));
    assert.equal(res.computerTelemetry.vmHypervisor?.encryption.diskVaultSealed, true);
    assert.equal(res.computerTelemetry.vmHypervisor?.encryption.tamperDetectionVerified, true);

    const epochBefore = res.computerTelemetry.vmHypervisor?.encryption.keyEpoch ?? 1;
    const rotRes = await processEncryptedShipTurn({
      text: 'rotacja kluczy',
      target: 'chan_gpt_oss',
      vpnSeq: 41,
      tunnel: makeFakeTunnel(),
      store,
    });

    const epochAfter = rotRes.computerTelemetry.vmHypervisor?.encryption.keyEpoch ?? 1;
    assert.equal(epochAfter, epochBefore + 1);
    assert.ok(rotRes.messagesAppended[1].content.includes('```2809-ui'));
  } finally {
    cleanup();
  }
});

test('Persistent vault key survives restart and key rotation with keyPersister, and backs up unreadable files', () => {
  const { dir, filePath, cleanup } = makeTempStore();
  const prevSecret = shipVmEncryption.getState();
  const savedEnvKey = process.env.SHIP_2809_VAULT_KEY;
  const savedEnvEpoch = process.env.SHIP_2809_VAULT_EPOCH;
  try {
    let persistedKey = 'persistent-test-vault-secret-2809-abcdef0123456789';
    let persistedEpoch = 1;

    shipVmEncryption.setKeyPersister((secret, epoch) => {
      persistedKey = secret;
      persistedEpoch = epoch;
    });
    shipVmEncryption.reinitializeFromEnv(persistedKey, persistedEpoch);

    const store1 = new ShipStateStore(dir);
    store1.appendMessage({
      id: 'msg-gptoss-persist-1',
      target: 'chan_gpt_oss',
      role: 'ship',
      senderName: 'GPT-OSS 20B (vLLM ONLY)',
      content: 'TRWAŁA_PAMIĘĆ_GPT_OSS_OK',
      ts: new Date().toISOString(),
      vpnSeq: 1,
      tunnelId: 'vpn-test',
      engine: 'vLLM LIVE · openai/gpt-oss-20b (LOCKED)',
    });

    // Simulate key rotation + server restart with persisted env values
    shipVmEncryption.rotateKeys();
    store1.resealVault();
    assert.equal(persistedEpoch, 2);

    // Re-init from persisted env (exact boot path)
    shipVmEncryption.reinitializeFromEnv(persistedKey, persistedEpoch);
    const store2 = new ShipStateStore(dir);
    const restored = store2.getMessages('chan_gpt_oss');
    assert.ok(restored.some((m) => m.content === 'TRWAŁA_PAMIĘĆ_GPT_OSS_OK' && m.senderName === 'GPT-OSS 20B (vLLM ONLY)'));

    // Simulate unreadable file -> verify non-destructive backup is created instead of silent wipe
    fs.writeFileSync(filePath, '{"format":"ship-2809-aead-cascade-v1","profile":"QUANTUM_CASCADE_MAX","keyEpoch":99,"aadContext":"broken","saltB64":"AAAA","outerIvB64":"AAAA","outerTagB64":"AAAA","ciphertextB64":"AAAA"}', 'utf8');
    const store3 = new ShipStateStore(dir);
    assert.ok(store3.getMessages().length > 0);
    const backupDir = path.join(dir, 'data', 'backups');
    assert.equal(fs.existsSync(backupDir), true);
    assert.ok(fs.readdirSync(backupDir).some((f) => f.startsWith('ship2809-state-unreadable-')));
  } finally {
    shipVmEncryption.setKeyPersister(null);
    if (savedEnvKey) {
      shipVmEncryption.reinitializeFromEnv(savedEnvKey, Number(savedEnvEpoch || '1'));
    } else if (prevSecret.keyEpoch > 0) {
      shipVmEncryption.rotateKeys();
    }
    cleanup();
  }
});

