import { resolvePreviewEdgeUrl } from './relayEndpoint';
import type { SecretStatus } from '../src/lib/types';

export type VllmExclusiveMode = 'auto' | 'strict' | 'off';

export interface ServerConfig {
  geminiApiKey: string;
  gptOssApiKey: string;
  gptOssBaseUrl: string;
  gptOssModel: string;
  vllmExclusiveMode: VllmExclusiveMode;
  cloudflareAccountId: string;
  cloudflareApiToken: string;
  cloudflareWorkerName: string;
  cloudflareWorkerUrl: string;
  system2810WorkerUrl: string;
  cloudflareMcpUrl: string;
  legacyWorkerUrl: string;
  origin2809Url: string;
  origin2809Token: string;
  vpnEndpoint: string;
  githubToken: string;
  githubRepo: string;
  githubBranch: string;
  githubAutoSync: boolean;
  githubAutoSyncIntervalMs: number;
  githubWebhookSecret: string;
  vesselHost: string;
  vesselSshPort: number;
  vesselSshUser: string;
  vesselSshPrivateKey: string;
  vesselMcpUrl: string;
  vesselMcpToken: string;
  vesselBridgeMode: 'hybrid' | 'ssh' | 'mcp';
  vesselMcpRemotePort: number;
  vesselAgentUrl: string;
  vesselAgentToken: string;
  vesselNovncUrl: string;
  relayEnabled: boolean;
  previewRelayEdgeUrl: string;
  relayAgentToken: string;
  mcpAuthToken: string;
  cfEdgeMcpToken: string;
  backendAuthToken: string;
  mcpWriteToken: string;
  relayChatgptToken: string;
  oracleHost: string;
  oracleSshPort: number;
  oracleSshUser: string;
  oracleSshPrivateKey: string;
  oracleSshHostSha256: string;
  ollamaEnabled: boolean;
  ollamaBaseUrl: string;
  ollamaModel: string;
}

function parseVllmExclusiveMode(raw: string | undefined): VllmExclusiveMode {
  const normalized = (raw || 'auto').trim().toLowerCase();
  if (normalized === 'strict' || normalized === 'true' || normalized === '1' || normalized === 'only') {
    return 'strict';
  }
  if (normalized === 'off' || normalized === 'false' || normalized === '0') {
    return 'off';
  }
  return 'auto';
}

export function loadServerConfig(): ServerConfig {
  const gptOssApiKey = (
    process.env.VLLM_API_KEY ||
    process.env.GPT_OSS_API_KEY ||
    process.env.VLLM_FALLBACK_API_KEY ||
    ''
  ).trim();

  const gptOssBaseUrl = (
    process.env.VLLM_BASE_URL ||
    process.env.GPT_OSS_BASE_URL ||
    process.env.VLLM_FALLBACK_BASE_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');

  const gptOssModel = (
    process.env.VLLM_MODEL ||
    process.env.GPT_OSS_MODEL ||
    process.env.VLLM_FALLBACK_MODEL ||
    'openai/gpt-oss-20b'
  ).trim();

  const vllmExclusiveMode = parseVllmExclusiveMode(process.env.VLLM_EXCLUSIVE_MODE);

  const vesselMcpUrl = (
    process.env.EBON_HAWK_28_MCP_URL ||
    process.env.ALEX_1_MCP_URL ||
    process.env.MCP_SERVER_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');

  const vesselMcpToken = (
    process.env.EBON_HAWK_28_MCP_TOKEN ||
    process.env.ALEX_1_MCP_TOKEN ||
    process.env.MCP_AUTH_TOKEN ||
    ''
  ).trim();

  return {
    geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
    gptOssApiKey,
    gptOssBaseUrl,
    gptOssModel,
    vllmExclusiveMode,
    cloudflareAccountId: (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim(),
    cloudflareApiToken: (process.env.CLOUDFLARE_API_TOKEN || '').trim(),
    cloudflareWorkerName: (process.env.CLOUDFLARE_WORKER_NAME || 'system-2810').trim(),
    cloudflareWorkerUrl: (process.env.CLOUDFLARE_WORKER_URL || '').trim().replace(/\/+$/, ''),
    system2810WorkerUrl: (
      process.env.SYSTEM_2810_WORKER_URL ||
      process.env.CLOUDFLARE_WORKER_URL ||
      'https://system-2810.bastilla-u6930438163.workers.dev'
    )
      .trim()
      .replace(/\/+$/, ''),
    cloudflareMcpUrl: (
      process.env.SYSTEM_2810_MCP_URL ||
      `${(
        process.env.SYSTEM_2810_WORKER_URL ||
        process.env.CLOUDFLARE_WORKER_URL ||
        'https://system-2810.bastilla-u6930438163.workers.dev'
      )
        .trim()
        .replace(/\/+$/, '')}/mcp`
    ).trim(),
    legacyWorkerUrl: 'https://ship-2809-edge.bastilla-u6930438163.workers.dev',
    origin2809Url: (process.env.ORIGIN_2809_URL || '').trim().replace(/\/+$/, ''),
    origin2809Token: (process.env.ORIGIN_2809_TOKEN || '').trim(),
    vpnEndpoint: (
      process.env.SHIP_2809_VPN_ENDPOINT ||
      process.env.SHIP_2809_WG_ENDPOINT ||
      ''
    ).trim(),
    githubToken: (process.env.GITHUB_TOKEN || '').trim(),
    githubRepo: (process.env.GITHUB_REPO || 'u6930438163-code/2809').trim(),
    githubBranch: ((process.env.GITHUB_REPO || 'u6930438163-code/2809').trim().toLowerCase() === 'u6930438163-code/2809' && process.env.GITHUB_BRANCH?.trim() === 'system-2810') ? 'main' : (process.env.GITHUB_BRANCH?.trim() || 'main'),
    githubAutoSync: process.env.GITHUB_AUTO_SYNC?.trim() !== 'false',
    githubAutoSyncIntervalMs: Math.max(
      15_000,
      Math.min(3_600_000, Number(process.env.GITHUB_AUTO_SYNC_INTERVAL_MS || '15000') || 15_000)
    ),
    githubWebhookSecret: (process.env.GITHUB_WEBHOOK_SECRET || '').trim(),
    vesselHost: (process.env.EBON_HAWK_28_HOST || process.env.ALEX_1_HOST || '').trim(),
    vesselSshPort:
      Number(process.env.EBON_HAWK_28_SSH_PORT || process.env.ALEX_1_SSH_PORT || '22') || 22,
    vesselSshUser: (
      process.env.EBON_HAWK_28_SSH_USER ||
      process.env.ALEX_1_SSH_USER ||
      ''
    ).trim(),
    vesselSshPrivateKey: (
      process.env.EBON_HAWK_28_SSH_PRIVATE_KEY ||
      process.env.ALEX_1_SSH_PRIVATE_KEY ||
      ''
    ).trim(),
    vesselMcpUrl,
    vesselMcpToken,
    vesselBridgeMode: (() => {
      const m = (process.env.EBON_HAWK_28_BRIDGE_MODE || 'hybrid').trim().toLowerCase();
      if (m === 'ssh' || m === 'mcp') return m;
      return 'hybrid' as const;
    })(),
    vesselMcpRemotePort: Math.max(
      1,
      Math.min(65535, Number(process.env.EBON_HAWK_28_MCP_REMOTE_PORT || '3000') || 3000)
    ),
    vesselAgentUrl: (process.env.EBON_HAWK_28_AGENT_URL || '').trim().replace(/\/+$/, ''),
    vesselAgentToken: (process.env.EBON_HAWK_28_AGENT_TOKEN || '').trim(),
    vesselNovncUrl: (
      process.env.EBON_HAWK_28_NOVNC_URL ||
      process.env.ALEX_1_NOVNC_URL ||
      ''
    ).trim(),
    relayEnabled: process.env.RELAY_ENABLED?.trim() !== 'false',
    previewRelayEdgeUrl: resolvePreviewEdgeUrl(),
    relayAgentToken: (process.env.RELAY_AGENT_TOKEN || '').trim(),
    mcpAuthToken: (process.env.MCP_AUTH_TOKEN || '').trim(),
    cfEdgeMcpToken: (process.env.CF_EDGE_MCP_TOKEN || '').trim(),
    backendAuthToken: (
      process.env.CF_EDGE_BACKEND_TOKEN ||
      process.env.BACKEND_AUTH_TOKEN ||
      ''
    ).trim(),
    mcpWriteToken: (process.env.MCP_WRITE_TOKEN || '').trim(),
    relayChatgptToken: (process.env.RELAY_CHATGPT_TOKEN || '').trim(),
    oracleHost: (process.env.ORACLE_HOST || process.env.OCI_INSTANCE_IP || '').trim(),
    oracleSshPort: Number(process.env.ORACLE_SSH_PORT || '22') || 22,
    oracleSshUser: (process.env.ORACLE_SSH_USER || '').trim(),
    oracleSshPrivateKey: (process.env.ORACLE_SSH_PRIVATE_KEY || '').trim(),
    oracleSshHostSha256: (process.env.ORACLE_SSH_HOST_SHA256 || '').trim(),
    ollamaEnabled: process.env.OLLAMA_ENABLED?.trim() === 'true' || process.env.OLLAMA_ENABLED?.trim() === '1',
    ollamaBaseUrl: (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').trim().replace(/\/+$/, ''),
    ollamaModel: (process.env.OLLAMA_MODEL || 'qwen2.5:14b').trim(),
  };
}

export function getSecretsInventory(cfg: ServerConfig = loadServerConfig()): SecretStatus[] {
  return [
    {
      name: 'GEMINI_API_KEY',
      configured: cfg.geminiApiKey.length > 0,
      requiredFor: 'Gemini fallback & orkiestracja',
    },
    {
      name: 'VLLM_API_KEY / GPT_OSS_API_KEY',
      configured: cfg.gptOssApiKey.length > 0,
      requiredFor: `Klucz Bearer dla serwera vLLM na ebon_hawk_28 (Bastilla Mitek · tryb wyłączny=${cfg.vllmExclusiveMode})`,
    },
    {
      name: 'VLLM_BASE_URL / GPT_OSS_BASE_URL',
      configured: cfg.gptOssBaseUrl.length > 0,
      requiredFor: 'Endpoint OpenAI-compatible vLLM na ebon_hawk_28 (po weryfikacji staje się jedynym silnikiem Bastilla Mitek)',
    },
    {
      name: 'CLOUDFLARE_ACCOUNT_ID + API_TOKEN',
      configured: Boolean(cfg.cloudflareAccountId && cfg.cloudflareApiToken),
      requiredFor: 'Automatyczne wdrażanie Cloudflare Worker system-2810 oraz Workers AI (Free Tier)',
    },
    {
      name: 'EBON_HAWK_28_HOST',
      configured: cfg.vesselHost.length > 0,
      requiredFor: 'Adres zewnętrznego statku/VM ebon_hawk_28',
    },
    {
      name: 'EBON_HAWK_28_SSH_USER',
      configured: cfg.vesselSshUser.length > 0,
      requiredFor: 'Użytkownik SSH na ebon_hawk_28',
    },
    {
      name: 'EBON_HAWK_28_SSH_PRIVATE_KEY',
      configured: cfg.vesselSshPrivateKey.length > 0,
      requiredFor: 'Klucz prywatny SSH dla ebon_hawk_28',
    },
    {
      name: 'EBON_HAWK_28_MCP_URL / MCP_SERVER_URL',
      configured: cfg.vesselMcpUrl.length > 0,
      requiredFor: 'Zdalny most MCP na ebon_hawk_28',
    },
    {
      name: 'EBON_HAWK_28_MCP_TOKEN / MCP_AUTH_TOKEN',
      configured: cfg.vesselMcpToken.length > 0,
      requiredFor: 'Token uwierzytelniania MCP dla ebon_hawk_28',
    },
    {
      name: 'EBON_HAWK_28_AGENT_URL / AGENT_TOKEN',
      configured: Boolean(cfg.vesselAgentUrl && cfg.vesselAgentToken),
      requiredFor: 'Suwerenny, prywatny runtime subagenta na ebon_hawk_28 (poza repozytorium GitHub)',
    },
    {
      name: 'EBON_HAWK_28_NOVNC_URL',
      configured: cfg.vesselNovncUrl.length > 0,
      requiredFor: 'Zdalny pulpit graficzny XFCE / noVNC na ebon_hawk_28',
    },
    {
      name: 'SHIP_2809_VPN_ENDPOINT / WG',
      configured: cfg.vpnEndpoint.length > 0,
      requiredFor: 'Zewnętrzny endpoint WireGuard (opcjonalny)',
    },
    {
      name: 'RELAY_AGENT_TOKEN',
      configured: cfg.relayAgentToken.length >= 32,
      requiredFor: 'Prywatny konektor outbound-preview 2809 (heartbeat/polling ChatGPT <-> Bastilla Mitek)',
    },
    {
      name: 'MCP_AUTH_TOKEN / CF_EDGE_MCP_TOKEN',
      configured: (cfg.cfEdgeMcpToken || cfg.mcpAuthToken).length >= 32,
      requiredFor: 'Token klienta edge ship-2809-edge do weryfikacji statusu i testów mostu 2809',
    },
    {
      name: 'GITHUB_TOKEN',
      configured: cfg.githubToken.length > 0,
      requiredFor: `Automatyczna synchronizacja obustronna z ${cfg.githubRepo} (${cfg.githubBranch})`,
    },
    {
      name: 'ORACLE_HOST / ORACLE_SSH_USER / KEY',
      configured: Boolean(cfg.oracleHost && cfg.oracleSshUser && cfg.oracleSshPrivateKey),
      requiredFor: 'Automatyczna migracja SSH/SFTP na instancję Oracle Cloud Always Free (ARM64 / AMD64)',
    },
  ];
}

/** Redact any configured secret values from logs, execution details, or AI outputs */
export function sanitizeOutput(input: string, cfg: ServerConfig = loadServerConfig()): string {
  if (!input) return input;
  let out = input;
  const secrets = [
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
    cfg.oracleSshPrivateKey,
    cfg.vesselMcpToken,
    cfg.vesselAgentToken,
    cfg.relayAgentToken,
    cfg.mcpAuthToken,
    cfg.cfEdgeMcpToken,
    cfg.backendAuthToken,
    cfg.mcpWriteToken,
    cfg.relayChatgptToken,
    process.env.GMAIL_CLIENT_SECRET?.trim() || '',
    process.env.GMAIL_REFRESH_TOKEN?.trim() || '',
  ].filter((s) => s && s.length >= 6);

  for (const secret of secrets) {
    out = out.split(secret).join('[REDACTED_SECRET]');
  }
  out = out.replace(
    /-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]+PRIVATE KEY-----/g,
    '[REDACTED_PRIVATE_KEY]'
  );
  return out;
}
