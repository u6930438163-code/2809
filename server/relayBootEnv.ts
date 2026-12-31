/** Import before dotenv/config. Capture only runtime-injected configuration.
 * Never derive or auto-provision shared credentials from ephemeral .env files.
 */
const keys = [
  'RELAY_ENABLED','RELAY_AUTO_PROVISION','PREVIEW_RELAY_EDGE_URL','RELAY_AGENT_TOKEN',
  'RELAY_CHATGPT_TOKEN','CLOUDFLARE_ACCOUNT_ID','CLOUDFLARE_API_TOKEN',
  'OPERATOR_TOKEN','MCP_AUTH_TOKEN','MCP_WRITE_TOKEN','CF_EDGE_MCP_TOKEN',
  'BACKEND_AUTH_TOKEN','CF_EDGE_BACKEND_TOKEN','GEMINI_API_KEY','GITHUB_TOKEN',
  'GPT_OSS_API_KEY','VLLM_API_KEY','VLLM_FALLBACK_API_KEY','ORIGIN_2809_TOKEN',
  'OPERATOR_SETUP_KEY','EBON_HAWK_28_MCP_TOKEN','ALEX_1_MCP_TOKEN',
  'GMAIL_REFRESH_TOKEN','GMAIL_CLIENT_SECRET',
] as const;
export const relayBootEnv: NodeJS.ProcessEnv = Object.freeze(Object.fromEntries(keys.map(key=>[key,process.env[key]])));
