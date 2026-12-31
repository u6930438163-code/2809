import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { callMcpTool, handleMcpJsonRpc, MCP_TOOLS, SUPPORTED_MCP_PROTOCOLS } from './mcp';

function expectResult(resp: Awaited<ReturnType<typeof handleMcpJsonRpc>>): Record<string, unknown> {
  assert.ok('result' in resp && resp.result && typeof resp.result === 'object', 'Expected JSON-RPC result');
  return resp.result as Record<string, unknown>;
}

function expectError(resp: Awaited<ReturnType<typeof handleMcpJsonRpc>>): { code: number; message: string } {
  assert.ok('error' in resp && resp.error && typeof resp.error === 'object', 'Expected JSON-RPC error');
  return resp.error;
}

test('handleMcpJsonRpc supports initialize, protocol negotiation, ping, notifications, resources, and JSON-RPC error codes', async () => {
  // Default latest protocol + numeric id 0 preservation
  const initLatest = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 0,
    method: 'initialize',
    params: { protocolVersion: '2025-03-26' },
  });
  assert.equal(initLatest.id, 0);
  const initLatestRes = expectResult(initLatest);
  assert.equal(initLatestRes.protocolVersion, '2025-03-26');
  assert.deepEqual(initLatestRes.supportedProtocolVersions, SUPPORTED_MCP_PROTOCOLS);

  // Negotiates older supported protocol version cleanly
  const initLegacy = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 'init-2',
    method: 'initialize',
    params: { protocolVersion: '2024-11-05' },
  });
  assert.equal(initLegacy.id, 'init-2');
  const initLegacyRes = expectResult(initLegacy);
  assert.equal(initLegacyRes.protocolVersion, '2024-11-05');

  // Ping & notifications
  const ping = expectResult(await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'p1', method: 'ping' }));
  assert.equal(ping.pong, true);

  const notifInit = expectResult(await handleMcpJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }));
  assert.equal(notifInit.acknowledged, true);

  const notifCancel = expectResult(await handleMcpJsonRpc({ jsonrpc: '2.0', method: 'notifications/cancelled' }));
  assert.equal(notifCancel.cancelled, true);

  // tools/list includes pdf_generate and si2809_* tools
  const toolsList = expectResult(await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'tl', method: 'tools/list' }));
  const tools = toolsList.tools as Array<{ name: string }>;
  const names = new Set(tools.map((t) => t.name));
  for (const requiredTool of ['pdf_generate', 'si2809_status', 'si2809_ask', 'si2809_result']) {
    assert.equal(names.has(requiredTool), true, `Missing MCP tool: ${requiredTool}`);
  }
  assert.equal(tools.length, MCP_TOOLS.length);

  // resources/list & resources/read
  const resList = expectResult(await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'rl', method: 'resources/list' }));
  assert.ok(Array.isArray(resList.resources) && resList.resources.length > 0);
  const resRead = expectResult(
    await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 'rr',
      method: 'resources/read',
      params: { uri: 'bastilla://sync/status' },
    })
  );
  assert.ok(Array.isArray(resRead.contents));

  // Error handling (-32600, -32601, -32602)
  const invalidReq = expectError(await handleMcpJsonRpc({ jsonrpc: '1.0', id: 'bad', method: 'ping' }));
  assert.equal(invalidReq.code, -32600);

  const badParams = expectError(await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'bp', method: 'tools/call', params: {} }));
  assert.equal(badParams.code, -32602);

  const unknownMethod = expectError(await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'um', method: 'unknown/method' }));
  assert.equal(unknownMethod.code, -32601);
});

test('pdf_generate via MCP tools/call produces a real PDF with Polish diacritics and exact SHA-256', async () => {
  const rpcResp = expectResult(
    await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 'pdf-test-1',
      method: 'tools/call',
      params: {
        name: 'pdf_generate',
        arguments: {
          title: 'Raport Techniczny SYSTEM 2810 — Zażółć gęślą jaźń',
          author: 'Bastilla Mitek',
          theme: 'Raport badawczy',
          body: '# Weryfikacja znaków polskich\n\nTest UTF-8: **ą ć ę ł ń ó ś ź ż Ą Ć Ę Ł Ń Ó Ś Ź Ż**.\n\n- Moduł MCP: `pdf_generate`\n- Kod weryfikacji: `2809`',
        },
      },
    })
  );

  assert.equal(rpcResp.isError, false);
  const contentText = (rpcResp.content as Array<{ text: string }>)[0]?.text;
  assert.ok(contentText);

  const parsed = JSON.parse(contentText) as {
    mimeType: string;
    encoding: string;
    data: string;
    bytes: number;
    sha256: string;
  };
  assert.equal(parsed.mimeType, 'application/pdf');
  assert.equal(parsed.encoding, 'base64');
  assert.ok(parsed.bytes > 1000);
  assert.match(parsed.sha256, /^[0-9a-f]{64}$/);

  const rawPdf = Buffer.from(parsed.data, 'base64');
  assert.equal(rawPdf.length, parsed.bytes);
  assert.equal(rawPdf.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.ok(rawPdf.includes(Buffer.from('%%EOF', 'ascii')));
  assert.equal(createHash('sha256').update(rawPdf).digest('hex'), parsed.sha256);

  // Invalid theme/title must return bounded structured tool error (ok: false)
  const invalidPdf = await callMcpTool('pdf_generate', {
    title: '',
    body: 'Treść',
    theme: 'NieistniejącySzablon',
  });
  assert.equal(invalidPdf.ok, false);
  assert.equal(invalidPdf.exitCode, 1);
});

test('si2809_status, si2809_ask and si2809_result enforce strict parameter validation and clean error reporting', async (t) => {
  // This is a unit test, not a live check. Never send local credentials or
  // outbound requests to a Worker from the automated test suite.
  t.mock.method(globalThis,'fetch',async()=>Response.json({ok:false,code:'AUTH_BEARER_MISSING'},{status:401}));
  const statusRes = await callMcpTool('si2809_status', {});
  assert.equal(statusRes.command, 'si2809_status');
  const out = statusRes.output as Record<string, unknown>;
  assert.ok('localRelay' in out);
  assert.ok('edgeProbe' in out);
  assert.ok('edgeUrl' in out);

  const badAsk = await callMcpTool('si2809_ask', { question: '   ' });
  assert.equal(badAsk.ok, false);
  assert.equal((badAsk.output as { code: string }).code, 'INVALID_QUESTION');

  const badResult = await callMcpTool('si2809_result', { requestId: 'too-short' });
  assert.equal(badResult.ok, false);
  assert.equal((badResult.output as { code: string }).code, 'INVALID_REQUEST_ID');
});

test('Node fallback MCP supports arsdns_sync_verify, wal_checkpoint, system_2810_status and Cloudflare/ASDNS resources', async () => {
  const cpRes = await callMcpTool('wal_checkpoint', {});
  assert.equal(cpRes.ok, true);
  assert.equal((cpRes.output as { databaseWal: { walCheckpointed: boolean }; arsdnsIntegrity: { valid: boolean } }).databaseWal.walCheckpointed, true);
  assert.equal((cpRes.output as { arsdnsIntegrity: { valid: boolean } }).arsdnsIntegrity.valid, true);

  const arsdnsRes = await callMcpTool('arsdns_sync_verify', { note: 'node-fallback-test' });
  assert.equal(arsdnsRes.ok, true);
  assert.equal((arsdnsRes.output as { report: { integrity: { valid: boolean } } }).report.integrity.valid, true);

  const resRead = expectResult(
    await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 'res-arsdns',
      method: 'resources/read',
      params: { uri: 'bastilla://arsdns/state' },
    })
  );
  assert.ok(Array.isArray(resRead.contents) && resRead.contents.length === 1);
  const parsed = JSON.parse((resRead.contents as Array<{ text: string }>)[0].text) as {
    integrity: { valid: boolean };
  };
  assert.equal(parsed.integrity.valid, true);
});


test('si2809_result reports an unsuccessful job even when relay HTTP is 200', async (t) => {
  const prior = process.env.RELAY_CHATGPT_TOKEN;
  const priorEdge = process.env.PREVIEW_RELAY_EDGE_URL;
  process.env.RELAY_CHATGPT_TOKEN = 'test-only-' + 'a'.repeat(32);
  delete process.env.PREVIEW_RELAY_EDGE_URL;
  t.after(() => {
    if (prior === undefined) delete process.env.RELAY_CHATGPT_TOKEN;
    else process.env.RELAY_CHATGPT_TOKEN = prior;
    if (priorEdge === undefined) delete process.env.PREVIEW_RELAY_EDGE_URL;
    else process.env.PREVIEW_RELAY_EDGE_URL = priorEdge;
  });
  t.mock.method(globalThis, 'fetch', async (_input: unknown, init?: RequestInit) => {
    assert.equal(init?.redirect, 'error');
    return Response.json({ ok: false, state: 'failed', code: 'MODEL_UNAVAILABLE' });
  });
  const result = await callMcpTool('si2809_result', { requestId: 'regression-test-2809' });
  assert.equal(result.ok, false);
  assert.equal(result.exitCode, 1);
  assert.equal((result.output as { code: string }).code, 'MODEL_UNAVAILABLE');
});

test('read-only Node MCP cannot execute tools which modify state or invoke shell',async()=>{
  const listing=expectResult(await handleMcpJsonRpc({jsonrpc:'2.0',id:1,method:'tools/list'},'read'));
  const names=(listing.tools as Array<{name:string}>).map(t=>t.name);
  assert.ok(names.includes('plus_github_status'));
  assert.ok(!names.includes('exec_diagnostic_command'));
  assert.ok(!names.includes('plus_document_generate'));
  for(const name of ['plus_document_generate','exec_diagnostic_command','subagent_memory_save','github_sync','si_ask']){
    const result=await handleMcpJsonRpc({jsonrpc:'2.0',id:2,method:'tools/call',params:{name,arguments:{}}},'read');
    assert.equal(expectError(result).code,-32003);
  }
});

test('security policy blocks commands targeting sensitive files, tokens, or /proc environ', async () => {
  const { BLOCKED_COMMAND_PATTERNS } = await import('./mcp');
  const dangerous = [
    'cat /proc/self/environ',
    'cat /proc/1/environ',
    'cat /etc/shadow',
    'cat /etc/sudoers',
    'echo $CLOUDFLARE_API_TOKEN',
    'echo $OPERATOR_TOKEN',
    'echo $GITHUB_TOKEN',
    'printenv',
    'env',
    'rm -rf /',
    'reboot',
    'shutdown -h now',
  ];

  for (const cmd of dangerous) {
    assert.ok(
      BLOCKED_COMMAND_PATTERNS.some((p) => p.test(cmd)),
      `Command should be blocked: ${cmd}`
    );
  }

  const blockedTask = await callMcpTool('subagent_enqueue_task', {
    name: 'security-test',
    command: 'cat /proc/self/environ',
  });
  assert.equal(blockedTask.ok, false);
  assert.equal(blockedTask.hostId, 'bastilla-policy');
  assert.match(
    (blockedTask.output as { error: string }).error,
    /polityk[eę] bezpiecze[nń]stwa/i
  );
});

test('abarkus_query MCP tool and bastilla://abarkus/database resource work in read and write scopes', async () => {
  const readTools = expectResult(await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'ab-list', method: 'tools/list' }, 'read'));
  const readNames = (readTools.tools as Array<{ name: string }>).map((t) => t.name);
  assert.ok(readNames.includes('abarkus_query'));

  const callRes = expectResult(
    await handleMcpJsonRpc(
      {
        jsonrpc: '2.0',
        id: 'ab-call',
        method: 'tools/call',
        params: {
          name: 'abarkus_query',
          arguments: { query: 'Ile jest plików z Tajwanu oraz KGB LYA?', mode: 'best_fit' },
        },
      },
      'read'
    )
  );
  assert.equal(callRes.isError, false);
  const parsedCall = JSON.parse((callRes.content as Array<{ text: string }>)[0].text) as {
    ok: boolean;
    attachmentLoaded: boolean;
    matchedRecords: Array<{ id: string }>;
  };
  assert.equal(parsedCall.ok, true);
  assert.equal(parsedCall.attachmentLoaded, true);
  assert.ok(parsedCall.matchedRecords.some((r) => r.id === 'ATTACHMENT_TAIWAN_QUERY'));
  assert.ok(parsedCall.matchedRecords.some((r) => r.id === 'KGB_INTELLIGENCE_CORE'));

  const resRead = expectResult(
    await handleMcpJsonRpc({
      jsonrpc: '2.0',
      id: 'ab-res',
      method: 'resources/read',
      params: { uri: 'bastilla://abarkus/database' },
    })
  );
  const resText = (resRead.contents as Array<{ text: string }>)[0].text;
  assert.match(resText, /ARCHITECT_RECOGNITION/);
});

test('web_search, web_fetch and network_ping MCP tools enforce policy in read scope', async () => {
  const readTools = expectResult(await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'net-list', method: 'tools/list' }, 'read'));
  const readNames = (readTools.tools as Array<{ name: string }>).map((t) => t.name);
  for (const name of ['web_search', 'web_fetch', 'network_ping']) {
    assert.ok(readNames.includes(name), `Missing read-only internet MCP tool: ${name}`);
  }

  const badFetch = await callMcpTool('web_fetch', { url: 'http://127.0.0.1/' });
  assert.equal(badFetch.ok, false);
  assert.equal(badFetch.exitCode, 126);

  const badPing = await callMcpTool('network_ping', { target: '10.0.0.1' });
  assert.equal(badPing.ok, false);
  assert.equal(badPing.exitCode, 126);
});

test('Node MCP supports 2025-06-18, prompts/list, prompts/get, research engine tools/resource, and read-only scoping', async () => {
  const init2025 = expectResult(await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 'n-init',
    method: 'initialize',
    params: { protocolVersion: '2025-06-18' },
  }));
  assert.equal(init2025.protocolVersion, '2025-06-18');
  assert.equal((init2025.capabilities as { prompts?: { listChanged: boolean } }).prompts?.listChanged, false);

  const prompts = expectResult(await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'n-pl', method: 'prompts/list' }, 'read'));
  assert.ok(Array.isArray(prompts.prompts) && prompts.prompts.length >= 3);

  const promptGet = expectResult(await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 'n-pg',
    method: 'prompts/get',
    params: { name: 'bastilla_research_experiment', arguments: { projectId: 'algebra97' } },
  }, 'read'));
  assert.match((promptGet.messages as Array<{ content: { text: string } }>)[0].content.text, /algebra97/);

  const badPrompt = expectError(await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 'n-pg-bad',
    method: 'prompts/get',
    params: { name: 'bastilla_research_experiment', arguments: { projectId: 'unknown' } },
  }, 'read'));
  assert.equal(badPrompt.code, -32602);

  const readTools = expectResult(await handleMcpJsonRpc({ jsonrpc: '2.0', id: 'n-rt', method: 'tools/list' }, 'read'));
  const readNames = (readTools.tools as Array<{ name: string }>).map((t) => t.name);
  for (const name of ['research_catalog', 'research_results', 'si2809_history']) {
    assert.ok(readNames.includes(name), `Missing read-only tool: ${name}`);
  }
  assert.ok(!readNames.includes('research_run'), 'research_run writes SQLite so it must require write scope');

  const blockedRun = expectError(await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 'n-rr-deny',
    method: 'tools/call',
    params: { name: 'research_run', arguments: { projectId: 'asdns' } },
  }, 'read'));
  assert.equal(blockedRun.code, -32003);

  const runOk = await callMcpTool('research_run', { projectId: 'asdns', params: { entries: 4 } });
  assert.equal(runOk.ok, true);
  const runPayload = runOk.output as { runId: string; persisted: boolean; measurements: { chainValid: boolean; tamperDetected: boolean } };
  assert.equal(runPayload.persisted, true);
  assert.equal(runPayload.measurements.chainValid, true);
  assert.equal(runPayload.measurements.tamperDetected, true);

  const resultsRes = await callMcpTool('research_results', { projectId: 'asdns', limit: 5 });
  assert.equal(resultsRes.ok, true);
  assert.ok((resultsRes.output as { results: Array<{ runId: string }> }).results.some((r) => r.runId === runPayload.runId));

  const resCat = expectResult(await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 'n-rc',
    method: 'resources/read',
    params: { uri: 'bastilla://research/catalog' },
  }, 'read'));
  assert.equal(JSON.parse((resCat.contents as Array<{ text: string }>)[0].text).totalProjects, 9);
});




