import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_LOCAL_CF_WORKER_PORT = 8787;

function stripQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseEnvContent(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    const val = stripQuotes(line.slice(eqIdx + 1));
    result[key] = val;
  }
  return result;
}

export function loadDotEnvFile(workspaceRoot = process.cwd()): {
  path: string;
  loadedKeys: string[];
} {
  const envPath = path.join(workspaceRoot, '.env');
  const loadedKeys: string[] = [];
  if (!fs.existsSync(envPath)) {
    return { path: envPath, loadedKeys };
  }
  try {
    const parsed = parseEnvContent(fs.readFileSync(envPath, 'utf8'));
    for (const [key, value] of Object.entries(parsed)) {
      if (!value) continue;
      // Never overwrite non-empty runtime environment variables
      if ((process.env[key] || '').trim()) continue;
      process.env[key] = value;
      loadedKeys.push(key);
    }
  } catch {
    // non-fatal if unreadable
  }
  return { path: envPath, loadedKeys };
}

function formatEnvValue(val: string): string {
  if (/^[A-Za-z0-9_.:/@-]+$/.test(val) || val === '') {
    return val;
  }
  return `"${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function readPersistentVaultKeyFile(workspaceRoot: string): { key?: string; epoch?: string } {
  const vaultKeyPath = path.join(workspaceRoot, 'data', '.vault-key');
  if (!fs.existsSync(vaultKeyPath)) return {};
  try {
    const parsed = parseEnvContent(fs.readFileSync(vaultKeyPath, 'utf8'));
    const key = (parsed.SHIP_2809_VAULT_KEY || '').trim();
    const epoch = (parsed.SHIP_2809_VAULT_EPOCH || '').trim();
    return {
      ...(key.length >= 16 ? { key } : {}),
      ...(epoch ? { epoch } : {}),
    };
  } catch {
    return {};
  }
}

function writePersistentVaultKeyFile(workspaceRoot: string, key: string, epoch: string): void {
  try {
    const dataDir = path.join(workspaceRoot, 'data');
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const vaultKeyPath = path.join(dataDir, '.vault-key');
    const tmpPath = `${vaultKeyPath}.tmp`;
    const body = [
      '# Statek Kosmiczny 2809 · Trwały klucz sejfu (chmod 0600)',
      `SHIP_2809_VAULT_KEY=${formatEnvValue(key)}`,
      `SHIP_2809_VAULT_EPOCH=${formatEnvValue(epoch)}`,
      '',
    ].join('\n');
    fs.writeFileSync(tmpPath, body, { encoding: 'utf8', mode: 0o600 });
    fs.chmodSync(tmpPath, 0o600);
    fs.renameSync(tmpPath, vaultKeyPath);
    fs.chmodSync(vaultKeyPath, 0o600);
  } catch {
    // non-fatal on read-only paths
  }
}

export function ensureLocalVmEnvFiles(workspaceRoot = process.cwd()): {
  envPath: string;
  devVarsPath: string;
  generatedKeys: string[];
  preservedKeys: string[];
} {
  const envPath = path.join(workspaceRoot, '.env');
  const devVarsPath = path.join(workspaceRoot, '.dev.vars');
  const existing = fs.existsSync(envPath) ? parseEnvContent(fs.readFileSync(envPath, 'utf8')) : {};
  const existingDevVars = fs.existsSync(devVarsPath) ? parseEnvContent(fs.readFileSync(devVarsPath, 'utf8')) : {};
  const persistentVault = readPersistentVaultKeyFile(workspaceRoot);

  const pick = (key: string, fallback = ''): string => {
    const fromProc = (process.env[key] || '').trim();
    if (fromProc) return fromProc;
    const fromEnv = (existing[key] || '').trim();
    if (fromEnv) return fromEnv;
    const fromDev = (existingDevVars[key] || '').trim();
    if (fromDev) return fromDev;
    return fallback;
  };

  const generatedKeys: string[] = [];
  const preservedKeys: string[] = [];

  let backendToken = pick('BACKEND_AUTH_TOKEN');
  if (!backendToken) {
    backendToken = crypto.randomBytes(32).toString('base64url');
    generatedKeys.push('BACKEND_AUTH_TOKEN');
  } else {
    preservedKeys.push('BACKEND_AUTH_TOKEN');
  }

  let mcpToken = pick('MCP_AUTH_TOKEN');
  if (!mcpToken) {
    mcpToken = crypto.randomBytes(32).toString('base64url');
    generatedKeys.push('MCP_AUTH_TOKEN');
  } else {
    preservedKeys.push('MCP_AUTH_TOKEN');
  }

  // A relay credential is shared with the remote Worker. Never silently replace
  // it on a fresh container: the generated token would not match the Worker.
  const relayToken = pick('RELAY_AGENT_TOKEN');
  if (relayToken) preservedKeys.push('RELAY_AGENT_TOKEN');

  let vllmApiKey = pick('VLLM_API_KEY');
  if (!vllmApiKey || vllmApiKey.length < 16) {
    vllmApiKey = crypto.randomBytes(32).toString('base64url');
    generatedKeys.push('VLLM_API_KEY');
  } else {
    preservedKeys.push('VLLM_API_KEY');
  }

  let vaultKey = pick('SHIP_2809_VAULT_KEY') || persistentVault.key || '';
  if (vaultKey.length < 16) {
    vaultKey = crypto.randomBytes(48).toString('base64url');
    generatedKeys.push('SHIP_2809_VAULT_KEY');
  } else {
    preservedKeys.push('SHIP_2809_VAULT_KEY');
  }

  const rawEpoch = Number(pick('SHIP_2809_VAULT_EPOCH') || persistentVault.epoch || '1');
  const vaultEpoch = Number.isSafeInteger(rawEpoch) && rawEpoch >= 1 ? String(rawEpoch) : '1';
  writePersistentVaultKeyFile(workspaceRoot, vaultKey, vaultEpoch);

  const rawAcct = pick('CLOUDFLARE_ACCOUNT_ID');
  const normalizedAcct = rawAcct.match(/[a-f0-9]{32}/i)?.[0]?.toLowerCase() || '';
  const rawWorkerName = pick('CLOUDFLARE_WORKER_NAME', 'ship-2809-edge').replace(/^CLOUDFLARE_WORKER_NAME=/i, '').trim();
  const normalizedWorkerName =
    !rawWorkerName || rawWorkerName === 'aistudio-new-backend' || !/^[a-z0-9-]+$/i.test(rawWorkerName)
      ? 'ship-2809-edge'
      : rawWorkerName;

  const rawVllmBaseUrl = pick('VLLM_BASE_URL', 'http://127.0.0.1:8100');
  const normalizedVllmBaseUrl =
    rawVllmBaseUrl === 'http://127.0.0.1:8000' ? 'http://127.0.0.1:8100' : rawVllmBaseUrl;

  const orderedEntries: Array<[string, string]> = [
    ['PORT', pick('PORT', '3000')],
    ['LOCAL_CF_WORKER_PORT', pick('LOCAL_CF_WORKER_PORT', String(DEFAULT_LOCAL_CF_WORKER_PORT))],
    ['APP_URL', pick('APP_URL')],
    ['CLOUDFLARE_ACCOUNT_ID', normalizedAcct],
    ['CLOUDFLARE_API_TOKEN', pick('CLOUDFLARE_API_TOKEN')],
    ['CLOUDFLARE_WORKER_NAME', normalizedWorkerName],
    ['CLOUDFLARE_WORKER_URL', pick('CLOUDFLARE_WORKER_URL')],
    ['CLOUDFLARE_KV_NAMESPACE_ID', pick('CLOUDFLARE_KV_NAMESPACE_ID')],
    ['CLOUDFLARE_D1_DATABASE_ID', pick('CLOUDFLARE_D1_DATABASE_ID')],
    ['CLOUDFLARE_R2_BUCKET', pick('CLOUDFLARE_R2_BUCKET')],
    ['CLOUDFLARE_TUNNEL_TOKEN', pick('CLOUDFLARE_TUNNEL_TOKEN')],
    ['CF_ACCESS_CLIENT_ID', pick('CF_ACCESS_CLIENT_ID')],
    ['CF_ACCESS_CLIENT_SECRET', pick('CF_ACCESS_CLIENT_SECRET')],
    ['CF_AI_GATEWAY_URL', pick('CF_AI_GATEWAY_URL')],
    ['MCP_SERVER_URL', pick('MCP_SERVER_URL')],
    ['MCP_ENABLED', pick('MCP_ENABLED', 'true')],
    ['MCP_TRANSPORT', pick('MCP_TRANSPORT', 'streamable-http')],
    ['MCP_CLIENT_MODE', pick('MCP_CLIENT_MODE', 'local-api')],
    ['MCP_SI_ASK_ENABLED', pick('MCP_SI_ASK_ENABLED', 'true')],
    ['MCP_AUTH_TOKEN', mcpToken],
    ['BACKEND_AUTH_TOKEN', backendToken],
    ['RELAY_ENABLED', pick('RELAY_ENABLED', relayToken ? 'true' : 'false')],
    ['RELAY_AGENT_TOKEN', relayToken],
    ['SHIP_2809_VAULT_KEY', vaultKey],
    ['SHIP_2809_VAULT_EPOCH', vaultEpoch],
    ['GITHUB_TOKEN', pick('GITHUB_TOKEN')],
    ['GITHUB_REPOSITORY', pick('GITHUB_REPOSITORY', 'u6930438163-code/2809')],
    ['GITHUB_BRANCH', pick('GITHUB_BRANCH', 'main')],
    ['VLLM_BASE_URL', normalizedVllmBaseUrl],
    ['VLLM_MODEL', pick('VLLM_MODEL', 'openai/gpt-oss-20b')],
    ['VLLM_API_KEY', vllmApiKey],
    ['ALLOWED_ORIGINS', pick('ALLOWED_ORIGINS')],
  ];

  const knownKeys = new Set(orderedEntries.map(([k]) => k));
  for (const [k, v] of Object.entries(existing)) {
    if (!knownKeys.has(k) && k !== 'OLLAMA_BASE_URL') {
      orderedEntries.push([k, v]);
    }
  }

  const envLines = [
    '# Statek Kosmiczny 2809 · Lokalne zmienne VM (gitignored, chmod 0600)',
    ...orderedEntries.map(([k, v]) => `${k}=${formatEnvValue(v)}`),
    '',
  ];
  fs.writeFileSync(envPath, envLines.join('\n'), { mode: 0o600 });
  fs.chmodSync(envPath, 0o600);

  const devVarsEntries: Array<[string, string]> = [
    ['BACKEND_AUTH_TOKEN', backendToken],
    ['MCP_AUTH_TOKEN', mcpToken],
    ...(pick('CF_ACCESS_CLIENT_ID') ? ([['CF_ACCESS_CLIENT_ID', pick('CF_ACCESS_CLIENT_ID')]] as Array<[string, string]>) : []),
    ...(pick('CF_ACCESS_CLIENT_SECRET')
      ? ([['CF_ACCESS_CLIENT_SECRET', pick('CF_ACCESS_CLIENT_SECRET')]] as Array<[string, string]>)
      : []),
    ...(pick('CF_AI_GATEWAY_URL') ? ([['CF_AI_GATEWAY_URL', pick('CF_AI_GATEWAY_URL')]] as Array<[string, string]>) : []),
  ];
  const devVarsLines = [
    '# Statek Kosmiczny 2809 · Wrangler Worker Secrets (gitignored, chmod 0600)',
    ...devVarsEntries.map(([k, v]) => `${k}=${formatEnvValue(v)}`),
    '',
  ];
  fs.writeFileSync(devVarsPath, devVarsLines.join('\n'), { mode: 0o600 });
  fs.chmodSync(devVarsPath, 0o600);

  // Sync generated tokens & migrated vLLM default into active process.env
  for (const [k, v] of orderedEntries) {
    if (v && (!(process.env[k] || '').trim() || (k === 'VLLM_BASE_URL' && process.env[k] === 'http://127.0.0.1:8000'))) {
      process.env[k] = v;
    }
  }

  return { envPath, devVarsPath, generatedKeys, preservedKeys };
}

/**
 * Atomowo aktualizuje SHIP_2809_VAULT_KEY i SHIP_2809_VAULT_EPOCH w `.env` (chmod 0600),
 * aby rotacja kluczy zachowywała możliwość odszyfrowania `data/ship2809-state.json` po restarcie.
 */
export function persistVaultKeyToEnv(
  workspaceRoot: string,
  newVaultKey: string,
  newEpoch: number
): void {
  const cleanKey = newVaultKey.trim();
  if (cleanKey.length < 16) {
    throw new Error('SHIP_2809_VAULT_KEY musi mieć co najmniej 16 znaków.');
  }
  const safeEpoch = Number.isSafeInteger(newEpoch) && newEpoch >= 1 ? newEpoch : 1;
  const envPath = path.join(workspaceRoot, '.env');
  const existing = fs.existsSync(envPath) ? parseEnvContent(fs.readFileSync(envPath, 'utf8')) : {};
  existing.SHIP_2809_VAULT_KEY = cleanKey;
  existing.SHIP_2809_VAULT_EPOCH = String(safeEpoch);

  const lines = [
    '# Statek Kosmiczny 2809 · Lokalne zmienne VM (gitignored, chmod 0600)',
    ...Object.entries(existing).map(([k, v]) => `${k}=${formatEnvValue(v)}`),
    '',
  ];
  const tmpPath = `${envPath}.tmp`;
  fs.writeFileSync(tmpPath, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, envPath);
  fs.chmodSync(envPath, 0o600);

  writePersistentVaultKeyFile(workspaceRoot, cleanKey, String(safeEpoch));
  process.env.SHIP_2809_VAULT_KEY = cleanKey;
  process.env.SHIP_2809_VAULT_EPOCH = String(safeEpoch);
}

export function persistVllmConfigToEnv(
  workspaceRoot: string,
  config: { baseUrl?: string; modelId?: string }
): { baseUrl: string; modelId: string } {
  const envPath = path.join(workspaceRoot, '.env');
  const existing = fs.existsSync(envPath) ? parseEnvContent(fs.readFileSync(envPath, 'utf8')) : {};

  const nextBaseUrl = (config.baseUrl ?? process.env.VLLM_BASE_URL ?? existing.VLLM_BASE_URL ?? 'http://127.0.0.1:8100').trim();
  const nextModelId = (config.modelId ?? process.env.VLLM_MODEL ?? existing.VLLM_MODEL ?? 'openai/gpt-oss-20b').trim();

  existing.VLLM_BASE_URL = nextBaseUrl;
  existing.VLLM_MODEL = nextModelId;

  const lines = [
    '# Statek Kosmiczny 2809 · Lokalne zmienne VM (gitignored, chmod 0600)',
    ...Object.entries(existing).map(([k, v]) => `${k}=${formatEnvValue(v)}`),
    '',
  ];
  const tmpPath = `${envPath}.tmp`;
  fs.writeFileSync(tmpPath, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, envPath);
  fs.chmodSync(envPath, 0o600);

  process.env.VLLM_BASE_URL = nextBaseUrl;
  process.env.VLLM_MODEL = nextModelId;

  return { baseUrl: nextBaseUrl, modelId: nextModelId };
}


