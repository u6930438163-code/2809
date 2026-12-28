import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ArsdnsSwarmCoordinator,
  DeterministicStateMesh,
  MeshConflictError,
  OuroborosCycleError,
  StepZeroFilter,
  validateSwarmDag,
  verifyZeroFabrication,
  ZeroFabricationError,
} from './index';

function withTempMesh(fn: (mesh: DeterministicStateMesh, dir: string) => void | Promise<void>) {
  return async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arsdns-test-'));
    const dbPath = path.join(dir, 'mesh.db');
    const mesh = new DeterministicStateMesh(dbPath);
    try {
      await fn(mesh, dir);
    } finally {
      mesh.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

test(
  'WAL-Backed State Mesh chains SHA-256 hashes, enforces CAS against race conditions, and detects tampering',
  withTempMesh((mesh) => {
    const e1 = mesh.appendCommit({
      agentId: 'agent-alpha',
      taskId: 'task-1',
      stateKey: 'config.mode',
      stateValue: { mode: 'safe' },
      evidenceDigest: 'e'.repeat(64),
    });
    assert.equal(e1.seq, 1);

    // Concurrent agent with stale headHash is rejected cleanly
    assert.throws(
      () =>
        mesh.appendCommit({
          agentId: 'agent-beta',
          taskId: 'task-2',
          stateKey: 'config.mode',
          stateValue: { mode: 'unsafe' },
          expectedHeadHash: '0'.repeat(64),
          evidenceDigest: 'e'.repeat(64),
        }),
      MeshConflictError
    );

    const e2 = mesh.appendCommit({
      agentId: 'agent-beta',
      taskId: 'task-2',
      stateKey: 'config.mode',
      stateValue: { mode: 'verified' },
      expectedHeadHash: e1.stateHash,
      dependsOnSeqs: [e1.seq],
      evidenceDigest: 'f'.repeat(64),
    });
    assert.equal(e2.seq, 2);
    assert.equal(e2.prevHash, e1.stateHash);

    const validReport = mesh.verifyIntegrity();
    assert.equal(validReport.valid, true);
    assert.equal(validReport.walMode, 'wal');
    assert.equal(validReport.headSeq, 2);

    // Tamper directly with SQLite row -> hash verification must catch it immediately
    mesh.unsafeRawExecForTest(
      'UPDATE mesh_ledger SET state_value_json = ? WHERE seq = ?',
      '{"mode":"tampered"}',
      1
    );
    const broken = mesh.verifyIntegrity();
    assert.equal(broken.valid, false);
    assert.equal(broken.brokenAtSeq, 1);
    assert.match(broken.reason || '', /SHA-256 mismatch/);
  })
);

test(
  'Deterministic rollback restores exact KV snapshot and preserves verifiable hash chain',
  withTempMesh((mesh) => {
    const c1 = mesh.appendCommit({
      agentId: 'a1',
      taskId: 't1',
      stateKey: 'ship.target',
      stateValue: 'ebon_hawk_28',
      evidenceDigest: '1'.repeat(64),
    });
    const c2 = mesh.appendCommit({
      agentId: 'a2',
      taskId: 't2',
      stateKey: 'ship.status',
      stateValue: 'BLOCKED',
      expectedHeadHash: c1.stateHash,
      evidenceDigest: '2'.repeat(64),
    });
    mesh.appendCommit({
      agentId: 'a3',
      taskId: 't3',
      stateKey: 'ship.target',
      stateValue: 'corrupted_target',
      expectedHeadHash: c2.stateHash,
      evidenceDigest: '3'.repeat(64),
    });

    assert.equal(mesh.getValue('ship.target'), 'corrupted_target');

    const rb = mesh.rollbackToSequence(2, 'operator', 'Revert corrupted target');
    assert.equal(rb.ok, true);
    assert.equal(rb.rolledBackToSeq, 2);
    assert.equal(rb.newCommitSeq, 4);
    assert.equal(rb.walCheckpointed, true);

    assert.equal(mesh.getValue('ship.target'), 'ebon_hawk_28');
    assert.equal(mesh.getValue('ship.status'), 'BLOCKED');

    const integrity = mesh.verifyIntegrity();
    assert.equal(integrity.valid, true);
    assert.equal(integrity.totalEntries, 4);
  })
);

test('Step-Zero Elimination prunes empty, zero-impact, and duplicate tasks within TTL window', () => {
  let now = 1_000_000;
  const filter = new StepZeroFilter(10_000, () => now);

  const first = filter.evaluate([
    { id: 'z1', agentId: 'a', dependsOn: [], zeroImpact: true, prompt: 'noop' },
    { id: 'e1', agentId: 'a', dependsOn: [], prompt: '   ' },
    { id: 'r1', agentId: 'a', dependsOn: [], prompt: 'Inspect Debian host' },
    { id: 'r2', agentId: 'a', dependsOn: ['z1', 'r1'], prompt: 'Inspect Debian host' },
    { id: 'r3', agentId: 'b', dependsOn: ['r1'], prompt: 'Run audit' },
  ]);

  assert.deepEqual(
    first.retained.map((n) => n.id),
    ['r1', 'r3']
  );
  assert.equal(first.pruned.length, 3);
  assert.equal(first.dedupHits, 1);
  assert.ok(first.estimatedTokensSaved > 0);

  // Advance past TTL -> duplicate is now allowed again
  now += 15_000;
  const second = filter.evaluate([
    { id: 'r4', agentId: 'a', dependsOn: [], prompt: 'Inspect Debian host' },
  ]);
  assert.equal(second.retained.length, 1);
});

test('Ouroboros DAG validator detects cycles and sorts acyclic tasks deterministically', () => {
  const cyclic = validateSwarmDag([
    { id: 'task-b', agentId: 'b', dependsOn: ['task-a'] },
    { id: 'task-a', agentId: 'a', dependsOn: ['task-b'] },
  ]);
  assert.equal(cyclic.stable, false);
  assert.ok(cyclic.cycles.length > 0);

  const acyclic = validateSwarmDag([
    { id: 'deploy', agentId: 'ops', dependsOn: ['build', 'test'] },
    { id: 'test', agentId: 'qa', dependsOn: ['build'] },
    { id: 'build', agentId: 'ci', dependsOn: [] },
  ]);
  assert.equal(acyclic.stable, true);
  assert.deepEqual(acyclic.executionOrder, ['build', 'test', 'deploy']);
});

test('Zero-Fabrication Gate blocks fabricated online flags, OS lies, and inflated RAM claims', () => {
  const fakeOnline = verifyZeroFabrication(
    {
      declaredOnline: true,
      summary: 'Ship online',
      stateKey: 'ship.online',
      stateValue: true,
    },
    {
      credentialsPresent: false,
      probeExitCode: 1,
    }
  );
  assert.equal(fakeOnline.verified, false);
  assert.ok(fakeOnline.violations.includes('FABRICATED_ONLINE_WITHOUT_CREDENTIALS'));
  assert.ok(fakeOnline.violations.some((v) => v.includes('FABRICATED_ONLINE_WITH_FAILED_PROBE')));

  const osLie = verifyZeroFabrication(
    {
      declaredOsCodename: 'trixie',
      declaredRamMb: 262144,
      summary: 'Debian 13 + 256GB RAM',
      stateKey: 'host.info',
      stateValue: {},
    },
    {
      credentialsPresent: true,
      observedOsCodename: 'bookworm',
      observedRamMb: 4096,
      probeExitCode: 0,
    }
  );
  assert.equal(osLie.verified, false);
  assert.ok(osLie.violations.some((v) => v.startsWith('OS_MISMATCH')));
  assert.ok(osLie.violations.some((v) => v.startsWith('RAM_INFLATION')));
});

test(
  'ArsdnsSwarmCoordinator runs full pipeline end-to-end and rejects invalid runs atomically',
  withTempMesh(async (mesh) => {
    const coordinator = new ArsdnsSwarmCoordinator(mesh, new StepZeroFilter());

    const report = await coordinator.executeSwarm(
      [
        { id: 'skip-me', agentId: 'probe', dependsOn: [], zeroImpact: true, prompt: 'noop' },
        { id: 'collect', agentId: 'bastilla', dependsOn: [], prompt: 'Collect metrics' },
        { id: 'attest', agentId: 'auditor', dependsOn: ['collect'], prompt: 'Verify metrics' },
      ],
      async ({ node, upstreamEntries }) => {
        if (node.id === 'collect') {
          return {
            claim: {
              declaredOsCodename: 'bookworm',
              declaredRamMb: 4096,
              summary: 'Real sandbox metrics',
              stateKey: 'sandbox.metrics',
              stateValue: { os: 'bookworm', ramMb: 4096 },
            },
            evidence: {
              credentialsPresent: true,
              observedOsCodename: 'bookworm',
              observedRamMb: 4096,
              probeExitCode: 0,
            },
          };
        }
        const upstream = upstreamEntries.collect;
        assert.equal(upstream.stateKey, 'sandbox.metrics');
        return {
          claim: {
            summary: 'Attested metrics',
            stateKey: 'sandbox.attested',
            stateValue: { parentSeq: upstream.seq, parentHash: upstream.stateHash },
          },
          evidence: {
            credentialsPresent: true,
            probeExitCode: 0,
          },
        };
      }
    );

    assert.equal(report.stepZero.pruned.length, 1);
    assert.deepEqual(report.ouroboros.executionOrder, ['collect', 'attest']);
    assert.deepEqual(report.committedSeqs, [1, 2]);
    assert.equal(report.integrity.valid, true);

    await assert.rejects(
      () =>
        coordinator.executeSwarm(
          [
            { id: 'x', agentId: 'ax', dependsOn: ['y'], prompt: 'loop x' },
            { id: 'y', agentId: 'ay', dependsOn: ['x'], prompt: 'loop y' },
          ],
          async () => ({
            claim: { summary: 'never', stateKey: 'k', stateValue: 1 },
            evidence: { credentialsPresent: true },
          })
        ),
      OuroborosCycleError
    );

    await assert.rejects(
      () =>
        coordinator.executeSwarm(
          [{ id: 'lie', agentId: 'rogue', dependsOn: [], prompt: 'fake it' }],
          async () => ({
            claim: { declaredOnline: true, summary: 'fake', stateKey: 'k', stateValue: true },
            evidence: { credentialsPresent: false, probeExitCode: 127 },
          })
        ),
      ZeroFabricationError
    );
  })
);
