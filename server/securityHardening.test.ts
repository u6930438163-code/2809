import assert from 'node:assert/strict';
import crypto, { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { executeShipAiTool, readWorkspaceFileSafe } from './aiTools.ts';
import { bastillaMitekEngine, BastillaMitekEngine } from './bastillaMitek.ts';
import { BastillaAiStudioSubagent, isBlockedProjectRelPath, scrubSecretsFromText } from './bastillaSubagent.ts';
import { BEST_GPT_OSS_ABLITERATED_REPO, channelSecurityLock, GPT_OSS_LOCKED_CHANNEL_ID } from './channelSecurityLock.ts';
import { shipGeminiChatEngine } from './geminiChatEngine.ts';
import { McpToolRegistry } from './mcpTools.ts';
import { MitekLlmService } from './mitekLlm.ts';
import { executeMitekTool } from './mitekTools.ts';
import { getProviderStatus, probeGemini } from './providerRouter.ts';
import { createSecurityHeadersMiddleware, redactConfiguredSecrets } from './security.ts';
import { processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';
import type { ChatTarget, VpnEncryptedPacket } from './types.ts';
import {
  fromBase64,
  isNonVpnConnectionAttempt,
  isStrictBrowserOrigin,
  isTrustedOrigin,
  toBase64,
  VpnEndToEndGateway,
  VpnPolicyError,
} from './vpnTunnel.ts';
import workerDefault from '../worker/index.ts';

const subtle = webcrypto.subtle;
const VPN_HKDF_SALT = new TextEncoder().encode('ship-2809-vpn-e2e-salt-v1');
const tmpDirs: string[] = [];

function makeTmpDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failures
    }
  }
});

async function createClientVpnKeyAndDerive(
  gateway: VpnEndToEndGateway
): Promise<{
  tunnelId: string;
  sessionToken: string;
  aesKey: webcrypto.CryptoKey;
  encrypt: (
    payload: unknown,
    opts?: {
      seq?: number;
      packetNonce?: string;
      sentAtMs?: number;
      target?: string;
      transport?: string;
      aadOverride?: string;
    }
  ) => Promise<VpnEncryptedPacket>;
}> {
  const clientKeys = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const clientRaw = new Uint8Array(await subtle.exportKey('raw', clientKeys.publicKey));
  const handshake = await gateway.performHandshake(toBase64(clientRaw));
  const serverRaw = fromBase64(handshake.serverPublicKeyB64);
  const serverPub = await subtle.importKey('raw', serverRaw, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
  const sharedBits = await subtle.deriveBits({ name: 'ECDH', public: serverPub }, clientKeys.privateKey, 256);
  const hkdfKey = await subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  const aesKey = await subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: VPN_HKDF_SALT,
      info: new TextEncoder().encode(`ship-2809-tunnel:${handshake.tunnel.tunnelId}`),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  let autoSeq = 0;
  return {
    tunnelId: handshake.tunnel.tunnelId,
    sessionToken: handshake.sessionToken,
    aesKey,
    async encrypt(payload, opts = {}) {
      const seq = opts.seq ?? ++autoSeq;
      const target = (opts.target ?? 'chan_gpt_oss') as ChatTarget;
      const packetNonce = opts.packetNonce ?? crypto.randomBytes(16).toString('base64url');
      const sentAtMs = opts.sentAtMs ?? Date.now();
      const iv = crypto.randomBytes(12);
      const aadText = opts.aadOverride ?? `${handshake.tunnel.tunnelId}:c2s:${seq}:${target}:${packetNonce}:${sentAtMs}`;
      const aad = new TextEncoder().encode(aadText);
      const ciphertext = new Uint8Array(
        await subtle.encrypt(
          { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
          aesKey,
          new TextEncoder().encode(JSON.stringify(payload))
        )
      );
      return {
        transport: (opts.transport ?? 'vpn-e2e') as 'vpn-e2e',
        tunnelId: handshake.tunnel.tunnelId,
        target,
        seq,
        packetNonce,
        sentAtMs,
        iv: toBase64(iv),
        ciphertext: toBase64(ciphertext),
      };
    },
  };
}

describe('Comprehensive Security Hardening & Bypass Resistance', () => {
  it('enforces VPN anti-replay (seq reuse, nonce reuse, timestamp expiry, tampered AAD, and forbidden channel)', async () => {
    const gateway = new VpnEndToEndGateway();
    const client = await createClientVpnKeyAndDerive(gateway);

    const p1 = await client.encrypt({ kind: 'ping', clientSentAtMs: Date.now() }, { seq: 1, packetNonce: 'nonce-unique-0001' });
    const dec1 = await gateway.decryptPacket(p1);
    assert.equal(dec1.session.tunnelId, client.tunnelId);

    // 1. Replay exact same packet (seq & nonce already used)
    await assert.rejects(
      () => gateway.decryptPacket(p1),
      (err: unknown) => err instanceof VpnPolicyError && err.statusCode === 403 && err.code === 'VPN_REPLAY_REJECTED'
    );

    // 2. Downgrade/equal seq even with new nonce
    const pSeqReuse = await client.encrypt({ kind: 'ping' }, { seq: 1, packetNonce: 'nonce-unique-0002' });
    await assert.rejects(
      () => gateway.decryptPacket(pSeqReuse),
      (err: unknown) => err instanceof VpnPolicyError && err.code === 'VPN_REPLAY_REJECTED'
    );

    // 3. Reused packetNonce even with higher seq
    const pNonceReuse = await client.encrypt({ kind: 'ping' }, { seq: 2, packetNonce: 'nonce-unique-0001' });
    await assert.rejects(
      () => gateway.decryptPacket(pNonceReuse),
      (err: unknown) => err instanceof VpnPolicyError && err.code === 'VPN_REPLAY_REJECTED'
    );

    // 4. Expired timestamp outside ±5 min window
    const expiredPacket = await client.encrypt(
      { kind: 'ping' },
      { seq: 3, packetNonce: 'nonce-unique-0003', sentAtMs: Date.now() - 10 * 60_000 }
    );
    await assert.rejects(
      () => gateway.decryptPacket(expiredPacket),
      (err: unknown) => err instanceof VpnPolicyError && err.code === 'VPN_PACKET_EXPIRED'
    );

    // 5. Tampered AAD / ciphertext integrity mismatch
    const tamperedAad = await client.encrypt(
      { kind: 'ping' },
      { seq: 4, packetNonce: 'nonce-unique-0004', aadOverride: `${client.tunnelId}:c2s:999:chan_gpt_oss:fake:1` }
    );
    await assert.rejects(
      () => gateway.decryptPacket(tamperedAad),
      (err: unknown) => err instanceof VpnPolicyError && err.code === 'VPN_AUTH_FAILED'
    );

    // 6. Legacy channel rejection inside outer envelope and inside encrypted payload
    const legacyOuter = await client.encrypt({ kind: 'ping' }, { seq: 5, target: 'ship_2809' });
    await assert.rejects(
      () => gateway.decryptPacket(legacyOuter),
      (err: unknown) => err instanceof VpnPolicyError && err.code === 'CHANNEL_FORBIDDEN'
    );

    const legacyInner = await client.encrypt({ kind: 'ping', target: 'bridge' }, { seq: 6, target: 'chan_gpt_oss' });
    await assert.rejects(
      () => gateway.decryptPacket(legacyInner),
      (err: unknown) => err instanceof VpnPolicyError && err.code === 'CHANNEL_FORBIDDEN'
    );
  });

  it('enforces Bearer sessionToken, encrypted bootstrap delivery, Direct Mode 403 block, and strict /ws Origin + auth + disconnect', async () => {
    const gateway = new VpnEndToEndGateway();
    const app = express();
    app.use(createSecurityHeadersMiddleware(false));
    app.use(express.json({ limit: '256kb' }));

    const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
    const wsToTunnel = new Map<WebSocket, string>();

    app.use('/api', (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        if (!isTrustedOrigin(req.headers.origin, req.headers.host, req.headers['x-forwarded-host'] as string | undefined)) {
          res.status(403).json({ ok: false, code: 'UNTRUSTED_ORIGIN' });
          return;
        }
      }
      const p = req.path.toLowerCase();
      if (p === '/chat' || p.startsWith('/chat/') || p === '/factory-reset') {
        res.status(403).json({ ok: false, code: 'VPN_E2E_REQUIRED' });
        return;
      }
      next();
    });

    app.post('/api/vpn/handshake', async (req, res) => {
      if (req.body?.transport !== 'vpn-e2e') {
        res.status(403).json({ ok: false, code: 'VPN_E2E_REQUIRED' });
        return;
      }
      const hs = await gateway.performHandshake(String(req.body?.clientPublicKeyB64 || ''));
      const encryptedBootstrap = await gateway.encryptReply(hs.tunnel.tunnelId, 'chan_gpt_oss', {
        sessionToken: hs.sessionToken,
      });
      // Session token is NEVER returned in cleartext JSON outside encryptedBootstrap
      res.json({
        ok: true,
        tunnel: gateway.getPublicState(hs.tunnel.tunnelId),
        serverPublicKeyB64: hs.serverPublicKeyB64,
        encryptedBootstrap,
      });
    });

    app.get('/api/telemetry', (req, res) => {
      const session = gateway.authenticateBearerToken(req.headers.authorization);
      if (!session) {
        res.status(401).json({ ok: false, code: 'VPN_SESSION_UNAUTHORIZED' });
        return;
      }
      res.json({ ok: true, tunnelId: session.tunnelId });
    });

    app.post('/api/vpn/disconnect', (req, res) => {
      const tunnelId = typeof req.body?.tunnelId === 'string' ? req.body.tunnelId.trim() : '';
      const session = tunnelId ? gateway.authenticateSession(tunnelId, req.headers.authorization) : null;
      if (req.body?.transport !== 'vpn-e2e' || !session) {
        res.status(403).json({ ok: false, code: 'VPN_DISCONNECT_UNAUTHORIZED' });
        return;
      }
      gateway.disconnectTunnel(tunnelId);
      for (const [clientWs, tid] of wsToTunnel.entries()) {
        if (tid === tunnelId) {
          wsToTunnel.delete(clientWs);
          clientWs.close(4003, 'VPN tunnel disconnected');
        }
      }
      res.json({ ok: true });
    });

    const server = http.createServer(app);
    server.on('upgrade', (req, socket, head) => {
      if ((req.url || '/').split('?')[0] !== '/ws') {
        socket.destroy();
        return;
      }
      if (!isStrictBrowserOrigin(req.headers.origin, req.headers.host, req.headers['x-forwarded-host'] as string | undefined)) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });

    wss.on('connection', (ws) => {
      let authenticated = false;
      ws.on('message', (raw) => {
        if (authenticated) return;
        try {
          const parsed = JSON.parse(String(raw)) as { type?: string; tunnelId?: string; token?: string };
          if (parsed.type === 'auth' && gateway.authenticateSession(parsed.tunnelId || '', parsed.token)) {
            authenticated = true;
            wsToTunnel.set(ws, parsed.tunnelId!);
            ws.send(JSON.stringify({ type: 'telemetry', tunnelId: parsed.tunnelId }));
            return;
          }
        } catch {
          // ignore invalid frame
        }
        ws.close(4003, 'VPN auth rejected');
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const originHeader = baseUrl;

    try {
      // 1. Direct Mode paths fail closed with 403
      for (const pathName of ['/api/chat', '/api/chat/history', '/api/chat/clear', '/api/factory-reset']) {
        const res = await fetch(`${baseUrl}${pathName}`, {
          method: pathName === '/api/chat/history' ? 'GET' : 'POST',
          headers: { Origin: originHeader, 'Content-Type': 'application/json' },
          body: pathName === '/api/chat/history' ? undefined : '{}',
        });
        assert.equal(res.status, 403, `${pathName} must return 403 VPN_E2E_REQUIRED`);
        const json = (await res.json()) as { code: string };
        assert.equal(json.code, 'VPN_E2E_REQUIRED');
      }

      // 2. Untrusted Origin rejected on POST
      const badOriginRes = await fetch(`${baseUrl}/api/vpn/handshake`, {
        method: 'POST',
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ transport: 'vpn-e2e' }),
      });
      assert.equal(badOriginRes.status, 403);

      // 3. Handshake does NOT expose sessionToken in cleartext; only inside encryptedBootstrap
      const clientKeys = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
      const clientRaw = new Uint8Array(await subtle.exportKey('raw', clientKeys.publicKey));
      const hsRes = await fetch(`${baseUrl}/api/vpn/handshake`, {
        method: 'POST',
        headers: { Origin: originHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify({ transport: 'vpn-e2e', clientPublicKeyB64: toBase64(clientRaw) }),
      });
      assert.equal(hsRes.status, 200);
      const hsJson = (await hsRes.json()) as {
        tunnel: { tunnelId: string };
        serverPublicKeyB64: string;
        sessionToken?: string;
        encryptedBootstrap: { iv: string; ciphertext: string; seq: number; target: string };
      };
      assert.equal(hsJson.sessionToken, undefined, 'Cleartext response must not include sessionToken');

      const serverPub = await subtle.importKey(
        'raw',
        fromBase64(hsJson.serverPublicKeyB64),
        { name: 'ECDH', namedCurve: 'P-256' },
        true,
        []
      );
      const sharedBits = await subtle.deriveBits({ name: 'ECDH', public: serverPub }, clientKeys.privateKey, 256);
      const hkdfKey = await subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
      const clientAes = await subtle.deriveKey(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: VPN_HKDF_SALT,
          info: new TextEncoder().encode(`ship-2809-tunnel:${hsJson.tunnel.tunnelId}`),
        },
        hkdfKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
      const bootPlain = await subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: fromBase64(hsJson.encryptedBootstrap.iv),
          additionalData: new TextEncoder().encode(
            `${hsJson.tunnel.tunnelId}:s2c:${hsJson.encryptedBootstrap.seq}:${hsJson.encryptedBootstrap.target}`
          ),
          tagLength: 128,
        },
        clientAes,
        fromBase64(hsJson.encryptedBootstrap.ciphertext)
      );
      const boot = JSON.parse(new TextDecoder().decode(bootPlain)) as { sessionToken: string };
      assert.ok(boot.sessionToken && boot.sessionToken.length >= 20);

      // 4. Bearer enforcement on /api/telemetry & /api/vpn/disconnect
      const unauthTel = await fetch(`${baseUrl}/api/telemetry`);
      assert.equal(unauthTel.status, 401);

      const authTel = await fetch(`${baseUrl}/api/telemetry`, {
        headers: { Authorization: `Bearer ${boot.sessionToken}` },
      });
      assert.equal(authTel.status, 200);

      const unauthDisc = await fetch(`${baseUrl}/api/vpn/disconnect`, {
        method: 'POST',
        headers: { Origin: originHeader, 'Content-Type': 'application/json', Authorization: 'Bearer forged-token' },
        body: JSON.stringify({ transport: 'vpn-e2e', tunnelId: hsJson.tunnel.tunnelId }),
      });
      assert.equal(unauthDisc.status, 403);

      // 5. WebSocket rejects missing/untrusted Origin at upgrade
      await assert.rejects(
        () =>
          new Promise<void>((resolve, reject) => {
            const wsBad = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: 'https://evil.example' } });
            wsBad.on('error', reject);
            wsBad.on('open', () => {
              wsBad.close();
              resolve();
            });
          })
      );

      // 6. WebSocket closes invalid auth frame with code 4003
      const wsWrongAuthCode = await new Promise<number>((resolve, reject) => {
        const wsBadAuth = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: originHeader } });
        wsBadAuth.on('open', () => wsBadAuth.send(JSON.stringify({ type: 'auth', tunnelId: hsJson.tunnel.tunnelId, token: 'bad' })));
        wsBadAuth.on('close', (code) => resolve(code));
        wsBadAuth.on('error', reject);
      });
      assert.equal(wsWrongAuthCode, 4003);

      // 7. WebSocket accepts valid auth, then disconnects cleanly with 4003 when /api/vpn/disconnect is called
      const wsValidClosedCode = await new Promise<number>((resolve, reject) => {
        const wsGood = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: originHeader } });
        wsGood.on('open', () => {
          wsGood.send(JSON.stringify({ type: 'auth', tunnelId: hsJson.tunnel.tunnelId, token: boot.sessionToken }));
        });
        wsGood.on('message', async (msg) => {
          const parsed = JSON.parse(String(msg)) as { type?: string };
          if (parsed.type === 'telemetry') {
            const discRes = await fetch(`${baseUrl}/api/vpn/disconnect`, {
              method: 'POST',
              headers: {
                Origin: originHeader,
                'Content-Type': 'application/json',
                Authorization: `Bearer ${boot.sessionToken}`,
              },
              body: JSON.stringify({ transport: 'vpn-e2e', tunnelId: hsJson.tunnel.tunnelId }),
            });
            assert.equal(discRes.status, 200);
          }
        });
        wsGood.on('close', (code) => resolve(code));
        wsGood.on('error', reject);
      });
      assert.equal(wsValidClosedCode, 4003);
    } finally {
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('locks channel to chan_gpt_oss, disables Gemini (403), forces GPT-OSS 20B across LLM/MCP/Worker, and fails closed', async () => {
    // 1. Gemini disabled across engine & provider router
    await assert.rejects(
      () =>
        shipGeminiChatEngine.generateReply({
          text: 'hello',
          target: 'chan_gpt_oss',
          history: [],
          diagnostics: bastillaMitekEngine.runDiagnostics(),
          memoryEntries: [],
          workerRunning: true,
          workerSucceeded: 0,
          daemonRunning: true,
          daemonCycles: 0,
        }),
      (err: unknown) => (err as { statusCode?: number; code?: string }).statusCode === 403 && (err as { code?: string }).code === 'GEMINI_DISABLED'
    );
    const gemProbe = await probeGemini();
    assert.equal(gemProbe.state, 'UNCONFIGURED');
    assert.match(gemProbe.error || '', /disabled|GPT-OSS 20B/i);
    assert.equal(getProviderStatus().primaryProvider, 'vllm');
    assert.equal(getProviderStatus().fallbackProvider, 'none');
    assert.equal(getProviderStatus().autoFallback, false);

    // 2. isNonVpnConnectionAttempt & channelSecurityLock reject direct mode & non-chan_gpt_oss channels
    assert.equal(isNonVpnConnectionAttempt({ path: '/api/chat', transport: 'direct' }).blocked, true);
    assert.equal(channelSecurityLock.checkVpnAccess({ target: GPT_OSS_LOCKED_CHANNEL_ID, transport: 'vpn-e2e' }).allowed, true);
    assert.equal(channelSecurityLock.checkVpnAccess({ target: 'ship_2809' as unknown as 'chan_gpt_oss', transport: 'vpn-e2e' }).code, 'CHANNEL_FORBIDDEN');

    const wsDir = makeTmpDir('sec-channel-');
    const store = new ShipStateStore(wsDir);
    const gateway = new VpnEndToEndGateway();
    await assert.rejects(
      () =>
        processEncryptedShipTurn({
          text: 'test',
          target: 'bridge' as unknown as 'chan_gpt_oss',
          vpnSeq: 1,
          tunnel: gateway.getPublicState(),
          store,
        }),
      (err: unknown) => (err as { code?: string }).code === 'CHANNEL_FORBIDDEN'
    );

    // 3. MitekLlmService enforces GPT-OSS 20B only and sends VLLM_API_KEY Authorization header
    const seenHeaders: Array<string | undefined> = [];
    const rejectOtherModelFetch: typeof fetch = async (url, init) => {
      const hdrs = (init?.headers || {}) as Record<string, string>;
      seenHeaders.push(hdrs.Authorization ?? hdrs.authorization);
      if (String(url).endsWith('/v1/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'gpt-4o-mini' }] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };
    const prevKey = process.env.VLLM_API_KEY;
    const prevBridge = process.env.CF_GPT_OSS_BRIDGE_ENABLED;
    process.env.VLLM_API_KEY = 'vllm-test-secret-token-xyz';
    process.env.CF_GPT_OSS_BRIDGE_ENABLED = 'false';
    try {
      const svc = new MitekLlmService();
      await assert.rejects(
        () =>
          svc.generateReply({
            text: 'hello',
            target: 'chan_gpt_oss',
            history: [],
            diagnostics: bastillaMitekEngine.runDiagnostics(),
            memoryEntries: [],
            workerRunning: true,
            workerSucceeded: 0,
            daemonRunning: true,
            daemonCycles: 0,
            transport: rejectOtherModelFetch,
            baseUrlOverride: 'http://127.0.0.1:8199',
          }),
        (err: unknown) => (err as { code?: string }).code === 'MODEL_FORBIDDEN' || (err as { code?: string }).code === 'VLLM_MODEL_MISSING'
      );
      assert.equal(seenHeaders[0], 'Bearer vllm-test-secret-token-xyz');
    } finally {
      if (prevKey === undefined) delete process.env.VLLM_API_KEY;
      else process.env.VLLM_API_KEY = prevKey;
      if (prevBridge === undefined) delete process.env.CF_GPT_OSS_BRIDGE_ENABLED;
      else process.env.CF_GPT_OSS_BRIDGE_ENABLED = prevBridge;
    }

    // 4. MCP si_ask rejects spoofed model parameter (strict schema) and locks to GPT-OSS 20B
    const prevAsk = process.env.MCP_SI_ASK_ENABLED;
    process.env.MCP_SI_ASK_ENABLED = 'true';
    const engine = new BastillaMitekEngine(wsDir, 'mcp-sec.sqlite');
    try {
      let seenQuestion = '';
      const reg = new McpToolRegistry(wsDir, engine, fetch, async (q) => {
        seenQuestion = q;
        return {
          reply: 'ok',
          provider: 'vllm',
          model: 'openai/gpt-oss-20b',
          latencyMs: 1,
          fallbackReason: null,
          toolsInvoked: [],
          source: 'gpt-oss',
        };
      });
      await assert.rejects(
        () => reg.call('si_ask', { question: 'Status?', model: 'gemini-3.5-flash-lite' }, false),
        /Unknown argument/
      );
      const mcpOut = (await reg.call('si_ask', { question: 'Status?' }, false)) as {
        provider: string;
        model: string;
      };
      assert.equal(mcpOut.provider, 'vllm');
      assert.equal(mcpOut.model, 'openai/gpt-oss-20b');
      assert.equal(seenQuestion, 'Status?');
    } finally {
      if (prevAsk === undefined) delete process.env.MCP_SI_ASK_ENABLED;
      else process.env.MCP_SI_ASK_ENABLED = prevAsk;
      engine.close();
    }

    // 5. Cloudflare Worker enforces edge 403 fail-closed on direct routes, auth on /api/vpn/status, chan_gpt_oss + openai/gpt-oss-20b lock, and SSRF block
    const dummyCtx = {
      waitUntil: () => undefined,
      passThroughOnException: () => undefined,
    } as unknown as Parameters<typeof workerDefault.fetch>[2];

    const allowDo = {
      idFromName: () => 'do-id',
      get: () => ({
        fetch: async () => new Response(JSON.stringify({ allowed: true, retryAfterSeconds: 0 }), { status: 200 }),
      }),
    };
    const backendTok = 'worker-backend-token-12345678901234567890';
    const workerEnv = {
      BACKEND_AUTH_TOKEN: backendTok,
      MCP_AUTH_TOKEN: 'worker-mcp-token-12345678901234567890',
      CF_AI_GATEWAY_URL: 'http://127.0.0.1:8100/v1',
      SHIP_AGENT_DO: allowDo,
    } as unknown as Parameters<typeof workerDefault.fetch>[1];

    const edgeChat = await workerDefault.fetch(
      new Request('https://ship2809.example/api/chat', { method: 'POST', body: '{}' }),
      workerEnv,
      dummyCtx
    );
    assert.equal(edgeChat.status, 403);
    assert.equal(((await edgeChat.json()) as { code: string }).code, 'VPN_E2E_REQUIRED');

    const edgeUnauthStatus = await workerDefault.fetch(
      new Request('https://ship2809.example/api/vpn/status'),
      workerEnv,
      dummyCtx
    );
    assert.equal(edgeUnauthStatus.status, 401);

    const edgeAuthStatus = await workerDefault.fetch(
      new Request('https://ship2809.example/api/vpn/status', {
        headers: { Authorization: `Bearer ${backendTok}` },
      }),
      workerEnv,
      dummyCtx
    );
    assert.equal(edgeAuthStatus.status, 200);
    const edgeStatusJson = (await edgeAuthStatus.json()) as {
      channelLocked: string;
      modelLocked: string;
      computerTelemetry: { chatModel: { modelId: string } };
    };
    assert.equal(edgeStatusJson.channelLocked, 'chan_gpt_oss');
    assert.equal(edgeStatusJson.modelLocked, 'openai/gpt-oss-20b');
    assert.equal(edgeStatusJson.computerTelemetry.chatModel.modelId, 'openai/gpt-oss-20b');

    const edgeSsrf = await workerDefault.fetch(
      new Request('https://ship2809.example/api/cf/ai-gateway/probe', {
        method: 'POST',
        headers: { Authorization: `Bearer ${backendTok}` },
      }),
      workerEnv,
      dummyCtx
    );
    assert.equal(edgeSsrf.status, 400);
    assert.equal(((await edgeSsrf.json()) as { code: string }).code, 'SSRF_BLOCKED');
  });

  it('isolates mutating system tools by default, blocks SQLite/vault/secret reads, scrubs secrets, and removes hardcoded Cloudflare IDs', async () => {
    const ws = makeTmpDir('sec-tools-');
    const prevAllow = process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS;
    delete process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS;
    try {
      // 1. Mutating tools isolated in both aiTools and mitekTools
      const blockedRoot = (await executeShipAiTool('root_console_exec', { command: 'whoami' }, { workspaceRoot: ws })) as {
        ok: boolean;
        code?: string;
      };
      assert.equal(blockedRoot.ok, false);
      assert.equal(blockedRoot.code, 'TOOL_ISOLATED_READ_ONLY');

      const blockedWrite = (await executeShipAiTool(
        'workspace_write_file',
        { path: 'src/hack.ts', content: 'export const x = 1;' },
        { workspaceRoot: ws }
      )) as { ok: boolean; code?: string };
      assert.equal(blockedWrite.ok, false);
      assert.equal(blockedWrite.code, 'TOOL_ISOLATED_READ_ONLY');

      const engine = new BastillaMitekEngine(ws, 'tools-iso.sqlite');
      try {
        const blockedMem = await executeMitekTool(
          'mitek_memory_save',
          { key: 'evil', value: '123' },
          { mitekEngine: engine, workspaceRoot: ws }
        );
        assert.equal((blockedMem.result as { ok: boolean; code?: string }).ok, false);
        assert.equal((blockedMem.result as { ok: boolean; code?: string }).code, 'TOOL_ISOLATED_READ_ONLY');

        // 2. pdf_generate_project stays available even when mutating tools are isolated
        const pdfRes = await executeMitekTool(
          'pdf_generate_project',
          {
            title: 'Raport Bezpieczeństwa',
            summary: 'Test PDF przy izolacji narzędzi.',
            sections: [{ heading: 'Sekcja 1', body: 'Treść testowa weryfikacji PDF.' }],
          },
          { mitekEngine: engine, workspaceRoot: ws }
        );
        assert.equal((pdfRes.result as { ok: boolean }).ok, true);
      } finally {
        engine.close();
      }

      // 3. Sensitive DB / vault / key / env paths blocked for both read and write
      for (const rel of [
        '.env',
        '.env.local',
        'data/knowledge.sqlite',
        'data/knowledge.sqlite-wal',
        'data/test.db',
        'data/.vault-key',
        'data/vault-store.json',
        '.git/config',
      ]) {
        assert.equal(isBlockedProjectRelPath(rel, false), true, `${rel} must be blocked from read`);
        assert.equal(isBlockedProjectRelPath(rel, true), true, `${rel} must be blocked from write`);
      }

      fs.mkdirSync(path.join(ws, 'data'), { recursive: true });
      fs.writeFileSync(path.join(ws, 'data', 'secret.sqlite'), 'SQLite secret bytes');
      assert.equal(readWorkspaceFileSafe(ws, 'data/secret.sqlite').ok, false);
      const sub = new BastillaAiStudioSubagent(ws);
      assert.equal(sub.writeFile('data/secret.sqlite', 'overwrite').ok, false);

      // 4. Secret redaction scrubs tokens across redactConfiguredSecrets & scrubSecretsFromText
      const prevCf = process.env.CLOUDFLARE_API_TOKEN;
      process.env.CLOUDFLARE_API_TOKEN = 'cf_live_test_secret_abcdef_987654321';
      try {
        const cleaned1 = redactConfiguredSecrets('Failure with token cf_live_test_secret_abcdef_987654321 here');
        const cleaned2 = scrubSecretsFromText('Trace token=cf_live_test_secret_abcdef_987654321 end');
        assert.equal(cleaned1.includes('cf_live_test_secret_abcdef_987654321'), false);
        assert.equal(cleaned2.includes('cf_live_test_secret_abcdef_987654321'), false);
      } finally {
        if (prevCf === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
        else process.env.CLOUDFLARE_API_TOKEN = prevCf;
      }

      // 5. Verify pinned weights constant matches GPT-OSS 20B abliterated and zero hardcoded account ID remains in repo source
      assert.equal(BEST_GPT_OSS_ABLITERATED_REPO, 'huihui-ai/Huihui-gpt-oss-20b-abliterated');
      const sourceFiles = ['server/cloudflareBridge.ts', 'server/cfGptOssBridge.ts', 'wrangler.jsonc'];
      for (const rel of sourceFiles) {
        const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
        assert.equal(content.includes('8b4fc8cc0b4ff64c37b130683d86face'), false, `${rel} must not contain hardcoded Cloudflare Account ID`);
      }
    } finally {
      if (prevAllow === undefined) delete process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS;
      else process.env.SHIP_ALLOW_MUTATING_CHAT_TOOLS = prevAllow;
    }
  });
});
