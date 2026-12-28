import { webcrypto } from 'node:crypto';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  detectHostInterfaces,
  fromBase64,
  isNonVpnConnectionAttempt,
  isTrustedOrigin,
  toBase64,
  VpnEndToEndGateway,
  VpnPolicyError,
} from './vpnTunnel.ts';

const subtle = webcrypto.subtle;
const VPN_SALT = new TextEncoder().encode('ship-2809-vpn-e2e-salt-v1');

async function createClientVpnKey(tunnelId: string, clientPriv: webcrypto.CryptoKey, serverPubB64: string) {
  const serverRaw = fromBase64(serverPubB64);
  const serverPubKey = await subtle.importKey(
    'raw',
    serverRaw,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
  const sharedBits = await subtle.deriveBits({ name: 'ECDH', public: serverPubKey }, clientPriv, 256);
  const hkdfKey = await subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: VPN_SALT,
      info: new TextEncoder().encode(`ship-2809-tunnel:${tunnelId}`),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

describe('VPN End-to-End Cryptographic Gateway', () => {
  it('completes ECDH P-256 + HKDF-SHA256 handshake and AES-256-GCM bidirectional encrypted packets', async () => {
    const gateway = new VpnEndToEndGateway();
    const clientKp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const clientRaw = new Uint8Array(await subtle.exportKey('raw', clientKp.publicKey));

    const hs = await gateway.performHandshake(toBase64(clientRaw));
    assert.equal(hs.tunnel.status, 'connected');
    assert.equal(hs.tunnel.transport, 'vpn-e2e');
    assert.equal(hs.tunnel.onlyVpnAllowed, true);
    assert.equal(hs.tunnel.cleartextBlocked, true);

    const clientAesKey = await createClientVpnKey(hs.tunnel.tunnelId, clientKp.privateKey, hs.serverPublicKeyB64);

    // Encrypt client -> ship packet (seq=1)
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const packetNonce1 = 'nonce-test-seq-1-abcdef0123456789';
    const sentAtMs1 = Date.now();
    const aad = new TextEncoder().encode(`${hs.tunnel.tunnelId}:c2s:1:chan_gpt_oss:${packetNonce1}:${sentAtMs1}`);
    const plaintext = new TextEncoder().encode(JSON.stringify({ kind: 'chat', text: 'Raport statku 2809', target: 'chan_gpt_oss' }));
    const cipherBuf = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 }, clientAesKey, plaintext);

    const decrypted = await gateway.decryptPacket<{ kind: string; text: string }>({
      transport: 'vpn-e2e',
      tunnelId: hs.tunnel.tunnelId,
      seq: 1,
      iv: toBase64(iv),
      ciphertext: toBase64(new Uint8Array(cipherBuf)),
      target: 'chan_gpt_oss',
      packetNonce: packetNonce1,
      sentAtMs: sentAtMs1,
    });

    assert.equal(decrypted.payload.text, 'Raport statku 2809');

    // Replay seq=1 must be rejected with 403
    await assert.rejects(
      () =>
        gateway.decryptPacket({
          transport: 'vpn-e2e',
          tunnelId: hs.tunnel.tunnelId,
          seq: 1,
          iv: toBase64(iv),
          ciphertext: toBase64(new Uint8Array(cipherBuf)),
          target: 'chan_gpt_oss',
          packetNonce: packetNonce1,
          sentAtMs: sentAtMs1,
        }),
      (err: unknown) => err instanceof VpnPolicyError && err.code === 'VPN_REPLAY_REJECTED' && err.statusCode === 403
    );

    // Encrypt reply ship -> client and verify client can decrypt
    const replyPkt = await gateway.encryptReply(hs.tunnel.tunnelId, 'chan_gpt_oss', { ok: true, msg: 'Połączenie E2E aktywne' });
    const replyAad = new TextEncoder().encode(`${hs.tunnel.tunnelId}:s2c:${replyPkt.seq}:chan_gpt_oss`);
    const replyPlain = await subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(replyPkt.iv), additionalData: replyAad, tagLength: 128 },
      clientAesKey,
      fromBase64(replyPkt.ciphertext)
    );
    const decodedReply = JSON.parse(new TextDecoder().decode(replyPlain));
    assert.equal(decodedReply.msg, 'Połączenie E2E aktywne');

    // Disconnect tunnel -> subsequent packets must fail closed (403)
    const afterDisconnect = gateway.disconnectTunnel(hs.tunnel.tunnelId);
    assert.equal(afterDisconnect.status, 'disconnected');

    const iv2 = webcrypto.getRandomValues(new Uint8Array(12));
    const packetNonce2 = 'nonce-test-seq-2-abcdef0123456789';
    const sentAtMs2 = Date.now();
    const aad2 = new TextEncoder().encode(`${hs.tunnel.tunnelId}:c2s:2:chan_gpt_oss:${packetNonce2}:${sentAtMs2}`);
    const cipher2 = await subtle.encrypt({ name: 'AES-GCM', iv: iv2, additionalData: aad2, tagLength: 128 }, clientAesKey, plaintext);
    await assert.rejects(
      () =>
        gateway.decryptPacket({
          transport: 'vpn-e2e',
          tunnelId: hs.tunnel.tunnelId,
          seq: 2,
          iv: toBase64(iv2),
          ciphertext: toBase64(new Uint8Array(cipher2)),
          target: 'chan_gpt_oss',
          packetNonce: packetNonce2,
          sentAtMs: sentAtMs2,
        }),
      (err: unknown) => err instanceof VpnPolicyError && err.code === 'VPN_TUNNEL_OFFLINE' && err.statusCode === 403
    );
  });

  it('blocks non-VPN transports, legacy paths, and untrusted origins', () => {
    assert.equal(isNonVpnConnectionAttempt({ path: '/chat/send' }).blocked, true);
    assert.equal(isNonVpnConnectionAttempt({ path: '/terminal' }).blocked, true);
    assert.equal(isNonVpnConnectionAttempt({ path: '/si97/state' }).blocked, true);
    assert.equal(isNonVpnConnectionAttempt({ transport: 'http-cleartext' }).blocked, true);
    assert.equal(isNonVpnConnectionAttempt({ bypassVpn: true }).blocked, true);
    assert.equal(isNonVpnConnectionAttempt({ path: '/vpn/packet', transport: 'vpn-e2e' }).blocked, false);

    assert.equal(isTrustedOrigin('http://localhost:3000', 'localhost:3000'), true);
    assert.equal(isTrustedOrigin('https://evil-attacker.example', 'localhost:3000'), false);
  });
});

it('keeps telemetry available when the OS denies interface enumeration', () => {
  assert.deepEqual(detectHostInterfaces(() => { throw new Error('EPERM'); }), []);
});

it('rejects oversized handshake keys, malformed tunnelId format, and non-safe-integer seq numbers', async () => {
  const gateway = new VpnEndToEndGateway();
  await assert.rejects(
    () => gateway.performHandshake('A'.repeat(300)),
    (err: unknown) => err instanceof VpnPolicyError && err.code === 'VPN_HANDSHAKE_INVALID'
  );

  const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const raw = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  const hs = await gateway.performHandshake(toBase64(raw));

  assert.equal(gateway.hasActiveTunnel('invalid-id'), false);
  await assert.rejects(
    () =>
      gateway.decryptPacket({
        transport: 'vpn-e2e',
        tunnelId: hs.tunnel.tunnelId,
        seq: Number.MAX_SAFE_INTEGER + 1,
        iv: toBase64(new Uint8Array(12)),
        ciphertext: toBase64(new Uint8Array(32)),
        target: 'chan_gpt_oss',
        packetNonce: 'nonce-test-oversize-seq-123456',
        sentAtMs: Date.now(),
      }),
    (err: unknown) => err instanceof VpnPolicyError && err.code === 'VPN_REPLAY_REJECTED'
  );
});
