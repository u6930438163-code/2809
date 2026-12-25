import {
  computeShip2809ControlAdvisory,
  runSphericalNullNodeBenchmark,
} from '../src/core/spherical-null-node.ts';
import { executeShipAiTool, SHIP_AI_TOOLS } from './aiTools.ts';
import { bastillaMitekEngine, type BastillaMitekEngine, type MitekTaskKind } from './bastillaMitek.ts';
import { bastillaSphericalDaemon } from './bastilla-spherical-daemon.ts';
import { bastillaMitekWorker } from './bastilla-mitek-worker.ts';
import { bastillaGitHubAutoSync } from './githubAutoSync.ts';
import { executeMitekGitHubTool, MITEK_GITHUB_TOOLS } from './mitekGitHubTools.ts';
import {
  appendMissingPdfWidgets,
  buildUnverifiedClaimWarning,
  detectUnverifiedActionClaim,
  isMutatingToolName,
} from './mitekActionGuard.ts';
import type { MitekLlmToolDeclaration } from './mitekLlm.ts';
import { scrubSecretsFromText } from './bastillaSubagent.ts';
import type { ShipStateStore } from './store.ts';
import type { PropulsionMode, ToolExecutionTrace } from './types.ts';

export {
  appendMissingPdfWidgets,
  buildUnverifiedClaimWarning,
  detectUnverifiedActionClaim,
  isMutatingToolName,
};

const GITHUB_TOOL_NAMES = new Set(MITEK_GITHUB_TOOLS.map((t) => t.name));

const ALLOWED_MITEK_TASK_KINDS: ReadonlyArray<MitekTaskKind> = [
  'uda0_calibrate',
  'ars360_check',
  'algebra97_check',
  'ouroboros_check',
  'msr_check',
  'comm_eval',
  'diagnostics_snapshot',
  'github_sync_check',
];

const ALLOWED_PROPULSION_MODES: ReadonlyArray<PropulsionMode> = [
  'ION_CRUISE',
  'ORBITAL_HOLD',
  'VECTOR_THRUST',
  'STANDBY',
];

export const MITEK_DIRECT_TOOLS: MitekLlmToolDeclaration[] = [
  {
    type: 'function',
    name: 'mitek_enqueue_task',
    description:
      'Dodaje prawdziwe zadanie do kolejki SQLite WAL (bastilla-mitek-worker) i natychmiast je wykonuje oraz weryfikuje. Używaj zamiast udawać, że uruchomiłaś diagnostykę/kalibrację.',
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: [...ALLOWED_MITEK_TASK_KINDS],
          description: 'Typ zadania do wykonania w kolejce SQLite WAL.',
        },
        label: {
          type: 'string',
          description: 'Opcjonalny opis lub etykieta zadania.',
        },
      },
      required: ['kind'],
    },
  },
  {
    type: 'function',
    name: 'mitek_memory_save',
    description:
      'Zapisuje rzeczywisty wpis klucz-wartość w trwałej pamięci SQLite WAL (tabela mitek_memory). Przeżywa restarty serwera.',
    parameters: {
      type: 'object',
      properties: {
        key: { type: 'string', description: 'Unikalny krótki klucz pamięci (maks. 128 znaków).' },
        value: { type: 'string', description: 'Wartość do trwałego zapisania.' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Opcjonalne tagi.',
        },
      },
      required: ['key', 'value'],
    },
  },
  {
    type: 'function',
    name: 'mitek_memory_list',
    description: 'Odczytuje zapisane wpisy z trwałej pamięci SQLite WAL (tabela mitek_memory).',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Maksymalna liczba wpisów (1–50, domyślnie 25).' },
      },
    },
  },
  {
    type: 'function',
    name: 'ship_set_telemetry',
    description:
      'Rzeczywiście zmienia parametry operacyjne Statku Kosmicznego 2809 w trwałym stanie serwera (tryb napędu, osłony 0-100%, moc reaktora 100-1200 MW, wektor orbity).',
    parameters: {
      type: 'object',
      properties: {
        propulsionMode: {
          type: 'string',
          enum: [...ALLOWED_PROPULSION_MODES],
          description: 'Nowy tryb napędu.',
        },
        shieldStrengthPct: {
          type: 'number',
          description: 'Nowy poziom osłon (0–100%).',
        },
        reactorOutputMw: {
          type: 'number',
          description: 'Nowa moc reaktora (100–1200 MW).',
        },
        orbitVector: {
          type: 'string',
          description: 'Nowy wektor orbity (np. "LEO-2809-SYNC", maks. 64 znaki).',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'null_node_run_eval',
    description:
      'Uruchamia rzeczywisty silnik sferyczny Null-Node v2 (src/core/spherical-null-node.ts): analiza 8 oktantów S², niezmienniczość SO(3), zbieżność 2/(3π), drzewo Merkle SHA-256, HMAC-SHA256 NN28 v2 oraz ograniczony regulator Statku 2809.',
    parameters: {
      type: 'object',
      properties: {
        sampleCount: {
          type: 'number',
          description: 'Liczba próbek na sferze S² (100–200000, domyślnie 10000).',
        },
        chunkSamples: {
          type: 'number',
          description: 'Rozmiar paczki dla drzewa Merkle (16–16384, domyślnie 512).',
        },
        injectBalancedDipole: {
          type: 'boolean',
          description: 'Czy wstrzyknąć zrównoważoną anomalię dipolową w test oktantów.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'ship_run_diagnostics',
    description:
      'Zwraca pełny, aktualny stan wszystkich rzeczywistych podsystemów Statku 2809 i Bastilla Mitek (telemetria, worker, demon sferyczny, kolejka SQLite, pamięć, GitHub Auto-Sync).',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
];

// Deduplicated union: 13 MITEK_GITHUB_TOOLS + 17 unique SHIP_AI_TOOLS + 6 MITEK_DIRECT_TOOLS = 36 real tools
const shipAiUniqueTools: MitekLlmToolDeclaration[] = SHIP_AI_TOOLS.filter(
  (t) => !GITHUB_TOOL_NAMES.has(t.name)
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
  ...MITEK_GITHUB_TOOLS,
  ...shipAiUniqueTools,
  ...MITEK_DIRECT_TOOLS,
];

export function summarizeToolResult(name: string, result: unknown): string {
  if (!result || typeof result !== 'object') {
    return result === undefined ? 'brak wyniku' : String(result).slice(0, 120);
  }
  const rec = result as Record<string, unknown>;
  if (rec.ok === false) {
    const errText = typeof rec.error === 'string' ? rec.error : 'błąd wykonania';
    return scrubSecretsFromText(errText).slice(0, 140);
  }
  switch (name) {
    case 'mitek_enqueue_task': {
      const id = typeof rec.id === 'string' ? rec.id : '—';
      const status = typeof rec.status === 'string' ? rec.status : '—';
      const kind = typeof rec.kind === 'string' ? rec.kind : '';
      return `zadanie ${id} (${kind}) → ${status}`;
    }
    case 'mitek_memory_save': {
      const entry = rec.entry as Record<string, unknown> | undefined;
      return `zapisano ${String(entry?.key ?? rec.key ?? 'klucz')} w SQLite WAL`;
    }
    case 'mitek_memory_list': {
      return `odczytano ${String(rec.count ?? (Array.isArray(rec.entries) ? rec.entries.length : 0))} wpisów`;
    }
    case 'ship_set_telemetry': {
      const t = rec.shipTelemetry as Record<string, unknown> | undefined;
      if (!t) return 'zaktualizowano telemetrię';
      return `napęd=${String(t.propulsionMode)}, osłony=${String(t.shieldStrengthPct)}%, reaktor=${String(t.reactorOutputMw)} MW`;
    }
    case 'null_node_run_eval': {
      const adv = rec.advisory as Record<string, unknown> | undefined;
      const bench = rec.benchmark as Record<string, unknown> | undefined;
      return `próbek=${String(bench?.sampleCount ?? '—')}, status=${String(adv?.status ?? 'OK')}, kontrast=${String(bench?.octantContrastRatio ?? '—')}×`;
    }
    case 'workspace_write_file':
    case 'workspace_patch_file': {
      const chg = typeof rec.changeId === 'string' ? rec.changeId : '';
      return `${String(rec.path ?? 'plik')}${chg ? ` (snapshot ${chg})` : ''}`;
    }
    case 'workspace_read_file':
      return `odczytano ${String(rec.path ?? 'plik')} (${String(rec.size ?? 0)} B)`;
    case 'workspace_list_files':
      return `${String(Array.isArray(rec.entries) ? rec.entries.length : 0)} pozycji w ${String(rec.path ?? '/')}`;
    case 'workspace_search_code':
      return `${String(Array.isArray(rec.matches) ? rec.matches.length : 0)} trafień`;
    case 'project_run_check':
      return `check=${String(rec.check ?? '')} exit=${String(rec.exitCode ?? 'ok')}`;
    case 'pdf_generate_project':
      return `${String(rec.filename ?? 'dokument.pdf')} (${String(rec.pageCount ?? '?')} str.)`;
    case 'db_save_knowledge': {
      const entry = rec.entry as Record<string, unknown> | undefined;
      return `zapisano wpis ${String(entry?.id ?? '')}`;
    }
    case 'github_write_file': {
      const sha = typeof rec.commitSha === 'string' ? rec.commitSha.slice(0, 8) : '';
      return `${String(rec.status ?? 'OK')}${sha ? ` (${sha})` : ''}`;
    }
    case 'github_set_auto_sync':
      return `auto-sync enabled=${String(rec.enabled ?? '')}`;
    case 'github_list_commits':
      return `${String(Array.isArray(rec.commits) ? rec.commits.length : 0)} commitów`;
    case 'github_sync_check':
      return `status=${String(rec.status ?? 'OK')}`;
    case 'internet_web_search': {
      const record = rec.record as Record<string, unknown> | undefined;
      return `${String(Array.isArray(record?.sources) ? record.sources.length : 0)} źródeł`;
    }
    default:
      return typeof rec.status === 'string' ? rec.status.slice(0, 100) : 'wykonano';
  }
}

export interface ExecuteMitekToolContext {
  store?: ShipStateStore;
  mitekEngine?: BastillaMitekEngine;
  fetchImpl?: typeof fetch;
  workspaceRoot?: string;
}

export interface ExecutedMitekToolOutcome {
  result: unknown;
  trace: ToolExecutionTrace;
  pdfWidgetJson?: string;
}

export async function executeMitekTool(
  name: string,
  rawArgs: Record<string, unknown> = {},
  ctx: ExecuteMitekToolContext = {}
): Promise<ExecutedMitekToolOutcome> {
  const started = Date.now();
  const mitekEngine = ctx.mitekEngine ?? bastillaMitekEngine;
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
  let result: unknown;

  try {
    if (GITHUB_TOOL_NAMES.has(name)) {
      result = await executeMitekGitHubTool(name, args, {
        request: ctx.fetchImpl,
        cwd: ctx.workspaceRoot,
      });
    } else if (name === 'mitek_enqueue_task') {
      const rawKind = typeof args.kind === 'string' ? args.kind.trim().toLowerCase() : '';
      if (!ALLOWED_MITEK_TASK_KINDS.includes(rawKind as MitekTaskKind)) {
        result = {
          ok: false,
          error: `Nieznany typ zadania „${rawKind}”. Dozwolone: ${ALLOWED_MITEK_TASK_KINDS.join(', ')}.`,
        };
      } else {
        const task = mitekEngine.enqueueTask(rawKind as MitekTaskKind, {
          source: 'chat-tool',
          ...(typeof args.label === 'string' && args.label.trim() ? { label: args.label.trim().slice(0, 120) } : {}),
        });
        const executed = ctx.mitekEngine
          ? await mitekEngine.processNextTask()
          : await bastillaMitekWorker.tick();
        const finalTask = mitekEngine.getTask(task.id) ?? executed ?? task;
        result = {
          ok: finalTask.status === 'COMPLETED',
          id: finalTask.id,
          kind: finalTask.kind,
          status: finalTask.status,
          verified: finalTask.verified,
          attempts: finalTask.attempts,
          lastError: finalTask.lastError,
          result: finalTask.result,
        };
      }
    } else if (name === 'mitek_memory_save') {
      const key = typeof args.key === 'string' ? args.key.trim() : '';
      const value = typeof args.value === 'string' ? args.value.trim() : '';
      if (!key || !value) {
        result = { ok: false, error: 'Wymagane są niepuste pola key oraz value.' };
      } else {
        const tags = Array.isArray(args.tags)
          ? args.tags.filter((t): t is string => typeof t === 'string').slice(0, 12)
          : ['chat-tool'];
        const entry = mitekEngine.setMemory(key, value.slice(0, 4000), tags);
        result = { ok: true, entry };
      }
    } else if (name === 'mitek_memory_list') {
      const limit =
        typeof args.limit === 'number' && Number.isFinite(args.limit)
          ? Math.max(1, Math.min(50, Math.round(args.limit)))
          : 25;
      const entries = mitekEngine.listMemory(limit);
      result = { ok: true, count: entries.length, entries };
    } else if (name === 'ship_set_telemetry') {
      if (!ctx.store) {
        result = { ok: false, error: 'Brak podpiętego magazynu stanu Statku 2809.' };
      } else {
        const patch: Partial<{
          propulsionMode: PropulsionMode;
          shieldStrengthPct: number;
          reactorOutputMw: number;
          orbitVector: string;
        }> = {};
        if (typeof args.propulsionMode === 'string') {
          const mode = args.propulsionMode.trim().toUpperCase() as PropulsionMode;
          if (!ALLOWED_PROPULSION_MODES.includes(mode)) {
            result = {
              ok: false,
              error: `Nieprawidłowy propulsionMode. Dozwolone: ${ALLOWED_PROPULSION_MODES.join(', ')}.`,
            };
          } else {
            patch.propulsionMode = mode;
          }
        }
        if (!result && typeof args.shieldStrengthPct === 'number' && Number.isFinite(args.shieldStrengthPct)) {
          patch.shieldStrengthPct = Math.max(0, Math.min(100, Math.round(args.shieldStrengthPct)));
        }
        if (!result && typeof args.reactorOutputMw === 'number' && Number.isFinite(args.reactorOutputMw)) {
          patch.reactorOutputMw = Math.max(100, Math.min(1200, Math.round(args.reactorOutputMw)));
        }
        if (!result && typeof args.orbitVector === 'string' && args.orbitVector.trim()) {
          patch.orbitVector = args.orbitVector.trim().slice(0, 64);
        }
        if (!result) {
          if (Object.keys(patch).length === 0) {
            result = {
              ok: false,
              error: 'Podaj przynajmniej jeden parametr: propulsionMode, shieldStrengthPct, reactorOutputMw lub orbitVector.',
            };
          } else {
            const updated = ctx.store.updateShipTelemetry(patch);
            result = { ok: true, applied: patch, shipTelemetry: updated };
          }
        }
      }
    } else if (name === 'null_node_run_eval') {
      const sampleCount =
        typeof args.sampleCount === 'number' && Number.isFinite(args.sampleCount)
          ? Math.max(100, Math.min(200_000, Math.round(args.sampleCount)))
          : 10_000;
      const chunkSamples =
        typeof args.chunkSamples === 'number' && Number.isFinite(args.chunkSamples)
          ? Math.max(16, Math.min(16_384, Math.round(args.chunkSamples)))
          : 512;
      const injectDipoleAnomaly = Boolean(args.injectBalancedDipole);
      const benchmark = runSphericalNullNodeBenchmark(sampleCount, {
        chunkSamples,
        injectDipoleAnomaly,
      });
      const shipState = ctx.store?.getState().shipTelemetry;
      const advisory = computeShip2809ControlAdvisory({
        hullIntegrityPct: shipState?.hullIntegrityPct ?? 100,
        shieldStrengthPct: shipState?.shieldStrengthPct ?? 96,
        reactorOutputMw: shipState?.reactorOutputMw ?? 480,
        propulsionMode: shipState?.propulsionMode ?? 'ION_CRUISE',
        nullBalanceResidual: benchmark.equilibriumBalanced.centroidResidualNorm,
        asymmetricNoiseResidual: benchmark.noiseAnalysis.uncanceledAsymmetricNoiseNorm,
        dipoleAnomalyDetected: benchmark.octantAnalysis.dipoleAnomalyDetected,
        integrityVerified:
          benchmark.losslessRoundTrip.bitExactVerified &&
          benchmark.merkleIntegrity.proofVerified &&
          benchmark.hmacAuth.roundTripVerified &&
          benchmark.hmacAuth.forgeryRejected,
      });
      result = {
        ok: true,
        benchmark: {
          sampleCount: benchmark.sampleCount,
          elapsedMs: benchmark.elapsedMs,
          throughputSamplesPerSec: benchmark.throughputSamplesPerSec,
          throughputMbPerSec: benchmark.throughputMbPerSec,
          so3DetError: benchmark.rotationalInvariance.determinantError,
          so3OrthogonalityError: benchmark.rotationalInvariance.orthogonalityError,
          centroidResidualNorm: benchmark.equilibriumBalanced.centroidResidualNorm,
          measuredProjectionMean: benchmark.twoOverThreePi.estimatedValue,
          theoreticalProjectionMean: benchmark.twoOverThreePi.exactValue,
          merkleRootHex: benchmark.merkleIntegrity.rootHex,
          merkleChunkCount: benchmark.merkleIntegrity.chunkCount,
          merkleProofVerified: benchmark.merkleIntegrity.proofVerified,
          tamperedChunkIndex: benchmark.merkleIntegrity.tamperedChunkIndex,
          hmacVerified: benchmark.hmacAuth.roundTripVerified,
          forgeryRejected: benchmark.hmacAuth.forgeryRejected,
          octantContrastRatio: benchmark.octantAnalysis.dipoleContrastRatio,
          dipoleAnomalyDetected: benchmark.octantAnalysis.dipoleAnomalyDetected,
          dipoleAnomalyInjected: injectDipoleAnomaly,
        },
        advisory,
      };
    } else if (name === 'ship_run_diagnostics') {
      const diag = mitekEngine.runDiagnostics();
      const worker = bastillaMitekWorker.getStatus();
      const daemon = bastillaSphericalDaemon.getStatus();
      const autoSync = bastillaGitHubAutoSync.getStatus();
      const telemetry = ctx.store?.getState().shipTelemetry ?? null;
      result = {
        ok: true,
        shipTelemetry: telemetry,
        diagnostics: diag,
        worker,
        sphericalDaemon: daemon,
        githubAutoSync: autoSync,
      };
    } else {
      result = await executeShipAiTool(name, args, {
        fetchImpl: ctx.fetchImpl,
        workspaceRoot: ctx.workspaceRoot,
      });
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    result = { ok: false, error: scrubSecretsFromText(rawMsg).slice(0, 400) };
  }

  const durationMs = Math.max(1, Date.now() - started);
  const ok =
    result !== null &&
    typeof result === 'object' &&
    (result as Record<string, unknown>).ok === false
      ? false
      : true;
  const summary = summarizeToolResult(name, result);

  let pdfWidgetJson: string | undefined;
  if (name === 'pdf_generate_project' && ok && result && typeof result === 'object') {
    const w = (result as Record<string, unknown>).widgetJson;
    if (typeof w === 'string' && w.trim().startsWith('{')) {
      pdfWidgetJson = w;
    }
  }

  // Strip massive widgetJson from result returned back to LLM context so tokens aren't wasted
  const llmFacingResult =
    pdfWidgetJson && result && typeof result === 'object'
      ? { ...(result as Record<string, unknown>), widgetJson: '[DOŁĄCZONE_AUTOMATYCZNIE_PRZEZ_SERWER]' }
      : result;

  try {
    mitekEngine.logAudit(
      'bastilla-mitek-tool',
      'TOOL_EXECUTED',
      ok,
      `${name} ok=${ok} ${durationMs}ms: ${summary}`.slice(0, 400)
    );
  } catch {
    // non-fatal audit write failure
  }

  return {
    result: llmFacingResult,
    trace: {
      name,
      ok,
      durationMs,
      summary,
      mutating: isMutatingToolName(name),
    },
    ...(pdfWidgetJson ? { pdfWidgetJson } : {}),
  };
}
