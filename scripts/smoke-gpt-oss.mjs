import fs from 'node:fs';
import path from 'node:path';

function readEnvBaseUrl() {
  const fromProc = (process.env.OLLAMA_BASE_URL || '').trim();
  if (fromProc) return fromProc;
  const envPath = path.join(process.cwd(), '.env');
  if (fs.existsSync(envPath)) {
    const raw = fs.readFileSync(envPath, 'utf8');
    const match = raw.match(/^\s*OLLAMA_BASE_URL\s*=\s*(.+)\s*$/m);
    if (match?.[1]) {
      return match[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return 'http://127.0.0.1:11434';
}

function assertLoopbackHttpUrl(raw) {
  const parsed = new URL(raw);
  if (parsed.protocol !== 'http:') {
    throw new Error(`Invalid OLLAMA_BASE_URL protocol: ${parsed.protocol}`);
  }
  if (!['127.0.0.1', 'localhost', '::1'].includes(parsed.hostname.toLowerCase())) {
    throw new Error(`OLLAMA_BASE_URL must point to loopback host, got ${parsed.hostname}`);
  }
  return parsed.toString().replace(/\/+$/, '');
}

const baseUrl = assertLoopbackHttpUrl(readEnvBaseUrl());
const response = await fetch(`${baseUrl}/api/chat`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    model: 'gpt-oss:20b',
    stream: false,
    think: 'low',
    messages: [{ role: 'user', content: 'Odpowiedz krótko po polsku: ile jest 7 razy 9?' }],
    options: { num_ctx: 4096, num_predict: 512 },
  }),
  redirect: 'error',
  signal: AbortSignal.timeout(300000),
});
if (!response.ok) throw new Error('Ollama HTTP ' + response.status);
const data = await response.json();
if (
  data.model !== 'gpt-oss:20b' ||
  data.done !== true ||
  data.message?.role !== 'assistant' ||
  typeof data.message.content !== 'string' ||
  !data.message.content.trim()
) {
  throw new Error('Invalid GPT-OSS 20B reply');
}
console.log('GPT-OSS 20B:', data.message.content.trim());
if (!/\b63\b/.test(data.message.content)) throw new Error('Incorrect smoke-test answer (expected 63)');
