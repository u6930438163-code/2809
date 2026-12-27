import { execFile } from 'node:child_process';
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
}

export class BastillaGitHubAutoSync {
  private readonly engine: BastillaMitekEngine;
  private readonly cwd: string;
  private readonly request: typeof fetch;
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight: Promise<GitHubAutoSyncStatus> | null = null;
  private enabled: boolean;
  private intervalMs: number;
  private ticksCompleted = 0;
  private lastRunAt: string | null = null;
  private lastStatus: GitHubAutoSyncStatus['lastStatus'] = null;
  private lastDetail: string | null = null;
  private lastDiff: GitHubAutoSyncStatus['lastDiff'] = null;

  constructor(options?: GitHubAutoSyncOptions) {
    this.engine = options?.engine ?? bastillaMitekEngine;
    this.cwd = options?.cwd ?? process.cwd();
    this.request = options?.request ?? fetch;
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

  private async runGit(args: string[], authRemote?: string, token?: string): Promise<string> {
    const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
    delete env.GITHUB_TOKEN;
    if (authRemote && token) {
      env.GIT_CONFIG_COUNT = '1';
      env.GIT_CONFIG_KEY_0 = `http.${authRemote}.extraHeader`;
      env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
    }
    const { stdout } = await execFileAsync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', '-c', 'http.followRedirects=false', ...args],
      { cwd: this.cwd, env, timeout: 30_000 }
    );
    return stdout.trim();
  }

  private async executeBidirectionalGitSync(repository: string, token: string, committedOnly: boolean): Promise<void> {
    const remoteUrl = `https://github.com/${repository}.git`;
    const branch = await this.runGit(['branch', '--show-current']);
    if (branch !== 'main') {
      throw new Error(`Synchronizacja wymaga gałęzi "main" (aktywna: "${branch || 'detached'}").`);
    }

    for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']) {
      const markerPath = await this.runGit(['rev-parse', '--git-path', marker]);
      if (fs.existsSync(path.resolve(this.cwd, markerPath))) {
        throw new Error(`Wykryto niezakończoną operację Git (${marker}) — wstrzymano auto-sync.`);
      }
    }

    // 1. Etap lokalny: zatwierdź wyłącznie bezpieczne pliki (bez .env, kluczy i baz danych)
    const statusOut = await this.runGit(['status', '--porcelain', '--untracked-files=normal']);
    if (statusOut && committedOnly) throw new Error('Zapisz lokalne zmiany przed synchronizacją commitu.');
    if (statusOut) {
      const safeFiles: string[] = [];
      for (const line of statusOut.split('\n').filter(Boolean)) {
        const rawPath = line.slice(3).trim().replace(/^"(.*)"$/, '$1');
        const targetPath = rawPath.includes(' -> ') ? rawPath.split(' -> ').pop()!.trim() : rawPath;
        if (!isSafeSyncPath(targetPath)) {
          throw new Error(`Wstrzymano commit: wykryto chroniony plik (${targetPath}).`);
        }
        safeFiles.push(targetPath);
      }
      if (safeFiles.length > 0) {
        await this.runGit(['add', '--', ...safeFiles]);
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

    // 2. Pobranie zdalnych zmian z origin/main
    await this.runGit(['fetch', '--no-tags', remoteUrl, 'refs/heads/main:refs/remotes/origin/main'], remoteUrl, token);

    const localSha = await this.runGit(['rev-parse', 'HEAD']);
    const upstreamSha = await this.runGit(['rev-parse', 'refs/remotes/origin/main']);

    if (localSha !== upstreamSha) {
      const baseSha = await this.runGit(['merge-base', localSha, upstreamSha]);
      if (baseSha !== upstreamSha) {
        if (baseSha === localSha) {
          await this.runGit(['merge', '--ff-only', upstreamSha]);
        } else {
          await this.runGit(['merge-tree', '--write-tree', localSha, upstreamSha]);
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
            throw mergeErr;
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
    this.ticksCompleted += 1;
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
      if (upstream === await this.runGit(['rev-parse', 'refs/heads/main'])) return;
      if (!this.timer || !this.enabled || this.inFlight) return;
      this.inFlight = this.executeTick(true).finally(() => { this.inFlight = null; });
      await this.inFlight;
    };
    void run().catch(() => { /* periodic sync will record persistent errors */ });
  };

  private mainRef() {
    return path.join(this.cwd, '.git', 'refs', 'heads', 'main');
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
    fs.unwatchFile(this.mainRef(), this.refChanged);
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
      fs.unwatchFile(this.mainRef(), this.refChanged);
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.enabled) {
      this.start(this.intervalMs);
    } else {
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
        this.lastStatus = /konflikt|conflict/i.test(safe) ? 'CONFLICT_DIVERGED' : 'ERROR';
        this.lastDetail = `Błąd dwukierunkowej synchronizacji main: ${safe}`;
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
      this.lastStatus = 'ERROR';
      this.lastDetail = `Błąd cyklu auto-sync: ${safe}`;
      this.engine.logAudit('bastilla-github-auto-sync', 'GITHUB_AUTO_SYNC_ERROR', false, this.lastDetail);
      return this.getStatus();
    }

    this.ticksCompleted += 1;

    if (!diff.ok) {
      this.lastStatus = 'ERROR';
      this.lastDetail = diff.detail;
      this.engine.logAudit('bastilla-github-auto-sync', 'GITHUB_AUTO_SYNC_ERROR', false, diff.detail);
      return this.getStatus();
    }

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
      lastStatus: this.lastStatus,
      lastDetail: this.lastDetail,
      lastDiff: this.lastDiff,
    };
  }
}

export const bastillaGitHubAutoSync = new BastillaGitHubAutoSync();
