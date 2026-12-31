import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { auditPlusDependencies, getPlusDevopsStatus, parsePlusBunLock } from './plusDevops';

const repo = 'u6930438163-code/2809';
const head = 'a'.repeat(40);
const fakeToken = 'test-secret-token-not-a-real-credential';
const githubEnv = { GITHUB_TOKEN: fakeToken, GITHUB_REPO: repo, GITHUB_BRANCH: 'main' };

test('GitHub metadata and CI query are restricted to the configured project HEAD', async () => {
  const calls: URL[] = [];
  const stub: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push(url);
    assert.equal(url.origin, 'https://api.github.com');
    assert.equal(init?.method, 'GET');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + fakeToken);
    assert.match(url.pathname, /^\/repos\/u6930438163-code\/2809(?:\/|$)/);
    if (url.pathname.endsWith('/2809')) return Response.json({
      full_name: repo, private: true, archived: false, language: 'TypeScript',
      default_branch: 'main', size: 400, open_issues_count: 7, pushed_at: '2026-12-31T01:00:00Z',
      unused_secret: fakeToken,
    });
    if (url.pathname.endsWith('/git/ref/heads/main')) return Response.json({ ref: 'refs/heads/main', object: { type: 'commit', sha: head } });
    assert.equal(url.searchParams.get('head_sha'), head);
    assert.equal(url.searchParams.get('branch'), 'main');
    assert.equal(url.searchParams.get('event'), 'push');
    return Response.json({
      total_count: 1, workflow_runs: [{ id: 1, name: 'CI', status: 'completed', conclusion: 'success',
        head_sha: head, head_branch: 'main', event: 'push', html_url: 'https://invalid.example/ignored' }],
    });
  };
  const result = await getPlusDevopsStatus({ env: githubEnv, transport: stub });
  assert.equal(result.ok, true);
  if (!result.ok) throw Error('unexpected failure');
  assert.equal(result.headSha, head);
  assert.equal(result.ci.state, 'SUCCESS');
  assert.equal(result.ci.runs[0].url, 'https://github.com/' + repo + '/actions/runs/1');
  assert.equal(result.repositoryMetadata.primaryLanguage, 'TypeScript');
  assert.equal(result.liveDeploymentVerified, false);
  assert.equal(calls.length, 3);
  assert.ok(!JSON.stringify(result).includes(fakeToken));
});

test('GitHub denies a different repository, branch or missing credential without network calls', async () => {
  let calls = 0;
  const transport: typeof fetch = async () => { calls++; throw new Error('must not fetch'); };
  for (const env of [{ GITHUB_TOKEN: fakeToken, GITHUB_REPO: 'other/repo' }, { ...githubEnv, GITHUB_BRANCH: 'private' }, {}]) {
    const result = await getPlusDevopsStatus({ env, transport });
    assert.equal(result.ok, false);
    assert.ok(['GITHUB_SCOPE_MISMATCH', 'GITHUB_TOKEN_MISSING_OR_INVALID'].includes(result.code || ''));
  }
  assert.equal(calls, 0);
});

test('GitHub marks failures honestly and never returns raw upstream errors or secrets', async () => {
  const result = await getPlusDevopsStatus({ env: githubEnv, transport: async () => new Response(fakeToken, { status: 401 }) });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'GITHUB_HTTP_401');
  assert.ok(!JSON.stringify(result).includes(fakeToken));
});

test('GitHub rejects spoofed workflow HEAD and oversized upstream replies', async () => {
  const invalidRef: typeof fetch = async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/2809')) return Response.json({ full_name: repo, private: false });
    if (url.pathname.endsWith('/git/ref/heads/main')) return Response.json({ ref: 'refs/heads/main', object: { type: 'commit', sha: head } });
    return Response.json({ total_count: 1, workflow_runs: [{ id: 2, status: 'completed', conclusion: 'success', head_sha: 'b'.repeat(40), head_branch: 'main', event: 'push' }] });
  };
  const invalid = await getPlusDevopsStatus({ env: githubEnv, transport: invalidRef });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.code, 'GITHUB_INVALID_RUN');
  const oversized = await getPlusDevopsStatus({ env: githubEnv, transport: async () => new Response('ignored', { headers: { 'content-length': '9000000' } }) });
  assert.equal(oversized.ok, false);
  assert.equal(oversized.code, 'GITHUB_RESPONSE_TOO_LARGE');
});

const fixtureLock = `{
  // direct, transitive, scoped, duplicate and trailing commas
  "packages": {
    "sample": ["sample@1.2.3", "https://not-sent.invalid/path", {}],
    "@sample/lib": ["@sample/lib@2.0.0-beta.1", "", {}],
    "nested/sample": ["sample@1.2.3", "", {}],
  },
}`;

test('Bun lock parser handles JSONC, scopes, nested packages and exact deduplication', async () => {
  const fixture = parsePlusBunLock(fixtureLock);
  assert.equal(fixture.entries, 3);
  assert.equal(fixture.unsupportedEntries, 0);
  assert.equal(fixture.packages.length, 2);
  assert.ok(fixture.packages.some(p => p.name === '@sample/lib' && p.version === '2.0.0-beta.1'));
  const actual = parsePlusBunLock(await readFile(new URL('../bun.lock', import.meta.url), 'utf8'));
  assert.ok(actual.entries > 200);
  assert.ok(actual.packages.length > 200);
  assert.equal(actual.unsupportedEntries, 0);
});

test('OSV checks exact package versions, consumes continuations and does not transmit credentials or paths', async () => {
  let n = 0;
  const transport: typeof fetch = async (input, init) => {
    assert.equal(String(input), 'https://api.osv.dev/v1/querybatch');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Authorization'), null);
    const raw = String(init?.body);
    assert.ok(!raw.includes('not-sent.invalid'));
    assert.ok(!raw.includes('nested/sample'));
    const req = JSON.parse(raw);
    assert.ok(req.queries.every((query: { package: { ecosystem: string } }) => query.package.ecosystem === 'npm'));
    if (n++ === 0) {
      assert.equal(req.queries.length, 2);
      return Response.json({ results: req.queries.map((q: { package: { name: string } }) =>
        q.package.name === 'sample' ? { vulns: [{ id: 'CVE-2026-1234' }], next_page_token: 'page-two' } : {}) });
    }
    assert.equal(req.queries.length, 1);
    assert.equal(req.queries[0].page_token, 'page-two');
    return Response.json({ results: [{ vulns: [{ id: 'CVE-2026-1234' }, { id: 'GHSA-abcd-efgh-ijkl' }] }] });
  };
  const result = await auditPlusDependencies({ lockfileText: fixtureLock, transport });
  assert.equal(result.ok, true);
  assert.equal(result.complete, true);
  assert.equal(result.status, 'ADVISORIES_FOUND');
  assert.equal(result.fullyCheckedVersions, 2);
  assert.equal(result.advisoryMatches, 2);
  assert.equal(n, 2);
});

test('OSV empty complete response reports no known advisories, not absolute security', async () => {
  const result = await auditPlusDependencies({ lockfileText: fixtureLock, transport: async () => Response.json({ results: [{}, {}] }) });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'NO_KNOWN_ADVISORIES');
  assert.equal(result.advisoryMatches, 0);
  assert.match(result.scope || '', /no claim about operating-system/);
});

test('OSV invalid response, rate limit, and unsupported entries never report a clean audit', async () => {
  const malformed = await auditPlusDependencies({ lockfileText: fixtureLock, transport: async () => Response.json({ results: [{}] }) });
  assert.equal(malformed.complete, false);
  assert.equal(malformed.status, 'INCOMPLETE');
  assert.equal(malformed.code, 'OSV_INVALID_RESPONSE');
  const limited = await auditPlusDependencies({ lockfileText: fixtureLock, transport: async () => new Response('secret-debug-value', { status: 429 }) });
  assert.equal(limited.complete, false);
  assert.equal(limited.code, 'OSV_HTTP_429');
  assert.ok(!JSON.stringify(limited).includes('secret-debug-value'));
  const unsupported = await auditPlusDependencies({
    lockfileText: JSON.stringify({ packages: { sample: ['sample@1.0.0'], unsupported: ['file:/tmp/private/path'] } }),
    transport: async (_input, init) => { assert.ok(!String(init?.body).includes('private/path')); return Response.json({ results: [{}] }); },
  });
  assert.equal(unsupported.complete, false);
  assert.equal(unsupported.status, 'INCOMPLETE');
  assert.equal(unsupported.unsupportedEntries, 1);
  assert.equal(unsupported.fullyCheckedVersions, 1);
});

test('OSV does not label a truncated second batch complete', async () => {
  const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => ['lib' + i, ['lib' + i + '@1.0.0']]));
  let calls = 0;
  const result = await auditPlusDependencies({
    lockfileText: JSON.stringify({ packages: many }),
    transport: async (_input, init) => {
      if (++calls === 2) throw Error('unavailable: ' + fakeToken);
      const n = JSON.parse(String(init?.body)).queries.length;
      return Response.json({ results: Array.from({ length: n }, () => ({})) });
    },
  });
  assert.equal(result.complete, false);
  assert.equal(result.status, 'INCOMPLETE');
  assert.equal(result.fullyCheckedVersions, 100);
  assert.equal(result.queriedVersions, 101);
  assert.equal(result.code, 'OSV_UNAVAILABLE');
  assert.ok(!JSON.stringify(result).includes(fakeToken));
});
