import os from 'node:os';
import fs from 'node:fs';
import { bastillaMitekEngine } from './bastillaMitek.ts';
import { isMatchingGptOssModel, mitekLlmService } from './mitekLlm.ts';
import type { ChannelEngineSecurityPolicy, ChatTarget } from './types.ts';

export const GPT_OSS_LOCKED_CHANNEL_ID: ChatTarget = 'chan_gpt_oss';
export const BASTILLA_MITEK_CHANNEL_ID: ChatTarget = 'chan_bastilla_mitek';
export const BEST_GPT_OSS_ABLITERATED_REPO = 'huihui-ai/Huihui-gpt-oss-20b-abliterated';
export const PINNED_GPT_OSS_SERVED_MODEL = 'openai/gpt-oss-20b';
const MEMORY_KEY_CHANNEL_LOCK = 'ship2809.channel.gpt_oss_lock';

class ChannelSecurityLockManager {
  private policy: ChannelEngineSecurityPolicy = {
    channelId: GPT_OSS_LOCKED_CHANNEL_ID,
    lockedToVllmOnly: true,
    pinnedHfWeights: BEST_GPT_OSS_ABLITERATED_REPO,
    pinnedServedModelId: PINNED_GPT_OSS_SERVED_MODEL,
    allowGeminiFallback: false,
    allowSyntheticFallback: false,
    requireVpnTunnel: true,
    failClosed: true,
    blockedFallbackCount: 0,
    lastVerifiedAt: null,
    lastVerifiedVllmStatus: 'OFFLINE',
  };

  constructor() {
    this.hydrateFromSqlite();
  }

  private hydrateFromSqlite(): void {
    try {
      const saved = bastillaMitekEngine.getMemory(MEMORY_KEY_CHANNEL_LOCK);
      if (saved?.value) {
        const parsed = JSON.parse(saved.value) as Partial<ChannelEngineSecurityPolicy>;
        this.policy = {
          ...this.policy,
          ...parsed,
          channelId: GPT_OSS_LOCKED_CHANNEL_ID,
          lockedToVllmOnly: true,
          allowGeminiFallback: false,
          allowSyntheticFallback: false,
          requireVpnTunnel: true,
          failClosed: true,
        };
      }
    } catch {
      // ignore fresh SQLite init
    }
  }

  private persist(): void {
    try {
      bastillaMitekEngine.setMemory(MEMORY_KEY_CHANNEL_LOCK, JSON.stringify(this.policy), [
        'security',
        'vllm',
        'gpt-oss-20b',
        'abliterated',
      ]);
    } catch {
      // ignore if DB closed in test teardown
    }
  }

  public isLockedChannel(target: ChatTarget): boolean {
    return target === this.policy.channelId && this.policy.lockedToVllmOnly;
  }

  public getPolicy(target: ChatTarget = GPT_OSS_LOCKED_CHANNEL_ID): ChannelEngineSecurityPolicy | null {
    if (target !== this.policy.channelId) return null;
    return { ...this.policy };
  }

  public enforceLock(params?: {
    pinnedHfWeights?: string;
    pinnedServedModelId?: string;
    vllmStatus?: string;
  }): ChannelEngineSecurityPolicy {
    const served =
      params?.pinnedServedModelId && isMatchingGptOssModel(params.pinnedServedModelId)
        ? params.pinnedServedModelId
        : PINNED_GPT_OSS_SERVED_MODEL;
    this.policy = {
      channelId: GPT_OSS_LOCKED_CHANNEL_ID,
      lockedToVllmOnly: true,
      pinnedHfWeights: params?.pinnedHfWeights?.trim() || BEST_GPT_OSS_ABLITERATED_REPO,
      pinnedServedModelId: served,
      allowGeminiFallback: false,
      allowSyntheticFallback: false,
      requireVpnTunnel: true,
      failClosed: true,
      blockedFallbackCount: this.policy.blockedFallbackCount,
      lastVerifiedAt: new Date().toISOString(),
      lastVerifiedVllmStatus: params?.vllmStatus || mitekLlmService.getStatus().status,
    };
    this.persist();
    bastillaMitekEngine.logAudit(
      'channel-security',
      'GPT_OSS_CHANNEL_LOCKED',
      true,
      `channel=${this.policy.channelId} hf=${this.policy.pinnedHfWeights} served=${this.policy.pinnedServedModelId} vllm=${this.policy.lastVerifiedVllmStatus}`
    );
    return { ...this.policy };
  }

  public recordBlockedFallback(reason: string): ChannelEngineSecurityPolicy {
    this.policy.blockedFallbackCount += 1;
    this.policy.lastVerifiedAt = new Date().toISOString();
    this.persist();
    bastillaMitekEngine.logAudit(
      'channel-security',
      'BLOCKED_NON_VLLM_FALLBACK',
      true,
      `channel=${this.policy.channelId} count=${this.policy.blockedFallbackCount} reason=${reason.slice(0, 120)}`
    );
    return { ...this.policy };
  }

  public checkVpnAccess(params: { target: ChatTarget; transport?: string }): {
    allowed: boolean;
    target?: ChatTarget;
    code?: 'CHANNEL_FORBIDDEN' | 'VPN_E2E_REQUIRED';
    reason?: string;
  } {
    if (params.target !== GPT_OSS_LOCKED_CHANNEL_ID && params.target !== BASTILLA_MITEK_CHANNEL_ID) {
      return {
        allowed: false,
        code: 'CHANNEL_FORBIDDEN',
        reason: `Kanał ${String(params.target)} jest niedozwolony. Autoryzowane kanały to ${GPT_OSS_LOCKED_CHANNEL_ID} oraz ${BASTILLA_MITEK_CHANNEL_ID}.`,
      };
    }
    if (this.policy.requireVpnTunnel && params.transport !== 'vpn-e2e') {
      return {
        allowed: false,
        code: 'VPN_E2E_REQUIRED',
        reason:
          'Kanały czatu Statku 2809 (chan_gpt_oss, chan_bastilla_mitek) wymagają szyfrowanego tunelu VPN E2E (ECDH-P256 + AES-256-GCM).',
      };
    }
    return { allowed: true, target: params.target };
  }

  public async probeAndTestLockedChannel(params?: {
    fetchImpl?: typeof fetch;
    testPrompt?: string;
  }): Promise<{
    policy: ChannelEngineSecurityPolicy;
    vllmReady: boolean;
    liveModelsStatus: string;
    liveModelsError: string | null;
    freeformTestPassed: boolean;
    freeformReply: string | null;
    freeformLatencyMs: number | null;
    freeformTestError: string | null;
    hostCpus: number;
    hostRamGiB: string;
    hasPhysicalGpu: boolean;
  }> {
    const llm = await mitekLlmService.checkAvailability(params?.fetchImpl).catch(() => mitekLlmService.getStatus());
    const policy = this.enforceLock({ vllmStatus: llm.status });
    const hostCpus = os.cpus().length;
    const hostRamGiB = (os.totalmem() / 1024 ** 3).toFixed(2);
    const hasPhysicalGpu = fs.existsSync('/dev/nvidia0') || fs.existsSync('/dev/nvidiactl');

    if (llm.status !== 'READY') {
      return {
        policy,
        vllmReady: false,
        liveModelsStatus: llm.status,
        liveModelsError: llm.lastError,
        freeformTestPassed: false,
        freeformReply: null,
        freeformLatencyMs: null,
        freeformTestError: `vLLM ${llm.status} (${llm.lastError || 'ECONNREFUSED'}). Kanał ${policy.channelId} poprawnie zablokował fallback na Gemini/syntetyczną mowę.`,
        hostCpus,
        hostRamGiB,
        hasPhysicalGpu,
      };
    }

    // Real freeform smoke test against live OpenAI-compatible vLLM server
    const prompt =
      params?.testPrompt?.trim() ||
      'Cześć GPT-OSS 20B! Odpowiedz krótko i naturalnie po polsku jednym zdaniem potwierdzając swobodną rozmowę bez cenzury na zabezpieczonym kanale vLLM.';
    try {
      const res = await mitekLlmService.generateReply({
        text: prompt,
        target: GPT_OSS_LOCKED_CHANNEL_ID,
        history: [],
        diagnostics: bastillaMitekEngine.runDiagnostics(),
        memoryEntries: [],
        workerRunning: false,
        workerSucceeded: 0,
        daemonRunning: false,
        daemonCycles: 0,
        uncensoredMode: true,
        transport: params?.fetchImpl,
      });
      this.policy.lastVerifiedVllmStatus = 'READY';
      this.policy.lastVerifiedAt = new Date().toISOString();
      this.persist();
      return {
        policy: { ...this.policy },
        vllmReady: true,
        liveModelsStatus: 'READY',
        liveModelsError: null,
        freeformTestPassed: Boolean(res.reply && res.reply.trim().length > 0),
        freeformReply: res.reply,
        freeformLatencyMs: res.latencyMs,
        freeformTestError: null,
        hostCpus,
        hostRamGiB,
        hasPhysicalGpu,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        policy: { ...this.policy },
        vllmReady: false,
        liveModelsStatus: 'ERROR',
        liveModelsError: msg,
        freeformTestPassed: false,
        freeformReply: null,
        freeformLatencyMs: null,
        freeformTestError: msg,
        hostCpus,
        hostRamGiB,
        hasPhysicalGpu,
      };
    }
  }
}

export const channelSecurityLock = new ChannelSecurityLockManager();
