import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { loadServerConfig, sanitizeOutput, type ServerConfig } from './config';
import { listAgentMemory, upsertAgentMemory } from './store';

const execFileAsync = promisify(execFile);

const MEMORY_KEY_ENABLED = 'github.auto_sync.enabled';
const MEMORY_KEY_INTERVAL = 'github.auto_sync.interval_ms';
const MEMORY_KEY_LAST_STATUS = 'github_auto_sync_status';
const MEMORY_KEY_PENDING_QUEUE = 'github.auto_sync.pending_queue';
const MEMORY_KEY_HISTORY = 'github.auto_sync.history';

const DEFAULT_INTERVAL_MS = 5_000;
const MIN_INTERVAL_MS = 5_000;
const MAX_INTERVAL_MS = 3_600_000;
const MAX_SYNC_FILE_BYTES = 2 * 1024 * 1024;
const DEFAULT_BASE_BACKOFF_MS = 5_000;
const DEFAULT_MAX_BACKOFF_MS = 300_000;
const WORKSPACE_WATCH_DEBOUNCE_MS = 1_000;
const SELF_EVENT_SUPPRESS_MS = 2_500;
const MAX_HISTORY_ENTRIES = 50;

export function computeExponentialBackoffMs(
  consecutiveFailures: number,
  baseMs = DEFAULT_BASE_BACKOFF_MS,
  maxMs = DEFAULT_MAX_BACKOFF_MS
): number {
  if (consecutiveFailures <= 0) return 0;
  const exp = Math.min(consecutiveFailures - 1, 10);
  return Math.min(maxMs, Math.round(baseMs * Math.pow(2, exp)));
}

export function verifyGitHubWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  secret: string
): boolean {
  if (!secret || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface SyncConflictRecord {
  filePath: string;
  detectedAt: string;
  localSnapshotPath: string;
  remoteSnapshotPath: string;
  localSha: string;
  remoteSha: string;
}

export interface SyncHistoryEntry {
  timestamp: string;
  status: string;
  detail: string;
  latencyMs: number;
  pulled: number;
  pushed: number;
  filesSynchronized: number;
  headSha: string | null;
}

export interface GitHubAutoSyncStatus {
  running: boolean;
  enabled: boolean;
  syncing: boolean;
  mode: 'BIDIRECTIONAL_GIT_SYNC';
  intervalMs: number;
  debounceMs: number;
  repository: string;
  branch: string;
  remoteUrl: string;
  gitInitialized: boolean;
  tokenConfigured: boolean;
  webhookSecretConfigured: boolean;
  watchedDirectories: number;
  ticksCompleted: number;
  lastRunAt: string | null;
  lastSyncedAt: string | null;
  lastStatus:
    | 'SYNCED'
    | 'CONFLICT_DIVERGED'
    | 'BRANCH_PROTECTED'
    | 'RATE_LIMITED'
    | 'SKIPPED_DISABLED'
    | 'SKIPPED_NO_TOKEN'
    | 'ERROR'
    | null;
  lastDetail: string | null;
  headSha: string | null;
  remoteSha: string | null;
  shaVerified: boolean;
  runtimeSha: string | null;
  runtimeRestartPending: boolean;
  lastSyncLatencyMs: number | null;
  filesSynchronized: number;
  pendingChanges: string[];
  conflicts: SyncConflictRecord[];
  lastPulledCommits: number;
  lastPushedCommits: number;
  consecutiveFailures: number;
  nextRetryAt: string | null;
  recentLog: string[];
  history: SyncHistoryEntry[];
}

export interface GitHubAutoSyncOptions {
  cwd?: string;
  intervalMs?: number;
  debounceMs?: number;
  remoteUrlOverride?: string;
  repositoryOverride?: string;
  branchOverride?: string;
  tokenOverride?: string;
  persistPreferences?: boolean;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  watchWorkspace?: boolean;
}

const PROTECTED_PATH_REGEX =
  /(?:^|\/)(?:\.git(?:\/|$)|node_modules(?:\/|$)|dist(?:\/|$)|build(?:\/|$)|coverage(?:\/|$)|data(?:\/|$)|private(?:\/|$)|\.playwright-cli(?:\/|$)|\.aistudio(?:\/|$)|workspace_uploads(?:\/|$)|\.wrangler(?:\/|$)|bastilla-build-output(?:\/|$)|__pycache__(?:\/|$)|\.env(?:\..+)?$|firebase-applet-config\.json$|[^/]*(?:bastilla[_-]?mitek)[^/]*$)/i;

const PROTECTED_EXT_REGEX = /\.(?:pem|key|p12|pfx|sqlite|sqlite3|db|db-wal|db-shm|tar\.gz|log|tmp|swp|swo|bak|iso|qcow2|raw|deb|pyc|env)$/i;

const IGNORED_WATCH_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  'data',
  'private',
  '.playwright-cli',
  '.aistudio',
  '.wrangler',
  'workspace_uploads',
  '__pycache__',
]);

export function isSafeSyncPath(relPath: string): boolean {
  const normalized = String(relPath || '').replace(/\\/g, '/').trim();
  if (/[:*?\[\]\x00-\x1f]/.test(normalized) || !normalized || normalized.startsWith('/') || normalized.includes('..')) {
    return false;
  }
  if (normalized === '.env.example') {
    return true;
  }
  if (PROTECTED_PATH_REGEX.test(normalized)) {
    return false;
  }
  if (PROTECTED_EXT_REGEX.test(normalized)) {
    return false;
  }
  if (normalized.endsWith('~')) {
    return false;
  }
  return true;
}

export function containsSecretPatterns(
  content: string,
  cfg: ServerConfig = loadServerConfig()
): string | null {
  if (!content) return null;

  if (/AIza[0-9A-Za-z_-]{35}/.test(content)) {
    return 'Google API key pattern detected';
  }
  if (/(?:ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,})/.test(content)) {
    return 'GitHub personal access token pattern detected';
  }
  if (/-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----/.test(content)) {
    return 'PEM private key block detected';
  }

  const secretValues = [
    process.env.GMAIL_CLIENT_SECRET?.trim() || '',
    process.env.GMAIL_REFRESH_TOKEN?.trim() || '',
    process.env.OPERATOR_SETUP_KEY?.trim() || '',
    process.env.OPERATOR_TOKEN?.trim() || '',
    cfg.geminiApiKey,
    cfg.gptOssApiKey,
    cfg.cloudflareApiToken,
    cfg.origin2809Token,
    process.env.CF_ORIGIN_ACCESS_CLIENT_SECRET?.trim() || '',
    cfg.githubToken,
    cfg.githubWebhookSecret,
    cfg.vesselSshPrivateKey,
    cfg.vesselMcpToken,
    cfg.vesselAgentToken,
    cfg.relayAgentToken,
    cfg.mcpAuthToken,
    cfg.cfEdgeMcpToken,
    cfg.backendAuthToken,
    cfg.mcpWriteToken,
    cfg.relayChatgptToken,
  ].filter((s) => s && s.length >= 12);

  for (const secret of secretValues) {
    if (content.includes(secret)) {
      return 'Configured server secret literal detected in tracked file';
    }
  }
  return null;
}

export function buildGitAuthEnv(
  baseEnv: NodeJS.ProcessEnv,
  remoteUrl?: string,
  token?: string
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv, GIT_TERMINAL_PROMPT: '0' };
  delete env.GITHUB_TOKEN;
  delete env.OPERATOR_TOKEN;
  delete env.OPERATOR_SETUP_KEY;
  delete env.GMAIL_CLIENT_SECRET;
  delete env.GMAIL_REFRESH_TOKEN;
  if (remoteUrl && token && remoteUrl.startsWith('https://')) {
    env.GIT_CONFIG_COUNT = '1';
    env.GIT_CONFIG_KEY_0 = `http.${remoteUrl}.extraHeader`;
    env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  }
  return env;
}

export class BastillaGitHubAutoSync {
  private readonly cwd: string;
  private readonly remoteUrlOverride?: string;
  private readonly repositoryOverride?: string;
  private readonly branchOverride?: string;
  private readonly tokenOverride?: string;
  private readonly shouldPersistPreferences: boolean;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly shouldWatchWorkspace: boolean;
  private readonly debounceMs: number;

  private timer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private fsDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private fsWatchers: Map<string, fs.FSWatcher> = new Map();
  private inFlight: Promise<GitHubAutoSyncStatus> | null = null;
  private rerunRequested = false;
  private suppressWatchUntil = 0;

  private enabled: boolean;
  private intervalMs: number;
  private ticksCompleted = 0;
  private lastRunAt: string | null = null;
  private lastSyncedAt: string | null = null;
  private lastStatus: GitHubAutoSyncStatus['lastStatus'] = null;
  private lastDetail: string | null = null;
  private headSha: string | null = null;
  private remoteSha: string | null = null;
  private shaVerified = false;
  private readonly runtimeSha = /^[a-f0-9]{40}$/.test(process.env.BASTILLA_RUNNING_SHA || '') ? process.env.BASTILLA_RUNNING_SHA! : null;
  private runtimeRestartPending = false;
  private lastRestartRequest: string | null = null;
  private lastSyncLatencyMs: number | null = null;
  private filesSynchronized = 0;
  private pendingQueue: Set<string> = new Set();
  private pendingQueueRevision = 0;
  private conflicts: SyncConflictRecord[] = [];
  private lastPulledCommits = 0;
  private lastPushedCommits = 0;
  private consecutiveFailures = 0;
  private nextRetryAt: string | null = null;
  private recentLog: string[] = [];
  private history: SyncHistoryEntry[] = [];

  constructor(options?: GitHubAutoSyncOptions) {
    this.cwd = options?.cwd ?? process.cwd();
    this.remoteUrlOverride = options?.remoteUrlOverride;
    this.repositoryOverride = options?.repositoryOverride;
    this.branchOverride = options?.branchOverride;
    this.tokenOverride = options?.tokenOverride;
    this.shouldPersistPreferences = options?.persistPreferences ?? true;
    this.baseBackoffMs = options?.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
    this.maxBackoffMs = options?.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
    this.shouldWatchWorkspace = options?.watchWorkspace ?? true;
    this.debounceMs = Math.max(250, options?.debounceMs ?? WORKSPACE_WATCH_DEBOUNCE_MS);

    const persistedInterval = this.loadPersistedInterval();
    const cfgInterval = loadServerConfig().githubAutoSyncIntervalMs;
    // Upgrade legacy defaults automatically unless the operator chose a custom interval.
    const effectiveInterval =
      options?.intervalMs ??
      ([15_000, 30_000, 60_000].includes(persistedInterval ?? 0) ? cfgInterval : persistedInterval) ??
      cfgInterval;
    this.intervalMs = this.clampInterval(effectiveInterval);
    this.enabled = this.loadPersistedEnabled();
    this.loadPersistedQueueAndHistory();
  }

  private resolveTarget(): {
    repository: string;
    branch: string;
    remoteUrl: string;
    token: string;
    tokenConfigured: boolean;
  } {
    const cfg = loadServerConfig();
    const repository = (this.repositoryOverride || cfg.githubRepo || 'u6930438163-code/2809').trim();
    const branch = (this.branchOverride || cfg.githubBranch || 'main').trim();
    const token = (this.tokenOverride ?? cfg.githubToken).trim();
    const remoteUrl = this.remoteUrlOverride || `https://github.com/${repository}.git`;

    if (!this.remoteUrlOverride && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
      throw new Error(`Nieprawidłowa nazwa repozytorium GitHub: ${repository}`);
    }
    if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch.includes('..')) {
      throw new Error(`Nieprawidłowa nazwa gałęzi Git: ${branch}`);
    }

    return {
      repository,
      branch,
      remoteUrl,
      token,
      tokenConfigured: token.length > 0,
    };
  }

  private hasLocalGitRepo(): boolean {
    return fs.existsSync(path.join(this.cwd, '.git'));
  }

  private clampInterval(ms: number): number {
    if (!Number.isFinite(ms)) return DEFAULT_INTERVAL_MS;
    return Math.max(MIN_INTERVAL_MS, Math.min(MAX_INTERVAL_MS, Math.round(ms)));
  }

  private loadPersistedEnabled(): boolean {
    const cfg = loadServerConfig();
    if (!cfg.githubAutoSync && !this.tokenOverride) return false;
    if (this.shouldPersistPreferences) {
      try {
        const mem = listAgentMemory().find((m) => m.key === MEMORY_KEY_ENABLED);
        if (mem) return mem.value.toLowerCase() === 'true';
      } catch {
        // Ignore read error
      }
    }
    return Boolean(this.tokenOverride || cfg.githubToken || cfg.githubAutoSync);
  }

  private loadPersistedInterval(): number | null {
    if (!this.shouldPersistPreferences) return null;
    try {
      const mem = listAgentMemory().find((m) => m.key === MEMORY_KEY_INTERVAL);
      if (mem) {
        const parsed = Number(mem.value);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
    } catch {
      // Ignore read error
    }
    return null;
  }

  private loadPersistedQueueAndHistory(): void {
    if (!this.shouldPersistPreferences) return;
    try {
      const all = listAgentMemory();
      const qMem = all.find((m) => m.key === MEMORY_KEY_PENDING_QUEUE);
      if (qMem?.value) {
        const arr = JSON.parse(qMem.value) as unknown;
        if (Array.isArray(arr)) {
          for (const item of arr) {
            if (typeof item === 'string' && item.trim()) {
              this.pendingQueue.add(item.trim());
            }
          }
        }
      }
      const hMem = all.find((m) => m.key === MEMORY_KEY_HISTORY);
      if (hMem?.value) {
        const arr = JSON.parse(hMem.value) as unknown;
        if (Array.isArray(arr)) {
          this.history = arr.slice(0, MAX_HISTORY_ENTRIES) as SyncHistoryEntry[];
        }
      }
    } catch {
      // Ignore corrupt persisted state cleanly
    }
  }

  private persistQueueAndHistory(): void {
    if (!this.shouldPersistPreferences) return;
    try {
      upsertAgentMemory(MEMORY_KEY_PENDING_QUEUE, JSON.stringify(Array.from(this.pendingQueue).slice(0, 200)));
      upsertAgentMemory(MEMORY_KEY_HISTORY, JSON.stringify(this.history.slice(0, MAX_HISTORY_ENTRIES)));
    } catch {
      // Ignore persistence errors
    }
  }

  private clearPendingQueueIfUnchanged(revision: number): void {
    if (this.pendingQueueRevision !== revision) return;
    this.pendingQueue.clear();
    this.persistQueueAndHistory();
  }

  private persistPreferences(): void {
    if (!this.shouldPersistPreferences) return;
    try {
      upsertAgentMemory(MEMORY_KEY_ENABLED, String(this.enabled));
      upsertAgentMemory(MEMORY_KEY_INTERVAL, String(this.intervalMs));
    } catch {
      // Ignore persistence errors
    }
  }

  private pushLog(entry: string): void {
    const stamped = `${new Date().toISOString()} · ${entry}`;
    this.recentLog = [stamped, ...this.recentLog].slice(0, 20);
  }

  private recordHistory(entry: SyncHistoryEntry): void {
    this.history = [entry, ...this.history].slice(0, MAX_HISTORY_ENTRIES);
    this.persistQueueAndHistory();
  }

  private async runGitRaw(args: string[], authRemote?: string, token?: string): Promise<string> {
    const env = buildGitAuthEnv(process.env, authRemote, token);
    const { stdout } = await execFileAsync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', '-c', 'http.followRedirects=false', ...args],
      { cwd: this.cwd, env, timeout: 45_000, maxBuffer: 12 * 1024 * 1024 }
    );
    return stdout;
  }

  private async runGit(args: string[], authRemote?: string, token?: string): Promise<string> {
    return (await this.runGitRaw(args, authRemote, token)).trim();
  }

  private async ensureRepoAndBranch(branch: string, remoteUrl: string): Promise<{ freshlyInitialized: boolean }> {
    let freshlyInitialized = false;
    if (!this.hasLocalGitRepo()) {
      freshlyInitialized = true;
      await this.runGit(['init', '-b', branch]);
      await this.runGit(['config', 'user.name', 'SYSTEM 2810 AutoSync']);
      await this.runGit(['config', 'user.email', 'sync@system2810.local']);
      await this.runGit(['remote', 'add', 'origin', remoteUrl]);
      this.pushLog(`Zainicjalizowano .git na gałęzi ${branch} (${remoteUrl})`);
    } else {
      const existingName = await this.runGit(['config', 'user.name']).catch(() => '');
      if (!existingName) {
        await this.runGit(['config', 'user.name', 'SYSTEM 2810 AutoSync']);
      }
      const existingEmail = await this.runGit(['config', 'user.email']).catch(() => '');
      if (!existingEmail) {
        await this.runGit(['config', 'user.email', 'sync@system2810.local']);
      }
      const existingRemote = await this.runGit(['remote', 'get-url', 'origin']).catch(() => '');
      if (!existingRemote) {
        await this.runGit(['remote', 'add', 'origin', remoteUrl]);
      } else if (existingRemote !== remoteUrl) {
        await this.runGit(['remote', 'set-url', 'origin', remoteUrl]);
      }
    }

    for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply']) {
      const markerPath = await this.runGit(['rev-parse', '--git-path', marker]);
      if (fs.existsSync(path.resolve(this.cwd, markerPath))) {
        throw new Error(`Wykryto niezakończoną operację Git (${marker}) — wstrzymano auto-sync.`);
      }
    }

    const headValid = await this.runGit(['rev-parse', '--verify', 'HEAD'])
      .then(() => true)
      .catch(() => false);
    const activeBranch = await this.runGit(['branch', '--show-current']).catch(() => '');

    if (!headValid) {
      if (activeBranch !== branch) {
        await this.runGit(['symbolic-ref', 'HEAD', `refs/heads/${branch}`]);
      }
      return { freshlyInitialized };
    }

    if (activeBranch === 'system-2810' && branch === 'main' &&
        this.resolveTarget().repository.toLowerCase() === 'u6930438163-code/2809') {
      // Keep local edits and the old ref. Never reset an existing divergent main.
      const existing = await this.runGit(['rev-parse', '--verify', 'refs/heads/main']).catch(() => '');
      if (existing && existing !== await this.runGit(['rev-parse', 'HEAD'])) {
        throw new Error('Lokalna main ma inną historię. Zachowano obie gałęzie.');
      }
      await this.runGit(existing ? ['switch', 'main'] : ['switch', '-c', 'main']);
      return { freshlyInitialized };
    }
    if (activeBranch !== branch) {
      throw new Error(`Synchronizacja wymaga gałęzi "${branch}" (aktywna: "${activeBranch || 'detached'}").`);
    }
    return { freshlyInitialized };
  }

  // The verified base is stored outside .git, which AI Studio may discard.
  // Never publish changes on top of a fabricated base.
  private baselinePath(): string { return path.join(this.cwd,'data','github-sync-baseline.json'); }
  private safeRecoveryDir(): string {
    const dir=path.join(this.cwd,'data');
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    if(fs.lstatSync(dir).isSymbolicLink() || fs.realpathSync(dir)!==path.join(fs.realpathSync(this.cwd),'data')) throw Error('Unsafe recovery directory');
    return dir;
  }
  private rememberVerifiedBase(repository:string,branch:string,sha:string,verified:boolean) {
    if(!verified || !/^[a-f0-9]{40}$/.test(sha)) return;
    this.safeRecoveryDir();
    const file=this.baselinePath(), temp=file+'.'+crypto.randomUUID()+'.tmp';
    fs.writeFileSync(temp,JSON.stringify({repository,branch,sha}),{mode:0o600,flag:'wx'});
    fs.renameSync(temp,file);
  }
  private async getVerifiedBase(repository:string,branch:string,upstream:string):Promise<string|null>{
    try {
      const file=this.baselinePath();
      this.safeRecoveryDir();
      if(fs.lstatSync(file).isSymbolicLink() || fs.statSync(file).size>4096) return null;
      const r=JSON.parse(fs.readFileSync(file,'utf8'));
      if(r.repository!==repository || r.branch!==branch || !/^[a-f0-9]{40}$/.test(r.sha)) return null;
      await this.runGit(['merge-base','--is-ancestor',r.sha,upstream]);
      return r.sha;
    } catch { return null; }
  }

  private async anchorIndex(branch:string,sha:string) {
    this.suppressWatchUntil = Date.now() + SELF_EVENT_SUPPRESS_MS;
    await this.runGit(['update-ref',`refs/heads/${branch}`,sha]);
    await this.runGit(['symbolic-ref','HEAD',`refs/heads/${branch}`]);
    await this.runGit(['read-tree',sha]);
  }

  private async recoverUnknownSnapshot(branch:string,upstreamSha:string):Promise<string[]> {
    const data=this.safeRecoveryDir();
    const recoveryRoot=path.join(data,'sync-bootstrap-'+crypto.randomUUID());
    fs.mkdirSync(recoveryRoot,{mode:0o700});
    // Keep an interruption marker until all changes are restored. An interrupted
    // recovery must never fall through into auto-push on the next tick.
    const marker=path.join(this.cwd,'.git','bastilla-bootstrap-pending');
    fs.writeFileSync(marker,'pending',{mode:0o600});
    await this.anchorIndex(branch,upstreamSha);
    const changed=[...new Set((await this.runGitRaw(['ls-files','-m','-d','-z'])).split('\0').filter(Boolean))];
    const untracked=(await this.runGitRaw(['ls-files','--others','--exclude-standard','-z'])).split('\0').filter(Boolean).filter(isSafeSyncPath);
    // Snapshot complete before touching the workspace, including binary source.
    const backups=new Map<string,string>();
    for(const rel of [...new Set([...changed,...untracked])]) {
      if(!isSafeSyncPath(rel)) throw Error('Konflikt ochrony bootstrap: chroniona ścieżka; nie wykonano auto-push.');
      const abs=path.resolve(this.cwd,rel);
      if(!fs.existsSync(abs)) {
        // Check for dangling symlink too; no checkout may traverse symlinks.
        try { if(fs.lstatSync(abs).isSymbolicLink())throw Error('Unsafe symlink'); } catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
        let parent=path.dirname(abs);while(!fs.existsSync(parent))parent=path.dirname(parent);
        if(fs.realpathSync(parent)!==path.resolve(fs.realpathSync(this.cwd),path.relative(this.cwd,parent)))throw Error('Unsafe parent');
        continue;
      }
      if(!fs.lstatSync(abs).isFile() || fs.realpathSync(abs)!==path.resolve(fs.realpathSync(this.cwd),rel))throw Error('Unsafe bootstrap path');
      const dest=path.join(recoveryRoot,rel);
      fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});
      fs.copyFileSync(abs,dest,fs.constants.COPYFILE_EXCL);fs.chmodSync(dest,0o600);
      backups.set(rel,dest);
    }
    fs.writeFileSync(path.join(recoveryRoot,'manifest.json'),JSON.stringify({upstreamSha,changed,untracked},null,2),{mode:0o600,flag:'wx'});
    // Verify each original is still identical to its backup before replacement.
    for(const [rel,dest] of backups) {
      const abs=path.resolve(this.cwd,rel);
      if(!fs.readFileSync(abs).equals(fs.readFileSync(dest)))throw Error('Konflikt bootstrap: plik zmieniono podczas tworzenia kopii.');
    }
    for(const rel of untracked) {
      const destination=backups.get(rel);
      if(destination) {
        const abs=path.resolve(this.cwd,rel);
        if(!fs.readFileSync(abs).equals(fs.readFileSync(destination)))throw Error('Konflikt bootstrap: zmiana lokalna.');
        fs.unlinkSync(abs); // exact private backup already exists; no lost contents
      }
    }
    for(let i=0;i<changed.length;i+=100){
      await this.runGit(['checkout',upstreamSha,'--',...changed.slice(i,i+100)]);
    }
    // If an editor raced us, stop before committing unknown changes.
    const remain=(await this.runGitRaw(['status','--porcelain=v1','-z','--untracked-files=all'])).split('\0').filter(Boolean);
    if(remain.some(x=>x.length>3&&isSafeSyncPath(x.slice(3))))throw Error('Konflikt bootstrap: pozostały nierozstrzygnięte pliki.');
    fs.unlinkSync(marker);
    this.pushLog('Odtworzono zweryfikowany GitHub bez publikacji starego snapshotu. Lokalne kopie: '+path.relative(this.cwd,recoveryRoot));
    return changed;
  }

  private async restoreMissingAtBase(sha:string) {
    const files=(await this.runGitRaw(['ls-tree','-r','-z','--name-only',sha])).split('\0').filter(Boolean);
    const missing=files.filter(rel=>isSafeSyncPath(rel)&&!fs.existsSync(path.resolve(this.cwd,rel)));
    for(let i=0;i<missing.length;i+=100)await this.runGit(['checkout',sha,'--',...missing.slice(i,i+100)]);
  }

  private async requestRuntimeReload(sha:string,changed:string[]) {
    if(this.lastRestartRequest===sha || this.runtimeSha===sha || (this.runtimeSha!==null && !changed.some(f=>/^(?:server\.ts|server\/|src\/|arsdns\/|continuous-evolution\/|scripts\/|package(?:-lock)?\.json|vite\.config)/.test(f))))return;
    this.runtimeRestartPending=true;
    if(this.remoteUrlOverride || !this.shouldPersistPreferences)return;
    if(typeof process.send!=='function' || process.env.BASTILLA_RUNTIME_SUPERVISED!=='1') {
      this.pushLog('Kod pobrany, ale proces nie ma supervisora. Wymaga jednorazowego restartu preview.');
      return;
    }
    this.lastRestartRequest=sha;
    process.send({type:'bastilla-sync-applied',sha});
    this.pushLog('Kod pobrany; zlecono weryfikację i restart supervisora.');
  }

  private async isOrphanAutoSyncInitCommit(localSha: string): Promise<boolean> {
    try {
      const count = Number(await this.runGit(['rev-list', '--count', localSha]));
      if (count < 1 || count > 50) return false;
      const subjects = (await this.runGit(['log', '--format=%s', localSha]))
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      return subjects.length > 0 && subjects.every((s) => s.startsWith('chore(sync):'));
    } catch {
      return false;
    }
  }

  private async preserveMergeConflicts(localSha: string, upstreamSha: string): Promise<SyncConflictRecord[]> {
    const unmergedRaw = await this.runGitRaw(['diff', '--name-only', '--diff-filter=U', '-z']).catch(() => '');
    const conflictedFiles = unmergedRaw.split('\0').filter(Boolean);
    const records: SyncConflictRecord[] = [];
    if (conflictedFiles.length === 0) return records;

    const existingForPair = new Map(
      this.conflicts
        .filter((c) => c.localSha === localSha && c.remoteSha === upstreamSha)
        .map((c) => [c.filePath, c] as const)
    );
    const allAlreadyPreserved = conflictedFiles.every((relPath) => {
      const prev = existingForPair.get(relPath);
      if (!prev) return false;
      const localExists = fs.existsSync(path.resolve(this.cwd, prev.localSnapshotPath));
      const remoteExists = fs.existsSync(path.resolve(this.cwd, prev.remoteSnapshotPath));
      return localExists || remoteExists;
    });
    if (allAlreadyPreserved) {
      return conflictedFiles
        .map((relPath) => existingForPair.get(relPath)!)
        .filter(Boolean);
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const conflictRoot = path.join(this.cwd, 'data', 'sync-conflicts', stamp);
    fs.mkdirSync(conflictRoot, { recursive: true });

    for (const relPath of conflictedFiles) {
      const safeName = relPath.replace(/[\\/]/g, '__');
      const localSnap = path.join(conflictRoot, `${safeName}.local-${localSha.slice(0, 8)}`);
      const remoteSnap = path.join(conflictRoot, `${safeName}.remote-${upstreamSha.slice(0, 8)}`);

      try {
        const localContent = await this.runGitRaw(['show', `${localSha}:${relPath}`]).catch(() => '');
        fs.writeFileSync(localSnap, localContent, 'utf8');
      } catch {
        // ignore if deleted locally
      }
      try {
        const remoteContent = await this.runGitRaw(['show', `${upstreamSha}:${relPath}`]).catch(() => '');
        fs.writeFileSync(remoteSnap, remoteContent, 'utf8');
      } catch {
        // ignore if deleted remotely
      }

      records.push({
        filePath: relPath,
        detectedAt: new Date().toISOString(),
        localSnapshotPath: path.relative(this.cwd, localSnap),
        remoteSnapshotPath: path.relative(this.cwd, remoteSnap),
        localSha,
        remoteSha: upstreamSha,
      });
    }
    return records;
  }

  // Compare Git objects, not a mutable checkout. Stop an old AI Studio snapshot
  // from silently deleting the supervisor and credential controls during auto-push.
  private async verifyContinuity(base: string, next: string) {
    const changed = new Set((await this.runGitRaw(['diff','--no-renames','--name-only','-z',base,next])).split('\0'));
    // A stale preview may have an older tree after reanchoring. Never allow
    // automatic removal of the new distribution's source, packages or tests.
    const distributionPaths=/^(?:ars28\/|distro\/bastilla-os\/|deploy\/(?:daemon|debian13)\/|command-engine\/|continuous-evolution\/|knowledge-engine\/|kernel\/|migration\/|backup\/|deploy\/systemd\/bastilla-autonomous\.service$|\.github\/workflows\/bastilla-distro\.yml$|server\/(?:distributionStatus|evolutionTools|ars28Runtime)\.ts$)/;
    for (const file of changed) {
      if (!distributionPaths.test(file)) continue;
      const previous=await this.runGit(['cat-file','-e',base+':'+file]).then(()=>true).catch(()=>false);
      const present=await this.runGit(['cat-file','-e',next+':'+file]).then(()=>true).catch(()=>false);
      if(previous&&!present) throw new Error('Konflikt ochrony 0D: '+file+' — automatyczne usunięcie źródła dystrybucji zablokowane.');
    }
    const controls: Record<string,string[]> = {
      'server.ts':['createBastillaBackground','background.start()', 'secureOperator(app)', 'await previewRelay.reconnect()', 'startEvolution()', 'inspectDistribution','readOnlyGmailStatusQuestion: question','readOnlyNetworkQuestion: question','readOnlyArs28Question: question'],
      'server/terminal.ts':['--no-new-privs','hostVerifier'],
      'server/infra.ts':['isSymbolicLink()', 'verifyVesselHost'],
      'server/access.ts':['OPERATOR_SETUP_KEY','OPERATOR_TOKEN'],
      'server/githubAutoSync.ts':['verifyContinuity','OPERATOR_SETUP_KEY','distributionPaths'],
      'server/sphere.ts':['planSphere'],
      'server/bastillaBackground.ts':['createBastillaBackground'],
      'server/previewRelay.ts':['RELAY_AGENT_TOKEN_MISSING'],
      'server/ai.ts':['detectRequiredMcpPreflightCalls','executeDeterministicVesselCommand','pdfHint','diagnosePlusGmail','parsePingRequest','explicitArs28Question','ars28Intent','selfReflectionHint','ars28ParameterQuestion','ars28DigitalIntent'],
      'server/ars28Runtime.ts':['inspectArs28Parameters','buildParameterReport'],
      'server/mcp.ts':['vessel_vm_provision','pdf_generate','si2809_status','distribution_status','evolution_status','ars28_plan','readOnlyArs28Question: question'],
      'deploy/bastilla_1/create-bastilla-1-vm.sh':['cloud-init.yaml','virsh'],
      'src/components/OperatorAuthGate.tsx':['setupKey'],
      'src/components/AgentChatPanel.tsx':['SpherePanel','PdfStudio'],
      'package.json':['node --import tsx server.ts','"pdfmake"','ars28/cli.ts','ars28/*.test.ts'],
      'tsconfig.json':['"windows-app"'],
      '.github/workflows/cloudflare-sync.yml':['ars28/*.test.ts'],
      '.github/workflows/system-2810.yml':['ars28/*.test.ts'],
      'src/components/PdfStudio.tsx':['function PdfStudio'],
      'src/lib/pdfProject.ts':['function makePdf'],
      'src/lib/pdfBlocks.ts':['function projectBlock'],
      'wrangler.jsonc':['"system-2810"','System2810CoordinatorDO'],
      'worker/index.ts':['System2810CoordinatorDO','handleWorkerMcpHttp'],
      'bun.lock':['"pdfmake"'],
    };
    for (const [file,markers] of Object.entries(controls)) {
      if (!changed.has(file)) continue;
      const prev=await this.runGit(['show',base+':'+file]).catch(()=>null);
      if (prev===null) continue;
      const after=await this.runGit(['show',next+':'+file]).catch(()=>'');
      if (markers.some(m=>prev.includes(m) && !after.includes(m))) {
        throw new Error('Konflikt ochrony 0D: '+file+' — zatrzymano automatyczną publikację. Zachowano lokalną wersję.');
      }
    }
  }

  private async commitSafeWorkspaceChanges(
    cfg: ServerConfig,
    committedOnly: boolean
  ): Promise<{ committed: boolean; filesCount: number }> {
    const rawStatus = await this.runGitRaw(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
    if (!rawStatus) return { committed: false, filesCount: 0 };
    if (committedOnly) {
      throw new Error('Zapisz lokalne zmiany przed synchronizacją wyzwalaną zmianą referencji.');
    }

    const tokens = rawStatus.split('\0').filter((entry) => entry.length > 0);
    const safeFiles: string[] = [];

    for (let i = 0; i < tokens.length; i += 1) {
      const entry = tokens[i];
      if (entry.length < 4) continue;
      const xy = entry.slice(0, 2);
      let targetPath = entry.slice(3);

      // With -z, rename/copy entries produce a second NUL-terminated path for the original filename
      if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') {
        if (i + 1 < tokens.length) {
          i += 1;
        }
      }
      targetPath = targetPath.trim();

      if (!isSafeSyncPath(targetPath)) {
        // Skip ignored/protected runtime paths unless explicitly tracked as sensitive
        if (xy[0] === '?' && xy[1] === '?') {
          continue;
        }
        throw new Error(`Wstrzymano commit: wykryto chroniony plik (${targetPath}).`);
      }

      const absPath = path.resolve(this.cwd, targetPath);
      if (fs.existsSync(absPath)) {
        if (fs.realpathSync(absPath) !== path.resolve(fs.realpathSync(this.cwd), targetPath))
          throw new Error('Symlink outside sync policy');
        const stat = fs.lstatSync(absPath);
        if (stat.isFile()) {
          if (stat.size > MAX_SYNC_FILE_BYTES) {
            throw new Error(`Wstrzymano commit: plik ${targetPath} przekracza limit 2 MB.`);
          }
          if (!/\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|eot|pdf|wasm|zip|mp3|mp4|wav|ogg)$/i.test(targetPath)) {
            const content = fs.readFileSync(absPath, 'utf8');
            const secretIssue = containsSecretPatterns(content, cfg);
            if (secretIssue) {
              throw new Error(`Wstrzymano commit: w pliku ${targetPath} wykryto sekret (${secretIssue}).`);
            }
          }
        }
      }
      safeFiles.push(targetPath);
    }

    if (safeFiles.length === 0) return { committed: false, filesCount: 0 };

    this.suppressWatchUntil = Date.now() + SELF_EVENT_SUPPRESS_MS;
    await this.runGit(['add', '-A', '--', ...safeFiles]);
    const staged = await this.runGit(['diff', '--cached', '--name-only']);
    if (!staged) return { committed: false, filesCount: 0 };

    // Prevent empty/no-op commits if working tree timestamps/mode changed without real index diff
    const hasStagedDiff = await this.runGit(['diff', '--cached', '--quiet'])
      .then(() => false)
      .catch(() => true);
    if (!hasStagedDiff) {
      await this.runGit(['reset', '-q', '--mixed', 'HEAD']).catch(() => undefined);
      return { committed: false, filesCount: 0 };
    }

    const base = await this.runGit(['rev-parse','--verify','HEAD']).catch(()=>'');
    if (base) {
      try {
        await this.verifyContinuity(base, await this.runGit(['write-tree']));
      } catch (err) {
        await this.runGit(['reset', '-q', '--mixed', 'HEAD']).catch(() => undefined);
        throw err;
      }
    }
    const stagedCount = staged.split('\n').filter(Boolean).length;
    await this.runGit([
      '-c',
      'user.name=SYSTEM 2810 AutoSync',
      '-c',
      'user.email=sync@system2810.local',
      'commit',
      '-m',
      `chore(sync): bidirectional SYSTEM 2810 sync (${new Date().toISOString()})`,
    ]);
    this.pushLog(`Zatwierdzono zmiany lokalne (${stagedCount} plików)`);
    return { committed: true, filesCount: stagedCount };
  }

  private async verifyRemoteShaMatches(
    remoteUrl: string,
    branch: string,
    token: string,
    expectedSha: string
  ): Promise<{ matched: boolean; remoteSha: string | null }> {
    const out = await this.runGit(['ls-remote', '--heads', remoteUrl, branch], remoteUrl, token).catch(() => '');
    const remoteSha = out.split(/\s+/)[0]?.trim() || null;
    return {
      matched: Boolean(remoteSha && remoteSha === expectedSha),
      remoteSha,
    };
  }

  private async executeBidirectionalGitSync(committedOnly: boolean, startedMs: number): Promise<void> {
    const pendingQueueRevision = this.pendingQueueRevision;
    const cfg = loadServerConfig();
    const { repository, branch, remoteUrl, token, tokenConfigured } = this.resolveTarget();

    const { freshlyInitialized } = await this.ensureRepoAndBranch(branch, remoteUrl);

    const remoteHeadsOut = await this.runGit(['ls-remote', '--heads', remoteUrl, branch], remoteUrl, token);
    const remoteExists = Boolean(remoteHeadsOut.trim());

    let pulledCommits = 0;
    let pushedCommits = 0;
    let filesSyncedThisTick = 0;
    let pushSkippedNoToken = false;
    let pendingPushCommits = 0;

    // STEP 1: Fetch remote BEFORE committing if remote branch exists — prevents orphan-root divergence!
    let upstreamSha: string | null = null;
    if (remoteExists) {
      await this.runGit(
        ['fetch', '--no-tags', remoteUrl, `refs/heads/${branch}:refs/remotes/origin/${branch}`],
        remoteUrl,
        token
      );
      upstreamSha = await this.runGit(['rev-parse', `refs/remotes/origin/${branch}`]);
    }

    let headExists = await this.runGit(['rev-parse', '--verify', 'HEAD'])
      .then(() => true)
      .catch(() => false);

    const bootstrapChanged: string[] = [];
    const pendingBootstrap=fs.existsSync(path.join(this.cwd,'.git','bastilla-bootstrap-pending'));
    // STEP 2: restore real base ancestry or safely quarantine unbased edits.
    if (upstreamSha && (!headExists || pendingBootstrap)) {
      const base = pendingBootstrap ? null : await this.getVerifiedBase(repository,branch,upstreamSha);
      if(base) {
        await this.anchorIndex(branch,base);
        await this.restoreMissingAtBase(base);
        this.pushLog('Odtworzono poprzednią zweryfikowaną bazę '+base.slice(0,12)+'; zwykłe 3-way merge.');
      } else {
        bootstrapChanged.push(...await this.recoverUnknownSnapshot(branch,upstreamSha));
      }
      headExists = true;
    } else if (upstreamSha && headExists) {
      const preLocalSha = await this.runGit(['rev-parse', 'HEAD']);
      if (preLocalSha !== upstreamSha) {
        const hasCommonAncestor = await this.runGit(['merge-base', preLocalSha, upstreamSha])
          .then(() => true)
          .catch(() => false);
        if (!hasCommonAncestor && (await this.isOrphanAutoSyncInitCommit(preLocalSha))) {
          await this.runGit(['update-ref','refs/heads/autosync-recovery-'+preLocalSha.slice(0,12),preLocalSha]);
          bootstrapChanged.push(...await this.recoverUnknownSnapshot(branch,upstreamSha));
          this.pushLog(
            `Naprawiono osierocony commit inicjalny ${preLocalSha.slice(0, 12)} -> zakotwiczono bezpiecznie na origin/${branch}@${upstreamSha.slice(0, 12)}.`
          );
        }
      }
    }

    // STEP 3: Commit validated local workspace additions / edits / deletions
    const commitRes = await this.commitSafeWorkspaceChanges(cfg, committedOnly);
    if (commitRes.committed) {
      filesSyncedThisTick += commitRes.filesCount;
      headExists = true;
    }

    // STEP 4: Push new branch if remote does not exist yet
    if (!remoteExists) {
      if (!headExists) {
        const latencyMs = Date.now() - startedMs;
        this.lastStatus = 'SYNCED';
        this.shaVerified = true;
        this.lastSyncLatencyMs = latencyMs;
        this.lastDetail = `Brak lokalnych plików do wypchnięcia na ${repository}:${branch}.`;
        this.ticksCompleted += 1;
        this.clearPendingQueueIfUnchanged(pendingQueueRevision);
        this.persistQueueAndHistory();
        return;
      }
      if (!tokenConfigured) {
        const finalSha = await this.runGit(['rev-parse', 'HEAD']);
        const latencyMs = Date.now() - startedMs;
        this.headSha = finalSha;
        this.remoteSha = null;
        this.shaVerified = false;
        this.lastSyncLatencyMs = latencyMs;
        this.filesSynchronized += filesSyncedThisTick;
        this.lastPulledCommits = 0;
        this.lastPushedCommits = 0;
        this.ticksCompleted += 1;
        this.lastStatus = 'SKIPPED_NO_TOKEN';
        this.lastDetail = `Gałąź ${branch} istnieje lokalnie (${finalSha.slice(0, 12)}), lecz wypchnięcie na ${repository} wymaga ustawienia GITHUB_TOKEN.`;
        this.pushLog(this.lastDetail);
        return;
      }
      await this.runGit(['push', '-u', remoteUrl, `HEAD:refs/heads/${branch}`], remoteUrl, token);
      pushedCommits = Number(await this.runGit(['rev-list', '--count', 'HEAD']).catch(() => '1')) || 1;
      const finalSha = await this.runGit(['rev-parse', 'HEAD']);
      const verified = await this.verifyRemoteShaMatches(remoteUrl, branch, token, finalSha);
      const latencyMs = Date.now() - startedMs;

      this.rememberVerifiedBase(repository,branch,finalSha,verified.matched);
      this.headSha = finalSha;
      this.remoteSha = verified.remoteSha || finalSha;
      this.shaVerified = verified.matched;
      this.lastSyncLatencyMs = latencyMs;
      this.filesSynchronized += filesSyncedThisTick;
      this.lastPulledCommits = 0;
      this.lastPushedCommits = pushedCommits;
      this.lastSyncedAt = new Date().toISOString();
      this.ticksCompleted += 1;
      this.conflicts = [];
      this.clearPendingQueueIfUnchanged(pendingQueueRevision);
      this.lastStatus = 'SYNCED';
      this.lastDetail = `Utworzono i wypchnięto gałąź ${branch} do ${repository} (${finalSha.slice(0, 12)} · ${latencyMs}ms).`;
      this.pushLog(this.lastDetail);
      this.recordHistory({
        timestamp: this.lastSyncedAt,
        status: 'SYNCED',
        detail: this.lastDetail,
        latencyMs,
        pulled: 0,
        pushed: pushedCommits,
        filesSynchronized: filesSyncedThisTick,
        headSha: finalSha,
      });
      if (this.shouldPersistPreferences) {
        upsertAgentMemory(MEMORY_KEY_LAST_STATUS, `${this.lastStatus} · ${branch}@${finalSha.slice(0, 12)}`);
      }
      return;
    }

    // STEP 5: Safe bidirectional merge + push (zero --force, zero reset --hard)
    const targetUpstream = upstreamSha as string;
    const localSha = await this.runGit(['rev-parse', 'HEAD']);
    const pulledFiles: string[] = [...bootstrapChanged];
    if (localSha !== targetUpstream) {
      let baseSha = '';
      try {
        baseSha = await this.runGit(['merge-base', localSha, targetUpstream]);
      } catch {
        throw new Error(
          `Konflikt historii: lokalna gałąź ${branch} nie ma wspólnego przodka z origin/${branch} (synchronizacja bez --force zatrzymana).`
        );
      }

      if (baseSha === localSha) {
        pulledCommits =
          Number(await this.runGit(['rev-list', '--count', `${localSha}..${targetUpstream}`]).catch(() => '1')) || 1;
        const pulledFilesRaw = await this.runGit(['diff', '--name-only', localSha, targetUpstream]).catch(() => '');
        const files = pulledFilesRaw.split('\n').filter(Boolean);
        pulledFiles.push(...files);
        filesSyncedThisTick += files.length;
        this.suppressWatchUntil = Date.now() + SELF_EVENT_SUPPRESS_MS;
        await this.runGit(['merge', '--ff-only', targetUpstream]);
      } else if (baseSha !== targetUpstream) {
        pulledCommits =
          Number(await this.runGit(['rev-list', '--count', `${baseSha}..${targetUpstream}`]).catch(() => '1')) || 1;
        const pulledFilesRaw = await this.runGit(['diff', '--name-only', baseSha, targetUpstream]).catch(() => '');
        const files = pulledFilesRaw.split('\n').filter(Boolean);
        this.suppressWatchUntil = Date.now() + SELF_EVENT_SUPPRESS_MS;
        try {
          await this.runGit([
            '-c',
            'user.name=SYSTEM 2810 AutoSync',
            '-c',
            'user.email=sync@system2810.local',
            'merge',
            '--no-edit',
            targetUpstream,
          ]);
          pulledFiles.push(...files);
          filesSyncedThisTick += files.length;
        } catch (mergeErr) {
          const preserved = await this.preserveMergeConflicts(localSha, targetUpstream);
          this.conflicts = preserved;
          await this.runGit(['merge', '--abort']).catch(() => undefined);
          const conflictSummary =
            preserved.length > 0
              ? `Zachowano obie wersje (${preserved.map((c) => c.filePath).join(', ')}) w data/sync-conflicts/. `
              : '';
          throw new Error(
            `Konflikt scalania z origin/${branch} — cofnięto merge bez nadpisywania plików. ${conflictSummary}(${
              mergeErr instanceof Error ? mergeErr.message : String(mergeErr)
            }).`
          );
        }
      }

      if (
        pulledFiles.includes('package.json') &&
        !this.remoteUrlOverride &&
        this.shouldPersistPreferences
      ) {
        try {
          await execFileAsync(
            'npm',
            ['install', '--no-audit', '--no-fund', '--prefer-offline'],
            { cwd: this.cwd, timeout: 90_000, maxBuffer: 4 * 1024 * 1024 }
          );
          this.pushLog('Zainstalowano zaktualizowane zależności z package.json po pobraniu zmian z GitHub.');
        } catch (npmErr) {
          const msg = npmErr instanceof Error ? npmErr.message : String(npmErr);
          this.pushLog(`Ostrzeżenie: nie udało się automatycznie uruchomić npm install po zmianie package.json (${msg}).`);
        }
      }

      const nextHeadSha = await this.runGit(['rev-parse', 'HEAD']);
      if (nextHeadSha !== targetUpstream) {
        pendingPushCommits =
          Number(await this.runGit(['rev-list', '--count', `${targetUpstream}..${nextHeadSha}`]).catch(() => '1')) || 1;
        if (tokenConfigured) {
          pushedCommits = pendingPushCommits;
          await this.verifyContinuity(targetUpstream, nextHeadSha);
          await this.runGit(['push', remoteUrl, `${nextHeadSha}:refs/heads/${branch}`], remoteUrl, token);
        } else {
          pushSkippedNoToken = true;
        }
      }
    }

    // STEP 6: Independent SHA verification
    const finalSha = await this.runGit(['rev-parse', 'HEAD']);
    const verified = await this.verifyRemoteShaMatches(remoteUrl, branch, token, finalSha);
    const latencyMs = Date.now() - startedMs;

    this.rememberVerifiedBase(repository,branch,finalSha,verified.matched);
    this.headSha = finalSha;
    this.remoteSha = verified.remoteSha || targetUpstream;
    this.shaVerified = verified.matched;
    this.lastSyncLatencyMs = latencyMs;
    this.filesSynchronized += filesSyncedThisTick;
    this.lastPulledCommits = pulledCommits;
    this.lastPushedCommits = pushedCommits;
    this.ticksCompleted += 1;
    this.conflicts = [];

    if (pushSkippedNoToken) {
      this.lastStatus = 'SKIPPED_NO_TOKEN';
      this.lastDetail = `Pobrano z ${repository}:${branch} (pull=${pulledCommits}, local=${finalSha.slice(
        0,
        12
      )}, remote=${(this.remoteSha || '').slice(0, 12)}) — wypchnięcie ${pendingPushCommits} lokalnych commitów czeka na GITHUB_TOKEN.`;
      this.pushLog(this.lastDetail);
      this.recordHistory({
        timestamp: new Date().toISOString(),
        status: 'SKIPPED_NO_TOKEN',
        detail: this.lastDetail,
        latencyMs,
        pulled: pulledCommits,
        pushed: 0,
        filesSynchronized: filesSyncedThisTick,
        headSha: finalSha,
      });
      return;
    }

    if(!verified.matched) throw Error('Konflikt synchronizacji: lokalny i zdalny HEAD nie są zgodne.');
    this.lastSyncedAt = new Date().toISOString();
    this.clearPendingQueueIfUnchanged(pendingQueueRevision);
    this.lastStatus = 'SYNCED';
    this.lastDetail = tokenConfigured
      ? `Dwukierunkowa synchronizacja ${repository}:${branch} zakończona (${finalSha.slice(0, 12)} · pull=${pulledCommits}, push=${pushedCommits}, shaVerified=${verified.matched}, ${latencyMs}ms, bez --force).`
      : `Synchronizacja GitHub -> AI Studio (${repository}:${branch}) aktualna (${finalSha.slice(0, 12)} · pull=${pulledCommits}, shaVerified=${verified.matched}, ${latencyMs}ms; ustaw GITHUB_TOKEN aby odblokować push).`;
    this.pushLog(this.lastDetail);
    this.recordHistory({
      timestamp: this.lastSyncedAt,
      status: 'SYNCED',
      detail: this.lastDetail,
      latencyMs,
      pulled: pulledCommits,
      pushed: pushedCommits,
      filesSynchronized: filesSyncedThisTick,
      headSha: finalSha,
    });

    if (this.shouldPersistPreferences) {
      upsertAgentMemory(MEMORY_KEY_LAST_STATUS, `${this.lastStatus} · ${branch}@${finalSha.slice(0, 12)}`);
    }
    if(verified.matched) {
      if(this.runtimeSha && this.runtimeSha!==finalSha) {
        const changes=await this.runGitRaw(['diff','--name-only','-z',this.runtimeSha,finalSha]).catch(()=>'server.ts');
        pulledFiles.push(...changes.split('\0').filter(Boolean));
      }
      await this.requestRuntimeReload(finalSha,pulledFiles);
    }
  }

  private branchRefPath(branch: string): string {
    return path.join(this.cwd, '.git', 'refs', 'heads', branch);
  }

  private readonly refChanged = (stat: fs.Stats) => {
    if (!stat.size || !this.timer || !this.enabled) return;
    if (Date.now() < this.suppressWatchUntil) return;
    const run = async () => {
      if (this.inFlight) await this.inFlight;
      if (!this.timer || !this.enabled || this.inFlight) return;
      const { branch } = this.resolveTarget();
      const upstream = await this.runGit(['rev-parse', '--verify', `refs/remotes/origin/${branch}`]).catch(() => '');
      const local = await this.runGit(['rev-parse', '--verify', `refs/heads/${branch}`]).catch(() => '');
      if (upstream && local && upstream === local) return;
      await this.runSyncLoop(true);
    };
    void run().catch(() => {});
  };

  private scheduleBackoffRetry(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const delayMs = computeExponentialBackoffMs(this.consecutiveFailures, this.baseBackoffMs, this.maxBackoffMs);
    this.nextRetryAt = delayMs > 0 ? new Date(Date.now() + delayMs).toISOString() : null;
    if (!this.timer || !this.enabled || delayMs <= 0) return;

    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.nextRetryAt = null;
      if (this.enabled && this.timer) {
        void this.runNow();
      }
    }, delayMs);
    if (typeof this.retryTimer.unref === 'function') {
      this.retryTimer.unref();
    }
  }

  private resetBackoff(): void {
    this.consecutiveFailures = 0;
    this.nextRetryAt = null;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private collectSafeWatchDirs(rootDir: string, maxDepth = 4): string[] {
    const dirs: string[] = [rootDir];
    const walk = (current: string, depth: number) => {
      if (depth >= maxDepth) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (IGNORED_WATCH_DIRS.has(entry.name)) continue;
        if (entry.name.startsWith('.') && entry.name !== '.github') continue;
        const full = path.join(current, entry.name);
        dirs.push(full);
        walk(full, depth + 1);
      }
    };
    walk(rootDir, 0);
    return dirs;
  }

  private scheduleDebouncedSync(relPath: string): void {
    if (!this.enabled || !this.timer) return;
    if (Date.now() < this.suppressWatchUntil) return;
    this.pendingQueue.add(relPath);
    this.pendingQueueRevision += 1;
    this.persistQueueAndHistory();

    if (this.fsDebounceTimer) clearTimeout(this.fsDebounceTimer);
    this.fsDebounceTimer = setTimeout(() => {
      this.fsDebounceTimer = null;
      if (this.enabled && this.timer) {
        void this.runNow();
      }
    }, this.debounceMs);
    if (typeof this.fsDebounceTimer.unref === 'function') {
      this.fsDebounceTimer.unref();
    }
  }

  /** Trigger a debounced sync after an AI operation or programmatic file change. */
  public notifyWorkspaceChange(label = 'ai-operation'): void {
    if (!this.enabled || !this.timer) return;
    this.scheduleDebouncedSync(label);
  }

  private attachDirWatcher(dirPath: string): void {
    if (this.fsWatchers.has(dirPath)) return;
    try {
      const watcher = fs.watch(dirPath, { recursive: false }, (_evt, filename) => {
        if (!filename || !this.enabled || !this.timer) return;
        if (Date.now() < this.suppressWatchUntil) return;
        const abs = path.join(dirPath, String(filename));
        const rel = path.relative(this.cwd, abs).replace(/\\/g, '/');
        if (!isSafeSyncPath(rel)) return;

        // If a new safe subdirectory was created, attach a watcher to it automatically
        try {
          if (fs.existsSync(abs) && fs.statSync(abs).isDirectory()) {
            const base = path.basename(abs);
            if (!IGNORED_WATCH_DIRS.has(base) && (!base.startsWith('.') || base === '.github')) {
              this.attachDirWatcher(abs);
            }
          }
        } catch {
          // ignore race
        }

        this.scheduleDebouncedSync(rel);
      });
      watcher.on('error', () => {
        this.fsWatchers.delete(dirPath);
      });
      if (typeof watcher.unref === 'function') {
        watcher.unref();
      }
      this.fsWatchers.set(dirPath, watcher);
    } catch {
      // ignore unwatcheable directory
    }
  }

  private startWorkspaceWatcher(): void {
    if (!this.shouldWatchWorkspace || !this.hasLocalGitRepo()) return;
    const dirs = this.collectSafeWatchDirs(this.cwd);
    for (const d of dirs) {
      this.attachDirWatcher(d);
    }
  }

  private stopWorkspaceWatchers(): void {
    for (const watcher of this.fsWatchers.values()) {
      try {
        watcher.close();
      } catch {
        // ignore
      }
    }
    this.fsWatchers.clear();
  }

  public async handleWebhookPush(eventName: string | undefined, ref: string | undefined): Promise<{
    accepted: boolean;
    triggered: boolean;
    reason: string;
    status?: GitHubAutoSyncStatus;
  }> {
    const { branch } = this.resolveTarget();
    if (eventName === 'ping') {
      return { accepted: true, triggered: false, reason: 'GitHub webhook ping acknowledged.' };
    }
    if (eventName !== 'push') {
      return { accepted: true, triggered: false, reason: `Ignored GitHub event: ${eventName || 'unknown'}.` };
    }
    if (ref && ref !== `refs/heads/${branch}`) {
      return { accepted: true, triggered: false, reason: `Ignored push to ref ${ref} (target: refs/heads/${branch}).` };
    }
    const status = await this.runNow();
    return {
      accepted: true,
      triggered: true,
      reason: `Triggered bidirectional sync on ${branch} from GitHub push webhook.`,
      status,
    };
  }

  public start(intervalMs?: number): void {
    if (typeof intervalMs === 'number') {
      this.intervalMs = this.clampInterval(intervalMs);
    }
    if (this.timer) return;
    if (!this.enabled) {
      this.lastStatus = 'SKIPPED_DISABLED';
      this.lastDetail = 'Automatyczna synchronizacja GitHub jest wyłączona.';
      return;
    }

    const { branch } = this.resolveTarget();
    if (this.hasLocalGitRepo()) {
      fs.watchFile(this.branchRefPath(branch), { persistent: false, interval: 1000 }, this.refChanged);
      this.startWorkspaceWatcher();
    }

    this.timer = setInterval(() => {
      if (this.nextRetryAt && Date.now() < Date.parse(this.nextRetryAt)) {
        return;
      }
      void this.runNow();
    }, this.intervalMs);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }

    this.pushLog(
      `Uruchomiono dwukierunkowy auto-sync (polling=${Math.round(this.intervalMs / 1000)}s, debounce=${Math.round(
        this.debounceMs / 1000
      )}s, watcher=${this.fsWatchers.size} kat., kolejka=${this.pendingQueue.size})`
    );
    void this.runNow();
  }

  public stop(): void {
    if (!this.timer) return;
    try {
      const { branch } = this.resolveTarget();
      fs.unwatchFile(this.branchRefPath(branch), this.refChanged);
    } catch {
      // Ignore cleanup errors
    }
    if (this.fsDebounceTimer) {
      clearTimeout(this.fsDebounceTimer);
      this.fsDebounceTimer = null;
    }
    this.stopWorkspaceWatchers();
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.rerunRequested = false;
    clearInterval(this.timer);
    this.timer = null;
  }

  public setEnabled(enabled: boolean, intervalSec?: number): GitHubAutoSyncStatus {
    this.enabled = Boolean(enabled);
    if (typeof intervalSec === 'number' && Number.isFinite(intervalSec) && intervalSec > 0) {
      this.intervalMs = this.clampInterval(intervalSec * 1000);
    }
    this.persistPreferences();
    if (this.timer) {
      this.stop();
    }
    if (this.enabled) {
      this.start(this.intervalMs);
    } else {
      this.resetBackoff();
      this.lastStatus = 'SKIPPED_DISABLED';
      this.lastDetail = 'Automatyczna synchronizacja GitHub zatrzymana przez operatora.';
      this.pushLog(this.lastDetail);
    }
    return this.getStatus();
  }

  private runSyncLoop(committedOnly: boolean): Promise<GitHubAutoSyncStatus> {
    if (this.inFlight) {
      this.rerunRequested = true;
      return this.inFlight;
    }

    const run = (async () => {
      let status: GitHubAutoSyncStatus;
      let nextCommittedOnly = committedOnly;
      do {
        this.rerunRequested = false;
        status = await this.executeTick(nextCommittedOnly);
        nextCommittedOnly = false;
      } while (this.rerunRequested);
      return status;
    })();
    const inFlight = run.finally(() => {
      if (this.inFlight === inFlight) this.inFlight = null;
    });
    this.inFlight = inFlight;
    return inFlight;
  }

  public runNow(): Promise<GitHubAutoSyncStatus> {
    return this.runSyncLoop(false);
  }

  private async executeTick(committedOnly: boolean): Promise<GitHubAutoSyncStatus> {
    const cfg = loadServerConfig();
    const startedMs = Date.now();
    this.lastRunAt = new Date().toISOString();

    let target: ReturnType<BastillaGitHubAutoSync['resolveTarget']>;
    try {
      target = this.resolveTarget();
    } catch (err) {
      this.lastStatus = 'ERROR';
      this.lastDetail = sanitizeOutput(err instanceof Error ? err.message : String(err), cfg);
      return this.getStatus();
    }

    if (!this.enabled && committedOnly) {
      this.lastStatus = 'SKIPPED_DISABLED';
      this.lastDetail = 'Automatyczna synchronizacja GitHub jest wyłączona.';
      return this.getStatus();
    }

    try {
      const hadRepo = this.hasLocalGitRepo();
      await this.executeBidirectionalGitSync(committedOnly, startedMs);
      this.resetBackoff();
      if ((!hadRepo || this.fsWatchers.size === 0) && this.timer && this.hasLocalGitRepo()) {
        fs.watchFile(this.branchRefPath(target.branch), { persistent: false, interval: 1000 }, this.refChanged);
        this.startWorkspaceWatcher();
      }
      return this.getStatus();
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const safeMsg = sanitizeOutput(rawMsg, cfg);
      const latencyMs = Date.now() - startedMs;
      if (!target.tokenConfigured && /Authentication failed|could not read Username|403|401/i.test(safeMsg)) {
        this.lastStatus = 'SKIPPED_NO_TOKEN';
        this.lastSyncLatencyMs = latencyMs;
        this.lastDetail = `Brak skonfigurowanego GITHUB_TOKEN do autoryzacji ${target.repository}:${target.branch}.`;
        this.pushLog(this.lastDetail);
        return this.getStatus();
      }
      this.consecutiveFailures += 1;
      if (/konflikt|conflict/i.test(safeMsg)) {
        this.lastStatus = 'CONFLICT_DIVERGED';
      } else if (/GH006|protected branch/i.test(safeMsg)) {
        this.lastStatus = 'BRANCH_PROTECTED';
      } else if (/rate limit|HTTP 429|secondary rate/i.test(safeMsg)) {
        this.lastStatus = 'RATE_LIMITED';
      } else {
        this.lastStatus = 'ERROR';
      }
      this.shaVerified = false;
      this.lastSyncLatencyMs = latencyMs;
      this.lastDetail = `Błąd synchronizacji GitHub (${target.repository}:${target.branch}): ${safeMsg}`;
      this.scheduleBackoffRetry();
      this.pushLog(this.lastDetail);
      this.recordHistory({
        timestamp: new Date().toISOString(),
        status: this.lastStatus,
        detail: this.lastDetail,
        latencyMs,
        pulled: 0,
        pushed: 0,
        filesSynchronized: 0,
        headSha: this.headSha,
      });
      if (this.shouldPersistPreferences) {
        upsertAgentMemory(MEMORY_KEY_LAST_STATUS, `${this.lastStatus} · ${safeMsg.slice(0, 140)}`);
      }
      return this.getStatus();
    }
  }

  /**
   * Read-only authenticated GitHub API diagnostics (NEVER outputs secret values!).
   * Reports token write permission, branch SHAs, Cloudflare Actions secret presence, and run 52391721182 status.
   */
  public async inspectRemoteDiagnostics(): Promise<{
    repository: string;
    tokenConfigured: boolean;
    authenticatedUser: string | null;
    permissions: { admin?: boolean; push?: boolean; pull?: boolean } | null;
    branches: Record<string, { sha: string; protected: boolean }>;
    actionsSecretsCheck: {
      accessible: boolean;
      httpStatus: number;
      cloudflareApiTokenPresent: boolean | null;
      cloudflareAccountIdPresent: boolean | null;
      secretNamesCount: number | null;
    };
    cloudflareRun52391721182: {
      conclusion: string | null;
      htmlUrl: string | null;
      skippedSteps: string[];
    };
    ars360V5Presence: {
      onSystem2810: boolean;
      onMain: boolean;
    };
  }> {
    const { repository, token, tokenConfigured } = this.resolveTarget();
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'SYSTEM-2810-AutoSync',
    };
    if (tokenConfigured) {
      headers.Authorization = `Bearer ${token}`;
    }

    const fetchJson = async (url: string) => {
      const resp = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
      const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      return { status: resp.status, ok: resp.ok, data };
    };

    const emptyResp = (): Promise<{ status: number; ok: boolean; data: Record<string, unknown> }> =>
      Promise.resolve({ status: 401, ok: false, data: {} as Record<string, unknown> });

    const [repoRes, userRes, branchesRes, secretsRes, runRes, jobsRes, v5SysRes, v5MainRes] = await Promise.all([
      fetchJson(`https://api.github.com/repos/${repository}`),
      tokenConfigured ? fetchJson('https://api.github.com/user') : emptyResp(),
      fetchJson(`https://api.github.com/repos/${repository}/branches`),
      tokenConfigured ? fetchJson(`https://api.github.com/repos/${repository}/actions/secrets`) : emptyResp(),
      fetchJson(`https://api.github.com/repos/${repository}/actions/runs/52391721182`),
      fetchJson(`https://api.github.com/repos/${repository}/actions/runs/52391721182/jobs`),
      fetchJson(`https://api.github.com/repos/${repository}/contents/ars360_xy_engine_v5.py?ref=system-2810`),
      fetchJson(`https://api.github.com/repos/${repository}/contents/ars360_xy_engine_v5.py?ref=main`),
    ]);

    const branches: Record<string, { sha: string; protected: boolean }> = {};
    if (Array.isArray(branchesRes.data)) {
      for (const b of branchesRes.data as Array<{ name?: string; commit?: { sha?: string }; protected?: boolean }>) {
        if (b.name && b.commit?.sha) {
          branches[b.name] = { sha: b.commit.sha, protected: Boolean(b.protected) };
        }
      }
    }

    const secretList = Array.isArray(secretsRes.data.secrets)
      ? (secretsRes.data.secrets as Array<{ name?: string }>).map((s) => String(s.name || ''))
      : null;

    const skippedSteps: string[] = [];
    if (Array.isArray(jobsRes.data.jobs)) {
      for (const j of jobsRes.data.jobs as Array<{ steps?: Array<{ name?: string; conclusion?: string }> }>) {
        for (const s of j.steps || []) {
          if (s.conclusion === 'skipped' && s.name) {
            skippedSteps.push(s.name);
          }
        }
      }
    }

    return {
      repository,
      tokenConfigured,
      authenticatedUser: typeof userRes.data.login === 'string' ? userRes.data.login : null,
      permissions:
        repoRes.data.permissions && typeof repoRes.data.permissions === 'object'
          ? (repoRes.data.permissions as { admin?: boolean; push?: boolean; pull?: boolean })
          : null,
      branches,
      actionsSecretsCheck: {
        accessible: secretsRes.ok && Array.isArray(secretList),
        httpStatus: secretsRes.status,
        cloudflareApiTokenPresent: secretList ? secretList.includes('CLOUDFLARE_API_TOKEN') : null,
        cloudflareAccountIdPresent: secretList ? secretList.includes('CLOUDFLARE_ACCOUNT_ID') : null,
        secretNamesCount: secretList ? secretList.length : null,
      },
      cloudflareRun52391721182: {
        conclusion: typeof runRes.data.conclusion === 'string' ? runRes.data.conclusion : null,
        htmlUrl: typeof runRes.data.html_url === 'string' ? runRes.data.html_url : null,
        skippedSteps,
      },
      ars360V5Presence: {
        onSystem2810: v5SysRes.ok,
        onMain: v5MainRes.ok,
      },
    };
  }

  /**
   * Executes a real, non-destructive reverse-direction sync test (GitHub -> AI Studio)
   * on an isolated ephemeral branch `test/reverse-sync-2810-<id>`, verifies SHA & file content
   * equality locally, and cleans up ONLY the test branch and temp files.
   */
  public async runBidirectionalReverseSelfTest(): Promise<{
    ok: boolean;
    testBranch: string;
    testFile: string;
    uuid: string;
    remoteCommitSha: string | null;
    localPulledSha: string | null;
    contentMatched: boolean;
    cleanedUp: boolean;
    latencyMs: number;
    error?: string;
  }> {
    const started = Date.now();
    const { repository, branch, remoteUrl, token, tokenConfigured } = this.resolveTarget();
    const uuid = crypto.randomUUID();
    const shortId = uuid.slice(0, 8);
    const testBranch = `test/reverse-sync-2810-${shortId}`;
    const testFile = `reverse_sync_test_${shortId}.json`;
    const payload = JSON.stringify(
      {
        test: 'SYSTEM_2810_REVERSE_SYNC_GITHUB_TO_AISTUDIO',
        uuid,
        branch: testBranch,
        createdAt: new Date().toISOString(),
      },
      null,
      2
    );

    if (!tokenConfigured) {
      return {
        ok: false,
        testBranch,
        testFile,
        uuid,
        remoteCommitSha: null,
        localPulledSha: null,
        contentMatched: false,
        cleanedUp: true,
        latencyMs: Date.now() - started,
        error: 'GITHUB_TOKEN not configured',
      };
    }

    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'SYSTEM-2810-ReverseSyncTest',
    };

    let branchCreated = false;
    let tempDir: string | null = null;
    let remoteCommitSha: string | null = null;
    let localPulledSha: string | null = null;
    let contentMatched = false;

    const cleanupTestBranch = async (): Promise<boolean> => {
      let branchCleaned = !branchCreated;
      if (branchCreated) {
        try {
          const delRefPath = testBranch.split('/').map(encodeURIComponent).join('/');
          const delResp = await fetch(`https://api.github.com/repos/${repository}/git/refs/heads/${delRefPath}`, {
            method: 'DELETE',
            headers,
            signal: AbortSignal.timeout(10_000),
          });
          branchCleaned = delResp.ok || delResp.status === 404;
        } catch {
          branchCleaned = false;
        }
      }
      let tempCleaned = true;
      if (tempDir) {
        try {
          fs.rmSync(tempDir, { recursive: true, force: true });
          tempCleaned = !fs.existsSync(tempDir);
        } catch {
          tempCleaned = false;
        }
      }
      return branchCleaned && tempCleaned;
    };

    try {
      // 1. Read base branch head SHA from GitHub API
      const refResp = await fetch(`https://api.github.com/repos/${repository}/git/ref/heads/${branch}`, {
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (!refResp.ok) {
        throw new Error(`Cannot read base ref heads/${branch}: HTTP ${refResp.status}`);
      }
      const refData = (await refResp.json()) as { object?: { sha?: string } };
      const baseSha = refData.object?.sha;
      if (!baseSha) throw new Error('Base branch SHA missing');

      // 2. Create safe ephemeral test branch on GitHub
      const createBranchResp = await fetch(`https://api.github.com/repos/${repository}/git/refs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ref: `refs/heads/${testBranch}`, sha: baseSha }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!createBranchResp.ok) {
        throw new Error(`Cannot create test branch ${testBranch}: HTTP ${createBranchResp.status}`);
      }
      branchCreated = true;

      // 3. Create remote-only file directly on GitHub via Contents API (GitHub -> AI Studio direction)
      const putResp = await fetch(`https://api.github.com/repos/${repository}/contents/${testFile}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          message: `test(sync): verify GitHub -> AI Studio reverse sync (${shortId})`,
          content: Buffer.from(payload, 'utf8').toString('base64'),
          branch: testBranch,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!putResp.ok) {
        throw new Error(`Cannot create remote test file on ${testBranch}: HTTP ${putResp.status}`);
      }
      const putData = (await putResp.json()) as { commit?: { sha?: string } };
      remoteCommitSha = putData.commit?.sha || null;

      // 4. Pull the remote commit using a real BastillaGitHubAutoSync instance into an isolated local dir
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-rev-sync-'));
      const tempSync = new BastillaGitHubAutoSync({
        cwd: tempDir,
        repositoryOverride: repository,
        branchOverride: testBranch,
        remoteUrlOverride: remoteUrl,
        tokenOverride: token,
        persistPreferences: false,
        watchWorkspace: false,
      });
      const pullStatus = await tempSync.runNow();
      localPulledSha = pullStatus.headSha;
      const pulledFilePath = path.join(tempDir, testFile);
      if (fs.existsSync(pulledFilePath)) {
        const localContent = fs.readFileSync(pulledFilePath, 'utf8');
        contentMatched = localContent === payload && localPulledSha === remoteCommitSha;
      }

      const cleanedUp = await cleanupTestBranch();
      branchCreated = false;
      tempDir = null;

      return {
        ok: pullStatus.lastStatus === 'SYNCED' && contentMatched,
        testBranch,
        testFile,
        uuid,
        remoteCommitSha,
        localPulledSha,
        contentMatched,
        cleanedUp,
        latencyMs: Date.now() - started,
      };
    } catch (err: unknown) {
      const cleanedUp = await cleanupTestBranch();
      branchCreated = false;
      tempDir = null;
      return {
        ok: false,
        testBranch,
        testFile,
        uuid,
        remoteCommitSha,
        localPulledSha,
        contentMatched,
        cleanedUp,
        latencyMs: Date.now() - started,
        error: sanitizeOutput(err instanceof Error ? err.message : String(err)),
      };
    } finally {
      await cleanupTestBranch();
    }
  }

  /**
   * Non-destructively publishes a single validated standalone local file (e.g. ars360_xy_engine_v5.py)
   * to a specified branch (such as main) via GitHub Contents API without modifying any other files on that branch.
   */
  public async publishStandaloneFileToBranch(
    relPath: string,
    targetBranch: string,
    commitMessage: string
  ): Promise<{ ok: boolean; branch: string; path: string; commitSha: string | null; htmlUrl: string | null; error?: string }> {
    const cfg = loadServerConfig();
    const { repository, token, tokenConfigured } = this.resolveTarget();
    if (!tokenConfigured) {
      return { ok: false, branch: targetBranch, path: relPath, commitSha: null, htmlUrl: null, error: 'GITHUB_TOKEN missing' };
    }
    if (!isSafeSyncPath(relPath)) {
      return { ok: false, branch: targetBranch, path: relPath, commitSha: null, htmlUrl: null, error: 'Unsafe path blocked' };
    }
    const absPath = path.resolve(this.cwd, relPath);
    if (!absPath.startsWith(this.cwd + path.sep) || !fs.existsSync(absPath)) {
      return { ok: false, branch: targetBranch, path: relPath, commitSha: null, htmlUrl: null, error: 'File not found' };
    }
    const stat = fs.lstatSync(absPath);
    if (!stat.isFile() || stat.size > MAX_SYNC_FILE_BYTES ||
        fs.realpathSync(absPath) !== path.resolve(fs.realpathSync(this.cwd), relPath)) {
      return { ok:false, branch:targetBranch, path:relPath, commitSha:null, htmlUrl:null, error:'Unsupported file' };
    }
    const contentBuf = fs.readFileSync(absPath);
    if (contentBuf.length > MAX_SYNC_FILE_BYTES) {
      return { ok: false, branch: targetBranch, path: relPath, commitSha: null, htmlUrl: null, error: 'File exceeds 2 MB limit' };
    }
    const secretIssue = containsSecretPatterns(contentBuf.toString('utf8'), cfg);
    if (secretIssue) {
      return { ok: false, branch: targetBranch, path: relPath, commitSha: null, htmlUrl: null, error: secretIssue };
    }

    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'SYSTEM-2810-FilePublish',
    };

    try {
      const safeRelPath = relPath.split('/').map(encodeURIComponent).join('/');
      const existingResp = await fetch(
        `https://api.github.com/repos/${repository}/contents/${safeRelPath}?ref=${encodeURIComponent(targetBranch)}`,
        { headers, signal: AbortSignal.timeout(10_000) }
      );
      let existingSha: string | undefined;
      if (existingResp.ok) {
        const existingData = (await existingResp.json()) as { sha?: string; content?: string };
        existingSha = existingData.sha;
        const remoteNormalized = (existingData.content || '').replace(/\n/g, '');
        if (remoteNormalized === contentBuf.toString('base64')) {
          return {
            ok: true,
            branch: targetBranch,
            path: relPath,
            commitSha: null,
            htmlUrl: `https://github.com/${repository}/blob/${targetBranch}/${relPath}`,
          };
        }
      }

      const putResp = await fetch(`https://api.github.com/repos/${repository}/contents/${safeRelPath}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          message: commitMessage,
          content: contentBuf.toString('base64'),
          branch: targetBranch,
          ...(existingSha ? { sha: existingSha } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const putData = (await putResp.json().catch(() => ({}))) as {
        commit?: { sha?: string; html_url?: string };
        message?: string;
      };
      if (!putResp.ok) {
        return {
          ok: false,
          branch: targetBranch,
          path: relPath,
          commitSha: null,
          htmlUrl: null,
          error: putData.message || `HTTP ${putResp.status}`,
        };
      }
      return {
        ok: true,
        branch: targetBranch,
        path: relPath,
        commitSha: putData.commit?.sha || null,
        htmlUrl: putData.commit?.html_url || `https://github.com/${repository}/blob/${targetBranch}/${relPath}`,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        branch: targetBranch,
        path: relPath,
        commitSha: null,
        htmlUrl: null,
        error: sanitizeOutput(err instanceof Error ? err.message : String(err), cfg),
      };
    }
  }

  public getStatus(): GitHubAutoSyncStatus {
    const cfg = loadServerConfig();
    let repository = cfg.githubRepo || 'u6930438163-code/2809';
    let branch = cfg.githubBranch || 'main';
    let remoteUrl = `https://github.com/${repository}.git`;
    let tokenConfigured = Boolean(this.tokenOverride ?? cfg.githubToken);

    try {
      const resolved = this.resolveTarget();
      repository = resolved.repository;
      branch = resolved.branch;
      remoteUrl = resolved.remoteUrl;
      tokenConfigured = resolved.tokenConfigured;
    } catch {
      // Keep fallback strings
    }

    return {
      running: this.timer !== null,
      enabled: this.enabled,
      syncing: this.inFlight !== null,
      mode: 'BIDIRECTIONAL_GIT_SYNC',
      intervalMs: this.intervalMs,
      debounceMs: this.debounceMs,
      repository,
      branch,
      remoteUrl: this.remoteUrlOverride ? 'local-git-remote' : remoteUrl,
      gitInitialized: this.hasLocalGitRepo(),
      tokenConfigured,
      webhookSecretConfigured: Boolean(cfg.githubWebhookSecret),
      watchedDirectories: this.fsWatchers.size,
      ticksCompleted: this.ticksCompleted,
      lastRunAt: this.lastRunAt,
      lastSyncedAt: this.lastSyncedAt,
      lastStatus: this.lastStatus,
      lastDetail: this.lastDetail,
      headSha: this.headSha,
      remoteSha: this.remoteSha,
      shaVerified: this.shaVerified,
      runtimeSha: this.runtimeSha,
      runtimeRestartPending: this.runtimeRestartPending,
      lastSyncLatencyMs: this.lastSyncLatencyMs,
      filesSynchronized: this.filesSynchronized,
      pendingChanges: Array.from(this.pendingQueue),
      conflicts: this.conflicts,
      lastPulledCommits: this.lastPulledCommits,
      lastPushedCommits: this.lastPushedCommits,
      consecutiveFailures: this.consecutiveFailures,
      nextRetryAt: this.nextRetryAt,
      recentLog: this.recentLog,
      history: this.history.slice(0, 15),
    };
  }
}

export const bastillaGitHubAutoSync = new BastillaGitHubAutoSync();
