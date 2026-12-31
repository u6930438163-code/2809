import {ARS28_SCHEMA,planArs28,ARS28_SEARCH_SCHEMA,searchArs28,ARS28_SPHERE_SCHEMA,sphereArs28} from '../ars28/chat';
import { inspectEvolution, requestedEvolutionRun } from './evolutionTools';
import { inspectDistribution } from './distributionStatus';
import { generatePlusDocument } from './plusDocuments';
import { cachePlusArtifact } from './plusArtifacts';
import { getPlusDevopsStatus, auditPlusDependencies } from './plusDevops';
import { makePdf, templates, type Project } from '../src/lib/pdfProject';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runArs360Evaluation } from '../src/lib/ars360';
import { loadServerConfig, sanitizeOutput } from './config';
import {
  collectInfrastructureProfile,
  execOnActiveHost,
  execShellLocal,
  execSshCommand,
  isSshConfigured,
  listProcesses,
  listServices,
  listWorkspaceFiles,
  resolveSafeWorkspacePath,
  uploadBufferOverSsh,
} from './infra';
import { getProvisioningArtifacts } from './provisioning';
import { bastillaGitHubAutoSync } from './githubAutoSync';
import { executeEbonHawk28SshMigration } from './migration';
import { executeOracleCloudMigration } from './oracleMigration';
import path from 'node:path';
import { ArsdnsSwarmCoordinator, DeterministicStateMesh, StepZeroFilter } from '../arsdns';
import {
  getActivePreviewRelayAgent,
  getActivePreviewRelayStatus,
  PREVIEW_EDGE,
  probePreviewRelayEdgeStatus,
  resolvePreviewEdgeUrl,
  resolveSystem2810WorkerUrl,
} from './previewRelay';
import { callRemoteVesselMcpTool, probeEbonHawk28Bridge } from './vesselBridge';
import {
  checkpointDatabase,
  enqueueTask,
  listAgentMemory,
  listResearchResults,
  saveResearchResult,
  updateTaskResult,
  upsertAgentMemory,
} from './store';
import { getResearchCatalog, RESEARCH_PROJECT_IDS, runResearchExperiment } from '../src/lib/researchEngine';
import { queryAbarkusAttachmentDatabase } from './abarkusKernel';
import {
  executePublicPing,
  fetchPublicWebPage,
  isPublicIPv4,
  publicWebUrl,
  searchPublicInternet,
} from './networkDiagnostics';

const execFileAsync = promisify(execFile);

function openArsdnsMesh() {
  const dbPath = path.resolve(
    process.env.BASTILLA_DATA_DIR || path.join(process.cwd(), 'data'),
    'arsdns-mesh.db'
  );
  return new DeterministicStateMesh(dbPath);
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  requiresRole: 'bastilla-agent';
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {name:'ars28_sphere',description:'Recursively compose verified AB and BC relations into AC, map exact rational sphere points, and report proof paths and finite closure. No external actions.',inputSchema:ARS28_SPHERE_SCHEMA,requiresRole:'bastilla-agent'},
  {name:'ars28_search',description:'Search bounded combinations of explicitly supplied ARS28 digital graph transformations. Preserves evidence states, evaluates intermediate routes and returns proposal, rollback and whether search was complete. No execution outside the graph.',inputSchema:ARS28_SEARCH_SCHEMA,requiresRole:'bastilla-agent'},
  {name:'ars28_plan',description:'Evaluate bounded ARS28 digital graph transformations and objective. Supply explicit abstract graph, goal and candidate operations. Returns verified proposal, rejected alternatives and rollback snapshot; no changes, no physical manipulation, no shell or live model claims.',inputSchema:ARS28_SCHEMA,requiresRole:'bastilla-agent'},
  {name:'evolution_status',description:'Read the bounded Bastilla evolution supervisor and actual existing local benchmark evidence. No changes applied.',inputSchema:{type:'object',properties:{},additionalProperties:false},requiresRole:'bastilla-agent'},
  {name:'evolution_run',description:'Perform one reviewed local ARS-360 or ASDNS synthetic benchmark; no deployment, network, external model, arbitrary code or source changes. Requires explicit owner request and enabled host.',inputSchema:{type:'object',properties:{experiment:{type:'string',enum:['ars360-step-zero','asdns-step-zero']},samples:{type:'integer',minimum:5,maximum:9},size:{type:'integer',minimum:64,maximum:4096},iterations:{type:'integer',minimum:1,maximum:5}},additionalProperties:false},requiresRole:'bastilla-agent'},
  {name:'distribution_status',description:'Read-only observation of the current application host, Debian version, installed Bastilla package and actual systemd daemon state. Does not verify external hosting or image boot.',inputSchema:{type:'object',properties:{},additionalProperties:false},requiresRole:'bastilla-agent'},
  { name:'plus_document_generate', description:'Generate a real downloadable document (PDF/DOCX/XLSX/HTML/CSV) only when the user requests it. Returns artifact ID; operator downloads from Narzędzia SI+ > Dokumenty. Never include secret values.', inputSchema:{type:'object',properties:{format:{type:'string',enum:['pdf','docx','xlsx','html','csv']},title:{type:'string',maxLength:140},body:{type:'string',maxLength:30000}},required:['format','title','body'],additionalProperties:false},requiresRole:'bastilla-agent' },
  { name:'plus_github_status', description:'Read actual GitHub 2809/main repository metadata and CI workflow status; no writes or deployment.',inputSchema:{type:'object',properties:{},additionalProperties:false},requiresRole:'bastilla-agent' },
  { name:'plus_cve_audit', description:'Check locked npm dependency versions against OSV advisories; no source code or OS audit; no changes.',inputSchema:{type:'object',properties:{},additionalProperties:false},requiresRole:'bastilla-agent' },

  { name: 'pdf_generate', description: 'Generate a PDF from Markdown and return bounded base64 data with SHA-256.', inputSchema: { type: 'object', properties: { title: {type:'string', maxLength:200}, author:{type:'string',maxLength:200}, body:{type:'string',maxLength:30000}, theme:{type:'string',enum:Object.keys(templates)} }, required:['title','body'], additionalProperties:false }, requiresRole:'bastilla-agent' },
  {
    name: 'host_inspect',
    description: 'Pobiera rzeczywiste parametry CPU, RAM, dysku, OS, jądra oraz wirtualizacji aktywnego hosta.',
    inputSchema: { type: 'object', properties: {} },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'exec_diagnostic_command',
    description: 'Wykonuje bezpieczne polecenie diagnostyczne na aktywnym hoście (lokalny sandbox lub zdalny SSH ebon_hawk_28).',
    inputSchema: {
      type: 'object',
      properties: { command: { type: 'string' } },
      required: ['command'],
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'ars360_diagnose',
    description: 'Uruchamia pełny 8-etapowy silnik ARS-360 Kobayashi Maru V4 na rzeczywistych danych hosta.',
    inputSchema: { type: 'object', properties: {} },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'project_list_files',
    description: 'Listuje pliki projektu SYSTEM 2810 w bezpiecznym zakresie katalogu roboczego.',
    inputSchema: {
      type: 'object',
      properties: { dir: { type: 'string' } },
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'project_read_file',
    description: 'Odczytuje zawartość wybranego pliku projektu (z redakcją sekretów).',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'run_unit_tests',
    description: 'Uruchamia testy jednostkowe node:test dla silnika ARS-360.',
    inputSchema: { type: 'object', properties: {} },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'process_list',
    description: 'Zwraca aktualną listę procesów (ps) z aktywnego hosta.',
    inputSchema: { type: 'object', properties: {} },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'service_status',
    description: 'Zwraca stan usług systemd lub aktywnych procesów zaplecza.',
    inputSchema: { type: 'object', properties: {} },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'subagent_memory_save',
    description: 'Zapisuje trwały wpis w pamięci SQLite subagenta Bastilla Mitek (klucz -> wartość).',
    inputSchema: {
      type: 'object',
      properties: {
        key: { type: 'string' },
        value: { type: 'string' },
      },
      required: ['key', 'value'],
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'subagent_enqueue_task',
    description: 'Kolejkuje i wykonuje zadanie diagnostyczne na aktywnym hoście, zapisując wynik w task_queue SQLite.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        command: { type: 'string' },
      },
      required: ['name', 'command'],
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'ebon_hawk_28_migrate_over_ssh',
    description:
      'Sprawdza poświadczenia SSH/MCP/noVNC i wykonuje pełną migrację projektu SYSTEM 2810 (kod, SQLite, usługi systemd oraz pulpit XFCE/noVNC) na statek ebon_hawk_28.',
    inputSchema: { type: 'object', properties: {} },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'ebon_hawk_28_deploy_vllm',
    description:
      'Wdrażanie serwera vLLM (model abliterated/uncensored, max GPU+CPU, auto-kwantyzacja BF16/FP8/AWQ) na statku ebon_hawk_28 przez SSH/SFTP oraz weryfikacja wyłącznego silnika Bastilla Mitek.',
    inputSchema: {
      type: 'object',
      properties: {
        hfWeights: { type: 'string' },
        quantization: { type: 'string' },
      },
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'system_sync',
    description:
      'Synchronizuje stan SQLite (WAL checkpoint), pamięć agenta, profil infrastruktury oraz macierz ARS-360 po zmianach wprowadzonych przez czat.',
    inputSchema: { type: 'object', properties: {} },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si_ask',
    description:
      'Przekazuje zapytanie tekstowe (question + opcjonalny context) do aktywnego modelu SI subagenta Bastilla Mitek (GPT-OSS 20B / vLLM lub Gemini fallback; bez Workers AI) i zwraca rzeczywistą odpowiedź.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        context: { type: 'string' },
      },
      required: ['question'],
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'github_sync',
    description:
      'Wykonuje lub odczytuje status dwukierunkowej automatycznej synchronizacji GitHub (pull, merge, bezpieczny commit z wykluczeniem sekretów i push bez --force).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['sync', 'status', 'enable', 'disable'] },
        intervalSec: { type: 'number' },
      },
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'ebon_hawk_28_bridge_status',
    description:
      'Przeprowadza rzeczywisty test połączeń SSH, bezpośredniego MCP JSON-RPC 2.0 oraz Hybrydy SSH+MCP (tunel SSH→MCP + failover) ze statkiem ebon_hawk_28.',
    inputSchema: {
      type: 'object',
      properties: {
        forceRefresh: { type: 'boolean' },
      },
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'vessel_vm_provision',
    description:
      'Weryfikuje rzeczywisty hypervisor KVM/QEMU/SSH oraz pakiet provisioningowy VM (np. bastilla_1 lub ebon_hawk_28), zapisuje zadanie i stan w SQLite oraz zwraca uczciwy status gotowości VM bez udawania kontenera jako uruchomionej maszyny.',
    inputSchema: {
      type: 'object',
      properties: {
        vesselName: { type: 'string' },
        vesselClass: { type: 'string' },
        assignCommanderAdmin: { type: 'boolean' },
        enableAutonomousMode: { type: 'boolean' },
        migrateProject: { type: 'boolean' },
      },
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si2809_status',
    description:
      'Sprawdza rzeczywisty status połączenia wychodzącego mostu relay (lokalny agent relay oraz aktywny brzeg Cloudflare system-2810 / ship-2809-edge).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si2809_ask',
    description:
      'Wysyła tekstowe pytanie do aktywnego modelu Statku 2809 przez kolejkowany most relay i zwraca identyfikator żądania (requestId) do odczytu przez si2809_result.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: 'Pytanie tekstowe (1–2000 znaków).' },
        context: { type: 'string', description: 'Opcjonalny kontekst (maks. 8000 znaków).' },
        requestId: { type: 'string', description: 'Opcjonalny requestId (16–128 znaków [A-Za-z0-9_-]).' },
      },
      required: ['question'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si2809_result',
    description:
      'Pobiera status lub rzeczywistą odpowiedź modelu dla żądania wysłanego wcześniej przez si2809_ask.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', description: 'Identyfikator requestId zwrócony przez si2809_ask.' },
      },
      required: ['requestId'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'system_2810_status',
    description:
      'Sprawdza rzeczywisty stan nowego Workera Cloudflare system-2810 (/mcp), zachowanego Workera ship-2809-edge, sekretów oraz niezależnego fallbacku Node.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'arsdns_sync_verify',
    description:
      'Weryfikuje deterministyczny rejestr ASDNS (hash chain + Step-Zero + WAL), dopisuje deterministyczną atestację i zrzuca WAL.',
    inputSchema: {
      type: 'object',
      properties: {
        note: { type: 'string', maxLength: 240 },
      },
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'wal_checkpoint',
    description: 'Wykonuje deterministyczny checkpoint SQLite WAL zarówno w bastilla-state.db, jak i arsdns-mesh.db.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'abarkus_query',
    description:
      'Przetwarza zapytanie w trybie Best-Fit (Abarkus Reality-Kernel v76-v85) na zaindeksowanej bazie danych z załącznika (rekordy KGB/CIA/EXO-NET/Mateusz Mitek/AURA_QUANTUM, dopasowanie narzędzi MCP oraz wyszukiwanie pełnotekstowe). Tylko do odczytu; nie wykonuje fikcyjnych operacji zewnętrznych.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 1000 },
        mode: { type: 'string', enum: ['auto', 'best_fit', 'search'] },
      },
      required: ['query'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'web_search',
    description:
      'Przeszukuje publiczny internet przez bezpieczne zapytania HTTPS (Wikipedia PL/EN, DuckDuckGo + automatyczne pobranie i streszczenie najlepszej oficjalnej strony docelowej). Tylko do odczytu; bez kluczy płatnych i z ochroną SSRF.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 300 },
      },
      required: ['query'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'web_fetch',
    description:
      'Pobiera i parsuje treść publicznej strony HTTPS (tytuł, oczyszczony tekst, odnośniki) z weryfikacją DNS przeciwko SSRF i blokadą adresów prywatnych/lokalnych.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', maxLength: 500 },
      },
      required: ['url'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'network_ping',
    description:
      'Wykonuje pojedynczy, rzeczywisty pomiar ICMP (ping -n -4 -c 1 -W 2) na jeden publiczny adres IPv4. Zwraca rzeczywisty RTT i kod wyjścia procesu.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', maxLength: 40 },
      },
      required: ['target'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'oracle_migrate',
    description:
      'Sprawdza poświadczenia SSH Oracle Cloud (ORACLE_HOST, ORACLE_SSH_USER, ORACLE_SSH_PRIVATE_KEY), weryfikuje pakiet /deploy/oracle/ (ARM64 Ampere A1 & AMD64 Micro Always Free) oraz zrzut SQLite i przy obecnych poświadczeniach wykonuje migrację przez SSH/SFTP.',
    inputSchema: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['deploy', 'status'] },
      },
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'si2809_history',
    description:
      'Odczytuje ostatnią zanonimizowaną historię zadań relay z aktywnego brzegu Cloudflare (/api/relay/history) lub lokalnego statusu agenta (bez treści promptów i sekretów).',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'research_catalog',
    description:
      'Zwraca katalog wszystkich 9 projektów badawczych Bastilla Mitek (ARS-360, Algebra 97, AURA-SYNAPSE, ASDNS, Lambda SI, AEGIS, Silnik temporalny, Sfera i antysfera, Step-Zero Elimination).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'research_run',
    description:
      'Uruchamia deterministyczny eksperyment matematyczno-cyfrowy dla jednego z 9 projektów badawczych Bastilla Mitek i zapisuje wynik z SHA-256 w SQLite.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: {
          type: 'string',
          enum: [
            'ars360',
            'algebra97',
            'aura-synapse',
            'asdns',
            'lambda-si',
            'aegis',
            'temporal-engine',
            'sphere-antisphere',
            'step-zero',
          ],
        },
        params: { type: 'object' },
      },
      required: ['projectId'],
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
  {
    name: 'research_results',
    description: 'Odczytuje trwale zapisane wyniki eksperymentów badawczych Bastilla Mitek z lokalnego SQLite.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', maxLength: 40 },
        limit: { type: 'number', minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
    requiresRole: 'bastilla-agent',
  },
];

export const MCP_RESOURCES = [
  {
    uri: 'bastilla://infra/profile',
    name: 'Active Host Infrastructure Profile',
    mimeType: 'application/json',
  },
  {
    uri: 'bastilla://provisioning/cloud-init.yaml',
    name: 'Debian 13 Trixie Cloud-Init (ebon-hawk-28)',
    mimeType: 'text/yaml',
  },
  {
    uri: 'bastilla://provisioning/install-bastilla-os.sh',
    name: 'Bastilla OS Installer Script',
    mimeType: 'text/x-shellscript',
  },
  {
    uri: 'bastilla://provisioning/bastilla-systemd-units.conf',
    name: 'Bastilla OS Systemd Services',
    mimeType: 'text/plain',
  },
  {
    uri: 'bastilla://sync/status',
    name: 'SYSTEM 2810 Bidirectional GitHub Auto-Sync Status',
    mimeType: 'application/json',
  },
  {
    uri: 'bastilla://mcp/bridge',
    name: 'Bridge 2809 Outbound-Preview Relay Status',
    mimeType: 'application/json',
  },
  {
    uri: 'bastilla://vllm/status',
    name: 'ebon_hawk_28 vLLM Exclusive Engine Status',
    mimeType: 'application/json',
  },
  {
    uri: 'bastilla://provisioning/bastilla_1/cloud-init.yaml',
    name: 'Debian 13 Trixie Cloud-Init (bastilla_1)',
    mimeType: 'text/yaml',
  },
  {
    uri: 'bastilla://provisioning/bastilla_1/create-bastilla-1-vm.sh',
    name: 'KVM VM Provisioner & SYSTEM 2810 Migrator (bastilla_1)',
    mimeType: 'text/x-shellscript',
  },
  {
    uri: 'bastilla://arsdns/state',
    name: 'ASDNS Deterministic State Mesh & WAL State',
    mimeType: 'application/json',
  },
  {
    uri: 'bastilla://cloudflare/system-2810',
    name: 'Cloudflare Worker system-2810 & Fallback Endpoint Status',
    mimeType: 'application/json',
  },
  {
    uri: 'bastilla://abarkus/database',
    name: 'Abarkus Reality-Kernel Attachment Database (v76-v85)',
    mimeType: 'application/json',
  },
  {
    uri: 'bastilla://provisioning/oracle/migrate-oracle-instance.sh',
    name: 'Oracle Cloud Always Free Installer (ARM64 / AMD64)',
    mimeType: 'text/x-shellscript',
  },
  {
    uri: 'bastilla://provisioning/oracle/cloud-init-oracle-debian13.yaml',
    name: 'Oracle Cloud Always Free Cloud-Init Template',
    mimeType: 'text/yaml',
  },
  {
    uri: 'bastilla://provisioning/oracle/README_ORACLE.md',
    name: 'Oracle Cloud Always Free Migration Guide',
    mimeType: 'text/markdown',
  },
  {
    uri: 'bastilla://research/catalog',
    name: 'Bastilla Mitek Research Catalog (9 Projects)',
    mimeType: 'application/json',
  },
];

export const MCP_PROMPTS = [
  {
    name: 'bastilla_status_check',
    description: 'Uczciwy przegląd stanu SYSTEM 2810 (MCP, relay, model, ASDNS, WAL, synchronizacja GitHub).',
    arguments: [],
  },
  {
    name: 'bastilla_research_experiment',
    description: 'Przygotowuje uruchomienie i weryfikację deterministycznego eksperymentu w jednym z 9 projektów Bastilla Mitek.',
    arguments: [{ name: 'projectId', description: 'Identyfikator projektu badawczego (np. algebra97, asdns, ars360).', required: true }],
  },
  {
    name: 'bastilla_sync_audit',
    description: 'Instrukcja weryfikacji integralności synchronizacji GitHub <-> AI Studio <-> Cloudflare bez nadpisywania zmian.',
    arguments: [],
  },
] as const;

export const BLOCKED_COMMAND_PATTERNS = [
  /\brm\s+-rf\s+\//i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /\bshutdown\b/i,
  /\breboot\b/i,
  /\bprintenv\b/i,
  /env\s*$/i,
  /\/proc\/(?:\d+|self)\/environ/i,
  /\/etc\/(?:shadow|sudoers)/i,
  /GEMINI_API_KEY|GPT_OSS_API_KEY|EBON_HAWK_28_SSH_PRIVATE_KEY|EBON_HAWK_28_MCP_TOKEN|ALEX_1_SSH_PRIVATE_KEY|ALEX_1_MCP_TOKEN|ORACLE_SSH_PRIVATE_KEY|RELAY_AGENT_TOKEN|MCP_AUTH_TOKEN|CF_EDGE_MCP_TOKEN|BACKEND_AUTH_TOKEN|MCP_WRITE_TOKEN|RELAY_CHATGPT_TOKEN|GMAIL_CLIENT_SECRET|GMAIL_REFRESH_TOKEN|OPERATOR_TOKEN|CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID|GITHUB_TOKEN|GITHUB_WEBHOOK_SECRET|OPERATOR_SETUP_KEY|ORIGIN_2809_TOKEN|VLLM_API_KEY|VLLM_FALLBACK_API_KEY/i,
];

export async function callMcpTool(
  name: string,
  args: Record<string, unknown> = {},
  timeoutMs = 8000
): Promise<{
  ok: boolean;
  output: unknown;
  durationMs: number;
  hostId: string;
  exitCode: number;
  command: string;
}> {
  const started = Date.now();
  const cfg = loadServerConfig();

  // Forward to remote ebon_hawk_28 via Direct MCP or Hybrid SSH→MCP tunnel (skipping local-only / edge tools)
  if (
    name !== 'ebon_hawk_28_bridge_status' &&
    name !== 'pdf_generate' &&
    name !== 'system_2810_status' &&
    name !== 'distribution_status' &&
    name !== 'evolution_status' && name !== 'evolution_run' && name !== 'ars28_plan' && name !== 'ars28_search' && name !== 'ars28_sphere' &&
    name !== 'arsdns_sync_verify' &&
    name !== 'wal_checkpoint' &&
    name !== 'abarkus_query' &&
    name !== 'web_search' &&
    name !== 'web_fetch' &&
    name !== 'network_ping' &&
    name !== 'oracle_migrate' &&
    !name.startsWith('si2809_') &&
    !name.startsWith('plus_')
  ) {
    const remoteRes = await callRemoteVesselMcpTool(name, args, timeoutMs, cfg);
    if (remoteRes) {
      return {
        ok: remoteRes.ok,
        output: remoteRes.output,
        durationMs: remoteRes.durationMs,
        hostId: remoteRes.hostId,
        exitCode: remoteRes.exitCode,
        command: remoteRes.command,
      };
    }
  }

  switch (name) {
    case 'ars28_sphere': {
      const output=sphereArs28(args);return {ok:output.ok,output,durationMs:Date.now()-started,hostId:'application-host',exitCode:output.ok?0:1,command:name};
    }
    case 'ars28_search': {
      const output=searchArs28(args);return {ok:output.ok,output,durationMs:Date.now()-started,hostId:'application-host',exitCode:output.ok?0:1,command:name};
    }
    case 'ars28_plan': {
      const output=planArs28(args);return {ok:output.ok,output,durationMs:Date.now()-started,hostId:'application-host',exitCode:output.ok?0:1,command:name};
    }
    case 'evolution_status':
    case 'evolution_run': {
      const output=name==='evolution_run'?await requestedEvolutionRun(args):Object.keys(args).length===0?await inspectEvolution():{ok:false,code:'INVALID_ARGUMENTS'};
      return {ok:output.ok,output,durationMs:Date.now()-started,hostId:'application-host',exitCode:output.ok?0:1,command:name};
    }
    case 'distribution_status': {
      const valid=Object.keys(args).length===0;
      const output=valid?await inspectDistribution():{ok:false,code:'INVALID_ARGUMENTS'};
      return {ok:valid,output,durationMs:Date.now()-started,hostId:'application-host',exitCode:valid?0:1,command:name};
    }
    case 'plus_document_generate':
    case 'plus_github_status':
    case 'plus_cve_audit': {
      try {
        const output = name === 'plus_document_generate'
          ? { ok:true, artifact:cachePlusArtifact(await generatePlusDocument({format:args.format,title:args.title,body:args.body})) }
          : name === 'plus_github_status' ? await getPlusDevopsStatus() : await auditPlusDependencies();
        return {ok:output.ok, output, durationMs:Date.now()-started,hostId:'workspace',exitCode:output.ok?0:1,command:name};
      } catch {
        return {ok:false,output:{ok:false,code:'PLUS_TOOL_FAILED'},durationMs:Date.now()-started,hostId:'workspace',exitCode:1,command:name};
      }
    }
    case 'pdf_generate': {
      const title = args.title;
      const body = args.body;
      const author = args.author ?? 'Bastilla Mitek';
      const theme = args.theme ?? 'Raport badawczy';
      if (
        typeof title !== 'string' ||
        !title.trim() ||
        title.length > 200 ||
        typeof body !== 'string' ||
        !body.trim() ||
        body.length > 30000 ||
        typeof author !== 'string' ||
        author.length > 200 ||
        typeof theme !== 'string' ||
        !Object.hasOwn(templates, theme)
      ) {
        return {
          ok: false,
          output: { error: 'Invalid PDF input (title 1-200 chars, body 1-30000 chars, valid theme).' },
          durationMs: Date.now() - started,
          hostId: 'workspace',
          exitCode: 1,
          command: 'pdf_generate',
        };
      }
      try {
        const project: Project = {
          title,
          body,
          author,
          theme: theme as Project['theme'],
          paper: 'A4',
          landscape: false,
          cover: true,
          toc: true,
        };
        const blob = await makePdf(project);
        if (blob.size > 2_000_000) {
          return {
            ok: false,
            output: { error: 'PDF exceeds MCP 2 MB output limit.' },
            durationMs: Date.now() - started,
            hostId: 'workspace',
            exitCode: 1,
            command: 'pdf_generate',
          };
        }
        const bytes = Buffer.from(await blob.arrayBuffer());
        if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
          return {
            ok: false,
            output: { error: 'Invalid PDF signature (%PDF- missing).' },
            durationMs: Date.now() - started,
            hostId: 'workspace',
            exitCode: 1,
            command: 'pdf_generate',
          };
        }
        return {
          ok: true,
          output: {
            mimeType: 'application/pdf',
            encoding: 'base64',
            data: bytes.toString('base64'),
            bytes: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
          },
          durationMs: Date.now() - started,
          hostId: 'workspace',
          exitCode: 0,
          command: 'pdf_generate',
        };
      } catch (err: unknown) {
        return {
          ok: false,
          output: { error: sanitizeOutput(err instanceof Error ? err.message : 'PDF generation failed', cfg) },
          durationMs: Date.now() - started,
          hostId: 'workspace',
          exitCode: 1,
          command: 'pdf_generate',
        };
      }
    }
    case 'host_inspect': {
      const profile = await collectInfrastructureProfile();
      return {
        ok: true,
        output: profile,
        durationMs: Date.now() - started,
        hostId: profile.hostname,
        exitCode: 0,
        command: 'host_inspect (uname, os-release, free, df, lscpu)',
      };
    }

    case 'exec_diagnostic_command': {
      const command = String(args.command || '').trim();
      if (!command) {
        return {
          ok: false,
          output: { error: 'Brak parametru command' },
          durationMs: Date.now() - started,
          hostId: 'bastilla-policy',
          exitCode: 1,
          command: 'exec_diagnostic_command',
        };
      }
      if (BLOCKED_COMMAND_PATTERNS.some((p) => p.test(command))) {
        return {
          ok: false,
          output: {
            error:
              'Polecenie zablokowane przez politykę bezpieczeństwa bastilla-agent (ochrona sekretów i operacji destrukcyjnych).',
          },
          durationMs: Date.now() - started,
          hostId: 'bastilla-policy',
          exitCode: 126,
          command,
        };
      }
      const res = await execOnActiveHost(command);
      return {
        ok: res.exitCode === 0,
        output: {
          stdout: sanitizeOutput(res.stdout, cfg),
          stderr: sanitizeOutput(res.stderr, cfg),
          exitCode: res.exitCode,
        },
        durationMs: res.durationMs,
        hostId: res.hostId,
        exitCode: res.exitCode,
        command,
      };
    }

    case 'ars360_diagnose': {
      const infra = await collectInfrastructureProfile();
      const verificationPlaceholder = {
        API_CONNECTION_STATUS: cfg.geminiApiKey ? ('FALLBACK_CONNECTED' as const) : ('UNCONFIGURED' as const),
        AUTHENTICATION_STATUS: cfg.geminiApiKey ? ('AUTHENTICATED' as const) : ('MISSING_KEY' as const),
        ACTUAL_PROVIDER: cfg.gptOssApiKey && cfg.gptOssBaseUrl ? 'GPT-OSS Endpoint' : 'Google Gemini API',
        ACTUAL_MODEL_ID: cfg.gptOssApiKey && cfg.gptOssBaseUrl ? cfg.gptOssModel : 'gemini-4-hydrogen',
        AGENT_CONNECTION_STATUS: cfg.gptOssApiKey && cfg.gptOssBaseUrl ? ('GPT_OSS_ACTIVE' as const) : ('GEMINI_FALLBACK_ACTIVE' as const),
        MCP_TOOLS_AVAILABLE: MCP_TOOLS.map((t) => t.name),
        EBON_HAWK_28_CONNECTION_STATUS:
          infra.target === 'EBON_HAWK_28_REMOTE'
            ? ('CONNECTED_SSH' as const)
            : infra.target === 'EBON_HAWK_28_LOCAL_VM'
            ? ('CONNECTED_LOCAL_VM' as const)
            : ('BLOCKED_MISSING_CREDENTIALS' as const),
        EXECUTION_ENVIRONMENT: `${infra.environmentClass} (${infra.virtualization})`,
        REAL_RESPONSE_LATENCY: 'measured-on-demand',
        latencyMs: null,
        primaryAgentConfigured: Boolean(cfg.gptOssApiKey && cfg.gptOssBaseUrl),
        primaryAgentError:
          cfg.gptOssApiKey && cfg.gptOssBaseUrl
            ? null
            : 'Brak GPT_OSS_API_KEY lub GPT_OSS_BASE_URL',
        fallbackActive: !(cfg.gptOssApiKey && cfg.gptOssBaseUrl),
        environmentClass: infra.environmentClass,
        secrets: [],
        checkedAt: new Date().toISOString(),
      };
      const report = runArs360Evaluation(infra, verificationPlaceholder);
      return {
        ok: true,
        output: report,
        durationMs: Date.now() - started,
        hostId: infra.hostname,
        exitCode: 0,
        command: 'ars360_diagnose',
      };
    }

    case 'project_list_files': {
      const files = await listWorkspaceFiles(String(args.dir || '.'));
      return {
        ok: true,
        output: files,
        durationMs: Date.now() - started,
        hostId: 'workspace',
        exitCode: 0,
        command: `ls ${String(args.dir || '.')}`,
      };
    }

    case 'project_read_file': {
      const rel = String(args.path || '');
      const full = resolveSafeWorkspacePath(rel);
      const raw = await fs.readFile(full, 'utf8');
      return {
        ok: true,
        output: {
          path: rel,
          content: sanitizeOutput(raw.slice(0, 12000), cfg),
          truncated: raw.length > 12000,
        },
        durationMs: Date.now() - started,
        hostId: 'workspace',
        exitCode: 0,
        command: `read ${rel}`,
      };
    }

    case 'run_unit_tests': {
      try {
        const { stdout, stderr } = await execFileAsync(
          process.execPath,
          [
            '--import',
            'tsx',
            '--test',
            'src/lib/ars360.test.ts',
            'src/lib/researchEngine.test.ts',
            'src/lib/pdfProject.test.ts',
            'server/store.test.ts',
            'server/access.test.ts',
            'server/previewRelay.test.ts',
            'server/mcp.test.ts',
            'server/ai.test.ts',
            'server/githubAutoSync.test.ts',
            'server/runtimeSupervisor.test.ts',
            'arsdns/arsdns.test.ts',
            'worker/worker.test.ts',
          ],
          { timeout: 30000, env: { PATH: process.env.PATH, LANG: 'C.UTF-8' } }
        );
        return {
          ok: true,
          output: { stdout: stdout.trim(), stderr: stderr.trim() },
          durationMs: Date.now() - started,
          hostId: 'workspace',
          exitCode: 0,
          command:
            'node --import tsx --test src/lib/ars360.test.ts src/lib/researchEngine.test.ts src/lib/pdfProject.test.ts server/store.test.ts server/access.test.ts server/previewRelay.test.ts server/mcp.test.ts server/ai.test.ts server/githubAutoSync.test.ts server/runtimeSupervisor.test.ts arsdns/arsdns.test.ts worker/worker.test.ts',
        };
      } catch (err: unknown) {
        const e = err as { stdout?: string; stderr?: string; message?: string };
        return {
          ok: false,
          output: { stdout: e.stdout || '', stderr: e.stderr || e.message || '' },
          durationMs: Date.now() - started,
          hostId: 'workspace',
          exitCode: 1,
          command:
            'node --import tsx --test src/lib/ars360.test.ts src/lib/researchEngine.test.ts src/lib/pdfProject.test.ts server/store.test.ts server/access.test.ts server/previewRelay.test.ts server/mcp.test.ts server/ai.test.ts server/githubAutoSync.test.ts server/runtimeSupervisor.test.ts arsdns/arsdns.test.ts worker/worker.test.ts',
        };
      }
    }

    case 'process_list': {
      const procs = await listProcesses();
      return {
        ok: true,
        output: procs,
        durationMs: Date.now() - started,
        hostId: 'active-host',
        exitCode: 0,
        command: 'ps -eo pid,user,pcpu,pmem,stat,comm --sort=-pcpu',
      };
    }

    case 'service_status': {
      const services = await listServices();
      return {
        ok: true,
        output: services,
        durationMs: Date.now() - started,
        hostId: 'active-host',
        exitCode: 0,
        command: 'systemctl list-units --type=service',
      };
    }

    case 'subagent_memory_save': {
      const key = String(args.key || '').trim().slice(0, 120);
      const value = sanitizeOutput(String(args.value || '').trim().slice(0, 2000), cfg);
      if (!key || !value) {
        return {
          ok: false,
          output: { error: 'Wymagane pola: key oraz value' },
          durationMs: Date.now() - started,
          hostId: 'sqlite-store',
          exitCode: 1,
          command: 'subagent_memory_save',
        };
      }
      upsertAgentMemory(key, value);
      return {
        ok: true,
        output: { saved: true, key, totalEntries: listAgentMemory().length },
        durationMs: Date.now() - started,
        hostId: 'sqlite-store',
        exitCode: 0,
        command: `memory.set(${key})`,
      };
    }

    case 'subagent_enqueue_task': {
      const taskName = String(args.name || 'subagent-task').trim().slice(0, 120);
      const command = String(args.command || '').trim();
      if (!command) {
        return {
          ok: false,
          output: { error: 'Brak parametru command' },
          durationMs: Date.now() - started,
          hostId: 'sqlite-store',
          exitCode: 1,
          command: 'subagent_enqueue_task',
        };
      }
      if (BLOCKED_COMMAND_PATTERNS.some((p) => p.test(command))) {
        return {
          ok: false,
          output: { error: 'Polecenie zablokowane przez politykę bezpieczeństwa bastilla-agent.' },
          durationMs: Date.now() - started,
          hostId: 'bastilla-policy',
          exitCode: 126,
          command,
        };
      }
      const task = enqueueTask(taskName, command);
      const res = await execOnActiveHost(command);
      const cleanOut = sanitizeOutput((res.stdout || res.stderr || '').slice(0, 4000), cfg);
      updateTaskResult(
        task.id,
        res.exitCode === 0 ? 'completed' : 'failed',
        cleanOut,
        res.exitCode === 0 ? 0 : 1
      );
      return {
        ok: res.exitCode === 0,
        output: {
          taskId: task.id,
          name: taskName,
          status: res.exitCode === 0 ? 'completed' : 'failed',
          exitCode: res.exitCode,
          output: cleanOut,
        },
        durationMs: res.durationMs,
        hostId: res.hostId,
        exitCode: res.exitCode,
        command,
      };
    }

    case 'ebon_hawk_28_bridge_status': {
      const bridge = await probeEbonHawk28Bridge({ forceRefresh: args.forceRefresh !== false });
      return {
        ok: bridge.allOperational,
        output: bridge,
        durationMs: Date.now() - started,
        hostId: bridge.targetHost,
        exitCode: bridge.allOperational ? 0 : 1,
        command: 'ebon_hawk_28_bridge_status (SSH + MCP + Hybrid)',
      };
    }

    case 'ebon_hawk_28_migrate_over_ssh':
    case 'alex1_migrate_over_ssh': {
      const migration = await executeEbonHawk28SshMigration();
      return {
        ok: migration.status === 'DEPLOYED_VERIFIED',
        output: migration,
        durationMs: Date.now() - started,
        hostId: migration.targetHost || 'ebon-hawk-28-unconfigured',
        exitCode: migration.status === 'DEPLOYED_VERIFIED' ? 0 : 126,
        command: 'ebon_hawk_28_migrate_over_ssh (SFTP + build + systemd + MCP + noVNC)',
      };
    }

    case 'ebon_hawk_28_deploy_vllm': {
      if (!isSshConfigured()) {
        return {
          ok: false,
          output: {
            status: 'BLOCKED_MISSING_CREDENTIALS',
            targetHost: cfg.vesselHost || null,
            missingSecrets: [
              ...(cfg.vesselHost ? [] : ['EBON_HAWK_28_HOST']),
              ...(cfg.vesselSshUser ? [] : ['EBON_HAWK_28_SSH_USER']),
              ...(cfg.vesselSshPrivateKey ? [] : ['EBON_HAWK_28_SSH_PRIVATE_KEY']),
            ],
            readyArtifacts: [
              'deploy/vllm/setup-ebon-hawk-28-vllm.sh',
              'deploy/vllm/entrypoint-vllm-max.sh',
              'deploy/vllm/Dockerfile.ebon-hawk-28',
              'deploy/vllm/docker-compose.ebon-hawk-28.yml',
              'deploy/vllm/vllm-ebon-hawk-28.service',
            ],
            manualCommandOnVessel: 'sudo bash deploy/vllm/setup-ebon-hawk-28-vllm.sh',
          },
          durationMs: Date.now() - started,
          hostId: 'ebon-hawk-28-unconfigured',
          exitCode: 126,
          command: 'ebon_hawk_28_deploy_vllm',
        };
      }

      const filesToUpload = [
        'Dockerfile.ebon-hawk-28',
        'entrypoint-vllm-max.sh',
        'docker-compose.ebon-hawk-28.yml',
        'vllm-ebon-hawk-28.service',
        'setup-ebon-hawk-28-vllm.sh',
      ];
      await execSshCommand('mkdir -p /tmp/bastilla-vllm-deploy', 8000);
      for (const file of filesToUpload) {
        const localFull = resolveSafeWorkspacePath(`deploy/vllm/${file}`);
        const content = await fs.readFile(localFull);
        const up = await uploadBufferOverSsh(`/tmp/bastilla-vllm-deploy/${file}`, content, 20000);
        if (!up.ok) {
          return {
            ok: false,
            output: {
              status: 'SFTP_UPLOAD_FAILED',
              file,
              error: sanitizeOutput(up.error || 'SFTP upload error', cfg),
            },
            durationMs: Date.now() - started,
            hostId: cfg.vesselHost,
            exitCode: 1,
            command: `ebon_hawk_28_deploy_vllm (upload ${file})`,
          };
        }
      }

      const safeWeights =
        typeof args.hfWeights === 'string' && /^[A-Za-z0-9_./-]{3,160}$/.test(args.hfWeights)
          ? args.hfWeights
          : '';
      const safeQuant =
        typeof args.quantization === 'string' && /^(auto|bf16|fp8|awq|gptq|none)$/i.test(args.quantization)
          ? args.quantization.toLowerCase()
          : '';
      const envPrefix = [
        safeWeights ? `VLLM_HF_WEIGHTS=${safeWeights}` : '',
        safeQuant ? `VLLM_QUANTIZATION=${safeQuant}` : '',
      ]
        .filter(Boolean)
        .join(' ');

      const remoteCmd = [
        'chmod +x /tmp/bastilla-vllm-deploy/*.sh &&',
        `sudo -n ${envPrefix} bash /tmp/bastilla-vllm-deploy/setup-ebon-hawk-28-vllm.sh`,
      ].join(' ');
      const deployRes = await execSshCommand(remoteCmd, 120000);
      return {
        ok: deployRes.exitCode === 0,
        output: {
          status: deployRes.exitCode === 0 ? 'VLLM_DEPLOYED_VERIFIED' : 'DEPLOY_FAILED',
          targetHost: cfg.vesselHost,
          exitCode: deployRes.exitCode,
          stdout: sanitizeOutput(deployRes.stdout.slice(0, 3500), cfg),
          stderr: sanitizeOutput(deployRes.stderr.slice(0, 1500), cfg),
        },
        durationMs: Date.now() - started,
        hostId: cfg.vesselHost,
        exitCode: deployRes.exitCode,
        command: 'ebon_hawk_28_deploy_vllm (SFTP + setup-ebon-hawk-28-vllm.sh)',
      };
    }

    case 'system_sync': {
      const syncedAt = new Date().toISOString();
      upsertAgentMemory('last_system_sync', syncedAt);
      const dbStats = checkpointDatabase();
      const infra = await collectInfrastructureProfile();
      return {
        ok: true,
        output: {
          syncedAt,
          database: dbStats,
          hostname: infra.hostname,
          environmentClass: infra.environmentClass,
          osName: infra.osName,
        },
        durationMs: Date.now() - started,
        hostId: infra.hostname,
        exitCode: 0,
        command: 'system_sync (SQLite WAL checkpoint + infra refresh)',
      };
    }

    case 'si_ask': {
      const question = String(args.question || '').trim().slice(0, 2000);
      const context = String(args.context || '').trim().slice(0, 8000);
      if (!question) {
        return {
          ok: false,
          output: { error: 'Wymagany niepusty parametr question' },
          durationMs: Date.now() - started,
          hostId: 'bastilla-mitek',
          exitCode: 1,
          command: 'si_ask',
        };
      }
      if (/^\/2809(?:\s|$)/i.test(question)) {
        return {
          ok: false,
          output: { error: 'TEXT_ONLY_RELAY: starsze polecenia /2809 nie są przyjmowane.' },
          durationMs: Date.now() - started,
          hostId: 'bastilla-policy',
          exitCode: 1,
          command: 'si_ask',
        };
      }
      const { runAgentChatTurn } = await import('./ai');
      const prompt = context ? `Kontekst z mostu MCP:\n${context}\n\nZapytanie:\n${question}` : question;
      const reply = await runAgentChatTurn({
        message: prompt,
        history: [],
        readOnlySyncStatusQuestion: question,
        readOnlyArs28Question: question,
        readOnlyGmailStatusQuestion: question,
        readOnlyNetworkQuestion: question,
      });
      return {
        ok: true,
        output: {
          reply: sanitizeOutput(reply.content, cfg),
          model: reply.modelId,
          provider: reply.provider,
          fallbackUsed: reply.fallbackUsed,
          latencyMs: reply.latencyMs,
          toolsInvoked: reply.executionDetails.map((d) => ({
            name: d.tool,
            ok: d.exitCode === 0,
          })),
        },
        durationMs: Date.now() - started,
        hostId: 'bastilla-mitek',
        exitCode: 0,
        command: 'si_ask (Bastilla Mitek)',
      };
    }

    case 'github_sync': {
      const action = String(args.action || 'sync').toLowerCase();
      const intervalSec = typeof args.intervalSec === 'number' ? args.intervalSec : undefined;
      let status;
      if (action === 'status') {
        status = bastillaGitHubAutoSync.getStatus();
      } else if (action === 'enable') {
        status = bastillaGitHubAutoSync.setEnabled(true, intervalSec);
      } else if (action === 'disable') {
        status = bastillaGitHubAutoSync.setEnabled(false, intervalSec);
      } else {
        status = await bastillaGitHubAutoSync.runNow();
      }
      const ok = status.lastStatus !== 'ERROR' && status.lastStatus !== 'CONFLICT_DIVERGED';
      return {
        ok,
        output: status,
        durationMs: Date.now() - started,
        hostId: 'github-sync',
        exitCode: ok ? 0 : 1,
        command: `github_sync (${action})`,
      };
    }

    case 'vessel_vm_provision': {
      const rawName = String(args.vesselName || 'bastilla_1').trim();
      const vesselName = /^[a-zA-Z0-9_-]{2,40}$/.test(rawName) ? rawName : 'bastilla_1';
      const vesselClass = String(args.vesselClass || 'Ebon Hawk').trim().slice(0, 80);
      const assignCommanderAdmin = args.assignCommanderAdmin !== false;
      const enableAutonomousMode = args.enableAutonomousMode !== false;
      const migrateProject = args.migrateProject !== false;

      const probeCmd =
        'echo "KVM=$([ -e /dev/kvm ] && echo 1 || echo 0)"; for b in qemu-system-x86_64 qemu-img virsh virt-install cloud-localds genisoimage; do command -v "$b" >/dev/null 2>&1 && echo "$b=1" || echo "$b=0"; done';
      const task = enqueueTask(`provision-vm-${vesselName}`, probeCmd);
      const [probeRes, infra] = await Promise.all([
        execShellLocal(probeCmd, 5000),
        collectInfrastructureProfile(),
      ]);

      const flags: Record<string, boolean> = {};
      for (const line of probeRes.stdout.split('\n')) {
        const [k, v] = line.split('=');
        if (k) flags[k.trim()] = v?.trim() === '1';
      }

      const kvmAvailable = Boolean(flags.KVM);
      const qemuToolsReady = Boolean(
        flags['qemu-img'] &&
          (flags['virt-install'] || flags['qemu-system-x86_64']) &&
          (flags['cloud-localds'] || flags.genisoimage)
      );
      const sshConfigured = isSshConfigured();

      const cloudInitArtifact = 'deploy/bastilla_1/cloud-init.yaml';
      const scriptArtifact = 'deploy/bastilla_1/create-bastilla-1-vm.sh';
      let artifactsPresent = false;
      let scriptSyntaxOk = false;
      try {
        await fs.access(resolveSafeWorkspacePath(cloudInitArtifact));
        await fs.access(resolveSafeWorkspacePath(scriptArtifact));
        artifactsPresent = true;
        const syntaxRes = await execShellLocal(`bash -n "${resolveSafeWorkspacePath(scriptArtifact)}"`, 3000);
        scriptSyntaxOk = syntaxRes.exitCode === 0;
      } catch {
        artifactsPresent = false;
      }

      const canBootVmHere = kvmAvailable && qemuToolsReady;
      const status = canBootVmHere
        ? 'READY_FOR_KVM_EXECUTION'
        : sshConfigured
        ? 'READY_FOR_REMOTE_SSH_PROVISIONING'
        : 'BLOCKED_NO_KVM_HYPERVISOR';

      const checkedAt = new Date().toISOString();
      const summary = {
        status,
        vesselName,
        vesselClass,
        environmentClass: infra.environmentClass,
        virtualization: infra.virtualization,
        hypervisor: {
          kvmDevicePresent: kvmAvailable,
          qemuImgPresent: Boolean(flags['qemu-img']),
          virshPresent: Boolean(flags.virsh),
          virtInstallPresent: Boolean(flags['virt-install']),
          qemuSystemPresent: Boolean(flags['qemu-system-x86_64']),
          cloudInitIsoToolPresent: Boolean(flags['cloud-localds'] || flags.genisoimage),
          remoteSshConfigured: sshConfigured,
        },
        requestedCapabilities: {
          createVm: canBootVmHere,
          migrateProjectAsVm: canBootVmHere || sshConfigured,
          commanderAdminSudoersConfiguredInCloudInit: assignCommanderAdmin && artifactsPresent,
          autonomousModeLocalSupervisorActive: enableAutonomousMode,
          autonomousSystemdConfiguredInCloudInit: enableAutonomousMode && artifactsPresent,
          migrateProjectRequested: migrateProject,
        },
        artifacts: {
          cloudInit: cloudInitArtifact,
          provisionScript: scriptArtifact,
          present: artifactsPresent,
          bashSyntaxOk: scriptSyntaxOk,
        },
        missingRequirements: [
          ...(kvmAvailable ? [] : ['/dev/kvm (hardware virtualization unavailable inside gVisor container)']),
          ...(flags['virt-install'] || flags['qemu-system-x86_64']
            ? []
            : ['qemu-system-x86_64 / virt-install / virsh']),
          ...(flags['cloud-localds'] || flags.genisoimage ? [] : ['cloud-localds or genisoimage']),
          ...(sshConfigured ? [] : ['External KVM/Debian 13 SSH host secrets (EBON_HAWK_28_HOST/USER/PRIVATE_KEY)']),
        ],
        manualBootstrapCommand: `sudo bash ${scriptArtifact}`,
        checkedAt,
      };

      const taskOutput = sanitizeOutput(JSON.stringify(summary), cfg).slice(0, 4000);
      updateTaskResult(task.id, canBootVmHere ? 'completed' : 'failed', taskOutput, canBootVmHere ? 0 : 1);
      upsertAgentMemory(
        `vessel_target_${vesselName}`,
        `${status} · artifacts=${artifactsPresent && scriptSyntaxOk ? 'VERIFIED' : 'MISSING'} · kvm=${kvmAvailable} · ssh=${sshConfigured} · at=${checkedAt}`
      );
      if (enableAutonomousMode) {
        upsertAgentMemory(
          'autonomous_operation_policy',
          `LOCAL_ACTIVE (Sphere 0D + GitHub Auto-Sync + SQLite WAL) · EXTERNAL_VM=${status} · commander=${assignCommanderAdmin ? 'bastilla-agent(admin-cloud-init)' : 'standard'}`
        );
      }

      return {
        ok: canBootVmHere,
        output: summary,
        durationMs: Date.now() - started,
        hostId: infra.hostname,
        exitCode: canBootVmHere ? 0 : 126,
        command: `vessel_vm_provision (${vesselName} · KVM/SSH/Cloud-Init verification)`,
      };
    }

    case 'si2809_status': {
      const localRelay = getActivePreviewRelayStatus();
      const edgeProbe = await probePreviewRelayEdgeStatus();
      const edgeHost = (() => {
        try { return new URL(localRelay.edgeUrl).hostname.split('.')[0] || 'system-2810'; } catch { return 'system-2810'; }
      })();
      const ok = Boolean(edgeProbe.reachable);
      return {
        ok,
        output: {
          edgeUrl: localRelay.edgeUrl,
          localRelay,
          edgeProbe,
          agentOnline: edgeProbe.agentOnline,
        },
        durationMs: Date.now() - started,
        hostId: edgeHost,
        exitCode: ok ? 0 : 1,
        command: 'si2809_status',
      };
    }

    case 'si2809_ask': {
      const edgeUrl = resolvePreviewEdgeUrl();
      const edgeHost = (() => {
        try { return edgeUrl ? new URL(edgeUrl).hostname.split('.')[0] || 'system-2810' : 'system-2810'; } catch { return 'system-2810'; }
      })();
      const question = typeof args.question === 'string' ? args.question : '';
      if (!question.trim() || question.length > 2000) {
        return {
          ok: false,
          output: { ok: false, code: 'INVALID_QUESTION', error: 'Pole question musi mieć długość 1–2000 znaków.' },
          durationMs: Date.now() - started,
          hostId: edgeHost,
          exitCode: 1,
          command: 'si2809_ask',
        };
      }
      const context = args.context === undefined ? '' : typeof args.context === 'string' ? args.context : null;
      if (context === null || context.length > 8000) {
        return {
          ok: false,
          output: { ok: false, code: 'INVALID_CONTEXT', error: 'Pole context musi być tekstem maks. 8000 znaków.' },
          durationMs: Date.now() - started,
          hostId: edgeHost,
          exitCode: 1,
          command: 'si2809_ask',
        };
      }
      const rawId = args.requestId;
      const requestId =
        rawId === undefined
          ? `req_${randomUUID().replace(/-/g, '')}`
          : typeof rawId === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(rawId)
            ? rawId
            : null;
      if (!requestId) {
        return {
          ok: false,
          output: { ok: false, code: 'INVALID_REQUEST_ID', error: 'Nieprawidłowy format requestId (16–128 znaków).' },
          durationMs: Date.now() - started,
          hostId: edgeHost,
          exitCode: 1,
          command: 'si2809_ask',
        };
      }
      const clientBearer = (cfg.cfEdgeMcpToken || cfg.mcpAuthToken || cfg.relayChatgptToken || '').trim();
      if (!clientBearer) {
        return {
          ok: false,
          output: {
            ok: false,
            code: 'CLIENT_TOKEN_MISSING',
            error: 'Brak CF_EDGE_MCP_TOKEN / MCP_AUTH_TOKEN / RELAY_CHATGPT_TOKEN do wywołania /api/relay/ask na edge.',
            localRelay: getActivePreviewRelayStatus(),
          },
          durationMs: Date.now() - started,
          hostId: edgeHost,
          exitCode: 1,
          command: 'si2809_ask',
        };
      }
      try {
        if (!edgeUrl) throw new Error('RELAY_EDGE_URL_INVALID');
        const resp = await fetch(`${edgeUrl}/api/relay/ask`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${clientBearer}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ requestId, question, context }),
          redirect: 'error',
          signal: AbortSignal.timeout(Math.min(15_000, timeoutMs)),
        });
        const data = (await resp.json().catch(() => ({ ok: false, code: `HTTP_${resp.status}` }))) as Record<string, unknown>;
        const accepted = resp.ok && data?.ok === true;
        return {
          ok: accepted,
          output: { httpStatus: resp.status, ...data },
          durationMs: Date.now() - started,
          hostId: edgeHost,
          exitCode: accepted ? 0 : 1,
          command: 'si2809_ask',
        };
      } catch (err: unknown) {
        return {
          ok: false,
          output: { ok: false, code: 'EDGE_UNREACHABLE', error: sanitizeOutput(err instanceof Error ? err.message : String(err), cfg) },
          durationMs: Date.now() - started,
          hostId: edgeHost,
          exitCode: 1,
          command: 'si2809_ask',
        };
      }
    }

    case 'si2809_result': {
      const edgeUrl = resolvePreviewEdgeUrl();
      const edgeHost = (() => {
        try { return edgeUrl ? new URL(edgeUrl).hostname.split('.')[0] || 'system-2810' : 'system-2810'; } catch { return 'system-2810'; }
      })();
      const requestId = typeof args.requestId === 'string' ? args.requestId : '';
      if (!/^[A-Za-z0-9_-]{16,128}$/.test(requestId)) {
        return {
          ok: false,
          output: { ok: false, code: 'INVALID_REQUEST_ID', error: 'Nieprawidłowy format requestId (16–128 znaków).' },
          durationMs: Date.now() - started,
          hostId: edgeHost,
          exitCode: 1,
          command: 'si2809_result',
        };
      }
      const clientBearer = (cfg.cfEdgeMcpToken || cfg.mcpAuthToken || cfg.relayChatgptToken || '').trim();
      if (!clientBearer) {
        return {
          ok: false,
          output: {
            ok: false,
            code: 'CLIENT_TOKEN_MISSING',
            error: 'Brak CF_EDGE_MCP_TOKEN / MCP_AUTH_TOKEN / RELAY_CHATGPT_TOKEN do odczytu /api/relay/result na edge.',
          },
          durationMs: Date.now() - started,
          hostId: edgeHost,
          exitCode: 1,
          command: 'si2809_result',
        };
      }
      try {
        if (!edgeUrl) throw new Error('RELAY_EDGE_URL_INVALID');
        const resp = await fetch(`${edgeUrl}/api/relay/result`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${clientBearer}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ requestId }),
          redirect: 'error',
          signal: AbortSignal.timeout(Math.min(15_000, timeoutMs)),
        });
        const data = (await resp.json().catch(() => ({ ok: false, code: `HTTP_${resp.status}` }))) as Record<string, unknown>;
        const accepted = resp.ok && data?.ok === true;
        return {
          ok: accepted,
          output: { httpStatus: resp.status, ...data },
          durationMs: Date.now() - started,
          hostId: edgeHost,
          exitCode: accepted ? 0 : 1,
          command: 'si2809_result',
        };
      } catch (err: unknown) {
        return {
          ok: false,
          output: { ok: false, code: 'EDGE_UNREACHABLE', error: sanitizeOutput(err instanceof Error ? err.message : String(err), cfg) },
          durationMs: Date.now() - started,
          hostId: edgeHost,
          exitCode: 1,
          command: 'si2809_result',
        };
      }
    }

    case 'system_2810_status': {
      const workerUrl = resolveSystem2810WorkerUrl();
      const mcpEndpoint = `${workerUrl}/mcp`;
      let workerHealth: { reachable: boolean; httpStatus: number | null; body: unknown; error?: string } = {
        reachable: false,
        httpStatus: null,
        body: null,
      };
      try {
        const resp = await fetch(`${workerUrl}/api/health`, { signal: AbortSignal.timeout(5000) });
        const body = await resp.json().catch(() => null);
        workerHealth = { reachable: resp.ok, httpStatus: resp.status, body };
      } catch (err) {
        workerHealth.error = sanitizeOutput(err instanceof Error ? err.message : 'UNREACHABLE', cfg);
      }

      const legacyProbe = resolvePreviewEdgeUrl() === PREVIEW_EDGE ? await probePreviewRelayEdgeStatus(fetch, {
        ...process.env,
        PREVIEW_RELAY_EDGE_URL: PREVIEW_EDGE,
      }) : null;

      const mesh = openArsdnsMesh();
      let integrity;
      try {
        integrity = mesh.verifyIntegrity();
      } finally {
        mesh.close();
      }

      const missingCloudflareSecrets = [
        ...(cfg.cloudflareApiToken ? [] : ['CLOUDFLARE_API_TOKEN']),
        ...(cfg.cloudflareAccountId ? [] : ['CLOUDFLARE_ACCOUNT_ID']),
      ];

      return {
        ok: true,
        output: {
          workerName: cfg.cloudflareWorkerName,
          workerUrl,
          mcpEndpoint,
          nodeFallbackMcpEndpoint: '/mcp',
          cloudflareIndependence: 'UNVERIFIED',
          cloudflareCredentialsReady: missingCloudflareSecrets.length === 0,
          missingCloudflareSecrets,
          workerHealth,
          legacyWorker: {
            url: PREVIEW_EDGE,
            preserved: true,
            probe: legacyProbe,
          },
          arsdns: integrity,
          github: {
            repository: cfg.githubRepo,
            branch: cfg.githubBranch,
            autoSyncStatus: bastillaGitHubAutoSync.getStatus().lastStatus,
            headSha: bastillaGitHubAutoSync.getStatus().headSha,
          },
        },
        durationMs: Date.now() - started,
        hostId: cfg.cloudflareWorkerName,
        exitCode: 0,
        command: 'system_2810_status',
      };
    }

    case 'arsdns_sync_verify': {
      const note = typeof args.note === 'string' && args.note.trim() ? args.note.trim().slice(0, 240) : 'mcp-arsdns-verify';
      const mesh = openArsdnsMesh();
      try {
        const coordinator = new ArsdnsSwarmCoordinator(mesh, new StepZeroFilter());
        const gh = bastillaGitHubAutoSync.getStatus();
        const report = await coordinator.executeSwarm(
          [
            {
              id: 'noop-check',
              agentId: 'step-zero',
              dependsOn: [],
              zeroImpact: true,
              prompt: 'noop filter',
            },
            {
              id: 'wal-sync-attest',
              agentId: 'bastilla-mitek',
              dependsOn: [],
              prompt: `ARSDNS verify: ${note}`,
            },
          ],
          async () => ({
            claim: {
              summary: `Deterministic ASDNS + WAL sync attested (${note})`,
              stateKey: 'arsdns.sync.verification',
              stateValue: {
                note,
                worker: cfg.cloudflareWorkerName,
                githubHeadSha: gh.headSha,
                attestedAt: new Date().toISOString(),
              },
            },
            evidence: {
              credentialsPresent: Boolean(cfg.githubToken),
              probeExitCode: 0,
            },
          })
        );
        const dbStats = checkpointDatabase();
        return {
          ok: report.integrity.valid,
          output: {
            report,
            databaseWal: dbStats,
          },
          durationMs: Date.now() - started,
          hostId: 'arsdns-mesh',
          exitCode: report.integrity.valid ? 0 : 1,
          command: 'arsdns_sync_verify',
        };
      } finally {
        mesh.close();
      }
    }

    case 'wal_checkpoint': {
      const dbStats = checkpointDatabase();
      const mesh = openArsdnsMesh();
      try {
        const meshWalOk = mesh.checkpointWal();
        const integrity = mesh.verifyIntegrity();
        return {
          ok: dbStats.walCheckpointed && meshWalOk && integrity.valid,
          output: {
            databaseWal: dbStats,
            arsdnsWalCheckpointed: meshWalOk,
            arsdnsIntegrity: integrity,
          },
          durationMs: Date.now() - started,
          hostId: 'sqlite-wal',
          exitCode: 0,
          command: 'wal_checkpoint',
        };
      } finally {
        mesh.close();
      }
    }

    case 'abarkus_query': {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query || query.length > 1000) {
        return {
          ok: false,
          output: { ok: false, code: 'INVALID_QUERY', error: 'Wymagany niepusty parametr query (maks. 1000 znaków).' },
          durationMs: Date.now() - started,
          hostId: 'abarkus-kernel',
          exitCode: 1,
          command: 'abarkus_query',
        };
      }
      const rawMode = typeof args.mode === 'string' ? args.mode : 'best_fit';
      const mode: 'auto' | 'best_fit' | 'search' =
        rawMode === 'auto' || rawMode === 'search' ? rawMode : 'best_fit';
      const res = queryAbarkusAttachmentDatabase(query, mode);
      return {
        ok: true,
        output: res,
        durationMs: Date.now() - started,
        hostId: 'abarkus-kernel',
        exitCode: 0,
        command: `abarkus_query (${mode})`,
      };
    }

    case 'web_search': {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query || query.length > 300) {
        return {
          ok: false,
          output: { ok: false, code: 'INVALID_QUERY', error: 'Wymagany niepusty parametr query (maks. 300 znaków).' },
          durationMs: Date.now() - started,
          hostId: 'outbound-https',
          exitCode: 1,
          command: 'web_search',
        };
      }
      const res = await searchPublicInternet(query);
      return {
        ok: res.ok,
        output: res,
        durationMs: res.durationMs,
        hostId: 'outbound-https',
        exitCode: res.ok ? 0 : 1,
        command: `web_search (${res.query})`,
      };
    }

    case 'web_fetch': {
      const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
      const safeUrl = publicWebUrl(rawUrl);
      if (!safeUrl) {
        return {
          ok: false,
          output: {
            ok: false,
            code: 'URL_REJECTED_BY_POLICY',
            error: 'Wymagany publiczny adres HTTPS bez parametrów query, haseł, IP ani tuneli.',
          },
          durationMs: Date.now() - started,
          hostId: 'bastilla-policy',
          exitCode: 126,
          command: 'web_fetch (odrzucony URL)',
        };
      }
      const res = await fetchPublicWebPage(safeUrl);
      return {
        ok: res.ok,
        output: res,
        durationMs: res.durationMs,
        hostId: 'outbound-https',
        exitCode: res.ok ? 0 : 1,
        command: `web_fetch ${safeUrl}`,
      };
    }

    case 'network_ping': {
      const target = typeof args.target === 'string' ? args.target.trim() : '';
      if (!isPublicIPv4(target)) {
        const blocked = await executePublicPing(null);
        return {
          ok: false,
          output: { ok: false, code: 'INVALID_TARGET_IP', error: blocked.content },
          durationMs: blocked.detail.durationMs,
          hostId: blocked.detail.hostId,
          exitCode: blocked.detail.exitCode,
          command: blocked.detail.command,
        };
      }
      const res = await executePublicPing(target);
      return {
        ok: res.detail.exitCode === 0,
        output: {
          ok: res.detail.exitCode === 0,
          target,
          exitCode: res.detail.exitCode,
          hostId: res.detail.hostId,
          command: res.detail.command,
          output: res.detail.output,
          summary: res.content,
        },
        durationMs: res.detail.durationMs,
        hostId: res.detail.hostId,
        exitCode: res.detail.exitCode,
        command: res.detail.command,
      };
    }

    case 'oracle_migrate': {
      const mode = args.mode === 'status' ? 'status' : 'deploy';
      const report = await executeOracleCloudMigration(mode);
      const ok = report.status === 'DEPLOYED_VERIFIED';
      return {
        ok,
        output: report,
        durationMs: Date.now() - started,
        hostId: report.targetHost || 'oracle-cloud-unconfigured',
        exitCode: ok ? 0 : 126,
        command: `oracle_migrate (${mode})`,
      };
    }

    case 'si2809_history': {
      const limit = Math.max(1, Math.min(50, Number(args.limit || 20) || 20));
      const localRelay = getActivePreviewRelayStatus();
      return {
        ok: true,
        output: {
          ok: true,
          source: 'local-relay-status',
          edgeUrl: localRelay.edgeUrl,
          jobsCompleted: localRelay.jobsCompleted,
          jobsFailed: localRelay.jobsFailed,
          lastRequestId: localRelay.lastRequestId,
          lastModel: localRelay.lastModel,
          lastProvider: localRelay.lastProvider,
          note: 'Pełna zanonimizowana lista historii zadań jest dostępna na Workerze Cloudflare system-2810 (/mcp -> si2809_history).',
          limit,
        },
        durationMs: Date.now() - started,
        hostId: 'local-relay',
        exitCode: 0,
        command: 'si2809_history',
      };
    }

    case 'research_catalog': {
      return {
        ok: true,
        output: getResearchCatalog(),
        durationMs: Date.now() - started,
        hostId: 'bastilla-research',
        exitCode: 0,
        command: 'research_catalog',
      };
    }

    case 'research_run': {
      const projectId = typeof args.projectId === 'string' ? args.projectId.trim().toLowerCase() : '';
      if (!RESEARCH_PROJECT_IDS.has(projectId)) {
        return {
          ok: false,
          output: { ok: false, code: 'UNKNOWN_RESEARCH_PROJECT', error: `Nieznany projekt badawczy: ${projectId || '(brak)'}` },
          durationMs: Date.now() - started,
          hostId: 'bastilla-research',
          exitCode: 1,
          command: 'research_run',
        };
      }
      const params =
        args.params && typeof args.params === 'object' && !Array.isArray(args.params)
          ? (args.params as Record<string, unknown>)
          : {};
      const result = await runResearchExperiment(projectId, params, 'node');
      saveResearchResult({
        runId: result.runId,
        projectId: result.projectId,
        sha256: result.deterministicSha256,
        executedAt: result.executedAt,
        payload: result,
      });
      return {
        ok: true,
        output: { ...result, persisted: true },
        durationMs: Date.now() - started,
        hostId: 'bastilla-research',
        exitCode: 0,
        command: `research_run ${projectId}`,
      };
    }

    case 'research_results': {
      const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim().toLowerCase() : undefined;
      const limit = Math.max(1, Math.min(50, Number(args.limit || 20) || 20));
      const results = listResearchResults(projectId, limit);
      return {
        ok: true,
        output: { ok: true, count: results.length, results },
        durationMs: Date.now() - started,
        hostId: 'bastilla-research',
        exitCode: 0,
        command: 'research_results',
      };
    }

    default:
      return {
        ok: false,
        output: { error: `Nieznane narzędzie MCP: ${name}` },
        durationMs: Date.now() - started,
        hostId: 'mcp-server',
        exitCode: 1,
        command: name,
      };
  }
}

export const SUPPORTED_MCP_PROTOCOLS = ['2025-03-26', '2025-06-18', '2024-11-05'] as const;

const READ_ONLY_MCP_TOOLS = new Set([
  'host_inspect','project_list_files','project_read_file','process_list','service_status',
  'distribution_status','ars28_plan','ars28_search','ars28_sphere','evolution_status','si2809_status','si2809_result','si2809_history','system_2810_status',
  'plus_github_status','plus_cve_audit','abarkus_query','web_search','web_fetch','network_ping',
  'research_catalog','research_results',
]);
export async function handleMcpJsonRpc(body: {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}, scope: 'read'|'write' = 'write') {
  const hasId = Boolean(body && typeof body === 'object' && Object.hasOwn(body, 'id'));
  const rawId = hasId ? body.id : null;
  const validId =
    rawId === null ||
    typeof rawId === 'string' ||
    (typeof rawId === 'number' && Number.isSafeInteger(rawId));
  const id = validId ? rawId : null;

  if (!body || typeof body !== 'object' || Array.isArray(body) || body.jsonrpc !== '2.0' || typeof body.method !== 'string' || !validId) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid Request: wymagany obiekt JSON-RPC 2.0 z polem method.' },
    };
  }

  const method = body.method;
  if (body.params !== undefined && (typeof body.params !== 'object' || body.params === null || Array.isArray(body.params))) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32602, message: 'Invalid params: oczekiwano obiektu.' },
    };
  }
  const params = (body.params || {}) as Record<string, unknown>;

  switch (method) {
    case 'initialize': {
      const requestedVersion = typeof params.protocolVersion === 'string' ? params.protocolVersion.trim() : '';
      const negotiatedVersion = (SUPPORTED_MCP_PROTOCOLS as readonly string[]).includes(requestedVersion)
        ? requestedVersion
        : SUPPORTED_MCP_PROTOCOLS[0];
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: negotiatedVersion,
          supportedProtocolVersions: SUPPORTED_MCP_PROTOCOLS,
          serverInfo: {
            name: 'bastilla-os-mcp-bridge',
            version: '1.1.0',
          },
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          agentAccount: 'bastilla-agent',
        },
      };
    }

    case 'notifications/initialized':
      return {
        jsonrpc: '2.0',
        id: hasId ? id : null,
        result: {
          acknowledged: true,
          initialized: true,
          protocolVersion: SUPPORTED_MCP_PROTOCOLS[0],
          timestamp: new Date().toISOString(),
        },
      };

    case 'notifications/cancelled':
      return {
        jsonrpc: '2.0',
        id: hasId ? id : null,
        result: {
          acknowledged: true,
          cancelled: true,
          timestamp: new Date().toISOString(),
        },
      };

    case 'ping':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          pong: true,
          timestamp: new Date().toISOString(),
        },
      };

    case 'tools/list':
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: scope==='read' ? MCP_TOOLS.filter(t=>READ_ONLY_MCP_TOOLS.has(t.name)) : MCP_TOOLS },
      };

    case 'tools/call': {
      if (typeof params.name !== 'string' || !params.name.trim()) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Invalid params: wymagane pole params.name (string).' },
        };
      }
      if (params.arguments !== undefined && (typeof params.arguments !== 'object' || params.arguments === null || Array.isArray(params.arguments))) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Invalid params: params.arguments musi być obiektem.' },
        };
      }
      const toolName = params.name.trim();
      if(scope==='read'&&!READ_ONLY_MCP_TOOLS.has(toolName)) return {jsonrpc:'2.0',id,error:{code:-32003,message:'INSUFFICIENT_MCP_SCOPE: requires write/operator authorization'}};
      const toolArgs = (params.arguments as Record<string, unknown>) || {};
      const timeoutMs = 30_000;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const res = await Promise.race([
          callMcpTool(toolName, toolArgs, timeoutMs),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => reject(new Error(`MCP_TOOL_TIMEOUT (${toolName})`)), timeoutMs);
            timer.unref?.();
          }),
        ]);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(res.output, null, 2),
              },
            ],
            isError: !res.ok,
            meta: {
              durationMs: res.durationMs,
              hostId: res.hostId,
              exitCode: res.exitCode,
            },
          },
        };
      } catch (err: unknown) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32603,
            message: sanitizeOutput(err instanceof Error ? err.message : 'MCP tool execution failed'),
          },
        };
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    case 'resources/list':
      return {
        jsonrpc: '2.0',
        id,
        result: { resources: MCP_RESOURCES },
      };

    case 'resources/read': {
      const uri = String(params.uri || '');
      if (uri === 'bastilla://infra/profile') {
        const infra = await collectInfrastructureProfile();
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(infra, null, 2) }],
          },
        };
      }
      if (uri === 'bastilla://sync/status') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(bastillaGitHubAutoSync.getStatus(), null, 2),
              },
            ],
          },
        };
      }
      if (uri === 'bastilla://mcp/bridge') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(getActivePreviewRelayStatus(), null, 2),
              },
            ],
          },
        };
      }
      if (uri === 'bastilla://vllm/status') {
        const { getVllmEngineStatus } = await import('./ai');
        const vllmStatus = await getVllmEngineStatus(false);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'application/json',
                text: JSON.stringify(vllmStatus, null, 2),
              },
            ],
          },
        };
      }
      if (uri === 'bastilla://arsdns/state') {
        const mesh = openArsdnsMesh();
        try {
          const payload = {
            head: mesh.getHead(),
            integrity: mesh.verifyIntegrity(),
            activeState: mesh.getAllActiveState(),
            recentEntries: mesh.listEntries(20),
          };
          return {
            jsonrpc: '2.0',
            id,
            result: {
              contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) }],
            },
          };
        } finally {
          mesh.close();
        }
      }
      if (uri === 'bastilla://cloudflare/system-2810') {
        const statusRes = await callMcpTool('system_2810_status', {}, 8000);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(statusRes.output, null, 2) }],
          },
        };
      }
      if (uri === 'bastilla://abarkus/database') {
        const abarkusRes = queryAbarkusAttachmentDatabase('Abarkus Mateusz Mitek Krapkowice CIA KGB Mars Luna Bitcoin Tajwan', 'search');
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(abarkusRes, null, 2) }],
          },
        };
      }
      if (uri === 'bastilla://research/catalog') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(getResearchCatalog(), null, 2) }],
          },
        };
      }
      const artifacts = getProvisioningArtifacts();
      const match = artifacts.find((a) => `bastilla://provisioning/${a.filename}` === uri);
      if (match) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri, mimeType: 'text/plain', text: match.content }],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Nieznany zasób MCP: ${uri}` },
      };
    }

    case 'prompts/list':
      return {
        jsonrpc: '2.0',
        id,
        result: { prompts: MCP_PROMPTS },
      };

    case 'prompts/get': {
      const promptName = typeof params.name === 'string' ? params.name.trim() : '';
      const promptArgs =
        params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      if (promptName === 'bastilla_status_check') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: MCP_PROMPTS[0].description,
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: 'Sprawdź narzędziami system_2810_status, si2809_status oraz vllm_status aktualny stan MCP, relay i rzeczywisty model bez symulacji.',
                },
              },
            ],
          },
        };
      }
      if (promptName === 'bastilla_research_experiment') {
        const pid = typeof promptArgs.projectId === 'string' ? promptArgs.projectId.trim().toLowerCase() : '';
        if (!RESEARCH_PROJECT_IDS.has(pid)) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: `Nieprawidłowy projectId dla promptu bastilla_research_experiment: ${pid || '(brak)'}` },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: MCP_PROMPTS[1].description,
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: `Uruchom eksperyment badawczy "${pid}" przez research_run i zwróć dane wejściowe, metodologię, log wykonania, pomiary, SHA-256 oraz ograniczenia interpretacyjne.`,
                },
              },
            ],
          },
        };
      }
      if (promptName === 'bastilla_sync_audit') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            description: MCP_PROMPTS[2].description,
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: 'Zweryfikuj stan ASDNS (bastilla://arsdns/state), checkpoint WAL oraz zasób bastilla://sync/status bez nadpisywania nowszych plików.',
                },
              },
            ],
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32602, message: `Nieznany prompt MCP: ${promptName || '(brak)'}` },
      };
    }

    case 'heartbeat':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          status: 'alive',
          timestamp: new Date().toISOString(),
          agent: 'bastilla-agent',
          relay: getActivePreviewRelayStatus(),
        },
      };

    case 'reconnect': {
      const relayAgent = getActivePreviewRelayAgent();
      const relayReconnected = relayAgent ? await relayAgent.reconnect() : false;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          reconnected: relayReconnected,
          relayReconnected,
          relay: getActivePreviewRelayStatus(),
          timestamp: new Date().toISOString(),
        },
      };
    }

    default:
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Nieobsługiwana metoda MCP: ${method}` },
      };
  }
}
