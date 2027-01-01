import type { ChatHistoryTurn } from './ai';
import { BASTILLA_MITEK_IDENTITY_INSTRUCTION } from './bastillaIdentity';
import { loadServerConfig, sanitizeOutput } from './config';

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const ALLOWED_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', 'local-gpt-oss']);
const PROVIDER = 'Ollama lokalna';

function resolveOllamaUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('OLLAMA_URL_INVALID');
  }
  if (
    url.protocol !== 'http:' ||
    !ALLOWED_HOSTS.has(url.hostname.toLowerCase()) ||
    (url.port !== '' && url.port !== '11434') ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '' && url.pathname !== '/')
  ) {
    throw new Error('OLLAMA_URL_NOT_ALLOWED');
  }
  return url;
}

function validateModel(model: string): string {
  if (!MODEL_ID.test(model)) throw new Error('OLLAMA_MODEL_INVALID');
  return model;
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  if (!response.ok) throw new Error(`OLLAMA_HTTP_${response.status}`);
  const value: unknown = await response.json();
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('OLLAMA_RESPONSE_INVALID');
  }
  return value as Record<string, unknown>;
}

export async function inspectOllama(
  fetcher: typeof fetch = fetch
): Promise<{
  enabled: boolean;
  reachable: boolean;
  model: string;
  modelAvailable: boolean;
  errorCode: string | null;
}> {
  const config = loadServerConfig();
  const model = config.ollamaModel;
  if (!config.ollamaEnabled) {
    return { enabled: false, reachable: false, model, modelAvailable: false, errorCode: 'OLLAMA_DISABLED' };
  }
  try {
    const base = resolveOllamaUrl(config.ollamaBaseUrl);
    validateModel(model);
    const response = await fetcher(new URL('/api/tags', base), {
      signal: AbortSignal.timeout(2500),
      redirect: 'error',
    });
    const payload = await readJson(response);
    if (!Array.isArray(payload.models)) throw new Error('OLLAMA_RESPONSE_INVALID');
    const models = payload.models;
    const modelAvailable = models.some(
      (item) =>
        Boolean(item) &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        (item as Record<string, unknown>).name === model
    );
    return { enabled: true, reachable: true, model, modelAvailable, errorCode: null };
  } catch (error) {
    return {
      enabled: true,
      reachable: false,
      model,
      modelAvailable: false,
      errorCode: error instanceof Error ? error.message : 'OLLAMA_UNREACHABLE',
    };
  }
}

export async function runOllamaChatTurn(params: {
  message: string;
  history: ChatHistoryTurn[];
}, fetcher: typeof fetch = fetch) {
  const config = loadServerConfig();
  if (!config.ollamaEnabled) throw new Error('OLLAMA_DISABLED');
  const base = resolveOllamaUrl(config.ollamaBaseUrl);
  const model = validateModel(config.ollamaModel);
  const started = Date.now();
  const history = params.history
    .filter(
      (turn) =>
        (turn.role === 'user' || turn.role === 'assistant') &&
        typeof turn.content === 'string' &&
        turn.content.trim().length > 0
    )
    .slice(-12)
    .map((turn) => ({ role: turn.role, content: turn.content.slice(-8000) }));
  const response = await fetcher(new URL('/api/chat', base), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
    body: JSON.stringify({
      model,
      stream: false,
      messages: [
        {
          role: 'system',
          content: [
            BASTILLA_MITEK_IDENTITY_INSTRUCTION,
            `Silnik tej rozmowy to lokalna instancja Ollama, model ${model}.`,
            'Tryb lokalny udostępnia wyłącznie odpowiedzi tekstowe: nie masz narzędzi, terminala, uprawnień do plików hosta ani możliwości wykonywania poleceń. Nie twierdź, że sprawdziłaś lub zmieniłaś system. Do sprawdzonych działań operator może użyć osobnych, uwierzytelnionych narzędzi aplikacji; ich uprawnienia i zgody pozostają wymagane.',
          ].join('\n\n'),
        },
        ...history,
        { role: 'user', content: params.message },
      ],
      options: { temperature: 0.4, num_predict: 1024 },
      keep_alive: '5m',
    }),
  });
  const payload = await readJson(response);
  const message = payload.message;
  if (
    !message ||
    typeof message !== 'object' ||
    Array.isArray(message) ||
    typeof (message as Record<string, unknown>).content !== 'string'
  ) {
    throw new Error('OLLAMA_RESPONSE_INVALID');
  }
  const content = sanitizeOutput((message as Record<string, string>).content.trim(), config);
  if (!content) throw new Error('OLLAMA_EMPTY_RESPONSE');
  return {
    content,
    provider: PROVIDER,
    modelId: model,
    requestedAgent: `Bastilla Mitek · ${PROVIDER}`,
    fallbackUsed: false,
    fallbackReason: null,
    needsContinuation: false,
    exclusiveEngine: true,
    latencyMs: Date.now() - started,
    executionDetails: [],
  };
}
