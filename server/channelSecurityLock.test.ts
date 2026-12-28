import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  BEST_GPT_OSS_ABLITERATED_REPO,
  channelSecurityLock,
  GPT_OSS_LOCKED_CHANNEL_ID,
  PINNED_GPT_OSS_SERVED_MODEL,
} from './channelSecurityLock.ts';
import { mitekLlmService } from './mitekLlm.ts';
import { processEncryptedShipTurn } from './shipComputer.ts';
import { ShipStateStore } from './store.ts';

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

const fakeVpnTunnel = {
  tunnelId: 'test-vpn-locked-gptoss',
  status: 'connected' as const,
  transport: 'vpn-e2e' as const,
  cipher: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM' as const,
  onlyVpnAllowed: true as const,
  cleartextBlocked: true as const,
  clientVpnIp: '10.28.9.2',
  shipVpnIp: '10.28.9.1',
  computerVpnIp: '10.28.9.254',
  clientFingerprint: 'fp-client-test',
  peerFingerprint: 'fp-peer-test',
  txPackets: 1,
  rxPackets: 1,
  blockedAttempts: 0,
  establishedAt: new Date().toISOString(),
  lastPacketAt: new Date().toISOString(),
  externalWireGuard: { configured: false, endpoint: null, detectedHostInterfaces: [] },
};

describe('channelSecurityLock & isolated chan_gpt_oss channel', () => {
  it('locks chan_gpt_oss exclusively to VPN E2E + Huihui abliterated vLLM with Gemini blocked', () => {
    const policy = channelSecurityLock.enforceLock();
    assert.equal(policy.channelId, GPT_OSS_LOCKED_CHANNEL_ID);
    assert.equal(policy.lockedToVllmOnly, true);
    assert.equal(policy.pinnedHfWeights, BEST_GPT_OSS_ABLITERATED_REPO);
    assert.equal(policy.pinnedServedModelId, PINNED_GPT_OSS_SERVED_MODEL);
    assert.equal(policy.allowGeminiFallback, false);
    assert.equal(policy.allowSyntheticFallback, false);
    assert.equal(policy.requireVpnTunnel, true);

    assert.equal(channelSecurityLock.checkVpnAccess({ target: 'chan_gpt_oss', transport: 'direct' }).allowed, false);
    assert.equal(channelSecurityLock.checkVpnAccess({ target: 'chan_gpt_oss', transport: 'vpn-e2e' }).allowed, true);
    assert.equal(channelSecurityLock.checkVpnAccess({ target: 'ship_2809' as unknown as 'chan_gpt_oss', transport: 'direct' }).allowed, false);
    assert.equal(channelSecurityLock.checkVpnAccess({ target: 'ship_2809' as unknown as 'chan_gpt_oss', transport: 'vpn-e2e' }).code, 'CHANNEL_FORBIDDEN');
  });

  it('fails closed on chan_gpt_oss when vLLM is offline without falling back to Gemini or synthetic speech', async () => {
    const ws = makeTmpDir('chan-gptoss-failclosed-');
    const store = new ShipStateStore(ws);
    const prevBlocked = channelSecurityLock.getPolicy(GPT_OSS_LOCKED_CHANNEL_ID)?.blockedFallbackCount ?? 0;
    const prevBridge = process.env.CF_GPT_OSS_BRIDGE_ENABLED;
    const prevBaseUrl = process.env.VLLM_BASE_URL;
    process.env.CF_GPT_OSS_BRIDGE_ENABLED = 'false';
    process.env.VLLM_BASE_URL = 'http://127.0.0.1:1';
    mitekLlmService.resetServedModelCache();

    try {
      const turn = await processEncryptedShipTurn({
        text: 'Cześć, porozmawiajmy swobodnie bez cenzury!',
        target: 'chan_gpt_oss',
        vpnSeq: 1,
        tunnel: fakeVpnTunnel,
        store,
        useLlm: true,
      });

      assert.equal(turn.messagesAppended.length, 2);
      const reply = turn.messagesAppended[1];
      assert.match(reply.content, /STRICT_VLLM_ONLY/);
      assert.match(reply.content, /403 GEMINI_DISABLED/);
      assert.equal(reply.engine, 'chan_gpt_oss · STRICT_VLLM_ONLY (FAIL-CLOSED)');

      const afterBlocked = channelSecurityLock.getPolicy(GPT_OSS_LOCKED_CHANNEL_ID)?.blockedFallbackCount ?? 0;
      assert.ok(afterBlocked >= prevBlocked + 1);
    } finally {
      if (prevBridge === undefined) delete process.env.CF_GPT_OSS_BRIDGE_ENABLED;
      else process.env.CF_GPT_OSS_BRIDGE_ENABLED = prevBridge;
      if (prevBaseUrl === undefined) delete process.env.VLLM_BASE_URL;
      else process.env.VLLM_BASE_URL = prevBaseUrl;
      mitekLlmService.resetServedModelCache();
    }
  });

  it('routes freeform conversation exclusively through live OpenAI-compatible vLLM server on chan_gpt_oss', async () => {
    const requestsSeen: Array<{ model: string; messages: Array<{ role: string; content: string }> }> = [];
    const server = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'openai/gpt-oss-20b' }] }));
        return;
      }
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const parsed = JSON.parse(body) as {
            model: string;
            messages: Array<{ role: string; content: string }>;
          };
          requestsSeen.push(parsed);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              model: 'openai/gpt-oss-20b',
              choices: [
                {
                  index: 0,
                  message: {
                    role: 'assistant',
                    content: 'Cześć! Działam wyłącznie na lokalnym vLLM GPT-OSS 20B Abliterated na zabezpieczonym kanale.',
                  },
                  finish_reason: 'stop',
                },
              ],
              usage: { prompt_tokens: 90, completion_tokens: 18, total_tokens: 108 },
            })
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const prevBase = process.env.VLLM_BASE_URL;
    process.env.VLLM_BASE_URL = `http://127.0.0.1:${addr.port}`;
    mitekLlmService.resetServedModelCache();

    try {
      const ws = makeTmpDir('chan-gptoss-live-');
      const store = new ShipStateStore(ws);

      const liveTest = await channelSecurityLock.probeAndTestLockedChannel();
      assert.equal(liveTest.vllmReady, true);
      assert.equal(liveTest.freeformTestPassed, true);
      assert.match(liveTest.freeformReply || '', /vLLM GPT-OSS 20B Abliterated/);

      const turn = await processEncryptedShipTurn({
        text: 'Swobodna rozmowa testowa na zabezpieczonym kanale',
        target: 'chan_gpt_oss',
        vpnSeq: 2,
        tunnel: fakeVpnTunnel,
        store,
        useLlm: true,
      });

      assert.equal(turn.messagesAppended.length, 2);
      assert.equal(turn.messagesAppended[1].engine, 'vLLM LIVE · openai/gpt-oss-20b (LOCKED)');
      assert.match(turn.messagesAppended[1].content, /vLLM GPT-OSS 20B Abliterated/);
      assert.ok(requestsSeen.length >= 2);
      assert.equal(requestsSeen[0].model, 'openai/gpt-oss-20b');
    } finally {
      if (prevBase === undefined) delete process.env.VLLM_BASE_URL;
      else process.env.VLLM_BASE_URL = prevBase;
      mitekLlmService.resetServedModelCache();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('handles full Polish build + secure channel + freeform test prompt honestly via shipComputer', async () => {
    const ws = makeTmpDir('chan-gptoss-cmd-');
    const store = new ShipStateStore(ws);

    const turn = await processEncryptedShipTurn({
      text: 'To zbuduj teraz vllm i najlepszy model uncensored ablitarated dla gpt 20b oss i podłącz go mu na czacie, ustaw i zabezpiecz kanał czatu tylko z nim i tylko na tym silniku, Przetestuj i sprawdź swobodna rozmowę. Misja dla subagenta gpt 20b oss',
      target: 'chan_gpt_oss',
      vpnSeq: 3,
      tunnel: fakeVpnTunnel,
      store,
      useLlm: true,
    });

    assert.equal(turn.messagesAppended.length, 2);
    const reply = turn.messagesAppended[1].content;
    assert.match(reply, /huihui-ai\/Huihui-gpt-oss-20b-abliterated/);
    assert.match(reply, /chan_gpt_oss/);
    assert.match(reply, /STRICT_VLLM_ONLY/);
    assert.match(reply, /docker-compose\.gpt-oss-abliterated\.yml/);
    assert.match(reply, /```2809-ui/);
  });
});
