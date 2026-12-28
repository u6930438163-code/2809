import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import { ClientVpnTunnel } from '../src/vpnClient.ts';
import { VpnEndToEndGateway } from './vpnTunnel.ts';

test('ClientVpnTunnel transparently re-establishes VPN E2E after VPN_TUNNEL_OFFLINE and respects manual disconnect', async () => {
  const gateway = new VpnEndToEndGateway();
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalFetch = globalThis.fetch;

  let handshakeCount = 0;
  let packetAttempts = 0;

  (globalThis as { window?: unknown }).window = {
    crypto: webcrypto,
    setTimeout,
    clearTimeout,
  };

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

    if (url === '/api/vpn/handshake') {
      handshakeCount += 1;
      const hs = await gateway.performHandshake(String(body.clientPublicKeyB64 || ''));
      const encryptedBootstrap = await gateway.encryptReply(hs.tunnel.tunnelId, 'chan_gpt_oss', {
        messages: [],
        auditLog: [],
        sessionToken: hs.sessionToken,
      });
      return new Response(
        JSON.stringify({
          ok: true,
          tunnel: hs.tunnel,
          serverPublicKeyB64: hs.serverPublicKeyB64,
          shipTelemetry: {},
          computerTelemetry: {},
          encryptedBootstrap,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url === '/api/vpn/disconnect') {
      const next = gateway.disconnectTunnel(typeof body.tunnelId === 'string' ? body.tunnelId : undefined);
      return new Response(JSON.stringify({ ok: true, tunnel: next }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url === '/api/vpn/packet') {
      packetAttempts += 1;
      // Simulate server restart / session expiry on the very first packet attempt
      if (packetAttempts === 1) {
        return new Response(
          JSON.stringify({
            ok: false,
            code: 'VPN_TUNNEL_OFFLINE',
            error: 'Tunel VPN E2E jest nieaktywny lub wygasł (403).',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      const dec = await gateway.decryptPacket(body as unknown as Parameters<VpnEndToEndGateway['decryptPacket']>[0]);
      const reply = await gateway.encryptReply(dec.session.tunnelId, 'chan_gpt_oss', {
        kind: 'pong',
        ok: true,
        tunnel: gateway.getPublicState(dec.session.tunnelId),
        shipTelemetry: {},
        computerTelemetry: {},
        messagesAppended: [],
      });
      return new Response(JSON.stringify({ ok: true, packet: reply }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: false }), { status: 404 });
  }) as typeof fetch;

  try {
    const client = new ClientVpnTunnel();
    await client.connect();
    assert.equal(handshakeCount, 1);
    assert.equal(client.isConnected(), true);

    // Concurrent connect() calls must deduplicate into one handshake
    const prevHandshakes = handshakeCount;
    await Promise.all([client.connect(), client.connect()]);
    assert.equal(handshakeCount, prevHandshakes + 1);

    // First packet hits simulated VPN_TUNNEL_OFFLINE -> auto-reconnects once & succeeds!
    const handshakesBeforeSend = handshakeCount;
    const res = await client.sendEncryptedAction('chan_gpt_oss', { kind: 'ping', target: 'chan_gpt_oss' });
    assert.equal(res.ok, true);
    assert.equal(packetAttempts, 2);
    assert.equal(handshakeCount, handshakesBeforeSend + 1);

    // Manual disconnect MUST NOT auto-reconnect
    await client.disconnect();
    assert.equal(client.isManuallyDisconnected(), true);
    assert.equal(client.isConnected(), false);
    await assert.rejects(() => client.sendEncryptedAction('chan_gpt_oss', { kind: 'ping', target: 'chan_gpt_oss' }));
    assert.equal(handshakeCount, handshakesBeforeSend + 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});
