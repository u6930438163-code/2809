/** Explicitly configured, independent GPT-OSS chat inference. No provider or credentials are guessed. */
export interface IndependentGptOssConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  provider: 'groq' | 'independent-openai-compatible';
}
const allowed = new Set(['openai/gpt-oss-20b', 'gpt-oss-20b', 'huihui-ai/huihui-gpt-oss-20b-abliterated', 'orion-zhen/gpt-oss-20b-abliterated']);

export function resolveIndependentGptOss(env: NodeJS.ProcessEnv, bridgeUrl: string): IndependentGptOssConfig | null {
  if (env.VLLM_FALLBACK_ENABLED !== 'true') return null;
  const apiKey = env.VLLM_FALLBACK_API_KEY?.trim() || '';
  const model = env.VLLM_FALLBACK_MODEL?.trim() || '';
  if (!apiKey || !allowed.has(model.toLowerCase())) return null;
  try {
    const u = new URL(env.VLLM_FALLBACK_BASE_URL || '');
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
    const own = new URL(bridgeUrl);
    const normalizedPort = (v: URL) => v.port || (v.protocol === 'https:' ? '443' : '80');
    if ((u.protocol !== 'https:' && !(local && u.protocol === 'http:')) || u.username || u.password || u.search || u.hash || !u.pathname.replace(/\/$/, '').endsWith('/v1')) return null;
    if (u.origin === own.origin || (local && ['127.0.0.1', 'localhost', '[::1]'].includes(own.hostname) && normalizedPort(u) === normalizedPort(own))) return null;
    if (u.hostname === 'api.openai.com' || u.hostname === 'api.cloudflare.com' || u.hostname.endsWith('.workers.dev') || u.hostname.endsWith('.cloudflare.com')) return null;
    return { baseUrl: u.href.replace(/\/$/, ''), apiKey, model, provider: u.hostname === 'api.groq.com' ? 'groq' : 'independent-openai-compatible' };
  } catch { return null; }
}

export function nextUtcDay(now: number): number {
  return (Math.floor(now / 86_400_000) + 1) * 86_400_000;
}

export async function independentGptOssChat(config: IndependentGptOssConfig, payload: Record<string, unknown>, fetchImpl = globalThis.fetch): Promise<Record<string, unknown>> {
  // Only authenticated server-side configuration can select the upstream. Never follow redirects with credentials.
  const response = await fetchImpl(`${config.baseUrl}/chat/completions`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, model: config.model, stream: false }),
  });
  if (!response.ok) throw new Error(`Independent GPT-OSS HTTP ${response.status}`);
  const data = await response.json() as Record<string, unknown>;
  if (typeof data.model !== 'string' || data.model.toLowerCase() !== config.model.toLowerCase()) throw new Error('Independent GPT-OSS model mismatch');
  const choices = data.choices;
  if (!Array.isArray(choices) || !choices.length || choices[0]?.message?.role !== 'assistant') throw new Error('Independent GPT-OSS invalid response');
  return { ...data, upstream_model: data.model, upstream_provider: config.provider };
}
