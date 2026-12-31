import fs from 'node:fs';
import path from 'node:path';

const keys = [
  'RELAY_ENABLED',
  'RELAY_AUTO_PROVISION',
  'PREVIEW_RELAY_EDGE_URL',
  'RELAY_AGENT_TOKEN',
  'RELAY_HOST_ID',
  'RELAY_PRIMARY_HOST',
  'RELAY_AISTUDIO_AGENT_TOKEN',
  'RELAY_DEBIAN_AGENT_TOKEN',
  'RELAY_CHATGPT_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
  'OPERATOR_TOKEN',
  'MCP_AUTH_TOKEN',
  'MCP_WRITE_TOKEN',
  'CF_EDGE_MCP_TOKEN',
  'BACKEND_AUTH_TOKEN',
  'CF_EDGE_BACKEND_TOKEN',
  'GEMINI_API_KEY',
  'GITHUB_TOKEN',
  'GPT_OSS_API_KEY',
  'VLLM_API_KEY',
  'VLLM_FALLBACK_API_KEY',
  'ORIGIN_2809_TOKEN',
  'OPERATOR_SETUP_KEY',
  'EBON_HAWK_28_MCP_TOKEN',
  'ALEX_1_MCP_TOKEN',
  'GMAIL_REFRESH_TOKEN',
  'GMAIL_CLIENT_SECRET',
] as const;

function loadLocalEnv(): Record<string, string> {
  const result: Record<string, string> = {};
  try {
    const envFile = path.resolve(process.cwd(), '.env');
    if (fs.existsSync(envFile)) {
      const lines = fs.readFileSync(envFile, 'utf8').split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
          const idx = trimmed.indexOf('=');
          result[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
        }
      }
    }
  } catch {}
  return result;
}

const local = loadLocalEnv();

export const relayBootEnv: NodeJS.ProcessEnv = Object.freeze(
  Object.fromEntries(keys.map((key) => [key, process.env[key] ?? local[key]]))
);
