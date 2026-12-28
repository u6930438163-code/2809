import { GEMINI_CHAT_MODEL } from './geminiChatEngine.ts';
import { mitekLlmService } from './mitekLlm.ts';
import { redactConfiguredSecrets } from './security.ts';

export { redactConfiguredSecrets };

export type ProviderName = 'gemini' | 'vllm';
export type ProviderHealthState = 'VERIFIED' | 'READY' | 'CONFIGURED' | 'OFFLINE' | 'UNCONFIGURED' | 'ERROR';

export interface ProviderState {
  provider: ProviderName;
  model: string;
  state: ProviderHealthState;
  proof: 'live_api' | 'env_config' | 'local_probe' | 'none';
  checkedAt: string | null;
  error: string | null;
}

let geminiState: ProviderState = {
  provider: 'gemini',
  model: GEMINI_CHAT_MODEL,
  state: 'UNCONFIGURED',
  proof: 'none',
  checkedAt: null,
  error: null,
};

let vllmState: ProviderState = {
  provider: 'vllm',
  model: mitekLlmService.getActiveModelId(),
  state: 'OFFLINE',
  proof: 'none',
  checkedAt: null,
  error: null,
};



export function routingEnabled(_env: NodeJS.ProcessEnv = process.env): boolean {
  return false;
}

export function fallbackEnabled(_env: NodeJS.ProcessEnv = process.env): boolean {
  return false;
}

export function recordVllmState(
  model: string | null,
  state: ProviderHealthState,
  error: string | null,
  proof: ProviderState['proof'] = 'none'
): void {
  vllmState = {
    provider: 'vllm',
    model: model || mitekLlmService.getActiveModelId(),
    state,
    proof,
    checkedAt: new Date().toISOString(),
    error: error ? redactConfiguredSecrets(error) : null,
  };
}

export function recordCompletion(provider: ProviderName, model: string): void {
  const now = new Date().toISOString();
  if (provider === 'vllm') {
    vllmState = {
      provider: 'vllm',
      model,
      state: 'VERIFIED',
      proof: 'local_probe',
      checkedAt: now,
      error: null,
    };
  }
}

export async function probeGemini(
  _transport: typeof fetch = fetch,
  _env: NodeJS.ProcessEnv = process.env
): Promise<ProviderState> {
  const now = new Date().toISOString();
  geminiState = {
    provider: 'gemini',
    model: GEMINI_CHAT_MODEL,
    state: 'UNCONFIGURED',
    proof: 'none',
    checkedAt: now,
    error: 'Gemini disabled (GPT-OSS 20B ONLY)',
  };
  return geminiState;
}

export function getProviderStatus(env: NodeJS.ProcessEnv = process.env): {
  primaryProvider: string;
  fallbackProvider: string;
  autoFallback: boolean;
  checkedAt: string;
  providers: ProviderState[];
} {
  const liveVllm = mitekLlmService.getStatus();
  const effectiveVllm: ProviderState =
    vllmState.proof === 'local_probe' && vllmState.state === 'VERIFIED'
      ? vllmState
      : {
          provider: 'vllm',
          model: liveVllm.modelId,
          state:
            liveVllm.status === 'READY'
              ? 'READY'
              : liveVllm.status === 'ERROR'
                ? 'ERROR'
                : 'OFFLINE',
          proof: liveVllm.status === 'READY' ? 'local_probe' : 'none',
          checkedAt: vllmState.checkedAt || new Date().toISOString(),
          error: liveVllm.lastError ? redactConfiguredSecrets(liveVllm.lastError, env) : null,
        };

  return {
    primaryProvider: 'vllm',
    fallbackProvider: 'none',
    autoFallback: false,
    checkedAt: new Date().toISOString(),
    providers: [effectiveVllm],
  };
}
