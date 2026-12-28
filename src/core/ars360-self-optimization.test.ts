import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  amdahlMaxSpeedup,
  computeSymbolicCombinatorics,
  createAdaptiveBatchAdapter,
  createDeterministicCacheAdapter,
  createRelationalJoinAdapter,
  createSymbolicDescriptorAdapter,
  describeQuettaScale,
  evaluateAdapterTrial,
  EvaluationSphere,
  EvidenceLedger,
  OuroborosEngine,
  queryDigitalPrinciplesReasoner,
  Rational,
  transferLowerBoundSeconds,
  type UniversalSystemAdapter,
} from './ars360-self-optimization.ts';

describe('ARS-360 Self-Optimization MAX Core', () => {
  it('computes open Quettabyte scale U(n) = 10^(3n) B beyond BIPM Quetta', () => {
    const q10 = describeQuettaScale(10);
    const q11 = describeQuettaScale(11);
    assert.equal(q10.bipmOfficial, true);
    assert.equal(q10.decimalSymbol, 'QB');
    assert.equal(q10.successorIndex, 11);
    assert.equal(q11.bipmOfficial, false);
    assert.equal(q11.decimalFormula, '10^33 B');
    const transfer = transferLowerBoundSeconds(10n ** 30n, 10n ** 9n);
    assert.equal(transfer.num, 10n ** 21n);
    assert.equal(transfer.den, 1n);
    const amdahl = amdahlMaxSpeedup(new Rational(1, 2), new Rational(2, 1));
    assert.equal(amdahl.num, 4n);
    assert.equal(amdahl.den, 3n);
  });

  it('keeps Layer 1 PRINCIPLES_ONLY Digital Reasoner strictly at 0 observations', () => {
    const r = queryDigitalPrinciplesReasoner(['equality_join', 'nested_scan', 'repeated_queries', 'deterministic_function']);
    assert.equal(r.mode, 'PRINCIPLES_ONLY');
    assert.equal(r.observationsUsed, 0);
    assert.equal(r.provenance, 'MODEL');
    assert.ok(r.derivedFacts.includes('candidate_hash_index_0d'));
    assert.ok(r.derivedFacts.includes('candidate_bounded_lru_cache'));
    assert.ok(r.hypotheses.length >= 2);
  });

  it('computes exact Point 0D symbolic combinatorics without materializing 2^n-1 subsets', () => {
    const c3 = computeSymbolicCombinatorics(3);
    assert.equal(c3.unorderedPairs, '3');
    assert.equal(c3.nonemptySubsetsExact, '7');
    const c100 = computeSymbolicCombinatorics(100);
    assert.equal(c100.unorderedPairs, '4950');
    assert.equal(c100.nonemptySubsetsExact, ((1n << 100n) - 1n).toString());
  });

  it('enforces 4-valued states, exact Rational T/A, empty-axis null, evidence gate, and scope rollback', () => {
    const now = new Date().toISOString();
    const s = new EvaluationSphere('v1', [
      { criterionId: 'C1', axis: 'capabilities', description: 'cap1', state: 'PASS', evidence: 'ok', provenance: 'MEASURED', updatedUtc: now },
      { criterionId: 'C2', axis: 'capabilities', description: 'cap2', state: 'UNKNOWN', evidence: '', provenance: 'PLAN', updatedUtc: now },
      { criterionId: 'P1', axis: 'performance', description: 'perf1', state: 'FAIL', evidence: 'slow', provenance: 'MEASURED', updatedUtc: now },
    ]);
    const rep = s.report();
    assert.equal(rep.triangle.capabilities?.exact, '1/2');
    assert.equal(rep.antitriangle.capabilities?.exact, '1/2');
    assert.equal(rep.triangle.performance?.exact, '0/1');
    assert.equal(rep.triangle.correctness, null);
    assert.equal(rep.closed, false);

    assert.throws(() => s.setCriterion('C2', 'PASS', '   ', 'MEASURED'), /non-empty evidence/i);
    assert.throws(() => s.expandScope('v2', [], 'premature'), /not 100% closed/i);
  });

  it('detects tampering in the hash-chained EvidenceLedger', () => {
    const ledger = new EvidenceLedger();
    ledger.append('E1', 'MEASURED', { a: 1 });
    ledger.append('E2', 'MEASURED', { a: 2 });
    assert.equal(ledger.verifyChain().ok, true);
    const mutable = ledger.entries as unknown as Array<{ payload: Record<string, unknown> }>;
    mutable[0].payload.a = 999;
    assert.equal(ledger.verifyChain().ok, false);
  });

  it('runs all 4 built-in universal adapters with Antisphere checks and Active Rollback Probe', () => {
    const adapters: UniversalSystemAdapter[] = [
      createRelationalJoinAdapter(),
      createDeterministicCacheAdapter(),
      createSymbolicDescriptorAdapter(),
      createAdaptiveBatchAdapter(32),
    ];
    for (const adapter of adapters) {
      const report = evaluateAdapterTrial(adapter, {
        trials: 5,
        warmupRounds: 2,
        workloadSize: 1200,
        minImprovementPct: 5,
      });
      assert.equal(report.provenance, 'MEASURED');
      assert.equal(report.correctnessOk, true, `Correctness failed for ${adapter.adapterId}`);
      assert.equal(report.securityOk, true, `Security failed for ${adapter.adapterId}`);
      assert.equal(report.rollbackReady, true, `Rollback probe failed for ${adapter.adapterId}`);
      assert.equal(report.accepted, true, `Adapter ${adapter.adapterId} rejected: ${report.rejectionReasons.join(', ')}`);
      assert.ok(report.speedup > 1.05, `Expected speedup > 1.05 for ${adapter.adapterId}, got ${report.speedup}`);
    }
  });

  it('rejects candidates that fail correctness or fail the live Active Rollback Probe', () => {
    let brokenState = 'clean';
    const brokenAdapter: UniversalSystemAdapter<number[], number[]> = {
      adapterId: 'broken_rollback_test',
      label: 'Broken Rollback',
      domain: 'test',
      baselineName: 'base',
      candidateName: 'cand',
      structuralFacts: [],
      snapshotState: () => ({ brokenState }),
      activateCandidate: () => {
        brokenState = 'mutated';
      },
      restoreState: () => {
        // Deliberately fails to restore!
        brokenState = 'corrupted';
      },
      generatePrimaryWorkload: (n) => Array.from({ length: n }, (_, i) => i),
      generateAntisphereCases: () => [],
      runBaseline: (w) => w.map((x) => x + 1),
      runCandidate: (w) => w.map((x) => x + 1),
      verifyCorrectness: (a, b) => ({ ok: a.length === b.length, detail: 'ok' }),
      verifySecurity: () => ({ ok: true, detail: 'ok' }),
    };

    const rep = evaluateAdapterTrial(brokenAdapter, { trials: 3, workloadSize: 50, minImprovementPct: -100 });
    assert.equal(rep.rollbackReady, false);
    assert.equal(rep.accepted, false);
    assert.ok(rep.rejectionReasons.some((r) => r.includes('ROLLBACK_NOT_VERIFIED')));
  });

  it('executes full Ouroboros closed-loop cycle, controlled expansion, and scope rollback', () => {
    const engine = new OuroborosEngine();
    const res = engine.runCycle(
      createRelationalJoinAdapter(),
      { trials: 5, workloadSize: 900, minImprovementPct: 10 },
      'Horizon v2: Multi-Adapter Expansion'
    );
    assert.equal(res.action, 'ACCEPTED');
    assert.equal(res.reasoningLayer1.observationsUsed, 0);
    assert.equal(res.expandedToVersion, 2);
    assert.equal(res.sphereAfter.scopeVersion, 2);
    assert.equal(res.sphereAfter.closed, false);
    assert.equal(res.sphereAfter.ledgerVerified, true);

    const rolledBack = engine.sphere.rollbackScope('verify rollback');
    assert.equal(rolledBack, 1);
    assert.equal(engine.sphere.closed, true);
  });
});
