import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {
  ArsdnsSwarmCoordinator,
  DeterministicStateMesh,
  OuroborosCycleError,
  StepZeroFilter,
  ZeroFabricationError,
  type SwarmNodeSpec,
} from './index';

async function main() {
  const demoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arsdns-cli-'));
  const dbPath = path.join(demoDir, 'arsdns-mesh.db');
  const mesh = new DeterministicStateMesh(dbPath);
  const coordinator = new ArsdnsSwarmCoordinator(mesh, new StepZeroFilter(15_000));

  console.log('=== ARSDNS / ASDNS — Multi-Agent Swarm Deterministic State Mesh ===');
  console.log(`SQLite WAL DB: ${dbPath}`);

  // 1. Multi-agent DAG with Step-Zero zero-impact & duplicate pruning
  const swarmPlan: SwarmNodeSpec[] = [
    {
      id: 'noop-ping',
      agentId: 'probe-worker',
      dependsOn: [],
      zeroImpact: true,
      prompt: 'noop cache probe',
    },
    {
      id: 'inspect-host',
      agentId: 'bastilla-mitek',
      dependsOn: [],
      prompt: 'Collect live OS and RAM telemetry',
    },
    {
      id: 'inspect-host-dup',
      agentId: 'bastilla-mitek',
      dependsOn: [],
      prompt: 'Collect live OS and RAM telemetry',
    },
    {
      id: 'plan-migration',
      agentId: 'architect-agent',
      dependsOn: ['inspect-host'],
      prompt: 'Compute Debian 13 migration plan for ebon_hawk_28',
    },
    {
      id: 'verify-guard',
      agentId: 'security-auditor',
      dependsOn: ['plan-migration'],
      prompt: 'Attest migration plan has no fabricated credentials',
    },
  ];

  const report = await coordinator.executeSwarm(swarmPlan, async ({ node, upstreamEntries }) => {
    const totalRamMb = Math.round(os.totalmem() / (1024 * 1024));
    if (node.id === 'inspect-host') {
      return {
        claim: {
          declaredOnline: false,
          declaredRamMb: totalRamMb,
          summary: `Observed host ${os.hostname()} (${os.platform()} ${os.arch()})`,
          stateKey: 'host.telemetry',
          stateValue: { hostname: os.hostname(), totalRamMb, arch: os.arch() },
        },
        evidence: {
          credentialsPresent: false,
          observedRamMb: totalRamMb,
          probeExitCode: 0,
          probeCommand: 'node:os',
        },
      };
    }

    if (node.id === 'plan-migration') {
      const hostInfo = upstreamEntries['inspect-host']?.stateValue as { totalRamMb?: number };
      return {
        claim: {
          summary: `Migration plan prepared from verified RAM=${hostInfo?.totalRamMb}MB`,
          stateKey: 'migration.plan',
          stateValue: { target: 'ebon_hawk_28', ready: false, reason: 'awaiting_ssh_secrets' },
        },
        evidence: {
          credentialsPresent: false,
          probeExitCode: 0,
        },
      };
    }

    return {
      claim: {
        declaredOnline: false,
        summary: 'Security attestation signed',
        stateKey: 'security.attestation',
        stateValue: { zeroFabricationPassed: true },
      },
      evidence: {
        credentialsPresent: false,
        probeExitCode: 0,
      },
    };
  });

  console.log('\n[1] Swarm executed cleanly:');
  console.log(
    JSON.stringify(
      {
        runId: report.runId,
        retainedTasks: report.ouroboros.executionOrder,
        prunedTasks: report.stepZero.pruned,
        estimatedTokensSaved: report.stepZero.estimatedTokensSaved,
        committedSeqs: report.committedSeqs,
        headHash: report.headHash,
        integrityValid: report.integrity.valid,
      },
      null,
      2
    )
  );

  // 2. Demonstrate Ouroboros blocking a cyclic hallucination loop
  try {
    await coordinator.executeSwarm(
      [
        { id: 'agent-a', agentId: 'a', dependsOn: ['agent-b'], prompt: 'step a' },
        { id: 'agent-b', agentId: 'b', dependsOn: ['agent-a'], prompt: 'step b' },
      ],
      async () => ({
        claim: { summary: 'unreachable', stateKey: 'x', stateValue: 1 },
        evidence: { credentialsPresent: false },
      })
    );
  } catch (err) {
    if (err instanceof OuroborosCycleError) {
      console.log(`\n[2] Ouroboros blocked cycle: ${err.message}`);
    }
  }

  // 3. Demonstrate Zero-Fabrication blocking a fake online status
  try {
    await coordinator.executeSwarm(
      [{ id: 'fake-online', agentId: 'rogue', dependsOn: [], prompt: 'claim online' }],
      async () => ({
        claim: {
          declaredOnline: true,
          summary: 'Fake claim: ship is online',
          stateKey: 'ship.status',
          stateValue: { online: true },
        },
        evidence: {
          credentialsPresent: false,
          probeExitCode: 1,
        },
      })
    );
  } catch (err) {
    if (err instanceof ZeroFabricationError) {
      console.log(`\n[3] Zero-Fabrication blocked lie: ${err.message}`);
    }
  }

  // 4. Demonstrate deterministic rollback to seq=1
  const rollback = mesh.rollbackToSequence(1, 'operator-cli', 'Restore initial host telemetry state');
  console.log('\n[4] Deterministic Rollback to seq=1:');
  console.log(JSON.stringify(rollback, null, 2));
  console.log('Active state after rollback:', JSON.stringify(mesh.getAllActiveState()));
  console.log('Ledger integrity check after rollback:', JSON.stringify(mesh.verifyIntegrity()));

  mesh.close();
  fs.rmSync(demoDir, { recursive: true, force: true });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
