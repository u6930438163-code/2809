import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index';
import {
  DEFAULT_CLOUDFLARE_ACCOUNT_ID,
  ShipCloudflareBridge,
  validateConfiguredRemoteUrl,
} from './cloudflareBridge';
import type { CfExecutionContext, ShipWorkerEnv } from '../worker/types';

test('validateConfiguredRemoteUrl blocks non-HTTPS, credentials, and private/metadata SSRF hosts', () => {
  assert.equal(validateConfiguredRemoteUrl('http://api.cloudflare.com').ok, false);
  assert.equal(validateConfiguredRemoteUrl('https://169.254.169.254/latest').ok, false);
  assert.equal(validateConfiguredRemoteUrl('https://10.0.0.5/api').ok, false);
  assert.equal(validateConfiguredRemoteUrl('https://user:pass@ship-2809.workers.dev').ok, false);
  assert.equal(validateConfiguredRemoteUrl('https://ship-2809-edge.workers.dev').ok, true);
  assert.equal(
    validateConfiguredRemoteUrl('http://127.0.0.1:8787/mcp', { allowLocalDevLoopback: true }).ok,
    true
  );
});

test('ShipCloudflareBridge reports honest unconfigured status when tokens and URLs are absent', async () => {
  const savedKeys = [
    'CLOUDFLARE_API_TOKEN',
    'CLOUDFLARE_WORKER_URL',
    'MCP_SERVER_URL',
    'CLOUDFLARE_KV_NAMESPACE_ID',
    'CLOUDFLARE_D1_DATABASE_ID',
    'BACKEND_AUTH_TOKEN',
    'MCP_AUTH_TOKEN',
    'GITHUB_TOKEN',
  ];
  const prev: Record<string, string | undefined> = {};
  for (const k of savedKeys) {
    prev[k] = process.env[k];
    delete process.env[k];
  }

  try {
    const bridge = new ShipCloudflareBridge();
    const report = await bridge.probeEcosystem();
    assert.equal(report.accountId, DEFAULT_CLOUDFLARE_ACCOUNT_ID);
    assert.equal(report.tokenVerified, false);
    assert.equal(report.mcpHandshakeOk, false);
    assert.ok(report.missingSecrets.includes('CLOUDFLARE_API_TOKEN'));
    const r2Comp = report.components.find((c) => c.id === 'r2');
    const qComp = report.components.find((c) => c.id === 'queues_workflows');
    assert.equal(r2Comp?.status, 'UNAVAILABLE_PAID_OR_UNPROVISIONED');
    assert.equal(qComp?.status, 'UNAVAILABLE_PAID_OR_UNPROVISIONED');
    assert.equal(bridge.getRuntimeBackendToken().ephemeral, true);
  } finally {
    for (const k of savedKeys) {
      if (prev[k] !== undefined) process.env[k] = prev[k];
    }
  }
});

test('ShipCloudflareBridge performs real end-to-end Worker & MCP Streamable HTTP handshake against Worker fetch', async () => {
  const saved = {
    CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN,
    CLOUDFLARE_WORKER_URL: process.env.CLOUDFLARE_WORKER_URL,
    MCP_SERVER_URL: process.env.MCP_SERVER_URL,
    BACKEND_AUTH_TOKEN: process.env.BACKEND_AUTH_TOKEN,
    MCP_AUTH_TOKEN: process.env.MCP_AUTH_TOKEN,
    GITHUB_TOKEN: process.env.GITHUB_TOKEN,
  };

  process.env.CLOUDFLARE_API_TOKEN = 'cf-verified-mock-token';
  process.env.CLOUDFLARE_WORKER_URL = 'https://ship-2809-edge.workers.dev';
  process.env.MCP_SERVER_URL = 'https://ship-2809-edge.workers.dev/mcp';
  process.env.BACKEND_AUTH_TOKEN = 'backend-secret-2809-0000000000000000';
  process.env.MCP_AUTH_TOKEN = 'mcp-secret-2809-000000000000000000000';
  process.env.GITHUB_TOKEN = 'ghp_verifiedMockToken2809';

  const workerEnv: ShipWorkerEnv = {
    CLOUDFLARE_ACCOUNT_ID: '00112233445566778899aabbccddeeff',
    CLOUDFLARE_WORKER_NAME: 'ship-2809-edge',
    BACKEND_AUTH_TOKEN: 'backend-secret-2809-0000000000000000',
    MCP_AUTH_TOKEN: 'mcp-secret-2809-000000000000000000000',
    SHIP_AGENT_DO: {
      idFromName: () => ({ toString: () => 'fixture' }),
      get: () => ({ fetch: async () => Response.json({ allowed: true, retryAfterSeconds: 0 }) }),
    },
    SHIP_KV: {
      get: async () => null,
      put: async () => {},
      delete: async () => {},
      list: async () => ({ keys: [] }),
    },
  };
  const ctx: CfExecutionContext = { waitUntil: () => {}, passThroughOnException: () => {} };

  const customFetch: typeof fetch = async (input, init) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('https://api.cloudflare.com/client/v4/user/tokens/verify')) {
      return Response.json({ success: true, result: { status: 'active' } });
    }
    if (urlStr.startsWith('https://api.cloudflare.com/client/v4/accounts/')) {
      if (urlStr.includes('/r2/') || urlStr.includes('/queues')) {
        return Response.json({ success: false, errors: [{ message: 'Requires billing' }] }, { status: 403 });
      }
      return Response.json({ success: true, result: [] });
    }
    if (urlStr.startsWith('https://ship-2809-edge.workers.dev')) {
      return worker.fetch(new Request(urlStr, init), workerEnv, ctx);
    }
    if (urlStr === 'https://api.github.com/user') {
      return Response.json({ login: 'commander-2809' }, { headers: { 'x-ratelimit-remaining': '4999' } });
    }
    if (urlStr.startsWith('https://api.github.com/repos/u6930438163-code/2809/commits/')) {
      return Response.json({ sha: '1234567890abcdef' }, { headers: { 'x-ratelimit-remaining': '4999' } });
    }
    if (urlStr === 'https://api.github.com/repos/u6930438163-code/2809') {
      return Response.json(
        {
          full_name: 'u6930438163-code/2809',
          private: false,
          pushed_at: '2026-12-21T10:00:00Z',
          permissions: { admin: true, push: true, pull: true },
        },
        { headers: { 'x-ratelimit-remaining': '4999' } }
      );
    }
    return new Response('Not Found', { status: 404 });
  };

  try {
    const bridge = new ShipCloudflareBridge();
    const report = await bridge.probeEcosystem({ fetchImpl: customFetch });
    assert.equal(report.tokenVerified, true);
    assert.equal(report.mcpHandshakeOk, true);
    assert.equal(report.mcpToolsCount, 8);
    assert.equal(report.components.find((c) => c.id === 'worker')?.status, 'CONNECTED');
    assert.equal(report.components.find((c) => c.id === 'mcp')?.status, 'CONNECTED');
    assert.equal(report.components.find((c) => c.id === 'github_sync')?.status, 'CONNECTED');
    assert.equal(report.components.find((c) => c.id === 'r2')?.status, 'UNAVAILABLE_PAID_OR_UNPROVISIONED');

    const callRes = await bridge.invokeMcpTool('ship_diagnostics', {}, { fetchImpl: customFetch });
    assert.equal(callRes.ok, true);
    assert.equal((callRes.data as { workerName: string }).workerName, 'ship-2809-edge');
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('ShipCloudflareBridge normalizes KEY=value env values and isolates from unrelated platform workers', () => {
  const prevAcct = process.env.CLOUDFLARE_ACCOUNT_ID;
  const prevWorker = process.env.CLOUDFLARE_WORKER_NAME;
  const syntheticAcct = '00112233445566778899aabbccddeeff';
  process.env.CLOUDFLARE_ACCOUNT_ID = `CLOUDFLARE_ACCOUNT_ID=${syntheticAcct}`;
  process.env.CLOUDFLARE_WORKER_NAME = 'aistudio-new-backend';
  try {
    const bridge = new ShipCloudflareBridge();
    const summary = bridge.getEnvSummary();
    assert.equal(summary.accountId, syntheticAcct);
    assert.equal(summary.workerName, 'ship-2809-edge');
  } finally {
    if (prevAcct === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = prevAcct;
    if (prevWorker === undefined) delete process.env.CLOUDFLARE_WORKER_NAME;
    else process.env.CLOUDFLARE_WORKER_NAME = prevWorker;
  }
});
