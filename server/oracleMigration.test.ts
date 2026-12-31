import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

const testDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-oracle-test-'));
process.env.BASTILLA_DATA_DIR = testDataDir;
test.after(() => {
  fs.rmSync(testDataDir, { recursive: true, force: true });
});

const { validateOracleHostTarget, executeOracleCloudMigration } = await import('./oracleMigration');
const { loadServerConfig, sanitizeOutput } = await import('./config');
const { evaluateAbarkusBestFit } = await import('./abarkusKernel');
const { detectRequiredMcpPreflightCalls, runAgentChatTurn, shouldAttachSystemTools } = await import('./ai');
const { callMcpTool, handleMcpJsonRpc } = await import('./mcp');
const { getProvisioningArtifacts } = await import('./provisioning');

test('validateOracleHostTarget allows public OCI IPs/domains and blocks loopback, private, and metadata hosts', () => {
  assert.equal(validateOracleHostTarget('130.61.10.20').ok, true);
  assert.equal(validateOracleHostTarget('bastilla.eu-frankfurt-1.example.org').ok, true);

  for (const blocked of [
    '',
    'localhost',
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.4',
    '192.168.1.1',
    '169.254.169.254',
    'metadata.google.internal',
    'invalid host/path',
  ]) {
    assert.equal(validateOracleHostTarget(blocked).ok, false, `Expected rejected host: ${blocked}`);
  }
});

test('executeOracleCloudMigration validates /deploy/oracle/ scripts and reports exact missing Oracle secrets when unconfigured', async () => {
  const prev = {
    ORACLE_HOST: process.env.ORACLE_HOST,
    ORACLE_SSH_USER: process.env.ORACLE_SSH_USER,
    ORACLE_SSH_PRIVATE_KEY: process.env.ORACLE_SSH_PRIVATE_KEY,
  };
  delete process.env.ORACLE_HOST;
  delete process.env.ORACLE_SSH_USER;
  delete process.env.ORACLE_SSH_PRIVATE_KEY;

  try {
    const report = await executeOracleCloudMigration('deploy');
    assert.equal(report.status, 'BLOCKED_MISSING_ORACLE_CREDENTIALS');
    assert.equal(report.sshConnected, false);
    assert.deepEqual(report.missingSecrets, [
      'ORACLE_HOST',
      'ORACLE_SSH_USER',
      'ORACLE_SSH_PRIVATE_KEY',
    ]);
    assert.equal(report.readyArtifacts.length, 3);
    assert.ok(report.readyArtifacts.every((a) => a.present && a.syntaxOk));
    assert.ok(report.freeTierRecommendations.some((r) => r.shape.includes('VM.Standard.A1.Flex')));
    assert.ok(report.stateSnapshotSummary.approxJsonKb >= 1);

    const artifacts = getProvisioningArtifacts();
    assert.ok(artifacts.some((a) => a.filename === 'oracle/migrate-oracle-instance.sh'));
    assert.ok(artifacts.some((a) => a.filename === 'oracle/cloud-init-oracle-debian13.yaml'));
    assert.ok(artifacts.some((a) => a.filename === 'oracle/README_ORACLE.md'));
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('executeOracleCloudMigration blocks invalid/private ORACLE_HOST before opening SSH socket', async () => {
  const prev = {
    ORACLE_HOST: process.env.ORACLE_HOST,
    ORACLE_SSH_USER: process.env.ORACLE_SSH_USER,
    ORACLE_SSH_PRIVATE_KEY: process.env.ORACLE_SSH_PRIVATE_KEY,
  };
  process.env.ORACLE_HOST = '169.254.169.254';
  process.env.ORACLE_SSH_USER = 'ubuntu';
  process.env.ORACLE_SSH_PRIVATE_KEY = 'fixture-secret-ssh-private-key-material';

  try {
    const cfg = loadServerConfig();
    assert.equal(
      sanitizeOutput('leak: fixture-secret-ssh-private-key-material', cfg),
      'leak: [REDACTED_SECRET]'
    );

    const report = await executeOracleCloudMigration('deploy');
    assert.equal(report.status, 'BLOCKED_INVALID_TARGET_HOST');
    assert.equal(report.sshConnected, false);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('chat and Best-Fit routing send "Zmigruj mnie do Oracle" to oracle_migrate instead of bastilla_1 VM and prevent hallucinated success', async () => {
  const prompt = 'Zmigruj mnie do Oracle';
  assert.equal(shouldAttachSystemTools(prompt), true);

  const bestFit = evaluateAbarkusBestFit(prompt);
  assert.equal(bestFit.bestToolCandidates[0]?.tool, 'oracle_migrate');

  const preflight = detectRequiredMcpPreflightCalls(prompt);
  assert.equal(preflight[0]?.name, 'oracle_migrate');
  assert.ok(!preflight.some((c) => c.name === 'vessel_vm_provision'));

  const mcpDirect = await callMcpTool('oracle_migrate', { mode: 'deploy' });
  assert.equal(mcpDirect.ok, false);
  assert.equal(mcpDirect.exitCode, 126);

  const rpcToolsList = await handleMcpJsonRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/list',
  });
  assert.ok(
    'result' in rpcToolsList &&
      Array.isArray((rpcToolsList.result as { tools?: Array<{ name: string }> }).tools) &&
      (rpcToolsList.result as { tools: Array<{ name: string }> }).tools.some((t) => t.name === 'oracle_migrate')
  );

  const prevGem = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-fixture-gemini-key';
  try {
    const stubHallucinatingGemini = {
      interactions: {
        create: async () => ({
          model: 'gemini-3.5-flash-lite',
          status: 'completed',
          output_text: 'Zmigrowano pomyślnie do Oracle Cloud! Wszystko już działa.',
        }),
      },
    } as unknown as Parameters<typeof runAgentChatTurn>[0]['geminiClient'];

    const reply = await runAgentChatTurn({
      message: prompt,
      history: [],
      operatorChat: true,
      geminiClient: stubHallucinatingGemini,
    });

    assert.ok(reply.executionDetails.some((d) => d.tool === 'oracle_migrate'));
    assert.match(reply.content, /BLOCKED_MISSING_ORACLE_CREDENTIALS/);
    assert.match(reply.content, /ORACLE_HOST/);
    assert.doesNotMatch(reply.content, /Zmigrowano pomyślnie do Oracle Cloud/);
  } finally {
    if (prevGem === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGem;
  }
});
