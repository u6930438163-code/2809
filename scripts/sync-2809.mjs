import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const remote = 'https://github.com/u6930438163-code/2809.git';
const ref = 'refs/remotes/origin/main';

function readGitHubTokenFromEnvOrFile() {
  const fromEnv = (process.env.GITHUB_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  const envPath = path.join(process.cwd(), '.env');
  if (existsSync(envPath)) {
    const raw = readFileSync(envPath, 'utf8');
    const match = raw.match(/^\s*GITHUB_TOKEN\s*=\s*(.+)\s*$/m);
    if (match?.[1]) {
      return match[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return '';
}

function isSafeSyncPath(relPath) {
  if (!relPath || relPath.startsWith('/') || relPath.includes('\\') || relPath.includes('\0')) return false;
  const parts = relPath.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) return false;
  const base = parts[parts.length - 1].toLowerCase();
  if (base !== '.env.example') {
    if (base === '.env' || base.startsWith('.env.')) return false;
    if (base === '.dev.vars' || base.startsWith('.dev.vars.')) return false;
  }
  if (/\.(pem|key|p12|pfx|jks|sqlite|sqlite3|db|wal|shm)$/i.test(base)) return false;
  if (['.git', 'data', 'node_modules', 'dist', '.wrangler', '.aistudio', '.playwright-cli', 'certs', 'keys', 'secrets'].includes(parts[0].toLowerCase())) {
    return false;
  }
  return true;
}

const token = readGitHubTokenFromEnvOrFile();
if (!token || !/^[\w.-]+$/.test(token)) throw Error('Brak poprawnego GITHUB_TOKEN');

const baseEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
delete baseEnv.GITHUB_TOKEN;

function git(...args) {
  const net = ['push', 'fetch'].includes(args[0]);
  const opts = { ...baseEnv };
  if (net) {
    opts.GIT_CONFIG_COUNT = '1';
    opts.GIT_CONFIG_KEY_0 = 'http.' + remote + '.extraHeader';
    opts.GIT_CONFIG_VALUE_0 = 'Authorization: Basic ' + Buffer.from('x-access-token:' + token).toString('base64');
  }
  try {
    return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'http.followRedirects=false', ...args], {
      env: opts,
      stdio: 'pipe',
      encoding: 'utf8',
      timeout: 45000,
    }).trim();
  } catch (err) {
    const stderr = err && err.stderr ? String(err.stderr).split(token).join('[REDACTED]').trim() : '';
    throw Error('Git: ' + args[0] + (stderr ? ` — ${stderr.slice(0, 180)}` : ' — sprawdź dostęp, sieć i konflikty'));
  }
}

function checkWorkspace(allowCommitSafe) {
  const allowed = [remote, remote.slice(0, -4)];
  for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']) {
    if (existsSync(git('rev-parse', '--git-path', marker))) throw Error('Trwa operacja Git: ' + marker);
  }
  if (
    git('branch', '--show-current') !== 'main' ||
    !allowed.includes(git('remote', 'get-url', 'origin')) ||
    !allowed.includes(git('remote', 'get-url', '--push', 'origin')) ||
    git('rev-parse', '--show-prefix')
  ) {
    throw Error('Wymagany katalog główny 2809, gałąź main i origin HTTPS');
  }

  const porcelain = git('status', '--porcelain', '--untracked-files=normal');
  if (!porcelain) return;

  if (!allowCommitSafe) {
    throw Error('Lokalne zmiany oczekują na commit (uruchom z --commit-safe lub zatwierdź ręcznie)');
  }

  const lines = porcelain.split('\n').filter(Boolean);
  const safePaths = [];
  for (const line of lines) {
    const rawPath = line.slice(3).trim().replace(/^"(.*)"$/, '$1');
    const finalPath = rawPath.includes(' -> ') ? rawPath.split(' -> ').pop().trim() : rawPath;
    if (!isSafeSyncPath(finalPath)) {
      throw Error('Wykryto zablokowany plik w zmianach Git: ' + finalPath);
    }
    safePaths.push(finalPath);
  }

  if (safePaths.length > 0) {
    git('add', '--', ...safePaths);
    const staged = git('diff', '--cached', '--name-only');
    if (staged) {
      git(
        '-c',
        'user.name=2809 Sync',
        '-c',
        'user.email=2809@localhost',
        'commit',
        '-m',
        'chore(sync): auto-sync safe workspace changes on main'
      );
    }
  }
}

function cycle() {
  const allowCommitSafe = process.argv.includes('--commit-safe');
  checkWorkspace(allowCommitSafe);
  git('fetch', '--no-tags', remote, 'refs/heads/main:' + ref);
  checkWorkspace(allowCommitSafe);
  const local = git('rev-parse', 'HEAD');
  const upstream = git('rev-parse', ref);
  if (local === upstream) return console.log('2809 OK', local);

  const base = git('merge-base', local, upstream);
  if (base !== upstream) {
    if (base === local) {
      git('merge', '--ff-only', upstream);
    } else {
      git('merge-tree', '--write-tree', local, upstream);
      try {
        git('-c', 'user.name=2809 Sync', '-c', 'user.email=2809@localhost', 'merge', '--no-edit', upstream);
      } catch (mergeErr) {
        try {
          git('merge', '--abort');
        } catch {
          // ignore if no merge in progress
        }
        throw mergeErr;
      }
    }
  }
  const head = git('rev-parse', 'HEAD');
  if (head !== upstream) git('push', remote, head + ':refs/heads/main');
  console.log('2809 OK', head);
}

do {
  try {
    cycle();
  } catch (e) {
    console.error(e.message);
    if (process.argv.includes('--once')) process.exitCode = 1;
  }
  if (process.argv.includes('--once')) break;
  await sleep(60000);
} while (true);
