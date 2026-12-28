import { isMatchingGptOssModel, resolveLocalVllmBaseUrl } from './mitekLlm.ts';
import {
  isDangerousMediaReference,
  MEDIA_ID_RE,
  type PrivateMediaVault,
  type VaultMediaRecord,
} from './mediaVault.ts';
import { redactConfiguredSecrets } from './security.ts';
import type { ChatTarget, VisionMediaBridgeTelemetry } from './types.ts';

const MAX_VISION_IMAGES_PER_CALL = 4;
const MAX_SINGLE_VISION_IMAGE_BYTES = 10 * 1024 * 1024;

export interface DiscoveredVllmModelEntry {
  id: string;
  ownedBy: string | null;
  upstreamModel: string | null;
  role: 'conversational' | 'vision_only' | 'image_generation' | 'other';
  supportsChat: boolean;
  supportsVision: boolean;
  supportsImageGeneration: boolean;
}

export interface VisionAnalysisInputImage {
  mediaId: string;
  fileName: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  buffer: Buffer;
  width: number;
  height: number;
}

export interface VisionAnalysisResult {
  ok: boolean;
  visionModelId: string;
  endpointUrl: string;
  latencyMs: number;
  imagesAnalyzed: Array<{
    mediaId: string;
    fileName: string;
    mimeType: string;
    width: number;
    height: number;
  }>;
  analysisText: string;
  detailMode: 'general' | 'ocr' | 'chart' | 'diagram' | 'screenshot';
}

function classifyVllmModel(raw: {
  id?: string;
  owned_by?: string;
  upstream_model?: string;
  role?: string;
  capabilities?: {
    chat?: boolean;
    vision?: boolean;
    image_generation?: boolean;
  };
}): DiscoveredVllmModelEntry | null {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return null;
  const lower = id.toLowerCase();

  const explicitVision = raw.capabilities?.vision === true || raw.role === 'vision_only';
  const explicitImgGen = raw.capabilities?.image_generation === true || raw.role === 'image_generation';
  const isChatGptOss = isMatchingGptOssModel(id);

  const heuristicVision =
    !isChatGptOss &&
    /(?:vision|llava|pixtral|qwen.*vl|internvl|moondream|llama-4-scout|llama-3\.2-.*vision|gemma-3|minicpm-v|molmo|idefics|phi-3\.5-vision)/i.test(
      lower
    );

  const heuristicImgGen =
    !isChatGptOss &&
    /(?:flux|stable-diffusion|sdxl|text-to-image|dreamshaper|kandinsky|diffusers)/i.test(lower);

  const supportsVision = explicitVision || heuristicVision;
  const supportsImageGeneration = explicitImgGen || heuristicImgGen;
  const supportsChat = isChatGptOss && raw.capabilities?.chat !== false;

  const role: DiscoveredVllmModelEntry['role'] = isChatGptOss
    ? 'conversational'
    : supportsVision
      ? 'vision_only'
      : supportsImageGeneration
        ? 'image_generation'
        : 'other';

  return {
    id,
    ownedBy: typeof raw.owned_by === 'string' ? raw.owned_by : null,
    upstreamModel: typeof raw.upstream_model === 'string' ? raw.upstream_model : null,
    role,
    supportsChat,
    supportsVision,
    supportsImageGeneration,
  };
}

function buildVllmAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const apiKey = (process.env.VLLM_API_KEY || '').trim();
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  return headers;
}

function buildVisionSystemPrompt(detailMode: VisionAnalysisResult['detailMode']): string {
  const focusByMode: Record<VisionAnalysisResult['detailMode'], string> = {
    general:
      'Opisz dokładnie wszystkie widoczne elementy: obiekty, kolory, kompozycję, widoczny tekst/etykiety, liczby oraz ewentualne wykresy lub schematy.',
    ocr:
      'Skup się przede wszystkim na dokładnym przepisaniu całego widocznego tekstu, etykiet, tabel, nagłówków i wartości liczbowych z zachowaniem struktury.',
    chart:
      'Przeanalizuj dokładnie wykres: tytuł, osie X/Y, jednostki, wartości słupków/punktów, serię danych, trendy, maksima, minima i wnioski.',
    diagram:
      'Opisz wszystkie węzły, bloki, etykiety, kierunki połączeń/strzałek, warstwy architektury i przepływ danych widoczny na diagramie.',
    screenshot:
      'Opisz szczegółowo zawartość zrzutu ekranu: interfejs, nagłówki, statusy, komunikaty błędów, metryki, przyciski i widoczne dane.',
  };

  return [
    'Jesteś precyzyjnym modułem analizy wizyjnej (REAL VISION) dla systemu GPT-OSS 20B (Statek 2810).',
    focusByMode[detailMode],
    'Nigdy nie zmyślaj elementów, których nie widać na obrazie. Jeśli tekst jest nieczytelny, napisz to wprost. Odpowiadaj zwięźle i konkretnie po polsku.',
  ].join(' ');
}

export class VisionMediaBridgeService {
  private discoveredModels: DiscoveredVllmModelEntry[] = [];
  private chatModelId: string | null = null;
  private visionModelId: string | null = null;
  private photorealisticModelId: string | null = null;
  private lastDiscoveryAt: string | null = null;
  private lastDiscoveryError: string | null = null;
  private visionVerifiedLive = false;
  private totalVisionCalls = 0;
  private lastVisionLatencyMs: number | null = null;
  private lastVisionError: string | null = null;

  public parseModelsListPayload(payload: unknown): {
    models: DiscoveredVllmModelEntry[];
    chatModelId: string | null;
    visionModelId: string | null;
    photorealisticModelId: string | null;
  } {
    const rawList =
      payload && typeof payload === 'object' && Array.isArray((payload as { data?: unknown[] }).data)
        ? ((payload as { data: unknown[] }).data as Array<Record<string, unknown>>)
        : [];

    const models = rawList
      .map((item) => classifyVllmModel(item as Parameters<typeof classifyVllmModel>[0]))
      .filter((entry): entry is DiscoveredVllmModelEntry => entry !== null);

    const chatModel = models.find((m) => m.supportsChat) ?? null;
    const visionModel = models.find((m) => m.supportsVision) ?? null;
    const imgGenModel = models.find((m) => m.supportsImageGeneration) ?? null;

    return {
      models,
      chatModelId: chatModel?.id ?? null,
      visionModelId: visionModel?.id ?? null,
      photorealisticModelId: imgGenModel?.id ?? null,
    };
  }

  public async discoverModels(
    transport: typeof fetch = globalThis.fetch,
    baseUrlOverride?: string
  ): Promise<VisionMediaBridgeTelemetry> {
    try {
      const baseUrl = resolveLocalVllmBaseUrl(baseUrlOverride);
      const res = await transport(`${baseUrl}/v1/models`, {
        method: 'GET',
        headers: buildVllmAuthHeaders(),
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        throw new Error(`/v1/models zwrócił HTTP ${res.status}`);
      }
      const data = (await res.json()) as unknown;
      const parsed = this.parseModelsListPayload(data);
      this.discoveredModels = parsed.models;
      this.chatModelId = parsed.chatModelId;
      this.visionModelId = parsed.visionModelId;
      this.photorealisticModelId = parsed.photorealisticModelId;
      this.lastDiscoveryAt = new Date().toISOString();
      this.lastDiscoveryError = null;
    } catch (err) {
      this.lastDiscoveryAt = new Date().toISOString();
      this.lastDiscoveryError = redactConfiguredSecrets(err instanceof Error ? err.message : String(err));
    }
    return this.getTelemetry();
  }

  public getTelemetry(): VisionMediaBridgeTelemetry {
    let baseUrl = 'http://127.0.0.1:8100';
    try {
      baseUrl = resolveLocalVllmBaseUrl();
    } catch {
      // keep default display
    }
    return {
      vllmBaseUrl: baseUrl,
      conversationalModelId: this.chatModelId ?? 'openai/gpt-oss-20b',
      visionModelId: this.visionModelId,
      visionAvailable: Boolean(this.visionModelId),
      visionVerifiedLive: this.visionVerifiedLive,
      localRendererAvailable: true,
      localRendererFormats: ['image/png', 'image/jpeg', 'image/webp'],
      photorealisticGenAvailable: Boolean(this.photorealisticModelId),
      photorealisticModelId: this.photorealisticModelId,
      discoveredModels: this.discoveredModels.map((m) => ({
        id: m.id,
        role: m.role,
        supportsChat: m.supportsChat,
        supportsVision: m.supportsVision,
        supportsImageGeneration: m.supportsImageGeneration,
      })),
      totalVisionCalls: this.totalVisionCalls,
      lastVisionLatencyMs: this.lastVisionLatencyMs,
      lastDiscoveryAt: this.lastDiscoveryAt,
      lastError: this.lastVisionError || this.lastDiscoveryError,
    };
  }

  public async analyzeImages(params: {
    images: VisionAnalysisInputImage[];
    prompt?: string;
    detailMode?: VisionAnalysisResult['detailMode'];
    transport?: typeof fetch;
    baseUrlOverride?: string;
  }): Promise<VisionAnalysisResult> {
    const transport = params.transport ?? globalThis.fetch;
    if (!this.visionModelId) {
      await this.discoverModels(transport, params.baseUrlOverride);
    }
    if (!this.visionModelId) {
      throw new Error(
        `Brak wykrytego modelu Vision pod ${resolveLocalVllmBaseUrl(params.baseUrlOverride)}/v1/models. Zweryfikuj konfigurację serwera vLLM.`
      );
    }

    const bounded = params.images.slice(0, MAX_VISION_IMAGES_PER_CALL);
    if (bounded.length === 0) {
      throw new Error('Nie przekazano żadnych zweryfikowanych obrazów do analizy Vision.');
    }

    const detailMode = params.detailMode ?? 'general';
    const userPrompt = (
      params.prompt?.trim() ||
      `Przeanalizuj dokładnie przekazane obrazy (${bounded.length}) w kolejności #1..#${bounded.length}.`
    ).slice(0, 2000);

    const contentParts: Array<Record<string, unknown>> = [
      {
        type: 'text',
        text: `${userPrompt}\n\nLista obrazów:\n${bounded
          .map((img, i) => `#${i + 1}: ${img.fileName} (${img.mimeType}, ${img.width}x${img.height})`)
          .join('\n')}`,
      },
    ];

    for (const img of bounded) {
      if (img.buffer.length > MAX_SINGLE_VISION_IMAGE_BYTES) {
        throw new Error(`Obraz „${img.fileName}” przekracza limit 10 MB dla analizy Vision.`);
      }
      contentParts.push({
        type: 'image_url',
        image_url: {
          url: `data:${img.mimeType};base64,${img.buffer.toString('base64')}`,
        },
      });
    }

    const baseUrl = resolveLocalVllmBaseUrl(params.baseUrlOverride);
    const endpointUrl = `${baseUrl}/v1/chat/completions`;
    const started = Date.now();

    const response = await transport(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...buildVllmAuthHeaders(),
      },
      redirect: 'error',
      body: JSON.stringify({
        model: this.visionModelId,
        max_tokens: 1200,
        temperature: 0.2,
        messages: [
          { role: 'system', content: buildVisionSystemPrompt(detailMode) },
          { role: 'user', content: contentParts },
        ],
      }),
      signal: AbortSignal.timeout(45_000),
    });

    const latencyMs = Math.max(1, Date.now() - started);
    const rawText = await response.text();
    if (!response.ok) {
      const errMsg = redactConfiguredSecrets(`Vision HTTP ${response.status}: ${rawText.slice(0, 240)}`);
      this.lastVisionError = errMsg;
      throw new Error(errMsg);
    }

    const data = JSON.parse(rawText) as {
      model?: string;
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const analysisText = String(data.choices?.[0]?.message?.content ?? '').trim();
    if (!analysisText) {
      this.lastVisionError = 'Model Vision zwrócił pustą odpowiedź.';
      throw new Error('Model Vision zwrócił pustą odpowiedź.');
    }

    this.totalVisionCalls += 1;
    this.lastVisionLatencyMs = latencyMs;
    this.lastVisionError = null;
    this.visionVerifiedLive = true;

    return {
      ok: true,
      visionModelId: typeof data.model === 'string' && data.model.trim() ? data.model.trim() : this.visionModelId,
      endpointUrl,
      latencyMs,
      imagesAnalyzed: bounded.map((img) => ({
        mediaId: img.mediaId,
        fileName: img.fileName,
        mimeType: img.mimeType,
        width: img.width,
        height: img.height,
      })),
      analysisText: redactConfiguredSecrets(analysisText),
      detailMode,
    };
  }

  public async analyzeVaultMediaIds(params: {
    vault: PrivateMediaVault;
    mediaIds: string[];
    tunnelId: string;
    channel?: ChatTarget;
    prompt?: string;
    detailMode?: VisionAnalysisResult['detailMode'];
    transport?: typeof fetch;
    baseUrlOverride?: string;
  }): Promise<VisionAnalysisResult> {
    if (!Array.isArray(params.mediaIds) || params.mediaIds.length === 0) {
      throw new Error('Podaj co najmniej jeden prawidłowy identyfikator obrazu (mediaId).');
    }

    const images: VisionAnalysisInputImage[] = [];
    for (const rawId of params.mediaIds.slice(0, MAX_VISION_IMAGES_PER_CALL)) {
      if (typeof rawId !== 'string' || isDangerousMediaReference(rawId) || !MEDIA_ID_RE.test(rawId.trim())) {
        throw new Error(
          `Odrzucono niedozwolone odwołanie do obrazu („${String(rawId).slice(0, 60)}”): dozwolone są wyłącznie identyfikatory z prywatnego magazynu mediów (med_...).`
        );
      }
      const { record, buffer } = params.vault.readImageForSession(rawId.trim(), {
        tunnelId: params.tunnelId,
        channel: params.channel ?? 'chan_gpt_oss',
      });
      images.push({
        mediaId: record.mediaId,
        fileName: record.fileName,
        mimeType: record.mimeType,
        buffer,
        width: record.width,
        height: record.height,
      });
    }

    return this.analyzeImages({
      images,
      prompt: params.prompt,
      detailMode: params.detailMode,
      transport: params.transport,
      baseUrlOverride: params.baseUrlOverride,
    });
  }
}

export function formatVisionReportForGptOss(
  result: VisionAnalysisResult,
  attachedRecords?: VaultMediaRecord[]
): string {
  const header = `[REAL VISION REPORT · model=${result.visionModelId} · latency=${result.latencyMs}ms · images=${result.imagesAnalyzed.length}]`;
  const list = result.imagesAnalyzed
    .map((img, i) => {
      const cap = attachedRecords?.[i]?.caption ? ` · podpis: ${attachedRecords[i].caption}` : '';
      return `  #${i + 1} [${img.mediaId}] ${img.fileName} (${img.mimeType}, ${img.width}x${img.height})${cap}`;
    })
    .join('\n');
  return `${header}\n${list}\n\nRozpoznanie wizualne:\n${result.analysisText}`;
}

export const visionMediaBridge = new VisionMediaBridgeService();
