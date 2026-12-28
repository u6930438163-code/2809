import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { bastillaMitekEngine, type BastillaMitekEngine } from './bastillaMitek.ts';
import {
  compareWorkspaceWithGitHub,
  isSafeSyncPath,
  resolveGitHubConfig,
  type GitHubTreeDiffResult,
} from './github.ts';

const execFileAsync = promisify(execFile);

const MEMORY_KEY_ENABLED = 'github.auto_sync.enabled';
const MEMORY_KEY_INTERVAL = 'github.auto_sync.interval_ms';
const DEFAULT_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = 15_000;
const MAX_INTERVAL_MS = 3_600_000;
const DEFAULT_BASE_BACKOFF_MS = 5_000;
const DEFAULT_MAX_BACKOFF_MS = 300_000;
const FILE_WATCH_DEBOUNCE_MS = 3_000;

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
  mode: 'BIDIRECTIONAL_GIT_SYNC' | 'READ_ONLY_TREE_DIFF';
  intervalMs: number;
  repository: string;
  branch: string;
  tokenConfigured: boolean;
  ticksCompleted: number;
  lastRunAt: string | null;
  lastSyncedAt: string | null;
  consecutiveFailures: number;
  nextRetryAt: string | null;
  lastStatus:
    | 'SYNCED'
    | 'API_SYNC_IN_SYNC'
    | 'API_SYNC_DIFF_DETECTED'
    | 'CONFLICT_DIVERGED'
    | 'SKIPPED_DISABLED'
    | 'SKIPPED_NO_TOKEN'
    | 'ERROR'
    | null;
  lastDetail: string | null;
  lastDiff: {
    remoteHeadSha: string | null;
    inSyncCount: number;
    localModifiedCount: number;
    localOnlyCount: number;
    remoteOnlyCount: number;
    localModifiedSample: string[];
    localOnlySample: string[];
    remoteOnlySample: string[];
    rateLimitRemaining: string | null;
  } | null;
}

export interface GitHubAutoSyncOptions {
  engine?: BastillaMitekEngine;
  cwd?: string;
  request?: typeof fetch;
  intervalMs?: number;
  remoteUrlOverride?: string;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  watchWorkspace?: boolean;
}

export class BastillaGitHubAutoSync {
  private readonly engine: BastillaMitekEngine;
  private readonly cwd: string;
  private readonly request: typeof fetch;
  private readonly remoteUrlOverride?: string;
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
  private consecutiveFailures = 0;
  private nextRetryAt: string | null = null;
  private lastStatus: GitHubAutoSyncStatus['lastStatus'] = null;
  private lastDetail: string | null = null;
  private lastDiff: GitHubAutoSyncStatus['lastDiff'] = null;

  constructor(options?: GitHubAutoSyncOptions) {
    this.engine = options?.engine ?? bastillaMitekEngine;
    this.cwd = options?.cwd ?? process.cwd();
    this.request = options?.request ?? fetch;
    this.remoteUrlOverride = options?.remoteUrlOverride;
    this.baseBackoffMs = options?.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
    this.maxBackoffMs = options?.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
    this.shouldWatchWorkspace = options?.watchWorkspace ?? true;
    this.intervalMs = this.clampInterval(options?.intervalMs ?? this.loadPersistedInterval() ?? DEFAULT_INTERVAL_MS);
    this.enabled = this.loadPersistedEnabled();
  }

  private hasLocalGitRepo(): boolean {
    return fs.existsSync(path.join(this.cwd, '.git'));
  }

  private clampInterval(ms: number): number {
    if (!Number.isFinite(ms)) return DEFAULT_INTERVAL_MS;
    return Math.max(MIN_INTERVAL_MS, Math.min(MAX_INTERVAL_MS, Math.round(ms)));
  }

  private loadPersistedEnabled(): boolean {
    if (process.env.GITHUB_AUTO_SYNC === 'false') return false;
    try {
      const mem = this.engine.getMemory(MEMORY_KEY_ENABLED);
      if (mem) {
        return mem.value.toLowerCase() === 'true';
      }
    } catch {
      // ignore read errors on closed DB
    }
    return resolveGitHubConfig().tokenPresent;
  }

  private loadPersistedInterval(): number | null {
    try {
      const mem = this.engine.getMemory(MEMORY_KEY_INTERVAL);
      if (mem) {
        const parsed = Number(mem.value);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
    } catch {
      // ignore read errors on closed DB
    }
    return null;
  }

  private persistPreferences(): void {
    try {
      this.engine.setMemory(MEMORY_KEY_ENABLED, String(this.enabled), ['github', 'auto-sync']);
      this.engine.setMemory(MEMORY_KEY_INTERVAL, String(this.intervalMs), ['github', 'auto-sync']);
    } catch {
      // ignore if engine closed in shutdown/test
    }
  }

  private async runGitRaw(args: string[], authRemote?: string, token?: string): Promise<string> {
    const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
    delete env.GITHUB_TOKEN;
    if (authRemote && token && authRemote.startsWith('https://')) {
      env.GIT_CONFIG_COUNT = '1';
      env.GIT_CONFIG_KEY_0 = `http.${authRemote}.extraHeader`;
      env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
    }
    const { stdout } = await execFileAsync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', '-c', 'http.followRedirects=false', ...args],
      { cwd: this.cwd, env, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 }
    );
    return stdout;
  }

  private async runGit(args: string[], authRemote?: string, token?: string): Promise<string> {
    return (await this.runGitRaw(args, authRemote, token)).trim();
  }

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

  private async executeBidirectionalGitSync(repository: string, token: string, committedOnly: boolean): Promise<void> {
    const remoteUrl = this.remoteUrlOverride || `https://github.com/${repository}.git`;
    const branch = await this.runGit(['branch', '--show-current']);
    if (branch !== 'main') {
      throw new Error(`Synchronizacja wymaga gałęzi "main" (aktywna: "${branch || 'detached'}").`);
    }
    for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply']) {
      const markerPath = await this.runGit(['rev-parse', '--git-path', marker]);
      if (fs.existsSync(path.resolve(this.cwd, markerPath))) {
        throw new Error(`Wykryto niezakończoną operację Git (${marker}) — wstrzymano auto-sync.`);
      }
    }

    // 1. Etap lokalny: zatwierdź wyłącznie bezpieczne, zmienione pliki (NUL-separated, bez ucinania spacji)
    const rawStatus = await this.runGitRaw(['status', '--porcelain=v1', '-z', '--untracked-files=normal']);
    if (rawStatus && committedOnly) {
      throw new Error('Zapisz lokalne zmiany przed synchronizacją commitu.');
    }
    if (rawStatus) {
      const entries = rawStatus.split('\0').filter((e) => e.length > 0);
      const safeFiles: string[] = [];
      for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        if (entry.length < 4) continue;
        const xy = entry.slice(0, 2);
        const targetPath = entry.slice(3).trim();
        if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') {
          if (i + 1 < entries.length) i += 1;
        }
        if (!isSafeSyncPath(targetPath)) {
          throw new Error(`Wstrzymano commit: wykryto chroniony plik (${targetPath}).`);
        }
        safeFiles.push(targetPath);
      }
      if (safeFiles.length > 0) {
        await this.runGit(['add', '-A', '--', ...safeFiles]);
        const staged = await this.runGit(['diff', '--cached', '--name-only']);
        if (staged) {
          await this.runGit([
            '-c',
            'user.name=2809 AutoSync',
            '-c',
            'user.email=2809@localhost',
            'commit',
            '-m',
            'chore(sync): bidirectional app sync on main',
          ]);
        }
      }
    }

    // 2. Pobranie zdalnych zmian z origin/main (bez force)
    await this.runGit(['fetch', '--no-tags', remoteUrl, 'refs/heads/main:refs/remotes/origin/main'], remoteUrl, token);

    const localSha = await this.runGit(['rev-parse', 'HEAD']);
    const upstreamSha = await this.runGit(['rev-parse', 'refs/remotes/origin/main']);
    if (localSha !== upstreamSha) {
      let baseSha = '';
      try {
        baseSha = await this.runGit(['merge-base', localSha, upstreamSha]);
      } catch {
        throw new Error('Konflikt historii: brak wspólnego przodka z origin/main (force push zablokowany).');
      }

      if (baseSha !== upstreamSha) {
        if (baseSha === localSha) {
          await this.runGit(['merge', '--ff-only', upstreamSha]);
        } else {
          try {
            await this.runGit([
              '-c',
              'user.name=2809 AutoSync',
              '-c',
              'user.email=2809@localhost',
              'merge',
              '--no-edit',
              upstreamSha,
            ]);
          } catch (mergeErr) {
            await this.runGit(['merge', '--abort']).catch(() => undefined);
            throw new Error(
              `Konflikt scalania z origin/main — zachowano lokalne zmiany i cofnięto merge (${
                mergeErr instanceof Error ? mergeErr.message : String(mergeErr)
              }).`
            );
          }
        }
      }

      const nextHeadSha = await this.runGit(['rev-parse', 'HEAD']);
      if (nextHeadSha !== upstreamSha) {
        // Bez --force push
        await this.runGit(['push', remoteUrl, `${nextHeadSha}:refs/heads/main`], remoteUrl, token);
      }
    }

    const finalSha = await this.runGit(['rev-parse', 'HEAD']);
    this.resetBackoff();
    this.ticksCompleted += 1;
    this.lastSyncedAt = new Date().toISOString();
    this.lastStatus = 'SYNCED';
    this.lastDetail = `Dwukierunkowa synchronizacja main zakończona (${finalSha.slice(0, 12)}, bez force push).`;
    this.lastDiff = {
      remoteHeadSha: finalSha,
      inSyncCount: 0,
      localModifiedCount: 0,
      localOnlyCount: 0,
      remoteOnlyCount: 0,
      localModifiedSample: [],
      localOnlySample: [],
      remoteOnlySample: [],
      rateLimitRemaining: null,
    };
    this.engine.logAudit('bastilla-github-auto-sync', 'GITHUB_BIDIRECTIONAL_SYNC_OK', true, this.lastDetail);
  }

  // Wake on an existing local commit. Never stage a working tree from this trigger.
  private readonly refChanged = (stat: fs.Stats) => {
    if (!stat.size || !this.timer || !this.enabled) return;
    const run = async () => {
      if (this.inFlight) await this.inFlight;
      if (!this.timer || !this.enabled || this.inFlight) return;
      const upstream = await this.runGit(['rev-parse', '--verify', 'refs/remotes/origin/main']).catch(() => '');
      const local = await this.runGit(['rev-parse', 'refs/heads/main']).catch(() => '');
      if (upstream && local && upstream === local) return;
      if (!this.timer || !this.enabled || this.inFlight) return;
      this.inFlight = this.executeTick(true).finally(() => {
        this.inFlight = null;
      });
      await this.inFlight;
    };
    void run().catch(() => {
      /* periodic sync will record persistent errors */
    });
  };

  private startWorkspaceWatcher(): void {
    if (!this.shouldWatchWorkspace || !this.hasLocalGitRepo() || this.fsWatcher) return;
    try {
      this.fsWatcher = fs.watch(this.cwd, { recursive: false }, (_eventType, filename) => {
        if (!filename || !this.enabled || !this.timer) return;
        const rel = String(filename).replace(/\\/g, '/');
        if (!isSafeSyncPath(rel)) return;
        if (this.fsDebounceTimer) clearTimeout(this.fsDebounceTimer);
        this.fsDebounceTimer = setTimeout(() => {
          this.fsDebounceTimer = null;
          if (this.enabled && this.timer && !this.inFlight) {
            void this.runNow();
          }
        }, FILE_WATCH_DEBOUNCE_MS);
        if (typeof this.fsDebounceTimer.unref === 'function') {
          this.fsDebounceTimer.unref();
        }
      });
      this.fsWatcher.on('error', () => {
        // Fallback silently to periodic polling if OS watcher fails
      });
      if (typeof this.fsWatcher.unref === 'function') {
        this.fsWatcher.unref();
      }
    } catch {
      this.fsWatcher = null;
    }
  }

  private stopWatchers(): void {
    fs.unwatchFile(this.mainRef(), this.refChanged);
    if (this.fsDebounceTimer) {
      clearTimeout(this.fsDebounceTimer);
      this.fsDebounceTimer = null;
    }
    if (this.fsWatcher) {
      try {
        this.fsWatcher.close();
      } catch {
        // ignore close error
      }
      this.fsWatcher = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private mainRef() {
    return path.join(this.cwd, '.git', 'refs', 'heads', 'main');
  }

  public async handleWebhookPush(eventName: string | undefined, ref: string | undefined): Promise<{
    accepted: boolean;
    triggered: boolean;
    reason: string;
    status?: GitHubAutoSyncStatus;
  }> {
    if (eventName === 'ping') {
      return { accepted: true, triggered: false, reason: 'GitHub webhook ping acknowledged.' };
    }
    if (eventName !== 'push') {
      return { accepted: true, triggered: false, reason: `Ignored GitHub event: ${eventName || 'unknown'}.` };
    }
    if (ref && ref !== 'refs/heads/main') {
      return { accepted: true, triggered: false, reason: `Ignored push to non-main ref: ${ref}.` };
    }
    const status = await this.runNow();
    return {
      accepted: true,
      triggered: true,
      reason: 'Triggered bidirectional sync on main from GitHub push webhook.',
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

    const mode = this.hasLocalGitRepo() ? 'BIDIRECTIONAL_GIT_SYNC' : 'READ_ONLY_TREE_DIFF';
    if (this.hasLocalGitRepo()) {
      fs.watchFile(this.mainRef(), { persistent: false, interval: 750 }, this.refChanged);
      this.startWorkspaceWatcher();
    }
    this.timer = setInterval(() => {
      void this.runNow();
    }, this.intervalMs);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
    this.engine.logAudit(
      'bastilla-github-auto-sync',
      'AUTO_SYNC_STARTED',
      true,
      `intervalMs=${this.intervalMs} mode=${mode}`
    );
    void this.runNow();
  }

  public stop(): void {
    if (!this.timer) return;
    this.stopWatchers();
    clearInterval(this.timer);
    this.timer = null;
    this.engine.logAudit('bastilla-github-auto-sync', 'AUTO_SYNC_STOPPED', true, 'Timer zatrzymany.');
  }

  public setEnabled(enabled: boolean, intervalSec?: number): GitHubAutoSyncStatus {
    this.enabled = Boolean(enabled);
    if (typeof intervalSec === 'number' && Number.isFinite(intervalSec) && intervalSec > 0) {
      this.intervalMs = this.clampInterval(intervalSec * 1000);
    }
    this.persistPreferences();

    if (this.timer) {
      this.stopWatchers();
      clearInterval(this.timer);
      this.timer = null;
    }

    if (this.enabled) {
      this.start(this.intervalMs);
    } else {
      this.resetBackoff();
      this.lastStatus = 'SKIPPED_DISABLED';
      this.lastDetail = 'Automatyczna synchronizacja GitHub wyłączona przez operatora.';
      this.engine.logAudit('bastilla-github-auto-sync', 'AUTO_SYNC_DISABLED', true, 'Wyłączono przez użytkownika.');
    }
    return this.getStatus();
  }

  public async runNow(): Promise<GitHubAutoSyncStatus> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.executeTick().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async executeTick(committedOnly = false): Promise<GitHubAutoSyncStatus> {
    const cfg = resolveGitHubConfig();
    this.lastRunAt = new Date().toISOString();

    if (!this.enabled) {
      this.lastStatus = 'SKIPPED_DISABLED';
      this.lastDetail = 'Automatyczna synchronizacja GitHub jest wyłączona.';
      return this.getStatus();
    }

    if (!cfg.tokenPresent || !cfg.token) {
      this.lastStatus = 'SKIPPED_NO_TOKEN';
      this.lastDetail = 'Brak ważnego GITHUB_TOKEN — pominięto synchronizację GitHub.';
      return this.getStatus();
    }

    if (this.hasLocalGitRepo()) {
      try {
        await this.executeBidirectionalGitSync(cfg.repository, cfg.token, committedOnly);
        return this.getStatus();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const safe = cfg.token ? msg.split(cfg.token).join('[REDACTED]') : msg;
        this.consecutiveFailures += 1;
        this.lastStatus = /konflikt|conflict/i.test(safe) ? 'CONFLICT_DIVERGED' : 'ERROR';
        this.lastDetail = `Błąd dwukierunkowej synchronizacji main: ${safe}`;
        this.scheduleBackoffRetry();
        this.engine.logAudit('bastilla-github-auto-sync', 'GITHUB_AUTO_SYNC_ERROR', false, this.lastDetail);
        return this.getStatus();
      }
    }

    let diff: GitHubTreeDiffResult;
    try {
      diff = await compareWorkspaceWithGitHub({
        cwd: this.cwd,
        request: this.request,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const safe = cfg.token ? msg.split(cfg.token).join('[REDACTED]') : msg;
      this.consecutiveFailures += 1;
      this.lastStatus = 'ERROR';
      this.lastDetail = `Błąd cyklu auto-sync: ${safe}`;
      this.scheduleBackoffRetry();
      this.engine.logAudit('bastilla-github-auto-sync', 'GITHUB_AUTO_SYNC_ERROR', false, this.lastDetail);
      return this.getStatus();
    }

    this.ticksCompleted += 1;
    if (!diff.ok) {
      this.consecutiveFailures += 1;
      this.lastStatus = 'ERROR';
      this.lastDetail = diff.detail;
      this.scheduleBackoffRetry();
      this.engine.logAudit('bastilla-github-auto-sync', 'GITHUB_AUTO_SYNC_ERROR', false, diff.detail);
      return this.getStatus();
    }

    this.resetBackoff();
    this.lastSyncedAt = new Date().toISOString();
    const totalDiff =
      diff.localModifiedFiles.length + diff.localOnlyFiles.length + diff.remoteOnlyFiles.length;
    this.lastStatus = totalDiff === 0 ? 'API_SYNC_IN_SYNC' : 'API_SYNC_DIFF_DETECTED';
    this.lastDetail = diff.detail;
    this.lastDiff = {
      remoteHeadSha: diff.remoteHeadSha,
      inSyncCount: diff.inSyncCount,
      localModifiedCount: diff.localModifiedFiles.length,
      localOnlyCount: diff.localOnlyFiles.length,
      remoteOnlyCount: diff.remoteOnlyFiles.length,
      localModifiedSample: diff.localModifiedFiles.slice(0, 10),
      localOnlySample: diff.localOnlyFiles.slice(0, 10),
      remoteOnlySample: diff.remoteOnlyFiles.slice(0, 10),
      rateLimitRemaining: diff.rateLimitRemaining,
    };
    this.engine.logAudit(
      'bastilla-github-auto-sync',
      totalDiff === 0 ? 'GITHUB_AUTO_SYNC_OK' : 'GITHUB_AUTO_SYNC_DIFF',
      true,
      diff.detail
    );
    return this.getStatus();
  }

  public getStatus(): GitHubAutoSyncStatus {
    const cfg = resolveGitHubConfig();
    return {
      running: this.timer !== null,
      enabled: this.enabled,
      mode: this.hasLocalGitRepo() ? 'BIDIRECTIONAL_GIT_SYNC' : 'READ_ONLY_TREE_DIFF',
      intervalMs: this.intervalMs,
      repository: cfg.repository,
      branch: cfg.branch,
      tokenConfigured: Boolean(cfg.token),
      ticksCompleted: this.ticksCompleted,
      lastRunAt: this.lastRunAt,
      lastSyncedAt: this.lastSyncedAt,
      consecutiveFailures: this.consecutiveFailures,
      nextRetryAt: this.nextRetryAt,
      lastStatus: this.lastStatus,
      lastDetail: this.lastDetail,
      lastDiff: this.lastDiff,
    };
  }
}

export const bastillaGitHubAutoSync = new BastillaGitHubAutoSync();
