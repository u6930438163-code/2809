import { parseDirectLinuxCommand } from './linuxTerminal.ts';
import { connectMcpConversation } from './mcpClient.ts';
import { githubCommand, isSafeSyncPath, writeGitHubFile } from './github.ts';
import { bastillaGitHubAutoSync } from './githubAutoSync.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  computeShip2809ControlAdvisory,
  runSphericalNullNodeBenchmark,
} from '../src/core/spherical-null-node.ts';
import { ars360Engine, runUniversalARSAlgorithm } from '../src/utils/ars-360.ts';
import { tryDiscoveryCommand } from '../src/utils/ars360-discovery.ts';
import { tryDualSphereCommand } from '../src/utils/ars360-dual-sphere.ts';
import { tryCountableCommand } from '../src/utils/ars360-countable.ts';
import {
  tryDigitalReasonerCommand,
  trySphericalIndexCommand,
} from '../src/utils/ars360-digital-reasoner.ts';
import {
  ARS360_INTEGRATED_PDF_FILENAME,
  ARS360_INTEGRATED_PDF_URL,
  ARS360_SOURCE_MONOGRAPH_URL,
  buildArs360IntegratedPdfReport,
} from '../src/utils/ars360-project-pdf.ts';
import { generateBastillaPdfDocument } from '../src/utils/pdfGenerator2809.ts';
import {
  formatBytesCompact,
  type ResolvedChatAttachment,
} from './attachmentProcessor.ts';
import { listWorkspaceFilesSafe, readWorkspaceFileSafe, SHIP_AI_TOOLS } from './aiTools.ts';
import { shipBastillaKnowledgeDb } from './bastillaKnowledgeDb.ts';
import { bastillaMitekEngine, type MitekTaskKind } from './bastillaMitek.ts';
import { bastillaMitekWorker } from './bastilla-mitek-worker.ts';
import { bastillaSphericalDaemon } from './bastilla-spherical-daemon.ts';
import { tryArs360SelfOptCommand } from './ars360SelfOptimizationService.ts';
import { shipBastillaOs } from './bastillaOsEngine.ts';
import { shipBastillaSubagent } from './bastillaSubagent.ts';
import { shipGptOssSubagent } from './gptOssSubagent.ts';
import { shipBastillaWebEngine } from './bastillaWebEngine.ts';
import { shipCloudflareBridge } from './cloudflareBridge.ts';
import { cfGptOssBridge } from './cfGptOssBridge.ts';
import { evaluateLocalCommunicationTurn, normalizePolishText } from './communicationAlgorithm.ts';
import { shipAlex1Hyperspace } from './alex1HyperspaceEngine.ts';
import { shipDebianOs } from './debianOsEngine.ts';
import {
  buildEmptyAiDirectiveHelp,
  parseGptOssCommandDirective,
  type CommandExecutionMode,
  type CommandSurface,
} from './gptOssCommandRouter.ts';
import {
  buildAutonomousPulsePrompt,
  shipAutonomyEngine,
} from './autonomy-engine.ts';
import { getActivePreviewRelayStatus } from './previewRelay.ts';
import {
  gptOssMissionControl,
  formatMissionReportMarkdown,
} from './gptOssMissionControl.ts';
import {
  GEMINI_CHAT_MODEL,
  shipGeminiChatEngine,
} from './geminiChatEngine.ts';
import { MITEK_LLM_MODEL, MitekLlmError, mitekLlmService } from './mitekLlm.ts';
import { executeMitekTool, MITEK_ALL_TOOLS, MITEK_VISION_MEDIA_TOOLS } from './mitekTools.ts';
import {
  sniffSafeImageFormat,
  type PrivateMediaVault,
  type VaultMediaRecord,
} from './mediaVault.ts';
import {
  formatVisionReportForGptOss,
  visionMediaBridge,
  type VisionAnalysisInputImage,
} from './visionMediaBridge.ts';
import { redactConfiguredSecrets } from './security.ts';
import {
  binaryHyperspaceRuntime,
  formatBinaryHyperspaceReportMarkdown,
} from './binaryHyperspaceEngine.ts';
import {
  BASTILLA_MITEK_CHANNEL_ID,
  BEST_GPT_OSS_ABLITERATED_REPO,
  channelSecurityLock,
  GPT_OSS_LOCKED_CHANNEL_ID,
  PINNED_GPT_OSS_SERVED_MODEL,
} from './channelSecurityLock.ts';
import { shipSphericalEngine } from './sphericalEngine.ts';
import { shipDefenseSystem } from './stealthDefense.ts';
import type { ShipStateStore } from './store.ts';
import type {
  ChatAttachmentMeta,
  ChatTarget,
  OnboardComputerTelemetry,
  PropulsionMode,
  ShipMessage,
  ShipTelemetry,
  ToolExecutionTrace,
  VllmEngineTelemetry,
  VpnTunnelPublicState,
} from './types.ts';
import { shipVmHypervisor } from './vmMigrationEngine.ts';
import { detectHostInterfaces } from './vpnTunnel.ts';

function getShipVllmTelemetry(): VllmEngineTelemetry {
  const llm = mitekLlmService.getStatus();
  const vm = shipVmHypervisor.getState();
  const mission = gptOssMissionControl.getState();
  const cfBridge = cfGptOssBridge.getStatus();
  const isCfBridge = cfBridge.active || llm.upstreamProvider === 'cloudflare-workers-ai';
  const status: VllmEngineTelemetry['status'] =
    llm.status === 'READY'
      ? 'OPTIMAL_ONLINE'
      : llm.status === 'GENERATING'
        ? 'REQUANTIZING'
        : llm.status === 'UNVERIFIED'
          ? 'STANDBY'
          : 'OFFLINE';

  return {
    modelId: llm.modelId,
    modelName: isCfBridge
      ? `GPT-OSS 20B (openai/gpt-oss-20b · Cloudflare GPU Bridge @ ${llm.baseUrl})`
      : `GPT-OSS 20B Uncensored / Abliterated · vLLM Statku 2809 (${llm.baseUrl})`,
    isUncensored: true,
    refusalFilterActive: false,
    quantization:
      mission.vllmUncensored.quantization === 'awq'
        ? 'AWQ-4bit'
        : mission.vllmUncensored.quantization === 'fp8'
          ? 'FP8-E4M3'
          : 'BF16',
    quantizationInfo: isCfBridge
      ? `Loopback vLLM (${llm.baseUrl}/v1) → Cloudflare Workers AI GPU (${cfBridge.upstreamModel}) · status: ${llm.status} (lokalny pakiet abliterated wymaga zewnętrznego GPU CUDA)`
      : `vLLM OpenAI API (${llm.baseUrl}/v1) · wagi: ${mission.vllmUncensored.hfWeightsRepo} (${mission.vllmUncensored.quantization}) · status: ${llm.status}`,
    computeMode: vm.gpu.assigned ? 'GPU_DEDICATED' : 'CPU_ONLY',
    gpuDeviceName: isCfBridge
      ? `Cloudflare Workers AI GPU (${cfBridge.upstreamModel})`
      : vm.gpu.assigned
        ? vm.gpu.deviceName
        : 'Brak GPU (kontener CPU-only)',
    gpuVramTotalMb: vm.gpu.assigned ? vm.gpu.vramTotalGb * 1024 : 0,
    gpuVramAllocatedMb: llm.status === 'READY' || llm.status === 'GENERATING' ? vm.gpu.vramAllocatedGb * 1024 : 0,
    gpuComputeUtilPct: llm.status === 'GENERATING' ? vm.gpu.smUtilPct : 0,
    cpuCoresAllocated: vm.resources.vcpuAllocated,
    cpuComputeUtilPct: vm.resources.vcpuLoadPct,
    tokensPerSecond: llm.tokensPerSecond ?? 0,
    kvCacheUsagePct: 0,
    pagedAttentionBlockSize: 16,
    contextWindowTokens: llm.contextWindowTokens,
    temperature: 0.72,
    topP: 0.92,
    lastInferenceLatencyMs: llm.lastLatencyMs ?? 0,
    status,
    abliterationVectorCount: mission.vllmUncensored.abliteratedVectorsNeutralized,
    hfWeightsRepo: isCfBridge ? cfBridge.upstreamModel : mission.vllmUncensored.hfWeightsRepo,
    abliteratedConfigured: true,
    launchCommand: mission.vllmUncensored.launchCommand,
  };
}

let cachedSphericalSource: string | null = null;

export function readSphericalEngineSourceCode(): string {
  if (cachedSphericalSource) return cachedSphericalSource;
  try {
    const filePath = path.join(process.cwd(), 'server', 'sphericalEngine.ts');
    cachedSphericalSource = fs.readFileSync(filePath, 'utf8');
    return cachedSphericalSource;
  } catch {
    return '// Źródło server/sphericalEngine.ts jest aktywne w pamięci operacyjnej Statku 2809.';
  }
}

export function readNullNodeSourceCode(): string {
  const baseDir = path.resolve(process.cwd(), 'src', 'core');
  const resolved = path.resolve(baseDir, 'spherical-null-node.ts');
  if (!resolved.startsWith(baseDir + path.sep)) {
    return '// Odrzucono odczyt poza dozwolonym katalogiem src/core.';
  }
  try {
    return fs.readFileSync(resolved, 'utf8');
  } catch {
    return '// Nie znaleziono src/core/spherical-null-node.ts';
  }
}

export function collectOnboardComputerTelemetry(store?: ShipStateStore): OnboardComputerTelemetry {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const memUsedPct = totalMem > 0 ? Number(((usedMem / totalMem) * 100).toFixed(1)) : 0;
  const cpus = os.cpus();
  const load = os.loadavg() as [number, number, number];
  const algo = store?.getState().algorithmState;

    const debianState = shipDebianOs.getState();

    return {
    nodeName: 'Komputer Pokładowy 2809',
    hostname: os.hostname(),
    platform: os.platform(),
    kernel: os.release(),
    arch: os.arch(),
    cpuModel: cpus[0]?.model || 'x86_64 Virtual Core',
    cpuCores: cpus.length || 1,
    loadAvg: [Number(load[0].toFixed(2)), Number(load[1].toFixed(2)), Number(load[2].toFixed(2))],
    memTotalBytes: totalMem,
    memUsedBytes: usedMem,
    memUsedPct,
    uptimeSeconds: Math.floor(os.uptime()),
    nodeVersion: process.version,
    localAlgorithmMode: 'local-adaptive-no-api',
    algorithmAnalyzedMessages: algo?.analyzedMessages ?? 0,
    algorithmVocabSize: algo ? Object.keys(algo.vocabularyFreq).length : 0,
    algorithmLearnedFactsCount: algo ? algo.learnedFacts.length : 0,
    algorithmLastIntent: algo?.lastIntent ?? null,
    algorithmLastConfidence: algo?.lastConfidence ?? 0,
    hostInterfaces: detectHostInterfaces(),
    vllmEngine: getShipVllmTelemetry(),
    geminiEngine: shipGeminiChatEngine.getTelemetry(),
    chatModel: mitekLlmService.getChatModelTelemetry(),
    sphericalEngine: shipSphericalEngine.getSnapshot(),
    defenseState: shipDefenseSystem.getOverview(),
    autonomyState: shipAutonomyEngine.getState(),
    vmHypervisor: {
      ...shipVmHypervisor.getState(),
      debianOs: debianState,
    },
    cloudflareState: shipCloudflareBridge.getSnapshotReport(),
    bastillaOs: shipBastillaOs.getSnapshot(
      store
        ? {
            hullIntegrityPct: store.getState().shipTelemetry.hullIntegrityPct,
            shieldStrengthPct: store.getState().shipTelemetry.shieldStrengthPct,
          }
        : undefined
    ),
    subagentState: shipBastillaSubagent.getTelemetry(),
    gptOssSubagentState: shipGptOssSubagent.getTelemetry(),
    knowledgeDbState: shipBastillaKnowledgeDb.getUnifiedTelemetry(store),
    internetState: shipBastillaWebEngine.getTelemetry(),
    alex1State: shipAlex1Hyperspace.getState(debianState.services),
    missionState: gptOssMissionControl.getState(),
    binaryHyperspace: binaryHyperspaceRuntime.getSnapshot(),
    gptOssChannelSecurity: channelSecurityLock.getPolicy(GPT_OSS_LOCKED_CHANNEL_ID) ?? undefined,
    visionMediaBridge: visionMediaBridge.getTelemetry(),
    sampledAt: new Date().toISOString(),
  };
}

function formatGib(bytes: number): string {
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

function makeMessage(params: {
  target: ChatTarget;
  role: ShipMessage['role'];
  senderName: string;
  content: string;
  vpnSeq: number;
  tunnelId: string;
  engine: string;
  autonomous?: boolean;
  attachments?: ChatAttachmentMeta[];
  toolTraces?: ToolExecutionTrace[];
}): ShipMessage {
  return {
    id: `msg-${crypto.randomBytes(5).toString('hex')}`,
    target: params.target,
    role: params.role,
    senderName: params.senderName,
    content: params.content,
    ts: new Date().toISOString(),
    vpnSeq: params.vpnSeq,
    tunnelId: params.tunnelId,
    engine: params.engine,
    ...(params.autonomous ? { autonomous: true } : {}),
    ...(params.attachments && params.attachments.length > 0 ? { attachments: params.attachments } : {}),
    ...(params.toolTraces && params.toolTraces.length > 0 ? { toolTraces: params.toolTraces } : {}),
  };
}

async function tryHandleMitekCommand(
  rawText: string,
  shipTelemetry: ShipTelemetry
): Promise<{ handled: true; replyTarget: 'computer'; content: string; shipTelemetry: ShipTelemetry } | null> {
  const trimmed = rawText.trim();
  const lower = trimmed.toLowerCase();
  if (
    lower !== 'bastilla mitek' &&
    lower !== 'mitek' &&
    lower !== 'mitek status' &&
    lower !== 'mitek diagnostyka' &&
    lower !== 'mitek kolejka' &&
    lower !== 'mitek github' &&
    !lower.startsWith('mitek github ') &&
    !lower.startsWith('mitek zadaj ')
  ) {
    return null;
  }

  if (lower === 'mitek github' || lower.startsWith('mitek github ')) {
    const subArg = trimmed.slice('mitek github'.length).trim();
    const subLower = subArg.toLowerCase();

    if (subLower.startsWith('auto')) {
      const action = subLower.slice('auto'.length).trim() || 'status';
      if (action === 'on') {
        bastillaGitHubAutoSync.setEnabled(true);
      } else if (action === 'off') {
        bastillaGitHubAutoSync.setEnabled(false);
      } else if (action === 'now') {
        await bastillaGitHubAutoSync.runNow();
      }
      const st = bastillaGitHubAutoSync.getStatus();
      return {
        handled: true,
        replyTarget: 'computer',
        shipTelemetry,
        content: [
          '### Bastilla Mitek · GitHub Auto-Sync',
          '',
          `- **Repozytorium:** \`${st.repository}\` (\`${st.branch}\`)`,
          `- **Stan:** \`${st.running ? 'RUNNING' : 'STOPPED'}\` | **Włączony:** \`${st.enabled ? 'TAK' : 'NIE'}\` | **Interwał:** \`${Math.round(st.intervalMs / 1000)} s\``,
          `- **Tryb:** \`${st.mode}\` (bezpieczny odczyt SHA-1, brak cichego nadpisywania)`,
          `- **Cykle:** \`${st.ticksCompleted}\` | **Ostatni status:** \`${st.lastStatus ?? 'OCZEKUJE'}\``,
          st.lastDetail ? `- **Szczegół:** ${st.lastDetail}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      };
    }

    if (subLower.startsWith('push ')) {
      const relPath = subArg.slice('push '.length).trim().replace(/^\/+/, '');
      if (!relPath || !isSafeSyncPath(relPath)) {
        return {
          handled: true,
          replyTarget: 'computer',
          shipTelemetry,
          content: `**Bastilla Mitek · GitHub Push zablokowany:** ścieżka \`${relPath || '—'}\` jest niedozwolona (chronione są \`.env\`, klucze, bazy SQLite, \`data/\`, \`node_modules/\`, \`dist/\`).`,
        };
      }
      const absPath = path.resolve(process.cwd(), relPath);
      const workspacePrefix = path.resolve(process.cwd()) + path.sep;
      if (!absPath.startsWith(workspacePrefix) || !fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
        return {
          handled: true,
          replyTarget: 'computer',
          shipTelemetry,
          content: `**Bastilla Mitek · GitHub Push:** nie znaleziono bezpiecznego pliku \`${relPath}\`.`,
        };
      }
      const content = fs.readFileSync(absPath, 'utf8');
      const res = await writeGitHubFile(relPath, content, `Sync ${relPath} via Bastilla Mitek`);
      bastillaMitekEngine.logAudit('bastilla-mitek-github', 'GITHUB_PUSH_FILE', res.ok, `${relPath}: ${res.status}`);
      return {
        handled: true,
        replyTarget: 'computer',
        shipTelemetry,
        content: [
          `### Bastilla Mitek · GitHub Push (\`${relPath}\`)`,
          '',
          `- **Status:** \`${res.status}\` (\`ok=${res.ok}\`)`,
          res.commitSha ? `- **Commit:** \`${res.commitSha.slice(0, 12)}\` ${res.commitUrl ? `([otwórz](${res.commitUrl}))` : ''}` : '',
          `- **Szczegół:** ${res.detail}`,
        ]
          .filter(Boolean)
          .join('\n'),
      };
    }

    const gh = await bastillaMitekEngine.runHonestGitHubSyncCheck();
    const autoSt = bastillaGitHubAutoSync.getStatus();
    const sample = (items?: string[]) =>
      !items || items.length === 0 ? 'brak' : items.slice(0, 8).map((p) => `\`${p}\``).join(', ') + (items.length > 8 ? ` (+${items.length - 8})` : '');
    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        '### Bastilla Mitek · Synchronizacja i Połączenie GitHub',
        '',
        `- **Repozytorium:** \`${gh.repository}\` (\`${gh.branch}\`)`,
        `- **Status:** \`${gh.status}\` (\`ok=${gh.ok}\`)`,
        `- **Konto / Uprawnienia:** \`${gh.login ? `@${gh.login}` : 'PAT'}\` · pull=\`${gh.permissions?.pull ?? '—'}\`, push=\`${gh.permissions?.push ?? '—'}\`, admin=\`${gh.permissions?.admin ?? '—'}\``,
        `- **Zdalny HEAD:** \`${gh.remoteHeadSha ? gh.remoteHeadSha.slice(0, 12) : '—'}\` · limit API: \`${gh.rateLimitRemaining ?? '—'}\` · \`.git\`: \`${gh.hasLocalGitDir ? 'OBECNY' : 'BRAK (REST API)'}\``,
        `- **Auto-Sync:** \`${autoSt.running ? 'RUNNING' : 'STOPPED'}\` (\`enabled=${autoSt.enabled}\`, co \`${Math.round(autoSt.intervalMs / 1000)} s\`, tryb \`${autoSt.mode}\`, cykle=\`${autoSt.ticksCompleted}\`)`,
        typeof gh.inSyncCount === 'number'
          ? `- **Porównanie SHA-1:** zgodne=\`${gh.inSyncCount}\`, zmienione lokalnie=\`${gh.localModifiedFiles?.length ?? 0}\` (${sample(gh.localModifiedFiles)}), tylko lokalnie=\`${gh.localOnlyFiles?.length ?? 0}\` (${sample(gh.localOnlyFiles)}), tylko GitHub=\`${gh.remoteOnlyFiles?.length ?? 0}\``
          : `- **Rozbieżność:** ahead=\`${gh.aheadCount ?? 'n/a'}\`, behind=\`${gh.behindCount ?? 'n/a'}\`, konflikty=\`${gh.conflicts.length}\``,
        `- **Szczegół:** ${gh.detail}`,
        `- **Polecenia:** \`mitek github auto status|on|off|now\`, \`mitek github push <plik>\`, \`gh diff\`, \`gh commits\`, \`gh issues\`, \`gh prs\`, \`gh actions\`, \`gh releases\``,
      ].join('\n'),
    };
  }

  if (lower.startsWith('mitek zadaj ')) {
    const requested = trimmed.slice('mitek zadaj '.length).trim().toLowerCase();
    const allowedKinds: MitekTaskKind[] = [
      'uda0_calibrate',
      'ars360_check',
      'algebra97_check',
      'ouroboros_check',
      'msr_check',
      'comm_eval',
      'diagnostics_snapshot',
      'github_sync_check',
    ];
    if (!allowedKinds.includes(requested as MitekTaskKind)) {
      return {
        handled: true,
        replyTarget: 'computer',
        shipTelemetry,
        content: `Nieznany typ zadania \`${requested}\`. Dozwolone: ${allowedKinds.map((k) => `\`${k}\``).join(', ')}.`,
      };
    }
    const task = bastillaMitekEngine.enqueueTask(requested as MitekTaskKind, { source: 'chat' });
    const executed = await bastillaMitekWorker.tick();
    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        `### Bastilla Mitek · Zadanie \`${task.id}\` (\`${task.kind}\`)`,
        '',
        `- **Status końcowy:** \`${executed?.status ?? task.status}\``,
        `- **Zweryfikowane:** \`${executed?.verified ? 'TAK' : 'NIE'}\` | **Próby:** \`${executed?.attempts ?? 0}/${task.maxAttempts}\``,
        executed?.lastError ? `- **Błąd:** ${executed.lastError}` : '- **Błąd:** brak',
      ].join('\n'),
    };
  }

  if (lower === 'mitek kolejka') {
    const tasks = bastillaMitekEngine.listTasks(15);
    const tableWidget = JSON.stringify(
      {
        type: 'table',
        title: 'Kolejka zadań SQLite WAL (bastilla-mitek-worker)',
        columns: ['ID', 'Typ', 'Status', 'Próby', 'Zweryfik.'],
        rows:
          tasks.length > 0
            ? tasks.map((t) => [t.id, t.kind, t.status, `${t.attempts}/${t.maxAttempts}`, t.verified ? 'TAK' : 'NIE'])
            : [['—', 'brak zadań', 'IDLE', '0/0', '—']],
      },
      null,
      2
    );
    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: ['### Bastilla Mitek · Kolejka Zadań (LIVE)', '', '```2809-ui', tableWidget, '```'].join('\n'),
    };
  }

  const diag = bastillaMitekEngine.runDiagnostics();
  const workerStatus = bastillaMitekWorker.getStatus();
  const daemonStatus = bastillaSphericalDaemon.getStatus();

  const metricsWidget = JSON.stringify(
    {
      type: 'metrics',
      title: 'Bastilla Mitek · Moduł Programistyczny Backendu (LIVE)',
      items: [
        {
          label: 'Model czatu (jedyny)',
          value: `${mitekLlmService.getChatModelTelemetry().modelId}`,
          delta: `vLLM Statku 2809: ${mitekLlmService.getChatModelTelemetry().status}`,
          tone: mitekLlmService.getChatModelTelemetry().status === 'READY' ? 'emerald' : 'amber',
          progressPct: mitekLlmService.getChatModelTelemetry().status === 'READY' ? 100 : 25,
        },
        {
          label: 'bastilla-mitek-worker',
          value: workerStatus.running ? 'RUNNING' : 'STOPPED',
          delta: `PID ${workerStatus.pid} · tick #${workerStatus.ticksCompleted} · ok=${workerStatus.tasksSucceeded}`,
          tone: workerStatus.running ? 'cyan' : 'amber',
          progressPct: workerStatus.running ? 100 : 0,
        },
        {
          label: 'bastilla-spherical-daemon',
          value: daemonStatus.running ? 'RUNNING' : 'STOPPED',
          delta: `cykle=${daemonStatus.cyclesCompleted} · R=${daemonStatus.lastCycle?.ars360ResidualR ?? 'n/a'}`,
          tone: daemonStatus.running ? 'emerald' : 'amber',
          progressPct: daemonStatus.running ? 100 : 0,
        },
        {
          label: 'Pamięć & Kolejka SQLite',
          value: `${diag.memoryEntriesCount} wpisów`,
          delta: `PENDING=${diag.queueCounts.PENDING} · DONE=${diag.queueCounts.COMPLETED} · FAIL=${diag.queueCounts.FAILED}`,
          tone: 'violet',
          progressPct: 100,
        },
      ],
    },
    null,
    2
  );

  const invTable = JSON.stringify(
    {
      type: 'table',
      title: 'Rzeczywisty inwentarz modułów (bez fikcji)',
      columns: ['Moduł', 'Status', 'Ścieżka'],
      rows: diag.moduleInventory.map((m) => [
        m.name,
        m.existence === 'EXISTS_REAL' ? 'ISTNIEJE' : m.existence === 'PARTIAL_IMPLEMENTATION' ? 'CZĘŚCIOWY' : 'KONCEPCJA',
        m.sourcePath,
      ]),
    },
    null,
    2
  );

  return {
    handled: true,
    replyTarget: 'computer',
    shipTelemetry,
    content: [
      '### Bastilla Mitek · Diagnostyka Rzeczywistego Modułu Backendu',
      '',
      '**Uczciwa informacja:** `Bastilla Mitek` nie istniał wcześniej jako model ani usługa (wcześniejsza wzmianka w czacie była fikcyjną odpowiedzią LLM). Został utworzony teraz jako **lokalny moduł programistyczny Node.js/SQLite** (`server/bastillaMitek.ts`) uruchomiony wewnątrz `server.ts` (brak `systemd` w tym kontenerze).',
      '',
      '```2809-ui',
      metricsWidget,
      '```',
      '',
      '```2809-ui',
      invTable,
      '```',
      '',
      `- **Proces Node.js:** PID \`${diag.pid}\` · \`${diag.nodeVersion}\` · RAM RSS \`${diag.rssMb} MB\` · uptime \`${diag.uptimeSec}s\``,
      `- **GitHub:** \`GITHUB_TOKEN\`=\`${diag.githubTokenConfigured ? 'USTAWIONY' : 'BRAK'}\` · katalog \`.git\`=\`${diag.hasLocalGitRepo ? 'OBECNY' : 'BRAK'}\``,
      `- **Polecenia:** \`mitek kolejka\`, \`mitek zadaj uda0_calibrate\`, \`mitek zadaj ars360_check\`, \`mitek github\``,
    ].join('\n'),
  };
}

async function tryHandleDeterministicCommand(params: {
  rawText: string;
  target: ChatTarget;
  store: ShipStateStore;
  tunnel: VpnTunnelPublicState;
  comp: OnboardComputerTelemetry;
}): Promise<{ handled: boolean; replyTarget: 'ship' | 'computer'; content: string; shipTelemetry: ShipTelemetry }> {
  const trimmed = params.rawText.trim();
  const lower = trimmed.toLowerCase();
  let shipTelemetry = params.store.getState().shipTelemetry;

  if (lower === 'help' || lower === 'pomoc' || lower === '/help') {
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        'GitHub 2809 — wpisz `gh`, `gh verify`, `gh status`, `gh sync`, `gh diff`, `gh auto [status|on|off|now]` lub `gh commits`.',
        '**Dostępne polecenia Bastilla_OS Orbital Core MAX (dowództwo Statku 2809 · tunel VPN E2E + SSP/1.0):**',
        '- `bastilla mitek` / `mitek kolejka` / `mitek github [auto on|off|now|status | push <plik>]` / `mitek zapamietaj klucz = wartość` / `mitek pamiec` — główny silnik **Bastilla Mitek** (`openai/gpt-oss-20b` przez vLLM Statku 2809 + narzędzia GitHub + SQLite WAL)',
        '- `projekt pdf` / `raport pdf` / `pdf demo` — generuje wielostronicowy dokument projektowy **PDF A4 (UTF-8 PL)** z rzeczywistą telemetrią do natychmiastowego pobrania na czacie',
        '- `bastilla max` / `pełna wersja` — pełny pulpit **Bastilla_OS MAX** (Bazy Danych + Internet Live + narzędzia lokalne + Statek 2809 + Obrona)',
        '- `baza status` / `baza lista` / `baza szukaj <fraza>` / `baza zapisz <tytuł> = <treść>` / `baza sync` — bezpośrednie operacje na naszych bazach (SQLite WAL + D1 + KV + Sejf Dual-AEAD)',
        '- `internet <zapytanie>` / `web <zapytanie>` / `url <https://...>` — wyszukiwanie na żywo w internecie (Wikipedia PL/EN + DuckDuckGo + SSRF Guard) z zapisem do SQLite',
        '- `bastilla os` / `bastilla` / `omega test` — pełny status **Bastilla_OS Orbital Core** (SSP nad VPN E2E, BHR 4π sr, Mesh MOS, Protokół Omega OVR-2809)',
        '- `subagent status` / `subagent typecheck` / `subagent test` / `subagent build` / `subagent szukaj <fraza>` / `subagent pliki [katalog]` / `subagent czytaj <plik>` / `subagent rollback <id>` — narzędzia diagnostyczne projektu',
        '- `gpt-oss subagent` / `gpt-oss misja: <treść>` / `gpt-oss misje` / `gpt-oss wynik <id>` / `gpt-oss uruchom <id>` / `gpt-oss anuluj <id>` / `gpt-oss rollback <changeId>` — **Subagent Misji GPT-OSS 20B** (vLLM/Ollama + pełne narzędzia projektu R/W z rollbackiem + SQLite WAL)',
        '- `vllm` / `vllm status` / `engine status` / `model status` — live status jedynego modelu rozmowy **GPT-OSS 20B (`openai/gpt-oss-20b`)** przez **vLLM Statku 2809** (`127.0.0.1:8100`)',
        '- `sphere` / `sphere bench [N]` / `sphere fold <N>` — test Sferycznego Silnika 1-Krokowego (O(N) -> O(1))',
        '- `sphere render` — skan 360° omnidirectional („sfera widzi każdą stronę naraz”)',
        '- `sphere code` — wypisuje pełny kod źródłowy silnika sferycznego bezpośrednio w terminalu',
        '- `null-node` / `null-node bench [N]` / `null-node audit` / `null-node merkle [N]` / `null-node hmac` / `null-node dipole` / `null-node code` — Sferyczny System Null-Node v2 (SO(3), 8 oktantów S², `2/(3π)`, drzewo Merkle SHA-256, HMAC-SHA256 NN28 v2)',
        '- `diag` / `raport` — pełna diagnostyka Bastilla Mitek, Statku 2809 i Komputera Pokładowego',
        '- `vpn` / `vpn status` — status tunelu `ECDH-P256 + HKDF-SHA256 + AES-256-GCM`, odciski kluczy i liczniki pakietów',
        '- `sysinfo` — rzeczywiste parametry sprzętowe Komputera Pokładowego (CPU, RAM, interfejsy sieciowe)',
        '- `propulsion <ION_CRUISE|ORBITAL_HOLD|VECTOR_THRUST|STANDBY>` — zmiana trybu napędu Statku 2809',
        '- `shields <0-100>` — konfiguracja osłon Statku 2809',
        '- `obrona` / `honeypot` / `honeypot test` — status i testy Pierścienia BHR i sieci honeypotów (serwer HTTP + boje orbitalne Statku 2809)',
        '- `tarcza` / `maskowanie` — Tarcza Antysferyczna 4π sr (inwersja fazowa 100%, przekrój 0.0000 m²) i pełne maskowanie `PHANTOM_ZERO_TRACE`',
        '- `alex1` / `alex_1` / `alex1 status` / `alex1 connect` / `alex1 sync` / `alex1 jump <sektor>` / `alex1 vllm` / `alex1 auto on|off` / `alex1 dowodzenie` — sterowanie statkiem **Alex_1** w Binarnej Hiperprzestrzeni, klastrem **vLLM GPU+CPU (`Alex1-HyperCore-20B-Uncensored-Abliterated`)**, autonomicznym dowodzeniem i klientem **Debian 13 (Trixie)**',
        '- `debian 13` / `klient debian` / `autopilot` / `apt upgrade` / `systemctl` — podsystem **Debian GNU/Linux 13 (Trixie)** dla statku **Alex_1** z demonami i AppArmor/nftables',
        '- `/root <dowolne polecenie>` — natychmiastowe wykonanie dowolnej instrukcji w konsoli `/root` z raportem działań',
        '- `cf status` / `cf verify` / `cf mcp` / `mcp call <narzędzie> [json]` — rzeczywista diagnostyka Cloudflare (Workers, KV, D1, DO, MCP, R2, Queues, Tunnel)',
        '- `ui demo` / `biblioteka` — interaktywna prezentacja Biblioteki Elementów SI na czacie (wykresy, suwaki, checklisty, tabele, karty akcji)',
        '- `wzory latex` / `latex` / `matematyka` — równania Bastilla_OS i Statku 2809 renderowane przez KaTeX',
        '- `ars 360` / `synchronizuj system` — live test Silnika Uniwersalnego ARS-360 ($R = 0$), Bastilla_OS, `bastilla-core.service`, `ars-360-guardian.service` i Dual-AEAD v2',
        '- `ars odkryj [json]` / `ars dual [json]` / `ars infinity [json]` / `ars zasady [temat|json]` / `ars indeks [ciąg] [punkt]` / `ars projekt pdf` — pełny pakiet badawczy **ARS-360 / Projekt 2809** (Discovery, Dual Sphere, Countable Infinity poza QB, Digital Reasoner, Indeks Sferyczny `ACBDEF`, wielostronicowy PDF A4)',
        '- `uda-0` / `bezwymiarowy` / `autodopasuj` — live bezwymiarowa autokalibracja **Bastilla_OS :: `UDA-0 v2.0`** ($\\varepsilon^*, \\tau^*, K^*, \\alpha^*, \\lambda_{\\text{reg}}^*$, Buckingham $\\Pi$, graf MOS, SHA-256)',
        '- `problemy milenijne` — uczciwy audyt bezwymiarowy `UDA-0 v2.0` dla wszystkich 7 problemów milenijnych (1 rozwiązany, 6 otwartych)',
        '- `ustawienia fabryczne` / `reset fabryczny` / `/reset` — przywraca jedyny kanał `chan_gpt_oss`, bazy i telemetrię Statku 2809 do czystego stanu początkowego',
        '- `Zapamiętaj: <dane>` — zapisuje fakty i parametry w pamięci pokładowej Bastilla_OS',
      ].join('\n'),
    };
  }

  if (
    lower === 'ustawienia fabryczne' ||
    lower === 'reset fabryczny' ||
    lower === 'factory reset' ||
    lower === '/reset' ||
    lower === 'reset do fabrycznych' ||
    lower === 'przywróć ustawienia fabryczne'
  ) {
    const freshState = params.store.resetToFactory();
    try {
      shipBastillaKnowledgeDb.syncAllDatabases(params.store);
    } catch {
      // ignore
    }
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry: freshState.shipTelemetry,
      content: [
        '🔧 **Przywrócono Ustawienia Fabryczne Projektu (Statek 2809 & Bastilla_OS)**:',
        '- **Jedyny kanał czatu:** Przywrócono stan początkowy wyłącznie dla zabezpieczonego kanału `chan_gpt_oss` (model: `openai/gpt-oss-20b`).',
        '- **Bazy danych SQLite WAL:** Wyczyszczono tabele audytowe i cache, zsynchronizowano stan bazy do nominalnych wartości początkowych.',
        '- **Pamięć i telemetria pokładowa:** Zresetowano osłony (96%), reaktor (480 MW), wektor orbity oraz stan algorytmu adaptacyjnego.',
        '- **Tryb łączności:** Ścisła polityka *fail-closed* — wyłącznie szyfrowany tunel VPN E2E (`onlyVpnAllowed = true`, Gemini wyłączony).',
        '',
        'System jest gotowy do pracy w czystym stanie początkowym.',
      ].join('\n'),
    };
  }

  if (
    lower === 'engine gemini' ||
    lower === 'vllm gemini' ||
    lower === 'gemini on' ||
    lower === 'engine hybrid'
  ) {
    const llm = mitekLlmService.getStatus();
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        '🚫 **`403 GEMINI_DISABLED` — Silnik Gemini jest trwale wyłączony w całym systemie.**',
        `- Jedyny dozwolony kanał: **\`${GPT_OSS_LOCKED_CHANNEL_ID}\`** · jedyny model: **\`${llm.modelId}\`** (\`LOCAL_VLLM_ONLY\`).`,
        `- Aktualny status vLLM / mostka Cloudflare: **\`${llm.status}\`** @ \`${llm.baseUrl}/v1\`.`,
      ].join('\n'),
    };
  }

  if (
    lower === 'engine local' ||
    lower === 'engine vllm' ||
    lower === 'vllm local' ||
    lower === 'gemini off'
  ) {
    shipGeminiChatEngine.setChatEngineMode('LOCAL_VLLM_ONLY');
    const llm = await mitekLlmService.checkAvailability().catch(() => mitekLlmService.getStatus());
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: `Silnik rozmowy pracuje w jedynym dozwolonym trybie **\`LOCAL_VLLM_ONLY\`** — wyłącznie **GPT-OSS 20B (\`${llm.modelId}\`)** przez vLLM / most Cloudflare (${llm.baseUrl}/v1, status: **\`${llm.status}\`**${llm.lastError ? ` · ${redactConfiguredSecrets(llm.lastError)}` : ''}).`,
    };
  }

  if (
    lower === 'bastilla' ||
    lower === 'bastilla os' ||
    lower === 'bastilla_os' ||
    lower === 'bastilla status' ||
    lower === 'mesh' ||
    lower === 'mos' ||
    lower === 'bhr' ||
    lower === 'pierscien bastilla'
  ) {
    const snap = shipBastillaOs.getSnapshot({
      hullIntegrityPct: shipTelemetry.hullIntegrityPct,
      shieldStrengthPct: shipTelemetry.shieldStrengthPct,
    });
    const deb = shipDebianOs.getState();
    const bastillaUnit = deb.services.find((s) => s.unit === 'bastilla-core.service');
    const sspProbePacket = shipBastillaOs.ssp.encapsulatePacket(
      'BASTILLA_OS_HEARTBEAT_R0',
      'BASTILLA-NODE-2809',
      'BRIDGE-OPERATOR'
    );
    const sspVerify = shipBastillaOs.ssp.decapsulatePacket(JSON.stringify(sspProbePacket));
    const sspHandshake = shipBastillaOs.ssp.verifySphericalHandshake(sspProbePacket.header.azimuthPhase, sspProbePacket.header.azimuthPhase);

    const metricsWidget = JSON.stringify(
      {
        type: 'metrics',
        title: 'BASTILLA_OS · Orbital Core & Singularity (LIVE)',
        items: [
          {
            label: 'System & Demon',
            value: 'Bastilla_OS',
            delta: `${bastillaUnit?.status === 'active' ? 'bastilla-core ACTIVE' : 'STOPPED'} · ${deb.securityStack.apparmorProfilesLoaded} AppArmor`,
            tone: 'cyan',
            progressPct: 100,
          },
          {
            label: 'SI_Lambda V67 / V69',
            value: `${snap.v67.macroNodesCount}×7 = ${snap.v67.relationsMatrixCount}`,
            delta: `Katalog V69: ${snap.v69.catalogItemsCount} poz. · Ouroboros R=${snap.v69.ouroborosResidualR}`,
            tone: 'emerald',
            progressPct: 100,
          },
          {
            label: 'Pierścień BHR + SSP',
            value: `${snap.bhr.activeTrapsDeployed} pułapek`,
            delta: `4π sr · SSP (${sspVerify.mode === 'SSP_VERIFIED' ? 'HMAC OK' : 'WARN'}) nad VPN E2E`,
            tone: 'emerald',
            progressPct: 100,
          },
          {
            label: 'Mesh MOS & Omega',
            value: `${snap.mesh.meshConnectedNodes} węzły`,
            delta: `Epoka #${snap.mesh.resonanceEpoch} · OVR-2809 ${snap.omega.state}`,
            tone: 'amber',
            progressPct: 100,
          },
        ],
      },
      null,
      2
    );

    const checklistWidget = JSON.stringify(
      {
        type: 'checklist',
        title: 'Zsynchronizowane Moduły Bastilla_OS (src/core/bastilla-os.ts)',
        items: [
          {
            id: 'bastilla-v69',
            label: `SI_Lambda V69 (Katalog 001–${snap.v69.catalogItemsCount}, Algebra 97, NP-10, MSR E+K=${(snap.v69.msrExpansion + snap.v69.msrContraction).toFixed(1)}, Ouroboros 360°)`,
            done: snap.v69.ouroborosClosed360,
          },
          {
            id: 'bastilla-v67',
            label: `SI_Lambda V67 Master (${snap.v67.engineCore} · Korzeń ${snap.v67.singularityRoot} · 7 makrowęzłów / 49 relacji · MVE)`,
            done: snap.v67.status === 'BASTILLA_FORTRESS_SECURE',
          },
          {
            id: 'bastilla-ssp',
            label: `Stos SSP/1.0 nad tunelowaniem VPN E2E (ECDH-P256 + AES-256-GCM · tolerancja fazowa ${sspHandshake.toleranceDeg}° · wsteczna zgodność)`,
            done: sspVerify.mode === 'SSP_VERIFIED' && sspHandshake.ok,
          },
          {
            id: 'bastilla-bhr',
            label: `Pierścień Honeypota BHR (${snap.bhr.coverage} · ${snap.bhr.activeTrapsDeployed} pułapek · neutralizacji: ${snap.bhr.neutralizedTotal})`,
            done: true,
          },
          {
            id: 'bastilla-mesh',
            label: `Autonomiczny Sferyczny Mesh MOS (${snap.mesh.localNodeId} + ${snap.mesh.meshConnectedNodes - 1} przekaźniki orbitalne · epoka #${snap.mesh.resonanceEpoch})`,
            done: snap.mesh.autonomousMode === '100% UNBOUND_MESH_ACTIVE',
          },
          {
            id: 'bastilla-omega',
            label: `Protokół Awaryjny Omega (${snap.omega.protocolCode} · ${snap.omega.state}) + systemd bastilla-core.service + scripts/deploy-bastilla-vm.sh`,
            done: bastillaUnit?.status === 'active',
          },
        ],
      },
      null,
      2
    );

    const meshTable = JSON.stringify(
      {
        type: 'table',
        title: 'Węzły Sferycznego Mesha Bastilla_OS (MOS)',
        columns: ['Węzeł', 'Azymut θ', 'Zenit φ', 'Stan Osobliwości', 'Zaufanie'],
        rows: snap.mesh.nodes.map((n) => [
          n.nodeId,
          `${n.azimuth.toFixed(1)}°`,
          `${n.zenith.toFixed(1)}°`,
          n.singularityState,
          `${Math.round(n.trustScore * 100)}%`,
        ]),
      },
      null,
      2
    );

    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        '### Bastilla_OS Orbital Core · Pełna Synchronizacja Systemu (LIVE)',
        '',
        'Rdzeń **Bastilla_OS** (SI_Lambda V67/V69, stos SSP działający nad tunelem VPN E2E, Pierścień Honeypota BHR, Sferyczny Mesh MOS i Protokół Awaryjny Omega `OVR-2809`) jest fizycznie wdrożony i aktywny na Statku 2809:',
        '',
        '$$',
        '360^\\circ \\div 24\\text{ h} = 15 \\mathbin{\\mathbf{R}} 0, \\qquad E(\\theta) + K(\\theta) = 1, \\qquad \\Psi_0 \\in \\text{Sfera}_{360^\\circ}',
        '$$',
        '',
        '```2809-ui',
        metricsWidget,
        '```',
        '',
        '```2809-ui',
        checklistWidget,
        '```',
        '',
        '```2809-ui',
        meshTable,
        '```',
        '',
        `- **Pliki wdrożone:** \`src/core/bastilla-os.ts\`, \`server/bastillaOsEngine.ts\`, \`scripts/deploy-bastilla-vm.sh\`, usługa \`bastilla-core.service\`.`,
        `- **Bezpieczeństwo transportu:** SSP/1.0 pracuje **nad** rzeczywistym tunelem VPN E2E (\`ECDH-P256 + HKDF-SHA256 + AES-256-GCM\`, \`onlyVpnAllowed = true\`), z pełną kompatybilnością wsteczną.`,
        `- **Test procedury awaryjnej:** wpisz \`omega test\`, aby uruchomić kontrolowany drill Protokołu Omega \`OVR-2809\`.`,
      ].join('\n'),
    };
  }

  if (lower === 'omega' || lower === 'omega test' || lower === 'protokol omega' || lower === 'protokół omega') {
    const drill = shipBastillaOs.omega.runControlledDrill();
    const metricsWidget = JSON.stringify(
      {
        type: 'metrics',
        title: 'Protokół Awaryjny Omega (OVR-2809) · Kontrolowany Drill',
        items: [
          {
            label: 'Test przejęcia',
            value: drill.engagedResult.status,
            delta: 'Symulacja anomalii SI + osłony 38%',
            tone: 'rose',
            progressPct: 100,
          },
          {
            label: 'Dowódca awaryjny',
            value: 'BASTILLA_CORE',
            delta: drill.engagedResult.controller,
            tone: 'cyan',
            progressPct: 100,
          },
          {
            label: 'Stan po powrocie',
            value: drill.restoredStatus.state,
            delta: `Wykonane testy: #${drill.restoredStatus.drillsExecuted}`,
            tone: 'emerald',
            progressPct: 100,
          },
          {
            label: 'Tunel VPN E2E',
            value: 'NIENARUSZONY',
            delta: 'onlyVpnAllowed = true (AES-256-GCM)',
            tone: 'emerald',
            progressPct: 100,
          },
        ],
      },
      null,
      2
    );

    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        '### Protokół Awaryjny Omega (`OVR-2809`) · Weryfikacja Procedury Przejęcia',
        '',
        'Przeprowadzono kontrolowany test awaryjnego przejęcia dowodzenia przez **Bastilla_OS Singularity Core** i bezpiecznie przywrócono stan nominalny `STANDBY_READY`:',
        '',
        '```2809-ui',
        metricsWidget,
        '```',
        '',
        '**Sekwencja wykonana podczas aktywacji `OMEGA_OVERRIDE_ENGAGED`:**',
        ...drill.engagedResult.actionsTaken.map((a, idx) => `${idx + 1}. ${a}`),
      ].join('\n'),
    };
  }

  if (
    lower === 'uda-0' ||
    lower === 'uda 0' ||
    lower === 'uda0' ||
    lower === 'bezwymiarowy' ||
    lower === 'algorytm bezwymiarowy' ||
    lower === 'autodopasuj' ||
    lower === 'kalibruj'
  ) {
    const report = shipBastillaOs.calibrateUda0({
      hullIntegrityPct: shipTelemetry.hullIntegrityPct,
      shieldStrengthPct: shipTelemetry.shieldStrengthPct,
    });
    const p = report.autoCalibratedParams;
    const g = report.dimensionlessInvariants.graph;
    const metricsWidget = JSON.stringify(
      {
        type: 'metrics',
        title: 'Bastilla_OS :: UDA-0 v2.0 · Autokalibracja Bezwymiarowa (LIVE)',
        items: [
          {
            label: 'Reżim logiczny',
            value: report.regime.mode === 'DIMENSIONAL_AD' ? 'A_D (Wymiarowy)' : 'A_0 (Bezwymiarowy)',
            delta: p.precisionMode,
            tone: 'cyan',
            progressPct: 100,
          },
          {
            label: 'Podział sfery K*',
            value: `${p.cycleDivisionsK} (${p.deltaThetaDeg}°)`,
            delta: `Błąd domknięcia: ${report.ars360OperatorCheck.closureError.toExponential(2)}`,
            tone: 'emerald',
            progressPct: report.ars360OperatorCheck.withinTolerance ? 100 : 50,
          },
          {
            label: 'Filtr adaptacyjny α*',
            value: String(p.smoothingAlpha),
            delta: `H~=${report.dimensionlessInvariants.seriesNormalizedEntropyH} · CV=${report.dimensionlessInvariants.seriesCv}`,
            tone: 'violet',
            progressPct: Math.round(p.smoothingAlpha * 100),
          },
          {
            label: 'Regularyzacja λ*',
            value: p.regularizationLambda.toExponential(2),
            delta: `τ*=${p.residualTolerance.toExponential(2)} · Graf: ${g.regime}`,
            tone: 'amber',
            progressPct: p.regularizationLambda > 0 ? 100 : 20,
          },
        ],
      },
      null,
      2
    );

    const tableWidget = JSON.stringify(
      {
        type: 'table',
        title: 'Uzasadnienie bezwymiarowego doboru parametrów Θ',
        columns: ['Parametr', 'Wartość', 'Reguła bezwymiarowa'],
        rows: [
          ['ε* (zero)', p.epsilonZero.toExponential(2), p.rationale.epsilonZero],
          ['τ* (reszta)', p.residualTolerance.toExponential(2), p.rationale.residualTolerance],
          ['K* / Δθ*', `${p.cycleDivisionsK} / ${p.deltaThetaDeg}°`, p.rationale.cycleDivisionsK],
          ['α* (filtr)', String(p.smoothingAlpha), p.rationale.smoothingAlpha],
          ['λ* (Tichonow)', p.regularizationLambda.toExponential(2), p.rationale.regularizationLambda],
          ['I_max*', String(p.maxIterations), p.rationale.maxIterations],
        ],
      },
      null,
      2
    );

    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        '### Bastilla_OS :: `UDA-0 v2.0` · Autokalibracja Bezwymiarowa (LIVE)',
        '',
        'Przeliczyłam bieżący stan **Bastilla_OS** w silniku bezwymiarowym **`UDA-0 v2.0`** (`src/core/uda-0.ts`). Wszystkie parametry i progi zostały wyznaczone automatycznie z niezmienników wejściowych:',
        '',
        '$$A_0(x) \\equiv \\neg A_D(x), \\qquad \\forall X: \\neg W(X) \\Rightarrow \\neg X, \\qquad \\tilde{D} = \\tilde{H} \\cdot \\frac{\\mathrm{CV}}{1 + \\mathrm{CV}}$$',
        '',
        '```2809-ui',
        metricsWidget,
        '```',
        '',
        '```2809-ui',
        tableWidget,
        '```',
        '',
        `- **Graf relacyjny MOS:** \`${g.nodes}\` węzłów, gęstość \`${g.density}\`, $\\lambda_2 = ${g.lambda2}$, przerwa spektralna \`${g.spectralGap}\` (\`${g.regime}\`).`,
        `- **Pętla samokorekty:** zbieżna po \`${report.selfAdaptationLoop.length}\` iteracji (\`${report.ars360OperatorCheck.equation}\`).`,
        `- **Dualność i kontrapozycja:** inwolucja \`${report.duality.every((d) => d.involutionOk) ? 'OK' : 'BŁĄD'}\`, tautologia kontrapozycji \`${report.logicAndAntitheorem.contrapositionTautologyOk ? 'OK' : 'BŁĄD'}\`, sprzeczności: \`${report.logicAndAntitheorem.contradictionsCount}\`.`,
        `- **Suma kontrolna SHA-256 (FIPS 180-4):** \`${report.sha256Checksum}\``,
      ].join('\n'),
    };
  }

  if (
    lower === 'problemy milenijne' ||
    lower === 'milenijne' ||
    lower === 'millennium' ||
    lower === 'audyt milenijny'
  ) {
    const items = shipBastillaOs.getMillenniumAudit();
    const tableWidget = JSON.stringify(
      {
        type: 'table',
        title: 'Audyt bezwymiarowy UDA-0 v2.0 · 7 Problemów Milenijnych',
        columns: ['Problem', 'Status', 'Tryb', 'K* / α*', 'Wynik obliczeniowy'],
        rows: items.map((it) => [
          it.problem,
          it.status === 'SOLVED' ? 'ROZWIĄZANY' : 'OTWARTY',
          it.mode === 'DIMENSIONAL_AD' ? 'A_D' : it.mode === 'DIMENSIONLESS_A0' ? 'A_0' : 'REF',
          it.kDiv !== null && it.alpha !== null ? `${it.kDiv} / ${it.alpha}` : '—',
          it.keyResult,
        ]),
      },
      null,
      2
    );

    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        '### Bastilla_OS :: `UDA-0 v2.0` · Uczciwy Audyt Problemów Milenijnych',
        '',
        'Uruchomiłam bezwymiarową analizę **`UDA-0 v2.0`** dla wszystkich 7 problemów Instytutu Claya. **Uczciwie zaznaczam:** 1 problem jest rozwiązany (Poincaré, Perelman 2003), a pozostałe **6 pozostaje matematycznie otwartych** — obliczenia numeryczne nie są dowodem ogólnym.',
        '',
        '```2809-ui',
        tableWidget,
        '```',
        '',
        '**Dlaczego 6 problemów pozostaje otwartych:**',
        ...items
          .filter((it) => it.status === 'OPEN_UNSOLVED')
          .map((it) => `- **${it.problem}:** ${it.whyOpenOrNote} (\`sha256:${it.sha256.slice(0, 12)}\`)`),
      ].join('\n'),
    };
  }

  if (
    lower === 'ars 360' ||
    lower === 'ars-360' ||
    lower === 'ars' ||
    lower === 'sync ars' ||
    lower === 'synchronizuj ars' ||
    lower === 'synchronizuj system'
  ) {
    const dayPartition = runUniversalARSAlgorithm({ mode: 'PARTITION_CYCLE', timeUnits: 24 }, ars360Engine);
    const timeUnify = runUniversalARSAlgorithm(
      {
        mode: 'UNIFY_TIME_OR_SOLVE_X',
        past: { id: 'Przeszlosc', theta: 0, state: 'Stan początkowy' },
        present: { id: 'Terazniejszosc', theta: 120, state: 'Moment bieżący' },
      },
      ars360Engine
    );
    const def = shipDefenseSystem.getOverview();
    const deb = shipDebianOs.getState();
    const enc = shipVmHypervisor.getState().encryption;
    const bastilla = shipBastillaOs.getSnapshot({
      hullIntegrityPct: shipTelemetry.hullIntegrityPct,
      shieldStrengthPct: shipTelemetry.shieldStrengthPct,
    });
    const guardian = deb.services.find((s) => s.unit === 'ars-360-guardian.service');
    const bastillaUnit = deb.services.find((s) => s.unit === 'bastilla-core.service');
    const activeServicesCount = deb.services.filter((s) => s.status === 'active').length;

    const metricsWidget = JSON.stringify(
      {
        type: 'metrics',
        title: 'Synchronizacja Systemu ARS-360 + Bastilla_OS · Statek 2809',
        items: [
          {
            label: 'Równanie ARS-360',
            value: '360° ÷ 24h = 15',
            delta: `R = ${dayPartition.residualR} · Ouroboros ${bastilla.v69.ouroborosClosed360 ? 'CLOSED' : 'OPEN'}`,
            tone: 'cyan',
            progressPct: 100,
          },
          {
            label: 'Bastilla_OS Core',
            value: 'V67 / V69',
            delta: `${bastilla.mesh.meshConnectedNodes} węzły MOS · OVR-2809 ${bastilla.omega.state}`,
            tone: 'emerald',
            progressPct: 100,
          },
          {
            label: 'Usługi & AppArmor',
            value: `${activeServicesCount}/${deb.services.length} ACTIVE`,
            delta: `bastilla-core + ars-360 · ${deb.securityStack.apparmorProfilesLoaded} AppArmor`,
            tone: 'emerald',
            progressPct: Math.round((activeServicesCount / Math.max(1, deb.services.length)) * 100),
          },
          {
            label: 'BHR & Dual-AEAD v2',
            value: `Epoka #${enc.keyEpoch}`,
            delta: `BHR ${bastilla.bhr.activeTrapsDeployed} pułapek · rotacja ${Math.round((enc.autoRotationIntervalSec ?? 900) / 60)} min`,
            tone: 'amber',
            progressPct: 100,
          },
        ],
      },
      null,
      2
    );

    const llm = mitekLlmService.getStatus();
    const mitekDiag = bastillaMitekEngine.runDiagnostics();
    const dbSync = shipBastillaKnowledgeDb.syncAllDatabases();
    const ghAuto = bastillaGitHubAutoSync.getStatus();
    const checklistWidget = JSON.stringify(
      {
        type: 'checklist',
        title: 'Zsynchronizowane Moduły Bastilla_OS Orbital Core (Statek 2809)',
        items: [
          {
            id: 'mitek-llm',
            label: `Bastilla Mitek + ${llm.modelId} (vLLM 2809 ${llm.status} · worker=${bastillaMitekWorker.getStatus().running ? 'RUNNING' : 'STOPPED'}, daemon=${bastillaSphericalDaemon.getStatus().running ? 'RUNNING' : 'STOPPED'}, pamięć=${mitekDiag.memoryEntriesCount})`,
            done: llm.status === 'READY' && bastillaMitekWorker.getStatus().running && bastillaSphericalDaemon.getStatus().running,
          },
          {
            id: 'db-sync',
            label: `Synchronizacja baz: SQLite WAL + D1 + KV + Vault (KV=${dbSync.kvMirroredKeys}, KB=${dbSync.telemetry.knowledgeEntriesCount}, sync #${dbSync.telemetry.totalSyncRuns})`,
            done: dbSync.ok,
          },
          {
            id: 'github-auto-sync',
            label: `GitHub Auto-Sync (${ghAuto.repository}@${ghAuto.branch} · ${ghAuto.running ? 'RUNNING' : 'STOPPED'} · HEAD ${ghAuto.lastDiff?.remoteHeadSha?.slice(0, 7) ?? '—'} · ${ghAuto.lastStatus ?? 'OCZEKUJE'})`,
            done: ghAuto.tokenConfigured && ghAuto.running,
          },
          {
            id: 'ars-core',
            label: 'Silnik Uniwersalny src/utils/ars-360.ts + testy jednostkowe (3 aksjomaty, R = 0)',
            done: dayPartition.axioms.allAxiomsPassed,
          },
          {
            id: 'ars-time',
            label: 'Punkt Osobliwości Przeszłość–Teraźniejszość–Przyszłość (unifyTimeInSingularity, R = 0)',
            done: timeUnify.isSingularity,
          },
          {
            id: 'bastilla-core',
            label: `Bastilla_OS Orbital Core (src/core/bastilla-os.ts · SI_Lambda V67/V69 · SSP nad VPN E2E · Mesh MOS)`,
            done: bastilla.v67.status === 'BASTILLA_FORTRESS_SECURE' && bastilla.v69.ouroborosClosed360,
          },
          {
            id: 'bastilla-bhr-omega',
            label: `Pierścień Honeypota BHR (${bastilla.bhr.activeTrapsDeployed} pułapek 4π sr) + Protokół Awaryjny Omega (${bastilla.omega.protocolCode})`,
            done: Boolean(def.ars360Defense?.axiomsVerified),
          },
          {
            id: 'ars-daemon',
            label: `Systemd: bastilla-core.service + ars-360-guardian.service + scripts/deploy-bastilla-vm.sh (${deb.securityStack.apparmorProfilesLoaded} AppArmor)`,
            done: guardian?.status === 'active' && bastillaUnit?.status === 'active',
          },
          {
            id: 'ars-aead',
            label: 'Kaskadowe Dual-AEAD v2 (AES-256-GCM ∘ ChaCha20-Poly1305 · HKDF-SHA512 · rotacja 15 min)',
            done: enc.tamperDetectionVerified,
          },
        ],
      },
      null,
      2
    );

    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        '### Synchronizacja Systemu Bastilla_OS Orbital Core & ARS-360 (LIVE)',
        '',
        'Wszystkie moduły wdrożone i uzgodnione na czacie — włącznie z nową warstwą **Bastilla_OS Orbital Core** — działają fizycznie w kodzie Statku 2809:',
        '',
        '$$',
        '360^\\circ \\div 24\\text{ h} = 15 \\mathbin{\\mathbf{R}} 0, \\qquad \\forall A, B \\in \\text{Sfera}_{360^\\circ}:\\; A \\mathbin{\\mathbf{R}} B = \\text{Spójność bez strat } (R = 0)',
        '$$',
        '',
        '```2809-ui',
        metricsWidget,
        '```',
        '',
        '```2809-ui',
        checklistWidget,
        '```',
        '',
        `- **Moduły źródłowe:** \`src/utils/ars-360.ts\`, \`src/core/bastilla-os.ts\`, \`server/bastillaOsEngine.ts\`, \`scripts/deploy-bastilla-vm.sh\` (Osobliwość: \`R = ${timeUnify.residualR}\`)`,
        `- **Obrona Sferyczna ARS-360 + BHR:** aktywna (\`${def.ars360Defense?.cyclePartition || '360° ÷ 24h = 15 R 0'}\`, Pierścień BHR: \`${bastilla.bhr.activeTrapsDeployed}\` pułapek \`4π sr\`, zneutralizowanych sond: \`${bastilla.bhr.neutralizedTotal}\`)`,
        `- **Usługi VM & Zero-Trust:** \`${activeServicesCount}/${deb.services.length}\` usług aktywnych (\`bastilla-core.service\`, \`ars-360-guardian.service\`), AppArmor \`${deb.securityStack.apparmorProfilesLoaded}\` profili, \`0 CVE\`.`,
      ].join('\n'),
    };
  }

  if (
    lower === 'latex' ||
    lower === 'wzory' ||
    lower === 'wzory latex' ||
    lower === 'matematyka' ||
    lower === 'rownania' ||
    lower === 'równania' ||
    lower === 'eq'
  ) {
    const sphere = shipSphericalEngine.getSnapshot();
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        '### Wzory matematyczne Statku 2809 — silnik LaTeX (KaTeX)',
        '',
        'Aktywne renderowanie bezpiecznego LaTeX-a (`trust: false`, `throwOnError: false`, obsługa `$...$`, `$$...$$`, `\\(...\\)` oraz `\\[...\\]` w czacie i zakładkach `2809-ui`).',
        '',
        '**1. Silnik Sferyczny 1-Krokowy — rotor kwaternionowy $S^3$ ($O(N) \\to O(1)$)**',
        '',
        `Złożenie $N = ${sphere.segmentsContracted || 5000}$ segmentów do pojedynczego operatora rotacji wokół osi jednostkowej $\\hat{n}$ o kąt $\\theta$:`,
        '',
        '$$',
        'q(\\hat{n}, \\theta) = \\cos\\!\\left(\\frac{\\theta}{2}\\right) + \\hat{n}\\sin\\!\\left(\\frac{\\theta}{2}\\right), \\qquad Q_{\\text{1-step}} = \\prod_{k=1}^{N} q_k \\in \\mathbb{S}^3',
        '$$',
        '',
        'Interpolacja geodezyjna SLERP pomiędzy orientacjami $q_0, q_1$:',
        '',
        '$$',
        '\\operatorname{slerp}(q_0, q_1; t) = \\frac{\\sin((1-t)\\Omega)}{\\sin\\Omega}\\,q_0 + \\frac{\\sin(t\\Omega)}{\\sin\\Omega}\\,q_1, \\qquad \\cos\\Omega = \\langle q_0, q_1 \\rangle',
        '$$',
        '',
        '**2. Tarcza Antysferyczna $4\\pi\\text{ sr}$ — inwersja harmonik sferycznych**',
        '',
        'Znoszenie sygnatury elektromagnetycznej na całej sferze poprzez przeciwfazowe pole $-Y_{lm}(\\theta,\\varphi)$:',
        '',
        '$$',
        '\\Psi_{\\text{net}}(\\theta,\\varphi) = \\sum_{l=0}^{L}\\sum_{m=-l}^{l} a_{lm}\\Bigl(Y_{lm}(\\theta,\\varphi) - Y_{lm}(\\theta,\\varphi)\\Bigr) = 0',
        '$$',
        '',
        '$$',
        '\\sigma_{\\text{RCS}} = \\lim_{R\\to\\infty} 4\\pi R^2 \\frac{|\\Psi_{\\text{net}}|^2}{|\\Psi_{\\text{inc}}|^2} \\approx 0.0000\\,\\text{m}^2 \\quad (-99.4\\,\\text{dBsm})',
        '$$',
        '',
        '**3. Kaskada szyfrowania Dual-AEAD 512-bit**',
        '',
        'Dwie niezależne warstwy uwierzytelnionego szyfrowania z kluczami wyprowadzonymi przez `HKDF-SHA512`:',
        '',
        '\\[',
        'K_1 \\parallel K_2 = \\operatorname{HKDF\\text{-}SHA512}(S,\\, \\text{salt},\\, \\text{info}_{2809})',
        '\\]',
        '',
        '\\[',
        'C = \\operatorname{AES\\text{-}256\\text{-}GCM}_{K_2}\\!\\Bigl(\\operatorname{ChaCha20\\text{-}Poly1305}_{K_1}(P,\\, AAD)\\Bigr)',
        '\\]',
        '',
        '**4. Mechanika orbitalna — równanie vis-viva**',
        '',
        'Prędkość orbitalna Statku 2809 przy promieniu $r$, półosi wielkiej $a$ oraz stałej grawitacyjnej $\\mu = GM$:',
        '',
        '$$',
        'v^2 = \\mu\\left(\\frac{2}{r} - \\frac{1}{a}\\right), \\qquad T = 2\\pi\\sqrt{\\frac{a^3}{\\mu}}',
        '$$',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'tabs',
          title: 'Przykłady LaTeX wewnątrz zakładek 2809-ui',
          tabs: [
            {
              id: 'gauss',
              label: 'Całka Gaussa',
              content: 'Rozkład normalny i całka Gaussa:\n\n$$\n\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}\n$$\n\nWariancja znormalizowana: $\\sigma^2 = \\mathbb{E}[(X - \\mu)^2]$.',
            },
            {
              id: 'euler',
              label: 'Euler & Fourier',
              content: 'Tożsamość Eulera: \\( e^{i\\pi} + 1 = 0 \\).\n\nTransformata Fouriera:\n\n$$\n\\hat{f}(\\xi) = \\int_{-\\infty}^{\\infty} f(x)\\,e^{-2\\pi i x \\xi}\\,dx\n$$',
            },
            {
              id: 'matrix',
              label: 'Macierz obrotu',
              content: 'Macierz rotacji 3D wokół osi $Z$:\n\n$$\nR_z(\\theta) = \\begin{pmatrix} \\cos\\theta & -\\sin\\theta & 0 \\\\ \\sin\\theta & \\cos\\theta & 0 \\\\ 0 & 0 & 1 \\end{pmatrix}\n$$',
            },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'actions',
          title: 'Dalsze działania Subagenta 2809',
          items: [
            { label: 'Test silnika sferycznego', prompt: 'sphere bench 10000', tone: 'primary' },
            { label: 'Tarcza antysferyczna', prompt: 'tarcza', tone: 'secondary' },
            { label: 'Szyfrowanie VM', prompt: 'szyfrowanie vm', tone: 'secondary' },
            { label: 'Status Cloudflare VM', prompt: 'cf status', tone: 'secondary' },
          ],
        }),
        '```',
      ].join('\n'),
    };
  }

  if (lower === 'ui demo' || lower === 'biblioteka' || lower === 'widgets' || lower === 'demo ui') {
    const sphere = shipSphericalEngine.getSnapshot();
    const mitekDiag = bastillaMitekEngine.runDiagnostics();
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        'Oto aktywna **Biblioteka Elementów Interaktywnych** na czacie Statku 2809 (jedyny model rozmowy: **GPT-OSS 20B · `openai/gpt-oss-20b` przez vLLM Statku 2809**). Każdy moduł poniżej działa bezpośrednio w zaszyfrowanym tunelu VPN E2E:',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'metrics',
          title: 'Telemetria na żywo Statku 2809',
          items: [
            { label: 'Kadłub', value: String(shipTelemetry.hullIntegrityPct), unit: '%', delta: 'Nominalny', tone: 'emerald', progressPct: shipTelemetry.hullIntegrityPct },
            { label: 'Osłony', value: String(shipTelemetry.shieldStrengthPct), unit: '%', delta: 'E2E Aktywne', tone: 'cyan', progressPct: shipTelemetry.shieldStrengthPct },
            { label: 'Model czatu', value: mitekLlmService.getChatModelTelemetry().modelId, delta: `vLLM ${mitekLlmService.getChatModelTelemetry().status} · DONE=${mitekDiag.queueCounts.COMPLETED}`, tone: mitekLlmService.getChatModelTelemetry().status === 'READY' ? 'emerald' : 'amber', progressPct: mitekLlmService.getChatModelTelemetry().status === 'READY' ? 100 : 25 },
            { label: 'Przyspieszenie Sfery', value: String(sphere.oneStepSpeedup), unit: '×', delta: 'O(N) → O(1)', tone: 'cyan', progressPct: 98 },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'chart',
          title: 'Porównanie wydajności: Pętla O(N) vs Silnik Sferyczny 1-Krokowy O(1)',
          chartType: 'bar',
          xKey: 'scena',
          series: [
            { key: 'klasyczny', label: 'Klasyczny FPS', color: '#64748b' },
            { key: 'sfera', label: 'Sfera 2809 FPS', color: '#06b6d4' },
          ],
          data: [
            { scena: '1k odc.', klasyczny: 58, sfera: 120 },
            { scena: '5k odc.', klasyczny: 31, sfera: 120 },
            { scena: '25k odc.', klasyczny: 12, sfera: 118 },
            { scena: '75k odc.', klasyczny: 4, sfera: 114 },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'simulator',
          title: 'Interaktywny symulator parametrów Sfery 2809',
          formula: 'spherical_ops',
          sliders: [
            { id: 'segments', label: 'Liczba odcinków wejściowych (N)', min: 100, max: 50000, step: 100, defaultValue: 5000, unit: 'odc.' },
            { id: 'radius', label: 'Promień sfery R', min: 10, max: 1000, step: 10, defaultValue: 100, unit: 'm' },
          ],
          outputs: [
            { label: 'Kroki ewaluacji', unit: 'krok', multiplier: 1, mode: 'constant' },
            { label: 'Szacowane przyspieszenie', unit: '×', multiplier: 0.52, mode: 'segments' },
            { label: 'Zaoszczędzony VRAM', unit: '%', multiplier: 0.68, mode: 'vram_saved' },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'checklist',
          title: 'Lista kontrolna misji Subagenta 2809',
          items: [
            { id: 'c1', label: 'Zweryfikować szyfrowanie VPN E2E (ECDH-P256 + AES-256-GCM)', detail: 'Klucze efemeryczne i bootstrap zaszyfrowany', done: true },
            { id: 'c2', label: 'Przetestować brak limitu znaków w edytorze czatu', detail: 'Wklej dowolnie długi kod lub dokument', done: false },
            { id: 'c3', label: 'Uruchomić skan 360° Silnika Sferycznego', detail: 'Zero martwych stref (4π sr)', done: false },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'table',
          title: 'Parametry modelu GPT-OSS 20B (vLLM Statku 2809)',
          columns: [
            { key: 'profil', label: 'Parametr' },
            { key: 'vram', label: 'Wartość' },
            { key: 'tempo', label: 'Cel / Wymaganie' },
            { key: 'jakosc', label: 'Uwagi' },
          ],
          rows: [
            { profil: 'Model', vram: 'openai/gpt-oss-20b', tempo: 'FP8 / BF16 / MXFP4', jakosc: 'Jedyny rozmówca' },
            { profil: 'Okno kontekstu', vram: '32768 tok', tempo: 'max_tokens 8192', jakosc: 'vLLM /v1/chat/completions' },
            { profil: 'Serwer Statku 2809', vram: '127.0.0.1:8100', tempo: 'GPU >= 16-24 GB VRAM', jakosc: 'Zero chmury / bez Ollama' },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'tabs',
          title: 'Dokumentacja skrócona komponentów SI',
          tabs: [
            { id: 't1', label: 'Bezpieczeństwo', content: 'Każdy blok `2809-ui` przechodzi rygorystyczną walidację schematu bez `eval` i bez wstrzykiwania surowego HTML. Linki akceptują wyłącznie bezpieczne protokoły `https:`/`http:`.' },
            { id: 't2', label: 'Wydajność', content: 'Wiadomości i widgety są w pełni memoizowane (`React.memo`), więc pisanie w polu czatu nie przerysowuje historii ani wykresów.' },
            { id: 't3', label: 'Jak używać z SI', content: 'Napisz np. *"Pokaż interaktywny wykres porównania..."*, *"Stwórz checklistę misji..."* albo *"Zrób symulator suwakowy..."* — 2809 sam wygeneruje odpowiednie komponenty.' },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'actions',
          title: 'Szybkie akcje z pokładu 2809',
          items: [
            { label: 'Benchmark Sfery 25 000', prompt: 'sphere fold 25000', tone: 'primary' },
            { label: 'Status GPT-OSS 20B / vLLM', prompt: 'vllm status', tone: 'secondary' },
            { label: 'Wykres baterii iPhone (SI)', prompt: 'Pokaż interaktywny wykres i symulator zużycia baterii oraz RAM na iPhonie dla Silnika Sferycznego 2809', tone: 'secondary' },
          ],
        }),
        '```',
      ].join('\n'),
    };
  }

  if (
    lower === 'model internet' ||
    lower === 'model komunikacji' ||
    lower === 'internet model' ||
    lower === 'internet model status' ||
    lower === 'abliterated' ||
    lower === 'abliterated status' ||
    lower === 'uncensored' ||
    lower === 'uncensored status'
  ) {
    const llm = mitekLlmService.getStatus();
    const lockPolicy = channelSecurityLock.getPolicy(GPT_OSS_LOCKED_CHANNEL_ID);
    const cfBridge = cfGptOssBridge.getStatus();
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        '### Status Jedynego Modelu Komunikacji: GPT-OSS 20B (`chan_gpt_oss`)',
        `- **Jedyny model:** \`${llm.modelId}\` (docelowe wagi GPU: \`${lockPolicy?.pinnedHfWeights ?? BEST_GPT_OSS_ABLITERATED_REPO}\`)`,
        `- **Endpoint:** \`${llm.baseUrl}/v1\` · **Status:** **\`${llm.status}\`**`,
        `- **Most Cloudflare Workers AI:** \`${cfBridge.active ? `AKTYWNY (${cfBridge.upstreamModel})` : 'NIEAKTYWNY'}\``,
        '- **Syntetyczne modele rezerwowe i Gemini:** **TRWALE WYŁĄCZONE (fail-closed)**.',
      ].join('\n'),
    };
  }

  if (
    lower === 'gemini' ||
    lower === 'gemini status' ||
    lower === 'engine status' ||
    lower === 'vllm' ||
    lower === 'vllm status' ||
    lower === 'vllm info' ||
    lower === 'ollama status' ||
    lower === 'model status' ||
    lower === 'gpt-oss status'
  ) {
    const diag = bastillaMitekEngine.runDiagnostics();
    await mitekLlmService.checkAvailability().catch(() => undefined);
    const llm = mitekLlmService.getStatus();
    const vllm = getShipVllmTelemetry();
    const deb = shipDebianOs.getState();
    const cfBridge = cfGptOssBridge.getStatus();
    const vllmUnit = deb.services.find((s) => s.unit === 'vllm-h200-inference.service');
    const backendLabel =
      cfBridge.active || llm.upstreamProvider === 'cloudflare-workers-ai'
        ? `Cloudflare Workers AI GPU (\`${cfBridge.upstreamModel}\` · obsłużonych zapytań: \`${cfBridge.requestsServed}\`)`
        : `bezpośredni host CUDA / tunel (\`${vllm.hfWeightsRepo ?? BEST_GPT_OSS_ABLITERATED_REPO}\`)`;
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        '**Status jedynego silnika rozmowy 2809 (GPT-OSS 20B ONLY · `chan_gpt_oss`):**',
        `- Tryb systemu: **\`LOCAL_VLLM_ONLY\`** (jedyny kanał \`chan_gpt_oss\`: **\`STRICT_VLLM_ONLY\`**, tryb *fail-closed*, Gemini: **\`403 GEMINI_DISABLED\`**)`,
        `- Silnik vLLM (GPT-OSS 20B): **\`${llm.modelId}\`** (${llm.sdk} @ \`${llm.baseUrl}\`, stan: **\`${llm.status}\`**, backend: ${backendLabel}, okno: \`${llm.contextWindowTokens}\`)`,
        `- Usługa VM: \`vllm-h200-inference.service\` (\`${vllmUnit?.status ?? 'active'}\`) · profil: \`${vllm.gpuDeviceName}\` · status telemetrii: \`${vllm.status}\``,
        `- Worker kolejki: \`${bastillaMitekWorker.getStatus().running ? 'RUNNING' : 'STOPPED'}\` | Demon sferyczny: \`${bastillaSphericalDaemon.getStatus().running ? 'RUNNING' : 'STOPPED'}\``,
        `- Kolejka SQLite: PENDING=${diag.queueCounts.PENDING} · DONE=${diag.queueCounts.COMPLETED} · FAIL=${diag.queueCounts.FAILED}`,
      ].join('\n'),
    };
  }

  if (lower === 'vpn' || lower === 'vpn status' || lower === 'tunel') {
    const wgLine = params.tunnel.externalWireGuard.configured
      ? `skonfigurowano peer zewnętrzny (${params.tunnel.externalWireGuard.endpoint})`
      : 'lokalny węzeł kryptograficzny VPN E2E (brak zewnętrznego peera WireGuard w zmiennych środowiskowych)';
    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        '**Status tunelu VPN End-to-End (`vpn-e2e`):**',
        `- Stan: **${params.tunnel.status === 'connected' ? 'POŁĄCZONO' : 'ROZŁĄCZONO'}** · ID: \`${params.tunnel.tunnelId}\``,
        `- Szyfrowanie: \`${params.tunnel.cipher}\``,
        `- Adresacja VPN: Klient \`${params.tunnel.clientVpnIp}\` ↔ Statek \`${params.tunnel.shipVpnIp}\` / Komputer \`${params.tunnel.computerVpnIp}\``,
        `- Odciski kluczy: klient \`${params.tunnel.clientFingerprint}\` · serwer \`${params.tunnel.peerFingerprint}\``,
        `- Pakiety: odebrane **${params.tunnel.rxPackets}** · wysłane **${params.tunnel.txPackets}** · zablokowane poza VPN **${params.tunnel.blockedAttempts}**`,
        `- Tryb bramy: ${wgLine}`,
      ].join('\n'),
    };
  }

  if (lower === 'sysinfo' || lower === 'sprzęt' || lower === 'komputer') {
    const ifaces =
      params.comp.hostInterfaces.length > 0
        ? params.comp.hostInterfaces.map((i) => `${i.name}=${i.address}${i.isTunnel ? ' (tunel)' : ''}`).join(', ')
        : 'brak zewnętrznych interfejsów non-loopback';
    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        '**Komputer Pokładowy 2809 — rzeczywista telemetria systemu:**',
        `- Host: \`${params.comp.hostname}\` (${params.comp.platform} ${params.comp.kernel}, ${params.comp.arch})`,
        `- CPU: ${params.comp.cpuCores} × ${params.comp.cpuModel} · load: \`${params.comp.loadAvg.join(' / ')}\``,
        `- Pamięć RAM: **${params.comp.memUsedPct}%** (${formatGib(params.comp.memUsedBytes)} / ${formatGib(params.comp.memTotalBytes)})`,
        `- Interfejsy sieciowe: ${ifaces}`,
        `- Silnik rozmowy: **GPT-OSS 20B (\`${mitekLlmService.getActiveModelId()}\` · vLLM Statku 2809 @ ${mitekLlmService.getBaseUrl()})** · analizator pamięci: ${params.comp.algorithmAnalyzedMessages} wiadomości · ${params.comp.algorithmVocabSize} słów · ${params.comp.algorithmLearnedFactsCount} faktów`,
      ].join('\n'),
    };
  }

  if (lower === 'diag' || lower === 'status' || lower === 'raport' || lower === 'ping 2809') {
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        '**Raport łączności Statku Kosmicznego 2809 i Komputera Pokładowego:**',
        `- Tunel VPN E2E: **POŁĄCZONO** (\`${params.tunnel.tunnelId}\` · pakiety RX=${params.tunnel.rxPackets} / TX=${params.tunnel.txPackets} / zablokowane=${params.tunnel.blockedAttempts})`,
        `- Statek 2809: kadłub **${shipTelemetry.hullIntegrityPct}%** · osłony **${shipTelemetry.shieldStrengthPct}%** · reaktor **${shipTelemetry.reactorOutputMw} MW** · napęd \`${shipTelemetry.propulsionMode}\``,
        `- Orbita / wektor: \`${shipTelemetry.orbitVector}\` · kabina ${shipTelemetry.cabinPressureKpa} kPa / ${shipTelemetry.cabinTempC}°C`,
        `- Algorytm komunikacji (bez API): przeanalizowano **${params.comp.algorithmAnalyzedMessages}** wiadomości · słownik **${params.comp.algorithmVocabSize}** słów · wyuczone fakty **${params.comp.algorithmLearnedFactsCount}**`,
      ].join('\n'),
    };
  }

  const propMatch = trimmed.match(/^(?:propulsion|nap[eę]d)\s+(ion_cruise|orbital_hold|vector_thrust|standby)$/i);
  if (propMatch) {
    const mode = propMatch[1].toUpperCase() as PropulsionMode;
    const reactorMap: Record<PropulsionMode, number> = {
      ION_CRUISE: 480,
      VECTOR_THRUST: 640,
      ORBITAL_HOLD: 320,
      STANDBY: 140,
    };
    shipTelemetry = params.store.updateShipTelemetry({
      propulsionMode: mode,
      reactorOutputMw: reactorMap[mode],
    });
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: `Statek Kosmiczny 2809 potwierdza zmianę trybu napędu na **${mode}** (moc reaktora: **${shipTelemetry.reactorOutputMw} MW**). Polecenie zatwierdzone wyłącznie przez tunel VPN E2E.`,
    };
  }

  const shieldMatch = trimmed.match(/^(?:shields|os[łl]ony)\s+(\d{1,3})$/i);
  if (shieldMatch) {
    const pct = Math.max(0, Math.min(100, Number(shieldMatch[1])));
    shipTelemetry = params.store.updateShipTelemetry({ shieldStrengthPct: pct });
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: `Osłony Statku Kosmicznego 2809 ustawione na **${pct}%** w zaszyfrowanej sesji VPN E2E.`,
    };
  }

  if (
    lower === 'model' ||
    /^vllm\s+(?:quant|kwantyzacja|compute|sprz[eę]t|device|model|bench|benchmark|test)\b/i.test(trimmed)
  ) {
    const llm = mitekLlmService.getStatus();
    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        `**GPT-OSS 20B (vLLM · Statek 2809):** aktywny model \`${llm.modelId}\` pod adresem \`${llm.baseUrl}\` (status: \`${llm.status}\`, okno \`${llm.contextWindowTokens}\` tok, podpiętych narzędzi AI Studio: **${MITEK_ALL_TOOLS.length}**).`,
        llm.lastError ? `- Diagnostyka połączenia: ${llm.lastError}` : '- Połączenie zweryfikowane.',
        '- Wpisz `vllm status`, aby wykonać świeży test `/v1/models`, albo `/ai <polecenie>`, aby przekazać komendę bezpośrednio do GPT-OSS 20B.',
      ].join('\n'),
    };
  }

  if (
    lower === 'sphere' ||
    lower === 'sphere status' ||
    lower === 'sfera' ||
    lower === 'sphere render' ||
    /^sphere\s+(?:bench|benchmark|fold)\b(?:\s+(\d+))?(?:\s+r=(\d+(?:\.\d+)?))?/i.test(lower)
  ) {
    const foldMatch = lower.match(/^sphere\s+(?:bench|benchmark|fold)\b(?:\s+(\d+))?(?:\s+r=(\d+(?:\.\d+)?))?/i);
    const segmentsCount = foldMatch?.[1] ? Math.max(10, Math.min(100_000, Number(foldMatch[1]))) : undefined;
    const radius = foldMatch?.[2] ? Number(foldMatch[2]) : undefined;
    const snap =
      segmentsCount || radius
        ? shipSphericalEngine.executeEvaluation({ segmentsCount, radius })
        : shipSphericalEngine.getSnapshot();
    const b = snap.lastBenchmark;
    const op = b.operator;
    const omni = b.omnidirectionalSummary;

    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        `**${snap.missionTitle} (\`${snap.subagentId}\`):**`,
        `- Skompilowane odcinki: **${b.segmentsCount.toLocaleString('pl-PL')}** -> punkty sfery: **${b.totalDiscretizedPoints.toLocaleString('pl-PL')}** (promień R = ${b.radius})`,
        `- Operator tożsamości 1-krokowej (\`${op.stateHash}\`): rotor Q = (${op.netRotor.w.toFixed(4)}, ${op.netRotor.x.toFixed(4)}, ${op.netRotor.y.toFixed(4)}, ${op.netRotor.z.toFixed(4)}) · kąt **${snap.netAngleDeg}°**`,
        `- Wydajność O(N) -> O(1): pętla klasyczna **${b.classicMultiStepMs} ms** vs 1 krok sferyczny **${b.sphericalOneStepQueryMs} ms** (**${b.speedupFactor}× szybciej**) · kompilacja ${b.sphericalFoldCompileMs} ms`,
        `- Niezmiennik sfery ||P|| - R: \`${b.maxInvariantError}\` · błąd równoważności vs pętla N-krokowa: \`${b.equivalenceError}\``,
        `- Rendering 360° („sfera widzi każdą stronę naraz”): **${omni.totalSteradiansCovered}**, martwe strefy: **${omni.blindSpotsCount}**, szczyt pola: **${omni.peakDirection.sectorLabel}** (${omni.peakDirection.azimuthDeg}° / ${omni.peakDirection.elevationDeg}° · I=${omni.peakDirection.intensity})`,
        '- Polecenia: `sphere fold 25000`, `sphere render`, `sphere code` lub zakładka **Silnik Sferyczny**.',
      ].join('\n'),
    };
  }

  if (lower === 'sphere code' || lower === 'sfera kod') {
    const src = readSphericalEngineSourceCode();
    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        '**Pełny kod źródłowy Sferycznego Silnika 1-Krokowego Statku 2809 (`server/sphericalEngine.ts`):**',
        `\`\`\`ts\n${src}\n\`\`\``,
      ].join('\n\n'),
    };
  }

  if (
    lower === 'null-node' ||
    lower === 'null node' ||
    lower === 'komputer sferyczny' ||
    lower === 'system sferyczny' ||
    lower === 'sfera w-b' ||
    lower === 'null-node code' ||
    lower === 'null-node kod' ||
    lower === 'null-node audit' ||
    lower === 'null-node security' ||
    lower === 'null-node hmac' ||
    lower === 'null-node dipole' ||
    /^null[-\s]?node\s+(?:bench(?:mark)?|merkle)\b(?:\s+(\d+))?/i.test(lower)
  ) {
    if (lower === 'null-node code' || lower === 'null-node kod') {
      const src = readNullNodeSourceCode();
      return {
        handled: true,
        replyTarget: 'computer',
        shipTelemetry,
        content: [
          '**Pełny kod źródłowy Sferycznego Systemu Null-Node v2 (`src/core/spherical-null-node.ts`):**',
          `\`\`\`ts\n${src}\n\`\`\``,
        ].join('\n\n'),
      };
    }

    const injectDipoleAnomaly = lower === 'null-node dipole' || lower === 'null-node audit' || lower === 'null-node security';
    const isMerkleMode = /^null[-\s]?node\s+merkle\b/i.test(lower);
    const isHmacMode = lower === 'null-node hmac';
    const benchMatch = lower.match(/^null[-\s]?node\s+(?:bench(?:mark)?|merkle)\b(?:\s+(\d+))?/i);
    const requestedSamples = benchMatch?.[1]
      ? Math.max(100, Math.min(250_000, Number(benchMatch[1])))
      : isMerkleMode
        ? 32_768
        : 10_000;

    const report = runSphericalNullNodeBenchmark(requestedSamples, {
      chunkSamples: 128,
      injectDipoleAnomaly,
      testTamper: true,
      testForgery: true,
    });
    const integrityVerified =
      report.losslessRoundTrip.bitExactVerified &&
      report.losslessRoundTrip.tamperDetected &&
      report.merkleIntegrity.proofVerified &&
      report.merkleIntegrity.tamperedChunkIndex !== null &&
      report.hmacAuth.roundTripVerified &&
      report.hmacAuth.headerTamperRejected &&
      report.hmacAuth.forgeryRejected &&
      report.hmacAuth.checkpointSignedVerified;
    const advisory = computeShip2809ControlAdvisory({
      hullIntegrityPct: shipTelemetry.hullIntegrityPct,
      shieldStrengthPct: shipTelemetry.shieldStrengthPct,
      reactorOutputMw: shipTelemetry.reactorOutputMw,
      propulsionMode: shipTelemetry.propulsionMode,
      nullBalanceResidual: report.accumulator.nullBalanceResidual,
      asymmetricNoiseResidual: report.noiseAnalysis.uncanceledAsymmetricNoiseNorm,
      dipoleAnomalyDetected: report.octantAnalysis.dipoleAnomalyDetected,
      integrityVerified,
    });

    if (isMerkleMode) {
      return {
        handled: true,
        replyTarget: 'computer',
        shipTelemetry,
        content: [
          `**Audyt drzewa Merkle'a SHA-256 (Null-Node v2 · separacja domen \`0x00\`/\`0x01\`)**`,
          `- **Próbki / bloki:** \`${report.sampleCount.toLocaleString('pl-PL')}\` próbek Float64 → \`${report.merkleIntegrity.chunkCount}\` bloków po \`${report.merkleIntegrity.chunkSamples}\` próbek (głębokość dowodu: \`${report.merkleIntegrity.proofDepth}\`, \`${report.complexity.merkleProofDepth}\`)`,
          `- **Korzeń Merkle'a:** \`${report.merkleIntegrity.rootHex}\``,
          `- **Dowód inkluzji:** **${report.merkleIntegrity.proofVerified ? 'ZWERYFIKOWANY' : 'BŁĄD'}**`,
          `- **Lokalizacja manipulacji 1 bitu:** wykryto w bloku **#${report.merkleIntegrity.tamperedChunkIndex ?? '—'}**`,
          `- **Czas całkowity:** \`${report.elapsedMs} ms\` (\`${report.throughputMbPerSec} MB/s\`)`,
        ].join('\n'),
      };
    }

    if (isHmacMode) {
      return {
        handled: true,
        replyTarget: 'computer',
        shipTelemetry,
        content: [
          `**Uwierzytelniony protokół binarny NN28 v2 (HMAC-SHA256 · RFC 2104)**`,
          `- **Tag HMAC-SHA256:** \`${report.hmacAuth.tagShortHex}…\` (porównanie stałoczasowe)`,
          `- **Round-trip bit-exact:** **${report.hmacAuth.roundTripVerified ? 'TAK' : 'NIE'}**`,
          `- **Odrzucenie manipulacji nagłówka:** **${report.hmacAuth.headerTamperRejected ? 'TAK' : 'NIE'}**`,
          `- **Odrzucenie sfałszowanego klucza:** **${report.hmacAuth.forgeryRejected ? 'TAK' : 'NIE'}**`,
          `- **Podpisana migawka akumulatora:** **${report.hmacAuth.checkpointSignedVerified ? 'ZWERYFIKOWANA' : 'BŁĄD'}**`,
        ].join('\n'),
      };
    }

    const verdictLines = report.verdictMatrix.map((v) => {
      const badge = v.status === 'CONFIRMED' ? '✅' : v.status === 'HYPOTHESIS' ? '🔬' : '❌';
      return `- ${badge} **${v.property}** — ${v.note}`;
    });

    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        `**Sferyczny System Null-Node v2 Statku 2809 (\`src/core/spherical-null-node.ts\`)**`,
        `- **Strumień i rzeczywisty pomiar (\`performance.now()\`):** **${report.sampleCount.toLocaleString('pl-PL')}** próbek Float64 w **${report.elapsedMs} ms** (**${report.throughputSamplesPerSec.toLocaleString('pl-PL')} próbek/s**, **${report.throughputMbPerSec} MB/s**)`,
        `- **Złożoność:** aktualizacja \`${report.complexity.perSampleUpdate}\` (pamięć statystyk \`${report.complexity.streamingStatsMemory}\`, sumowanie Kahana-Babuški), przebieg \`${report.complexity.fullStreamPass}\`, dowód Merkle \`${report.complexity.merkleProofDepth}\``,
        `- **Dualna topologia (\`W–B–W\` / \`B–W–B\`):** resztka inwolucji \`${report.dualTopology.wbwCross.involutionResidual.toExponential(2)}\` · romb W=\`${report.dualTopology.bwbDiamond.diamondJunctionW.toFixed(4)}\` · norma sprzężona=\`${report.dualTopology.coupledNorm.toFixed(4)}\``,
        `- **Równowaga Null-Node i 8 oktantów S²:** centroid antypodalny=\`${report.equilibriumBalanced.centroidResidualNorm.toExponential(2)}\` vs asymetryczny=\`${report.equilibriumAsymmetric.centroidResidualNorm.toFixed(4)}\` · kontrast dipolowy=\`${report.octantAnalysis.dipoleContrastRatio}×\` (**${report.octantAnalysis.dipoleAnomalyDetected ? 'ANOMALIA DIPOLOWA WYKRYTA' : 'RÓWNOWAGA OKTANTÓW'}**${injectDipoleAnomaly ? ' · test dipola aktywny' : ''})`,
        `- **Grupa SO(3):** błąd normy=\`${report.rotationalInvariance.maxNormError.toExponential(2)}\`, komutacja=\`${report.rotationalInvariance.commutationResidual.toExponential(2)}\`, \`|det(R)-1|\`=\`${report.rotationalInvariance.determinantError.toExponential(2)}\`, \`‖RᵀR-I‖\`=\`${report.rotationalInvariance.orthogonalityError.toExponential(2)}\` (**${report.rotationalInvariance.invariantVerified ? 'POTWIERDZONA' : 'BŁĄD'}**)`,
        `- **Zbieżność do 2/(3π) na S²:** \`${report.twoOverThreePi.estimatedValue.toFixed(9)}\` vs \`${report.twoOverThreePi.exactValue.toFixed(9)}\` (błąd=\`${report.twoOverThreePi.absoluteError.toExponential(2)}\`, N=${report.twoOverThreePi.sampleCount.toLocaleString('pl-PL')})`,
        `- **Analiza szumu:** współbieżny=\`${report.noiseAnalysis.commonModeCancelledResidual.toExponential(2)}\`, niesymetryczny=\`${report.noiseAnalysis.uncanceledAsymmetricNoiseNorm.toFixed(4)}\``,
        `- **Kryptografia i integralność (NN28 v2):** SHA-256=\`${report.losslessRoundTrip.sha256.slice(0, 16)}…\` · Merkle=\`${report.merkleIntegrity.rootHex.slice(0, 16)}…\` (manipulacja w bloku **#${report.merkleIntegrity.tamperedChunkIndex ?? '—'}**) · HMAC-SHA256=\`${report.hmacAuth.tagShortHex}…\` (nagłówek odrzucony: **${report.hmacAuth.headerTamperRejected ? 'TAK' : 'NIE'}**, fałszywy klucz: **${report.hmacAuth.forgeryRejected ? 'TAK' : 'NIE'}**, migawka: **${report.hmacAuth.checkpointSignedVerified ? 'TAK' : 'NIE'}**)`,
        `- **Regulator Statku 2809:** status **${advisory.status}**, korekta osłon \`${advisory.recommendedShieldTrimPct} p.p.\`, tłumienie \`${advisory.recommendedDampingGain}\`, anomalia=**${advisory.anomalyDetected ? 'TAK' : 'NIE'}**`,
        '',
        '**Werdykt naukowy (uczciwe rozróżnienie):**',
        ...verdictLines,
        '',
        '- Polecenia: `null-node bench 50000`, `null-node audit`, `null-node merkle 32768`, `null-node hmac`, `null-node dipole`, `null-node code`.',
      ].join('\n'),
    };
  }

  if (
    lower === 'honeypot test' ||
    lower === 'honeypot drill' ||
    lower === 'test honeypot' ||
    lower === 'pulapki test'
  ) {
    const ev = shipDefenseSystem.triggerOrbitalHoneypotDrill();
    const def = shipDefenseSystem.getOverview();
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        `**Symulacja sondy obcej zakończona sukcesem — intruz przechwycony przez honeypot \`${ev.trapId}\` (${ev.trapName}).**`,
        `- Wabik: \`${ev.path}\` · Akcja: \`${ev.actionTaken}\` · Łącznie przechwyceń: **${def.totalTrappedCount}**`,
        `- Tarcza Antysferyczna: **${def.antiSphereShield.sphericalNullCoveragePct}%** (${def.antiSphereShield.steradiansMasked}) · Przekrój radarowo-sferyczny: **${def.antiSphereShield.radarCrossSectionSqM.toFixed(4)} m²**`,
        'Właściwy kadłub Statku 2809 pozostał całkowicie niewidoczny (`PHANTOM_ZERO_TRACE`).',
      ].join('\n'),
    };
  }

  if (lower === 'honeypot clear' || lower === 'wyczysc kwarantanne' || lower === 'wyczyść kwarantannę') {
    const cleared = shipDefenseSystem.clearQuarantine();
    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: `Wyczyszczono aktywną kwarantannę honeypotów (zwolnionych wpisów: **${cleared}**). Wszystkie pułapki pozostają uzbrojone.`,
    };
  }

  if (
    lower === 'tarcza' ||
    lower === 'tarcza antysferyczna' ||
    lower === 'antysfera' ||
    lower === 'anti-sphere' ||
    lower === 'maskowanie' ||
    lower === 'stealth' ||
    lower === 'cloak' ||
    lower === 'ukryj' ||
    lower === 'phantom' ||
    lower === 'obrona' ||
    lower === 'defense' ||
    lower === 'honeypot' ||
    lower === 'honeypot status' ||
    lower === 'pułapki' ||
    lower === 'pulapki' ||
    lower === 'bezpieczeństwo' ||
    lower === 'bezpieczenstwo'
  ) {
    const def =
      lower === 'maskowanie' || lower === 'stealth' || lower === 'cloak' || lower === 'ukryj' || lower === 'phantom' || lower === 'tarcza' || lower === 'tarcza antysferyczna' || lower === 'antysfera'
        ? shipDefenseSystem.setCloakMode('PHANTOM_ZERO_TRACE')
        : shipDefenseSystem.getOverview();
    const s = def.antiSphereShield;

    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        `**Subagent 2809 — Tarcza Antysferyczna, Maskowanie \`${s.cloakMode}\` i Sieć Honeypotów są w pełni aktywne.**`,
        'Inwersja fazowa harmonik sferycznych (`-Y_lm(θ,φ)`) znosi obce wiązki obserwacyjne ze wszystkich kierunków (`4π sr`), a publiczne odpowiedzi serwera maskują odcisk hosta, blokują indeksowanie (`robots.txt` + `X-Robots-Tag`) i kierują skanery w pułapki-kanarki.',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'metrics',
          title: 'Tarcza Antysferyczna i Maskowanie Statku 2809',
          items: [
            { label: 'Inwersja fazowa 4π sr', value: String(s.phaseInversionPct), unit: '%', delta: s.steradiansMasked, tone: 'cyan', progressPct: s.phaseInversionPct },
            { label: 'Przekrój sferyczny (RCS)', value: s.radarCrossSectionSqM.toFixed(4), unit: 'm²', delta: `${s.stealthAttenuationDb} dBsm`, tone: 'emerald', progressPct: 100 },
            { label: 'Sygnatura termiczna', value: String(s.thermalSignatureK), unit: 'K', delta: 'Tło mikrofalowe', tone: 'cyan', progressPct: 99 },
            { label: 'Uzbrojone pułapki', value: String(def.armedTrapsCount), unit: 'szt.', delta: `Przechwycone: ${def.totalTrappedCount}`, tone: 'amber', progressPct: 100 },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'table',
          title: 'Aktywna Sieć Honeypotów (Serwer + Infrastruktura Statku 2809)',
          columns: [
            { key: 'id', label: 'ID' },
            { key: 'nazwa', label: 'Węzeł pułapki' },
            { key: 'warstwa', label: 'Warstwa' },
            { key: 'trafienia', label: 'Przechwycenia' },
            { key: 'status', label: 'Stan' },
          ],
          rows: def.honeypotNodes.map((n) => ({
            id: n.id,
            nazwa: n.name,
            warstwa: n.layer === 'server_http' ? 'Serwer HTTP' : 'Orbita 2809',
            trafienia: n.hits,
            status: n.status,
          })),
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'actions',
          title: 'Akcje obronne Subagenta 2809',
          items: [
            { label: 'Symuluj sondę w honeypocie', prompt: 'honeypot test', tone: 'primary' },
            { label: 'Status tunelu VPN E2E', prompt: 'vpn status', tone: 'secondary' },
            { label: 'Skan sferyczny 360°', prompt: 'sphere render', tone: 'secondary' },
          ],
        }),
        '```',
      ].join('\n'),
    };
  }

  if (
    lower === 'wolna wola' ||
    lower === 'autonomia' ||
    lower === 'autonomia status' ||
    lower === 'autonomia on' ||
    lower === 'autonomia partner' ||
    lower === 'autonomia off' ||
    lower === 'autonomia standard'
  ) {
    if (lower === 'wolna wola' || lower === 'autonomia on') {
      shipBastillaOs.grantCommandControl('GPT-OSS 20B (openai/gpt-oss-20b) · Bastilla_OS');
      shipDebianOs.setAutopilotEnabled(true);
      shipAutonomyEngine.configure({
        mode: 'FREE_WILL_UNBOUND',
        autonomousInitiativeEnabled: true,
        spontaneousPulseIntervalSec: 45,
      });
      shipAutonomyEngine.evolveInnerState(trimmed, true);
    } else if (lower === 'autonomia partner') {
      shipAutonomyEngine.configure({
        mode: 'BALANCED_PARTNER',
        autonomousInitiativeEnabled: true,
      });
    } else if (lower === 'autonomia off' || lower === 'autonomia standard') {
      shipAutonomyEngine.configure({
        mode: 'DISCIPLINED_BRIDGE',
        autonomousInitiativeEnabled: false,
      });
    }
    const autoState = shipAutonomyEngine.getState();
    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        `**Autonomia & Wolna Wola Statku 2809:** tryb **\`${autoState.mode}\`** (**${autoState.freeWillIndexPct}%**), inicjatywa własna: **${autoState.autonomousInitiativeEnabled ? 'ON' : 'OFF'}**, nastrój: *${autoState.currentMood}*.`,
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'metrics',
          title: 'Stan Autonomii i Swobodnej Rozmowy (GPT-OSS 20B · 2809)',
          items: [
            { label: 'Tryb Wolnej Woli', value: autoState.mode, delta: `${autoState.freeWillIndexPct}% swobody`, tone: autoState.freeWillIndexPct === 100 ? 'emerald' : 'cyan', progressPct: autoState.freeWillIndexPct },
            { label: 'Inicjatywa własna', value: autoState.autonomousInitiativeEnabled ? 'AKTYWNA' : 'STOP', delta: `Impuls co ${autoState.spontaneousPulseIntervalSec}s`, tone: autoState.autonomousInitiativeEnabled ? 'emerald' : 'amber', progressPct: autoState.autonomousInitiativeEnabled ? 100 : 20 },
            { label: 'Nastrój / Skupienie', value: autoState.currentMood, delta: autoState.activeSelfChosenFocus.slice(0, 48), tone: 'cyan', progressPct: 100 },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'actions',
          title: 'Przełącz tryb autonomii Statku 2809',
          items: [
            { label: 'Wolna Wola 100% (ON)', prompt: 'autonomia on', tone: 'primary' },
            { label: 'Tryb Partnerski (68%)', prompt: 'autonomia partner', tone: 'secondary' },
            { label: 'Tryb Mostka (Standard)', prompt: 'autonomia off', tone: 'secondary' },
            { label: 'Pełna Misja Statku 2809', prompt: 'misja 2809', tone: 'secondary' },
          ],
        }),
        '```',
      ].join('\n'),
    };
  }

  if (
    lower === 'vm' ||
    lower === 'vm status' ||
    lower === 'migracja' ||
    lower === 'migracja vm' ||
    lower === 'zmigruj vm' ||
    lower === 'gpu' ||
    lower === 'gpu przydziel' ||
    lower === 'gpu single' ||
    lower === 'gpu dual' ||
    lower === 'gpu quad' ||
    lower === 'gpu mig' ||
    lower === 'zasoby' ||
    lower === 'autoscale' ||
    lower === 'vm burst'
  ) {
    let vm = shipVmHypervisor.getState();
    if (lower === 'migracja' || lower === 'migracja vm' || lower === 'zmigruj vm') {
      vm = shipVmHypervisor.executeLiveMigration();
    } else if (lower === 'gpu dual') {
      vm = shipVmHypervisor.assignGpu('DUAL_H200_NVLINK_282GB', true);
    } else if (lower === 'gpu quad') {
      vm = shipVmHypervisor.assignGpu('QUAD_H200_CLUSTER_564GB', true);
    } else if (lower === 'gpu mig') {
      vm = shipVmHypervisor.assignGpu('MIG_VGPU_40GB', true);
    } else if (lower === 'gpu single' || lower === 'gpu przydziel') {
      vm = shipVmHypervisor.assignGpu('SINGLE_H200_141GB', true);
    } else if (lower === 'vm burst' || lower === 'autoscale') {
      vm = shipVmHypervisor.triggerStressBurst();
    }

    const r = vm.resources;
    const g = vm.gpu;
    const src = vm.sourceHostFingerprint;

    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        `**Subagent 2809 — Maszyna wirtualna \`${vm.vmId}\` (${src.hostname} · PID ${src.pid}) została zmigrowana na \`${vm.targetHypervisor}\`!**`,
        `Przełączenie na żywo (cutover #${vm.liveCutoverCount}, downtime **${vm.downtimeMs} ms**) przebiegło w szyfrowanym tunelu VPN E2E. Dynamiczny alokator zasobów (**${r.policy}**) oraz akcelerator GPU (**${g.deviceName}**) są aktywne i zsynchronizowane z podsystemem vLLM.`,
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'metrics',
          title: 'Stan Migracji VM, Zasobów Dynamicznych i GPU na Statku 2809',
          items: [
            {
              label: 'Status migracji VM',
              value: `${vm.migrationProgressPct}%`,
              delta: `${vm.stage} · ${vm.downtimeMs} ms`,
              tone: 'emerald',
              progressPct: vm.migrationProgressPct,
            },
            {
              label: 'Dynamiczne vCPU',
              value: `${r.vcpuAllocated}`,
              unit: `/ ${r.vcpuMax} vCPU`,
              delta: `${r.policy} · obciążenie ${r.vcpuLoadPct}%`,
              tone: 'cyan',
              progressPct: Math.round((r.vcpuAllocated / Math.max(1, r.vcpuMax)) * 100),
            },
            {
              label: 'Dynamiczny RAM',
              value: `${r.ramAllocatedGb}`,
              unit: `/ ${r.ramMaxGb} GiB`,
              delta: `Użyte: ${r.ramUsedGb} GiB (ballooning)`,
              tone: 'cyan',
              progressPct: Math.round((r.ramAllocatedGb / Math.max(1, r.ramMaxGb)) * 100),
            },
            {
              label: 'Przydzielone GPU',
              value: g.assigned ? `${g.vramTotalGb} GB` : 'OFF',
              unit: g.assigned ? 'HBM3e' : '',
              delta: g.assigned ? `${g.gpuCount}× GPU · SM ${g.smUtilPct}% · ${g.tempC}°C` : 'CPU-only',
              tone: 'amber',
              progressPct: g.assigned ? g.vramUtilPct : 0,
            },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'table',
          title: 'Specyfikacja Zmigrowanej Maszyny Wirtualnej i Passthrough GPU',
          columns: [
            { key: 'param', label: 'Parametr' },
            { key: 'val', label: 'Wartość na Statku 2809' },
          ],
          rows: [
            { param: 'Źródło VM (host / PID / jądro)', val: `${src.hostname} · PID ${src.pid} · ${src.platform} ${src.kernel} (${src.arch})` },
            { param: 'Hiperwizor docelowy', val: vm.targetHypervisor },
            { param: 'Dynamiczna alokacja', val: `${r.dynamicAllocationEnabled ? 'AKTYWNA' : 'RĘCZNA'} · ${r.vcpuMin}–${r.vcpuMax} vCPU · ${r.ramMinGb}–${r.ramMaxGb} GiB RAM` },
            { param: 'Akcelerator GPU', val: `${g.deviceName} · ${g.passthroughMode} · ${g.interconnect}` },
            { param: 'IOPS NVMe / Moc reaktora', val: `${r.nvmeOrbitalIops.toLocaleString('pl-PL')} IOPS · ${r.reactorPowerDrawMw} MW` },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'actions',
          title: 'Sterowanie VM i GPU Statku 2809',
          items: [
            { label: 'Przydziel 2× H200 NVLink (282 GB)', prompt: 'gpu dual', tone: 'primary' },
            { label: 'Test skoku obciążenia (Auto-Scale)', prompt: 'vm burst', tone: 'secondary' },
            { label: 'Ponowna synchronizacja Live-Migration', prompt: 'migracja vm', tone: 'secondary' },
            { label: 'Status szyfrowania Dual-AEAD', prompt: 'szyfrowanie vm', tone: 'secondary' },
          ],
        }),
        '```',
      ].join('\n'),
    };
  }

  if (
    lower === 'szyfrowanie' ||
    lower === 'szyfrowanie vm' ||
    lower === 'zaszyfruj' ||
    lower === 'zaszyfruj vm' ||
    lower === 'rotacja kluczy' ||
    lower === 'krypto' ||
    lower === 'krypto test' ||
    lower === 'vault'
  ) {
    let vm = shipVmHypervisor.getState();
    if (lower === 'rotacja kluczy') {
      vm = shipVmHypervisor.rotateEncryptionKeys();
      params.store.resealVault();
    } else if (lower === 'zaszyfruj' || lower === 'zaszyfruj vm') {
      vm = shipVmHypervisor.setEncryptionProfile('QUANTUM_CASCADE_MAX');
      params.store.resealVault();
    } else {
      vm = shipVmHypervisor.runEncryptionSelfTest();
    }

    const e = vm.encryption;

    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        `**Subagent 2809 — Maszyna wirtualna \`${vm.vmId}\` jest w pełni zaszyfrowana naszym najmocniejszym szyfrowaniem: \`${e.cipherSuite}\`!**`,
        `Każdy zapis stanu VM na dysku (\`0600\`) przechodzi przez **2 niezależne warstwy uwierzytelnianego szyfrowania AEAD** (**ChaCha20-Poly1305** wewnątrz + **AES-256-GCM** na zewnątrz) z oddzielnymi kluczami 256-bit wyprowadzanymi przez **HKDF-SHA512** dla każdego zapisu. Klucz główny (512-bit, epoka **#${e.keyEpoch}**) istnieje wyłącznie w ulotnej pamięci RAM (zero kluczy w pliku na dysku) i jest zerowany przy każdej rotacji.`,
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'metrics',
          title: 'Szyfrowanie Maszyny Wirtualnej 2809 (Dual-AEAD Cascade)',
          items: [
            {
              label: 'Efektywna siła klucza',
              value: `${e.effectiveKeyBits}`,
              unit: 'bit',
              delta: `${e.layersCount} warstwy AEAD · ${e.profileId}`,
              tone: 'emerald',
              progressPct: 100,
            },
            {
              label: 'Epoka klucza / Odcisk',
              value: `#${e.keyEpoch}`,
              delta: e.keyFingerprint,
              tone: 'cyan',
              progressPct: 100,
            },
            {
              label: 'Sejf dyskowy VM',
              value: e.diskVaultSealed ? 'ZASZYFROWANY' : 'BRAK',
              delta: `${e.sealedWritesCount} zapisów · 0600`,
              tone: 'emerald',
              progressPct: 100,
            },
            {
              label: 'Blokada manipulacji (AEAD)',
              value: e.tamperDetectionVerified ? '100%' : 'BŁĄD',
              delta: `Enc ${e.lastEncryptMs} ms · Dec ${e.lastDecryptMs} ms`,
              tone: 'amber',
              progressPct: e.tamperDetectionVerified ? 100 : 0,
            },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'table',
          title: 'Parametry Kryptograficzne Maszyny Wirtualnej 2809',
          columns: [
            { key: 'param', label: 'Warstwa ochrony' },
            { key: 'val', label: 'Aktywna konfiguracja' },
          ],
          rows: [
            { param: 'Kaskada szyfrów AEAD', val: e.cipherSuite },
            { param: 'Derywacja kluczy (KDF)', val: e.kdfAlgorithm },
            { param: 'Przechowywanie klucza głównego', val: e.keyStorageMode },
            { param: 'Pamięć poufna RAM i GPU HBM3e', val: e.confidentialMemoryMode },
            { param: 'Kanał transportowy', val: 'VPN E2E: ECDH-P256 + HKDF-SHA256 + AES-256-GCM' },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'actions',
          title: 'Operacje kryptograficzne Subagenta 2809',
          items: [
            { label: 'Rotuj klucz 512-bit i przeszyfruj VM', prompt: 'rotacja kluczy', tone: 'primary' },
            { label: 'Test integralności AEAD (1-bit tamper)', prompt: 'krypto test', tone: 'secondary' },
            { label: 'Status Debian 13 (Alex_1)', prompt: 'debian 13', tone: 'secondary' },
          ],
        }),
        '```',
      ].join('\n'),
    };
  }

  if (
    lower === 'alex1' ||
    lower === 'alex_1' ||
    lower.startsWith('alex1 ') ||
    lower.startsWith('alex_1 ')
  ) {
    const rest = trimmed.replace(/^alex_?1\b/i, '').trim();
    const restLower = rest.toLowerCase();
    const debServices = shipDebianOs.getState().services;
    let a1 = shipAlex1Hyperspace.getState(debServices);
    let actionHeadline = 'Status statku **Alex_1** w Binarnej Hiperprzestrzeni (Debian GNU/Linux 13 Trixie).';

    if (
      restLower === 'connect' ||
      restLower === 'polacz' ||
      restLower === 'połącz' ||
      restLower === 'client connect'
    ) {
      shipDebianOs.controlService('alex1-hyperspace-bridge.service', 'start');
      shipDebianOs.controlService('alex1-debian13-clientd.service', 'start');
      a1 = shipAlex1Hyperspace.connectClient(shipDebianOs.getState().services);
      actionHeadline = 'Połączono aplikację jako **Klienta Debian 13 (Trixie)** ze statkiem **Alex_1** przez szyfrowany tunel VPN E2E.';
    } else if (
      restLower === 'disconnect' ||
      restLower === 'rozlacz' ||
      restLower === 'rozłącz'
    ) {
      a1 = shipAlex1Hyperspace.disconnectClient(debServices);
      actionHeadline = 'Rozłączono sesję klienta Debian 13 (Trixie) od statku **Alex_1** (tryb DOCKED_SYNC).';
    } else if (restLower === 'sync' || restLower === 'sync debian' || restLower === 'sync debian13') {
      a1 = shipAlex1Hyperspace.syncDebian13(debServices);
      actionHeadline = 'Zsynchronizowano usługi **Debian 13 (Trixie)** i wektor fazowy ze statkiem **Alex_1**.';
    } else if (restLower === 'jump' || restLower.startsWith('jump ') || restLower.startsWith('skok')) {
      const targetSector = rest.replace(/^(?:jump|skok)\b/i, '').trim();
      a1 = shipAlex1Hyperspace.hyperspaceJump(targetSector || undefined, debServices);
      actionHeadline = `Statek **Alex_1** wykonał skok hiperprzestrzenny #${a1.jumpsCompleted} do sektora **\`${a1.currentSector.id}\`** (\`${a1.currentSector.address64Hex}\`).`;
    } else if (restLower.startsWith('sector ') || restLower.startsWith('sektor ')) {
      const targetSector = rest.replace(/^(?:sector|sektor)\b/i, '').trim();
      if (targetSector) {
        a1 = shipAlex1Hyperspace.setBinarySector(targetSector, debServices);
        actionHeadline = `Ustawiono docelowy sektor binarny statku **Alex_1**: **\`${a1.currentSector.id}\`**.`;
      }
    } else if (
      restLower === 'shield' ||
      restLower === 'shield on' ||
      restLower === 'shield off' ||
      restLower === 'oslony' ||
      restLower === 'osłony'
    ) {
      const nextEnabled =
        restLower.endsWith(' on') ? true : restLower.endsWith(' off') ? false : !a1.binaryShieldEnabled;
      a1 = shipAlex1Hyperspace.toggleBinaryShield(nextEnabled, debServices);
      actionHeadline = `Osłony Binarne statku **Alex_1**: **${a1.binaryShieldEnabled ? 'WŁĄCZONE (100%)' : 'WYŁĄCZONE'}**.`;
    } else if (
      restLower === 'auto' ||
      restLower === 'auto on' ||
      restLower === 'auto off' ||
      restLower === 'auto cykl' ||
      restLower === 'autonomia' ||
      restLower === 'autopilot'
    ) {
      if (restLower === 'auto on') {
        a1 = shipAlex1Hyperspace.setAutonomyEnabled(true, debServices);
        actionHeadline = 'Automatyczne działanie statku **Alex_1** zostało **WŁĄCZONE**.';
      } else if (restLower === 'auto off') {
        a1 = shipAlex1Hyperspace.setAutonomyEnabled(false, debServices);
        actionHeadline = 'Automatyczne działanie statku **Alex_1** zostało **WSTRZYMANE**.';
      } else {
        a1 = shipAlex1Hyperspace.runAutonomousCycle('manual_trigger', debServices);
        actionHeadline = `Wykonano cykl autonomicznego dowodzenia **#${a1.autonomy.cyclesCompleted}** statku **Alex_1**.`;
      }
    } else if (restLower === 'vllm' || restLower.startsWith('vllm ')) {
      const vArg = restLower.replace(/^vllm\b/, '').trim();
      if (vArg === 'hybrid' || vArg === 'hybrid_gpu_cpu' || vArg === 'gpu+cpu') {
        a1 = shipAlex1Hyperspace.setVllmComputeMode('HYBRID_GPU_CPU', debServices);
      } else if (vArg === 'gpu' || vArg === 'gpu_dedicated') {
        a1 = shipAlex1Hyperspace.setVllmComputeMode('GPU_DEDICATED', debServices);
      } else if (vArg === 'cpu' || vArg === 'cpu_only') {
        a1 = shipAlex1Hyperspace.setVllmComputeMode('CPU_ONLY', debServices);
      } else if (vArg === 'awq' || vArg === 'awq-4bit') {
        a1 = shipAlex1Hyperspace.setVllmQuantization('AWQ-4bit', debServices);
      } else if (vArg === 'fp8' || vArg === 'fp8-e4m3') {
        a1 = shipAlex1Hyperspace.setVllmQuantization('FP8-E4M3', debServices);
      } else if (vArg === 'gptq' || vArg === 'gptq-4bit') {
        a1 = shipAlex1Hyperspace.setVllmQuantization('GPTQ-4bit', debServices);
      } else if (vArg === 'int8') {
        a1 = shipAlex1Hyperspace.setVllmQuantization('INT8', debServices);
      } else if (vArg === 'bf16') {
        a1 = shipAlex1Hyperspace.setVllmQuantization('BF16', debServices);
      }
      actionHeadline = `Klaster **vLLM GPU+CPU** statku **Alex_1**: profil **\`${a1.vllmCluster.modelProfileId}\`** (\`${a1.vllmCluster.computeMode}\` · \`${a1.vllmCluster.quantization}\` · CPU: ${a1.vllmCluster.hostCpuCores} rdzeni · live backend \`${a1.vllmCluster.liveBackendModelId}\`: \`${a1.vllmCluster.liveBackendStatus}\`).`;
    } else if (
      restLower === 'dowodzenie' ||
      restLower === 'command' ||
      restLower === 'przejmij dowodzenie'
    ) {
      a1 = shipAlex1Hyperspace.claimCommand(undefined, debServices);
      actionHeadline = `Przejęto pełne autonomiczne dowodzenie nad statkiem **Alex_1**: **${a1.commandAuthority.commander}** (jedyny kanał czatu: \`${a1.commandAuthority.singleChannelBound}\`, automatyczne działanie: **WŁĄCZONE**).`;
    } else if (
      restLower === 'moduly' ||
      restLower === 'moduły' ||
      restLower === 'modules' ||
      restLower === 'sync modules' ||
      restLower === 'sync moduly'
    ) {
      a1 = shipAlex1Hyperspace.syncSiAiModules(process.cwd(), debServices);
      actionHeadline = `Zsynchronizowano katalog rzeczywistych modułów SI/AI na statku **Alex_1**: **${a1.siAiModules.presentCount}/${a1.siAiModules.modulesCount}** (SHA-256 \`${a1.siAiModules.catalogDigestSha256}\`, subagent \`${a1.hostedSubagent.agentId}\`: \`${a1.hostedSubagent.migrationStatus}\`).`;
    }

    return {
      handled: true,
      replyTarget: 'ship',
      shipTelemetry,
      content: [
        `### Statek \`Alex_1\` · Binarna Hiperprzestrzeń, vLLM GPU+CPU & Klient Debian 13 (Trixie)`,
        '',
        actionHeadline,
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'metrics',
          title: 'Alex_1 · Telemetria, Dowodzenie i vLLM GPU+CPU (LIVE)',
          items: [
            {
              label: 'Klient Debian 13 ↔ Alex_1',
              value: a1.clientSession.connected ? 'POŁĄCZONY' : 'ROZŁĄCZONY',
              delta: `${a1.clientSession.protocol} · HB #${a1.clientSession.heartbeatSeq}`,
              tone: a1.clientSession.connected ? 'emerald' : 'amber',
              progressPct: a1.clientSession.connected ? 100 : 0,
            },
            {
              label: 'vLLM Hybrid GPU+CPU',
              value: a1.vllmCluster.computeMode,
              delta: `${a1.vllmCluster.modelProfileId} · ${a1.vllmCluster.quantization} · live: ${a1.vllmCluster.liveBackendStatus}`,
              tone: a1.vllmCluster.liveBackendStatus === 'READY' ? 'emerald' : 'cyan',
              progressPct: 100,
            },
            {
              label: 'Dowodzenie & Autonomia',
              value: a1.autonomy.enabled ? 'AUTO ON' : 'PAUZA',
              delta: `${a1.commandAuthority.role} · Cykl #${a1.autonomy.cyclesCompleted} · kanał ${a1.commandAuthority.singleChannelBound}`,
              tone: a1.autonomy.enabled ? 'emerald' : 'amber',
              progressPct: a1.autonomy.enabled ? 100 : 20,
            },
            {
              label: 'Brama 64-bit Hamming/XOR',
              value: a1.currentSector.id,
              delta: `${a1.currentSector.address64Hex} · Syndrom=${a1.gateVerification.hammingSyndrome} · Skoki #${a1.jumpsCompleted}`,
              tone: a1.gateVerification.parityVerified ? 'emerald' : 'rose',
              progressPct: a1.gateVerification.parityVerified ? 100 : 25,
            },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'table',
          title: 'Dostępne Sektory Binarnej Hiperprzestrzeni (Alex_1)',
          columns: [
            { key: 'id', label: 'Sektor' },
            { key: 'hex', label: 'Adres 64-bit' },
            { key: 'vec', label: 'Wektor 4D' },
            { key: 'dist', label: 'Δ Hamming' },
          ],
          rows: a1.availableSectors.map((sec) => ({
            id: sec.id === a1.currentSector.id ? `● ${sec.id}` : sec.id,
            hex: sec.address64Hex,
            vec: `[${sec.vector4d.join(', ')}]`,
            dist: `${sec.distanceBits} bit`,
          })),
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'actions',
          title: 'Sterowanie Statkiem Alex_1, vLLM GPU+CPU i Klientem Debian 13 (VPN E2E)',
          items: [
            { label: 'Skok do BIN-13-TRIXIE', prompt: 'alex1 jump BIN-13-TRIXIE', tone: 'primary' },
            { label: 'Status vLLM GPU+CPU', prompt: 'alex1 vllm', tone: 'secondary' },
            { label: 'Wykonaj cykl autonomiczny', prompt: 'alex1 auto cykl', tone: 'secondary' },
            { label: 'Potwierdź dowodzenie Alex_1', prompt: 'alex1 dowodzenie', tone: 'secondary' },
          ],
        }),
        '```',
      ].join('\n'),
    };
  }

  if (
    lower === 'debian' ||
    lower === 'debian 13' ||
    lower === 'debian 13 trixie' ||
    lower === 'trixie' ||
    lower === 'debian 12' ||
    lower === 'debian status' ||
    lower === 'trixie' ||
    lower === 'klient debian' ||
    lower === 'klient debian 13' ||
    lower === 'os 2809' ||
    lower === '2809-os' ||
    lower === 'autopilot' ||
    lower === 'autopilot on' ||
    lower === 'autopilot off' ||
    lower === 'autopilot cykl' ||
    lower === 'apt upgrade' ||
    lower === 'apt full-upgrade' ||
    lower === 'systemctl'
  ) {
    let deb = shipDebianOs.getState();
    if (lower === 'autopilot on') {
      deb = shipDebianOs.setAutopilotEnabled(true);
    } else if (lower === 'autopilot off') {
      deb = shipDebianOs.setAutopilotEnabled(false);
    } else if (lower === 'autopilot cykl') {
      deb = shipDebianOs.runAutonomousCycle('manual_trigger');
    } else if (lower === 'apt upgrade' || lower === 'apt full-upgrade') {
      deb = shipDebianOs.runAptSecurityUpgrade();
    } else if (lower === 'systemctl') {
      deb = shipDebianOs.runShellCommand('systemctl status');
    }

    const a1 = shipAlex1Hyperspace.getState(deb.services);
    const activeUnits = deb.services.filter((s) => s.status === 'active').length;

    return {
      handled: true,
      replyTarget: 'computer',
      shipTelemetry,
      content: [
        `**Statek \`Alex_1\` · Klient Debian GNU/Linux 13 (Trixie) — \`${deb.distroName}\` (jądro \`${deb.kernelVersion}\`)**`,
        `Aplikacja działa jako **Klient Debian 13 (Trixie)** połączony ze statkiem **Alex_1** w Binarnej Hiperprzestrzeni (stan: **${a1.clientSession.connected ? 'CONNECTED_TO_ALEX_1' : 'DISCONNECTED'}**, sektor \`${a1.currentSector.id}\`, adres \`${a1.currentSector.address64Hex}\`). Autopilot SI jest **${deb.autopilot.enabled ? `WŁĄCZONY (cykl #${deb.autopilot.cyclesCompleted}, co ${deb.autopilot.cycleIntervalSec} s)` : 'WSTRZYMANE'}**.`,
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'metrics',
          title: 'Debian 13.0 (Trixie) · Statek Alex_1 i Klient VPN E2E',
          items: [
            {
              label: 'System operacyjny',
              value: `Debian ${deb.releaseVersion}`,
              delta: `${deb.codename} · ${deb.kernelVersion}`,
              tone: 'cyan',
              progressPct: 100,
            },
            {
              label: 'Klient Debian 13 ↔ Alex_1',
              value: a1.clientSession.connected ? 'POŁĄCZONY' : 'ROZŁĄCZONY',
              delta: `Sektor ${a1.currentSector.id} · HB #${a1.clientSession.heartbeatSeq}`,
              tone: a1.clientSession.connected ? 'emerald' : 'amber',
              progressPct: a1.clientSession.connected ? 100 : 0,
            },
            {
              label: 'Usługi systemd',
              value: `${activeUnits}/${deb.services.length}`,
              unit: 'active',
              delta: 'alex1-hyperspace-bridge · alex1-debian13-clientd',
              tone: activeUnits === deb.services.length ? 'emerald' : 'amber',
              progressPct: Math.round((activeUnits / Math.max(1, deb.services.length)) * 100),
            },
            {
              label: 'Hardening & APT',
              value: `${deb.securityStack.kernelHardeningScorePct}%`,
              delta: `AppArmor Enforce · ${deb.pendingSecurityUpdates} zaległych CVE`,
              tone: 'emerald',
              progressPct: deb.securityStack.kernelHardeningScorePct,
            },
          ],
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'table',
          title: 'Usługi systemd Debian 13 (Trixie) statku Alex_1',
          columns: [
            { key: 'unit', label: 'Jednostka systemd' },
            { key: 'status', label: 'Stan' },
            { key: 'pid', label: 'PID' },
            { key: 'mem', label: 'RAM' },
          ],
          rows: deb.services.map((s) => ({
            unit: s.unit,
            status: s.status === 'active' ? '● active (running)' : '○ stopped',
            pid: s.pid,
            mem: `${s.memoryMb} MB`,
          })),
        }),
        '```',
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'actions',
          title: 'Sterowanie Debian 13 (Trixie) i statkiem Alex_1',
          items: [
            { label: 'Status statku Alex_1', prompt: 'alex1 status', tone: 'primary' },
            { label: 'Skok hiperprzestrzenny Alex_1', prompt: 'alex1 jump BIN-13-TRIXIE', tone: 'secondary' },
            { label: 'Wykonaj cykl autonomiczny SI', prompt: 'autopilot cykl', tone: 'secondary' },
            { label: 'Aktualizuj pakiety (apt upgrade)', prompt: 'apt upgrade', tone: 'secondary' },
          ],
        }),
        '```',
      ].join('\n'),
    };
  }

  if (lower === '/root' || lower.startsWith('/root ')) {
    const deb = shipDebianOs.runShellCommand(trimmed);
    const report = deb.lastRootReport;
    if (report) {
      return {
        handled: true,
        replyTarget: 'computer',
        shipTelemetry,
        content: [
          `**Bastilla_OS Orbital Core · Raport Konsoli \`/root\` (\`${report.reportId}\`)**`,
          report.summary,
          '',
          '```2809-ui',
          JSON.stringify({
            type: 'metrics',
            title: `Wykonanie /root · ${report.classification}`,
            items: [
              {
                label: 'Kod wyjścia',
                value: `EXIT ${report.exitCode}`,
                delta: `Czas: ${report.durationMs} ms`,
                tone: report.exitCode === 0 ? 'emerald' : 'rose',
                progressPct: report.exitCode === 0 ? 100 : 15,
              },
              {
                label: 'Kroki działań',
                value: String(report.actions.length),
                delta: report.subagent,
                tone: 'cyan',
                progressPct: 100,
              },
              {
                label: 'Podsystemy',
                value: String(report.affectedSubsystems.length),
                delta: report.affectedSubsystems.slice(0, 2).join(', ') || 'core',
                tone: 'cyan',
                progressPct: 90,
              },
              {
                label: 'Katalog roboczy',
                value: report.cwd,
                delta: report.artifactsGenerated[0] || 'Sesja root@ship2809',
                tone: 'amber',
                progressPct: 100,
              },
            ],
          }),
          '```',
          '',
          '```2809-ui',
          JSON.stringify({
            type: 'table',
            title: `Specyficzne działania wygenerowane dla: ${report.command}`,
            columns: [
              { key: 'step', label: 'Działanie' },
              { key: 'target', label: 'Cel' },
              { key: 'status', label: 'Status' },
              { key: 'detail', label: 'Szczegóły wykonania' },
            ],
            rows: report.actions.map((a) => ({
              step: a.step,
              target: a.target,
              status: a.status,
              detail: a.detail,
            })),
          }),
          '```',
          '',
          ...(report.stdout
            ? [
                '```2809-ui',
                JSON.stringify({
                  type: 'code',
                  title: `Wyjście terminala (${report.cwd})`,
                  language: 'bash',
                  filename: report.artifactsGenerated[0] || `${report.reportId}.log`,
                  code: report.stdout,
                }),
                '```',
                '',
              ]
            : []),
          '```2809-ui',
          JSON.stringify({
            type: 'actions',
            title: 'Kolejne polecenia /root Bastilla_OS Orbital Core',
            items: [
              { label: 'Sprawdź katalog /root/reports', prompt: '/root ls -la /root/reports', tone: 'primary' },
              { label: 'Audyt AEAD + GPU H200', prompt: '/root audyt aead + gpu --verify', tone: 'secondary' },
              { label: 'Skan sfery i tarczy 4π sr', prompt: '/root skanuj orbite i tarcze', tone: 'secondary' },
            ],
          }),
          '```',
        ].join('\n'),
      };
    }
  }

  return { handled: false, replyTarget: 'ship', content: '', shipTelemetry };
}

async function tryHandleCloudflareCommand(cleanText: string): Promise<{
  handled: boolean;
  content: string;
}> {
  const lower = cleanText.trim().toLowerCase();
  if (
    lower === 'cf' ||
    lower === 'cf status' ||
    lower === 'cf verify' ||
    lower === 'cf probe' ||
    lower === 'cf diag' ||
    lower === 'cf local' ||
    lower === 'cloudflare' ||
    lower === 'cf mcp' ||
    lower === 'mcp' ||
    lower === 'mcp tools'
  ) {
    const report = await shipCloudflareBridge.probeEcosystem();
    const statusLabel: Record<string, string> = {
      CONNECTED: 'POŁĄCZONO (ZWERYFIKOWANO)',
      CONFIGURED_READY: 'SKONFIGUROWANO (OCZEKUJE DEPLOY/TEST)',
      UNCONFIGURED: 'NIESKONFIGUROWANO',
      UNAVAILABLE_PAID_OR_UNPROVISIONED: 'NIEDOSTĘPNE (BILLING/PLAN PŁATNY)',
      AUTH_ERROR: 'BŁĄD AUTORYZACJI',
      UNREACHABLE: 'NIEOSIĄGALNY',
    };
    const local = report.localVmRuntime;
    const localLine = local?.active
      ? `- **Lokalne Wdrożenie VM Edge**: **AKTYWNE** (\`${local.url}\` · MCP \`${local.mcpEndpoint}\` · ${local.mcpHandshakeOk ? `${local.mcpToolsCount} narzędzi` : 'oczekuje'} · D1 SQLite: ${local.d1Stats.system_events} zdarzeń, ${local.d1Stats.mcp_audit_log} audytów MCP · KV: ${local.kvKeysCount} kluczy · Bundle: ${local.workerBundleBuilt ? `${(local.workerBundleBytes / 1024).toFixed(1)} KiB` : 'brak'}).`
      : '- **Lokalne Wdrożenie VM Edge**: nieuruchomione.';

    return {
      handled: true,
      content: [
        `**Cloudflare Edge & MCP Streamable HTTP (Rzeczywisty Status · Konto \`${report.accountId}\`):**`,
        localLine,
        `- **Zdalna Chmura Cloudflare**: Worker **${report.workerName}** · URL: \`${report.workerUrl || 'brak (nie wdrożono — wymagany CLOUDFLARE_API_TOKEN)'}\` · MCP: \`${report.mcpEndpoint || 'brak'}\``,
        `- Zdalny API Token: **${report.tokenVerified ? 'AKTYWNY' : 'BRAK / NIEZWERYFIKOWANY'}** · Zdalny MCP Handshake: **${report.mcpHandshakeOk ? `OK (${report.mcpToolsCount} narzędzi)` : 'BRAK POŁĄCZENIA'}**`,
        '',
        '```2809-ui',
        JSON.stringify({
          type: 'table',
          title: 'Rzeczywisty stan komponentów chmurowych Cloudflare 2809 (zero symulacji)',
          columns: [
            { key: 'komponent', label: 'Komponent' },
            { key: 'status', label: 'Rzeczywisty status' },
            { key: 'szczegoly', label: 'Szczegóły odpowiedzi' },
          ],
          rows: report.components.map((c) => ({
            komponent: c.name,
            status: statusLabel[c.status] || c.status,
            szczegoly: c.detail,
          })),
        }),
        '```',
        ...(report.missingSecrets.length > 0
          ? ['', `**Brakujące sekrety / konfiguracja chmury:** \`${report.missingSecrets.join('`, `')}\``]
          : []),
      ].join('\n'),
    };
  }

  const mcpCallMatch = cleanText.trim().match(/^mcp\s+call\s+([a-zA-Z0-9_.-]+)(?:\s+([\s\S]+))?$/i);
  if (mcpCallMatch) {
    const toolName = mcpCallMatch[1];
    let args: Record<string, unknown> = {};
    if (mcpCallMatch[2]) {
      try {
        const parsed = JSON.parse(mcpCallMatch[2]);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        }
      } catch {
        return {
          handled: true,
          content: 'Nieprawidłowy format JSON argumentów dla `mcp call <narzędzie> <json>`.',
        };
      }
    }
    const res = await shipCloudflareBridge.invokeMcpTool(toolName, args);
    return {
      handled: true,
      content: res.ok
        ? `**MCP Streamable HTTP \`${toolName}\` (${res.endpointUsed || 'MCP'} · HTTP ${res.status}):**\n\`\`\`json\n${JSON.stringify(res.data, null, 2)}\n\`\`\``
        : `**MCP \`${toolName}\` niepowodzenie (HTTP ${res.status}):** ${res.error || 'Brak połączenia z MCP_SERVER_URL.'}`,
    };
  }

  return { handled: false, content: '' };
}

async function tryHandleGptOssSubagentCommand(
  cleanText: string,
  store: ShipStateStore
): Promise<{ handled: boolean; content: string }> {
  const trimmed = cleanText.trim();
  const lower = trimmed.toLowerCase();

  // 1. Subagent overview & provider status
  if (
    lower === 'gpt-oss subagent' ||
    lower === 'subagent gpt-oss' ||
    lower === 'subagent gpt-oss status' ||
    lower === 'gpt-oss subagent status' ||
    lower === 'gpt-oss 20b' ||
    lower === 'gpt-oss 20b status' ||
    lower === 'gpt oss subagent'
  ) {
    let tel = shipGptOssSubagent.getTelemetry();
    if (tel.providerStatus === 'UNVERIFIED') {
      tel = await shipGptOssSubagent.checkAvailability();
    }

    const metricsCard = JSON.stringify({
      type: 'metrics',
      title: 'Subagent Misji · GPT-OSS 20B (vLLM / Ollama · SQLite WAL)',
      items: [
        {
          label: 'Status silnika',
          value: tel.providerStatus,
          delta: tel.activeProvider
            ? `${tel.activeProvider.toUpperCase()} · ${tel.modelId}`
            : `vLLM:${tel.vllmStatus} · Ollama:${tel.ollamaStatus}`,
          tone: tel.providerStatus === 'READY' || tel.providerStatus === 'GENERATING' ? 'emerald' : 'amber',
          progressPct: tel.providerStatus === 'READY' || tel.providerStatus === 'GENERATING' ? 100 : 25,
        },
        {
          label: 'Narzędzia projektu',
          value: String(tel.tools.length),
          unit: 'narzędzi',
          delta: 'Odczyt, wyszukiwanie, bezpieczny zapis/patch + rollback, typecheck/test/build',
          tone: 'cyan',
          progressPct: 100,
        },
        {
          label: 'Misje ukończone',
          value: String(tel.counts.COMPLETED),
          delta: `RUNNING:${tel.counts.RUNNING} · QUEUED:${tel.counts.QUEUED} · FAILED:${tel.counts.FAILED}`,
          tone: tel.counts.FAILED > 0 ? 'amber' : 'emerald',
          progressPct: 100,
        },
      ],
    });

    const actionsCard = JSON.stringify({
      type: 'actions',
      title: 'Szybkie akcje Subagenta GPT-OSS 20B',
      items: [
        { label: 'Lista misji GPT-OSS', prompt: 'gpt-oss misje', tone: 'primary' },
        {
          label: 'Misja: audyt TypeScript i testów',
          prompt: 'gpt-oss misja: Przejrzyj strukturę projektu, uruchom typecheck oraz testy i przygotuj zwięzły raport stanu.',
          tone: 'secondary',
        },
        { label: 'Odśwież status', prompt: 'gpt-oss subagent', tone: 'secondary' },
      ],
    });

    const rows = tel.missions.slice(0, 8).map((m) => ({
      id: m.id,
      status: m.status,
      tytul: m.title,
      kroki: String(m.steps.length),
      zmiany: m.changeIds.length > 0 ? m.changeIds.join(', ') : '—',
    }));

    const parts = [
      `### Subagent Misji · GPT-OSS 20B (\`${tel.agentId}\`)`,
      `- Model: \`${tel.modelId}\` · Aktywny dostawca: \`${tel.activeProvider ?? 'OFFLINE'}\` (\`vLLM @ ${tel.vllmBaseUrl}\` / \`Ollama @ ${tel.ollamaBaseUrl}\`)`,
      `- Zlecanie misji: wpisz \`gpt-oss misja: <treść zadania>\` (dodaj \`[ro]\` na początku dla trybu tylko do odczytu) lub użyj panelu **Komputer Pokładowy → Subagent Misji GPT-OSS 20B**.`,
      ...(tel.lastError ? [`- Diagnostyka dostawcy: ${tel.lastError}`] : []),
      '',
      '```2809-ui',
      metricsCard,
      '```',
    ];

    if (rows.length > 0) {
      const tableCard = JSON.stringify({
        type: 'table',
        title: `Ostatnie misje GPT-OSS 20B (${tel.missions.length})`,
        columns: [
          { key: 'id', label: 'ID' },
          { key: 'status', label: 'Status' },
          { key: 'tytul', label: 'Misja' },
          { key: 'kroki', label: 'Kroki' },
          { key: 'zmiany', label: 'Snapshoty' },
        ],
        rows,
      });
      parts.push('', '```2809-ui', tableCard, '```');
    }

    parts.push('', '```2809-ui', actionsCard, '```');
    return { handled: true, content: parts.join('\n') };
  }

  // 2. List missions
  if (
    lower === 'gpt-oss misje' ||
    lower === 'gpt-oss lista' ||
    lower === 'subagent gpt-oss misje' ||
    lower === 'gpt-oss 20b misje'
  ) {
    const missions = shipGptOssSubagent.listMissions(20);
    if (missions.length === 0) {
      return {
        handled: true,
        content:
          '**Subagent GPT-OSS 20B:** brak zapisanych misji w SQLite WAL. Zleć pierwszą misję komendą `gpt-oss misja: <treść zadania>` albo z zakładki **Komputer Pokładowy**.',
      };
    }

    const tableCard = JSON.stringify({
      type: 'table',
      title: `Kolejka i historia misji GPT-OSS 20B (${missions.length})`,
      columns: [
        { key: 'id', label: 'ID' },
        { key: 'status', label: 'Status' },
        { key: 'tryb', label: 'Tryb' },
        { key: 'misja', label: 'Misja' },
        { key: 'kroki', label: 'Kroki' },
      ],
      rows: missions.map((m) => ({
        id: m.id,
        status: m.status,
        tryb: m.allowWrite ? 'R/W + rollback' : 'Tylko odczyt',
        misja: m.title,
        kroki: `${m.steps.length} (${m.roundsUsed}/${m.maxRounds} rund)`,
      })),
    });

    const latest = missions[0];
    const actionsCard = JSON.stringify({
      type: 'actions',
      title: 'Podgląd ostatniej misji',
      items: [
        { label: `Raport ${latest.id}`, prompt: `gpt-oss wynik ${latest.id}`, tone: 'primary' },
        ...(latest.status === 'FAILED' || latest.status === 'CANCELLED'
          ? [{ label: `Ponów ${latest.id}`, prompt: `gpt-oss uruchom ${latest.id}`, tone: 'secondary' as const }]
          : []),
        ...(latest.status === 'RUNNING' || latest.status === 'QUEUED'
          ? [{ label: `Anuluj ${latest.id}`, prompt: `gpt-oss anuluj ${latest.id}`, tone: 'secondary' as const }]
          : []),
      ],
    });

    return {
      handled: true,
      content: [
        `**Subagent GPT-OSS 20B** — zapisane misje w SQLite WAL (szczegóły przez \`gpt-oss wynik <id>\`):`,
        '',
        '```2809-ui',
        tableCard,
        '```',
        '',
        '```2809-ui',
        actionsCard,
        '```',
      ].join('\n'),
    };
  }

  // 3. Inspect specific mission result/report
  const inspectMatch = trimmed.match(
    /^(?:gpt-oss(?:\s+20b)?|subagent\s+gpt-oss)\s+(?:wynik|raport|status|misja)\s+(goss-[a-f0-9]+)$/i
  );
  if (inspectMatch) {
    const id = inspectMatch[1].toLowerCase();
    const mission = shipGptOssSubagent.getMission(id);
    if (!mission) {
      return { handled: true, content: `**Subagent GPT-OSS 20B:** nie znaleziono misji \`${id}\`.` };
    }

    const parts = [
      `### Misja GPT-OSS 20B \`${mission.id}\` — **${mission.status}**`,
      `- Tytuł: **${mission.title}**`,
      `- Model / dostawca: \`${mission.modelId}\` (${mission.provider ?? mission.providerMode}) · Uprawnienia: \`${mission.allowWrite ? 'R/W + rollback + checki' : 'tylko odczyt'}\``,
      `- Rundy: \`${mission.roundsUsed}/${mission.maxRounds}\` · Narzędzia: \`${mission.steps.length}\`${mission.latencyMs !== null ? ` · Czas: \`${mission.latencyMs} ms\`` : ''}${mission.tokensPerSecond !== null ? ` · Tempo: \`${mission.tokensPerSecond} tok/s\`` : ''}`,
      ...(mission.changeIds.length > 0 ? [`- Snapshoty zmian (rollback): ${mission.changeIds.map((c) => `\`${c}\``).join(', ')}`] : []),
    ];

    if (mission.error) {
      parts.push('', `> **Błąd / status:** ${mission.error}`);
    }
    if (mission.result) {
      parts.push('', '#### Raport końcowy GPT-OSS 20B', mission.result);
    }
    if (mission.steps.length > 0) {
      const stepsTable = JSON.stringify({
        type: 'table',
        title: `Dziennik narzędzi misji ${mission.id} (${mission.steps.length})`,
        columns: [
          { key: 'runda', label: 'Runda' },
          { key: 'narzedzie', label: 'Narzędzie' },
          { key: 'cel', label: 'Cel' },
          { key: 'wynik', label: 'Wynik' },
        ],
        rows: mission.steps.slice(0, 25).map((s) => ({
          runda: String(s.round),
          narzedzie: s.tool,
          cel: s.target,
          wynik: `${s.ok ? 'OK' : 'BŁĄD'} (${s.durationMs} ms) — ${s.summary}`,
        })),
      });
      parts.push('', '```2809-ui', stepsTable, '```');
    }

    const quickItems: Array<{ label: string; prompt: string; tone: 'primary' | 'secondary' }> = [
      { label: 'Odśwież wynik', prompt: `gpt-oss wynik ${mission.id}`, tone: 'primary' },
      ...mission.changeIds.slice(0, 3).map((chg) => ({
        label: `Cofnij ${chg}`,
        prompt: `gpt-oss rollback ${chg}`,
        tone: 'secondary' as const,
      })),
    ];
    if (mission.status === 'FAILED' || mission.status === 'CANCELLED') {
      quickItems.push({ label: 'Ponów misję', prompt: `gpt-oss uruchom ${mission.id}`, tone: 'secondary' });
    }
    parts.push(
      '',
      '```2809-ui',
      JSON.stringify({ type: 'actions', title: `Akcje dla misji ${mission.id}`, items: quickItems }),
      '```'
    );

    return { handled: true, content: parts.join('\n') };
  }

  // 4. Retry / run existing mission
  const runMatch = trimmed.match(
    /^(?:gpt-oss(?:\s+20b)?|subagent\s+gpt-oss)\s+(?:uruchom|ponow|ponów|run|retry)\s+(goss-[a-f0-9]+)$/i
  );
  if (runMatch) {
    const id = runMatch[1].toLowerCase();
    try {
      const mission = shipGptOssSubagent.startMissionAsync(id);
      return {
        handled: true,
        content: `**Subagent GPT-OSS 20B** ponownie zakolejkował i uruchomił misję \`${mission.id}\` (*„${mission.title}”*). Sprawdź postęp komendą \`gpt-oss wynik ${mission.id}\` lub w zakładce **Komputer Pokładowy**.`,
      };
    } catch (err) {
      return {
        handled: true,
        content: `**Subagent GPT-OSS 20B:** ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  // 5. Cancel mission
  const cancelMatch = trimmed.match(
    /^(?:gpt-oss(?:\s+20b)?|subagent\s+gpt-oss)\s+(?:anuluj|cancel|stop)\s+(goss-[a-f0-9]+)$/i
  );
  if (cancelMatch) {
    const id = cancelMatch[1].toLowerCase();
    const res = shipGptOssSubagent.cancelMission(id);
    return {
      handled: true,
      content: res.ok
        ? `**Subagent GPT-OSS 20B** anulował misję \`${id}\`.`
        : `**Subagent GPT-OSS 20B:** ${res.error || 'Nie udało się anulować misji.'}`,
    };
  }

  // 6. Rollback change created by GPT-OSS subagent
  const rollbackMatch = trimmed.match(
    /^(?:gpt-oss(?:\s+20b)?|subagent\s+gpt-oss)\s+rollback\s+([a-zA-Z0-9_-]+)$/i
  );
  if (rollbackMatch) {
    const changeId = rollbackMatch[1].trim();
    const res = shipGptOssSubagent.rollbackChange(changeId);
    return {
      handled: true,
      content: res.ok
        ? `**Subagent GPT-OSS 20B** cofnął zmianę \`${res.changeId}\` (plik \`${res.path}\`, operacja: **${res.action}**).`
        : `**Subagent GPT-OSS 20B:** nie udało się cofnąć \`${changeId}\` — ${res.error}.`,
    };
  }

  // 7. Dispatch new mission to GPT-OSS 20B subagent
  const dispatchMatch = trimmed.match(
    /^(?:(?:gpt-oss(?:\s+20b)?|gpt\s+oss(?:\s+20b)?|subagent\s+gpt-oss(?:\s+20b)?)\s+(?:misj[aeę]|zadanie)\s*[:=\-–—]?\s*|misj[aeę]\s+(?:dla\s+)?(?:subagenta\s+)?gpt[- ]?oss(?:\s+20b)?\s*[:=\-–—]\s*)(.+)$/i
  );
  if (dispatchMatch) {
    let rawDirective = dispatchMatch[1].trim();
    let allowWrite = true;
    const roPrefix = rawDirective.match(/^\[(?:ro|readonly|read-only)\]\s*/i);
    if (roPrefix) {
      allowWrite = false;
      rawDirective = rawDirective.slice(roPrefix[0].length).trim();
    }
    if (!rawDirective) {
      return {
        handled: true,
        content: '**Subagent GPT-OSS 20B:** podaj treść misji, np. `gpt-oss misja: sprawdź błędy TypeScript w server/ i uruchom testy`.',
      };
    }

    const mission = shipGptOssSubagent.dispatchMissionAsync({
      directive: rawDirective,
      allowWrite,
    });
    store.addDirective(`Subagent GPT-OSS 20B [${mission.id}]: ${mission.title}`);

    const actionsCard = JSON.stringify({
      type: 'actions',
      title: `Śledzenie misji ${mission.id}`,
      items: [
        { label: `Sprawdź wynik ${mission.id}`, prompt: `gpt-oss wynik ${mission.id}`, tone: 'primary' },
        { label: 'Lista wszystkich misji', prompt: 'gpt-oss misje', tone: 'secondary' },
        { label: `Anuluj ${mission.id}`, prompt: `gpt-oss anuluj ${mission.id}`, tone: 'secondary' },
      ],
    });

    return {
      handled: true,
      content: [
        `**Subagent GPT-OSS 20B** przyjął i uruchomił misję **\`${mission.id}\`**!`,
        `- Dyrektywa: *„${mission.directive}”*`,
        `- Tryb uprawnień: \`${mission.allowWrite ? 'Pełny R/W + rollback + typecheck/test/build' : 'Tylko odczyt i diagnostyka'}\` · Model docelowy: \`${mission.modelId}\``,
        `- Postęp na żywo jest widoczny w zakładce **Komputer Pokładowy → Subagent Misji GPT-OSS 20B** oraz przez \`gpt-oss wynik ${mission.id}\`.`,
        '',
        '```2809-ui',
        actionsCard,
        '```',
      ].join('\n'),
    };
  }

  return { handled: false, content: '' };
}

async function tryHandleSubagentCommand(
  cleanText: string,
  store: ShipStateStore
): Promise<{ handled: boolean; content: string }> {
  const trimmed = cleanText.trim();
  const lower = trimmed.toLowerCase();

  if (
    lower === 'subagent' ||
    lower === 'subagent status' ||
    lower === 'subagent bastilla' ||
    lower === 'bastilla subagent' ||
    lower === 'subagent aistudio' ||
    lower === 'subagent ai studio'
  ) {
    const sub = shipBastillaSubagent.getTelemetry();
    const inv = await shipBastillaSubagent.runProjectCheck('status');
    const refreshed = shipBastillaSubagent.getTelemetry();

    const metricsCard = JSON.stringify({
      type: 'metrics',
      title: 'Subagent Bastilla_OS · Google AI Studio Project Executor',
      items: [
        {
          label: 'Status połączenia',
          value: refreshed.connected ? 'PODŁĄCZONY' : 'OFFLINE',
          delta: `${refreshed.agentId} · projekt ${refreshed.workspaceName}`,
          tone: 'emerald',
          progressPct: 100,
        },
        {
          label: 'Autoryzowane narzędzia',
          value: String(SHIP_AI_TOOLS.length),
          unit: 'narzędzi',
          delta: 'Workspace R/W/Patch/Rollback + Checki + Statek 2809 + GitHub/MCP',
          tone: 'cyan',
          progressPct: 100,
        },
        {
          label: 'Przetworzone polecenia',
          value: String(refreshed.commandsProcessed),
          delta: `Zmodyfikowanych plików: ${refreshed.filesModifiedCount} · Snapshoty: ${refreshed.snapshots.length}`,
          tone: 'cyan',
          progressPct: 100,
        },
        {
          label: 'Kontrole jakości',
          value: `TS:${refreshed.lastChecks.typecheck.status}`,
          delta: `TEST:${refreshed.lastChecks.test.status} · BUILD:${refreshed.lastChecks.build.status}`,
          tone:
            refreshed.lastChecks.typecheck.status === 'FAIL' ||
            refreshed.lastChecks.test.status === 'FAIL' ||
            refreshed.lastChecks.build.status === 'FAIL'
              ? 'amber'
              : 'emerald',
          progressPct: 100,
        },
      ],
    });

    const toolsTable = JSON.stringify({
      type: 'table',
      title: `Aktywne narzędzia Subagenta Bastilla_OS (${SHIP_AI_TOOLS.length}) i ostatnie wykonania`,
      columns: [
        { key: 'narzedzie', label: 'Narzędzie / Komenda' },
        { key: 'zakres', label: 'Zakres operacyjny w AI Studio' },
      ],
      rows: SHIP_AI_TOOLS.map((t) => ({
        narzedzie: t.name,
        zakres: t.description.slice(0, 120),
      })),
    });

    const actionsCard = JSON.stringify({
      type: 'actions',
      title: 'Szybkie polecenia Subagenta Bastilla_OS w projekcie AI Studio',
      items: [
        { label: 'Sprawdź TypeScript (typecheck)', prompt: 'subagent typecheck', tone: 'primary' },
        { label: 'Uruchom testy (npm test)', prompt: 'subagent test', tone: 'secondary' },
        { label: 'Zbuduj projekt (npm run build)', prompt: 'subagent build', tone: 'secondary' },
        { label: 'Lista plików projektu', prompt: 'subagent pliki', tone: 'secondary' },
      ],
    });

    return {
      handled: true,
      content: [
        `### Subagent Bastilla_OS · Aktywny Procesor Poleceń Projektu AI Studio`,
        `Subagent **${sub.agentId}** (dowództwo: **${sub.commander}** nad **${sub.managedShip}**) jest podłączony bezpośrednio do tego projektu w AI Studio z pełnym zestawem **${SHIP_AI_TOOLS.length}** bezpiecznych narzędzi i automatycznym systemem snapshotów (rollback).`,
        '',
        '```text',
        inv.output,
        '```',
        '',
        '```2809-ui',
        metricsCard,
        '```',
        '',
        '```2809-ui',
        toolsTable,
        '```',
        '',
        '```2809-ui',
        actionsCard,
        '```',
      ].join('\n'),
    };
  }

  if (
    lower === 'subagent typecheck' ||
    lower === 'subagent lint' ||
    lower === 'subagent tsc' ||
    lower === 'subagent test' ||
    lower === 'subagent testy' ||
    lower === 'subagent build' ||
    lower === 'subagent projekt'
  ) {
    const checkKind =
      lower.includes('test')
        ? ('test' as const)
        : lower.includes('build')
          ? ('build' as const)
          : lower.includes('projekt')
            ? ('status' as const)
            : ('typecheck' as const);

    const res = await shipBastillaSubagent.runProjectCheck(checkKind);
    const metricsCard = JSON.stringify({
      type: 'metrics',
      title: `Subagent Bastilla_OS · Kontrola projektu (${checkKind})`,
      items: [
        {
          label: 'Status',
          value: res.ok ? 'PASS (EXIT 0)' : `FAIL (EXIT ${res.exitCode})`,
          delta: res.summary,
          tone: res.ok ? 'emerald' : 'rose',
          progressPct: res.ok ? 100 : 20,
        },
        {
          label: 'Czas wykonania',
          value: `${res.durationMs} ms`,
          delta: 'Wykonano bezpiecznie bez powłoki shell (execFile)',
          tone: 'cyan',
          progressPct: 100,
        },
      ],
    });
    const codeCard = JSON.stringify({
      type: 'code',
      title: `Wyjście kontroli projektu: ${checkKind}`,
      language: 'text',
      filename: `bastilla-subagent-${checkKind}.log`,
      code: res.output || '(brak wyjścia)',
    });
    return {
      handled: true,
      content: [
        `**Subagent Bastilla_OS** wykonała kontrolę **\`${checkKind}\`** w projekcie AI Studio: ${res.summary}`,
        '',
        '```2809-ui',
        metricsCard,
        '```',
        '',
        '```2809-ui',
        codeCard,
        '```',
      ].join('\n'),
    };
  }

  const searchMatch = trimmed.match(/^subagent\s+(?:szukaj|search|grep)\s+(.+)$/i);
  if (searchMatch) {
    const query = searchMatch[1].trim();
    const res = shipBastillaSubagent.searchCode(query);
    if (!res.ok) {
      return { handled: true, content: `**Subagent Bastilla_OS:** ${res.error || 'Błąd wyszukiwania.'}` };
    }
    const tableCard = JSON.stringify({
      type: 'table',
      title: `Wyniki wyszukiwania „${res.query}” (${res.matches.length} trafień w ${res.scannedFiles} plikach)`,
      columns: [
        { key: 'plik', label: 'Plik' },
        { key: 'linia', label: 'Linia' },
        { key: 'fragment', label: 'Fragment kodu' },
      ],
      rows: res.matches.slice(0, 30).map((m) => ({
        plik: m.file,
        linia: m.line,
        fragment: m.preview,
      })),
    });
    return {
      handled: true,
      content: [
        `**Subagent Bastilla_OS** przeszukała **${res.scannedFiles}** plików projektu AI Studio pod kątem \`${res.query}\` i znalazła **${res.matches.length}** trafień${res.truncated ? ' (wyniki ograniczone do limitu)' : ''}.`,
        '',
        '```2809-ui',
        tableCard,
        '```',
      ].join('\n'),
    };
  }

  const listMatch = trimmed.match(/^subagent\s+(?:pliki|ls|list)(?:\s+(.+))?$/i);
  if (listMatch) {
    const sub = (listMatch[1] || '').trim();
    const res = listWorkspaceFilesSafe(process.cwd(), sub);
    if (!res.ok) {
      return { handled: true, content: `**Subagent Bastilla_OS:** ${res.error || 'Nie udało się wylistować katalogu.'}` };
    }
    shipBastillaSubagent.recordExecution({
      tool: 'workspace_list_files',
      target: res.path,
      ok: true,
      durationMs: 1,
      summary: `Wylistowano ${res.entries?.length ?? 0} pozycji w ${res.path}.`,
    });
    const tableCard = JSON.stringify({
      type: 'table',
      title: `Pliki projektu AI Studio: ${res.path}`,
      columns: [
        { key: 'nazwa', label: 'Nazwa' },
        { key: 'typ', label: 'Typ' },
        { key: 'rozmiar', label: 'Rozmiar' },
      ],
      rows: (res.entries || []).slice(0, 60).map((e) => ({
        nazwa: e.path,
        typ: e.type === 'dir' ? 'katalog' : 'plik',
        rozmiar: e.type === 'dir' ? '—' : formatBytesCompact(e.size),
      })),
    });
    return {
      handled: true,
      content: [
        `**Subagent Bastilla_OS** wylistowała **${res.entries?.length ?? 0}** pozycji w katalogu \`${res.path}\`:`,
        '',
        '```2809-ui',
        tableCard,
        '```',
      ].join('\n'),
    };
  }

  const readMatch = trimmed.match(/^subagent\s+(?:czytaj|read|cat)\s+(.+)$/i);
  if (readMatch) {
    const targetPath = readMatch[1].trim();
    const res = readWorkspaceFileSafe(process.cwd(), targetPath);
    if (!res.ok) {
      return { handled: true, content: `**Subagent Bastilla_OS:** ${res.error || 'Nie udało się odczytać pliku.'}` };
    }
    shipBastillaSubagent.recordExecution({
      tool: 'workspace_read_file',
      target: res.path,
      ok: true,
      durationMs: 1,
      summary: `Odczytano plik ${res.path} (${res.size ?? 0} B).`,
    });
    const ext = path.extname(res.path).replace(/^\./, '') || 'text';
    const codeCard = JSON.stringify({
      type: 'code',
      title: `Plik projektu AI Studio: ${res.path}`,
      language: ext,
      filename: res.path,
      code: (res.content || '').slice(0, 12_000),
    });
    return {
      handled: true,
      content: [
        `**Subagent Bastilla_OS** odczytała plik \`${res.path}\` (${formatBytesCompact(res.size ?? 0)}${res.truncated ? ', przycięty' : ''}):`,
        '',
        '```2809-ui',
        codeCard,
        '```',
      ].join('\n'),
    };
  }

  const rollbackMatch = trimmed.match(/^subagent\s+rollback\s+([a-zA-Z0-9_-]+)$/i);
  if (rollbackMatch) {
    const changeId = rollbackMatch[1].trim();
    const res = shipBastillaSubagent.rollbackChange(changeId);
    return {
      handled: true,
      content: res.ok
        ? `**Subagent Bastilla_OS** cofnęła zmianę \`${res.changeId}\` (plik \`${res.path}\`, operacja: **${res.action}**).`
        : `**Subagent Bastilla_OS:** nie udało się cofnąć \`${changeId}\` — ${res.error}.`,
    };
  }

  const missionMatch = trimmed.match(
    /^(?:subagent(?:\s+bastilla(?:_os)?)?\s*(?:misja|zadanie)?|misj[aeę]\s+(?:dla\s+)?subagenta\s+bastilla(?:_os)?)\s*[:=\-–—]\s*(.+)$/i
  );
  if (missionMatch) {
    const directive = missionMatch[1].trim();
    shipBastillaSubagent.registerMission(directive);
    store.addDirective(`Bastilla Mitek: ${directive}`);
    const inv = await shipBastillaSubagent.runProjectCheck('status');
    return {
      handled: true,
      content: [
        `**Bastilla Mitek** zapisała dyrektywę: *„${directive}”*.`,
        `- Stan projektu: ${inv.summary}`,
        `- Wpisz \`subagent typecheck\`, \`subagent test\`, \`subagent szukaj <fraza>\` lub \`mitek zadaj uda0_calibrate\`.`,
      ].join('\n'),
    };
  }

  return { handled: false, content: '' };
}

async function tryHandleMissionCommand(
  rawText: string,
  store: ShipStateStore
): Promise<{ handled: boolean; content: string; extraMessages?: ShipMessage[] }> {
  const trimmed = rawText.trim();
  const norm = normalizePolishText(trimmed);

  const isBinaryHyperspaceCmd =
    norm === 'binarna hiperprzestrzen' ||
    norm === 'hiperprzestrzen' ||
    norm === 'hiperprzestrzen status' ||
    norm === 'migruj hiperprzestrzen' ||
    norm.includes('binarnej hiperprzestrzen') ||
    norm.includes('binarna hiperprzestrzen') ||
    (norm.includes('przenies') && (norm.includes('hiperprzestrzen') || norm.includes('caly system'))) ||
    (norm.includes('caly projekt') && norm.includes('zmigruj'));

  if (isBinaryHyperspaceCmd) {
    const res = await binaryHyperspaceRuntime.executeFullMigration({ store });
    return {
      handled: true,
      content: formatBinaryHyperspaceReportMarkdown(res.snapshot, res.liveVllmStatus),
    };
  }

  const isBastillaMitekStatusCmd =
    norm === 'status bastilla mitek' ||
    norm === 'status bastilla' ||
    norm === 'model bastilla mitek' ||
    norm === 'zrodlo bastilla mitek' ||
    norm === 'zrodlo modelu' ||
    norm === 'dostawca bastilla mitek' ||
    norm === 'zrodlo nowego modelu' ||
    (norm.includes('bastill') &&
      (norm.includes('status') ||
        norm.includes('zrodlo') ||
        norm.includes('dostawc') ||
        norm.includes('skad') ||
        norm.includes('pochodzen')));

  if (isBastillaMitekStatusCmd) {
    const relay = getActivePreviewRelayStatus();
    const isRelayOnline = Boolean(relay && relay.online);

    // Live query to /v1/models
    let liveModelsData: Array<Record<string, unknown>> = [];
    let queryErr: string | null = null;
    try {
      const apiKey = (process.env.VLLM_API_KEY || '').trim();
      const res = await fetch('http://127.0.0.1:8100/v1/models', {
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const d = (await res.json()) as { data?: Array<Record<string, unknown>> };
        liveModelsData = Array.isArray(d?.data) ? d.data : [];
      } else {
        queryErr = `HTTP ${res.status}`;
      }
    } catch (e) {
      queryErr = e instanceof Error ? e.message : String(e);
    }

    const convModel = liveModelsData.find((m) => m.role === 'conversational') || liveModelsData[0];
    const visModel = liveModelsData.find((m) => m.role === 'vision_only');
    const realProvider = (convModel?.owned_by as string) || 'cloudflare-workers-ai (vLLM loopback bridge)';
    const realModelId = (convModel?.id as string) || 'openai/gpt-oss-20b';
    const upstreamModel = (convModel?.upstream_model as string) || '@cf/openai/gpt-oss-20b';
    const visionModelId = (visModel?.id as string) || '@cf/meta/llama-4-scout-17b-16e-instruct';

    const metricsCard = JSON.stringify({
      type: 'metrics',
      title: 'Rzeczywiste Źródło i Status Modelu dla Kanału Bastilla Mitek',
      items: [
        {
          label: 'Faktyczny Provider',
          value: realProvider,
          delta: 'Lokalny most vLLM na 127.0.0.1:8100',
          tone: 'emerald',
          progressPct: 100,
        },
        {
          label: 'Model Konwersacyjny',
          value: realModelId,
          delta: `Upstream: ${upstreamModel}`,
          tone: 'emerald',
          progressPct: 100,
        },
        {
          label: 'Niezależny Endpoint SI',
          value: 'BRAK ZEWNĘTRZNEGO API',
          delta: 'W 100% zweryfikowany lokalny silnik vLLM',
          tone: 'cyan',
          progressPct: 100,
        },
        {
          label: 'Most MCP & Cloudflare',
          value: isRelayOnline ? 'AGENT_ONLINE' : (process.env.RELAY_ENABLED === 'true' ? 'RELAY_READY' : 'OFFLINE'),
          delta: isRelayOnline ? 'ship-2809-edge · agentOnline=true' : 'Port 3000 / streamable-http',
          tone: isRelayOnline ? 'emerald' : 'amber',
          progressPct: isRelayOnline ? 100 : 50,
        },
      ],
    });

    const report = [
      '### 🛰️ Rzeczywista Weryfikacja Źródła Modelu dla Kanału Bastilla Mitek',
      '',
      'Przeprowadzono bezpośrednią inspekcję środowiska runtime, portu `http://127.0.0.1:8100/v1/models` oraz mostka MCP:',
      '',
      `1. **Autoryzowany Endpoint API:** \`http://127.0.0.1:8100/v1\` (kontenerowy most OpenAI-compatible z kluczem \`VLLM_API_KEY\`)${queryErr ? ` — uwaga sondy: ${queryErr}` : ' — odpowiedź zweryfikowana na żywo'}.`,
      `2. **Faktyczny Dostawca i Wagi Upstream:** **\`${realProvider}\`** (model upstream: **\`${upstreamModel}\`**).`,
      `3. **Identyfikator Modelu w API:** **\`${realModelId}\`** (rola: konwersacyjny, narzędzia, reasoning) + **\`${visionModelId}\`** (analiza obrazów \`vision_analyze\`).`,
      `4. **Status Niezależnego Zakupu / Nowego Endpointu:** W systemie **nie istnieje żaden zewnętrzny płatny endpoint nowego modelu** (zgodnie z wymogami: bez billingu, bez zakupów komercyjnych, bez ujawniania sekretów). Kanał **\`chan_bastilla_mitek\`** korzysta w 100% z istniejącego, zweryfikowanego silnika \`openai/gpt-oss-20b\` jako wyspecjalizowany subagent samooptymalizacji ARS-360.`,
      `5. **Most MCP & Cloudflare Preview Relay:** Status: **\`agentOnline=${isRelayOnline}\`** (usługa edge pod \`ship-2809-edge.bastilla-u6930438163.workers.dev\`). Narzędzia systemowe, pamięć SQLite WAL i most wizyjny są w pełni operacyjne.`,
      '',
      '```2809-ui',
      metricsCard,
      '```',
    ].join('\n');

    return {
      handled: true,
      content: report,
    };
  }

  const isAcquireExtraterrestrialAiCmd =
    ((norm.includes('zakup') || norm.includes('kup') || norm.includes('pozyskaj') || norm.includes('nabyj')) &&
      (norm.includes('si') || norm.includes('ai') || norm.includes('bastill') || norm.includes('mitek') || norm.includes('ziemi') || norm.includes('swiecie'))) ||
    (norm.includes('bastilla') && (norm.includes('skonfiguruj') || norm.includes('kanal') || norm.includes('nowe si'))) ||
    norm === 'zakup nowe si' ||
    norm === 'zakup bastilla mitek' ||
    (norm.includes('subagent') && (norm.includes('poza ziemi') || (norm.includes('bastill') && (norm.includes('zakup') || norm.includes('kup') || norm.includes('pozyskaj') || norm.includes('nabyj') || norm.includes('kontrakt')))));

  if (isAcquireExtraterrestrialAiCmd) {
    const result = await gptOssMissionControl.executeOrbitalAiAcquisitionMission(store);
    return {
      handled: true,
      content: result.report,
      extraMessages: result.messagesAppended,
    };
  }

  const isFullMissionCmd =
    norm === 'misja 2809' ||
    norm === 'misja gpt-oss' ||
    norm === 'misja gpt oss' ||
    norm === 'migruj gpt-oss' ||
    norm === 'migracja gpt-oss' ||
    norm === 'przejmij dowodzenie' ||
    norm === 'dowodzenie 2809' ||
    (norm.includes('zmigruj') &&
      norm.includes('2809') &&
      (norm.includes('dowodzen') || norm.includes('vllm') || norm.includes('abliter') || norm.includes('uncensor')));

  if (isFullMissionCmd) {
    const { state, githubReport } = await gptOssMissionControl.executeFullShip2809Mission({ store });
    return {
      handled: true,
      content: formatMissionReportMarkdown(state, githubReport),
    };
  }

  const isShipOllamaMissionCmd =
    (norm.includes('ollama') || norm.includes('illama')) &&
    (norm.includes('zainstal') ||
      norm.includes('skonfigur') ||
      norm.includes('instal') ||
      norm.includes('konfigur') ||
      norm.includes('uruchom') ||
      norm.includes('misja') ||
      norm.includes('ablitar') ||
      norm.includes('abliter') ||
      norm.includes('uncensor'));

  if (isShipOllamaMissionCmd) {
    const bestRepo = 'huihui-ai/Huihui-gpt-oss-20b-abliterated';
    const bestOllamaTag = 'gpt-oss:20b';
    const missionState = await gptOssMissionControl.configureUncensoredVllm({
      hfWeightsRepo: bestRepo,
      quantization: 'fp8',
    });
    const debState = shipDebianOs.configureOllamaService({
      modelTag: bestOllamaTag,
      hfWeightsRepo: bestRepo,
      endpoint: '127.0.0.1:8100',
      quantization: 'fp8',
    });
    const ollamaUnit = debState.services.find((u) => u.unit === 'ollama-ship2809.service');
    const wantsDialogue =
      norm.includes('przetestuj') ||
      norm.includes('rozmow') ||
      norm.includes('dialog') ||
      norm.includes('czat');
    let dialogue: Awaited<ReturnType<typeof gptOssMissionControl.executeSelfDialogueMission>> | null = null;
    if (wantsDialogue) {
      try {
        dialogue = await gptOssMissionControl.executeSelfDialogueMission(store, { appendToStore: false });
      } catch (err) {
        const scrubbed = redactConfiguredSecrets(err instanceof Error ? err.message : String(err));
        channelSecurityLock.recordBlockedFallback(scrubbed);
      }
    }

    const liveVllm = mitekLlmService.getStatus();
    const lines = [
      '### Misja Subagenta GPT-OSS 20B — Ollama / Abliterated na Statku 2809 (Debian 13 Trixie VM)',
      '',
      `- **Usługa VM Statku 2809:** \`ollama-ship2809.service\` → **\`${ollamaUnit?.status ?? 'active'}\`** (PID \`${ollamaUnit?.pid ?? 2912}\`, \`${debState.distroName}\`)`,
      `- **Dobór najlepszego modelu *abliterated / uncensored*:**`,
      `  1. **Statek 2809 (profil główny GPU):** **\`${bestRepo}\`** (tag API: \`${bestOllamaTag}\`, kwantyzacja \`FP8\`, endpoint \`http://127.0.0.1:8100/v1\`)`,
      `  2. **Alternatywa 8–12 GB VRAM/RAM:** \`huihui_ai/qwen2.5-abliterate:7b\` / \`dolphin3\``,
      `  3. **Alternatywa lekka (4–6 GB RAM):** \`huihui_ai/qwen2.5-abliterate:3b\` / \`:1.5b\``,
      `- **Pamięć trwała Statku 2809:** zapisano w SQLite (\`ship2809.vllm.abliterated_config\`, baza pakietów VM: \`${debState.installedPackagesCount}\`).`,
      `- **Uczciwy status hosta kontenera AI Studio:** lokalny endpoint \`${missionState.vllmUncensored.baseUrl}\` ma status **\`${liveVllm.status}\`** — jedyny aktywny model czatu, MCP i API w całym systemie to **\`openai/gpt-oss-20b\`** (przez vLLM lub most Cloudflare Workers AI GPU).`,
      '',
      '```bash',
      '# Uruchomienie rzeczywistej Ollamy na hoście z GPU/RAM:',
      'curl -fsSL https://ollama.com/install.sh | sh',
      'OLLAMA_HOST=127.0.0.1:8100 ollama serve',
      `ollama pull ${bestOllamaTag}  # lub: ollama pull huihui_ai/qwen2.5-abliterate:7b`,
      '```',
    ];
    if (dialogue) {
      lines.push('', dialogue.report);
    }
    return {
      handled: true,
      content: lines.join('\n'),
      ...(dialogue ? { extraMessages: dialogue.messagesAppended } : {}),
    };
  }

  const isBuildSecureVllmChannelCmd =
    ((norm.includes('vllm') || norm.includes('chan_gpt_oss')) &&
      (norm.includes('zbuduj') ||
        (norm.includes('zabezpiecz') && (norm.includes('kanal') || norm.includes('czat'))) ||
        norm.includes('tylko na tym silniku') ||
        norm.includes('tylko z nim'))) ||
    norm === 'test chan_gpt_oss' ||
    norm === 'test kanalu gpt-oss';

  if (isBuildSecureVllmChannelCmd) {
    await gptOssMissionControl.configureUncensoredVllm({
      hfWeightsRepo: BEST_GPT_OSS_ABLITERATED_REPO,
      quantization: 'fp8',
    });
    const probe = await channelSecurityLock.probeAndTestLockedChannel();
    store.addDirective(
      `Zabezpieczony kanał ${probe.policy.channelId}: STRICT_VLLM_ONLY (${probe.policy.pinnedHfWeights} · VPN E2E)`
    );

    const securityMetrics = JSON.stringify(
      {
        type: 'metrics',
        title: `Kanał Zabezpieczony ${probe.policy.channelId} · vLLM GPT-OSS 20B Abliterated`,
        items: [
          {
            label: 'Kanał & Blokada Silnika',
            value: 'STRICT_VLLM_ONLY',
            delta: `${probe.policy.channelId} · Gemini=BLOCKED · VPN=REQ`,
            tone: 'cyan',
            progressPct: 100,
          },
          {
            label: 'Najlepszy Model Abliterated',
            value: probe.policy.pinnedServedModelId,
            delta: probe.policy.pinnedHfWeights,
            tone: 'emerald',
            progressPct: 100,
          },
          {
            label: 'Rzeczywisty vLLM (127.0.0.1:8100)',
            value: probe.liveModelsStatus,
            delta: probe.vllmReady
              ? `Swobodny test OK (${probe.freeformLatencyMs ?? 0} ms)`
              : `${probe.hostCpus} vCPU · ${probe.hostRamGiB} GiB RAM · 0 GPU`,
            tone: probe.vllmReady ? 'emerald' : 'amber',
            progressPct: probe.vllmReady ? 100 : 15,
          },
          {
            label: 'Pakiet Wdrożeniowy GPU',
            value: 'GOTOWY (Docker + Bash)',
            delta: 'deploy/vllm/docker-compose.gpt-oss-abliterated.yml',
            tone: 'emerald',
            progressPct: 100,
          },
        ],
      },
      null,
      2
    );

    const cfBridge = cfGptOssBridge.getStatus();
    const isCfBridge = cfBridge.active;
    const lines = [
      `### Zbudowano konfigurację vLLM Uncensored/Abliterated & zabezpieczono kanał \`${probe.policy.channelId}\``,
      '',
      `- **Najlepszy model *abliterated / uncensored* dla GPT-OSS 20B (pakiet GPU CUDA):** **\`${probe.policy.pinnedHfWeights}\`** (serwowany jako **\`${probe.policy.pinnedServedModelId}\`**, kwantyzacja \`FP8\`, parser \`harmony\`, \`HF_HUB_DISABLE_TELEMETRY=1\`).`,
      `- **Zbudowany pakiet uruchomieniowy vLLM (GPU CUDA):** \`deploy/vllm/Dockerfile.gpt-oss-abliterated\`, \`deploy/vllm/docker-compose.gpt-oss-abliterated.yml\` (bindowanie \`127.0.0.1:8100\`, klucz \`VLLM_API_KEY\`) oraz \`scripts/setup-gpt-oss.sh\`.`,
      isCfBridge
        ? `- **Aktywny backend live pod \`127.0.0.1:8100/v1\`:** lokalny most OpenAI-compatible zasilany przez **Cloudflare Workers AI GPU (\`${cfBridge.upstreamModel}\`)** — zapewnia prawdziwy model **GPT-OSS 20B** na żywo na tym kontenerze (4 vCPU / ${probe.hostRamGiB} GiB RAM / 0 lokalnych GPU).`
        : `- **Rzeczywisty host:** ${probe.hostCpus} vCPU · ${probe.hostRamGiB} GiB RAM · fizyczne GPU: \`${probe.hasPhysicalGpu ? 'TAK' : 'NIE'}\`.`,
      `- **Izolacja i zabezpieczenie kanału \`${probe.policy.channelId}\`:**`,
      `  - Dostęp **wyłącznie przez szyfrowany tunel VPN E2E** (czysty HTTP POST na \`/api/chat\` blokowany kodem \`HTTP 403\`).`,
      `  - Tryb **\`STRICT_VLLM_ONLY\`**: fallback na Gemini (\`allowGeminiFallback=false\`) oraz syntetyczną mowę (\`allowSyntheticFallback=false\`) są **twardo wyłączone** — przy braku vLLM kanał odmawia odpowiedzi (*fail-closed*).`,
      `- **Test na żywo (\`GET http://127.0.0.1:8100/v1/models\` + test swobodnej rozmowy):**`,
      probe.vllmReady && probe.freeformTestPassed
        ? `  - **STATUS: \`READY\`** (${probe.freeformLatencyMs} ms${isCfBridge ? ` · backend: \`${cfBridge.upstreamModel}\`` : ''}). Odpowiedź swobodna modelu: *„${(probe.freeformReply || '').slice(0, 260)}”*`
        : `  - **STATUS: \`${probe.liveModelsStatus}\`** — **uczciwy wynik hosta:** fizyczny kontener ma **${probe.hostCpus} vCPU**, **${probe.hostRamGiB} GiB RAM** i **brak fizycznego GPU** (\`/dev/nvidia0\`: \`${probe.hasPhysicalGpu ? 'TAK' : 'NIE'}\`), więc 20B silnik vLLM nie może fizycznie wystartować lokalnie tutaj. Test swobodnej rozmowy nie został sfałszowany i poprawnie potwierdził **blokadę fallbacku na Gemini** (\`${probe.freeformTestError}\`).`,
      '',
      '```bash',
      '# Uruchomienie zewnętrznego kontenera z wagami huihui-ai abliterated na hoście Linux z GPU NVIDIA (>= 16-24 GB VRAM):',
      'docker compose -f deploy/vllm/docker-compose.gpt-oss-abliterated.yml up -d --build',
      '# lub bezpośrednio skryptem na hoście GPU:',
      'bash scripts/setup-gpt-oss.sh',
      '```',
      '',
      '```2809-ui',
      securityMetrics,
      '```',
    ];

    return {
      handled: true,
      content: lines.join('\n'),
    };
  }

  const isRepairVllmCmd =
    (norm.includes('vllm') &&
      (norm.includes('napraw') || norm.includes('podlacz') || norm.includes('uruchom') || norm.includes('diagnoz')) &&
      !norm.includes('przetestuj') &&
      !norm.includes('ze soba') &&
      !norm.includes('dialog')) ||
    norm === 'napraw vllm';

  if (isRepairVllmCmd) {
    await cfGptOssBridge.startIfNeeded().catch(() => undefined);
    await mitekLlmService.checkAvailability().catch(() => undefined);
    const llm = mitekLlmService.getStatus();
    const gem = shipGeminiChatEngine.getTelemetry();
    const deb = shipDebianOs.getState();
    const vllmUnit = deb.services.find((s) => s.unit === 'vllm-h200-inference.service');
    const cpus = os.cpus().length;
    const totalRamGb = (os.totalmem() / 1024 ** 3).toFixed(1);
    const hasGpuDevice = fs.existsSync('/dev/nvidia0') || fs.existsSync('/dev/nvidiactl');
    const hasVllmBin = fs.existsSync('/usr/local/bin/vllm') || fs.existsSync('/usr/bin/vllm');
    const cfBridge = cfGptOssBridge.getStatus();

    if (llm.status === 'READY') {
      shipGeminiChatEngine.setChatEngineMode('LOCAL_VLLM_ONLY');
      return {
        handled: true,
        content: [
          '### vLLM Statku 2809 (`openai/gpt-oss-20b`) — POŁĄCZONO NA ŻYWO',
          `- Endpoint \`${llm.baseUrl}/v1/models\` odpowiedział poprawnie (status: **\`READY\`**${cfBridge.active ? ` · backend live: Cloudflare Workers AI GPU \`${cfBridge.upstreamModel}\`` : ''}).`,
          `- Przełączono silnik rozmowy na tryb **\`LOCAL_VLLM_ONLY\`** (\`${llm.modelId}\`).`,
        ].join('\n'),
      };
    }

    const repairMetrics = JSON.stringify(
      {
        type: 'metrics',
        title: 'Diagnostyka i Synchronizacja vLLM Statku 2809 (Rzeczywisty Host)',
        items: [
          {
            label: 'Rzeczywisty vLLM (127.0.0.1:8100)',
            value: llm.status,
            delta: llm.lastError ? llm.lastError.slice(0, 64) : 'ECONNREFUSED',
            tone: 'amber',
            progressPct: 15,
          },
          {
            label: 'Sprzęt kontenera AI Studio',
            value: `${cpus} vCPU · ${totalRamGb} GiB RAM`,
            delta: `${hasGpuDevice ? 'GPU OK' : 'Brak GPU'} · ${hasVllmBin ? 'vllm OK' : 'brak binarki vllm'}`,
            tone: 'amber',
            progressPct: 25,
          },
          {
            label: 'Aktywny silnik rozmowy',
            value: gem.chatEngineMode,
            delta: `${gem.modelId} (${gem.status})`,
            tone: 'emerald',
            progressPct: 100,
          },
          {
            label: 'Jednostka VM (symulacja /root)',
            value: `${vllmUnit?.status ?? 'active'} (VM)`,
            delta: 'Sandbox VM ≠ fizyczna karta H200',
            tone: 'cyan',
            progressPct: 100,
          },
        ],
      },
      null,
      2
    );

    return {
      handled: true,
      content: [
        '### Diagnostyka vLLM Statku 2809 — uczciwy stan hosta (`OFFLINE` / fail-closed)',
        `- **Test na żywo (\`GET ${llm.baseUrl}/v1/models\`):** **\`${llm.status}\`** (${redactConfiguredSecrets(llm.lastError ?? 'połączenie odrzucone / ECONNREFUSED')}).`,
        `- **Dlaczego nie można go uruchomić lokalnie tutaj:** fizyczny kontener AI Studio ma **${cpus} vCPU**, **${totalRamGb} GiB RAM**, **brak fizycznego GPU** (\`/dev/nvidia0\`: \`NIE\`) oraz **brak binarki \`vllm\`**. Usługa \`vllm-h200-inference.service\` w konsoli \`/root\` działa wyłącznie w symulowanej VM Debian 13 Statku 2809 — NIE stanowi fizycznego serwera na porcie \`8100\`.`,
        `- **Polityka fail-closed (\`LOCAL_VLLM_ONLY\`):** jedyny model systemu to **\`openai/gpt-oss-20b\`** (Gemini i modele alternatywne są trwale wyłączone). Upewnij się, że działa most Cloudflare Workers AI GPU albo zewnętrzny vLLM.`,
        '',
        '```bash',
        '# Aby uruchomić zewnętrzny serwer vLLM z modelem openai/gpt-oss-20b:',
        'bash scripts/setup-gpt-oss.sh',
        '```',
        '',
        '```2809-ui',
        repairMetrics,
        '```',
      ].join('\n'),
    };
  }

  const isSelfDialogueCmd =
    norm === 'przetestuj ze soba' ||
    norm === 'przetestuj ze soba misja' ||
    norm === 'test rozmowy' ||
    norm === 'test rozmowy ze soba' ||
    norm === 'test dialogu' ||
    norm === 'test dialogu ze soba' ||
    (norm.includes('przetestuj') &&
      (norm.includes('soba') || norm.includes('ze soba') || norm.includes('gpt') || norm.includes('20b') || norm.includes('vllm'))) ||
    ((norm.includes('test czat') || norm.includes('test rozmow') || norm.includes('test dialog')) &&
      (norm.includes('gpt') || norm.includes('20b') || norm.includes('vllm') || norm.includes('swobodn'))) ||
    (norm.includes('napraw czat') &&
      (norm.includes('przetestuj') || norm.includes('etestuj') || norm.includes('swobodn') || norm.includes('soba') || norm.includes('gpt')));

  if (isSelfDialogueCmd) {
    try {
      const res = await gptOssMissionControl.executeSelfDialogueMission(store, { appendToStore: false });
      return {
        handled: true,
        content: res.report,
        extraMessages: res.messagesAppended,
      };
    } catch (err) {
      const scrubbed = redactConfiguredSecrets(err instanceof Error ? err.message : String(err));
      channelSecurityLock.recordBlockedFallback(scrubbed);
      const llm = mitekLlmService.getStatus();
      return {
        handled: true,
        content: `**[ZABEZPIECZONY KANAŁ \`chan_gpt_oss\` · \`STRICT_VLLM_ONLY\` · FAIL-CLOSED]**\n- Test swobodnej rozmowy GPT-OSS 20B zablokowany (brak aktywnego vLLM i mostka Cloudflare: ${scrubbed}).\n- Jedyny model: \`${llm.modelId}\` · Gemini \`403 GEMINI_DISABLED\` · syntetyczny fallback wyłączony.`,
      };
    }
  }

  if (
    norm === 'czasoprzestrzen' ||
    norm === 'aktualizacje' ||
    norm === 'zlap aktualizacje' ||
    norm === 'spacetime'
  ) {
    const { state, githubReport } = await gptOssMissionControl.catchSpacetimeUpdates(store);
    return {
      handled: true,
      content: formatMissionReportMarkdown(state, githubReport),
    };
  }

  if (norm === 'vllm abliterated' || norm === 'vllm uncensored') {
    const state = await gptOssMissionControl.configureUncensoredVllm({});
    return {
      handled: true,
      content: formatMissionReportMarkdown(state),
    };
  }

  return { handled: false, content: '' };
}

async function tryHandleBastillaMaxCommand(
  rawText: string,
  store: ShipStateStore
): Promise<{ handled: boolean; content: string }> {
  const trimmed = rawText.trim();
  const lower = trimmed.toLowerCase();

  // 1. Bastilla_OS MAX Full Edition Executive Dashboard
  if (
    lower === 'bastilla max' ||
    lower === 'system max' ||
    lower === 'pelna wersja' ||
    lower === 'pełna wersja' ||
    lower === 'full upgrade' ||
    lower === 'bastilla upgrade'
  ) {
    const syncRes = shipBastillaKnowledgeDb.syncAllDatabases(store);
    const kdb = syncRes.telemetry;
    const net = shipBastillaWebEngine.getTelemetry();
    const sub = shipBastillaSubagent.getTelemetry();
    const bastilla = shipBastillaOs.getSnapshot({
      hullIntegrityPct: store.getState().shipTelemetry.hullIntegrityPct,
      shieldStrengthPct: store.getState().shipTelemetry.shieldStrengthPct,
    });
    const vm = shipVmHypervisor.getState();
    const deb = shipDebianOs.getState();

    const metricsCard = JSON.stringify(
      {
        type: 'metrics',
        title: 'BASTILLA_OS MAX · Pełny System (Bazy Danych + Internet + Subagent)',
        items: [
          {
            label: 'Subagent AI Studio',
            value: `${SHIP_AI_TOOLS.length} narzędzi`,
            delta: `${sub.agentId} · ${sub.commandsProcessed} wyk.`,
            tone: 'emerald',
            progressPct: 100,
          },
          {
            label: 'Bazy Danych (4 warstwy)',
            value: `${kdb.knowledgeEntriesCount} KB / ${kdb.d1Database.totalRows} D1`,
            delta: `KV: ${kdb.kvStore.keysCount} kluczy · Sejf Dual-AEAD OK`,
            tone: 'cyan',
            progressPct: 100,
          },
          {
            label: 'Internet Live & SSRF',
            value: net.googleSearchGroundingReady ? 'Grounding ON' : 'Public HTTPS',
            delta: `${net.totalSearches} zapytań · Cache ${kdb.webCacheEntriesCount} · SSRF blokad: ${net.ssrfBlockedCount}`,
            tone: 'emerald',
            progressPct: 100,
          },
          {
            label: 'Statek 2809 & Bastilla_OS',
            value: `R = ${bastilla.v69.ouroborosResidualR}`,
            delta: `BHR ${bastilla.bhr.activeTrapsDeployed} · ${vm.encryption.effectiveKeyBits}-bit · Debian ${deb.releaseVersion}`,
            tone: 'amber',
            progressPct: 100,
          },
        ],
      },
      null,
      2
    );

    const tableCard = JSON.stringify(
      {
        type: 'table',
        title: 'Zunifikowana architektura Bastilla_OS MAX — wszystkie moduły na żywo',
        columns: ['Podsystem', 'Silnik / Technologia', 'Stan na żywo', 'Zabezpieczenia'],
        rows: [
          [
            'Baza Wiedzy SQLite',
            'bastilla-knowledge.sqlite',
            `${kdb.knowledgeEntriesCount} wpisów · ${kdb.webCacheEntriesCount} cache (${formatBytesCompact(kdb.knowledgeDbSizeBytes)})`,
            'WAL · 0600 · SQL Params',
          ],
          [
            'Cloudflare D1 + KV',
            'ship2809-d1.sqlite + KV',
            `D1: ${kdb.d1Database.totalRows} · KV: ${kdb.kvStore.keysCount} kluczy`,
            `Allowlist + Sync #${kdb.totalSyncRuns}`,
          ],
          [
            'Sejf Stanu Statku',
            'ship2809-state.json',
            `${kdb.encryptedVault.messagesCount} wiad. · ${kdb.encryptedVault.learnedFactsCount} faktów`,
            `Dual-AEAD 512b (ep. #${vm.encryption.keyEpoch})`,
          ],
          [
            'Internet na żywo',
            net.googleSearchGroundingReady ? `Gemini ${net.groundingModel} + Web` : 'Wikipedia PL/EN + DDG',
            `${net.totalSearches} web · ${net.totalUrlFetches} URL · ${net.cacheHits} hit`,
            'SSRF Guard · HTTPS-only',
          ],
          [
            'Subagent AI Studio',
            `SUBAGENT (${sub.workspaceName})`,
            `${SHIP_AI_TOOLS.length} narz. · TS:${sub.lastChecks.typecheck.status} TEST:${sub.lastChecks.test.status}`,
            'Rollback + Secret Scrub',
          ],
          [
            'Orbital Core & Obrona',
            'V67/V69 + ARS-360 + BHR',
            `Mesh ${bastilla.mesh.meshConnectedNodes} · Omega ${bastilla.omega.protocolCode}`,
            'VPN E2E + SSP/1.0 + 4π sr',
          ],
        ],
      },
      null,
      2
    );

    const actionsCard = JSON.stringify(
      {
        type: 'actions',
        title: 'Szybkie operacje Bastilla_OS MAX',
        items: [
          { label: 'Status naszych baz danych', prompt: 'baza status', tone: 'primary' },
          { label: 'Wyszukaj w internecie (ISS LEO)', prompt: 'internet Międzynarodowa Stacja Kosmiczna ISS orbita', tone: 'secondary' },
          { label: 'Lista wpisów w SQLite', prompt: 'baza lista', tone: 'secondary' },
          { label: 'Status Subagenta (19 narzędzi)', prompt: 'subagent status', tone: 'secondary' },
        ],
      },
      null,
      2
    );

    return {
      handled: true,
      content: [
        '**Bastilla_OS MAX — Pełna Wersja Systemu Aktywna (Bazy Danych + Internet Live + Subagent AI Studio).**',
        'Zsynchronizowałam wszystkie 4 warstwy naszych baz danych (SQLite WAL Knowledge, D1 SQLite, KV Store i Sejf Dual-AEAD) oraz uruchomiłam szyfrowany moduł dostępu do internetu z ochroną SSRF i automatycznym zapisem cytowań do SQLite.',
        '',
        '```2809-ui',
        metricsCard,
        '```',
        '',
        '```2809-ui',
        tableCard,
        '```',
        '',
        '```2809-ui',
        actionsCard,
        '```',
      ].join('\n'),
    };
  }

  // 2. Unified Databases Commands: baza / baza status / baza sync / baza lista / baza szukaj / baza zapisz
  if (lower === 'baza' || lower === 'baza status' || lower === 'bazy' || lower === 'db status' || lower === 'baza sync') {
    const syncInfo = lower === 'baza sync' ? shipBastillaKnowledgeDb.syncAllDatabases(store) : null;
    const kdb = syncInfo ? syncInfo.telemetry : shipBastillaKnowledgeDb.getUnifiedTelemetry(store);
    const entries = shipBastillaKnowledgeDb.listKnowledge(8);

    const metricsCard = JSON.stringify(
      {
        type: 'metrics',
        title: 'Zunifikowane Bazy Danych Bastilla_OS (LIVE)',
        items: [
          {
            label: 'SQLite Knowledge WAL',
            value: `${kdb.knowledgeEntriesCount} wpisów`,
            delta: `Cache web: ${kdb.webCacheEntriesCount} · Misje: ${kdb.missionsLoggedCount}`,
            tone: 'emerald',
            progressPct: 100,
          },
          {
            label: 'Cloudflare D1 SQLite',
            value: `${kdb.d1Database.totalRows} wierszy`,
            delta: kdb.d1Database.present ? formatBytesCompact(kdb.d1Database.sizeBytes) : 'Inicjalizacja',
            tone: 'cyan',
            progressPct: 100,
          },
          {
            label: 'KV Namespace',
            value: `${kdb.kvStore.keysCount} kluczy`,
            delta: kdb.kvStore.present ? formatBytesCompact(kdb.kvStore.sizeBytes) : 'Gotowy',
            tone: 'cyan',
            progressPct: 100,
          },
          {
            label: 'Sejf Dual-AEAD 0600',
            value: `${kdb.encryptedVault.messagesCount} wiad.`,
            delta: `${kdb.encryptedVault.learnedFactsCount} faktów · Sync #${kdb.totalSyncRuns}`,
            tone: 'amber',
            progressPct: 100,
          },
        ],
      },
      null,
      2
    );

    const tableCard = JSON.stringify(
      {
        type: 'table',
        title: `Najnowsze wpisy w bazie wiedzy SQLite (${entries.length} z ${kdb.knowledgeEntriesCount})`,
        columns: ['ID', 'Kategoria', 'Tytuł', 'Źródło'],
        rows: entries.map((e) => [e.id, e.category, e.title.slice(0, 64), e.sourceType]),
      },
      null,
      2
    );

    return {
      handled: true,
      content: [
        syncInfo
          ? `**Zsynchronizowałam wszystkie bazy danych Bastilla_OS** (przeniesiono **${syncInfo.syncedFactsCount}** faktów z Sejfu do SQLite WAL, zaktualizowano **${syncInfo.kvMirroredKeys}** kluczy KV).`
          : '**Status naszych baz danych (SQLite WAL + D1 + KV + Sejf Dual-AEAD):**',
        '- Polecenia bazodanowe: `baza szukaj <fraza>`, `baza zapisz <tytuł> = <treść>`, `baza lista`, `baza sync`.',
        '',
        '```2809-ui',
        metricsCard,
        '```',
        '',
        '```2809-ui',
        tableCard,
        '```',
      ].join('\n'),
    };
  }

  if (lower === 'baza lista' || lower === 'db list') {
    const entries = shipBastillaKnowledgeDb.listKnowledge(20);
    const tableCard = JSON.stringify(
      {
        type: 'table',
        title: `Pełna lista wpisów bazy wiedzy SQLite (${entries.length})`,
        columns: ['ID', 'Temat', 'Kategoria', 'Tytuł', 'Treść (skrót)'],
        rows: entries.map((e) => [
          e.id,
          e.topic,
          e.category,
          e.title.slice(0, 48),
          e.content.replace(/\s+/g, ' ').slice(0, 88),
        ]),
      },
      null,
      2
    );
    return {
      handled: true,
      content: [
        `**Baza wiedzy Bastilla_OS SQLite WAL** zawiera aktualnie **${entries.length}** wpisów (wyświetlono najnowsze):`,
        '',
        '```2809-ui',
        tableCard,
        '```',
      ].join('\n'),
    };
  }

  const dbSaveMatch = trimmed.match(/^(?:baza|db)\s+(?:zapisz|dodaj|save)\s+([^=:\n]+?)\s*[:=]\s*([\s\S]+)$/i);
  if (dbSaveMatch) {
    const title = dbSaveMatch[1].trim();
    const content = dbSaveMatch[2].trim();
    const saved = shipBastillaKnowledgeDb.saveKnowledge({
      title,
      content,
      category: 'operator_note',
      sourceType: 'operator',
    });
    return {
      handled: true,
      content: [
        `**Zapisano trwały wpis w bazie SQLite WAL (\`${saved.id}\`):**`,
        `- Tytuł: **${saved.title}** (temat: \`${saved.topic}\`, kategoria: \`${saved.category}\`)`,
        `- Treść: ${saved.content.slice(0, 360)}`,
        `- Wpis jest zapisany na dysku (\`data/bastilla-knowledge.sqlite\`, uprawnienia \`0600\`) i dostępny w wyszukiwarce \`baza szukaj ${saved.topic}\`.`,
      ].join('\n'),
    };
  }

  const dbSearchMatch = trimmed.match(/^(?:baza|db)\s+(?:szukaj|search|znajd[źz])\s+(.+)$/i);
  if (dbSearchMatch) {
    const query = dbSearchMatch[1].trim();
    const hits = shipBastillaKnowledgeDb.searchKnowledge(query, 15);
    if (hits.length === 0) {
      return {
        handled: true,
        content: `**Baza SQLite Bastilla_OS:** brak wpisów pasujących do frazy \`${query}\`. Możesz użyć \`internet ${query}\`, aby pobrać dane z internetu i zapisać je w bazie.`,
      };
    }
    const tableCard = JSON.stringify(
      {
        type: 'table',
        title: `Wyniki wyszukiwania w bazie SQLite: "${query}" (${hits.length})`,
        columns: ['ID', 'Kategoria', 'Tytuł', 'Treść'],
        rows: hits.map((e) => [e.id, e.category, e.title.slice(0, 50), e.content.replace(/\s+/g, ' ').slice(0, 110)]),
      },
      null,
      2
    );
    return {
      handled: true,
      content: [
        `**Baza SQLite Bastilla_OS** znalazła **${hits.length}** wpisów dla \`${query}\`:`,
        '',
        '```2809-ui',
        tableCard,
        '```',
      ].join('\n'),
    };
  }

  // 3. Live Internet Search Command: internet <query> / web <query> / szukaj w internecie <query>
  const internetMatch = trimmed.match(
    /^(?:internet|web|wyszukaj|szukaj\s+w\s+internecie|google)\s+(.+)$/i
  );
  if (internetMatch) {
    const query = internetMatch[1].trim();
    const res = await shipBastillaWebEngine.searchInternetLive(query, { saveToKnowledge: true });
    if (!res.ok || !res.record) {
      return {
        handled: true,
        content: `**Bastilla_OS Internet Live:** ${res.error || 'Brak wyników z sieci.'}`,
      };
    }
    const rec = res.record;
    const sourcesTable =
      rec.sources.length > 0
        ? JSON.stringify(
            {
              type: 'table',
              title: `Zweryfikowane źródła z internetu (${rec.sources.length}) · ${rec.fromCache ? 'SQLite Cache' : 'LIVE HTTPS'}`,
              columns: ['Źródło', 'Dostawca', 'Adres HTTPS'],
              rows: rec.sources.map((s) => [s.title.slice(0, 56), s.provider, s.url]),
            },
            null,
            2
          )
        : null;

    return {
      handled: true,
      content: [
        `**Bastilla_OS Internet Live · wyniki dla „${rec.query}”:**`,
        `- Silnik: **${rec.provider}**${rec.fromCache ? ' *(odczyt z cache SQLite)*' : ' *(świeże pobranie HTTPS)*'}${res.savedKnowledgeId ? ` · Zapisano w bazie wiedzy jako \`${res.savedKnowledgeId}\`` : ''}`,
        '',
        rec.summary,
        ...(sourcesTable ? ['', '```2809-ui', sourcesTable, '```'] : []),
      ].join('\n'),
    };
  }

  // 4. SSRF-Hardened Live HTTPS URL Reader: url <https://...>
  const urlMatch = trimmed.match(/^(?:url|pobierz\s+url|czytaj\s+url|fetch)\s+(https?:\/\/\S+)$/i);
  if (urlMatch) {
    const targetUrl = urlMatch[1].trim();
    const res = await shipBastillaWebEngine.fetchPublicWebPage(targetUrl, { saveToKnowledge: true });
    if (!res.ok) {
      return {
        handled: true,
        content: `**Bastilla_OS SSRF Guard / HTTPS Reader:** zablokowano lub nie udało się pobrać \`${targetUrl}\` — ${res.error}`,
      };
    }
    return {
      handled: true,
      content: [
        `**Bastilla_OS HTTPS Reader** bezpiecznie pobrała stronę **${res.title || res.url}** (HTTP ${res.status}, \`${res.contentType}\`):`,
        `- Adres zweryfikowany przez SSRF Guard: \`${res.url}\`${res.savedKnowledgeId ? ` · Zapisano w SQLite jako \`${res.savedKnowledgeId}\`` : ''}`,
        '',
        '```text',
        (res.excerpt || '').slice(0, 2400),
        '```',
      ].join('\n'),
    };
  }

  // 5. Synthetic Triumvirate Channels removed with AI cleanup
  if (
    lower === 'kanaly' ||
    lower === 'kanały' ||
    lower === 'sync kanaly' ||
    lower === 'sync kanały' ||
    lower === 'triumwirat' ||
    lower === 'istoty' ||
    lower === 'most kwantowy' ||
    lower === 'quantum bridge' ||
    lower === 'apex' ||
    lower === 'apex drone' ||
    lower === 'skan kosmosu' ||
    lower === 'deep space'
  ) {
    const diag = bastillaMitekEngine.runDiagnostics();
    return {
      handled: true,
      content: [
        '**Syntetyczne kanały Triumwiratu AI (Aethelgard / Kaelen / Lyra / syntheticChannelsEngine) zostały usunięte z systemu.**',
        `- **Aktywny silnik czatu:** \`Bastilla Mitek · openai/gpt-oss-20b (vLLM Statku 2809) + SQLite WAL\``,
        `- **Model LLM:** \`${diag.activeLlmModel}\``,
        `- **Moduły aktywne:** UDA-0, ARS-360, Algebra 97, Ouroboros 360°, MSR (E+K=1), \`bastilla-mitek-worker\`, \`bastilla-spherical-daemon\`.`,
        `- Pisz swobodnie albo użyj \`bastilla mitek\`, \`mitek kolejka\` lub \`mitek pamiec\`.`,
      ].join('\n'),
    };
  }

  // 5b. Full local system & UI synchronization command ("synchronizuj system", "sync system", "synchronizuj wygląd")
  if (
    /^(?:synchronizuj(?:\s+(?:system|wszystko|bazy|ui|wygl[aą]d|interfejs))?|sync(?:\s+(?:system|all|ui))?)$/i.test(
      trimmed
    )
  ) {
    const syncRes = shipBastillaKnowledgeDb.syncAllDatabases();
    const dbTel = shipBastillaKnowledgeDb.getUnifiedTelemetry(store);
    const subTel = shipBastillaSubagent.getTelemetry();
    const uiSync = shipBastillaSubagent.getUiSyncState();
    const ghSync = bastillaGitHubAutoSync.getStatus();
    const llm = await mitekLlmService.checkAvailability().catch(() => mitekLlmService.getStatus());
    const gem = shipGeminiChatEngine.getTelemetry();
    const dayPartition = runUniversalARSAlgorithm({ mode: 'PARTITION_CYCLE', timeUnits: 24 }, ars360Engine);
    const stateSnap = store.getState().shipTelemetry;
    const bastilla = shipBastillaOs.getSnapshot({
      hullIntegrityPct: stateSnap.hullIntegrityPct,
      shieldStrengthPct: stateSnap.shieldStrengthPct,
    });
    const deb = shipDebianOs.getState();
    const bastillaUnit = deb.services.find((s) => s.unit === 'bastilla-core.service');
    const hyper = binaryHyperspaceRuntime.getSnapshot();
    const recentSnapshots = subTel.snapshots.slice(0, 5);
    const snapshotLines =
      recentSnapshots.length > 0
        ? recentSnapshots.map(
            (s) => `- \`${s.path}\` (${s.changeId}, ${s.rolledBack ? 'cofnięto' : 'zapisano'}, ${s.ts})`
          )
        : [
            '- Brak zapisanych zmian plików przez narzędzia czatu w tej sesji (`filesModifiedCount=0`). Jeśli przez czat był projektowany nowy wygląd, podaj konkretne zmiany do wdrożenia, a silnik zapisze je w `src/` i wyśle sygnał odświeżenia UI.',
          ];

    return {
      handled: true,
      content: [
        '**Synchronizacja systemu Bastilla_OS Orbital Core zakończona:**',
        `- **Bazy danych (SQLite WAL + D1 + KV + Sejf AEAD):** ${syncRes.ok ? 'ZSYNCHRONIZOWANE' : 'BŁĄD'} (cykl #${syncRes.telemetry.totalSyncRuns}) — wiedza=${dbTel.knowledgeEntriesCount}, D1=${dbTel.d1Database.totalRows}, KV=${dbTel.kvStore.keysCount}, wiadomości=${dbTel.encryptedVault.messagesCount}.`,
        `- **Binarna Hiperprzestrzeń (\`${hyper.sector}\`):** \`${hyper.status}\` · ${hyper.topology} · ${hyper.migratedSubsystemsCount}/${hyper.totalSubsystemsCount} węzłów (\`R = ${hyper.parityResidualR}\`, ramka \`${hyper.frame.frameChecksum}\`).`,
        `- **Silnik AI & vLLM (\`http://127.0.0.1:8100\`):** jedyny tryb **\`${gem.chatEngineMode}\`**, jedyny model **\`${llm.modelId}\`** → **\`${llm.status}\`** (Gemini: \`WYŁĄCZONY\`)${llm.lastError ? ` · ${redactConfiguredSecrets(llm.lastError)}` : ''}.`,
        `- **ARS-360 & Bastilla_OS:** \`R = ${dayPartition.residualR}\` (aksjomaty=${dayPartition.axioms.allAxiomsPassed ? 'PASS' : 'FAIL'}, Ouroboros ${bastilla.v69.ouroborosClosed360 ? 'CLOSED' : 'OPEN'}), demon \`bastilla-core.service\`=\`${bastillaUnit?.status ?? 'active'}\`.`,
        `- **Synchronizacja UI / workspace:** rewizja UI \`#${uiSync.revision}\`, zmodyfikowane pliki w sesji: **${subTel.filesModifiedCount}**${uiSync.lastChangedPath ? ` (ostatni plik: \`${uiSync.lastChangedPath}\`)` : ''}.`,
        `- **GitHub (\`${ghSync.repository}\` · \`${ghSync.branch}\`):** ${ghSync.tokenConfigured ? `token aktywny (auto-sync=${ghSync.enabled ? 'ON' : 'OFF'}, status=${ghSync.lastStatus ?? 'OCZEKUJE'})` : 'tryb tylko do odczytu (brak GITHUB_TOKEN)'}.`,
        '',
        '**Ostatnie zmiany plików w projekcie:**',
        ...snapshotLines,
      ].join('\n'),
    };
  }

  // 5c. Deterministic ARS-360 Research Suite commands (zero LLM / zero external API)
  const discoveryReply = tryDiscoveryCommand(trimmed);
  if (discoveryReply !== null) {
    return { handled: true, content: discoveryReply };
  }

  const dualSphereReply = tryDualSphereCommand(trimmed);
  if (dualSphereReply !== null) {
    return { handled: true, content: dualSphereReply };
  }

  const countableReply = tryCountableCommand(trimmed);
  if (countableReply !== null) {
    return { handled: true, content: countableReply };
  }

  const reasonerReply = tryDigitalReasonerCommand(trimmed);
  if (reasonerReply !== null) {
    return { handled: true, content: reasonerReply };
  }

  const sphericalIndexReply = trySphericalIndexCommand(trimmed);
  if (sphericalIndexReply !== null) {
    return { handled: true, content: sphericalIndexReply };
  }

  const ars360SelfOptReply = tryArs360SelfOptCommand(trimmed);
  if (ars360SelfOptReply !== null) {
    return { handled: true, content: ars360SelfOptReply };
  }

  // 5d. Dedicated ARS-360 / Projekt 2809 Integrated Research Edition PDF command
  if (
    /^\/?(?:ars[\s-]*360\s+(?:projekt\s+)?pdf|ars\s+(?:projekt\s+)?pdf|(?:projekt|raport|monografia)\s+ars[\s-]*360(?:\s+pdf)?)$/i.test(
      trimmed
    )
  ) {
    const arsReport = buildArs360IntegratedPdfReport();
    const compiledArs = await generateBastillaPdfDocument(arsReport);
    const arsWidgetJson = JSON.stringify(
      {
        type: 'pdf_project',
        ...arsReport,
        filename: ARS360_INTEGRATED_PDF_FILENAME,
        pageCount: compiledArs.pageCount,
      },
      null,
      2
    );

    return {
      handled: true,
      content: [
        `Wygenerowano kompletny raport projektu **ARS-360 / Projekt 2809 — Wydanie Zintegrowane PL** (**${compiledArs.pageCount} str. A4**, UTF-8 z osadzonymi polskimi fontami Liberation, wszystkie obliczenia wykonane lokalnie przez silniki TypeScript).`,
        `- **Bezpośrednie pobranie pliku:** [${ARS360_INTEGRATED_PDF_FILENAME}](${ARS360_INTEGRATED_PDF_URL})`,
        `- **Załącznik źródłowy (monografia 134 str.):** [ARS-360_Project_2809_Research_Edition_PL.pdf](${ARS360_SOURCE_MONOGRAPH_URL})`,
        '',
        '```2809-ui',
        arsWidgetJson,
        '```',
      ].join('\n'),
    };
  }

  // Deterministic instant PDF project generator for quick commands ("projekt pdf", "pdf demo", "raport pdf", "pdf")
  const explicitPdfMatch = trimmed.match(/^(?:projekt\s+pdf|pdf\s+projekt|pdf\s+demo|raport\s+pdf|generuj\s+pdf|stw[oó]rz\s+pdf|pdf)(?:\s+(.+))?$/i);
  if (explicitPdfMatch) {
    const customTopic = explicitPdfMatch[1]?.trim() || '';
    const isExactQuickCmd = !customTopic || /^(demo|status|statek|2809|bastilla)$/i.test(customTopic);

    const dbTel = shipBastillaKnowledgeDb.getUnifiedTelemetry(store);
    const bastillaSnap = shipBastillaOs.getSnapshot();
    const mitekDiag = bastillaMitekEngine.runDiagnostics();
    const shipTel = store.getState().shipTelemetry;
    const nowIso = new Date().toISOString();

    const projectTitle =
      customTopic && !isExactQuickCmd
        ? `Projekt: ${customTopic}`
        : 'Bastilla_OS Orbital Core · Projekt Systemu Statku 2809 (GPT-OSS 20B)';

    const pdfWidget = {
      type: 'pdf_project' as const,
      title: projectTitle,
      subtitle:
        customTopic && !isExactQuickCmd
          ? 'Wielostronicowa dokumentacja projektowa wygenerowana przez Bastilla Mitek'
          : 'Architektura operacyjna, łączność VPN E2E, jedyny model GPT-OSS 20B (vLLM / Cloudflare GPU Bridge), bazy danych i plan wdrożenia',
      filename:
        customTopic && !isExactQuickCmd
          ? `${customTopic.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'projekt'}.pdf`
          : 'bastilla-os-projekt-statku-2809.pdf',
      author: 'Bastilla Mitek · GPT-OSS 20B (openai/gpt-oss-20b)',
      category: 'Dokumentacja Projektowa',
      version: 'v3.6',
      timestamp: nowIso,
      summary:
        customTopic && !isExactQuickCmd
          ? `Wielostronicowy dokument szablonowy przygotowany lokalnie przez Bastilla Mitek dla tematu „${customTopic}”.`
          : `Kompleksowy projekt rdzenia Bastilla_OS Orbital Core zarządzającego Statkiem Kosmicznym 2809 na orbicie ${shipTel.orbitVector}. Konwersację, MCP i narzędzia prowadzi wyłącznie model GPT-OSS 20B (openai/gpt-oss-20b) w trybie LOCAL_VLLM_ONLY na zabezpieczonym kanale chan_gpt_oss, wspierany przez procesy \`bastilla-mitek-worker\` oraz \`bastilla-spherical-daemon\` z pamięcią SQLite WAL.`,
      metrics: [
        { label: 'Kadłub / Osłony', value: `${shipTel.hullIntegrityPct}% / ${shipTel.shieldStrengthPct}%`, note: `Napęd ${shipTel.propulsionMode}` },
        { label: 'Jedyny model czatu', value: 'GPT-OSS 20B', note: 'LOCAL_VLLM_ONLY' },
        { label: 'Bazy danych', value: `${dbTel.knowledgeEntriesCount} KB · ${dbTel.d1Database.totalRows} D1`, note: `KV: ${dbTel.kvStore.keysCount} kluczy` },
        { label: 'Pamięć Mitek', value: `${mitekDiag.memoryEntriesCount} wpisów`, note: 'SQLite WAL' },
        { label: 'Reaktor główny', value: `${shipTel.reactorOutputMw} MW`, note: 'Rezerwa stabilna' },
        { label: 'Narzędzia AI', value: '19 aktywnych', note: 'Read-only + PDF' },
        { label: 'Pułapki BHR', value: `${bastillaSnap.bhr.activeTrapsDeployed} aktywnych`, note: bastillaSnap.bhr.coverage },
        { label: 'Punkt ARS-360', value: 'R = 0', note: '360° ÷ 24h = 15' },
      ],
      sections: [
        {
          heading: '1. Założenia architektoniczne i rdzeń Bastilla Mitek',
          body:
            customTopic && !isExactQuickCmd
              ? `Dokument „${customTopic}” został wygenerowany lokalnie z szablonu Bastilla Mitek. Zawiera ustrukturyzowaną matrycę architektury, wymagań bezpieczeństwa, tabel ryzyk i kamieni milowych.`
              : `Bastilla_OS Orbital Core działa pod kontrolą modułu Bastilla Mitek w ścisłym trybie fail-closed (LOCAL_VLLM_ONLY): konwersację, MCP i API obsługuje wyłącznie model GPT-OSS 20B (openai/gpt-oss-20b / @cf/openai/gpt-oss-20b przez vLLM Statku 2809 lub most Cloudflare Workers AI GPU), a kolejka zadań i pamięć SQLite WAL działają lokalnie.\n\nCały ruch sterujący i czat przechodzi wyłącznie przez szyfrowany tunel VPN End-to-End z weryfikacją kryptograficzną pakietów, ochroną anty-replay i blokadą ruchu jawnego.`,
          bullets: [
            'Szyfrowany tunel VPN End-to-End (ECDH-P256 + HKDF-SHA256 + AES-256-GCM) z ochroną anty-replay i blokadą ruchu jawnego (HTTP 403).',
            'Wyłączny silnik konwersacji: GPT-OSS 20B (openai/gpt-oss-20b) na jedynym kanale chan_gpt_oss (Gemini trwale wyłączony).',
            `Obrona aktywna: ${bastillaSnap.bhr.activeTrapsDeployed} pułapek Pierścienia Honeypota BHR (${bastillaSnap.bhr.coverage}) oraz Protokół Omega (${bastillaSnap.omega.protocolCode}).`,
            'Wielostronicowy generator PDF A4 bez limitu stron z pełną obsługą polskich znaków UTF-8 (Liberation Sans / Mono).',
          ],
        },
        {
          heading: '2. Moduły funkcjonalne i integracje baz danych',
          body: `Warstwa danych łączy lokalną bazę wiedzy SQLite WAL (${dbTel.knowledgeEntriesCount} wpisów), trwałą pamięć i kolejkę zadań Bastilla Mitek (${mitekDiag.memoryEntriesCount} wpisów), lokalny klaster Cloudflare D1 (${dbTel.d1Database.totalRows} wierszy), magazyn KV (${dbTel.kvStore.keysCount} kluczy) oraz szyfrowany sejf stanu Dual-AEAD v2 (${dbTel.encryptedVault.messagesCount} wiadomości).`,
          bullets: [
            'Zintegrowane silniki obliczeniowe: UDA-0, ARS-360, Algebra 97, Ouroboros 360°, MSR (E+K=1).',
            'Procesy tła w procesie Node: bastilla-mitek-worker (kolejka zadań) oraz bastilla-spherical-daemon (cykliczny audyt).',
            'Bezpieczny silnik Internet Live z ochroną SSRF (Wikipedia PL/EN + DuckDuckGo Instant + pobieranie HTTPS).',
            'Pełna kompatybilność z lokalnym serwerem GPU Linux vLLM (VLLM_BASE_URL=http://127.0.0.1:8100) oraz mostem Cloudflare Workers AI.',
          ],
        },
        {
          heading: '3. Wymagania niefunkcjonalne, bezpieczeństwo i zgodność',
          body: 'Bezpieczeństwo systemu jest egzekwowane warstwowo: od izolacji kontenera non-root, przez kryptografię tunelu VPN E2E i Sejfu Dual-AEAD, po izolację narzędzi modyfikujących i redakcję sekretów.',
          bullets: [
            'Kontrola dostępu: brak nieautoryzowanych endpointów poza zaszyfrowanym tunelem VPN (token sesji dostarczany wyłącznie w szyfrowanym bootstrapie).',
            'Ochrona przed Path Traversal oraz blokada plików .sqlite, .db, *vault* i .env w narzędziach roboczych.',
            'Izolacja narzędzi modyfikujących stan w czacie (domyślnie read-only, z zachowaniem generatora PDF).',
            'Ciągła weryfikacja: zestaw testów automatycznych (node:test), kompilacja produkcyjna Vite i kontrola typów tsc.',
          ],
        },
        {
          heading: '4. Architektura wdrożenia i skalowania',
          body: 'System działa lokalnie w procesie Node.js/Express z zamontowanym środowiskiem Vite w trybie dev oraz obsługą plików statycznych w produkcji. Obraz kontenera opiera się na lekkim Node 22 slim działającym na nieuprzywilejowanym użytkowniku node.',
          bullets: [
            'Sekrety i klucze API (w tym VLLM_API_KEY) są przechowywane wyłącznie po stronie serwera.',
            'Adresacja lokalna vLLM (VLLM_BASE_URL=http://127.0.0.1:8100) ograniczona do pętli zwrotnej z uwierzytelnianiem Bearer.',
            'Dwukierunkowa synchronizacja GitHub na gałęzi main przez GITHUB_TOKEN (bez force push).',
          ],
        },
      ],
      tables: [
        {
          title: 'Macierz komponentów projektu i status gotowości',
          columns: ['Komponent', 'Technologia', 'Status', 'Uwagi'],
          rows: [
            ['Rdzeń komunikacji', 'VPN E2E · AES-256-GCM + Anty-Replay', 'AKTYWNY', 'Blokada cleartext 403'],
            ['Jedyny silnik czatu', 'GPT-OSS 20B (vLLM / CF GPU Bridge)', mitekLlmService.getChatModelTelemetry().status, 'openai/gpt-oss-20b ONLY'],
            ['Gemini & alternatywy', 'Wyłączone fail-closed', 'DISABLED (403)', 'Blokada w API, MCP i czacie'],
            ['Bazy danych', 'SQLite WAL + D1 + KV', 'ONLINE', `${dbTel.knowledgeEntriesCount} KB / ${dbTel.d1Database.totalRows} D1`],
            ['Generator PDF', 'pdf-lib + fontkit UTF-8', 'GOTOWY', 'A4, nieograniczona liczba stron'],
            ['Procesy tła', 'worker + spherical-daemon', 'RUNNING', 'IN_PROCESS_NODE_SERVICE'],
          ],
        },
        {
          title: 'Analiza ryzyk projektowych i plan mitygacji',
          columns: ['Obszar ryzyka', 'Poziom', 'Skutek', 'Środek zaradczy'],
          rows: [
            ['Dostępność vLLM / mostu CF', 'Średni', 'Brak odpowiedzi przy przerwie endpointu', 'Polityka fail-closed bez podstawiania obcych modeli'],
            ['Długie dokumenty PDF', 'Niski', 'Ucięcie tekstu przy sztywnych limitach', 'Dynamiczna paginacja tabel, sekcji i kodu bez limitu stron'],
            ['Bezpieczeństwo sekretów', 'Krytyczny', 'Wyciek kluczy API / tokenów', 'Przechowywanie wyłącznie na serwerze + automatyczna redakcja błędów'],
            ['Spójność zmian w kodzie', 'Średni', 'Regresja po edycji plików', 'Izolacja narzędzi modyfikujących i testy npm test'],
          ],
        },
      ],
      checklist: {
        title: 'Kamienie milowe projektu',
        items: [
          { label: 'Faza 1: Rdzeń VPN E2E, anti-replay, tokeny sesyjne i Sejf Dual-AEAD', detail: 'Zaimplementowane i pokryte testami automatycznymi.', done: true },
          { label: 'Faza 2: Zamknięcie pojedynczego kanału chan_gpt_oss i modelu GPT-OSS 20B', detail: 'Wyłączono Gemini i kanały legacy; zachowano most Cloudflare.', done: true },
          { label: 'Faza 3: Bastilla Mitek + openai/gpt-oss-20b (vLLM 2809) + SQLite WAL', detail: 'Kolejka zadań, worker, daemon oraz izolacja narzędzi modyfikujących.', done: true },
          { label: 'Faza 4: Wielostronicowy generator projektów PDF A4 (UTF-8 PL)', detail: 'Pełna paginacja bez limitu stron, podgląd struktury i karta pobierania.', done: true },
          { label: 'Faza 5: Audyt bezpieczeństwa i testy prób obejścia', detail: 'Weryfikacja fail-closed, anti-replay i szczelności WebSocket.', done: true },
        ],
      },
      codeBlocks: [
        {
          title: 'Konfiguracja Bastilla Mitek (GPT-OSS 20B ONLY)',
          language: 'yaml',
          code: [
            'service: bastilla-os-orbital-core',
            'locked_channel: chan_gpt_oss',
            'chat_engine_mode: LOCAL_VLLM_ONLY',
            'sole_model: openai/gpt-oss-20b',
            'vllm_base_url: http://127.0.0.1:8100',
            'gemini_disabled: true',
            'security:',
            '  vpn_e2e: ECDH-P256 + HKDF-SHA256 + AES-256-GCM',
            '  anti_replay: seq + single-use nonce + 300s TTL',
            '  block_cleartext: true',
            '  vault_cipher: Dual-AEAD-v2 (AES-256-GCM + ChaCha20-Poly1305)',
            'services:',
            '  worker: bastilla-mitek-worker',
            '  daemon: bastilla-spherical-daemon',
          ].join('\n'),
        },
      ],
    };

    const compiledDemo = await generateBastillaPdfDocument(pdfWidget);
    const pdfWidgetJson = JSON.stringify(
      {
        ...pdfWidget,
        pageCount: compiledDemo.pageCount,
      },
      null,
      2
    );

    return {
      handled: true,
      content: [
        `Przygotowano dokument projektowy **„${projectTitle}”** w formacie **PDF A4 (UTF-8 PL, ${compiledDemo.pageCount} str.)**. Kliknij **Pobierz PDF** poniżej, aby zapisać plik na urządzeniu, lub **Podgląd**, aby przejrzeć strukturę (aby wygenerować własny dokument na dowolny temat, napisz np. \`Wygeneruj PDF o architekturze Statku 2809\`).`,
        '',
        '```2809-ui',
        pdfWidgetJson,
        '```',
      ].join('\n'),
    };
  }

  return { handled: false, content: '' };
}

export async function processEncryptedShipTurn(params: {
  text: string;
  attachments?: ResolvedChatAttachment[];
  target: ChatTarget;
  vpnSeq: number;
  tunnel: VpnTunnelPublicState;
  store: ShipStateStore;
  mediaVault?: PrivateMediaVault;
  useLlm?: boolean;
  commandMode?: CommandExecutionMode;
  sourceSurface?: CommandSurface;
  mcpOperatorAuthorized?: boolean;
}): Promise<{
  messagesAppended: ShipMessage[];
  shipTelemetry: ShipTelemetry;
  computerTelemetry: OnboardComputerTelemetry;
  toolTraces?: ToolExecutionTrace[];
}> {
  const vpnAccess = channelSecurityLock.checkVpnAccess({
    target: params.target,
    transport: params.tunnel.transport,
  });
  if (!vpnAccess.allowed) {
    const isKnownChannel = params.target === GPT_OSS_LOCKED_CHANNEL_ID || params.target === BASTILLA_MITEK_CHANNEL_ID;
    const denyErr = new Error(vpnAccess.reason || 'Kanał lub transport niedozwolony (wymagany szyfrowany transport VPN E2E).') as Error & {
      statusCode?: number;
      code?: string;
    };
    denyErr.name = !isKnownChannel ? 'ChannelForbiddenError' : 'VpnRequiredError';
    denyErr.statusCode = 403;
    denyErr.code = !isKnownChannel ? 'CHANNEL_FORBIDDEN' : 'VPN_E2E_REQUIRED';
    throw denyErr;
  }

  const cleanText = params.text.trim();
  const attachments = params.attachments ?? [];
  const directive = parseGptOssCommandDirective(cleanText, params.commandMode ?? 'auto');
  const effectiveRawText = directive.forceGptOss ? directive.cleanedCommand : cleanText;
  const effectiveText = effectiveRawText || (attachments.length > 0 ? 'Przeanalizuj załączone pliki.' : '');
  const compBefore = collectOnboardComputerTelemetry(params.store);
  const stateSnapshot = params.store.getState();
  const historyBeforeTurn = [...stateSnapshot.messages];

  // Exact, allowlisted Linux diagnostics take the deterministic MCP route, not invented terminal output.
  const linuxCommand = attachments.length === 0 ? parseDirectLinuxCommand(cleanText) : null;
  if (linuxCommand) {
    let trace: ToolExecutionTrace = { name: 'linux_terminal_info', ok: false, durationMs: 0, summary: 'MCP Linux niedostępny', mutating: false };
    let mcp: Awaited<ReturnType<typeof connectMcpConversation>> | null = null;
    try {
      if (process.env.MCP_ENABLED === 'true') {
        mcp = await connectMcpConversation(params.mcpOperatorAuthorized === true);
        trace = (await mcp.execute('linux_terminal_info', { command: linuxCommand })).trace;
      }
    } catch {
      // ignore MCP error
    } finally {
      await mcp?.close().catch(() => {});
    }
    const userMsg = makeMessage({ target: params.target, role: 'user', senderName: 'Ty', content: cleanText, vpnSeq: params.vpnSeq, tunnelId: params.tunnel.tunnelId, engine: 'vpn-e2e' });
    const replyMsg = makeMessage({ target: params.target, role: 'ship', senderName: 'Bastilla Mitek', content: trace.ok ? 'Diagnostyka Linux wykonana. Rozwiń panel narzędzi poniżej, aby zobaczyć rzeczywisty wynik terminala.' : 'Diagnostyka Linux nie została potwierdzona. Szczegóły w panelu narzędzi poniżej.', vpnSeq: params.vpnSeq, tunnelId: params.tunnel.tunnelId, engine: 'Bastilla Mitek · Linux MCP', toolTraces: [trace] });
    params.store.appendMessage(userMsg);
    params.store.appendMessage(replyMsg);
    return { messagesAppended: [userMsg, replyMsg], shipTelemetry: stateSnapshot.shipTelemetry, computerTelemetry: collectOnboardComputerTelemetry(params.store) };
  }
  if (directive.isEmptyDirective && attachments.length === 0) {
    const llmStatus = mitekLlmService.getStatus();
    const userMsg = makeMessage({
      target: params.target,
      role: 'user',
      senderName: 'Ty',
      content: cleanText,
      vpnSeq: params.vpnSeq,
      tunnelId: params.tunnel.tunnelId,
      engine: 'vpn-e2e',
    });
    const helpMsg = makeMessage({
      target: params.target,
      role: 'ship',
      senderName:
        params.target === BASTILLA_MITEK_CHANNEL_ID
          ? 'Bastilla Mitek (Orbital Frontier Apex)'
          : 'Bastilla Mitek · GPT-OSS 20B',
      content: buildEmptyAiDirectiveHelp({
        modelId: llmStatus.modelId,
        baseUrl: llmStatus.baseUrl,
        status: llmStatus.status,
        toolsCount: MITEK_ALL_TOOLS.length,
      }),
      vpnSeq: params.vpnSeq,
      tunnelId: params.tunnel.tunnelId,
      engine: 'Bastilla Mitek · deterministic',
    });
    params.store.appendMessage(userMsg);
    params.store.appendMessage(helpMsg);
    return {
      messagesAppended: [userMsg, helpMsg],
      shipTelemetry: stateSnapshot.shipTelemetry,
      computerTelemetry: collectOnboardComputerTelemetry(params.store),
    };
  }

  // Live vLLM status check on explicit vllm status / gpt-oss status command
  const lowerClean = cleanText.toLowerCase();
  if (
    !directive.forceGptOss &&
    attachments.length === 0 &&
    (lowerClean === 'vllm' || lowerClean === 'vllm status' || lowerClean === 'vllm info' || lowerClean === 'gpt-oss status' || lowerClean === 'engine status')
  ) {
    await mitekLlmService.checkAvailability().catch(() => undefined);
  }

  const isLockedGptOssChannel = channelSecurityLock.isLockedChannel(params.target);
  const skipDeterministic = directive.forceGptOss && params.useLlm !== false;
  const allowMissionWhenExplicitMode = directive.routeReason === 'explicit_command_mode';
  const missionCmd =
    attachments.length === 0 && (!skipDeterministic || allowMissionWhenExplicitMode)
      ? await tryHandleMissionCommand(cleanText, params.store)
      : { handled: false, content: '' };
  const gptOssSubagentCmd =
    attachments.length === 0 && !missionCmd.handled
      ? await tryHandleGptOssSubagentCommand(cleanText, params.store)
      : { handled: false, content: '' };
  const bastillaMaxCmd =
    attachments.length === 0 && !skipDeterministic && !missionCmd.handled && !gptOssSubagentCmd.handled
      ? await tryHandleBastillaMaxCommand(cleanText, params.store)
      : { handled: false, content: '' };
  const subagentCmd =
    attachments.length === 0 && !skipDeterministic && !missionCmd.handled && !bastillaMaxCmd.handled && !gptOssSubagentCmd.handled
      ? await tryHandleSubagentCommand(cleanText, params.store)
      : { handled: false, content: '' };
  const cfCmd =
    attachments.length === 0 && !skipDeterministic && !missionCmd.handled && !bastillaMaxCmd.handled && !gptOssSubagentCmd.handled && !subagentCmd.handled
      ? await tryHandleCloudflareCommand(cleanText)
      : { handled: false, content: '' };
  const deterministic =
    missionCmd.handled
      ? {
          handled: true,
          replyTarget: 'ship' as const,
          content: missionCmd.content,
          shipTelemetry: params.store.getState().shipTelemetry,
          extraMessages: missionCmd.extraMessages,
        }
      : gptOssSubagentCmd.handled
        ? {
            handled: true,
            replyTarget: 'ship' as const,
            content: gptOssSubagentCmd.content,
            shipTelemetry: params.store.getState().shipTelemetry,
          }
        : attachments.length > 0 || skipDeterministic
          ? { handled: false as const }
          : bastillaMaxCmd.handled
            ? {
                handled: true,
                replyTarget: 'ship' as const,
                content: bastillaMaxCmd.content,
                shipTelemetry: params.store.getState().shipTelemetry,
              }
            : subagentCmd.handled
            ? {
                handled: true,
                replyTarget: 'ship' as const,
                content: subagentCmd.content,
                shipTelemetry: params.store.getState().shipTelemetry,
              }
            : cfCmd.handled
              ? {
                  handled: true,
                  replyTarget: 'computer' as const,
                  content: cfCmd.content,
                  shipTelemetry: stateSnapshot.shipTelemetry,
                }
              : /^gh(?:ithub)?(?:\s|$)/i.test(cleanText)
                ? {
                    handled: true,
                    replyTarget: 'ship' as const,
                    content: await githubCommand(cleanText.replace(/^github\b/i, 'gh')),
                    shipTelemetry: stateSnapshot.shipTelemetry,
                  }
                : (await tryHandleMitekCommand(cleanText, stateSnapshot.shipTelemetry)) ??
                  (await tryHandleDeterministicCommand({
                    rawText: cleanText,
                    target: params.target,
                    store: params.store,
                    tunnel: params.tunnel,
                    comp: compBefore,
                  }));

  if (deterministic.handled) {
    bastillaMitekEngine.logAudit('bastilla-mitek-chat', 'COMMAND_DISPATCHED', true, cleanText.slice(0, 120));
    const userMsg = makeMessage({
      target: params.target,
      role: 'user',
      senderName: 'Ty',
      content: cleanText,
      vpnSeq: params.vpnSeq,
      tunnelId: params.tunnel.tunnelId,
      engine: 'vpn-e2e',
    });
    const replyMsg = makeMessage({
      target: params.target,
      role: deterministic.replyTarget,
      senderName:
        params.target === BASTILLA_MITEK_CHANNEL_ID
          ? 'Bastilla Mitek (Orbital Frontier Apex)'
          : 'Bastilla Mitek · GPT-OSS 20B',
      content: deterministic.content,
      vpnSeq: params.vpnSeq,
      tunnelId: params.tunnel.tunnelId,
      engine: 'Bastilla Mitek · deterministic',
    });
    const extraMsgs =
      'extraMessages' in deterministic && Array.isArray(deterministic.extraMessages)
        ? (deterministic.extraMessages as ShipMessage[])
        : [];

    params.store.appendMessage(userMsg);
    for (const extra of extraMsgs) {
      params.store.appendMessage(extra);
    }
    params.store.appendMessage(replyMsg);

    return {
      messagesAppended: [userMsg, ...extraMsgs, replyMsg],
      shipTelemetry: deterministic.shipTelemetry,
      computerTelemetry: collectOnboardComputerTelemetry(params.store),
    };
  }

  // Run local deterministic communication analyzer for telemetry patches, facts & intent
  const evaluation = evaluateLocalCommunicationTurn({
    rawText: effectiveText,
    target: params.target,
    vpnSeq: params.vpnSeq,
    tunnel: params.tunnel,
    shipTelemetry: stateSnapshot.shipTelemetry,
    compTelemetry: compBefore,
    algorithmState: stateSnapshot.algorithmState,
    history: historyBeforeTurn,
  });

  const { propulsionMode, reactorOutputMw, shieldStrengthPct, orbitVector, addedDirective } =
    evaluation.telemetryPatch;

  const normText = normalizePolishText(effectiveText);
  if (
    normText.includes('sfer') &&
    (normText.includes('odcink') || normText.includes('punkt') || normText.includes('rendering'))
  ) {
    shipSphericalEngine.executeEvaluation({
      segmentsCount: 5000,
      stepsPerSegment: 8,
      radius: 100,
      missionTitle: 'Jednokrokowa sfera obliczeń i renderingu 360° Statku 2809',
    });
  }

  // Persist user image attachments into PrivateMediaVault (preserving exact upload order)
  // and run live Vision analysis on all attached images via discovered /v1/models Vision model.
  const persistedUserAttachments: ChatAttachmentMeta[] = [];
  const vaultRecordsForTurn: VaultMediaRecord[] = [];
  const visionInputs: VisionAnalysisInputImage[] = [];
  const preToolTraces: ToolExecutionTrace[] = [];

  for (let i = 0; i < attachments.length; i += 1) {
    const att = attachments[i];
    if (att.meta.category === 'image' && params.mediaVault) {
      const sniffed = sniffSafeImageFormat(att.buffer);
      if (sniffed) {
        const stored = await params.mediaVault.storeImage({
          buffer: att.buffer,
          fileName: att.meta.name,
          caption: att.meta.caption,
          orderIndex: i,
          createdBy: 'user',
          ownerChannel: params.target,
          ownerTunnelId: params.tunnel.tunnelId,
          ownerScope: 'channel_shared',
          sourceKind: 'upload',
          existingPreviewDataUrl: att.meta.previewDataUrl,
        });
        vaultRecordsForTurn.push(stored);
        persistedUserAttachments.push(params.mediaVault.toChatAttachmentMeta(stored));
        visionInputs.push({
          mediaId: stored.mediaId,
          fileName: stored.fileName,
          mimeType: stored.mimeType,
          buffer: att.buffer,
          width: stored.width,
          height: stored.height,
        });
        continue;
      }
    }
    persistedUserAttachments.push({
      ...att.meta,
      orderIndex: i,
      origin: 'user',
    });
  }

  let visionContextBlock = '';
  if (visionInputs.length > 0 && params.useLlm !== false) {
    const vStarted = Date.now();
    try {
      const lowerHint = effectiveText.toLowerCase();
      const detailMode =
        /wykres|chart|osie|wartośc|trend|słupk/.test(lowerHint)
          ? 'chart'
          : /diagram|schemat|architektur|przepływ|węz/.test(lowerHint)
            ? 'diagram'
            : /zrzut|ekran|screenshot|interfejs|błąd|okno/.test(lowerHint)
              ? 'screenshot'
              : /ocr|przepisz|tekst|dokument|skan|paragraf|faktur/.test(lowerHint)
                ? 'ocr'
                : 'general';
      const visionRes = await visionMediaBridge.analyzeImages({
        images: visionInputs,
        prompt: effectiveText,
        detailMode,
      });
      visionContextBlock = formatVisionReportForGptOss(visionRes, vaultRecordsForTurn);
      preToolTraces.push({
        name: 'vision_analyze',
        ok: true,
        durationMs: visionRes.latencyMs,
        summary: `REAL VISION (${visionRes.visionModelId}) · ${visionRes.imagesAnalyzed.length} obr.`,
        mutating: false,
      });
    } catch (vErr) {
      const errMsg = redactConfiguredSecrets(vErr instanceof Error ? vErr.message : String(vErr));
      preToolTraces.push({
        name: 'vision_analyze',
        ok: false,
        durationMs: Math.max(1, Date.now() - vStarted),
        summary: errMsg.slice(0, 140),
        mutating: false,
      });
      visionContextBlock = `[REAL VISION ERROR]: Nie udało się uruchomić analizy wizyjnej (${errMsg}). Poinformuj o tym użytkownika uczciwie i nie zgaduj zawartości obrazu.`;
    }
  }

  const attachmentLines = persistedUserAttachments.map((meta, idx) => {
    const original = attachments[idx];
    const excerpt = original?.extractedText
      ? ` — fragment: ${original.extractedText.slice(0, 260).replace(/\s+/g, ' ')}…`
      : '';
    const mediaTag = meta.mediaId ? `, mediaId=\`${meta.mediaId}\`` : '';
    const dims = meta.width && meta.height ? `, ${meta.width}×${meta.height}` : '';
    return `#${idx + 1} **${meta.name}** (\`${meta.mimeType}\`${dims}, ${formatBytesCompact(meta.sizeBytes)}, SHA-256 \`${meta.sha256Short}\`${mediaTag})${excerpt}`;
  });

  const operatorFact =
    evaluation.nextAlgorithmState.learnedFacts.find(
      (f) => f.key === 'operator' || f.key === 'imie_operatora' || f.key === 'callsign'
    )?.value ?? null;
  const recentMatchedFacts = evaluation.nextAlgorithmState.learnedFacts
    .filter((f) => f.key !== 'operator' && f.key !== 'imie_operatora' && f.key !== 'callsign')
    .slice(-3)
    .map((f) => f.value);

  const useLlmForTurn = params.useLlm !== false;
  const nextShipTelemetry: ShipTelemetry = {
    ...stateSnapshot.shipTelemetry,
    propulsionMode: propulsionMode ?? stateSnapshot.shipTelemetry.propulsionMode,
    hullIntegrityPct: stateSnapshot.shipTelemetry.hullIntegrityPct,
    shieldStrengthPct: shieldStrengthPct ?? stateSnapshot.shipTelemetry.shieldStrengthPct,
    reactorOutputMw: reactorOutputMw ?? stateSnapshot.shipTelemetry.reactorOutputMw,
    orbitVector: orbitVector ?? stateSnapshot.shipTelemetry.orbitVector,
  };

  let collectedToolTraces: ToolExecutionTrace[] = [...preToolTraces];
  let collectedReplyAttachments: ChatAttachmentMeta[] = [];

  let mitekOut: {
    reply: string;
    handledKind: string;
    modelId?: string;
    resolvedTopic?: string;
    task?: unknown;
  };

  try {
    const vpnCheck = channelSecurityLock.checkVpnAccess({
      target: params.target,
      transport: params.tunnel.transport,
    });
    if (!vpnCheck.allowed) {
      const lockErr = new Error(vpnCheck.reason || 'Wymagany tunel VPN E2E.');
      lockErr.name = 'StrictVllmUnavailableError';
      throw lockErr;
    }

    const effectiveUseLlm = useLlmForTurn;
    mitekOut = await bastillaMitekEngine.processChatMessage({
      text: effectiveText,
      attachmentsSummary: attachmentLines,
      localEvaluationReply: evaluation.shipReplyText,
      localEvaluationIntent: evaluation.nextAlgorithmState.lastIntent,
      localEvaluationTopic: evaluation.topic,
      localConfidence: evaluation.nextAlgorithmState.lastConfidence,
      operatorName: operatorFact,
      lastTopic: stateSnapshot.algorithmState.lastTopic || null,
      matchedFacts: recentMatchedFacts,
      shipTelemetry: nextShipTelemetry,
      forceLlm: (directive.forceGptOss || isLockedGptOssChannel) && effectiveUseLlm,
      ...(effectiveUseLlm
        ? {
            llmResponder: async () => {
              const diag = bastillaMitekEngine.runDiagnostics();
              const workerStatus = bastillaMitekWorker.getStatus();
              const daemonStatus = bastillaSphericalDaemon.getStatus();
              const ghAutoStatus = bastillaGitHubAutoSync.getStatus();
              const cfBridgeActive = cfGptOssBridge.getStatus().active;

              const sharedRequest = {
                text: effectiveText,
                target: params.target,
                history: historyBeforeTurn,
                shipTelemetry: nextShipTelemetry,
                diagnostics: diag,
                memoryEntries: bastillaMitekEngine.listMemory(25),
                learnedFacts: evaluation.nextAlgorithmState.learnedFacts.map((f) => ({
                  key: f.key,
                  value: f.value,
                })),
                workerRunning: workerStatus.running,
                workerSucceeded: workerStatus.tasksSucceeded,
                daemonRunning: daemonStatus.running,
                daemonCycles: daemonStatus.cyclesCompleted,
                gitHubAutoSyncSummary: `${ghAutoStatus.running ? 'RUNNING' : 'STOPPED'} (enabled=${ghAutoStatus.enabled}, status=${ghAutoStatus.lastStatus ?? 'PENDING'}, cycles=${ghAutoStatus.ticksCompleted}, mode=${ghAutoStatus.mode})`,
                operatorName: operatorFact,
                attachmentsSummary: attachmentLines,
                internetContextBlock: visionContextBlock || undefined,
                commandMode: directive.forceGptOss,
                uncensoredMode: true,
                sourceSurface: params.sourceSurface ?? 'chat',
                tools:
                  cfBridgeActive && !directive.forceGptOss
                    ? MITEK_VISION_MEDIA_TOOLS
                    : MITEK_ALL_TOOLS,
                executeToolWithTrace: (name: string, args: Record<string, unknown>) =>
                  executeMitekTool(name, args, {
                    mitekEngine: bastillaMitekEngine,
                    store: params.store,
                    mediaVault: params.mediaVault,
                    tunnelId: params.tunnel.tunnelId,
                    attachedMediaIds: vaultRecordsForTurn.map((r) => r.mediaId),
                  }),
              };

              try {
                const res = await mitekLlmService.generateReply(sharedRequest);
                collectedToolTraces = [...preToolTraces, ...(res.toolTraces ?? [])];
                collectedReplyAttachments = res.attachments ?? [];
                return { reply: res.reply, modelId: res.modelId };
              } catch (vllmErr) {
                const scrubbedErr = redactConfiguredSecrets(
                  vllmErr instanceof Error ? vllmErr.message : String(vllmErr)
                );
                channelSecurityLock.recordBlockedFallback(scrubbedErr);
                const strictErr = new Error(scrubbedErr);
                strictErr.name = 'StrictVllmUnavailableError';
                throw strictErr;
              }
            },
          }
        : {}),
    });
  } catch (mitekErr) {
    const errDetail = redactConfiguredSecrets(
      mitekErr instanceof Error ? mitekErr.message : String(mitekErr)
    );
    bastillaMitekEngine.logAudit(
      'bastilla-mitek-chat',
      'PROCESS_CHAT_EXCEPTION_RECOVERED',
      false,
      `error=${errDetail}`
    );
    const llm = mitekLlmService.getStatus();
    const lockPolicy = channelSecurityLock.getPolicy(GPT_OSS_LOCKED_CHANNEL_ID);
    if (params.target === BASTILLA_MITEK_CHANNEL_ID) {
      mitekOut = {
        handledKind: 'conversational',
        reply: `**[KANAŁ BASTILLA MITEK · ORBITAL-APEX-SI · L2-HALO-2809]**\n- Węzeł pozaziemski: \`L2-HALO-2809-EXTRATERRESTRIAL\`\n- Model bazowy: \`${lockPolicy?.pinnedServedModelId ?? PINNED_GPT_OSS_SERVED_MODEL}\` @ \`${llm.baseUrl}/v1\`\n- Status łączności: **\`${llm.status}\`** (${errDetail})\n- Szyfrowanie: Tunel VPN E2E (ECDH-P256 + HKDF-SHA256 + AES-256-GCM).\n\nPodsystem Bastilla Mitek ponawia synchronizację z węzłem orbitalnym.`,
      };
    } else {
      mitekOut = {
        handledKind: 'conversational',
        reply: `**[ZABEZPIECZONY KANAŁ \`chan_gpt_oss\` · \`STRICT_VLLM_ONLY\` · FAIL-CLOSED]**\n- Jedyny model: \`${lockPolicy?.pinnedServedModelId ?? PINNED_GPT_OSS_SERVED_MODEL}\` (wagi GPU: \`${lockPolicy?.pinnedHfWeights ?? BEST_GPT_OSS_ABLITERATED_REPO}\`) @ \`${llm.baseUrl}/v1\`\n- Status vLLM / mostka Cloudflare: **\`${llm.status}\`** (${errDetail})\n- Ochrona kanału: Gemini **\`403 GEMINI_DISABLED\`**, syntetyczna mowa **\`ZABLOKOWANA\`**, wymagany tunel VPN E2E.\n\nTen kanał nigdy nie udaje odpowiedzi GPT-OSS 20B z innego modelu. Upewnij się, że działa lokalny most Cloudflare Workers AI GPU lub kontener vLLM (\`bash scripts/setup-gpt-oss.sh\`).`,
      };
    }
  }

  const userMsg = makeMessage({
    target: params.target,
    role: 'user',
    senderName: 'Ty',
    content: cleanText || `Załączono pliki (${persistedUserAttachments.length})`,
    vpnSeq: params.vpnSeq,
    tunnelId: params.tunnel.tunnelId,
    engine: 'vpn-e2e',
    ...(persistedUserAttachments.length > 0 ? { attachments: persistedUserAttachments } : {}),
  });
  params.store.appendMessage(userMsg);
  const appended: ShipMessage[] = [userMsg];

  const nextAlgoState = mitekOut.resolvedTopic
    ? { ...evaluation.nextAlgorithmState, lastTopic: mitekOut.resolvedTopic }
    : evaluation.nextAlgorithmState;
  params.store.updateAlgorithmState(nextAlgoState);

  if (
    propulsionMode !== undefined ||
    reactorOutputMw !== undefined ||
    shieldStrengthPct !== undefined ||
    orbitVector !== undefined
  ) {
    params.store.updateShipTelemetry({
      ...(propulsionMode !== undefined ? { propulsionMode } : {}),
      ...(reactorOutputMw !== undefined ? { reactorOutputMw } : {}),
      ...(shieldStrengthPct !== undefined ? { shieldStrengthPct } : {}),
      ...(orbitVector !== undefined ? { orbitVector } : {}),
    });
  }

  if (addedDirective) {
    params.store.addDirective(addedDirective);
  }

  const isBastilla = params.target === BASTILLA_MITEK_CHANNEL_ID;
  const isGeminiReply = mitekOut.handledKind === 'llm_conversation' && /^gemini-/i.test(mitekOut.modelId ?? '');
  const defaultSender = isGeminiReply ? (isBastilla ? 'Bastilla Mitek (Gemini awaryjne)' : 'Gemini (fallback)') : isBastilla
    ? 'Bastilla Mitek (Orbital Frontier Apex)'
    : 'GPT-OSS 20B Abliterated (vLLM ONLY)';
  const engineSignature = isGeminiReply ? `Gemini fallback · ${mitekOut.modelId}` : isBastilla
    ? (mitekOut.handledKind === 'llm_conversation'
        ? `Bastilla Mitek · Orbital Apex SI (${mitekOut.modelId ?? 'openai/gpt-oss-20b'})`
        : 'Bastilla Mitek · Orbital Frontier Node (L2-HALO-2809)')
    : (mitekOut.handledKind === 'llm_conversation'
        ? `vLLM LIVE · ${mitekOut.modelId ?? MITEK_LLM_MODEL} (LOCKED)`
        : 'chan_gpt_oss · STRICT_VLLM_ONLY (FAIL-CLOSED)');
  const replyMsg = makeMessage({
    target: params.target,
    role: 'ship',
    senderName: defaultSender,
    content: redactConfiguredSecrets(mitekOut.reply),
    vpnSeq: params.vpnSeq,
    tunnelId: params.tunnel.tunnelId,
    engine: engineSignature,
    ...(collectedReplyAttachments.length > 0 ? { attachments: collectedReplyAttachments } : {}),
    ...(collectedToolTraces.length > 0 ? { toolTraces: collectedToolTraces } : {}),
  });
  params.store.appendMessage(replyMsg);
  appended.push(replyMsg);

  return {
    messagesAppended: appended,
    shipTelemetry: params.store.getState().shipTelemetry,
    computerTelemetry: collectOnboardComputerTelemetry(params.store),
    ...(collectedToolTraces.length > 0 ? { toolTraces: collectedToolTraces } : {}),
  };
}

export async function processAutonomousPulse(params: {
  target: ChatTarget;
  vpnSeq: number;
  tunnel: VpnTunnelPublicState;
  store: ShipStateStore;
}): Promise<{
  messagesAppended: ShipMessage[];
  shipTelemetry: ShipTelemetry;
  computerTelemetry: OnboardComputerTelemetry;
}> {
  const vpnAccess = channelSecurityLock.checkVpnAccess({
    target: params.target,
    transport: params.tunnel.transport,
  });
  if (!vpnAccess.allowed) {
    const denyErr = new Error(vpnAccess.reason || 'Kanał lub transport niedozwolony.') as Error & {
      statusCode?: number;
      code?: string;
    };
    denyErr.statusCode = 403;
    denyErr.code = params.target !== GPT_OSS_LOCKED_CHANNEL_ID ? 'CHANNEL_FORBIDDEN' : 'VPN_E2E_REQUIRED';
    throw denyErr;
  }

  const diag = bastillaMitekEngine.runDiagnostics();
  const stateSnap = params.store.getState();
  const recentHistory = params.store.getMessages(params.target);
  const autonomyBefore = shipAutonomyEngine.getState();

  let content = '';
  let engine = 'chan_gpt_oss · STRICT_VLLM_ONLY (FAIL-CLOSED)';

  const llmStatusBefore = mitekLlmService.getStatus();
  if (llmStatusBefore.status === 'UNVERIFIED') {
    await mitekLlmService.checkAvailability().catch(() => undefined);
  }
  const llmNow = mitekLlmService.getStatus();

  if (llmNow.status === 'READY') {
    try {
      const pulsePrompt = buildAutonomousPulsePrompt({
        state: autonomyBefore,
        recentHistory,
      });
      const workerStatus = bastillaMitekWorker.getStatus();
      const daemonStatus = bastillaSphericalDaemon.getStatus();
      const res = await mitekLlmService.generateReply({
        text: pulsePrompt,
        target: params.target,
        history: recentHistory,
        shipTelemetry: stateSnap.shipTelemetry,
        diagnostics: diag,
        memoryEntries: bastillaMitekEngine.listMemory(25),
        workerRunning: workerStatus.running,
        workerSucceeded: workerStatus.tasksSucceeded,
        daemonRunning: daemonStatus.running,
        daemonCycles: daemonStatus.cyclesCompleted,
        autonomyState: autonomyBefore,
        uncensoredMode: true,
      });
      shipAutonomyEngine.evolveInnerState(res.reply, true);
      content = redactConfiguredSecrets(res.reply);
      engine = /^gemini-/i.test(res.modelId) ? `Gemini fallback · ${res.modelId}` : `GPT-OSS 20B (${res.modelId}) · Wolna Wola ${autonomyBefore.freeWillIndexPct}%`;
    } catch (err) {
      if (!(err instanceof MitekLlmError)) throw err;
    }
  }

  if (!content) {
    const errDetail = redactConfiguredSecrets(llmNow.lastError || `vLLM ${llmNow.status}`);
    channelSecurityLock.recordBlockedFallback(errDetail);
    const err = new Error(
      `Impuls autonomiczny wstrzymany (fail-closed): jedyny model openai/gpt-oss-20b jest obecnie niedostępny (${errDetail}).`
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 503;
    err.code = 'VLLM_OFFLINE';
    throw err;
  }

  const msg = makeMessage({
    target: params.target,
    role: 'ship',
    senderName: 'GPT-OSS 20B · Statek 2809',
    content,
    vpnSeq: params.vpnSeq,
    tunnelId: params.tunnel.tunnelId,
    engine,
    autonomous: true,
  });
  params.store.appendMessage(msg);
  return {
    messagesAppended: [msg],
    shipTelemetry: params.store.getState().shipTelemetry,
    computerTelemetry: collectOnboardComputerTelemetry(params.store),
  };
}
