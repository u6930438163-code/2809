import assert from 'node:assert/strict';
import test from 'node:test';
import { getResearchCatalog, RESEARCH_PROJECTS, runResearchExperiment } from './researchEngine';

test('research catalog exposes all 9 Bastilla Mitek projects truthfully', () => {
  const catalog = getResearchCatalog();
  assert.equal(catalog.totalProjects, 9);
  assert.equal(catalog.simulated, false);
  assert.equal(catalog.deterministic, true);
  const ids = new Set(catalog.projects.map((p) => p.id));
  for (const expected of [
    'ars360',
    'algebra97',
    'aura-synapse',
    'asdns',
    'lambda-si',
    'aegis',
    'temporal-engine',
    'sphere-antisphere',
    'step-zero',
  ]) {
    assert.ok(ids.has(expected as (typeof RESEARCH_PROJECTS)[number]['id']), `Missing project: ${expected}`);
  }
});

test('all 9 research experiments execute deterministically with complete evidence fields', async () => {
  for (const project of RESEARCH_PROJECTS) {
    const first = await runResearchExperiment(project.id, project.defaultParams, 'node');
    const second = await runResearchExperiment(project.id, project.defaultParams, 'cloudflare-worker');

    assert.equal(first.projectId, project.id);
    assert.equal(first.simulated, false);
    assert.equal(first.deterministicSha256, second.deterministicSha256);
    assert.equal(first.runId, second.runId);
    assert.match(first.deterministicSha256, /^[0-9a-f]{64}$/);
    assert.ok(first.methodology.length > 10);
    assert.ok(first.executionLog.length >= 2);
    assert.ok(first.limitations.length >= 1);
    assert.deepEqual(first.measurements, second.measurements);
  }
});

test('research engine validates invariants and rejects unknown project IDs', async () => {
  const alg = await runResearchExperiment('algebra97', { modulus: 97, generator: 5, a: 23, b: 41 });
  assert.equal(alg.measurements.isPrimeModulus, true);
  assert.equal(alg.measurements.isPrimitiveRoot, true);
  assert.equal(alg.measurements.distributiveLawHolds, true);

  const asdns = await runResearchExperiment('asdns', { entries: 5, testTamperDetection: true });
  assert.equal(asdns.measurements.chainValid, true);
  assert.equal(asdns.measurements.tamperDetected, true);

  const sphere = await runResearchExperiment('sphere-antisphere', { vector: [1, -2, 3, -4] });
  assert.equal(sphere.measurements.invariantVerified, true);

  const aegis = await runResearchExperiment('aegis', { enforceStrictIsolation: true });
  assert.equal(aegis.measurements.isolationPassed, true);

  const aegisLoose = await runResearchExperiment('aegis', { enforceStrictIsolation: false });
  assert.equal(aegisLoose.measurements.isolationPassed, false);

  await assert.rejects(() => runResearchExperiment('nonexistent-project', {}), /UNKNOWN_RESEARCH_PROJECT/);
});
