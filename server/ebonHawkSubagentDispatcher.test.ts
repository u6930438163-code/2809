import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { loadServerConfig } from './config';
import {
  dispatchCommandToEbonHawk28Subagent,
  getSubagentDispatchStatus,
  resetSubagentDispatchStateForTest,
  resolveDirectSubagentEndpoint,
  setSubagentDispatchMode,
} from './ebonHawkSubagentDispatcher';
import { resetBridgeStateForTest, setActiveBridgeMode } from './vesselBridge';

test('resolveDirectSubagentEndpoint normalizes URLs and blocks metadata/unsafe schemes', () => {
  assert.equal(resolveDirectSubagentEndpoint('https://ebon.example.com'), 'https://ebon.example.com/api/chat');
  assert.equal(
    resolveDirectSubagentEndpoint('http://10.8.0.28:3000/api/chat/'),
    'http://10.8.0.28:3000/api/chat'
  );
  assert.equal(resolveDirectSubagentEndpoint('file:///etc/passwd'), null);
  assert.equal(resolveDirectSubagentEndpoint('http://169.254.169.254/latest/meta-data/'), null);
  assert.equal(resolveDirectSubagentEndpoint('http://metadata.google.internal/'), null);
});

test('dispatchCommandToEbonHawk28Subagent routes AI Studio commands to direct ebon_hawk_28 subagent endpoint', async () => {
  resetSubagentDispatchStateForTest();
  const token = 'ebon-hawk-28-sovereign-agent-token-32chars';

  const srv = http.createServer((req, res) => {
    if (req.url !== '/api/chat' || req.method !== 'POST') {
      res.writeHead(404);
      res.end();
      return;
    }
    if (req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401);
      res.end();
      return;
    }
    let body = '';
    req.on('data', (c) => {
      body += c.toString('utf8');
    });
    req.on('end', () => {
      const parsed = JSON.parse(body) as { message: string };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          reply: `Wykonano na ebon_hawk_28: ${parsed.message}`,
          provider: 'ebon_hawk_28 Sovereign Agent',
          modelId: 'ebon_hawk_28-vllm-abliterated',
        })
      );
    });
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const cfg = {
      ...loadServerConfig(),
      vesselHost: 'ebon_hawk_28',
      vesselAgentUrl: `http://127.0.0.1:${port}`,
      vesselAgentToken: token,
      vesselMcpUrl: '',
      vesselMcpToken: '',
      vesselSshPrivateKey: '',
    };

    const res = await dispatchCommandToEbonHawk28Subagent({
      message: 'Sprawdź stan statku',
      history: [],
      cfg,
    });

    assert.equal(res.handled, true);
    assert.equal(res.route, 'EBON_HAWK_28_DIRECT_AGENT');
    assert.equal(res.reply, 'Wykonano na ebon_hawk_28: Sprawdź stan statku');
    assert.equal(res.fallbackActive, false);

    const status = getSubagentDispatchStatus(cfg);
    assert.equal(status.activeRoute, 'EBON_HAWK_28_DIRECT_AGENT');
    assert.equal(status.lastDispatchedRoute, 'EBON_HAWK_28_DIRECT_AGENT');
  } finally {
    resetSubagentDispatchStateForTest();
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

test('dispatchCommandToEbonHawk28Subagent routes via Hybrid MCP si_ask and fails closed in ship_strict mode', async () => {
  resetSubagentDispatchStateForTest();
  resetBridgeStateForTest();
  const mcpToken = 'ebon-hawk-28-hybrid-mcp-token-32chars-xyz';

  const srv = http.createServer((req, res) => {
    if (req.url !== '/api/mcp' || req.method !== 'POST') {
      res.writeHead(404);
      res.end();
      return;
    }
    if (req.headers.authorization !== `Bearer ${mcpToken}`) {
      res.writeHead(401);
      res.end();
      return;
    }
    let body = '';
    req.on('data', (c) => {
      body += c.toString('utf8');
    });
    req.on('end', () => {
      const rpc = JSON.parse(body) as { id: number; params?: { name?: string; arguments?: { question?: string } } };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: rpc.id,
          result: {
            answer: `MCP si_ask odpowiedź z ebon_hawk_28 dla: ${rpc.params?.arguments?.question}`,
            provider: 'ebon_hawk_28 MCP si_ask',
            modelId: 'gpt-oss-20b-abliterated',
          },
        })
      );
    });
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    setActiveBridgeMode('hybrid');
    const mcpCfg = {
      ...loadServerConfig(),
      vesselHost: 'ebon_hawk_28',
      vesselAgentUrl: '',
      vesselAgentToken: '',
      vesselMcpUrl: `http://127.0.0.1:${port}/api/mcp`,
      vesselMcpToken: mcpToken,
      vesselSshPrivateKey: '',
    };

    const mcpRes = await dispatchCommandToEbonHawk28Subagent({
      message: 'Uruchom analizę',
      history: [],
      cfg: mcpCfg,
    });

    assert.equal(mcpRes.handled, true);
    assert.equal(mcpRes.route, 'EBON_HAWK_28_HYBRID_MCP_SI_ASK');
    assert.match(mcpRes.reply || '', /MCP si_ask odpowiedź z ebon_hawk_28/);

    // Verify ship_strict fails closed when no ebon_hawk_28 secrets are configured
    setSubagentDispatchMode('ship_strict');
    const unconfiguredCfg = {
      ...loadServerConfig(),
      vesselHost: '',
      vesselSshUser: '',
      vesselSshPrivateKey: '',
      vesselAgentUrl: '',
      vesselAgentToken: '',
      vesselMcpUrl: '',
      vesselMcpToken: '',
      gptOssBaseUrl: '',
    };
    const strictRes = await dispatchCommandToEbonHawk28Subagent({
      message: 'Test strict',
      history: [],
      cfg: unconfiguredCfg,
    });
    assert.equal(strictRes.handled, true);
    assert.equal(strictRes.route, 'BLOCKED_SHIP_REQUIRED');
    assert.match(strictRes.error || '', /ship_strict/);
  } finally {
    resetSubagentDispatchStateForTest();
    resetBridgeStateForTest();
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
