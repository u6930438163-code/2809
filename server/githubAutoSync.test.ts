import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadServerConfig } from './config';
import {
  BastillaGitHubAutoSync,
  buildGitAuthEnv,
  computeExponentialBackoffMs,
  containsSecretPatterns,
  isSafeSyncPath,
  verifyGitHubWebhookSignature,
} from './githubAutoSync';

function runGit(cwd: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();
}

function createTempRepoFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-gh-sync-'));
  const bareDir = path.join(root, 'remote.git');
  const workspaceDir = path.join(root, 'workspace');
  const peerDir = path.join(root, 'peer');
  fs.mkdirSync(bareDir, { recursive: true });
  fs.mkdirSync(workspaceDir, { recursive: true });

  runGit(bareDir, ['init', '--bare', '-b', 'system-2810']);
  return {
    root,
    bareDir,
    workspaceDir,
    peerDir,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

test('isSafeSyncPath blocks secrets/runtime artifacts and sovereign private subagent paths while allowing normal files and .env.example', () => {
  assert.equal(isSafeSyncPath('src/App.tsx'), true);
  assert.equal(isSafeSyncPath('.env.example'), true);
  assert.equal(isSafeSyncPath('.env'), false);
  assert.equal(isSafeSyncPath('.env.local'), false);
  assert.equal(isSafeSyncPath('data/bastilla.sqlite'), false);
  assert.equal(isSafeSyncPath('private/ebon_hawk_28_agent/manifest.json'), false);
  assert.equal(isSafeSyncPath('server/bastillaMitek.ts'), false);
  assert.equal(isSafeSyncPath('docs/bastilla_mitek_notes.md'), false);
  assert.equal(isSafeSyncPath('deploy/bastilla-mitek.sh'), false);
  assert.equal(isSafeSyncPath('.playwright-cli/shot.png'), false);
  assert.equal(isSafeSyncPath('.git/config'), false);
  assert.equal(isSafeSyncPath('certs/server.pem'), false);
  assert.equal(isSafeSyncPath('../escape.txt'), false);
  for(const name of ['bastilla-build-output/core.iso','build-artifact.qcow2','test.raw','pkg.deb','backend.env','knowledge-engine/__pycache__/x.pyc','.wrangler/tmp/deploy/index.js','firebase-applet-config.json']) assert.equal(isSafeSyncPath(name), false);
  assert.equal(isSafeSyncPath('deploy/debian13/backend.env.example'),true);
});

test('containsSecretPatterns flags credential literals constructed dynamically', () => {
  const fakeGh = 'ghp_' + 'x'.repeat(24);
  const fakeGoogle = 'AIza' + 'a'.repeat(35);
  assert.ok(containsSecretPatterns(`const token = "${fakeGh}";`, loadServerConfig()));
  assert.ok(containsSecretPatterns(`const key = "${fakeGoogle}";`, loadServerConfig()));
  assert.equal(containsSecretPatterns('export const APP = "SYSTEM 2810";', loadServerConfig()), null);
});

test('buildGitAuthEnv strips GITHUB_TOKEN and applies extraHeader only on HTTPS remotes', () => {
  const envHttps = buildGitAuthEnv(
    { PATH: '/usr/bin', GITHUB_TOKEN: 'raw_secret' },
    'https://github.com/u6930438163-code/2809.git',
    'tok_abc123'
  );
  assert.equal(envHttps.GITHUB_TOKEN, undefined);
  assert.equal(envHttps.GIT_TERMINAL_PROMPT, '0');
  assert.equal(envHttps.GIT_CONFIG_COUNT, '1');
  assert.equal(envHttps.GIT_CONFIG_KEY_0, 'http.https://github.com/u6930438163-code/2809.git.extraHeader');
  assert.ok(envHttps.GIT_CONFIG_VALUE_0?.startsWith('Authorization: Basic '));

  const envLocal = buildGitAuthEnv({ PATH: '/usr/bin', GITHUB_TOKEN: 'raw_secret' }, '/tmp/local.git', 'tok_abc123');
  assert.equal(envLocal.GITHUB_TOKEN, undefined);
  assert.equal(envLocal.GIT_CONFIG_COUNT, undefined);
});

test('computeExponentialBackoffMs scales exponentially and caps at maxMs', () => {
  assert.equal(computeExponentialBackoffMs(0, 5000, 300000), 0);
  assert.equal(computeExponentialBackoffMs(1, 5000, 300000), 5000);
  assert.equal(computeExponentialBackoffMs(2, 5000, 300000), 10000);
  assert.equal(computeExponentialBackoffMs(3, 5000, 300000), 20000);
  assert.equal(computeExponentialBackoffMs(10, 5000, 300000), 300000);
});

test('verifyGitHubWebhookSignature validates HMAC-SHA256 using constant-time comparison', () => {
  const secret = 'bastilla-2810-webhook-test-secret';
  const payload = Buffer.from('{"ref":"refs/heads/system-2810"}', 'utf8');
  const validSig = `sha256=${crypto.createHmac('sha256', secret).update(payload).digest('hex')}`;
  assert.equal(verifyGitHubWebhookSignature(payload, validSig, secret), true);
  assert.equal(verifyGitHubWebhookSignature(payload, 'sha256=deadbeef', secret), false);
  assert.equal(verifyGitHubWebhookSignature(payload, undefined, secret), false);
  assert.equal(verifyGitHubWebhookSignature(payload, validSig, ''), false);
});

test('BastillaGitHubAutoSync initializes .git, pushes local commits, pulls peer updates, and merges non-conflicting divergence', async () => {
  const fx = createTempRepoFixture();
  try {
    fs.writeFileSync(path.join(fx.workspaceDir, 'README.md'), 'SYSTEM 2810 init\n', 'utf8');
    fs.writeFileSync(path.join(fx.workspaceDir, 'local.txt'), 'line 1\n', 'utf8');

    const syncer = new BastillaGitHubAutoSync({
      cwd: fx.workspaceDir,
      remoteUrlOverride: fx.bareDir,
      repositoryOverride: 'u6930438163-code/2809',
      branchOverride: 'system-2810',
      tokenOverride: 'test-token-value',
      persistPreferences: false,
    });

    const first = await syncer.runNow();
    assert.equal(first.lastStatus, 'SYNCED');
    assert.ok(first.headSha);
    assert.equal(first.headSha, first.remoteSha);
    assert.equal(first.lastPushedCommits, 1);

    // Clone peer and push a remote-only commit -> fast-forward pull in workspace
    runGit(fx.root, ['clone', '-b', 'system-2810', fx.bareDir, fx.peerDir]);
    runGit(fx.peerDir, ['config', 'user.name', 'Peer']);
    runGit(fx.peerDir, ['config', 'user.email', 'peer@example.com']);
    fs.writeFileSync(path.join(fx.peerDir, 'remote.txt'), 'from remote\n', 'utf8');
    runGit(fx.peerDir, ['add', 'remote.txt']);
    runGit(fx.peerDir, ['commit', '-m', 'remote change']);
    runGit(fx.peerDir, ['push', 'origin', 'system-2810']);

    const second = await syncer.runNow();
    assert.equal(second.lastStatus, 'SYNCED');
    assert.equal(second.lastPulledCommits, 1);
    assert.equal(fs.readFileSync(path.join(fx.workspaceDir, 'remote.txt'), 'utf8'), 'from remote\n');

    // Diverged non-conflicting commits on both sides -> 3-way merge + push back
    fs.writeFileSync(path.join(fx.peerDir, 'peer_two.txt'), 'peer two\n', 'utf8');
    runGit(fx.peerDir, ['add', 'peer_two.txt']);
    runGit(fx.peerDir, ['commit', '-m', 'peer diverged']);
    runGit(fx.peerDir, ['push', 'origin', 'system-2810']);

    fs.writeFileSync(path.join(fx.workspaceDir, 'local.txt'), 'line 1\nline 2 local\n', 'utf8');

    const third = await syncer.runNow();
    assert.equal(third.lastStatus, 'SYNCED');
    assert.ok(third.lastPulledCommits >= 1);
    assert.ok(third.lastPushedCommits >= 1);
    assert.equal(fs.readFileSync(path.join(fx.workspaceDir, 'peer_two.txt'), 'utf8'), 'peer two\n');

    runGit(fx.peerDir, ['pull', 'origin', 'system-2810']);
    assert.equal(fs.readFileSync(path.join(fx.peerDir, 'local.txt'), 'utf8'), 'line 1\nline 2 local\n');
  } finally {
    fx.cleanup();
  }
});

test('BastillaGitHubAutoSync aborts cleanly on merge conflicts, applies backoff on error, and recovers', async () => {
  const fx = createTempRepoFixture();
  try {
    fs.writeFileSync(path.join(fx.workspaceDir, 'shared.txt'), 'base line\n', 'utf8');
    const syncer = new BastillaGitHubAutoSync({
      cwd: fx.workspaceDir,
      remoteUrlOverride: fx.bareDir,
      repositoryOverride: 'u6930438163-code/2809',
      branchOverride: 'system-2810',
      tokenOverride: 'test-token-value',
      persistPreferences: false,
    });
    assert.equal((await syncer.runNow()).lastStatus, 'SYNCED');

    // Secret detection blocks commit cleanly and increments failure counter
    fs.writeFileSync(path.join(fx.workspaceDir, 'leak.ts'), `const t = "${'ghp_' + 'z'.repeat(24)}";\n`, 'utf8');
    const blocked = await syncer.runNow();
    assert.equal(blocked.lastStatus, 'ERROR');
    assert.equal(blocked.consecutiveFailures, 1);
    assert.ok(blocked.nextRetryAt);
    assert.match(blocked.lastDetail || '', /sekret/i);
    fs.unlinkSync(path.join(fx.workspaceDir, 'leak.ts'));

    // Recovery resets failure counter and backoff
    const recovered = await syncer.runNow();
    assert.equal(recovered.lastStatus, 'SYNCED');
    assert.equal(recovered.consecutiveFailures, 0);
    assert.equal(recovered.nextRetryAt, null);

    // Webhook handler triggers sync only for matching branch
    const ignored = await syncer.handleWebhookPush('push', 'refs/heads/other');
    assert.equal(ignored.triggered, false);
    const triggered = await syncer.handleWebhookPush('push', 'refs/heads/system-2810');
    assert.equal(triggered.triggered, true);

    // Conflict divergence aborts merge without leaving MERGE_HEAD
    runGit(fx.root, ['clone', '-b', 'system-2810', fx.bareDir, fx.peerDir]);
    runGit(fx.peerDir, ['config', 'user.name', 'Peer']);
    runGit(fx.peerDir, ['config', 'user.email', 'peer@example.com']);
    fs.writeFileSync(path.join(fx.peerDir, 'shared.txt'), 'remote change\n', 'utf8');
    runGit(fx.peerDir, ['add', 'shared.txt']);
    runGit(fx.peerDir, ['commit', '-m', 'remote conflict']);
    runGit(fx.peerDir, ['push', 'origin', 'system-2810']);

    fs.writeFileSync(path.join(fx.workspaceDir, 'shared.txt'), 'local change\n', 'utf8');
    const conflict = await syncer.runNow();
    assert.equal(conflict.lastStatus, 'CONFLICT_DIVERGED');
    assert.equal(fs.existsSync(path.join(fx.workspaceDir, '.git', 'MERGE_HEAD')), false);
    assert.equal(conflict.conflicts.length, 1);
    assert.equal(conflict.conflicts[0].filePath, 'shared.txt');
    assert.equal(fs.existsSync(path.join(fx.workspaceDir, conflict.conflicts[0].localSnapshotPath)), true);
    assert.equal(fs.existsSync(path.join(fx.workspaceDir, conflict.conflicts[0].remoteSnapshotPath)), true);
    assert.equal(fs.readFileSync(path.join(fx.workspaceDir, 'shared.txt'), 'utf8'), 'local change\n');
  } finally {
    fx.cleanup();
  }
});

test('auto-sync commits only safe files from an untracked directory', async () => {
  const fx = createTempRepoFixture();
  try {
    const nestedDir = path.join(fx.workspaceDir, 'nested');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.writeFileSync(path.join(nestedDir, 'safe.ts'), 'export const ready = true;\n', 'utf8');
    fs.writeFileSync(path.join(nestedDir, 'certificate.key'), 'private-key-material\n', 'utf8');

    const syncer = new BastillaGitHubAutoSync({
      cwd: fx.workspaceDir,
      remoteUrlOverride: fx.bareDir,
      repositoryOverride: 'u6930438163-code/2809',
      branchOverride: 'system-2810',
      tokenOverride: 'test-token-value',
      persistPreferences: false,
      watchWorkspace: false,
    });
    const result = await syncer.runNow();

    assert.equal(result.lastStatus, 'SYNCED', result.lastDetail || '');
    assert.equal(runGit(fx.bareDir, ['show', 'system-2810:nested/safe.ts']), 'export const ready = true;');
    assert.equal(
      runGit(fx.bareDir, ['ls-tree', '-r', '--name-only', 'system-2810', 'nested/certificate.key']),
      ''
    );
  } finally {
    fx.cleanup();
  }
});

test('overlapping sync requests and workspace notifications trigger a follow-up sync', async () => {
  const fx = createTempRepoFixture();
  const syncer = new BastillaGitHubAutoSync({
    cwd: fx.workspaceDir,
    remoteUrlOverride: fx.bareDir,
    repositoryOverride: 'u6930438163-code/2809',
    branchOverride: 'system-2810',
    tokenOverride: 'test-token-value',
    persistPreferences: false,
    debounceMs: 250,
    watchWorkspace: false,
  });
  try {
    const firstRun = syncer.runNow();
    const overlappingRun = syncer.runNow();
    const [firstStatus, overlappingStatus] = await Promise.all([firstRun, overlappingRun]);
    assert.equal(firstStatus.ticksCompleted, 2);
    assert.equal(overlappingStatus.ticksCompleted, 2);

    syncer.start(5_000);
    syncer.notifyWorkspaceChange('workspace-change-during-sync');
    const deadline = Date.now() + 10_000;
    while (syncer.getStatus().ticksCompleted < 4 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const finalStatus = syncer.getStatus();
    assert.ok(finalStatus.ticksCompleted >= 4);
    assert.deepEqual(finalStatus.pendingChanges, []);
  } finally {
    syncer.stop();
    fx.cleanup();
  }
});

test('BastillaGitHubAutoSync recovers cleanly after container restart strips .git (no orphan divergence, preserves local edits & restores missing remote files)', async () => {
  const fx = createTempRepoFixture();
  try {
    // Initial push to remote
    fs.writeFileSync(path.join(fx.workspaceDir, 'existing.txt'), 'v1\n', 'utf8');
    fs.writeFileSync(path.join(fx.workspaceDir, 'remote_keep.txt'), 'keep me\n', 'utf8');
    const initial = new BastillaGitHubAutoSync({
      cwd: fx.workspaceDir,
      remoteUrlOverride: fx.bareDir,
      repositoryOverride: 'u6930438163-code/2809',
      branchOverride: 'system-2810',
      tokenOverride: 'test-token-value',
      persistPreferences: false,
      watchWorkspace: false,
    });
    const first = await initial.runNow();
    assert.equal(first.lastStatus, 'SYNCED');
    assert.equal(first.shaVerified, true);
    assert.equal(first.debounceMs, 1000);
    assert.equal(first.intervalMs, 5000);

    // Simulate AI Studio container restart: .git directory stripped, local file edited & new file added, remote_keep.txt missing
    fs.rmSync(path.join(fx.workspaceDir, '.git'), { recursive: true, force: true });
    fs.unlinkSync(path.join(fx.workspaceDir, 'remote_keep.txt'));
    fs.writeFileSync(path.join(fx.workspaceDir, 'existing.txt'), 'v2 local newer\n', 'utf8');
    fs.writeFileSync(path.join(fx.workspaceDir, 'ars360_new.py'), 'print("ok")\n', 'utf8');

    const restarted = new BastillaGitHubAutoSync({
      cwd: fx.workspaceDir,
      remoteUrlOverride: fx.bareDir,
      repositoryOverride: 'u6930438163-code/2809',
      branchOverride: 'system-2810',
      tokenOverride: 'test-token-value',
      persistPreferences: false,
      watchWorkspace: false,
    });
    const afterRestart = await restarted.runNow();
    assert.equal(afterRestart.lastStatus, 'SYNCED');
    assert.equal(afterRestart.shaVerified, true);
    assert.equal(afterRestart.headSha, afterRestart.remoteSha);
    assert.equal(fs.readFileSync(path.join(fx.workspaceDir, 'existing.txt'), 'utf8'), 'v2 local newer\n');
    assert.equal(fs.readFileSync(path.join(fx.workspaceDir, 'remote_keep.txt'), 'utf8'), 'keep me\n');
    assert.equal(fs.existsSync(path.join(fx.workspaceDir, 'ars360_new.py')), true);
  } finally {
    fx.cleanup();
  }
});

test('2810 migrates to main preserving local edits and the legacy branch', async () => {
  const fx = createTempRepoFixture();
  try {
    const options = { cwd:fx.workspaceDir, remoteUrlOverride:fx.bareDir,
      repositoryOverride:'u6930438163-code/2809', tokenOverride:'test-token-value', persistPreferences:false };
    const file = path.join(fx.workspaceDir,'migration.txt');
    fs.writeFileSync(file,'initial');
    const old = await new BastillaGitHubAutoSync({...options,branchOverride:'system-2810'}).runNow();
    assert.equal(old.lastStatus,'SYNCED');
    runGit(fx.bareDir,['branch','main','system-2810']);
    fs.writeFileSync(file,'preserved');
    const result = await new BastillaGitHubAutoSync({...options,branchOverride:'main'}).runNow();
    assert.equal(result.lastStatus,'SYNCED');
    assert.equal(runGit(fx.bareDir,['show','main:migration.txt']),'preserved');
    assert.equal(runGit(fx.bareDir,['show','system-2810:migration.txt']),'initial');
    assert.equal(runGit(fx.workspaceDir,['branch','--show-current']),'main');
  } finally { fx.cleanup(); }
});

test('operator credentials are protected in sync and Git subprocesses', () => {
  const keys = ['OPERATOR_TOKEN', 'OPERATOR_SETUP_KEY'];
  const original = keys.map(k => process.env[k]);
  try {
    const fake = crypto.randomBytes(32).toString('hex');
    for (const key of keys) {
      process.env[key] = fake;
      assert.ok(containsSecretPatterns('config=' + fake, loadServerConfig()));
      assert.equal(buildGitAuthEnv(process.env, '/tmp/test.git', '')[key], undefined);
      delete process.env[key];
    }
  } finally {
    keys.forEach((key,i) => {
      if (original[i] === undefined) delete process.env[key];
      else process.env[key] = original[i];
    });
  }
});

test('0D blocks an obsolete workspace removing the supervisor, preserving both versions', async () => {
  const fx = createTempRepoFixture();
  try {
    const sync = new BastillaGitHubAutoSync({cwd:fx.workspaceDir,remoteUrlOverride:fx.bareDir,
      branchOverride:'main',tokenOverride:'fixture',persistPreferences:false});
    const file=path.join(fx.workspaceDir,'server.ts');
    fs.writeFileSync(file,'background.start()');
    assert.equal((await sync.runNow()).lastStatus,'SYNCED');
    fs.writeFileSync(file,'legacy');
    assert.equal((await sync.runNow()).lastStatus,'CONFLICT_DIVERGED');
    assert.equal(fs.readFileSync(file,'utf8'),'legacy');
    assert.equal(runGit(fx.bareDir,['show','main:server.ts']),'background.start()');
    fs.writeFileSync(file,'background.start(); // updated');
    assert.equal((await sync.runNow()).lastStatus,'SYNCED');
    sync.stop();
  } finally {fx.cleanup();}
});

test('BastillaGitHubAutoSync pulls newer remote main commits automatically even without GITHUB_TOKEN', async () => {
  const fx = createTempRepoFixture();
  const prevAutoSync = process.env.GITHUB_AUTO_SYNC;
  const prevToken = process.env.GITHUB_TOKEN;
  delete process.env.GITHUB_AUTO_SYNC;
  delete process.env.GITHUB_TOKEN;
  try {
    runGit(fx.root, ['clone', fx.bareDir, fx.peerDir]);
    runGit(fx.peerDir, ['checkout', '-b', 'main']);
    runGit(fx.peerDir, ['config', 'user.name', 'Peer']);
    runGit(fx.peerDir, ['config', 'user.email', 'peer@example.com']);
    fs.writeFileSync(path.join(fx.peerDir, 'base.txt'), 'v1\n', 'utf8');
    runGit(fx.peerDir, ['add', 'base.txt']);
    runGit(fx.peerDir, ['commit', '-m', 'init main']);
    runGit(fx.peerDir, ['push', '-u', 'origin', 'main']);

    // Workspace starts behind or fresh without tokenOverride (simulates unset GITHUB_TOKEN)
    runGit(fx.root, ['clone', '-b', 'main', fx.bareDir, fx.workspaceDir + '_init']);
    fs.rmSync(fx.workspaceDir, { recursive: true, force: true });
    fs.renameSync(fx.workspaceDir + '_init', fx.workspaceDir);

    // Peer pushes a newer commit on remote main
    fs.writeFileSync(path.join(fx.peerDir, 'captcha_feature.ts'), 'export const PIN = "2809";\n', 'utf8');
    runGit(fx.peerDir, ['add', 'captcha_feature.ts']);
    runGit(fx.peerDir, ['commit', '-m', 'remote feature']);
    runGit(fx.peerDir, ['push', 'origin', 'main']);
    const expectedRemoteSha = runGit(fx.peerDir, ['rev-parse', 'HEAD']);

    const syncNoToken = new BastillaGitHubAutoSync({
      cwd: fx.workspaceDir,
      remoteUrlOverride: fx.bareDir,
      repositoryOverride: 'u6930438163-code/2809',
      branchOverride: 'main',
      tokenOverride: '',
      persistPreferences: false,
      watchWorkspace: false,
    });

    assert.equal(syncNoToken.getStatus().enabled, true);
    const pulled = await syncNoToken.runNow();
    assert.equal(pulled.lastStatus, 'SYNCED');
    assert.equal(pulled.lastPulledCommits, 1);
    assert.equal(pulled.headSha, expectedRemoteSha);
    assert.equal(pulled.remoteSha, expectedRemoteSha);
    assert.equal(pulled.shaVerified, true);
    assert.equal(
      fs.readFileSync(path.join(fx.workspaceDir, 'captcha_feature.ts'), 'utf8'),
      'export const PIN = "2809";\n'
    );

    // Local edit without token merges cleanly with next peer commit and stays in SKIPPED_NO_TOKEN without force/losing edits
    fs.writeFileSync(path.join(fx.workspaceDir, 'local_note.txt'), 'local kept\n', 'utf8');
    const localAhead = await syncNoToken.runNow();
    assert.equal(localAhead.lastStatus, 'SKIPPED_NO_TOKEN');
    assert.notEqual(localAhead.headSha, expectedRemoteSha);
    assert.equal(fs.readFileSync(path.join(fx.workspaceDir, 'local_note.txt'), 'utf8'), 'local kept\n');
  } finally {
    if (prevAutoSync === undefined) delete process.env.GITHUB_AUTO_SYNC;
    else process.env.GITHUB_AUTO_SYNC = prevAutoSync;
    if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevToken;
    fx.cleanup();
  }
});

test('older snapshot cannot strip pdfmake from an integrated PDF Studio',async()=>{
  const fx=createTempRepoFixture();
  const sync=new BastillaGitHubAutoSync({cwd:fx.workspaceDir,remoteUrlOverride:fx.bareDir,
    branchOverride:'main',tokenOverride:'fixture',persistPreferences:false});
  try {
    const file=path.join(fx.workspaceDir,'package.json');
    const current='{"dependencies":{"pdfmake":"0.3.16"}}';
    fs.writeFileSync(file,current);
    assert.equal((await sync.runNow()).lastStatus,'SYNCED');
    fs.writeFileSync(file,'{}');
    assert.equal((await sync.runNow()).lastStatus,'CONFLICT_DIVERGED');
    assert.equal(runGit(fx.bareDir,['show','main:package.json']),current);
    assert.equal(fs.readFileSync(file,'utf8'),'{}');
  } finally {sync.stop();fx.cleanup()}
});

test('BastillaGitHubAutoSync deduplicates conflict snapshots across repeated retries on identical divergence', async () => {
  const fx = createTempRepoFixture();
  try {
    fs.writeFileSync(path.join(fx.workspaceDir, 'shared.txt'), 'line 1\n', 'utf8');
    const syncer = new BastillaGitHubAutoSync({
      cwd: fx.workspaceDir,
      remoteUrlOverride: fx.bareDir,
      repositoryOverride: 'u6930438163-code/2809',
      branchOverride: 'main',
      tokenOverride: 'test-token-value',
      persistPreferences: false,
      watchWorkspace: false,
    });
    assert.equal((await syncer.runNow()).lastStatus, 'SYNCED');

    runGit(fx.root, ['clone', '-b', 'main', fx.bareDir, fx.peerDir]);
    runGit(fx.peerDir, ['config', 'user.name', 'Peer']);
    runGit(fx.peerDir, ['config', 'user.email', 'peer@example.com']);
    fs.writeFileSync(path.join(fx.peerDir, 'shared.txt'), 'remote diverged line\n', 'utf8');
    runGit(fx.peerDir, ['add', 'shared.txt']);
    runGit(fx.peerDir, ['commit', '-m', 'remote diverge']);
    runGit(fx.peerDir, ['push', 'origin', 'main']);

    fs.writeFileSync(path.join(fx.workspaceDir, 'shared.txt'), 'local diverged line\n', 'utf8');
    const firstConflict = await syncer.runNow();
    assert.equal(firstConflict.lastStatus, 'CONFLICT_DIVERGED');
    assert.equal(firstConflict.conflicts.length, 1);
    const firstSnapPath = firstConflict.conflicts[0].localSnapshotPath;

    const conflictsRoot = path.join(fx.workspaceDir, 'data', 'sync-conflicts');
    const dirsAfterFirst = fs.readdirSync(conflictsRoot);
    assert.equal(dirsAfterFirst.length, 1);

    // Repeat runNow() on exact same unresolved conflict -> must reuse existing snapshot dir instead of spamming
    await new Promise((r) => setTimeout(r, 20));
    const secondConflict = await syncer.runNow();
    assert.equal(secondConflict.lastStatus, 'CONFLICT_DIVERGED');
    assert.equal(secondConflict.conflicts.length, 1);
    assert.equal(secondConflict.conflicts[0].localSnapshotPath, firstSnapPath);
    assert.equal(fs.readdirSync(conflictsRoot).length, 1);
  } finally {
    fx.cleanup();
  }
});

test('verifyContinuity protects bastilla_1 VM provisioning & MCP preflight markers and leaves index unstaged on abort', async () => {
  const fx = createTempRepoFixture();
  try {
    fs.mkdirSync(path.join(fx.workspaceDir, 'server'), { recursive: true });
    const aiFile = path.join(fx.workspaceDir, 'server', 'ai.ts');
    const mcpFile = path.join(fx.workspaceDir, 'server', 'mcp.ts');
    fs.writeFileSync(
      aiFile,
      'export function detectRequiredMcpPreflightCalls() {} export function executeDeterministicVesselCommand() {} const pdfHint = true;',
      'utf8'
    );
    fs.writeFileSync(mcpFile, 'export const tool = "vessel_vm_provision";', 'utf8');

    const syncer = new BastillaGitHubAutoSync({
      cwd: fx.workspaceDir,
      remoteUrlOverride: fx.bareDir,
      repositoryOverride: 'u6930438163-code/2809',
      branchOverride: 'main',
      tokenOverride: 'test-token-value',
      persistPreferences: false,
      watchWorkspace: false,
    });
    assert.equal((await syncer.runNow()).lastStatus, 'SYNCED');

    // Old snapshot strips detectRequiredMcpPreflightCalls -> blocked cleanly & index remains clean
    fs.writeFileSync(aiFile, 'export function legacyChat() {}', 'utf8');
    const blocked = await syncer.runNow();
    assert.equal(blocked.lastStatus, 'CONFLICT_DIVERGED');
    assert.equal(runGit(fx.workspaceDir, ['diff', '--cached', '--name-only']), '');
    assert.equal(fs.readFileSync(aiFile, 'utf8'), 'export function legacyChat() {}');

    // Restoring markers allows bidirectional sync to succeed again
    fs.writeFileSync(
      aiFile,
      'export function detectRequiredMcpPreflightCalls() {} export function executeDeterministicVesselCommand() {} const pdfHint = true; // v2',
      'utf8'
    );
    const recovered = await syncer.runNow();
    assert.equal(recovered.lastStatus, 'SYNCED');
  } finally {
    fx.cleanup();
  }
});

test('BastillaGitHubAutoSync eliminates empty/no-op commits and enforces 5s polling with backoff', async () => {
  const fx = createTempRepoFixture();
  try {
    fs.writeFileSync(path.join(fx.workspaceDir, 'alpha.txt'), 'hello\n', 'utf8');
    const syncer = new BastillaGitHubAutoSync({
      cwd: fx.workspaceDir,
      remoteUrlOverride: fx.bareDir,
      repositoryOverride: 'u6930438163-code/2809',
      branchOverride: 'main',
      tokenOverride: 'test-token-value',
      persistPreferences: false,
      watchWorkspace: false,
    });
    const first = await syncer.runNow();
    assert.equal(first.lastStatus, 'SYNCED');
    assert.equal(first.intervalMs, 5000);

    // Repeating runNow without actual file diffs creates zero new commits
    const second = await syncer.runNow();
    assert.equal(second.lastStatus, 'SYNCED');
    assert.equal(second.lastPushedCommits, 0);
    assert.equal(second.headSha, first.headSha);

    // Simulate file permission / timestamp noise with identical content -> still zero commits
    const nowSec = Math.floor(Date.now() / 1000) + 10;
    fs.utimesSync(path.join(fx.workspaceDir, 'alpha.txt'), nowSec, nowSec);
    const third = await syncer.runNow();
    assert.equal(third.lastStatus, 'SYNCED');
    assert.equal(third.lastPushedCommits, 0);
    assert.equal(third.headSha, first.headSha);
  } finally {
    fx.cleanup();
  }
});




test('auto-sync protects distribution source against stale snapshot deletion', async()=>{
  const fx=createTempRepoFixture();
  try {
    fs.mkdirSync(path.join(fx.workspaceDir,'distro/bastilla-os'),{recursive:true});
    const file=path.join(fx.workspaceDir,'distro/bastilla-os/build.sh');fs.writeFileSync(file,'#!/bin/sh\necho safe\n');
    const syncer=new BastillaGitHubAutoSync({cwd:fx.workspaceDir,remoteUrlOverride:fx.bareDir,repositoryOverride:'u6930438163-code/2809',branchOverride:'system-2810',tokenOverride:'test-token-value',persistPreferences:false});
    const first=await syncer.runNow(); assert.equal(first.lastStatus,'SYNCED');
    fs.unlinkSync(file);
    const second=await syncer.runNow(); assert.notEqual(second.lastStatus,'SYNCED');
    const remote=runGit(fx.bareDir,['show','system-2810:distro/bastilla-os/build.sh']);assert.match(remote,/echo safe/);
  } finally {fx.cleanup()}
});

test('unknown AI Studio snapshot cannot revert newer remote content or republish local-only old files',async()=>{
  const fx=createTempRepoFixture();
  try{
    runGit(fx.root,['clone',fx.bareDir,fx.peerDir]);
    runGit(fx.peerDir,['config','user.name','Peer']);
    runGit(fx.peerDir,['config','user.email','peer@example.test']);
    fs.writeFileSync(path.join(fx.peerDir,'server.ts'),'new Gmail diagnostic\n');
    fs.writeFileSync(path.join(fx.peerDir,'remote-add.txt'),'new remote file\n');
    runGit(fx.peerDir,['add','.']);runGit(fx.peerDir,['commit','-m','actual latest backend']);runGit(fx.peerDir,['push','origin','system-2810']);
    const upstream=runGit(fx.peerDir,['rev-parse','HEAD']);
    fs.writeFileSync(path.join(fx.workspaceDir,'server.ts'),'old preview source\n');
    fs.writeFileSync(path.join(fx.workspaceDir,'local-only.txt'),'unbased local content\n');
    const syncer=new BastillaGitHubAutoSync({cwd:fx.workspaceDir,remoteUrlOverride:fx.bareDir,repositoryOverride:'u6930438163-code/2809',branchOverride:'system-2810',tokenOverride:'test-token-value',persistPreferences:false,watchWorkspace:false});
    const result=await syncer.runNow();
    assert.equal(result.lastStatus,'SYNCED',result.lastDetail||'');
    assert.equal(runGit(fx.bareDir,['rev-parse','system-2810']),upstream);
    assert.equal(fs.readFileSync(path.join(fx.workspaceDir,'server.ts'),'utf8'),'new Gmail diagnostic\n');
    assert.equal(fs.readFileSync(path.join(fx.workspaceDir,'remote-add.txt'),'utf8'),'new remote file\n');
    assert.equal(fs.existsSync(path.join(fx.workspaceDir,'local-only.txt')),false);
    const dir=fs.readdirSync(path.join(fx.workspaceDir,'data')).find(x=>x.startsWith('sync-bootstrap-'))!;
    assert.equal(fs.readFileSync(path.join(fx.workspaceDir,'data',dir,'server.ts'),'utf8'),'old preview source\n');
    assert.equal(fs.readFileSync(path.join(fx.workspaceDir,'data',dir,'local-only.txt'),'utf8'),'unbased local content\n');
    const again=await syncer.runNow();
    assert.equal(again.lastStatus,'SYNCED');assert.equal(again.lastPushedCommits,0);
    assert.equal(runGit(fx.bareDir,['rev-parse','system-2810']),upstream);
  }finally{fx.cleanup();}
});

test('verified base survives git metadata loss while remote advances; merge non-conflicting edits without revert',async()=>{
  const fx=createTempRepoFixture();
  try{
    const options={cwd:fx.workspaceDir,remoteUrlOverride:fx.bareDir,repositoryOverride:'u6930438163-code/2809',branchOverride:'system-2810',tokenOverride:'test-token-value',persistPreferences:false,watchWorkspace:false};
    fs.writeFileSync(path.join(fx.workspaceDir,'remote.ts'),'old\n');
    fs.writeFileSync(path.join(fx.workspaceDir,'local.ts'),'before\n');
    const init=await new BastillaGitHubAutoSync(options).runNow();assert.equal(init.lastStatus,'SYNCED');
    runGit(fx.root,['clone',fx.bareDir,fx.peerDir]);
    runGit(fx.peerDir,['config','user.name','Peer']);runGit(fx.peerDir,['config','user.email','peer@example.test']);
    fs.writeFileSync(path.join(fx.peerDir,'remote.ts'),'new\n');runGit(fx.peerDir,['add','remote.ts']);runGit(fx.peerDir,['commit','-m','remote fix']);runGit(fx.peerDir,['push']);
    fs.rmSync(path.join(fx.workspaceDir,'.git'),{recursive:true,force:true});
    fs.writeFileSync(path.join(fx.workspaceDir,'local.ts'),'local valid edit\n');
    const result=await new BastillaGitHubAutoSync(options).runNow();
    assert.equal(result.lastStatus,'SYNCED',result.lastDetail||'');
    assert.equal(runGit(fx.bareDir,['show','system-2810:remote.ts']),'new');
    assert.equal(runGit(fx.bareDir,['show','system-2810:local.ts']),'local valid edit');
  }finally{fx.cleanup();}
});

test('auto-sync blocks stale snapshot removal of the ARS28 chat and relay capacity integration', async () => {
  const fx = createTempRepoFixture();
  try {
    fs.mkdirSync(path.join(fx.workspaceDir, 'ars28'), { recursive: true });
    fs.mkdirSync(path.join(fx.workspaceDir, 'server'), { recursive: true });
    fs.mkdirSync(path.join(fx.workspaceDir, 'worker'), { recursive: true });
    const engine = path.join(fx.workspaceDir, 'ars28', 'engine.ts');
    fs.writeFileSync(engine, 'export const engine="ARS28";\n');
    fs.writeFileSync(path.join(fx.workspaceDir, 'server', 'ai.ts'), 'explicitArs28Question ars28Intent selfReflectionHint\n');
    fs.writeFileSync(path.join(fx.workspaceDir, 'worker', 'durableObject.ts'), 'RETAINED_HISTORY_LIMIT retryAt capacity\n');
    const syncer = new BastillaGitHubAutoSync({
      cwd: fx.workspaceDir,
      remoteUrlOverride: fx.bareDir,
      repositoryOverride: 'u6930438163-code/2809',
      branchOverride: 'system-2810',
      tokenOverride: 'test-token-value',
      persistPreferences: false,
      watchWorkspace: false,
    });
    assert.equal((await syncer.runNow()).lastStatus, 'SYNCED');
    const before = runGit(fx.bareDir, ['rev-parse', 'system-2810']);
    // Stale content may remain on disk for recovery but must not be published.
    fs.writeFileSync(path.join(fx.workspaceDir, 'server', 'ai.ts'), 'old chat\n');
    assert.notEqual((await syncer.runNow()).lastStatus, 'SYNCED');
    assert.equal(runGit(fx.bareDir, ['rev-parse', 'system-2810']), before);
    fs.writeFileSync(path.join(fx.workspaceDir, 'server', 'ai.ts'), 'explicitArs28Question ars28Intent selfReflectionHint\n');
    fs.unlinkSync(engine);
    assert.notEqual((await syncer.runNow()).lastStatus, 'SYNCED');
    assert.equal(runGit(fx.bareDir, ['rev-parse', 'system-2810']), before);
  } finally {
    fx.cleanup();
  }
});

test('runBidirectionalReverseSelfTest cleans up ephemeral test branch correctly without malformed URL encoding', async (t) => {
  const fx = createTempRepoFixture();
  const originalFetch = globalThis.fetch;
  const deletedUrls: string[] = [];
  try {
    const syncer = new BastillaGitHubAutoSync({
      cwd: fx.workspaceDir,
      remoteUrlOverride: fx.bareDir,
      repositoryOverride: 'u6930438163-code/2809',
      branchOverride: 'system-2810',
      tokenOverride: 'test-token-value',
      persistPreferences: false,
      watchWorkspace: false,
    });

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/git/ref/heads/system-2810')) {
        return new Response(JSON.stringify({ object: { sha: '1111222233334444555566667777888899990000' } }), { status: 200 });
      }
      if (url.includes('/git/refs') && init?.method === 'POST') {
        return new Response(JSON.stringify({ ref: 'refs/heads/test/reverse-sync-mock' }), { status: 201 });
      }
      if (url.includes('/contents/reverse_sync_test_') && init?.method === 'PUT') {
        return new Response(JSON.stringify({ commit: { sha: '2222333344445555666677778888999900001111' } }), { status: 201 });
      }
      if (url.includes('/git/refs/heads/') && init?.method === 'DELETE') {
        deletedUrls.push(url);
        return new Response(null, { status: 204 });
      }
      return originalFetch(input, init);
    };

    const res = await syncer.runBidirectionalReverseSelfTest();
    assert.equal(deletedUrls.length, 1);
    assert.ok(deletedUrls[0].includes('/git/refs/heads/test/reverse-sync-2810-'));
    assert.equal(deletedUrls[0].includes('%2F'), false);
    assert.equal(res.cleanedUp, true);
  } finally {
    globalThis.fetch = originalFetch;
    fx.cleanup();
  }
});

