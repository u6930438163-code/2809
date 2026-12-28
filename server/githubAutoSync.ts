import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { loadServerConfig, sanitizeOutput, type ServerConfig } from './config';
import { listAgentMemory, upsertAgentMemory } from './store';

const execFileAsync = promisify(execFile);

const MEMORY_KEY_ENABLED = 'github.auto_sync.enabled';
const MEMORY_KEY_INTERVAL = 'github.auto_sync.interval_ms';
const MEMORY_KEY_LAST_STATUS = 'github_auto_sync_status';

const DEFAULT_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = 15_000;
const MAX_INTERVAL_MS = 3_600_000;
const MAX_SYNC_FILE_BYTES = 2 * 1024 * 1024;
const DEFAULT_BASE_BACKOFF_MS = 5_000;
const DEFAULT_MAX_BACKOFF_MS = 300_000;
const WORKSPACE_WATCH_DEBOUNCE_MS = 3_000;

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

export interface GitHubAutoSyncStatus {
  running: boolean;
  enabled: boolean;
  syncing: boolean;
  mode: 'BIDIRECTIONAL_GIT_SYNC';
  intervalMs: number;
  repository: string;
  branch: string;
  remoteUrl: string;
  gitInitialized: boolean;
  tokenConfigured: boolean;
  ticksCompleted: number;
  lastRunAt: string | null;
  lastSyncedAt: string | null;
  lastStatus:
    | 'SYNCED'
    | 'CONFLICT_DIVERGED'
    | 'SKIPPED_DISABLED'
    | 'SKIPPED_NO_TOKEN'
    | 'ERROR'
    | null;
  lastDetail: string | null;
  headSha: string | null;
  remoteSha: string | null;
  lastPulledCommits: number;
  lastPushedCommits: number;
  consecutiveFailures: number;
  nextRetryAt: string | null;
  recentLog: string[];
}

export interface GitHubAutoSyncOptions {
  cwd?: string;
  intervalMs?: number;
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
  /(?:^|\/)(?:\.git(?:\/|$)|node_modules(?:\/|$)|dist(?:\/|$)|build(?:\/|$)|coverage(?:\/|$)|data(?:\/|$)|\.playwright-cli(?:\/|$)|\.aistudio(?:\/|$)|workspace_uploads(?:\/|$)|\.env(?:\..+)?$)/i;

const PROTECTED_EXT_REGEX = /\.(?:pem|key|p12|pfx|sqlite|db|db-wal|db-shm|tar\.gz|log)$/i;

export function isSafeSyncPath(relPath: string): boolean {
  const normalized = String(relPath || '').replace(/\\/g, '/').trim();
  if (!normalized || normalized.startsWith('/') || normalized.includes('..')) {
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
    cfg.geminiApiKey,
    cfg.gptOssApiKey,
    cfg.cloudflareApiToken,
    cfg.githubToken,
    cfg.vesselSshPrivateKey,
    cfg.vesselMcpToken,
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

  private timer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private fsDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private fsWatcher: fs.FSWatcher | null = null;
  private inFlight: Promise<GitHubAutoSyncStatus> | null = null;
  private enabled: boolean;
  private intervalMs: number;
  private ticksCompleted = 0;
  private lastRunAt: string | null = null;
  private lastSyncedAt: string | null = null;
  private lastStatus: GitHubAutoSyncStatus['lastStatus'] = null;
  private lastDetail: string | null = null;
  private headSha: string | null = null;
  private remoteSha: string | null = null;
  private lastPulledCommits = 0;
  private lastPushedCommits = 0;
  private consecutiveFailures = 0;
  private nextRetryAt: string | null = null;
  private recentLog: string[] = [];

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

    this.intervalMs = this.clampInterval(
      options?.intervalMs ?? this.loadPersistedInterval() ?? loadServerConfig().githubAutoSyncIntervalMs
    );
    this.enabled = this.loadPersistedEnabled();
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
    const branch = (this.branchOverride || cfg.githubBranch || 'system-2810').trim();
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
    return Boolean(this.tokenOverride || cfg.githubToken);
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
    this.recentLog = [stamped, ...this.recentLog].slice(0, 15);
  }

  private async runGitRaw(args: string[], authRemote?: string, token?: string): Promise<string> {
    const env = buildGitAuthEnv(process.env, authRemote, token);
    const { stdout } = await execFileAsync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', '-c', 'http.followRedirects=false', ...args],
      { cwd: this.cwd, env, timeout: 45_000, maxBuffer: 8 * 1024 * 1024 }
    );
    return stdout;
  }

  private async runGit(args: string[], authRemote?: string, token?: string): Promise<string> {
    return (await this.runGitRaw(args, authRemote, token)).trim();
  }

  private async ensureRepoAndBranch(branch: string, remoteUrl: string): Promise<void> {
    if (!this.hasLocalGitRepo()) {
      await this.runGit(['init', '-b', branch]);
      await this.runGit(['config', 'user.name', 'Bastilla Mitek (SYSTEM 2810)']);
      await this.runGit(['config', 'user.email', 'bastilla-mitek@system2810.local']);
      await this.runGit(['remote', 'add', 'origin', remoteUrl]);
      this.pushLog(`Zainicjalizowano .git na gałęzi ${branch} (${remoteUrl})`);
    } else {
      const existingName = await this.runGit(['config', 'user.name']).catch(() => '');
      if (!existingName) {
        await this.runGit(['config', 'user.name', 'Bastilla Mitek (SYSTEM 2810)']);
      }
      const existingEmail = await this.runGit(['config', 'user.email']).catch(() => '');
      if (!existingEmail) {
        await this.runGit(['config', 'user.email', 'bastilla-mitek@system2810.local']);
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
        await this.runGit(['checkout', '-B', branch]);
      }
      return;
    }

    if (activeBranch !== branch) {
      throw new Error(`Synchronizacja wymaga gałęzi "${branch}" (aktywna: "${activeBranch || 'detached'}").`);
    }
  }

  private async commitSafeWorkspaceChanges(cfg: ServerConfig, committedOnly: boolean): Promise<boolean> {
    const rawStatus = await this.runGitRaw(['status', '--porcelain=v1', '-z', '--untracked-files=normal']);
    if (!rawStatus) return false;
    if (committedOnly) {
      throw new Error('Zapisz lokalne zmiany przed synchronizacją wyzwalaną zmianą referencji.');
    }

    const tokens = rawStatus.split('\0').filter((entry) => entry.length > 0);
    const safeFiles: string[] = [];

    for (let i = 0; i < tokens.length; i += 1) {
      const entry = tokens[i];
      if (entry.length < 4) continue;
      const xy = entry.slice(0, 2);
      const filePath = entry.slice(3);
      let targetPath = filePath;

      // With -z, rename/copy entries produce a second NUL-terminated path for the original filename
      if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') {
        if (i + 1 < tokens.length) {
          i += 1;
        }
      }
      targetPath = targetPath.trim();

      if (!isSafeSyncPath(targetPath)) {
        throw new Error(`Wstrzymano commit: wykryto chroniony plik (${targetPath}).`);
      }

      const absPath = path.resolve(this.cwd, targetPath);
      if (fs.existsSync(absPath)) {
        const stat = fs.statSync(absPath);
        if (stat.isFile()) {
          if (stat.size > MAX_SYNC_FILE_BYTES) {
            throw new Error(`Wstrzymano commit: plik ${targetPath} przekracza limit 2 MB.`);
          }
          if (!/\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|eot|pdf)$/i.test(targetPath)) {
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

    if (safeFiles.length === 0) return false;

    await this.runGit(['add', '-A', '--', ...safeFiles]);
    const staged = await this.runGit(['diff', '--cached', '--name-only']);
    if (!staged) return false;

    await this.runGit([
      '-c',
      'user.name=Bastilla Mitek (SYSTEM 2810)',
      '-c',
      'user.email=bastilla-mitek@system2810.local',
      'commit',
      '-m',
      `chore(sync): bidirectional SYSTEM 2810 sync (${new Date().toISOString()})`,
    ]);
    this.pushLog(`Zatwierdzono zmiany lokalne (${safeFiles.length} plików)`);
    return true;
  }

  private async executeBidirectionalGitSync(committedOnly: boolean): Promise<void> {
    const cfg = loadServerConfig();
    const { repository, branch, remoteUrl, token } = this.resolveTarget();

    await this.ensureRepoAndBranch(branch, remoteUrl);
    await this.commitSafeWorkspaceChanges(cfg, committedOnly);

    const headExists = await this.runGit(['rev-parse', '--verify', 'HEAD'])
      .then(() => true)
      .catch(() => false);

    const remoteHeadsOut = await this.runGit(['ls-remote', '--heads', remoteUrl, branch], remoteUrl, token);
    const remoteExists = Boolean(remoteHeadsOut.trim());

    let pulledCommits = 0;
    let pushedCommits = 0;

    if (!remoteExists) {
      if (!headExists) {
        this.lastStatus = 'SYNCED';
        this.lastDetail = `Brak lokalnych plików do wypchnięcia na ${repository}:${branch}.`;
        this.ticksCompleted += 1;
        return;
      }
      await this.runGit(['push', '-u', remoteUrl, `HEAD:refs/heads/${branch}`], remoteUrl, token);
      pushedCommits = Number(await this.runGit(['rev-list', '--count', 'HEAD']).catch(() => '1')) || 1;
      const finalSha = await this.runGit(['rev-parse', 'HEAD']);
      this.headSha = finalSha;
      this.remoteSha = finalSha;
      this.lastPulledCommits = 0;
      this.lastPushedCommits = pushedCommits;
      this.lastSyncedAt = new Date().toISOString();
      this.ticksCompleted += 1;
      this.lastStatus = 'SYNCED';
      this.lastDetail = `Utworzono i wypchnięto gałąź ${branch} do ${repository} (${finalSha.slice(0, 12)}).`;
      this.pushLog(this.lastDetail);
      if (this.shouldPersistPreferences) {
        upsertAgentMemory(MEMORY_KEY_LAST_STATUS, `${this.lastStatus} · ${branch}@${finalSha.slice(0, 12)}`);
      }
      return;
    }

    await this.runGit(
      ['fetch', '--no-tags', remoteUrl, `refs/heads/${branch}:refs/remotes/origin/${branch}`],
      remoteUrl,
      token
    );

    const upstreamSha = await this.runGit(['rev-parse', `refs/remotes/origin/${branch}`]);
    if (!headExists) {
      await this.runGit(['checkout', '-B', branch, upstreamSha]);
      pulledCommits = Number(await this.runGit(['rev-list', '--count', upstreamSha]).catch(() => '1')) || 1;
    } else {
      const localSha = await this.runGit(['rev-parse', 'HEAD']);
      if (localSha !== upstreamSha) {
        let baseSha = '';
        try {
          baseSha = await this.runGit(['merge-base', localSha, upstreamSha]);
        } catch {
          throw new Error(
            `Konflikt historii: lokalna gałąź ${branch} nie ma wspólnego przodka z origin/${branch} (synchronizacja bez --force zatrzymana).`
          );
        }

        if (baseSha === localSha) {
          pulledCommits =
            Number(await this.runGit(['rev-list', '--count', `${localSha}..${upstreamSha}`]).catch(() => '1')) || 1;
          await this.runGit(['merge', '--ff-only', upstreamSha]);
        } else if (baseSha !== upstreamSha) {
          pulledCommits =
            Number(await this.runGit(['rev-list', '--count', `${baseSha}..${upstreamSha}`]).catch(() => '1')) || 1;
          try {
            await this.runGit([
              '-c',
              'user.name=Bastilla Mitek (SYSTEM 2810)',
              '-c',
              'user.email=bastilla-mitek@system2810.local',
              'merge',
              '--no-edit',
              upstreamSha,
            ]);
          } catch (mergeErr) {
            await this.runGit(['merge', '--abort']).catch(() => undefined);
            throw new Error(
              `Konflikt scalania z origin/${branch} — cofnięto merge (${
                mergeErr instanceof Error ? mergeErr.message : String(mergeErr)
              }).`
            );
          }
        }

        const nextHeadSha = await this.runGit(['rev-parse', 'HEAD']);
        if (nextHeadSha !== upstreamSha) {
          pushedCommits =
            Number(await this.runGit(['rev-list', '--count', `${upstreamSha}..${nextHeadSha}`]).catch(() => '1')) ||
            1;
          await this.runGit(['push', remoteUrl, `${nextHeadSha}:refs/heads/${branch}`], remoteUrl, token);
        }
      }
    }

    const finalSha = await this.runGit(['rev-parse', 'HEAD']);
    this.headSha = finalSha;
    this.remoteSha = finalSha;
    this.lastPulledCommits = pulledCommits;
    this.lastPushedCommits = pushedCommits;
    this.lastSyncedAt = new Date().toISOString();
    this.ticksCompleted += 1;
    this.lastStatus = 'SYNCED';
    this.lastDetail = `Dwukierunkowa synchronizacja ${repository}:${branch} zakończona (${finalSha.slice(0, 12)} · pull=${pulledCommits}, push=${pushedCommits}, bez --force).`;
    this.pushLog(this.lastDetail);

    if (this.shouldPersistPreferences) {
      upsertAgentMemory(MEMORY_KEY_LAST_STATUS, `${this.lastStatus} · ${branch}@${finalSha.slice(0, 12)}`);
    }
  }

  private branchRefPath(branch: string): string {
    return path.join(this.cwd, '.git', 'refs', 'heads', branch);
  }

  private readonly refChanged = (stat: fs.Stats) => {
    if (!stat.size || !this.timer || !this.enabled || this.inFlight) return;
    const run = async () => {
      if (this.inFlight) await this.inFlight;
      if (!this.timer || !this.enabled || this.inFlight) return;
      const { branch } = this.resolveTarget();
      const upstream = await this.runGit(['rev-parse', '--verify', `refs/remotes/origin/${branch}`]).catch(() => '');
      const local = await this.runGit(['rev-parse', '--verify', `refs/heads/${branch}`]).catch(() => '');
      if (upstream && local && upstream === local) return;
      this.inFlight = this.executeTick(true).finally(() => {
        this.inFlight = null;
      });
      await this.inFlight;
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

  private startWorkspaceWatcher(): void {
    if (!this.shouldWatchWorkspace || !this.hasLocalGitRepo() || this.fsWatcher) return;
    try {
      this.fsWatcher = fs.watch(this.cwd, { recursive: false }, (_evt, filename) => {
        if (!filename || !this.enabled || !this.timer) return;
        const rel = String(filename).replace(/\\/g, '/');
        if (!isSafeSyncPath(rel)) return;
        if (this.fsDebounceTimer) clearTimeout(this.fsDebounceTimer);
        this.fsDebounceTimer = setTimeout(() => {
          this.fsDebounceTimer = null;
          if (this.enabled && this.timer && !this.inFlight) {
            void this.runNow();
          }
        }, WORKSPACE_WATCH_DEBOUNCE_MS);
        if (typeof this.fsDebounceTimer.unref === 'function') {
          this.fsDebounceTimer.unref();
        }
      });
      this.fsWatcher.on('error', () => {});
      if (typeof this.fsWatcher.unref === 'function') {
        this.fsWatcher.unref();
      }
    } catch {
      this.fsWatcher = null;
    }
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
      void this.runNow();
    }, this.intervalMs);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }

    this.pushLog(`Uruchomiono auto-sync (interwał ${Math.round(this.intervalMs / 1000)}s)`);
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
    if (this.fsWatcher) {
      try {
        this.fsWatcher.close();
      } catch {
        // ignore
      }
      this.fsWatcher = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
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

  public async runNow(): Promise<GitHubAutoSyncStatus> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.executeTick(false).finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async executeTick(committedOnly: boolean): Promise<GitHubAutoSyncStatus> {
    const cfg = loadServerConfig();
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

    if (!target.tokenConfigured) {
      this.lastStatus = 'SKIPPED_NO_TOKEN';
      this.lastDetail = 'Brak skonfigurowanego GITHUB_TOKEN w zmiennych środowiskowych serwera.';
      this.pushLog(this.lastDetail);
      return this.getStatus();
    }

    try {
      const hadRepo = this.hasLocalGitRepo();
      await this.executeBidirectionalGitSync(committedOnly);
      this.resetBackoff();
      if (!hadRepo && this.timer && this.hasLocalGitRepo()) {
        fs.watchFile(this.branchRefPath(target.branch), { persistent: false, interval: 1000 }, this.refChanged);
        this.startWorkspaceWatcher();
      }
      return this.getStatus();
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const safeMsg = sanitizeOutput(rawMsg, cfg);
      this.consecutiveFailures += 1;
      this.lastStatus = /konflikt|conflict/i.test(safeMsg) ? 'CONFLICT_DIVERGED' : 'ERROR';
      this.lastDetail = `Błąd synchronizacji GitHub (${target.repository}:${target.branch}): ${safeMsg}`;
      this.scheduleBackoffRetry();
      this.pushLog(this.lastDetail);
      if (this.shouldPersistPreferences) {
        upsertAgentMemory(MEMORY_KEY_LAST_STATUS, `${this.lastStatus} · ${safeMsg.slice(0, 140)}`);
      }
      return this.getStatus();
    }
  }

  public getStatus(): GitHubAutoSyncStatus {
    const cfg = loadServerConfig();
    let repository = cfg.githubRepo || 'u6930438163-code/2809';
    let branch = cfg.githubBranch || 'system-2810';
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
      repository,
      branch,
      remoteUrl: this.remoteUrlOverride ? 'local-git-remote' : remoteUrl,
      gitInitialized: this.hasLocalGitRepo(),
      tokenConfigured,
      ticksCompleted: this.ticksCompleted,
      lastRunAt: this.lastRunAt,
      lastSyncedAt: this.lastSyncedAt,
      lastStatus: this.lastStatus,
      lastDetail: this.lastDetail,
      headSha: this.headSha,
      remoteSha: this.remoteSha,
      lastPulledCommits: this.lastPulledCommits,
      lastPushedCommits: this.lastPushedCommits,
      consecutiveFailures: this.consecutiveFailures,
      nextRetryAt: this.nextRetryAt,
      recentLog: this.recentLog,
    };
  }
}

export const bastillaGitHubAutoSync = new BastillaGitHubAutoSync();
