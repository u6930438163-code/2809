/**
 * Read-only project diagnostics. HTTP destinations are fixed; no execution,
 * deployment, push, file upload, access-token disclosure, or repository switch.
 */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

const REPO = 'u6930438163-code/2809';
const GITHUB = 'https://api.github.com/repos/' + REPO;
const OSV_ENDPOINT = 'https://api.osv.dev/v1/querybatch';
const MAX_LOCK_BYTES = 2 * 1024 * 1024;
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_PACKAGES = 1000;
const MAX_FINDINGS = 1000;
const MAX_OSV_REQUESTS = 20;
const BATCH_SIZE = 100;
const NETWORK_TIMEOUT_MS = 8_000;
const AUDIT_TIMEOUT_MS = 40_000;
const AUDIT_SCOPE = 'Known OSV advisory IDs for pinned direct and transitive npm versions; no claim about operating-system/runtime CVEs, source code, deployed host, exploitability, or CVE aliases absent from querybatch.';

type ObjectRecord = Record<string, unknown>;
type Fetch = typeof fetch;
function record(value: unknown): value is ObjectRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

class DiagnosticError extends Error {
  constructor(readonly code: string) { super(code); }
}

function errCode(error: unknown): string {
  return error instanceof DiagnosticError ? error.code : 'REMOTE_UNAVAILABLE';
}

// Do not propagate remote error text (it may contain sensitive details).
async function boundedJson(transport: Fetch, url: string, init: RequestInit, provider: string, timeout = NETWORK_TIMEOUT_MS): Promise<unknown> {
  const signal = AbortSignal.timeout(timeout);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await transport(url, { ...init, redirect: 'error', signal });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new DiagnosticError(provider + '_HTTP_' + response.status);
    }
    const length = response.headers.get('content-length');
    if (length && Number(length) > MAX_JSON_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new DiagnosticError(provider + '_RESPONSE_TOO_LARGE');
    }
    if (!response.body) throw new DiagnosticError(provider + '_INVALID_RESPONSE');
    reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    while (true) {
      // fetch honours AbortSignal; explicitly check between reads as well.
      signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_JSON_BYTES) {
        throw new DiagnosticError(provider + '_RESPONSE_TOO_LARGE');
      }
      chunks.push(chunk.value);
    }
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    } catch { throw new DiagnosticError(provider + '_INVALID_RESPONSE'); }
  } catch (error) {
    if (error instanceof DiagnosticError) throw error;
    throw new DiagnosticError(provider + (signal.aborted ? '_TIMEOUT' : '_UNAVAILABLE'));
  } finally {
    if (reader) {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
}

function stringField(value: unknown, limit: number, token = ''): string | null {
  if (typeof value !== 'string') return null;
  let result = value.replace(/[\u0000-\u001f\u007f]/g, ' ');
  if (token) result = result.split(token).join('[REDACTED]');
  return result.slice(0, limit);
}

function safeCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function safeDate(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40 || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

function validSha(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{40}$/i.test(value);
}

/** Calls GitHub's documented REST API using only the project's configured token. */
export async function getPlusDevopsStatus(options: { env?: NodeJS.ProcessEnv; transport?: Fetch } = {}) {
  const env = options.env ?? process.env;
  const transport = options.transport ?? fetch;
  const token = env.GITHUB_TOKEN?.trim() || '';
  const configuredRepo = env.GITHUB_REPO?.trim() || REPO;
  // SYSTEM 2810's earlier branch is migrated to main by server/config.ts.
  const configuredBranch = env.GITHUB_BRANCH?.trim() || 'main';
  const branch = configuredBranch === 'system-2810' ? 'main' : configuredBranch;
  const now = new Date().toISOString();
  const base = { source: 'GitHub REST API', repository: REPO, branch: 'main', checkedAt: now, readOnly: true as const };
  if (configuredRepo.toLowerCase() !== REPO || branch !== 'main') {
    return { ...base, ok: false as const, code: 'GITHUB_SCOPE_MISMATCH' };
  }
  if (!token || /[\s\u0000-\u001f\u007f]/.test(token) || token.length > 1024) {
    return { ...base, ok: false as const, code: 'GITHUB_TOKEN_MISSING_OR_INVALID' };
  }
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Bastilla-2809-DevOps',
  };
  const get = (path: string) => boundedJson(transport, GITHUB + path, { method: 'GET', headers }, 'GITHUB');
  let stage = 'repository';
  try {
    const metadata = await get('');
    if (!record(metadata) || typeof metadata.full_name !== 'string' || metadata.full_name.toLowerCase() !== REPO ||
        typeof metadata.private !== 'boolean') {
      throw new DiagnosticError('GITHUB_INVALID_REPOSITORY');
    }
    stage = 'branch';
    const reference = await get('/git/ref/heads/main');
    if (!record(reference) || reference.ref !== 'refs/heads/main' || !record(reference.object) ||
        reference.object.type !== 'commit' || !validSha(reference.object.sha)) {
      throw new DiagnosticError('GITHUB_INVALID_REF');
    }
    const head = reference.object.sha;
    stage = 'workflows';
    const workflows = await get('/actions/runs?' + new URLSearchParams({
      branch: 'main', head_sha: head, event: 'push', per_page: '20', exclude_pull_requests: 'true',
    }).toString());
    if (!record(workflows) || !Array.isArray(workflows.workflow_runs) || workflows.workflow_runs.length > 20 ||
        safeCount(workflows.total_count) === null) {
      throw new DiagnosticError('GITHUB_INVALID_WORKFLOWS');
    }
    const runs = workflows.workflow_runs.map((item) => {
      if (!record(item) || item.head_sha !== head || item.head_branch !== 'main' || item.event !== 'push' ||
          typeof item.status !== 'string' || (item.conclusion !== null && typeof item.conclusion !== 'string') ||
          safeCount(item.id) === null) {
        throw new DiagnosticError('GITHUB_INVALID_RUN');
      }
      return {
        id: item.id as number,
        name: stringField(item.name, 120, token),
        status: stringField(item.status, 40, token),
        conclusion: stringField(item.conclusion, 40, token),
        startedAt: safeDate(item.run_started_at),
        updatedAt: safeDate(item.updated_at),
        url: 'https://github.com/' + REPO + '/actions/runs/' + item.id,
      };
    });
    const total = workflows.total_count as number;
    if (total < runs.length) throw new DiagnosticError('GITHUB_INVALID_WORKFLOWS');
    const complete = total === runs.length;
    const ciState = !runs.length ? (complete ? 'NO_RUNS' : 'INCOMPLETE')
      : runs.some((run) => run.status === 'completed' && run.conclusion !== 'success') ? 'NOT_ALL_SUCCESS'
      : runs.some((run) => run.status !== 'completed') ? 'PENDING'
      : complete ? 'SUCCESS' : 'INCOMPLETE';
    return {
      ...base, ok: true as const, headSha: head,
      repositoryMetadata: {
        private: metadata.private,
        archived: typeof metadata.archived === 'boolean' ? metadata.archived : null,
        primaryLanguage: stringField(metadata.language, 80, token),
        defaultBranch: stringField(metadata.default_branch, 120, token),
        updatedAt: safeDate(metadata.updated_at),
        lastPushAt: safeDate(metadata.pushed_at),
        sizeKiB: safeCount(metadata.size),
        openIssuesAndPullRequests: safeCount(metadata.open_issues_count),
      },
      ci: { state: ciState, runs, total, complete },
      liveDeploymentVerified: false,
      scope: 'Read-only repository metadata and push workflow runs for the observed head; workflow success alone does not establish a live deployment.',
    };
  } catch (error) {
    return { ...base, ok: false as const, stage, code: errCode(error) };
  }
}

type PackageVersion = { name: string; version: string };
type OsvQuery = { package: { ecosystem: 'npm'; name: string }; version: string; page_token?: string };

// Bun's text lockfile is JSON with optional JSONC comments/trailing commas.
// Strings are preserved byte-for-byte; never execute/eval the input.
export function parsePlusBunLock(text: string): { packages: PackageVersion[]; entries: number; unsupportedEntries: number } {
  if (Buffer.byteLength(text, 'utf8') > MAX_LOCK_BYTES) throw new DiagnosticError('LOCKFILE_TOO_LARGE');
  let parsed: unknown;
  try {
    const withoutComments = text.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, match => match.startsWith('"') ? match : ' ');
    const withoutTrailingCommas = withoutComments.replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g, match => match === ',' ? '' : match);
    parsed = JSON.parse(withoutTrailingCommas);
  } catch { throw new DiagnosticError('LOCKFILE_INVALID_JSON'); }
  if (!record(parsed) || !record(parsed.packages)) throw new DiagnosticError('LOCKFILE_PACKAGES_MISSING');
  const seen = new Map<string, PackageVersion>();
  const entries = Object.values(parsed.packages);
  if (!entries.length) throw new DiagnosticError('LOCKFILE_PACKAGES_MISSING');
  if (entries.length > MAX_PACKAGES * 3) throw new DiagnosticError('LOCKFILE_TOO_MANY_ENTRIES');
  let unsupportedEntries = 0;
  for (const entry of entries) {
    const spec = Array.isArray(entry) && typeof entry[0] === 'string' ? entry[0] : '';
    // Only exact npm names and pinned semantic versions; never send URLs,
    // paths, git refs, workspace names or source code to the advisory service.
    const match = spec.length <= 300
      ? /^((?:@[a-zA-Z0-9][a-zA-Z0-9._-]*\/)?[a-zA-Z0-9][a-zA-Z0-9._-]*)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/.exec(spec)
      : null;
    if (!match) { unsupportedEntries++; continue; }
    const [, name, version] = match;
    seen.set(name + '@' + version, { name, version });
    if (seen.size > MAX_PACKAGES) throw new DiagnosticError('LOCKFILE_TOO_MANY_PACKAGES');
  }
  if (!seen.size) throw new DiagnosticError('LOCKFILE_NO_EXACT_NPM_PACKAGES');
  return { entries: entries.length, unsupportedEntries, packages: Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version)) };
}

async function readBunLock(): Promise<string> {
  const lock = await open(new URL('../bun.lock', import.meta.url), constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await lock.stat();
    if (!info.isFile() || info.size > MAX_LOCK_BYTES) throw new DiagnosticError('LOCKFILE_TOO_LARGE_OR_INVALID');
    // Read with a fixed maximum; file growth cannot bypass the bound.
    const contents = Buffer.alloc(MAX_LOCK_BYTES + 1);
    let read = 0;
    while (read <= MAX_LOCK_BYTES) {
      const result = await lock.read(contents, read, contents.length - read, read);
      if (!result.bytesRead) break;
      read += result.bytesRead;
      if (read > MAX_LOCK_BYTES) throw new DiagnosticError('LOCKFILE_TOO_LARGE');
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(contents.subarray(0, read));
  } finally { await lock.close(); }
}

function validateOsvResult(data: unknown, expected: number): ObjectRecord[] {
  if (!record(data) || !Array.isArray(data.results) || data.results.length !== expected || !data.results.every(record)) {
    throw new DiagnosticError('OSV_INVALID_RESPONSE');
  }
  return data.results;
}

/** Query current OSV advisories for the exact versions in the local Bun lockfile. */
export async function auditPlusDependencies(options: { transport?: Fetch; lockfileText?: string } = {}) {
  const transport = options.transport ?? fetch;
  const base = { source: 'OSV.dev querybatch', lockfile: 'bun.lock', startedAt: new Date().toISOString(), readOnly: true as const };
  let locked: ReturnType<typeof parsePlusBunLock>;
  let lockSha256: string;
  try {
    // The string option is for test injection, not a path or a request argument.
    const text = options.lockfileText ?? await readBunLock();
    locked = parsePlusBunLock(text);
    lockSha256 = createHash('sha256').update(text).digest('hex');
  } catch (error) {
    return {
      ...base, ok: false as const, status: 'UNAVAILABLE',
      code: error instanceof DiagnosticError ? error.code : 'LOCKFILE_UNAVAILABLE', complete: false,
      finishedAt: new Date().toISOString(), lockSha256: null, lockEntries: 0, unsupportedEntries: 0,
      exactNpmVersions: 0, queriedVersions: 0, fullyCheckedVersions: 0,
      advisoryMatches: 0, findings: [], scope: AUDIT_SCOPE,
    };
  }
  const end = Date.now() + AUDIT_TIMEOUT_MS;
  let requestCount = 0;
  const findings = new Map<string, { package: string; version: string; advisoryId: string; advisoryUrl: string }>();
  const completed = new Set<number>();
  const attempted = new Set<number>();
  let failure: string | null = null;
  let pending = locked.packages.map((pkg, index) => ({ index, query: { package: { ecosystem: 'npm' as const, name: pkg.name }, version: pkg.version } as OsvQuery }));
  // Process bounded batches and all continuation tokens. A failed or truncated
  // response never yields an all-clear result.
  try {
    while (pending.length) {
      const remaining = end - Date.now();
      if (++requestCount > MAX_OSV_REQUESTS || remaining <= 0) throw new DiagnosticError('OSV_QUERY_LIMIT');
      const batch = pending.slice(0, BATCH_SIZE);
      pending = pending.slice(BATCH_SIZE);
      for (const row of batch) attempted.add(row.index);
      const data = await boundedJson(transport, OSV_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ queries: batch.map(row => row.query) }),
      }, 'OSV', Math.min(remaining, NETWORK_TIMEOUT_MS));
      const results = validateOsvResult(data, batch.length);
      for (let i = 0; i < batch.length; i++) {
        const { index, query } = batch[i];
        const obj = results[i];
        if (Object.keys(obj).some(key => key !== 'vulns' && key !== 'next_page_token')) throw new DiagnosticError('OSV_INVALID_RESPONSE');
        if (obj.vulns !== undefined && !Array.isArray(obj.vulns)) throw new DiagnosticError('OSV_INVALID_RESPONSE');
        const vulns = (obj.vulns || []) as unknown[];
        for (const vuln of vulns) {
          if (!record(vuln) || typeof vuln.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,149}$/.test(vuln.id)) {
            throw new DiagnosticError('OSV_INVALID_ADVISORY_ID');
          }
          const key = index + '\0' + vuln.id;
          if (!findings.has(key)) {
            if (findings.size >= MAX_FINDINGS) throw new DiagnosticError('OSV_FINDINGS_LIMIT');
            findings.set(key, {
              package: query.package.name, version: query.version, advisoryId: vuln.id,
              advisoryUrl: 'https://osv.dev/vulnerability/' + encodeURIComponent(vuln.id),
            });
          }
        }
        if (obj.next_page_token !== undefined && typeof obj.next_page_token !== 'string') throw new DiagnosticError('OSV_INVALID_PAGE_TOKEN');
        if (typeof obj.next_page_token === 'string' && obj.next_page_token.length > 0) {
          if (obj.next_page_token.length > 4096 || obj.next_page_token === query.page_token) throw new DiagnosticError('OSV_INVALID_PAGE_TOKEN');
          pending.push({ index, query: { ...query, page_token: obj.next_page_token } });
        } else {
          completed.add(index);
        }
      }
    }
  } catch (error) { failure = errCode(error); }
  const complete = !failure && locked.unsupportedEntries === 0 && completed.size === locked.packages.length;
  const status = !complete ? 'INCOMPLETE' : findings.size ? 'ADVISORIES_FOUND' : 'NO_KNOWN_ADVISORIES';
  return {
    ...base, ok: complete, status, complete, code: failure ?? (locked.unsupportedEntries ? 'UNSUPPORTED_LOCK_ENTRIES' : null),
    finishedAt: new Date().toISOString(), lockSha256,
    lockEntries: locked.entries, unsupportedEntries: locked.unsupportedEntries,
    exactNpmVersions: locked.packages.length, queriedVersions: attempted.size, fullyCheckedVersions: completed.size,
    advisoryMatches: findings.size, findings: [...findings.values()],
    scope: AUDIT_SCOPE,
  };
}
