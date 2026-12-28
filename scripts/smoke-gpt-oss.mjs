import fs from 'node:fs';
import path from 'node:path';

function readEnvValue(key, fallback) {
  const fromProc = (process.env[key] || '').trim();
  if (fromProc) return fromProc;
  const envPath = path.join(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    const raw = fs.readFileSync(envPath, 'utf8');
    const regex = new RegExp(`^\\s*${key}\\s*=\\s*(.+)\\s*$`, 'm');
    const match = raw.match(regex);
    if (match?.[1]) {
      return match[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return fallback;
}

function assertLoopbackHttpUrl(raw) {
  const parsed = new URL(raw);
  if (parsed.protocol !== 'http:') {
    throw new Error(`Invalid VLLM_BASE_URL protocol: ${parsed.protocol}`);
  }
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname.toLowerCase())) {
    throw new Error(`VLLM_BASE_URL must point to loopback host, got ${parsed.hostname}`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

const ALLOWED_MODELS = new Set([
  'openai/gpt-oss-20b',
  'openai/gpt-oss-20b:latest',
  'gpt-oss:20b',
  'gpt-oss:20b:latest',
  'gpt-oss-20b',
]);

const baseUrl = assertLoopbackHttpUrl(readEnvValue('VLLM_BASE_URL', 'http://127.0.0.1:8100'));
const requestedModel = readEnvValue('VLLM_MODEL', 'openai/gpt-oss-20b');
const apiKey = readEnvValue('VLLM_API_KEY', '');
const headers = { 'Content-Type': 'application/json' };
if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

const modelsRes = await fetch(`${baseUrl}/v1/models`, {
  method: 'GET',
  headers,
  redirect: 'error',
  signal: AbortSignal.timeout(5000),
});
if (!modelsRes.ok) throw new Error('vLLM /v1/models HTTP ' + modelsRes.status);
const modelsJson = await modelsRes.json();
const served = (Array.isArray(modelsJson.data) ? modelsJson.data : []).find(
  (m) => typeof m?.id === 'string' && ALLOWED_MODELS.has(m.id.trim().toLowerCase())
);
const modelId = served?.id?.trim() || requestedModel;

const response = await fetch(`${baseUrl}/v1/chat/completions`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    model: modelId,
    stream: false,
    max_tokens: 512,
    temperature: 0.2,
    messages: [{ role: 'user', content: 'Odpowiedz krótko po polsku: ile jest 7 razy 9?' }],
  }),
  redirect: 'error',
  signal: AbortSignal.timeout(300000),
});
if (!response.ok) throw new Error('vLLM /v1/chat/completions HTTP ' + response.status);
const data = await response.json();
function stripHarmony(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>\s*/gi, '')
    .replace(/(?:<\|start\|>(?:assistant|system|user|developer)\s*)?<\|channel\|>analysis<\|message\|>[\s\S]*?(?=<\|(?:end|start|channel|return)\|>|$)/gi, '')
    .replace(/(?:<\|start\|>(?:assistant|system|user|developer)\s*)?<\|channel\|>(?:final|commentary)(?:\s+[^<|]*)?<\|message\|>/gi, '')
    .replace(/<\|start\|>(?:assistant|system|user|developer)\s*/gi, '')
    .replace(/<\|(?:start|end|return|channel|message|constrain|call|assistant|user|system|thought)[^|>]*\|>/gi, '')
    .trim();
}

const msg = data?.choices?.[0]?.message;
const rawContent = typeof msg?.content === 'string' && msg.content.trim() ? msg.content : msg?.reasoning_content;
const content = stripHarmony(rawContent);
if (
  !content ||
  (typeof data.model === 'string' && !ALLOWED_MODELS.has(data.model.trim().toLowerCase()))
) {
  throw new Error('Invalid GPT-OSS 20B (vLLM) reply');
}
console.log(`GPT-OSS 20B (vLLM ${modelId}):`, content);
if (!/\b63\b/.test(content)) throw new Error('Incorrect smoke-test answer (expected 63)');
