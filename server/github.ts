import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_GITHUB_REPOSITORY = 'u6930438163-code/2809';
export const DEFAULT_GITHUB_BRANCH = 'main';
const GITHUB_API_ROOT = 'https://api.github.com';

const PUBLIC_ROOT = `${GITHUB_API_ROOT}/repos/${DEFAULT_GITHUB_REPOSITORY}`;
const PUBLIC_ROUTES = {
  status: '',
  commits: '/commits?sha=main',
  branches: '/branches',
  issues: '/issues',
  prs: '/pulls',
  actions: '/actions/runs',
  releases: '/releases',
  files: '/contents',
} as const;

export interface GitHubConfig {
  token: string;
  tokenPresent: boolean;
  repository: string;
  branch: string;
}

export function resolveGitHubConfig(): GitHubConfig {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  const rawRepo = (process.env.GITHUB_REPOSITORY || DEFAULT_GITHUB_REPOSITORY).trim();
  const repository = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(rawRepo) ? rawRepo : DEFAULT_GITHUB_REPOSITORY;
  const rawBranch = (process.env.GITHUB_BRANCH || DEFAULT_GITHUB_BRANCH).trim();
  const branch = rawBranch === 'main' ? 'main' : DEFAULT_GITHUB_BRANCH;
  return {
    token,
    tokenPresent: token.length > 0,
    repository,
    branch,
  };
}

export function isSafeSyncPath(relPath: string): boolean {
  if (!relPath || typeof relPath !== 'string') return false;
  if (relPath.startsWith('/') || relPath.includes('\\') || relPath.includes('\0')) return false;
  const parts = relPath.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) return false;

  const base = parts[parts.length - 1];
  const lower = relPath.toLowerCase();
  const lowerBase = base.toLowerCase();

  // Never allow secrets, local env files (except .env.example), keys, DBs, build/cache/temp dirs
  if (lowerBase !== '.env.example') {
    if (lowerBase === '.env' || lowerBase.startsWith('.env.')) return false;
    if (lowerBase === '.dev.vars' || lowerBase.startsWith('.dev.vars.')) return false;
  }
  if (/\.(pem|key|p12|pfx|jks|sqlite|sqlite3|db|wal|shm)$/i.test(lowerBase)) return false;
  if (lowerBase === 'id_rsa' || lowerBase === 'id_ed25519' || lowerBase.endsWith('_rsa')) return false;

  const blockedTopDirs = new Set([
    '.git',
    'data',
    'node_modules',
    'dist',
    '.wrangler',
    '.aistudio',
    '.playwright-cli',
    'certs',
    'keys',
    'secrets',
  ]);
  if (blockedTopDirs.has(parts[0].toLowerCase())) return false;
  if (lower.includes('/.git/')) return false;

  return true;
}

export function computeGitBlobSha(content: Buffer | string): string {
  const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
  const header = Buffer.from(`blob ${buf.length}\0`, 'utf8');
  return crypto.createHash('sha1').update(header).update(buf).digest('hex');
}

function scrubToken(text: string, token: string): string {
  if (!token) return text;
  return text.split(token).join('[REDACTED]');
}

async function ghApiFetch(
  apiPath: string,
  options?: {
    method?: string;
    body?: unknown;
    request?: typeof fetch;
    requireAuth?: boolean;
  }
): Promise<{
  ok: boolean;
  status: number;
  data: Record<string, unknown> | unknown[] | null;
  rateLimitRemaining: string | null;
  error?: string;
}> {
  const cfg = resolveGitHubConfig();
  const req = options?.request ?? fetch;
  if (options?.requireAuth && !cfg.token) {
    return {
      ok: false,
      status: 401,
      data: null,
      rateLimitRemaining: null,
      error: 'Brak GITHUB_TOKEN w zmiennych środowiskowych.',
    };
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Statek-2809-Bridge/2.0',
  };
  if (cfg.token) {
    headers.Authorization = `Bearer ${cfg.token}`;
  }
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const url = `${GITHUB_API_ROOT}${apiPath}`;
  try {
    const res = await req(url, {
      method: options?.method ?? 'GET',
      headers,
      ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(12_000),
    });
    const rateLimitRemaining = res.headers?.get?.('x-ratelimit-remaining') ?? null;
    const text = await res.text().catch(() => '');
    let parsed: Record<string, unknown> | unknown[] | null = null;
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown> | unknown[];
      } catch {
        parsed = null;
      }
    }
    if (!res.ok) {
      const msg =
        parsed && !Array.isArray(parsed) && typeof parsed.message === 'string'
          ? parsed.message
          : `GitHub HTTP ${res.status}`;
      return {
        ok: false,
        status: res.status,
        data: parsed,
        rateLimitRemaining,
        error: scrubToken(msg, cfg.token),
      };
    }
    return { ok: true, status: res.status, data: parsed, rateLimitRemaining };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 503,
      data: null,
      rateLimitRemaining: null,
      error: scrubToken(msg, cfg.token),
    };
  }
}

export async function verifyGitHubToken(
  request: typeof fetch = fetch,
  _options?: { cwd?: string }
): Promise<{
  ok: boolean;
  reachable: boolean;
  login: string | null;
  repository: string;
  branch: string;
  permissions: { admin: boolean; push: boolean; pull: boolean } | null;
  branchHeadSha: string | null;
  rateLimitRemaining: string | null;
  detail: string;
}> {
  const cfg = resolveGitHubConfig();
  if (!cfg.tokenPresent) {
    return {
      ok: false,
      reachable: false,
      login: null,
      repository: cfg.repository,
      branch: cfg.branch,
      permissions: null,
      branchHeadSha: null,
      rateLimitRemaining: null,
      detail: 'Brak zmiennej GITHUB_TOKEN.',
    };
  }

  const [userRes, repoRes, commitRes] = await Promise.all([
    ghApiFetch('/user', { request, requireAuth: true }),
    ghApiFetch(`/repos/${cfg.repository}`, { request, requireAuth: true }),
    ghApiFetch(`/repos/${cfg.repository}/commits/${encodeURIComponent(cfg.branch)}`, { request, requireAuth: true }),
  ]);

  if (!repoRes.ok) {
    return {
      ok: false,
      reachable: repoRes.status > 0 || userRes.status > 0,
      login: userRes.ok && userRes.data && !Array.isArray(userRes.data) ? String(userRes.data.login || '') || null : null,
      repository: cfg.repository,
      branch: cfg.branch,
      permissions: null,
      branchHeadSha: null,
      rateLimitRemaining: repoRes.rateLimitRemaining,
      detail: repoRes.error || `GitHub HTTP ${repoRes.status}`,
    };
  }

  const repoObj = (repoRes.data && !Array.isArray(repoRes.data) ? repoRes.data : {}) as Record<string, unknown>;
  const permsObj = (repoObj.permissions && typeof repoObj.permissions === 'object' ? repoObj.permissions : null) as
    | { admin?: boolean; push?: boolean; pull?: boolean }
    | null;
  const permissions = permsObj
    ? {
        admin: Boolean(permsObj.admin),
        push: Boolean(permsObj.push),
        pull: Boolean(permsObj.pull),
      }
    : null;
  const login =
    userRes.ok && userRes.data && !Array.isArray(userRes.data) && typeof userRes.data.login === 'string'
      ? userRes.data.login
      : null;
  const branchHeadSha =
    commitRes.ok && commitRes.data && !Array.isArray(commitRes.data) && typeof commitRes.data.sha === 'string'
      ? commitRes.data.sha
      : null;

  return {
    ok: true,
    reachable: true,
    login,
    repository: cfg.repository,
    branch: cfg.branch,
    permissions,
    branchHeadSha,
    rateLimitRemaining: repoRes.rateLimitRemaining ?? commitRes.rateLimitRemaining ?? userRes.rateLimitRemaining,
    detail: `Połączono z ${cfg.repository}@${cfg.branch}${login ? ` (@${login})` : ''}.`,
  };
}

function walkSafeLocalFiles(rootDir: string, currentRel = '', acc = new Map<string, string>()): Map<string, string> {
  const targetDir = currentRel ? path.join(rootDir, currentRel) : rootDir;
  if (!fs.existsSync(targetDir)) return acc;

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(targetDir, { withFileTypes: true });
  } catch {
    return acc;
  }

  for (const entry of entries) {
    const rel = currentRel ? `${currentRel}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      const top = rel.split('/')[0].toLowerCase();
      if (['.git', 'data', 'node_modules', 'dist', '.wrangler', '.aistudio', '.playwright-cli', 'certs', 'keys', 'secrets'].includes(top)) {
        continue;
      }
      walkSafeLocalFiles(rootDir, rel, acc);
    } else if (entry.isFile()) {
      if (!isSafeSyncPath(rel)) continue;
      try {
        const content = fs.readFileSync(path.join(rootDir, rel));
        acc.set(rel, computeGitBlobSha(content));
      } catch {
        // skip unreadable file
      }
    }
  }
  return acc;
}

export interface GitHubTreeDiffResult {
  ok: boolean;
  repository: string;
  branch: string;
  remoteHeadSha: string | null;
  inSyncCount: number;
  localModifiedFiles: string[];
  localOnlyFiles: string[];
  remoteOnlyFiles: string[];
  rateLimitRemaining: string | null;
  detail: string;
}

export async function compareWorkspaceWithGitHub(options?: {
  cwd?: string;
  request?: typeof fetch;
}): Promise<GitHubTreeDiffResult> {
  const cfg = resolveGitHubConfig();
  const cwd = options?.cwd ?? process.cwd();
  const req = options?.request ?? fetch;

  const commitRes = await ghApiFetch(`/repos/${cfg.repository}/commits/${encodeURIComponent(cfg.branch)}`, {
    request: req,
    requireAuth: Boolean(cfg.token),
  });
  const remoteHeadSha =
    commitRes.ok && commitRes.data && !Array.isArray(commitRes.data) && typeof commitRes.data.sha === 'string'
      ? commitRes.data.sha
      : null;

  const treeRef = remoteHeadSha || cfg.branch;
  const treeRes = await ghApiFetch(
    `/repos/${cfg.repository}/git/trees/${encodeURIComponent(treeRef)}?recursive=1`,
    { request: req, requireAuth: Boolean(cfg.token) }
  );

  if (!treeRes.ok || !treeRes.data || Array.isArray(treeRes.data)) {
    return {
      ok: false,
      repository: cfg.repository,
      branch: cfg.branch,
      remoteHeadSha,
      inSyncCount: 0,
      localModifiedFiles: [],
      localOnlyFiles: [],
      remoteOnlyFiles: [],
      rateLimitRemaining: treeRes.rateLimitRemaining ?? commitRes.rateLimitRemaining,
      detail: treeRes.error || 'Nie udało się pobrać drzewa repozytorium GitHub.',
    };
  }

  const remoteItems = Array.isArray(treeRes.data.tree) ? (treeRes.data.tree as Array<{ path?: string; type?: string; sha?: string }>) : [];
  const remoteMap = new Map<string, string>();
  for (const item of remoteItems) {
    if (item?.type === 'blob' && typeof item.path === 'string' && typeof item.sha === 'string') {
      if (!isSafeSyncPath(item.path)) continue;
      remoteMap.set(item.path, item.sha);
    }
  }

  const localMap = walkSafeLocalFiles(cwd);
  let inSyncCount = 0;
  const localModifiedFiles: string[] = [];
  const localOnlyFiles: string[] = [];
  const remoteOnlyFiles: string[] = [];

  for (const [rel, localSha] of localMap.entries()) {
    const rSha = remoteMap.get(rel);
    if (!rSha) {
      localOnlyFiles.push(rel);
    } else if (rSha === localSha) {
      inSyncCount += 1;
    } else {
      localModifiedFiles.push(rel);
    }
  }
  for (const rel of remoteMap.keys()) {
    if (!localMap.has(rel)) {
      remoteOnlyFiles.push(rel);
    }
  }

  localModifiedFiles.sort();
  localOnlyFiles.sort();
  remoteOnlyFiles.sort();

  const totalDiff = localModifiedFiles.length + localOnlyFiles.length + remoteOnlyFiles.length;
  return {
    ok: true,
    repository: cfg.repository,
    branch: cfg.branch,
    remoteHeadSha,
    inSyncCount,
    localModifiedFiles,
    localOnlyFiles,
    remoteOnlyFiles,
    rateLimitRemaining: treeRes.rateLimitRemaining ?? commitRes.rateLimitRemaining,
    detail:
      totalDiff === 0
        ? `Workspace zgodny z ${cfg.repository}@${cfg.branch} (${inSyncCount} plików).`
        : `Różnice względem ${cfg.repository}@${cfg.branch}: zmienione=${localModifiedFiles.length}, lokalne=${localOnlyFiles.length}, zdalne=${remoteOnlyFiles.length}.`,
  };
}

export async function writeGitHubFile(
  relPath: string,
  content: string,
  commitMessage: string,
  expectedSha?: string,
  request: typeof fetch = fetch
): Promise<{
  ok: boolean;
  status: 'CREATED' | 'UPDATED' | 'BLOCKED_UNSAFE_PATH' | 'CONFLICT_SHA_MISMATCH' | 'ERROR';
  path: string;
  commitSha?: string;
  commitUrl?: string;
  remoteSha?: string;
  detail: string;
}> {
  const cleanPath = relPath.trim().replace(/^\/+/, '');
  if (!isSafeSyncPath(cleanPath)) {
    return {
      ok: false,
      status: 'BLOCKED_UNSAFE_PATH',
      path: cleanPath,
      detail: `Ścieżka "${cleanPath}" jest zablokowana (ochrona sekretów, baz i katalogów systemowych).`,
    };
  }

  const cfg = resolveGitHubConfig();
  if (!cfg.tokenPresent) {
    return {
      ok: false,
      status: 'ERROR',
      path: cleanPath,
      detail: 'Brak GITHUB_TOKEN w środowisku.',
    };
  }

  const encodedPath = cleanPath.split('/').map(encodeURIComponent).join('/');
  const getRes = await ghApiFetch(`/repos/${cfg.repository}/contents/${encodedPath}?ref=${encodeURIComponent(cfg.branch)}`, {
    request,
    requireAuth: true,
  });

  let existingSha: string | undefined;
  if (getRes.ok && getRes.data && !Array.isArray(getRes.data) && typeof getRes.data.sha === 'string') {
    existingSha = getRes.data.sha;
  } else if (!getRes.ok && getRes.status !== 404) {
    return {
      ok: false,
      status: 'ERROR',
      path: cleanPath,
      detail: getRes.error || `GitHub HTTP ${getRes.status}`,
    };
  }

  if (expectedSha && existingSha && expectedSha !== existingSha) {
    return {
      ok: false,
      status: 'CONFLICT_SHA_MISMATCH',
      path: cleanPath,
      remoteSha: existingSha,
      detail: `Konflikt SHA dla ${cleanPath}: oczekiwano ${expectedSha}, zdalnie jest ${existingSha}.`,
    };
  }

  const putRes = await ghApiFetch(`/repos/${cfg.repository}/contents/${encodedPath}`, {
    method: 'PUT',
    body: {
      message: commitMessage || `Update ${cleanPath}`,
      content: Buffer.from(content, 'utf8').toString('base64'),
      branch: cfg.branch,
      ...(existingSha ? { sha: existingSha } : {}),
    },
    request,
    requireAuth: true,
  });

  if (!putRes.ok || !putRes.data || Array.isArray(putRes.data)) {
    return {
      ok: false,
      status: 'ERROR',
      path: cleanPath,
      detail: putRes.error || `GitHub PUT HTTP ${putRes.status}`,
    };
  }

  const commitObj = (putRes.data.commit && typeof putRes.data.commit === 'object' ? putRes.data.commit : {}) as {
    sha?: string;
    html_url?: string;
  };
  return {
    ok: true,
    status: existingSha ? 'UPDATED' : 'CREATED',
    path: cleanPath,
    commitSha: commitObj.sha,
    commitUrl: commitObj.html_url,
    detail: `${existingSha ? 'Zaktualizowano' : 'Utworzono'} ${cleanPath} na gałęzi ${cfg.branch}.`,
  };
}

export async function getGitHubRepoOverview(request: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const cfg = resolveGitHubConfig();
  const [verification, repoRes, commitsRes, branchesRes, runsRes, rootListing] = await Promise.all([
    verifyGitHubToken(request),
    ghApiFetch(`/repos/${cfg.repository}`, { request }),
    ghApiFetch(`/repos/${cfg.repository}/commits?sha=${encodeURIComponent(cfg.branch)}&per_page=8`, { request }),
    ghApiFetch(`/repos/${cfg.repository}/branches?per_page=10`, { request }),
    ghApiFetch(`/repos/${cfg.repository}/actions/runs?per_page=5`, { request }),
    listGitHubFiles('', request),
  ]);

  if (!repoRes.ok) {
    return {
      ok: false,
      verification,
      repository: cfg.repository,
      branch: cfg.branch,
      error: repoRes.error,
      rootFiles: [],
      recentCommits: [],
    };
  }
  const repoObj = (repoRes.data && !Array.isArray(repoRes.data) ? repoRes.data : {}) as Record<string, unknown>;
  const commits = Array.isArray(commitsRes.data)
    ? commitsRes.data.map((c: unknown) => {
        const rec = c as { sha?: string; commit?: { message?: string; author?: { date?: string } }; html_url?: string };
        return {
          sha: rec.sha?.slice(0, 8),
          message: rec.commit?.message?.split('\n')[0] || '',
          date: rec.commit?.author?.date,
          url: rec.html_url,
        };
      })
    : [];
  const branches = Array.isArray(branchesRes.data)
    ? branchesRes.data.map((b: unknown) => {
        const rec = b as { name?: string; commit?: { sha?: string } };
        return { name: rec.name, sha: rec.commit?.sha?.slice(0, 8) };
      })
    : [];
  const runsRaw =
    runsRes.data && !Array.isArray(runsRes.data) && Array.isArray(runsRes.data.workflow_runs)
      ? runsRes.data.workflow_runs
      : [];
  const rootFiles =
    rootListing.ok && Array.isArray(rootListing.entries) ? rootListing.entries : [];

  return {
    ok: true,
    verification,
    repository: cfg.repository,
    branch: cfg.branch,
    fullName: repoObj.full_name,
    defaultBranch: repoObj.default_branch,
    pushedAt: repoObj.pushed_at,
    htmlUrl: repoObj.html_url,
    rootFiles,
    recentCommits: commits,
    commits,
    branches,
    workflowRunsCount: runsRaw.length,
  };
}

export async function listGitHubCommits(limit = 10, request: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const cfg = resolveGitHubConfig();
  const clamped = Math.max(1, Math.min(30, Math.round(limit)));
  const res = await ghApiFetch(
    `/repos/${cfg.repository}/commits?sha=${encodeURIComponent(cfg.branch)}&per_page=${clamped}`,
    { request }
  );
  if (!res.ok || !Array.isArray(res.data)) {
    return { ok: false, error: res.error || 'Błąd pobierania commitów.', commits: [] };
  }
  const commits = res.data.map((c: unknown) => {
    const rec = c as {
      sha?: string;
      html_url?: string;
      commit?: { message?: string; author?: { name?: string; date?: string } };
    };
    return {
      sha: (rec.sha || '').slice(0, 8),
      fullSha: rec.sha || '',
      message: rec.commit?.message?.split('\n')[0] || '',
      author: rec.commit?.author?.name || '',
      date: rec.commit?.author?.date || '',
      url: rec.html_url || '',
    };
  });
  return { ok: true, repository: cfg.repository, branch: cfg.branch, commits };
}

export async function listGitHubBranches(request: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const cfg = resolveGitHubConfig();
  const res = await ghApiFetch(`/repos/${cfg.repository}/branches?per_page=30`, { request });
  if (!res.ok || !Array.isArray(res.data)) {
    return { ok: false, error: res.error || 'Błąd pobierania gałęzi.', branches: [] };
  }
  const branches = res.data.map((b: unknown) => {
    const rec = b as { name?: string; protected?: boolean; commit?: { sha?: string } };
    return {
      name: rec.name || '',
      protected: Boolean(rec.protected),
      sha: (rec.commit?.sha || '').slice(0, 12),
    };
  });
  return { ok: true, repository: cfg.repository, branches };
}

export async function listGitHubFiles(dirPath = '', request: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const cfg = resolveGitHubConfig();
  const clean = dirPath.trim().replace(/^\/+|\/+$/g, '');
  if (clean && clean.split('/').some((s) => !s || s === '.' || s === '..')) {
    return { ok: false, error: 'Nieprawidłowa ścieżka katalogu.' };
  }
  const encoded = clean ? `/${clean.split('/').map(encodeURIComponent).join('/')}` : '';
  const res = await ghApiFetch(`/repos/${cfg.repository}/contents${encoded}?ref=${encodeURIComponent(cfg.branch)}`, {
    request,
  });
  if (!res.ok || !Array.isArray(res.data)) {
    return { ok: false, error: res.error || 'Nie udało się wylistować plików GitHub.', entries: [] };
  }
  const entries = res.data.map((e: unknown) => {
    const rec = e as { name?: string; path?: string; type?: string; size?: number; sha?: string };
    return {
      name: rec.name,
      path: rec.path,
      type: rec.type,
      size: rec.size,
      sha: rec.sha,
    };
  });
  return { ok: true, path: clean || '/', entries };
}

export async function readGitHubFile(filePath: string, request: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const cfg = resolveGitHubConfig();
  const clean = filePath.trim().replace(/^\/+/, '');
  if (!clean || clean.split('/').some((s) => !s || s === '.' || s === '..')) {
    return { ok: false, error: 'Nieprawidłowa ścieżka pliku.' };
  }
  const encoded = clean.split('/').map(encodeURIComponent).join('/');
  const res = await ghApiFetch(`/repos/${cfg.repository}/contents/${encoded}?ref=${encodeURIComponent(cfg.branch)}`, {
    request,
  });
  if (!res.ok || !res.data || Array.isArray(res.data)) {
    return { ok: false, error: res.error || 'Nie udało się odczytać pliku z GitHub.' };
  }
  const obj = res.data as { encoding?: string; size?: number; content?: string; sha?: string };
  if (obj.encoding !== 'base64' || (typeof obj.size === 'number' && obj.size > 64000) || typeof obj.content !== 'string') {
    return { ok: false, error: 'Wybierz plik tekstowy do 64 kB.' };
  }
  const text = Buffer.from(obj.content, 'base64').toString('utf8');
  if (text.includes('\0')) {
    return { ok: false, error: 'Plik binarny.' };
  }
  return { ok: true, path: clean, sha: obj.sha, size: obj.size ?? Buffer.byteLength(text, 'utf8'), content: text };
}

export async function listGitHubIssues(
  state: 'open' | 'closed' | 'all' = 'open',
  limit = 15,
  request: typeof fetch = fetch
): Promise<Record<string, unknown>> {
  const cfg = resolveGitHubConfig();
  const clamped = Math.max(1, Math.min(30, Math.round(limit)));
  const res = await ghApiFetch(`/repos/${cfg.repository}/issues?state=${state}&per_page=${clamped}`, { request });
  if (!res.ok || !Array.isArray(res.data)) {
    return { ok: false, error: res.error || 'Błąd pobierania issues.', issues: [] };
  }
  const issues = res.data
    .filter((i: unknown) => !(i as { pull_request?: unknown }).pull_request)
    .map((i: unknown) => {
      const rec = i as { number?: number; title?: string; state?: string; html_url?: string; updated_at?: string };
      return {
        number: rec.number,
        title: rec.title,
        state: rec.state,
        url: rec.html_url,
        updatedAt: rec.updated_at,
      };
    });
  return { ok: true, issues };
}

export async function createGitHubIssue(
  title: string,
  body: string,
  labels: string[] = [],
  request: typeof fetch = fetch
): Promise<Record<string, unknown>> {
  const cfg = resolveGitHubConfig();
  if (!title.trim()) return { ok: false, error: 'Tytuł zgłoszenia jest wymagany.' };
  const res = await ghApiFetch(`/repos/${cfg.repository}/issues`, {
    method: 'POST',
    body: { title: title.trim(), body, labels },
    request,
    requireAuth: true,
  });
  if (!res.ok || !res.data || Array.isArray(res.data)) {
    return { ok: false, error: res.error || 'Nie udało się utworzyć zgłoszenia.' };
  }
  const rec = res.data as { number?: number; title?: string; html_url?: string };
  return { ok: true, number: rec.number, title: rec.title, url: rec.html_url };
}

export async function listGitHubPullRequests(
  state: 'open' | 'closed' | 'all' = 'open',
  limit = 15,
  request: typeof fetch = fetch
): Promise<Record<string, unknown>> {
  const cfg = resolveGitHubConfig();
  const clamped = Math.max(1, Math.min(30, Math.round(limit)));
  const res = await ghApiFetch(`/repos/${cfg.repository}/pulls?state=${state}&per_page=${clamped}`, { request });
  if (!res.ok || !Array.isArray(res.data)) {
    return { ok: false, error: res.error || 'Błąd pobierania Pull Requestów.', pullRequests: [] };
  }
  const pullRequests = res.data.map((p: unknown) => {
    const rec = p as { number?: number; title?: string; state?: string; html_url?: string };
    return { number: rec.number, title: rec.title, state: rec.state, url: rec.html_url };
  });
  return { ok: true, pullRequests };
}

export async function listGitHubWorkflowRuns(limit = 10, request: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const cfg = resolveGitHubConfig();
  const clamped = Math.max(1, Math.min(30, Math.round(limit)));
  const res = await ghApiFetch(`/repos/${cfg.repository}/actions/runs?per_page=${clamped}`, { request });
  if (!res.ok || !res.data || Array.isArray(res.data)) {
    return { ok: false, error: res.error || 'Błąd pobierania uruchomień Actions.', workflowRuns: [] };
  }
  const runs = Array.isArray(res.data.workflow_runs) ? res.data.workflow_runs : [];
  return {
    ok: true,
    workflowRuns: runs.map((r: unknown) => {
      const rec = r as { id?: number; name?: string; status?: string; conclusion?: string; html_url?: string };
      return { id: rec.id, name: rec.name, status: rec.status, conclusion: rec.conclusion, url: rec.html_url };
    }),
  };
}

export async function listGitHubReleases(limit = 10, request: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const cfg = resolveGitHubConfig();
  const clamped = Math.max(1, Math.min(30, Math.round(limit)));
  const res = await ghApiFetch(`/repos/${cfg.repository}/releases?per_page=${clamped}`, { request });
  if (!res.ok || !Array.isArray(res.data)) {
    return { ok: false, error: res.error || 'Błąd pobierania wydań.', releases: [] };
  }
  return {
    ok: true,
    releases: res.data.map((r: unknown) => {
      const rec = r as { tag_name?: string; name?: string; html_url?: string; published_at?: string };
      return { tag: rec.tag_name, name: rec.name, url: rec.html_url, publishedAt: rec.published_at };
    }),
  };
}

export async function githubCommand(input: string, request: typeof fetch = fetch): Promise<string> {
  const [, cmd = 'help', ...rest] = input.trim().split(/\s+/);
  const pathArg = rest.join(' ');
  const help =
    'GitHub 2809 · gh status | verify | diff | commits | branches | issues | prs | actions | releases | files [katalog] | file <plik>';

  if (cmd === 'verify') {
    const res = await verifyGitHubToken(request);
    return res.ok
      ? `GitHub Token OK · ${res.detail} (pull=${res.permissions?.pull}, push=${res.permissions?.push}, admin=${res.permissions?.admin}, HEAD=${res.branchHeadSha?.slice(0, 8) ?? '—'})`
      : `GitHub Verify BŁĄD: ${res.detail}`;
  }

  if (cmd === 'diff' || cmd === 'sync') {
    const diff = await compareWorkspaceWithGitHub({ request });
    return diff.detail;
  }

  if (!Object.hasOwn(PUBLIC_ROUTES, cmd) && cmd !== 'file') return help;
  if (pathArg && !['files', 'file'].includes(cmd)) return help;
  if (cmd === 'file' && !pathArg) return help;
  if (pathArg && pathArg.split('/').some((s) => !s || s === '.' || s === '..')) return help;

  const route =
    cmd === 'file' || cmd === 'files'
      ? '/contents' + (pathArg ? '/' + pathArg.split('/').map(encodeURIComponent).join('/') : '') + '?ref=main'
      : PUBLIC_ROUTES[cmd as keyof typeof PUBLIC_ROUTES];

  try {
    // Shared chat only sends unauthenticated public reads when GITHUB_TOKEN isn't needed.
    const response = await request(PUBLIC_ROOT + route, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return 'GitHub HTTP ' + response.status;
    const data = await response.json();
    if (cmd === 'status') return [data.full_name, data.default_branch, data.pushed_at, data.html_url].join(' · ');
    if (cmd === 'file') {
      if (data.encoding !== 'base64' || data.size > 64000) return 'Wybierz plik tekstowy do 64 kB.';
      const value = Buffer.from(data.content, 'base64').toString('utf8');
      if (value.includes('\0')) return 'Plik binarny';
      return (
        'GitHub · ' +
        pathArg +
        '\n\n' +
        value
          .slice(0, 6000)
          .split('\n')
          .map((s) => '    ' + s)
          .join('\n') +
        (value.length > 6000 ? '\n…' : '')
      );
    }
    const rows = cmd === 'actions' ? data.workflow_runs : data;
    if (!Array.isArray(rows)) return help;
    return (
      rows
        .filter((x) => cmd !== 'issues' || !x.pull_request)
        .slice(0, 15)
        .map((x) =>
          [
            x.number ? '#' + x.number : '',
            x.sha?.slice(0, 8),
            x.commit?.message?.split('\n')[0] || x.title || x.name || x.tag_name,
            x.conclusion || x.status,
            x.html_url,
          ]
            .filter(Boolean)
            .join(' · ')
        )
        .join('\n\n')
        .slice(0, 6000) || 'Brak wyników na pierwszej stronie.'
    );
  } catch {
    return 'Nie udało się pobrać danych GitHub.';
  }
}
