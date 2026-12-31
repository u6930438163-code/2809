import { execFile } from 'node:child_process';
import { lstat, mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

// A personal ChatGPT subscription is not an embedded server API credential. This
// adapter deliberately offers status to the application, not remote inference.
// A local operator may use the official CLI for a manually supplied review only.
export type PlusCodexCode = 'CODEX_LOCAL_DISABLED' | 'CODEX_LOCAL_CONFIG_REQUIRED' |
  'CODEX_ROOT_FORBIDDEN' | 'CODEX_CONFIG_UNSAFE' | 'CODEX_CLI_UNAVAILABLE' |
  'CODEX_CHATGPT_LOGIN_REQUIRED' | 'CODEX_AUTH_MODE_UNSUPPORTED' |
  'CODEX_LOGIN_CHECK_FAILED' | 'CODEX_CHATGPT_AUTH_REPORTED';
export interface PlusCodexStatus {
  enabled: boolean;
  configured: boolean;
  auth: 'unknown' | 'chatgpt' | 'not-logged-in' | 'other';
  code: PlusCodexCode;
  readyForLocalReview: boolean;
  inferenceVerified: false;
  runtime: 'local-terminal-only';
  remoteExecution: false;
}
export interface PlusCodexInvocation {
  executable: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  timeoutMs: number;
  maxBuffer: number;
  input?: string;
}
export interface PlusCodexProcessResult { exitCode: number | null; stdout: string; stderr: string; }
export type PlusCodexRunner = (invocation: PlusCodexInvocation) => Promise<PlusCodexProcessResult>;

const runProcess: PlusCodexRunner = (invocation) => new Promise(resolveResult => {
  // No shell, no request-supplied executable/flags, no inherited API keys or secrets.
  const child = execFile(invocation.executable, invocation.args, {
    cwd: invocation.cwd, env: invocation.env, timeout: invocation.timeoutMs,
    maxBuffer: invocation.maxBuffer, encoding: 'utf8', killSignal: 'SIGKILL',
    windowsHide: true,
  }, (err, stdout, stderr) => resolveResult({
    exitCode: !err ? 0 : typeof err.code === 'number' ? err.code : null,
    stdout, stderr,
  }));
  child.stdin?.on('error', () => { /* EPIPE on failed authentication is harmless. */ });
  child.stdin?.end(invocation.input ?? '');
});

const ownModule = fileURLToPath(import.meta.url);
const repoRoot = resolve(dirname(ownModule), '..');
const manualEntrypoint = () => Boolean(process.argv[1] && resolve(process.argv[1]) === ownModule);
const realInteractiveTerminal = () => Boolean(process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY);
const under = (root: string, candidate: string) => {
  const rel = relative(root, candidate);
  return rel === '' || (!rel.startsWith('..' + '/') && rel !== '..' && !isAbsolute(rel));
};
interface LocalCodexConfig { executable: string; home: string; childEnv: NodeJS.ProcessEnv; }

async function localCodexConfig(env: NodeJS.ProcessEnv): Promise<LocalCodexConfig | PlusCodexCode> {
  if (env.PLUS_CODEX_LOCAL_ENABLED !== 'true') return 'CODEX_LOCAL_DISABLED';
  // This integration intentionally targets a private non-root Linux runtime.
  if (process.platform !== 'linux' || !process.getuid || process.getuid() === 0) return 'CODEX_ROOT_FORBIDDEN';
  const uid = process.getuid();
  const home = env.PLUS_CODEX_HOME;
  const bin = env.PLUS_CODEX_BIN;
  if (!home || !bin || !isAbsolute(home) || !isAbsolute(bin)) return 'CODEX_LOCAL_CONFIG_REQUIRED';
  try {
    const [actualHome, info] = await Promise.all([realpath(home), lstat(home)]);
    // Dedicated, user-owned private credential directory on the local host;
    // never a checkout directory, link, or repository-mounted auth.json copy.
    if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== uid || (info.mode & 0o077) !== 0 ||
      under(repoRoot, actualHome) || under(actualHome, repoRoot)) return 'CODEX_CONFIG_UNSAFE';
    const actualBin = await realpath(bin);
    const binary = await stat(actualBin);
    if (!binary.isFile() || (binary.mode & 0o111) === 0 || (binary.mode & 0o022) !== 0 ||
      (binary.uid !== 0 && binary.uid !== uid) || under(repoRoot, actualBin)) return 'CODEX_CONFIG_UNSAFE';
    return {
      executable: actualBin, home: actualHome,
      childEnv: { HOME: actualHome, CODEX_HOME: actualHome,
        PATH: '/usr/local/bin:/usr/bin:/bin', TERM: 'dumb', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
    };
  } catch { return 'CODEX_CLI_UNAVAILABLE'; }
}

const status = (enabled: boolean, configured: boolean, auth: PlusCodexStatus['auth'], code: PlusCodexCode): PlusCodexStatus => ({
  enabled, configured, auth, code, readyForLocalReview: code === 'CODEX_CHATGPT_AUTH_REPORTED',
  inferenceVerified: false, runtime: 'local-terminal-only', remoteExecution: false,
});

async function checkLogin(cfg: LocalCodexConfig, runner: PlusCodexRunner): Promise<PlusCodexStatus> {
  try {
    const r = await runner({ executable: cfg.executable, args: ['login', 'status'], cwd: cfg.home,
      env: cfg.childEnv, timeoutMs: 8_000, maxBuffer: 8_192 });
    // CLI versions can print the status to stdout or stderr. Never expose the
    // raw text: it may contain masked API keys or private account details.
    const output = `${r.stdout}\n${r.stderr}`;
    if (r.exitCode === 0 && /(?:^|\n)Logged in using ChatGPT\s*(?:$|\n)/i.test(output) &&
      !/(?:effective .*auth.*api key|workload identity|access token|api key configured)/i.test(output)) {
      return status(true, true, 'chatgpt', 'CODEX_CHATGPT_AUTH_REPORTED');
    }
    if (/\bnot logged in\b/i.test(output)) return status(true, true, 'not-logged-in', 'CODEX_CHATGPT_LOGIN_REQUIRED');
    if (/api key|workload identity|access token/i.test(output)) return status(true, true, 'other', 'CODEX_AUTH_MODE_UNSUPPORTED');
    return status(true, true, 'unknown', 'CODEX_LOGIN_CHECK_FAILED');
  } catch { return status(true, true, 'unknown', 'CODEX_LOGIN_CHECK_FAILED'); }
}

/** Safe authenticated status endpoint, not an inference test or entitlement claim. */
export async function getPlusCodexStatus(env: NodeJS.ProcessEnv = process.env, runner: PlusCodexRunner = runProcess): Promise<PlusCodexStatus> {
  const cfg = await localCodexConfig(env);
  if (typeof cfg === 'string') return status(env.PLUS_CODEX_LOCAL_ENABLED === 'true', false, 'unknown', cfg);
  return checkLogin(cfg, runner);
}

// No review is reachable from HTTP/MCP/background jobs; the standalone CLI
// demands a real interactive terminal and explicit per-request consent. It
// receives only manually pasted text, not the repository or filesystem paths.
// The only network allowed by this design is the official Codex client's model
// exchange; local command networking, hosted web and connectors are disabled.
export interface PlusCodexLocalReviewResult { ok: boolean; code: string; reply?: string; }
export async function runPlusCodexLocalReview(
  prompt: string, env: NodeJS.ProcessEnv = process.env,
  runner: PlusCodexRunner = runProcess,
  context: { interactive: boolean; operatorConfirmed: boolean } = { interactive: false, operatorConfirmed: false },
): Promise<PlusCodexLocalReviewResult> {
  if (!context.interactive || !context.operatorConfirmed ||
    (runner === runProcess && (!manualEntrypoint() || process.argv[2] !== 'review' || !realInteractiveTerminal()))) {
    return { ok: false, code: 'CODEX_LOCAL_OPERATOR_REQUIRED' };
  }
  if (typeof prompt !== 'string' || !prompt.trim() || Buffer.byteLength(prompt, 'utf8') > 12_000) {
    return { ok: false, code: 'CODEX_INVALID_PROMPT' };
  }
  const cfg = await localCodexConfig(env);
  if (typeof cfg === 'string') return { ok: false, code: cfg };
  const auth = await checkLogin(cfg, runner);
  if (!auth.readyForLocalReview) return { ok: false, code: auth.code };
  // Private empty workspace outside the checkout; no project config, source
  // files, symlinks, credentials, or other application data are supplied.
  let workspace: string | undefined;
  try {
    // Outside CODEX_HOME as well: the agent's working root must not contain
    // any credential or home-directory material.
    workspace = await mkdtemp('/tmp/bastilla-manual-review-');
    const invocation: PlusCodexInvocation = {
      executable: cfg.executable,
      args: ['exec', '--strict-config', '--ignore-user-config', '--ignore-rules', '--ephemeral', '--skip-git-repo-check',
        '--cd', workspace, '--ask-for-approval', 'never', '--color', 'never',
        '-c', 'default_permissions="bastilla_manual_review"',
        '-c', 'permissions.bastilla_manual_review.filesystem={":minimal"="read",":workspace_roots"={"."="read"}}',
        '-c', 'permissions.bastilla_manual_review.network.enabled=false',
        '-c', 'shell_environment_policy.inherit="none"',
        '-c', 'mcp_servers={}', '-c', 'plugins={}', '-c', 'web_search="disabled"',
        '--disable', 'apps', '--disable', 'remote_plugin', '--disable', 'hooks', '--disable', 'shell_snapshot',
        '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'multi_agent',
        '-',
      ],
      cwd: workspace, env: cfg.childEnv, timeoutMs: 90_000, maxBuffer: 128 * 1024,
      input: ['Perform a read-only coding review using only the manually supplied text below.',
        'Do not use tools, terminal, files, connectors or web search. Do not execute code.',
        'Provide advice and proposed changes as text only.', '', prompt].join('\n'),
    };
    const r = await runner(invocation);
    // Strict-config fails closed if a flag is unsupported by the installed CLI.
    // Do not retry with weaker settings or another provider.
    if (r.exitCode !== 0 || !r.stdout.trim()) return { ok: false, code: 'CODEX_REVIEW_FAILED' };
    return { ok: true, code: 'CODEX_REVIEW_COMPLETED', reply: r.stdout.trim().replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').slice(0, 24_000) };
  } catch { return { ok: false, code: 'CODEX_REVIEW_FAILED' }; }
  finally { if (workspace) await rm(workspace, { recursive: true, force: true }).catch(() => undefined); }
}

async function manualTerminal() {
  if (!realInteractiveTerminal()) {
    console.error('CODEX_LOCAL_OPERATOR_REQUIRED'); process.exitCode = 1; return;
  }
  const command = process.argv[2];
  if (command === 'status') { console.log(JSON.stringify(await getPlusCodexStatus(), null, 2)); return; }
  if (command !== 'review') { console.log('Usage: node --import tsx server/plusCodex.ts status|review'); process.exitCode = 1; return; }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  let prompt: string; let approval: string;
  try {
    console.log('Local read-only Codex review. Do not include secrets or private information.');
    prompt = await rl.question('Paste task or code snippet (one line): ');
    approval = await rl.question('Send this text to Codex with your local ChatGPT account? Type YES: ');
  } finally { rl.close(); }
  const result = await runPlusCodexLocalReview(prompt, process.env, runProcess, {
    interactive: realInteractiveTerminal(),
    operatorConfirmed: approval === 'YES',
  });
  if (result.ok) console.log(result.reply);
  else { console.error(result.code); process.exitCode = 1; }
}
if (manualEntrypoint()) {
  manualTerminal().catch(() => { console.error('CODEX_LOCAL_TERMINAL_FAILED'); process.exitCode = 1; });
}
