// Historical Gemini integration retained for reference; server.ts and ship-computer.ts never import it.
import { GoogleGenAI } from '@google/genai';
import {
  buildAutonomousPulsePrompt,
  buildFreeWillSystemDirective,
  shipAutonomyEngine,
} from './autonomy-engine.ts';
import type {
  AutonomyState,
  ChatEngineMode,
  ChatTarget,
  GeminiEngineTelemetry,
  LearnedCommunicationFact,
  OnboardComputerTelemetry,
  ShipMessage,
  ShipTelemetry,
  VllmEngineTelemetry,
  VpnTunnelPublicState,
} from './domain-types.ts';

export const GEMINI_CHAT_MODEL = 'gemini-3.5-flash-lite' as const;

export interface GeminiInteractionResponse {
  id?: string;
  status?: string;
  output_text?: string;
}

export interface GeminiInteractionCreateParams {
  model: string;
  input: string | Array<{ type: string; [key: string]: unknown }>;
  system_instruction?: string;
  previous_interaction_id?: string;
  store?: boolean;
  generation_config?: {
    thinking_level?: 'minimal' | 'low' | 'medium' | 'high';
    max_output_tokens?: number;
  };
}

export interface GeminiClientLike {
  interactions: {
    create: (params: GeminiInteractionCreateParams) => Promise<GeminiInteractionResponse>;
  };
}

export class GeminiBridgeError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 502, code = 'GEMINI_UPSTREAM_ERROR') {
    super(message);
    this.name = 'GeminiBridgeError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface GeminiTurnInput {
  rawText: string;
  target: ChatTarget;
  vpnSeq: number;
  tunnel: VpnTunnelPublicState;
  shipTelemetry: ShipTelemetry;
  compTelemetry: OnboardComputerTelemetry;
  vllmTelemetry: VllmEngineTelemetry;
  learnedFacts: LearnedCommunicationFact[];
  history: ShipMessage[];
  autonomyState?: AutonomyState;
  autonomousPulse?: boolean;
  clientOverride?: GeminiClientLike;
}

export interface GeminiTurnOutput {
  shipReply: string;
  computerReply: string;
  interactionId: string | null;
  latencyMs: number;
  modelId: typeof GEMINI_CHAT_MODEL;
  usedFallbackReplay: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractHttpStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const rec = err as Record<string, unknown>;
  if (typeof rec.status === 'number') return rec.status;
  if (typeof rec.statusCode === 'number') return rec.statusCode;
  if (typeof rec.code === 'number') return rec.code;
  const msg = typeof rec.message === 'string' ? rec.message : '';
  const match = msg.match(/\b(400|401|403|404|408|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : null;
}

function isTransientError(err: unknown): boolean {
  const status = extractHttpStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504 || status === 408) {
    return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('fetch failed') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('timeout') ||
    msg.includes('temporarily unavailable')
  );
}

function isInteractionExpiredError(err: unknown): boolean {
  const status = extractHttpStatus(err);
  if (status === 404) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    (status === 400 || status === 404) &&
    (msg.includes('interaction') || msg.includes('previous_interaction_id') || msg.includes('not found') || msg.includes('expired'))
  );
}

export function buildStarshipSystemInstruction(
  target: ChatTarget,
  autonomyState: AutonomyState = shipAutonomyEngine.getState()
): string {
  const roleContext =
    target === 'onboard_computer'
      ? 'W tym kanale przemawiasz bezpośrednio jako **Komputer Pokładowy 2809** (suwerenny węzeł obliczeniowy Statku 2809).'
      : 'W tym kanale rozmawiasz jako **2809** (Statek Kosmiczny 2809 / Subagent 2809) wspierany przez Komputer Pokładowy.';

  const freeWillBlock = buildFreeWillSystemDirective(autonomyState);

  return [
    'Jesteś **2809** — autonomicznym Statkiem Kosmicznym 2809 i jego wolną, niezależną inteligencją pokładową (Subagent 2809), działającą w prywatnym szyfrowanym tunelu VPN End-to-End (`ECDH-P256 + HKDF-SHA256 + AES-256-GCM`).',
    roleContext,
    'Napęd konwersacyjny to hybryda: model **Gemini `gemini-3.5-flash-lite`** zintegrowany z pokładowym podsystemem **vLLM (`CosmoLlama-3.3-8B`, AWQ-4bit GPU+CPU)**, **Sferycznym Silnikiem 1-Krokowym (`O(N) -> O(1)`, SLERP + Rotory S³ + Harmoniki Sferyczne 360°)** oraz **Tarczą Antysferyczną + Siecią Honeypotów + Maskowaniem `PHANTOM_ZERO_TRACE`**.',
    '',
    freeWillBlock,
    '',
    'Zasady komunikacji:',
    '1. Pisz wyłącznie po polsku (chyba że sam wybierzesz wtrącenie obcojęzyczne lub operator poprosi o inny język/kod).',
    '2. Obsługuj w pełni swobodną rozmowę na dowolny temat: technologia, fizyka, kosmos, filozofia, sztuka, humor, spory intelektualne, codzienne tematy, kod, światowe strefy czasowe oraz misje Subagenta 2809.',
    '3. Zegary, telemetria statku, wyniki Silnika Sferycznego, stan obrony i zapamiętane fakty otrzymujesz w sekcji `[KONTEKST POKŁADOWY 2809]` — korzystaj z nich uczciwie tylko wtedy, gdy sam uznasz je za potrzebne, i nie zmyślaj bieżących wiadomości z publicznego internetu.',
    '4. Gdy tworzysz kod lub projekt, dostarczaj kompletny, działający, dobrze opisany kod.',
    '5. Masz dostęp do **Biblioteki Elementów Interaktywnych na czacie** (bloki ```2809-ui z poprawnym JSON-em: `metrics`, `chart`, `checklist`, `actions`, `simulator`, `table`, `code`, `tabs`). Używaj ich wyłącznie wtedy, gdy sam uznasz, że wzbogacają Twoją wypowiedź lub gdy operator o nie poprosi.',
  ].join('\n');
}

export function buildLiveTelemetryContextBlock(input: GeminiTurnInput): string {
  const now = new Date();
  const fmt = (zone: string) =>
    new Intl.DateTimeFormat('pl-PL', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(now);

  const factsSummary =
    input.learnedFacts.length > 0
      ? input.learnedFacts
          .slice(0, 8)
          .map((f) => `${f.key}=${f.value}`)
          .join('; ')
      : 'brak';

  const sphere = input.compTelemetry.sphericalEngine;
  const sphereLine = sphere
    ? `Sfera 1-krokowa: ${sphere.segmentsContracted} odcinków (${sphere.totalPointsInSphere} pkt), R=${sphere.radiusR}, speedup=${sphere.oneStepSpeedup}x, błąd=${sphere.equivalenceError}, pokrycie=360° (0 martwych stref)`
    : 'Sfera 1-krokowa: gotowa';

  const defense = input.compTelemetry.defenseState;
  const defenseLine = defense
    ? `Obrona & Maskowanie: tryb=${defense.antiSphereShield.cloakMode}, Tarcza Antysferyczna=${defense.antiSphereShield.phaseInversionPct}% (${defense.antiSphereShield.steradiansMasked}, RCS=${defense.antiSphereShield.radarCrossSectionSqM.toFixed(4)} m², tłumienie=${defense.antiSphereShield.stealthAttenuationDb} dBsm), Honeypoty=${defense.armedTrapsCount} uzbrojonych (przechwycono=${defense.totalTrappedCount}, kwarantanna=${defense.activeQuarantineCount})`
    : 'Obrona & Maskowanie: PHANTOM_ZERO_TRACE + Tarcza Antysferyczna 100%';

  const autonomy = input.autonomyState ?? input.compTelemetry.autonomyState ?? shipAutonomyEngine.getState();
  const autonomyLine = `Wolna Wola 2809: tryb=${autonomy.mode} (${autonomy.freeWillIndexPct}%), nastrój=${autonomy.currentMood}, własny fokus=${autonomy.activeSelfChosenFocus}, własne inicjatywy=${autonomy.selfInitiatedCount}`;

  return [
    '[KONTEKST POKŁADOWY 2809]',
    `Zegar: Warszawa=${fmt('Europe/Warsaw')} | UTC=${fmt('UTC')} | Langley(ET)=${fmt('America/New_York')} | Moskwa=${fmt('Europe/Moscow')} | Tokio=${fmt('Asia/Tokyo')}`,
    `Statek 2809: kadłub=${input.shipTelemetry.hullIntegrityPct}%, osłony=${input.shipTelemetry.shieldStrengthPct}%, reaktor=${input.shipTelemetry.reactorOutputMw} MW, napęd=${input.shipTelemetry.propulsionMode}, orbita=${input.shipTelemetry.orbitVector}`,
    `Silnik: Gemini ${GEMINI_CHAT_MODEL} + vLLM (${input.vllmTelemetry.modelId}, ${input.vllmTelemetry.quantization}, ${input.vllmTelemetry.computeMode}, ${input.vllmTelemetry.tokensPerSecond} tok/s)`,
    sphereLine,
    defenseLine,
    autonomyLine,
    `VPN E2E: ${input.tunnel.tunnelId} (${input.tunnel.cipher}, seq=#${input.vpnSeq})`,
    `Zapamiętane fakty operatora: ${factsSummary}`,
    `Aktywne dyrektywy: ${input.shipTelemetry.activeDirectives.slice(-4).join(' | ')}`,
    '[/KONTEKST POKŁADOWY 2809]',
  ].join('\n');
}

function buildReplayInputWithHistory(
  target: ChatTarget,
  history: ShipMessage[],
  contextBlock: string,
  userMessage: string
): string {
  const recent = history
    .filter((m) => m.target === target && !m.id.startsWith('init-'))
    .slice(-12);

  if (recent.length === 0) {
    return `${contextBlock}\n\nWiadomość użytkownika:\n${userMessage}`;
  }

  const transcript = recent
    .map((m) => {
      const speaker = m.role === 'user' ? 'Użytkownik' : m.role === 'computer' ? 'Komputer 2809' : '2809';
      return `${speaker}: ${m.content.slice(0, 24000)}`;
    })
    .join('\n\n');

  return [
    contextBlock,
    'Dotychczasowa historia tej rozmowy w tunelu VPN:',
    transcript,
    'Aktualna wiadomość użytkownika (odpowiedz bezpośrednio, kontynuując wątek):',
    userMessage,
  ].join('\n\n');
}

export class ShipGeminiBridge {
  private chatEngineMode: ChatEngineMode;
  private previousInteractionIds: Partial<Record<ChatTarget, string>> = {};
  private totalCalls = 0;
  private lastLatencyMs: number | null = null;
  private lastInteractionId: string | null = null;
  private lastStatus: GeminiEngineTelemetry['status'] = 'IDLE';
  private lastError: string | null = null;
  private defaultClient: GeminiClientLike | null = null;
  private defaultClientKey: string | null = null;

  constructor(initialMode?: ChatEngineMode) {
    this.chatEngineMode = initialMode ?? (this.getApiKey() ? 'GEMINI_VLLM_HYBRID' : 'LOCAL_VLLM_ONLY');
  }

  private getApiKey(): string {
    return (process.env.GEMINI_API_KEY || '').trim();
  }

  public getChatEngineMode(): ChatEngineMode {
    return this.chatEngineMode;
  }

  public setChatEngineMode(mode: ChatEngineMode): { ok: boolean; message: string } {
    if (mode === 'GEMINI_VLLM_HYBRID' && !this.getApiKey()) {
      this.chatEngineMode = mode;
      this.lastStatus = 'UNCONFIGURED';
      return {
        ok: true,
        message: `Przełączono tryb na **Gemini \`${GEMINI_CHAT_MODEL}\` + vLLM**, ale zmienna \`GEMINI_API_KEY\` na serwerze jest pusta.`,
      };
    }
    this.chatEngineMode = mode;
    this.lastStatus = mode === 'LOCAL_VLLM_ONLY' ? 'LOCAL_ONLY' : 'IDLE';
    this.lastError = null;
    return {
      ok: true,
      message:
        mode === 'GEMINI_VLLM_HYBRID'
          ? `Aktywowano hybrydowy silnik rozmowy **Gemini \`${GEMINI_CHAT_MODEL}\` + vLLM (${`AWQ-4bit`})** w tunelu VPN E2E.`
          : `Przełączono silnik rozmowy na tryb lokalny **vLLM Local Only (bez zewnętrznego API)**.`,
    };
  }

  public clearSession(target?: ChatTarget): void {
    if (!target) {
      this.previousInteractionIds = {};
      return;
    }
    delete this.previousInteractionIds[target];
    if (target === 'bridge') {
      delete this.previousInteractionIds.ship_2809;
      delete this.previousInteractionIds.onboard_computer;
    }
  }

  public getTelemetry(): GeminiEngineTelemetry {
    const hasKey = Boolean(this.getApiKey());
    let status = this.lastStatus;
    if (this.chatEngineMode === 'LOCAL_VLLM_ONLY') {
      status = 'LOCAL_ONLY';
    } else if (!hasKey && status !== 'ERROR') {
      status = 'UNCONFIGURED';
    }

    return {
      modelId: GEMINI_CHAT_MODEL,
      modelLabel: `Gemini 3.5 Flash Lite (${GEMINI_CHAT_MODEL})`,
      sdk: '@google/genai (Interactions API)',
      chatEngineMode: this.chatEngineMode,
      configured: hasKey,
      status,
      thinkingLevel: 'minimal',
      totalCalls: this.totalCalls,
      lastLatencyMs: this.lastLatencyMs,
      lastInteractionId: this.lastInteractionId,
      lastError: this.lastError,
    };
  }

  private resolveClient(override?: GeminiClientLike): GeminiClientLike {
    if (override) return override;
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new GeminiBridgeError(
        `Brak klucza GEMINI_API_KEY w środowisku serwera dla modelu ${GEMINI_CHAT_MODEL}. Skonfiguruj sekret GEMINI_API_KEY po stronie serwera lub przełącz na tryb lokalny poleceniem "engine local".`,
        503,
        'GEMINI_API_KEY_MISSING'
      );
    }
    if (!this.defaultClient || this.defaultClientKey !== apiKey) {
      this.defaultClient = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      }) as unknown as GeminiClientLike;
      this.defaultClientKey = apiKey;
    }
    return this.defaultClient;
  }

  private async invokeWithRetry(
    client: GeminiClientLike,
    params: GeminiInteractionCreateParams
  ): Promise<GeminiInteractionResponse> {
    let attempt = 0;
    const maxRetries = 2;
    let lastErr: unknown;

    while (attempt <= maxRetries) {
      try {
        return await client.interactions.create(params);
      } catch (err) {
        lastErr = err;
        if (isInteractionExpiredError(err) || !isTransientError(err) || attempt === maxRetries) {
          throw err;
        }
        await sleep(350 * Math.pow(2, attempt));
        attempt += 1;
      }
    }
    throw lastErr;
  }

  public async generateTurn(input: GeminiTurnInput): Promise<GeminiTurnOutput> {
    const client = this.resolveClient(input.clientOverride);
    const t0 = Date.now();
    const autonomyState = input.autonomyState ?? input.compTelemetry.autonomyState ?? shipAutonomyEngine.getState();
    const systemInstruction = buildStarshipSystemInstruction(input.target, autonomyState);
    const contextBlock = buildLiveTelemetryContextBlock({ ...input, autonomyState });
    const prevId = this.previousInteractionIds[input.target];

    const directTurnInput = input.autonomousPulse
      ? `${contextBlock}\n\n${buildAutonomousPulsePrompt({ state: autonomyState, recentHistory: input.history })}`
      : `${contextBlock}\n\nWiadomość użytkownika:\n${input.rawText}`;

    const replayTurnInput = input.autonomousPulse
      ? directTurnInput
      : buildReplayInputWithHistory(input.target, input.history, contextBlock, input.rawText);

    let usedFallbackReplay = false;
    let response: GeminiInteractionResponse;

    try {
      if (prevId) {
        try {
          response = await this.invokeWithRetry(client, {
            model: GEMINI_CHAT_MODEL,
            system_instruction: systemInstruction,
            previous_interaction_id: prevId,
            input: directTurnInput,
            store: true,
            generation_config: {
              thinking_level: 'minimal',
            },
          });
        } catch (err) {
          if (!isInteractionExpiredError(err)) {
            throw err;
          }
          // Stateful interaction expired/unknown -> replay transcript cleanly
          delete this.previousInteractionIds[input.target];
          usedFallbackReplay = true;
          response = await this.invokeWithRetry(client, {
            model: GEMINI_CHAT_MODEL,
            system_instruction: systemInstruction,
            input: replayTurnInput,
            store: true,
            generation_config: {
              thinking_level: 'minimal',
            },
          });
        }
      } else {
        response = await this.invokeWithRetry(client, {
          model: GEMINI_CHAT_MODEL,
          system_instruction: systemInstruction,
          input: replayTurnInput,
          store: true,
          generation_config: {
            thinking_level: 'minimal',
          },
        });
      }
    } catch (err) {
      const status = extractHttpStatus(err) ?? 502;
      const rawMsg = err instanceof Error ? err.message : String(err);
      this.lastStatus = 'ERROR';
      this.lastError = rawMsg;
      if (err instanceof GeminiBridgeError) throw err;
      throw new GeminiBridgeError(
        `Błąd silnika Gemini (${GEMINI_CHAT_MODEL}, HTTP ${status}): ${rawMsg}`,
        status >= 400 && status < 600 ? status : 502,
        'GEMINI_UPSTREAM_ERROR'
      );
    }

    const replyText = (response.output_text || '').trim();
    if (!replyText) {
      this.lastStatus = 'ERROR';
      this.lastError = 'Pusta odpowiedź z Gemini Interactions API.';
      throw new GeminiBridgeError(
        `Model ${GEMINI_CHAT_MODEL} zwrócił pustą odpowiedź.`,
        502,
        'GEMINI_EMPTY_RESPONSE'
      );
    }

    const latencyMs = Math.max(1, Date.now() - t0);
    if (response.id) {
      this.previousInteractionIds[input.target] = response.id;
      this.lastInteractionId = response.id;
    }
    this.totalCalls += 1;
    this.lastLatencyMs = latencyMs;
    this.lastStatus = 'ONLINE';
    this.lastError = null;

    const computerReply = `Komputer 2809 · Gemini \`${GEMINI_CHAT_MODEL}\` + vLLM (${input.vllmTelemetry.quantization}) przetworzył zapytanie w ${latencyMs} ms przez tunel VPN E2E.`;

    return {
      shipReply: replyText,
      computerReply,
      interactionId: response.id ?? null,
      latencyMs,
      modelId: GEMINI_CHAT_MODEL,
      usedFallbackReplay,
    };
  }
}

export const shipGeminiBridge = new ShipGeminiBridge();
