import {
  computeShip2809ControlAdvisory,
  runSphericalNullNodeBenchmark,
} from '../src/core/spherical-null-node.ts';
import { executeShipAiTool, SHIP_AI_TOOLS } from './aiTools.ts';
import type { BastillaMitekEngine, MitekTaskKind } from './bastillaMitek.ts';
import { shipDebianOs } from './debianOsEngine.ts';
import {
  renderLocalGraphicImage,
  type LocalImageFormat,
  type LocalRenderKind,
} from './localImageRenderer.ts';
import {
  isDangerousMediaReference,
  MEDIA_ID_RE,
  sanitizeMediaCaption,
  type PrivateMediaVault,
} from './mediaVault.ts';
import { executeMitekGitHubTool, MITEK_GITHUB_TOOLS } from './mitekGitHubTools.ts';
import {
  appendMissingPdfWidgets,
  buildUnverifiedClaimWarning,
  detectUnverifiedActionClaim,
  isMutatingToolName,
  isSystemMutatingToolIsolated,
} from './mitekActionGuard.ts';
import { mitekLlmService, type MitekLlmToolDeclaration } from './mitekLlm.ts';
import { redactConfiguredSecrets } from './security.ts';
import type { ShipStateStore } from './store.ts';
import type { ChatAttachmentMeta, PropulsionMode, ToolExecutionTrace } from './types.ts';
import { visionMediaBridge, type VisionAnalysisResult } from './visionMediaBridge.ts';

export {
  appendMissingPdfWidgets,
  buildUnverifiedClaimWarning,
  detectUnverifiedActionClaim,
  isMutatingToolName,
};

const DIRECT_MITEK_TOOLS: MitekLlmToolDeclaration[] = [
  {
    type: 'function',
    name: 'mitek_memory_save',
    description:
      'Zapisuje trwały wpis (klucz i wartość) w lokalnej bazie pamięci SQLite WAL Bastilla Mitek (przeżywa restarty serwera).',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Unikalny klucz wpisu pamięci.' },
        value: { type: 'string', description: 'Wartość tekstowa do trwałego zapisania.' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Opcjonalne etykiety ułatwiające wyszukiwanie.',
        },
      },
      required: ['key', 'value'],
    },
  },
  {
    type: 'function',
    name: 'mitek_memory_list',
    description: 'Zwraca listę zapisanych wpisów z trwałej pamięci SQLite WAL Bastilla Mitek.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Maksymalna liczba wpisów do pobrania (1–100, domyślnie 25).' },
      },
    },
  },
  {
    type: 'function',
    name: 'mitek_enqueue_task',
    description:
      'Dodaje zadanie diagnostyczne lub obliczeniowe do kolejki SQLite WAL Bastilla Mitek i natychmiast je wykonuje z weryfikacją.',
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          description:
            'Typ zadania: "uda0_calibrate", "ars360_check", "algebra97_check", "ouroboros_check", "msr_check", "comm_eval", "github_sync_check" lub "diagnostics_snapshot".',
        },
        label: { type: 'string', description: 'Opcjonalna etykieta opisowa zadania.' },
        payload: { type: 'object', description: 'Opcjonalny obiekt parametrów zadania.' },
      },
      required: ['kind'],
    },
  },
  {
    type: 'function',
    name: 'ship_set_telemetry',
    description:
      'Aktualizuje parametry operacyjne Statku Kosmicznego 2809 (moc reaktora, poziom osłon, tryb napędu, integralność kadłuba, wektor orbity) w zaszyfrowanym stanie serwera.',
    parameters: {
      type: 'object',
      properties: {
        shieldStrengthPct: { type: 'number', description: 'Poziom osłon w procentach (0–100).' },
        reactorOutputMw: { type: 'number', description: 'Moc reaktora w MW (0–1200).' },
        propulsionMode: {
          type: 'string',
          enum: ['ION_CRUISE', 'ORBITAL_HOLD', 'VECTOR_THRUST', 'STANDBY'],
          description: 'Tryb napędu Statku 2809.',
        },
        hullIntegrityPct: { type: 'number', description: 'Integralność kadłuba w procentach (0–100).' },
        orbitVector: { type: 'string', description: 'Docelowy wektor orbity.' },
      },
    },
  },
  {
    type: 'function',
    name: 'null_node_run_eval',
    description:
      'Uruchamia weryfikację matematyczną i kryptograficzną Sferycznego Systemu Null-Node v2 (S², SO(3), 2/(3π), drzewo Merkle SHA-256, HMAC-SHA256) oraz wylicza zalecenia regulatora Statku 2809.',
    parameters: {
      type: 'object',
      properties: {
        sampleCount: { type: 'number', description: 'Liczba próbek strumienia Float64 (100–250000, domyślnie 10000).' },
        chunkSamples: { type: 'number', description: 'Rozmiar bloku Merkle w próbkach (domyślnie 128).' },
        injectBalancedDipole: {
          type: 'boolean',
          description: 'Jeśli true, wstrzykuje kontrolowaną anomalię dipolową w celu przetestowania detekcji.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'root_console_exec',
    description:
      'Wykonuje polecenie w SYMULOWANEJ konsoli VM /root systemu Debian 13 (Trixie) Bastilla_OS (sandbox in-memory Statku 2809 — NIE na fizycznym hoście AI Studio i NIE uruchamia prawdziwego GPU ani serwera vLLM na porcie 8100). Zwraca raport z VM oraz rzeczywisty status hosta vLLM.',
    parameters: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: 'Polecenie powłoki lub dyrektywa /root do wykonania w symulowanym sandboxie Debian 13 (Trixie).',
        },
      },
      required: ['command'],
    },
  },
];

export const MITEK_VISION_MEDIA_TOOLS: MitekLlmToolDeclaration[] = [
  {
    type: 'function',
    name: 'vision_analyze',
    description:
      'Analizuje rzeczywiste obrazy (zdjęcia, dokumenty graficzne, zrzuty ekranu, wykresy i diagramy) z prywatnego magazynu mediów za pomocą wykrytego modelu Vision pod /v1/models. Akceptuje wyłącznie zweryfikowane identyfikatory mediaId (med_...).',
    parameters: {
      type: 'object',
      properties: {
        mediaIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Lista identyfikatorów mediaId (med_...) obrazów do analizy. Jeśli pusta, używa obrazów załączonych do bieżącej wiadomości.',
        },
        prompt: {
          type: 'string',
          description: 'Szczegółowe pytanie lub instrukcja analizy wizualnej.',
        },
        detailMode: {
          type: 'string',
          enum: ['general', 'ocr', 'chart', 'diagram', 'screenshot'],
          description: 'Tryb analizy: general, ocr, chart, diagram lub screenshot.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'render_image',
    description:
      'Renderuje lokalnie rzeczywistą grafikę, wykres, diagram, mapę orbitalną lub infografikę (PNG, JPEG lub WebP) bez płatnych API i zapisuje ją w prywatnym magazynie mediów; domyślnie dołącza wyrenderowany obraz bezpośrednio do odpowiedzi czatu z podpisem.',
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['bar_chart', 'line_chart', 'radar_triangle', 'diagram', 'orbital_map', 'infographic', 'photorealistic'],
          description: 'Typ wizualizacji lokalnej (lub photorealistic — aktywne wyłącznie gdy lokalny model generowania obrazów jest dostępny).',
        },
        title: { type: 'string', description: 'Tytuł grafiki/wykresu/diagramu.' },
        subtitle: { type: 'string', description: 'Opcjonalny podtytuł.' },
        format: { type: 'string', enum: ['png', 'jpeg', 'webp'], description: 'Format pliku obrazu: png (domyślnie), jpeg lub webp.' },
        width: { type: 'number', description: 'Szerokość w pikselach (480–1400, domyślnie 860).' },
        height: { type: 'number', description: 'Wysokość w pikselach (320–1000, domyślnie 520).' },
        labels: { type: 'array', items: { type: 'string' }, description: 'Etykiety osi X / osi radaru / węzłów orbitalnych.' },
        values: { type: 'array', items: { type: 'number' }, description: 'Wartości liczbowe dla wykresu.' },
        unit: { type: 'string', description: 'Opcjonalna jednostka wartości (np. %, ms, MW).' },
        nodes: {
          type: 'array',
          items: { type: 'object' },
          description: 'Węzły diagramu: [{ id, label, sublabel }].',
        },
        edges: {
          type: 'array',
          items: { type: 'object' },
          description: 'Połączenia diagramu: [{ from, to, label }].',
        },
        metrics: {
          type: 'array',
          items: { type: 'object' },
          description: 'Metryki dla infografiki/mapy: [{ label, value, pct }].',
        },
        caption: { type: 'string', description: 'Podpis wyświetlany pod obrazem w wiadomości czatu.' },
        attachToChat: { type: 'boolean', description: 'Czy natychmiast wysłać obraz w wiadomości czatu (domyślnie true).' },
      },
      required: ['kind', 'title'],
    },
  },
  {
    type: 'function',
    name: 'send_image',
    description:
      'Wysyła rzeczywisty, wcześniej zweryfikowany obraz PNG/JPEG/WebP z prywatnego magazynu mediów bezpośrednio w wiadomości czatu wraz z podpisem, podglądem, powiększeniem i pobieraniem. Odrzuca ścieżki plików, sekrety i nieautoryzowane URL.',
    parameters: {
      type: 'object',
      properties: {
        mediaId: { type: 'string', description: 'Zweryfikowany identyfikator obrazu (med_<24hex>) z prywatnego magazynu mediów.' },
        caption: { type: 'string', description: 'Podpis obrazu w czacie.' },
      },
      required: ['mediaId'],
    },
  },
];

const DIRECT_TOOL_NAMES = new Set([
  ...DIRECT_MITEK_TOOLS.map((t) => t.name),
  ...MITEK_VISION_MEDIA_TOOLS.map((t) => t.name),
]);
const GITHUB_TOOL_NAMES = new Set(MITEK_GITHUB_TOOLS.map((t) => t.name));

const UNIQUE_SHIP_AI_TOOLS: MitekLlmToolDeclaration[] = SHIP_AI_TOOLS.filter(
  (t) => !GITHUB_TOOL_NAMES.has(t.name) && !DIRECT_TOOL_NAMES.has(t.name)
).map((t) => ({
  type: 'function',
  name: t.name,
  description: t.description,
  parameters: {
    type: 'object',
    properties: t.parameters.properties as Record<string, unknown>,
    ...(t.parameters.required ? { required: t.parameters.required } : {}),
  },
}));

export const MITEK_ALL_TOOLS: MitekLlmToolDeclaration[] = [
  ...MITEK_VISION_MEDIA_TOOLS,
  ...MITEK_GITHUB_TOOLS,
  ...UNIQUE_SHIP_AI_TOOLS,
  ...DIRECT_MITEK_TOOLS,
];

function summarizeResult(name: string, result: unknown, ok: boolean): string {
  if (!ok) {
    const errText =
      result && typeof result === 'object' && typeof (result as Record<string, unknown>).error === 'string'
        ? String((result as Record<string, unknown>).error)
        : `błąd narzędzia ${name}`;
    return errText.slice(0, 140);
  }
  if (result && typeof result === 'object') {
    const rec = result as Record<string, unknown>;
    if (typeof rec.count === 'number') return `${name}: ${rec.count} poz.`;
    if (typeof rec.status === 'string') return `${name}: ${rec.status}`;
    if (typeof rec.filename === 'string' && typeof rec.pageCount === 'number') {
      return `${rec.filename} (${rec.pageCount} str.)`;
    }
    if (typeof rec.exitCode === 'number') return `${name}: exit=${rec.exitCode}`;
  }
  return `${name}: ok`;
}

function scrubSecretsDeep(value: unknown, depth = 0): unknown {
  if (depth > 10) return value;
  if (typeof value === 'string') {
    return redactConfiguredSecrets(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubSecretsDeep(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubSecretsDeep(v, depth + 1);
    }
    return out;
  }
  return value;
}

export async function executeMitekTool(
  name: string,
  args: Record<string, unknown> = {},
  ctx: {
    mitekEngine: BastillaMitekEngine;
    store?: ShipStateStore;
    workspaceRoot?: string;
    request?: typeof fetch;
    mediaVault?: PrivateMediaVault;
    tunnelId?: string;
    attachedMediaIds?: string[];
  }
): Promise<{
  result: unknown;
  trace: ToolExecutionTrace;
  pdfWidgetJson?: string;
  attachedMedia?: ChatAttachmentMeta;
}> {
  const started = Date.now();
  const mutating = isMutatingToolName(name);
  let result: unknown;
  let ok = true;
  let pdfWidgetJson: string | undefined;
  let attachedMedia: ChatAttachmentMeta | undefined;

  try {
    if (isSystemMutatingToolIsolated(name)) {
      ok = false;
      result = {
        ok: false,
        code: 'TOOL_ISOLATED_READ_ONLY',
        error: `Narzędzie modyfikujące stan (${name}) jest odizolowane w trybie read-only (ustaw SHIP_ALLOW_MUTATING_CHAT_TOOLS=true, aby odblokować zapis).`,
      };
    } else if (name === 'mitek_memory_save') {
      const key = typeof args.key === 'string' ? args.key.trim() : '';
      const value = typeof args.value === 'string' ? args.value.trim() : '';
      const tags = Array.isArray(args.tags) ? args.tags.filter((t): t is string => typeof t === 'string') : ['llm'];
      if (!key || !value) {
        ok = false;
        result = { ok: false, error: 'Wymagane są niepuste pola key i value.' };
      } else {
        const entry = ctx.mitekEngine.setMemory(key, value, tags);
        result = { ok: true, entry };
      }
    } else if (name === 'mitek_memory_list') {
      const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.max(1, Math.min(100, Math.round(args.limit))) : 25;
      const entries = ctx.mitekEngine.listMemory(limit);
      result = { ok: true, count: entries.length, entries };
    } else if (name === 'mitek_enqueue_task') {
      const kind = (typeof args.kind === 'string' ? args.kind.trim() : '') as MitekTaskKind;
      if (!kind) {
        ok = false;
        result = { ok: false, error: 'Wymagany jest typ zadania (kind).' };
      } else {
        const payloadObj =
          args.payload && typeof args.payload === 'object' && !Array.isArray(args.payload)
            ? (args.payload as Record<string, unknown>)
            : {};
        const payload: Record<string, unknown> = {
          source: 'gpt-oss-20b',
          ...(typeof args.label === 'string' && args.label.trim() ? { label: args.label.trim() } : {}),
          ...payloadObj,
        };
        const task = ctx.mitekEngine.enqueueTask(kind, payload, 1);
        const executed = await ctx.mitekEngine.processNextTask({ retryBaseDelayMs: 5 });
        const completed = executed?.status === 'COMPLETED';
        ok = completed;
        result = {
          ok: completed,
          taskId: task.id,
          kind: task.kind,
          status: executed?.status ?? task.status,
          verified: Boolean(executed?.verified),
          result: executed?.result ?? null,
          lastError: executed?.lastError ?? null,
        };
      }
    } else if (name === 'ship_set_telemetry') {
      if (!ctx.store) {
        ok = false;
        result = { ok: false, error: 'Brak podpiętego magazynu telemetrii Statku 2809 w tym kontekście.' };
      } else {
        const validModes: PropulsionMode[] = ['ION_CRUISE', 'ORBITAL_HOLD', 'VECTOR_THRUST', 'STANDBY'];
        const patch: {
          shieldStrengthPct?: number;
          reactorOutputMw?: number;
          propulsionMode?: PropulsionMode;
          hullIntegrityPct?: number;
          orbitVector?: string;
        } = {};
        if (typeof args.shieldStrengthPct === 'number' && Number.isFinite(args.shieldStrengthPct)) {
          patch.shieldStrengthPct = Math.max(0, Math.min(100, Math.round(args.shieldStrengthPct)));
        }
        if (typeof args.reactorOutputMw === 'number' && Number.isFinite(args.reactorOutputMw)) {
          patch.reactorOutputMw = Math.max(0, Math.min(1200, Math.round(args.reactorOutputMw)));
        }
        if (typeof args.hullIntegrityPct === 'number' && Number.isFinite(args.hullIntegrityPct)) {
          patch.hullIntegrityPct = Math.max(0, Math.min(100, Math.round(args.hullIntegrityPct)));
        }
        if (typeof args.propulsionMode === 'string' && validModes.includes(args.propulsionMode as PropulsionMode)) {
          patch.propulsionMode = args.propulsionMode as PropulsionMode;
        }
        if (typeof args.orbitVector === 'string' && args.orbitVector.trim()) {
          patch.orbitVector = args.orbitVector.trim().slice(0, 80);
        }
        if (Object.keys(patch).length === 0) {
          ok = false;
          result = { ok: false, error: 'Podaj co najmniej jeden parametr telemetrii do zmiany.' };
        } else {
          const updated = ctx.store.updateShipTelemetry(patch);
          result = { ok: true, shipTelemetry: updated };
        }
      }
    } else if (name === 'null_node_run_eval') {
      const sampleCount =
        typeof args.sampleCount === 'number' && Number.isFinite(args.sampleCount)
          ? Math.max(100, Math.min(250_000, Math.round(args.sampleCount)))
          : 10_000;
      const chunkSamples =
        typeof args.chunkSamples === 'number' && Number.isFinite(args.chunkSamples)
          ? Math.max(8, Math.min(4096, Math.round(args.chunkSamples)))
          : 128;
      const injectDipoleAnomaly = Boolean(args.injectBalancedDipole);
      const report = runSphericalNullNodeBenchmark(sampleCount, {
        chunkSamples,
        injectDipoleAnomaly,
        testTamper: true,
        testForgery: true,
      });
      const shipTel = ctx.store?.getState().shipTelemetry;
      const integrityVerified =
        report.losslessRoundTrip.bitExactVerified &&
        report.merkleIntegrity.proofVerified &&
        report.hmacAuth.checkpointSignedVerified &&
        report.hmacAuth.roundTripVerified;
      const advisory = computeShip2809ControlAdvisory({
        hullIntegrityPct: shipTel?.hullIntegrityPct ?? 100,
        shieldStrengthPct: shipTel?.shieldStrengthPct ?? 96,
        reactorOutputMw: shipTel?.reactorOutputMw ?? 480,
        propulsionMode: shipTel?.propulsionMode ?? 'ION_CRUISE',
        nullBalanceResidual: report.accumulator.nullBalanceResidual,
        asymmetricNoiseResidual: report.noiseAnalysis.uncanceledAsymmetricNoiseNorm,
        dipoleAnomalyDetected: report.octantAnalysis.dipoleAnomalyDetected,
        integrityVerified,
      });
      result = {
        ok: true,
        benchmark: {
          sampleCount: report.sampleCount,
          elapsedMs: report.elapsedMs,
          dipoleAnomalyDetected: report.octantAnalysis.dipoleAnomalyDetected,
          octantContrastRatio: report.octantAnalysis.dipoleContrastRatio,
          merkleProofVerified: report.merkleIntegrity.proofVerified,
          hmacVerified: report.hmacAuth.checkpointSignedVerified && report.hmacAuth.roundTripVerified,
          report,
        },
        advisory: {
          status: advisory.status,
          recommendedShieldTrimPct: advisory.recommendedShieldTrimPct,
          recommendedDampingGain: advisory.recommendedDampingGain,
          anomalyDetected: advisory.anomalyDetected,
        },
      };
    } else if (name === 'root_console_exec') {
      const cmd = typeof args.command === 'string' ? args.command.trim() : '';
      if (!cmd) {
        ok = false;
        result = { ok: false, error: 'Podaj polecenie do wykonania w konsoli /root.' };
      } else {
        const deb = shipDebianOs.runShellCommand(cmd);
        const rep = deb.lastRootReport;
        const probesRealVllm = /\b(?:vllm|8100|ollama|nvidia|gpu|systemctl|ss|ps|curl|lsof|netstat)\b/i.test(cmd);
        const realVllm = probesRealVllm
          ? await mitekLlmService.checkAvailability().catch(() => mitekLlmService.getStatus())
          : mitekLlmService.getStatus();
        ok = (rep?.exitCode ?? 0) === 0;
        result = {
          ok,
          simulatedVm: true,
          simulatedVmNote:
            'To jest symulowana konsola VM Debian 13 (Trixie) Statku 2809; nie uruchamia fizycznej karty NVIDIA H200 ani prawdziwego procesu vLLM na hoście AI Studio.',
          realHostVllm: {
            status: realVllm.status,
            baseUrl: realVllm.baseUrl,
            modelId: realVllm.modelId,
            lastError: realVllm.lastError,
          },
          command: cmd,
          cwd: deb.cwd,
          exitCode: rep?.exitCode ?? 0,
          classification: rep?.classification ?? 'SHELL',
          summary: rep?.summary ?? '',
          stdout: deb.lastShellOutput,
          affectedSubsystems: rep?.affectedSubsystems ?? [],
        };
      }
    } else if (name === 'vision_analyze') {
      if (!ctx.mediaVault) {
        ok = false;
        result = { ok: false, code: 'MEDIA_VAULT_UNAVAILABLE', error: 'Prywatny magazyn mediów jest niedostępny.' };
      } else {
        const rawIds = Array.isArray(args.mediaIds)
          ? args.mediaIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          : [];
        const targetIds = rawIds.length > 0 ? rawIds : (ctx.attachedMediaIds ?? []);
        if (targetIds.length === 0) {
          ok = false;
          result = {
            ok: false,
            code: 'NO_MEDIA_IDS',
            error: 'Brak identyfikatorów obrazów (mediaId) do analizy Vision.',
          };
        } else {
          const modeRaw = typeof args.detailMode === 'string' ? args.detailMode : 'general';
          const detailMode: VisionAnalysisResult['detailMode'] =
            modeRaw === 'ocr' || modeRaw === 'chart' || modeRaw === 'diagram' || modeRaw === 'screenshot'
              ? modeRaw
              : 'general';
          const visionRes = await visionMediaBridge.analyzeVaultMediaIds({
            vault: ctx.mediaVault,
            mediaIds: targetIds,
            tunnelId: ctx.tunnelId || 'chan-session',
            channel: 'chan_gpt_oss',
            prompt: typeof args.prompt === 'string' ? args.prompt : undefined,
            detailMode,
            transport: ctx.request,
          });
          result = {
            ok: true,
            status: `VISION_OK (${visionRes.visionModelId})`,
            visionModelId: visionRes.visionModelId,
            latencyMs: visionRes.latencyMs,
            detailMode: visionRes.detailMode,
            imagesAnalyzed: visionRes.imagesAnalyzed,
            analysisText: visionRes.analysisText,
          };
        }
      }
    } else if (name === 'render_image') {
      if (!ctx.mediaVault) {
        ok = false;
        result = { ok: false, code: 'MEDIA_VAULT_UNAVAILABLE', error: 'Prywatny magazyn mediów jest niedostępny.' };
      } else {
        const rawKind = typeof args.kind === 'string' ? args.kind.trim().toLowerCase() : 'bar_chart';
        if (rawKind === 'photorealistic') {
          const tel = visionMediaBridge.getTelemetry();
          if (!tel.photorealisticGenAvailable || !tel.photorealisticModelId) {
            ok = false;
            result = {
              ok: false,
              code: 'LOCAL_PHOTOREALISTIC_MODEL_UNAVAILABLE',
              error:
                'Generowanie fotorealistycznych obrazów jest wyłączone: brak rzeczywistego lokalnego modelu text-to-image na /v1/models. Dostępne jest lokalne renderowanie wykresów, diagramów, map orbitalnych i infografik PNG/JPEG/WebP.',
            };
          } else {
            ok = false;
            result = {
              ok: false,
              code: 'PHOTOREALISTIC_ENDPOINT_UNVERIFIED',
              error: `Wykryty model ${tel.photorealisticModelId} nie ma zweryfikowanego lokalnego endpointu /v1/images/generations.`,
            };
          }
        } else {
          const validKinds: LocalRenderKind[] = [
            'bar_chart',
            'line_chart',
            'radar_triangle',
            'diagram',
            'orbital_map',
            'infographic',
          ];
          const kind: LocalRenderKind = validKinds.includes(rawKind as LocalRenderKind)
            ? (rawKind as LocalRenderKind)
            : 'bar_chart';
          const rawFormat = typeof args.format === 'string' ? args.format.trim().toLowerCase() : 'png';
          const format: LocalImageFormat =
            rawFormat === 'jpeg' || rawFormat === 'jpg'
              ? 'jpeg'
              : rawFormat === 'webp'
                ? 'webp'
                : 'png';
          const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim().slice(0, 80) : 'Wizualizacja 2810';
          const subtitle = typeof args.subtitle === 'string' ? args.subtitle.trim().slice(0, 110) : undefined;
          const labels = Array.isArray(args.labels)
            ? args.labels.map((x) => String(x)).slice(0, 12)
            : undefined;
          const values = Array.isArray(args.values)
            ? args.values.map((x) => Number(x)).filter((n) => Number.isFinite(n)).slice(0, 12)
            : undefined;
          const nodes = Array.isArray(args.nodes)
            ? args.nodes
                .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === 'object'))
                .slice(0, 6)
                .map((n, i) => ({
                  id: String(n.id || `n${i + 1}`).slice(0, 24),
                  label: String(n.label || `NODE ${i + 1}`).slice(0, 24),
                  ...(typeof n.sublabel === 'string' ? { sublabel: n.sublabel.slice(0, 32) } : {}),
                }))
            : undefined;
          const edges = Array.isArray(args.edges)
            ? args.edges
                .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
                .slice(0, 10)
                .map((e) => ({
                  from: String(e.from || '').slice(0, 24),
                  to: String(e.to || '').slice(0, 24),
                  ...(typeof e.label === 'string' ? { label: e.label.slice(0, 16) } : {}),
                }))
            : undefined;
          const metrics = Array.isArray(args.metrics)
            ? args.metrics
                .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
                .slice(0, 6)
                .map((m) => ({
                  label: String(m.label || 'METRYKA').slice(0, 28),
                  value: String(m.value || '—').slice(0, 24),
                  ...(typeof m.pct === 'number' && Number.isFinite(m.pct) ? { pct: m.pct } : {}),
                }))
            : undefined;

          const rendered = await renderLocalGraphicImage({
            kind,
            title,
            subtitle,
            format,
            width: typeof args.width === 'number' ? args.width : undefined,
            height: typeof args.height === 'number' ? args.height : undefined,
            labels,
            values,
            unit: typeof args.unit === 'string' ? args.unit.slice(0, 12) : undefined,
            nodes,
            edges,
            metrics,
          });

          const caption = sanitizeMediaCaption(args.caption) || `${title} (${format.toUpperCase()} · ${rendered.width}×${rendered.height})`;
          const safeSlug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || kind;
          const stored = await ctx.mediaVault.storeImage({
            buffer: rendered.buffer,
            fileName: `${safeSlug}${rendered.ext}`,
            caption,
            createdBy: 'assistant',
            ownerChannel: 'chan_gpt_oss',
            ownerTunnelId: ctx.tunnelId || 'chan-session',
            ownerScope: 'channel_shared',
            sourceKind: 'local_render',
          });

          const shouldAttach = args.attachToChat !== false;
          if (shouldAttach) {
            attachedMedia = ctx.mediaVault.toChatAttachmentMeta(stored, caption);
          }

          result = {
            ok: true,
            status: `RENDERED_${format.toUpperCase()}`,
            mediaId: stored.mediaId,
            fileName: stored.fileName,
            mimeType: stored.mimeType,
            width: stored.width,
            height: stored.height,
            sizeBytes: stored.sizeBytes,
            sha256Short: stored.sha256Short,
            caption: stored.caption,
            rendererEngine: rendered.rendererEngine,
            attachedToChat: shouldAttach,
          };
        }
      }
    } else if (name === 'send_image') {
      if (!ctx.mediaVault) {
        ok = false;
        result = { ok: false, code: 'MEDIA_VAULT_UNAVAILABLE', error: 'Prywatny magazyn mediów jest niedostępny.' };
      } else {
        const rawMediaId = typeof args.mediaId === 'string' ? args.mediaId.trim() : '';
        if (!rawMediaId || isDangerousMediaReference(rawMediaId) || !MEDIA_ID_RE.test(rawMediaId)) {
          ok = false;
          result = {
            ok: false,
            code: 'INVALID_MEDIA_REFERENCE',
            error:
              'Odrzucono żądanie send_image: dozwolone są wyłącznie zweryfikowane identyfikatory mediaId (med_<24hex>) z prywatnego magazynu mediów. Ścieżki plików, sekrety i zewnętrzne URL są zablokowane.',
          };
        } else {
          const record = ctx.mediaVault.assertAccess(rawMediaId, {
            tunnelId: ctx.tunnelId || 'chan-session',
            channel: 'chan_gpt_oss',
          });
          const caption = sanitizeMediaCaption(args.caption) || record.caption || record.fileName;
          attachedMedia = ctx.mediaVault.toChatAttachmentMeta(record, caption);
          result = {
            ok: true,
            status: 'IMAGE_ATTACHED_TO_CHAT',
            mediaId: record.mediaId,
            fileName: record.fileName,
            mimeType: record.mimeType,
            width: record.width,
            height: record.height,
            sizeBytes: record.sizeBytes,
            sha256Short: record.sha256Short,
            caption,
          };
        }
      }
    } else if (GITHUB_TOOL_NAMES.has(name)) {
      result = await executeMitekGitHubTool(name, args, {
        cwd: ctx.workspaceRoot ?? process.cwd(),
        request: ctx.request,
      });
      if (result && typeof result === 'object' && (result as Record<string, unknown>).ok === false) {
        ok = false;
      }
    } else {
      result = await executeShipAiTool(name, args, {
        workspaceRoot: ctx.workspaceRoot ?? process.cwd(),
        fetchImpl: ctx.request,
        store: ctx.store,
      });
      if (result && typeof result === 'object') {
        const rec = result as Record<string, unknown>;
        if (rec.ok === false) {
          ok = false;
        }
        if (ok && name === 'pdf_generate_project' && typeof rec.widgetJson === 'string') {
          pdfWidgetJson = rec.widgetJson;
        }
      }
    }
  } catch (err) {
    ok = false;
    result = { ok: false, error: redactConfiguredSecrets(err instanceof Error ? err.message : String(err)) };
  }

  result = scrubSecretsDeep(result);
  const durationMs = Math.max(1, Date.now() - started);
  const summary = redactConfiguredSecrets(summarizeResult(name, result, ok));
  const trace: ToolExecutionTrace = {
    name,
    ok,
    durationMs,
    summary,
    mutating,
  };

  try {
    ctx.mitekEngine.logAudit('mitek-tools', 'TOOL_EXECUTED', ok, `${name} (${durationMs}ms): ${summary}`);
  } catch {
    // ignore audit failures if DB closed
  }

  return {
    result,
    trace,
    ...(pdfWidgetJson ? { pdfWidgetJson } : {}),
    ...(attachedMedia ? { attachedMedia } : {}),
  };
}
