import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { loadServerConfig } from './config';
import {
  callRemoteVesselMcpTool,
  evaluateHybridBridgeState,
  probeRemoteMcpDirect,
  resetBridgeStateForTest,
  resolveRemoteMcpEndpoint,
  setActiveBridgeMode,
} from './vesselBridge';

test('resolveRemoteMcpEndpoint normalizes bare hosts, /api/mcp, /mcp and rejects unsafe URLs', () => {
  const bare = resolveRemoteMcpEndpoint('https://ebon.example.com/');
  assert.deepEqual(bare, {
    mcpEndpoint: 'https://ebon.example.com/api/mcp',
    healthEndpoint: 'https://ebon.example.com/api/health',
    origin: 'https://ebon.example.com',
  });

  const apiMcp = resolveRemoteMcpEndpoint('http://10.8.0.28:3000/api/mcp/');
  assert.deepEqual(apiMcp, {
    mcpEndpoint: 'http://10.8.0.28:3000/api/mcp',
    healthEndpoint: 'http://10.8.0.28:3000/api/health',
    origin: 'http://10.8.0.28:3000',
  });

  const shortMcp = resolveRemoteMcpEndpoint('https://edge.example.com/mcp');
  assert.deepEqual(shortMcp, {
    mcpEndpoint: 'https://edge.example.com/mcp',
    healthEndpoint: 'https://edge.example.com/health',
    origin: 'https://edge.example.com',
  });

  // SSRF / protocol safety checks
  assert.equal(resolveRemoteMcpEndpoint('file:///etc/passwd'), null);
  assert.equal(resolveRemoteMcpEndpoint('javascript:alert(1)'), null);
  assert.equal(resolveRemoteMcpEndpoint('http://169.254.169.254/latest/meta-data/'), null);
  assert.equal(resolveRemoteMcpEndpoint('http://metadata.google.internal/computeMetadata/v1/'), null);
});

test('evaluateHybridBridgeState classifies Dual-Active, SSH-Tunneled MCP, single-channel, and missing secrets', () => {
  assert.deepEqual(
    evaluateHybridBridgeState({
      preferredMode: 'hybrid',
      sshConfigured: true,
      sshConnected: true,
      directMcpConfigured: true,
      directMcpConnected: true,
      tunnelMcpConnected: false,
    }),
    {
      effectiveState: 'HYBRID_DUAL_ACTIVE',
      allOperational: true,
      mcpTransport: 'direct_http',
      hybridActive: true,
    }
  );

  assert.deepEqual(
    evaluateHybridBridgeState({
      preferredMode: 'hybrid',
      sshConfigured: true,
      sshConnected: true,
      directMcpConfigured: false,
      directMcpConnected: false,
      tunnelMcpConnected: true,
    }),
    {
      effectiveState: 'HYBRID_SSH_TUNNEL_MCP',
      allOperational: true,
      mcpTransport: 'ssh_tunnel',
      hybridActive: true,
    }
  );

  assert.deepEqual(
    evaluateHybridBridgeState({
      preferredMode: 'ssh',
      sshConfigured: true,
      sshConnected: true,
      directMcpConfigured: true,
      directMcpConnected: true,
      tunnelMcpConnected: false,
    }),
    {
      effectiveState: 'SSH_ONLY_ACTIVE',
      allOperational: true,
      mcpTransport: 'none',
      hybridActive: false,
    }
  );

  assert.deepEqual(
    evaluateHybridBridgeState({
      preferredMode: 'mcp',
      sshConfigured: true,
      sshConnected: false,
      directMcpConfigured: true,
      directMcpConnected: true,
      tunnelMcpConnected: false,
    }),
    {
      effectiveState: 'MCP_ONLY_ACTIVE',
      allOperational: true,
      mcpTransport: 'direct_http',
      hybridActive: false,
    }
  );

  assert.deepEqual(
    evaluateHybridBridgeState({
      preferredMode: 'hybrid',
      sshConfigured: false,
      sshConnected: false,
      directMcpConfigured: false,
      directMcpConnected: false,
      tunnelMcpConnected: false,
    }),
    {
      effectiveState: 'AWAITING_SECRETS',
      allOperational: false,
      mcpTransport: 'none',
      hybridActive: false,
    }
  );
});

test('probeRemoteMcpDirect and callRemoteVesselMcpTool perform live JSON-RPC 2.0 auth handshake and fail closed on 401', async () => {
  resetBridgeStateForTest();
  const validToken = 'test-ebon-hawk-28-mcp-bearer-token-32chars';

  const srv = http.createServer((req, res) => {
    if (req.url !== '/api/mcp' || req.method !== 'POST') {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    if (req.headers.authorization !== `Bearer ${validToken}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }
    let body = '';
    req.on('data', (c) => {
      body += c.toString('utf8');
    });
    req.on('end', () => {
      const rpc = JSON.parse(body) as { id: string | number; method: string; params?: { name?: string } };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (rpc.method === 'initialize') {
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: { protocolVersion: '2024-11-05', serverInfo: { name: 'ebon-hawk-28-mcp' } },
          })
        );
      } else if (rpc.method === 'tools/list') {
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: { tools: [{ name: 'host_inspect' }, { name: 'si_ask' }] },
          })
        );
      } else if (rpc.method === 'tools/call') {
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: { ok: true, executedTool: rpc.params?.name, ship: 'ebon_hawk_28' },
          })
        );
      }
    });
  });

  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  try {
    const baseCfg = loadServerConfig();
    const okCfg = {
      ...baseCfg,
      vesselMcpUrl: `http://127.0.0.1:${port}/api/mcp`,
      vesselMcpToken: validToken,
      vesselBridgeMode: 'hybrid' as const,
    };

    const probeOk = await probeRemoteMcpDirect(okCfg, 3000);
    assert.equal(probeOk.connected, true);
    assert.equal(probeOk.toolsCount, 2);
    assert.equal(probeOk.protocolVersion, '2024-11-05');

    setActiveBridgeMode('hybrid');
    const toolRes = await callRemoteVesselMcpTool('host_inspect', {}, 3000, okCfg);
    assert.ok(toolRes);
    assert.equal(toolRes.ok, true);
    assert.equal(toolRes.transport, 'direct_http');
    assert.deepEqual(toolRes.output, { ok: true, executedTool: 'host_inspect', ship: 'ebon_hawk_28' });

    const badCfg = { ...okCfg, vesselMcpToken: 'wrong-token-value-12345678901234567890' };
    const probeBad = await probeRemoteMcpDirect(badCfg, 3000);
    assert.equal(probeBad.connected, false);
    assert.match(probeBad.detail, /HTTP 401/);
  } finally {
    resetBridgeStateForTest();
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
