import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getPlusCodexStatus, runPlusCodexLocalReview, type PlusCodexInvocation, type PlusCodexRunner } from './plusCodex';

// A fake executable is never run; injected runners allow testing the exact
// arguments and output handling without using an OpenAI account or API credits.
async function fixture(t: { after: (f: () => Promise<void>) => void }) {
  const root = await mkdtemp(join(tmpdir(), 'bastilla-codex-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = join(root, 'private');
  const binary = join(root, 'codex');
  await mkdir(home, { mode: 0o700 });
  await writeFile(binary, 'not executed', { mode: 0o700 });
  const env = { PLUS_CODEX_LOCAL_ENABLED: 'true', PLUS_CODEX_HOME: home,
    PLUS_CODEX_BIN: binary, GEMINI_API_KEY: 'never-forward-me-1', OPENAI_API_KEY: 'never-forward-me-2',
    CODEX_ACCESS_TOKEN: 'never-forward-me-3', HTTP_PROXY: 'never-forward-me-4' };
  return { root, home, binary, env };
}
const loggedIn: PlusCodexRunner = async () => ({ exitCode: 0, stdout: '', stderr: 'Logged in using ChatGPT\n' });

test('Plus Codex status is disabled by default without spawning a process', async () => {
  const state = await getPlusCodexStatus({}, async () => { throw Error('unexpected'); });
  assert.equal(state.enabled, false);
  assert.equal(state.readyForLocalReview, false);
  assert.equal(state.code, 'CODEX_LOCAL_DISABLED');
  assert.equal(state.remoteExecution, false);
});

test('Plus Codex status requires dedicated local config, and rejects unsafe auth directories', async t => {
  if (process.platform !== 'linux' || !process.getuid || process.getuid() === 0) return t.skip('private non-root Linux only');
  assert.equal((await getPlusCodexStatus({ PLUS_CODEX_LOCAL_ENABLED: 'true' })).code, 'CODEX_LOCAL_CONFIG_REQUIRED');
  const { root, home, env } = await fixture(t);
  await chmod(home, 0o755);
  assert.equal((await getPlusCodexStatus(env, loggedIn)).code, 'CODEX_CONFIG_UNSAFE');
  await chmod(home, 0o700);
  const link = join(root, 'home-link'); await symlink(home, link, 'dir');
  assert.equal((await getPlusCodexStatus({ ...env, PLUS_CODEX_HOME: link }, loggedIn)).code, 'CODEX_CONFIG_UNSAFE');
  await chmod(env.PLUS_CODEX_BIN, 0o777);
  assert.equal((await getPlusCodexStatus(env, loggedIn)).code, 'CODEX_CONFIG_UNSAFE');
});

test('Plus Codex invokes only fixed login status with sanitized environment and reports verified auth method, not model availability', async t => {
  if (process.platform !== 'linux' || !process.getuid || process.getuid() === 0) return t.skip('private non-root Linux only');
  const { home, binary, env } = await fixture(t);
  const state = await getPlusCodexStatus(env, async invocation => {
    assert.deepEqual(invocation.args, ['login', 'status']);
    assert.equal(invocation.executable, binary);
    assert.equal(invocation.cwd, home);
    assert.deepEqual(Object.keys(invocation.env).sort(), ['CODEX_HOME', 'HOME', 'LANG', 'LC_ALL', 'PATH', 'TERM']);
    assert.equal(invocation.input, undefined);
    return { exitCode: 0, stdout: '', stderr: 'Logged in using ChatGPT\nprivate.example@example.com' };
  });
  assert.equal(state.code, 'CODEX_CHATGPT_AUTH_REPORTED');
  assert.equal(state.auth, 'chatgpt');
  assert.equal(state.readyForLocalReview, true);
  assert.equal(state.inferenceVerified, false);
  assert.equal(state.remoteExecution, false);
  assert.equal(JSON.stringify(state).includes('private.example'), false);
});

test('Plus Codex fails closed for stored API key, workload identity, unknown output and failed login checks', async t => {
  if (process.platform !== 'linux' || !process.getuid || process.getuid() === 0) return t.skip('private non-root Linux only');
  const { env } = await fixture(t);
  for (const [exitCode, stderr, expected] of [
    [0, 'API key configured - sk-secretmasked', 'CODEX_AUTH_MODE_UNSUPPORTED'],
    [0, 'Logged in using workload identity', 'CODEX_AUTH_MODE_UNSUPPORTED'],
    [0, 'Logged in using ChatGPT\nEffective authentication: API key', 'CODEX_AUTH_MODE_UNSUPPORTED'],
    [1, 'Not logged in', 'CODEX_CHATGPT_LOGIN_REQUIRED'],
    [0, 'Unexpected answer', 'CODEX_LOGIN_CHECK_FAILED'],
    [1, 'Logged in using ChatGPT', 'CODEX_LOGIN_CHECK_FAILED'],
  ] as const) {
    const state = await getPlusCodexStatus(env, async () => ({ exitCode, stdout: '', stderr }));
    assert.equal(state.code, expected);
    assert.equal(state.readyForLocalReview, false);
    assert.equal(JSON.stringify(state).includes('sk-secretmasked'), false);
  }
  assert.equal((await getPlusCodexStatus(env, async () => { throw Error('secret error'); })).code, 'CODEX_LOGIN_CHECK_FAILED');
});

test('Plus Codex review refuses automated or unconfirmed calls, and bounds input', async () => {
  const noRunner: PlusCodexRunner = async () => { throw new Error('must not run'); };
  assert.equal((await runPlusCodexLocalReview('review this', {}, noRunner)).code, 'CODEX_LOCAL_OPERATOR_REQUIRED');
  assert.equal((await runPlusCodexLocalReview('review this', {}, undefined, {interactive: true, operatorConfirmed: true})).code, 'CODEX_LOCAL_OPERATOR_REQUIRED');
  assert.equal((await runPlusCodexLocalReview('review this', {}, noRunner, { interactive: true, operatorConfirmed: false })).code, 'CODEX_LOCAL_OPERATOR_REQUIRED');
  assert.equal((await runPlusCodexLocalReview('a'.repeat(12_001), {}, noRunner, { interactive: true, operatorConfirmed: true })).code, 'CODEX_INVALID_PROMPT');
});

test('Plus Codex manual review sends bounded text only and never retries a failed CLI with weaker security', async t => {
  if (process.platform !== 'linux' || !process.getuid || process.getuid() === 0) return t.skip('private non-root Linux only');
  const { home, env } = await fixture(t);
  const invocations: PlusCodexInvocation[] = [];
  const runner: PlusCodexRunner = async invocation => {
    invocations.push(invocation);
    if (invocations.length === 1) return loggedIn(invocation);
    assert.equal(invocation.args[0], 'exec');
    assert.equal(invocation.args.at(-1), '-');
    assert.ok(invocation.cwd.startsWith('/tmp/bastilla-manual-review-'));
    assert.equal(invocation.cwd.startsWith(home + '/'), false);
    for (const required of ['--ignore-user-config', '--ignore-rules', '--ephemeral', '--strict-config', 'never',
      'permissions.bastilla_manual_review.network.enabled=false', 'shell_environment_policy.inherit="none"',
      'mcp_servers={}', 'plugins={}', 'web_search="disabled"', 'shell_tool', 'apps', 'hooks']) assert.ok(invocation.args.includes(required));
    assert.equal(invocation.args.includes('danger-full-access'), false);
    assert.equal(invocation.input?.includes('printf hello'), true);
    assert.equal(invocation.args.includes('printf hello'), false);
    assert.equal(invocation.env.OPENAI_API_KEY, undefined);
    return { exitCode: 1, stdout: '', stderr: 'credential-containing failure' };
  };
  const result = await runPlusCodexLocalReview('Review: printf hello', env, runner, { interactive: true, operatorConfirmed: true });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'CODEX_REVIEW_FAILED');
  assert.equal(invocations.length, 2);
  assert.equal(result.reply, undefined);
});
