import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { BastillaMitekEngine } from './bastillaMitek.ts';
import {
  compareWorkspaceWithGitHub,
  computeGitBlobSha,
  isSafeSyncPath,
  writeGitHubFile,
} from './github.ts';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import {
  BastillaGitHubAutoSync,
  computeExponentialBackoffMs,
  verifyGitHubWebhookSignature,
} from './githubAutoSync.ts';
import { executeMitekGitHubTool, MITEK_GITHUB_TOOLS } from './mitekGitHubTools.ts';
import { MITEK_LLM_MODEL, mitekLlmService } from './mitekLlm.ts';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '4999', ...headers },
  });
}

describe('GitHub safe sync, auto-sync daemon & Bastilla Mitek function calling', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mitek-gh-test-'));

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks secrets, sqlite DBs, internal dirs, and traversal while allowing safe source files and .env.example', () => {
    assert.equal(isSafeSyncPath('server/github.ts'), true);
    assert.equal(isSafeSyncPath('src/App.tsx'), true);
    assert.equal(isSafeSyncPath('.env.example'), true);

    assert.equal(isSafeSyncPath('.env'), false);
    assert.equal(isSafeSyncPath('.env.local'), false);
    assert.equal(isSafeSyncPath('.env.production'), false);
    assert.equal(isSafeSyncPath('.dev.vars'), false);
    assert.equal(isSafeSyncPath('.dev.vars.local'), false);
    assert.equal(isSafeSyncPath('certs/server.pem'), false);
    assert.equal(isSafeSyncPath('keys/id_rsa'), false);
    assert.equal(isSafeSyncPath('data/bastilla-mitek.sqlite'), false);
    assert.equal(isSafeSyncPath('data/secret.json'), false);
    assert.equal(isSafeSyncPath('.aistudio/artifacts/shot.png'), false);
    assert.equal(isSafeSyncPath('node_modules/pkg/index.js'), false);
    assert.equal(isSafeSyncPath('dist/bundle.js'), false);
    assert.equal(isSafeSyncPath('.git/config'), false);
    assert.equal(isSafeSyncPath('../etc/passwd'), false);
    assert.equal(isSafeSyncPath('/abs/path.ts'), false);
    assert.equal(isSafeSyncPath('foo\\bar.ts'), false);
  });

  it('computes exact Git blob SHA-1 checksum', () => {
    const buf = Buffer.from('hello world\n', 'utf8');
    // Standard git hash-object for "hello world\n"
    assert.equal(computeGitBlobSha(buf), '3b18e512dba79e4c8300dd08aeb37f8e728b8dad');
  });

  it('blocks unsafe writeGitHubFile paths and detects expectedSha conflicts', async () => {
    const prevToken = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = 'ghp_testtoken1234567890';
    try {
      const blocked = await writeGitHubFile('.env', 'SECRET=1', 'nope', undefined, async () => {
        throw new Error('fetch should not be called for unsafe paths');
      });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.status, 'BLOCKED_UNSAFE_PATH');

      const conflict = await writeGitHubFile('README.md', 'new text', 'update', 'sha-expected-111', async (url) => {
        const s = String(url);
        if (s.includes('/contents/README.md')) {
          return jsonResponse({ type: 'file', sha: 'sha-remote-999' });
        }
        return jsonResponse({ message: 'unexpected' }, 500);
      });
      assert.equal(conflict.ok, false);
      assert.equal(conflict.status, 'CONFLICT_SHA_MISMATCH');
      assert.equal(conflict.remoteSha, 'sha-remote-999');

      const updated = await writeGitHubFile('README.md', 'new text', 'update', 'sha-remote-999', async (url, init) => {
        const method = (init?.method || 'GET').toUpperCase();
        if (method === 'GET') {
          return jsonResponse({ type: 'file', sha: 'sha-remote-999' });
        }
        return jsonResponse({
          content: { sha: 'sha-new-222' },
          commit: { sha: 'abcdef1234567890', html_url: 'https://github.com/u6930438163-code/2809/commit/abcdef1' },
        });
      });
      assert.equal(updated.ok, true);
      assert.equal(updated.status, 'UPDATED');
      assert.equal(updated.commitSha, 'abcdef1234567890');
    } finally {
      if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevToken;
    }
  });

  it('compares local workspace against remote GitHub tree using SHA-1 and ignores secrets', async () => {
    const ws = path.join(tmpDir, 'ws-diff');
    fs.mkdirSync(path.join(ws, 'data'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'same.txt'), 'identical\n');
    fs.writeFileSync(path.join(ws, 'mod.txt'), 'local-version\n');
    fs.writeFileSync(path.join(ws, 'only-local.txt'), 'local-only\n');
    fs.writeFileSync(path.join(ws, '.env'), 'TOP_SECRET=1\n');
    fs.writeFileSync(path.join(ws, 'data', 'db.sqlite'), 'binary');

    const sameSha = computeGitBlobSha(Buffer.from('identical\n'));
    const prevToken = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = 'ghp_testtoken1234567890';

    const mockFetch: typeof fetch = async (url) => {
      const s = String(url);
      if (s.endsWith('/user')) return jsonResponse({ login: 'u6930438163-code' });
      if (s.includes('/commits/')) return jsonResponse({ sha: '1111111111111111111111111111111111111111' });
      if (s.includes('/git/trees/')) {
        return jsonResponse({
          tree: [
            { path: 'same.txt', type: 'blob', sha: sameSha },
            { path: 'mod.txt', type: 'blob', sha: '0000000000000000000000000000000000000000' },
            { path: 'only-remote.txt', type: 'blob', sha: '2222222222222222222222222222222222222222' },
            { path: '.env', type: 'blob', sha: '3333333333333333333333333333333333333333' },
          ],
        });
      }
      return jsonResponse({
        full_name: 'u6930438163-code/2809',
        private: false,
        pushed_at: '2026-12-21T20:17:36Z',
        permissions: { admin: true, push: true, pull: true },
      });
    };

    try {
      const diff = await compareWorkspaceWithGitHub({ cwd: ws, request: mockFetch });
      assert.equal(diff.ok, true);
      assert.equal(diff.inSyncCount, 1);
      assert.deepEqual(diff.localModifiedFiles, ['mod.txt']);
      assert.deepEqual(diff.localOnlyFiles, ['only-local.txt']);
      assert.deepEqual(diff.remoteOnlyFiles, ['only-remote.txt']);
    } finally {
      if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevToken;
    }
  });

  it('runs BastillaGitHubAutoSync ticks, persists enable/disable in SQLite memory, and never crashes', async () => {
    const ws = path.join(tmpDir, 'ws-auto');
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(path.join(ws, 'a.ts'), 'export const a = 1;\n');
    const aSha = computeGitBlobSha(Buffer.from('export const a = 1;\n'));

    const engine = new BastillaMitekEngine(ws, 'auto-sync.sqlite');
    const prevToken = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = 'ghp_testtoken1234567890';

    const mockFetch: typeof fetch = async (url) => {
      const s = String(url);
      if (s.endsWith('/user')) return jsonResponse({ login: 'u6930438163-code' });
      if (s.includes('/commits/')) return jsonResponse({ sha: 'aaaaaaa111111111111111111111111111111111' });
      if (s.includes('/git/trees/')) {
        return jsonResponse({ tree: [{ path: 'a.ts', type: 'blob', sha: aSha }] });
      }
      return jsonResponse({
        full_name: 'u6930438163-code/2809',
        private: false,
        permissions: { admin: true, push: true, pull: true },
      });
    };

    try {
      const svc = new BastillaGitHubAutoSync({ engine, cwd: ws, request: mockFetch, intervalMs: 60_000 });
      const st1 = await svc.runNow();
      assert.equal(st1.lastStatus, 'API_SYNC_IN_SYNC');
      assert.equal(st1.ticksCompleted, 1);

      const stOff = svc.setEnabled(false);
      assert.equal(stOff.enabled, false);
      assert.equal(stOff.running, false);
      assert.equal(engine.getMemory('github.auto_sync.enabled')?.value, 'false');

      const stSkipped = await svc.runNow();
      assert.equal(stSkipped.lastStatus, 'SKIPPED_DISABLED');

      svc.stop();
      engine.close();
    } finally {
      if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevToken;
    }
  });

  it('registers all 13 GitHub tools and executes multi-round function calling in mitekLlmService', async () => {
    assert.equal(MITEK_GITHUB_TOOLS.length, 13);

    const commitRes = (await executeMitekGitHubTool(
      'github_list_commits',
      { limit: 2 },
      {
        request: async () =>
          jsonResponse([
            {
              sha: 'c92b6e145faa53223d0a0afa1b533ad38bb8f809',
              html_url: 'https://github.com/u6930438163-code/2809/commit/c92b6e14',
              commit: { message: 'Initial sync', author: { name: 'Mateusz', date: '2026-12-21T20:17:36Z' } },
            },
          ]),
      }
    )) as { ok: boolean; commits: Array<{ sha: string; message: string }> };
    assert.equal(commitRes.ok, true);
    assert.equal(commitRes.commits[0]?.sha, 'c92b6e14');

    const ws = path.join(tmpDir, 'ws-llm-tools');
    const engine = new BastillaMitekEngine(ws, 'llm-tools.sqlite');
    let callCount = 0;
    const fakeClient = {
      chat: async (params: { model: string; stream: boolean; tools?: unknown[]; messages: unknown[] }) => {
        callCount += 1;
        assert.equal(params.model, 'openai/gpt-oss-20b');
        assert.equal(params.stream, false);
        assert.ok(Array.isArray(params.tools) && params.tools.length === 13);
        if (callCount === 1) {
          return {
            model: 'openai/gpt-oss-20b',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant' as const,
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_gh_1',
                      type: 'function' as const,
                      function: {
                        name: 'github_list_commits',
                        arguments: JSON.stringify({ limit: 1 }),
                      },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          };
        }
        assert.ok(Array.isArray(params.messages) && params.messages.length >= 4);
        return {
          model: 'openai/gpt-oss-20b',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant' as const,
                content: 'Ostatni commit to c92b6e14: Initial sync.',
              },
              finish_reason: 'stop',
            },
          ],
        };
      },
    };

    const reply = await mitekLlmService.generateReply({
      text: 'Pokaż ostatni commit',
      target: 'chan_gpt_oss',
      history: [],
      diagnostics: engine.runDiagnostics(),
      memoryEntries: [],
      workerRunning: true,
      workerSucceeded: 1,
      daemonRunning: true,
      daemonCycles: 1,
      tools: MITEK_GITHUB_TOOLS,
      executeTool: async (name, args) => ({ ok: true, name, args, commits: commitRes.commits }),
      clientOverride: fakeClient,
    });

    assert.equal(callCount, 2);
    assert.equal(reply.modelId, MITEK_LLM_MODEL);
    assert.deepEqual(reply.toolsInvoked, ['github_list_commits']);
    assert.match(reply.reply, /c92b6e14/);
    engine.close();
  });

  it('executes real bidirectional Git sync (push, pull, non-conflicting merge, conflict preservation) and exponential backoff recovery', async () => {
    const git = (cwd: string, args: string[]) =>
      execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd, encoding: 'utf8' }).trim();

    const root = path.join(tmpDir, 'git-bidir');
    const bare = path.join(root, 'remote.git');
    const ws = path.join(root, 'workspace');
    const peer = path.join(root, 'peer');
    fs.mkdirSync(bare, { recursive: true });
    fs.mkdirSync(ws, { recursive: true });
    git(bare, ['init', '--bare', '-b', 'main']);

    git(ws, ['init', '-b', 'main']);
    git(ws, ['config', 'user.name', 'Test']);
    git(ws, ['config', 'user.email', 'test@localhost']);
    fs.writeFileSync(path.join(ws, 'app.ts'), 'export const v = 1;\n');
    git(ws, ['add', 'app.ts']);
    git(ws, ['commit', '-m', 'init']);
    git(ws, ['remote', 'add', 'origin', bare]);
    git(ws, ['push', '-u', 'origin', 'main']);

    git(root, ['clone', '-b', 'main', bare, peer]);
    git(peer, ['config', 'user.name', 'Peer']);
    git(peer, ['config', 'user.email', 'peer@localhost']);

    const dbDir = path.join(root, 'db');
    fs.mkdirSync(dbDir, { recursive: true });
    const engine = new BastillaMitekEngine(dbDir, 'bidir-sync.sqlite');
    const prevToken = process.env.GITHUB_TOKEN;
    process.env.GITHUB_TOKEN = 'ghp_' + 'a'.repeat(24);

    try {
      const svc = new BastillaGitHubAutoSync({
        engine,
        cwd: ws,
        remoteUrlOverride: bare,
        intervalMs: 60_000,
        baseBackoffMs: 250,
        maxBackoffMs: 2000,
        watchWorkspace: false,
      });

      // 1. Local modification (tests leading-space porcelain -z handling) -> AI Studio to GitHub push
      fs.writeFileSync(path.join(ws, 'app.ts'), 'export const v = 2;\n');
      const pushRes = await svc.runNow();
      assert.equal(pushRes.lastStatus, 'SYNCED');
      assert.equal(pushRes.consecutiveFailures, 0);
      git(peer, ['pull', 'origin', 'main']);
      assert.equal(fs.readFileSync(path.join(peer, 'app.ts'), 'utf8'), 'export const v = 2;\n');

      // 2. Remote commit -> GitHub to AI Studio pull
      fs.writeFileSync(path.join(peer, 'remote-change.ts'), 'export const remote = true;\n');
      git(peer, ['add', 'remote-change.ts']);
      git(peer, ['commit', '-m', 'remote add']);
      git(peer, ['push', 'origin', 'main']);

      const pullRes = await svc.runNow();
      assert.equal(pullRes.lastStatus, 'SYNCED');
      assert.equal(fs.readFileSync(path.join(ws, 'remote-change.ts'), 'utf8'), 'export const remote = true;\n');

      // 3. Conflict divergence preserves local changes cleanly without leaving MERGE_HEAD
      fs.writeFileSync(path.join(peer, 'app.ts'), 'export const v = 99;\n');
      git(peer, ['add', 'app.ts']);
      git(peer, ['commit', '-m', 'remote conflict']);
      git(peer, ['push', 'origin', 'main']);

      fs.writeFileSync(path.join(ws, 'app.ts'), 'export const v = 42;\n');
      const conflictRes = await svc.runNow();
      assert.equal(conflictRes.lastStatus, 'CONFLICT_DIVERGED');
      assert.equal(conflictRes.consecutiveFailures, 1);
      assert.ok(conflictRes.nextRetryAt);
      assert.equal(fs.existsSync(path.join(ws, '.git', 'MERGE_HEAD')), false);
      assert.equal(fs.readFileSync(path.join(ws, 'app.ts'), 'utf8'), 'export const v = 42;\n');

      // 4. Connection loss & exponential backoff + automatic recovery
      assert.equal(computeExponentialBackoffMs(1, 5000, 300000), 5000);
      assert.equal(computeExponentialBackoffMs(2, 5000, 300000), 10000);
      assert.equal(computeExponentialBackoffMs(3, 5000, 300000), 20000);

      const brokenSvc = new BastillaGitHubAutoSync({
        engine,
        cwd: ws,
        remoteUrlOverride: path.join(root, 'missing-remote.git'),
        intervalMs: 60_000,
        baseBackoffMs: 500,
        maxBackoffMs: 4000,
        watchWorkspace: false,
      });
      const err1 = await brokenSvc.runNow();
      assert.equal(err1.lastStatus, 'ERROR');
      assert.equal(err1.consecutiveFailures, 1);
      const err2 = await brokenSvc.runNow();
      assert.equal(err2.consecutiveFailures, 2);
      assert.ok(err2.nextRetryAt);

      // Verify HMAC-SHA256 webhook signature validation & ping handling
      const body = JSON.stringify({ ref: 'refs/heads/main' });
      const secret = 'test-webhook-secret-2809';
      const validSig = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
      assert.equal(verifyGitHubWebhookSignature(body, validSig, secret), true);
      assert.equal(verifyGitHubWebhookSignature(body, 'sha256=deadbeef', secret), false);
      const pingRes = await svc.handleWebhookPush('ping', undefined);
      assert.equal(pingRes.accepted, true);
      assert.equal(pingRes.triggered, false);

      svc.stop();
      brokenSvc.stop();
      engine.close();
    } finally {
      if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
      else process.env.GITHUB_TOKEN = prevToken;
    }
  });
});
