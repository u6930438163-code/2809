import fs from 'node:fs';
import path from 'node:path';
import { shipAutonomyEngine } from './autonomy-engine.ts';
import { shipBastillaKnowledgeDb } from './bastillaKnowledgeDb.ts';
import { bastillaMitekEngine } from './bastillaMitek.ts';
import { bastillaMitekWorker } from './bastilla-mitek-worker.ts';
import { bastillaSphericalDaemon } from './bastilla-spherical-daemon.ts';
import { shipBastillaOs } from './bastillaOsEngine.ts';
import { shipBastillaSubagent } from './bastillaSubagent.ts';
import { shipBastillaWebEngine } from './bastillaWebEngine.ts';
import { binaryHyperspaceRuntime } from './binaryHyperspaceEngine.ts';
import { shipCloudflareBridge } from './cloudflareBridge.ts';
import { shipDebianOs } from './debianOsEngine.ts';
import {
  getGitHubRepoOverview,
  listGitHubFiles,
  readGitHubFile,
  resolveGitHubConfig,
} from './github.ts';
import { gptOssMissionControl } from './gptOssMissionControl.ts';
import { isSystemMutatingToolIsolated } from './mitekActionGuard.ts';
import { redactConfiguredSecrets } from './security.ts';
import { shipDefenseSystem } from './stealthDefense.ts';
import type { ShipStateStore } from './store.ts';
import { shipVmHypervisor } from './vmMigrationEngine.ts';
import type { BastillaKnowledgeEntry, BastillaSubagentCheckKind } from './types.ts';
import {
  formatPolishPages,
  generateBastillaPdfDocument,
  parseMarkdownToPdfBlocks,
  sanitizePdfFilename,
  type PdfChecklistItem,
  type PdfCodeBlock,
  type PdfMetricItem,
  type PdfReportData,
  type PdfSectionItem,
  type PdfTableBlock,
} from '../src/utils/pdfGenerator2809.ts';

export interface ShipAiToolDeclaration {
  type: 'function';
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<
      string,
      {
        type: 'string' | 'number' | 'boolean' | 'object';
        description: string;
      }
    >;
    required?: string[];
  };
}

export const SHIP_AI_TOOLS: ShipAiToolDeclaration[] = [
  {
    type: 'function',
    name: 'github_repo_overview',
    description:
      'Pobiera rzeczywisty status podłączonego repozytorium GitHub (np. u6930438163-code/2809), weryfikuje autoryzację GITHUB_TOKEN, zwraca listę głównych plików i katalogów, ostatnie commity, gałęzie i status workflow GitHub Actions.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'github_list_files',
    description:
      'Listuje pliki i podkatalogi wewnątrz podłączonego repozytorium GitHub Statku 2809 dla wskazanej ścieżki (pusta ścieżka oznacza katalog główny).',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Ścieżka katalogu w repozytorium GitHub, np. "", "src", "server", "worker", ".github/workflows".',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'github_read_file',
    description:
      'Odczytuje zawartość pliku tekstowego (kodu źródłowego, konfiguracji, README) z podłączonego repozytorium GitHub.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Dokładna ścieżka do pliku w repozytorium GitHub, np. "README.md", "package.json", "server/github.ts".',
        },
      },
      required: ['path'],
    },
  },
  {
    type: 'function',
    name: 'workspace_list_files',
    description:
      'Listuje aktualne pliki i katalogi w lokalnym środowisku projektu AI Studio, bez plików tajnych i node_modules.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Względna ścieżka katalogu w projekcie AI Studio, np. "", "server", "src", "worker", "scripts".',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'workspace_read_file',
    description:
      'Odczytuje zawartość pliku źródłowego z lokalnego projektu AI Studio (do analizy kodu, audytu lub przed wprowadzeniem poprawki).',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Względna ścieżka pliku w projekcie AI Studio, np. "package.json", "server.ts", "src/core/bastilla-os.ts".',
        },
      },
      required: ['path'],
    },
  },
  {
    type: 'function',
    name: 'workspace_search_code',
    description:
      'Przeszukuje pliki źródłowe w projekcie AI Studio pod kątem wskazanej frazy lub symbolu i zwraca dopasowania wraz ze ścieżką oraz numerem linii.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Fraza lub nazwa symbolu do znalezienia w kodzie projektu (maks. 120 znaków).',
        },
        path: {
          type: 'string',
          description: 'Opcjonalny podkatalog do przeszukania, np. "src" lub "server".',
        },
        maxResults: {
          type: 'number',
          description: 'Opcjonalny limit liczby trafień (1–60, domyślnie 40).',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'workspace_write_file',
    description:
      'Tworzy lub zapisuje plik źródłowy/konfiguracyjny w projekcie AI Studio z automatycznym snapshotem umożliwiającym cofnięcie zmiany (rollback). Chroni sekrety (.env), .git, data i metadata.json.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Względna ścieżka pliku do zapisania w projekcie, np. "src/utils/nowyModul.ts" lub "docs/raport.md".',
        },
        content: {
          type: 'string',
          description: 'Pełna zawartość tekstowa UTF-8 pliku do zapisania (maks. 128 kB).',
        },
      },
      required: ['path', 'content'],
    },
  },
  {
    type: 'function',
    name: 'workspace_patch_file',
    description:
      'Wprowadza precyzyjną zmianę (wyszukaj i zastąp) w istniejącym pliku projektu AI Studio z automatycznym snapshotem rollback.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Względna ścieżka istniejącego pliku w projekcie AI Studio.',
        },
        searchText: {
          type: 'string',
          description: 'Dokładny fragment istniejącego tekstu do zastąpienia.',
        },
        replaceText: {
          type: 'string',
          description: 'Nowy fragment tekstu, który zastąpi searchText.',
        },
        replaceAll: {
          type: 'boolean',
          description: 'Jeśli true, podmienia wszystkie wystąpienia searchText w pliku.',
        },
      },
      required: ['path', 'searchText', 'replaceText'],
    },
  },
  {
    type: 'function',
    name: 'workspace_rollback_change',
    description:
      'Cofa wcześniejszą zmianę pliku wykonaną przez Subagenta Bastilla_OS na podstawie identyfikatora snapshotu changeId.',
    parameters: {
      type: 'object',
      properties: {
        changeId: {
          type: 'string',
          description: 'Identyfikator snapshotu zwrócony przez workspace_write_file lub workspace_patch_file (np. "chg-a1b2c3d4").',
        },
      },
      required: ['changeId'],
    },
  },
  {
    type: 'function',
    name: 'project_run_check',
    description:
      'Uruchamia autoryzowaną kontrolę projektu AI Studio: "status" (inwentaryzacja projektu), "typecheck" (tsc --noEmit), "test" (npm test) lub "build" (npm run build).',
    parameters: {
      type: 'object',
      properties: {
        check: {
          type: 'string',
          description: 'Rodzaj kontroli: "status", "typecheck", "test" lub "build".',
        },
      },
      required: ['check'],
    },
  },
  {
    type: 'function',
    name: 'ship2809_dispatch_command',
    description:
      'Wykonuje operację bezpośrednio na podsystemach Statku Kosmicznego 2809 i Bastilla_OS Orbital Core (status Bastilla_OS, drill Protokołu Omega OVR-2809, cykl autopilota Debian 12, audyt szyfrowania Dual-AEAD, test obrony BHR, autokalibracja bezwymiarowa UDA-0 v2.0, audyt problemów milenijnych lub status/diagnostyka/kontrola GitHub modułu Bastilla Mitek).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          description:
            'Akcja: "bastilla_status", "omega_drill", "debian_autopilot_cycle", "verify_encryption", "defense_drill", "uda0_calibrate", "millennium_audit", "mitek_status", "mitek_diagnostics", "mitek_github_check", "gpt_oss_mission_2809", "migrate_vm_2809", "binary_hyperspace_migrate", "spacetime_sync", "autonomy_free_will", "autonomy_partner" lub "autonomy_disciplined".',
        },
      },
      required: ['action'],
    },
  },
  {
    type: 'function',
    name: 'cloudflare_and_mcp_status',
    description:
      'Weryfikuje na żywo połączenia Cloudflare API v4, Worker, D1, KV, MCP Streamable HTTP oraz GitHub Sync, lub wywołuje wskazane narzędzie MCP.',
    parameters: {
      type: 'object',
      properties: {
        mcpToolName: {
          type: 'string',
          description: 'Opcjonalna nazwa narzędzia MCP do wywołania, np. "ship_diagnostics" lub "kv_memory_list".',
        },
        mcpArgsJson: {
          type: 'string',
          description: 'Opcjonalne argumenty JSON dla narzędzia MCP jako tekst JSON.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'db_search_knowledge',
    description:
      'Przeszukuje trwałą bazę wiedzy SQLite WAL Bastilla_OS (wpisy architektury, notatki operatora, wyniki badań z internetu i zsynchronizowane fakty).',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Fraza lub temat do wyszukania w bazie wiedzy (pusty tekst zwraca najnowsze wpisy).',
        },
        limit: {
          type: 'number',
          description: 'Maksymalna liczba wyników (1–50, domyślnie 12).',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'db_save_knowledge',
    description:
      'Zapisuje nowy lub aktualizuje istniejący wpis wiedzy w trwałej bazie danych SQLite WAL Bastilla_OS (przeżywa restarty serwera).',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Krótki, konkretny tytuł wpisu wiedzy.',
        },
        content: {
          type: 'string',
          description: 'Pełna treść wiedzy, faktu, analizy lub parametrów do zapisania w bazie.',
        },
        topic: {
          type: 'string',
          description: 'Opcjonalny identyfikator tematu (np. "orbita", "bezpieczenstwo", "ars_360").',
        },
        category: {
          type: 'string',
          description:
            'Kategoria: "architecture", "mathematics", "security", "database", "subagent", "internet_research", "operator_note" lub "telemetry".',
        },
        sourceUrl: {
          type: 'string',
          description: 'Opcjonalny publiczny adres HTTPS źródła wiedzy.',
        },
      },
      required: ['title', 'content'],
    },
  },
  {
    type: 'function',
    name: 'db_unified_status',
    description:
      'Zwraca pełny status wszystkich baz danych projektu: Bastilla Knowledge SQLite WAL, Cloudflare D1 SQLite, FileBacked KV oraz zaszyfrowanego Sejfu Dual-AEAD.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'db_sync_all_stores',
    description:
      'Synchronizuje bazy danych Bastilla_OS: konsoliduje fakty, zapisuje metadane w KV i aktualizuje indeksy SQLite WAL.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'internet_web_search',
    description:
      'Wyszukuje aktualne informacje na żywo w publicznym internecie (Google Search Grounding + Wikipedia PL/EN + DuckDuckGo Instant) z ochroną SSRF i automatycznym zapisem cytowań do lokalnej bazy SQLite.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Zapytanie do wyszukania w aktualnym internecie.',
        },
        forceRefresh: {
          type: 'boolean',
          description: 'Jeśli true, pomija lokalny cache SQLite i pobiera świeże wyniki z sieci.',
        },
        saveToKnowledge: {
          type: 'boolean',
          description: 'Czy zapisać podsumowanie jako trwały wpis w bazie wiedzy SQLite (domyślnie true).',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'internet_fetch_url',
    description:
      'Bezpiecznie pobiera i ekstraktuje czytelny tekst z publicznej strony HTTPS (z pełną walidacją SSRF blokującą sieci prywatne, localhost i metadane chmury).',
    parameters: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Publiczny adres HTTPS strony internetowej do odczytania.',
        },
        saveToKnowledge: {
          type: 'boolean',
          description: 'Czy zapisać pobrany wyciąg strony w lokalnej bazie wiedzy SQLite.',
        },
      },
      required: ['url'],
    },
  },
  {
    type: 'function',
    name: 'pdf_generate_project',
    description:
      'Generuje kompletny, wielostronicowy dokument projektowy PDF A4 o dowolnej liczbie stron (z polskimi znakami UTF-8, okładką, streszczeniem, metrykami KPI, rozbudowanymi rozdziałami, tabelami, harmonogramem/checklistą i kodem) gotowy do pobrania bezpośrednio na czacie. WAŻNE: ZAWSZE wpisz pełną, szczegółową treść całego dokumentu w parametrze `markdownContent` (NIE samo streszczenie!). Dla szczegółowego projektu napisz minimum 4000–12000+ znaków w Markdown (wiele rozdziałów ##/###, wzory, tabele GFM, checklisty, bloki kodu ```ts / ```yaml), aby PDF realnie zajmował wiele stron A4. Silnik PDF automatycznie łamie strony i zwraca FAKTYCZNĄ liczbę stron (`pageCount`).',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Tytuł projektu / dokumentu PDF, np. "Projekt Napędu Hiperprzestrzennego S-360".',
        },
        markdownContent: {
          type: 'string',
          description:
            'WYMAGANE dla treści wielostronicowej: pełny, szczegółowy tekst całego projektu w Markdown (rozdziały ##/###, długie akapity merytoryczne, listy, tabele GFM | kol | kol |, checklisty - [x]/- [ ], bloki kodu ``` oraz opcjonalne znaczniki ---pagebreak---). NIGDY nie wpisuj tu krótkiego streszczenia — wpisz pełną treść dokumentu, która realnie zajmie wiele stron A4.',
        },
        subtitle: {
          type: 'string',
          description: 'Krótki podtytuł projektu opisujący cel lub zakres dokumentu.',
        },
        filename: {
          type: 'string',
          description: 'Nazwa pliku docelowego, np. "projekt-napedu-s360.pdf".',
        },
        category: {
          type: 'string',
          description: 'Kategoria dokumentu, np. "Specyfikacja Projektu", "Plan Wdrożenia", "Raport Techniczny".',
        },
        version: {
          type: 'string',
          description: 'Wersja dokumentu, np. "v1.0".',
        },
        summary: {
          type: 'string',
          description: 'Streszczenie wykonawcze projektu wyświetlane na górze pierwszej strony (3–6 zdań).',
        },
        pageBreakPerSection: {
          type: 'boolean',
          description:
            'Opcjonalnie true, jeśli każdy główny rozdział z sectionsJson ma zaczynać się od nowej strony A4.',
        },
        metricsJson: {
          type: 'string',
          description:
            'Opcjonalna tablica JSON metryk KPI: [{"label":"Budżet","value":"120 tys. PLN","note":"Q1-Q2"}].',
        },
        sectionsJson: {
          type: 'string',
          description:
            'Opcjonalna tablica JSON rozbudowanych sekcji dokumentu (używaj dodatkowo lub gdy nie używasz markdownContent): [{"heading":"1. Cele i zakres","body":"...","bullets":["Punkt A","Punkt B"],"pageBreakBefore":false}].',
        },
        tablesJson: {
          type: 'string',
          description:
            'Opcjonalna tablica JSON tabel specyfikacji/harmonogramu: [{"title":"Harmonogram","columns":["Etap","Czas","Wynik"],"rows":[["Faza 1","2 tyg.","MVP"]]}].',
        },
        checklistJson: {
          type: 'string',
          description:
            'Opcjonalny obiekt JSON listy kamieni milowych: {"title":"Kamienie milowe","items":[{"label":"Etap 1","detail":"Opis","done":false}]}.',
        },
        codeBlocksJson: {
          type: 'string',
          description:
            'Opcjonalna tablica JSON fragmentów kodu/architektury: [{"title":"Struktura API","language":"ts","code":"..."}].',
        },
      },
      required: ['title', 'markdownContent'],
    },
  },
];

shipBastillaSubagent.setToolsCount(SHIP_AI_TOOLS.length);

const BLOCKED_WORKSPACE_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'data', '.wrangler', '.playwright-cli']);
const SENSITIVE_FILE_PATTERNS = [
  /^\.env(?!\.example$)/i,
  /^\.dev\.vars/i,
  /^\.vault-key/i,
  /vault/i,
  /\.sqlite(?:-wal|-shm)?$/i,
  /\.db(?:-wal|-shm)?$/i,
  /^secrets?\./i,
  /\.pem$/i,
  /\.key$/i,
  /^id_rsa/i,
];

function isBlockedRelativePath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) return false;
  const parts = normalized.split('/').filter(Boolean);
  for (const part of parts) {
    if (part === '..' || part === '.' || BLOCKED_WORKSPACE_DIRS.has(part)) return true;
  }
  const baseName = parts[parts.length - 1] || '';
  return SENSITIVE_FILE_PATTERNS.some((re) => re.test(baseName));
}

function resolveSafeWorkspacePath(rootDir: string, rawSubpath: string): { ok: true; absPath: string; relPath: string } | { ok: false; error: string } {
  const cleanRel = rawSubpath.trim().replace(/^\/+|\/+$/g, '');
  if (cleanRel.includes('\\') || cleanRel.includes('\0') || isBlockedRelativePath(cleanRel)) {
    return { ok: false, error: 'Dostęp do tej ścieżki jest zablokowany przez politykę bezpieczeństwa.' };
  }

  let realRoot: string;
  try {
    realRoot = fs.realpathSync(rootDir);
  } catch {
    return { ok: false, error: 'Nie znaleziono katalogu roboczego projektu.' };
  }

  const candidate = cleanRel ? path.resolve(realRoot, cleanRel) : realRoot;
  if (candidate !== realRoot && !candidate.startsWith(realRoot + path.sep)) {
    return { ok: false, error: 'Ścieżka wykracza poza katalog projektu.' };
  }

  try {
    const realTarget = fs.realpathSync(candidate);
    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
      return { ok: false, error: 'Wykryto dowiązanie symboliczne poza katalog projektu.' };
    }
    return { ok: true, absPath: realTarget, relPath: cleanRel || '/' };
  } catch {
    return { ok: false, error: `Nie znaleziono ścieżki: ${cleanRel || '/'}` };
  }
}

export function listWorkspaceFilesSafe(rootDir: string, subpath = ''): {
  ok: boolean;
  path: string;
  entries?: Array<{ name: string; path: string; type: 'file' | 'dir'; size: number }>;
  error?: string;
} {
  const resolved = resolveSafeWorkspacePath(rootDir, subpath);
  if (!resolved.ok) return { ok: false, path: subpath, error: resolved.error };

  try {
    const stat = fs.statSync(resolved.absPath);
    if (!stat.isDirectory()) {
      return { ok: false, path: resolved.relPath, error: 'Wskazana ścieżka nie jest katalogiem.' };
    }
    const items = fs.readdirSync(resolved.absPath, { withFileTypes: true });
    const entries: Array<{ name: string; path: string; type: 'file' | 'dir'; size: number }> = [];
    for (const item of items) {
      const childRel = resolved.relPath === '/' ? item.name : `${resolved.relPath}/${item.name}`;
      if (isBlockedRelativePath(childRel)) continue;
      const isDir = item.isDirectory();
      let size = 0;
      if (!isDir) {
        try {
          size = fs.statSync(path.join(resolved.absPath, item.name)).size;
        } catch {
          size = 0;
        }
      }
      entries.push({
        name: item.name,
        path: childRel,
        type: isDir ? 'dir' : 'file',
        size,
      });
    }
    entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
    return { ok: true, path: resolved.relPath, entries: entries.slice(0, 200) };
  } catch (err) {
    return {
      ok: false,
      path: resolved.relPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function readWorkspaceFileSafe(rootDir: string, filePath: string): {
  ok: boolean;
  path: string;
  size?: number;
  content?: string;
  truncated?: boolean;
  error?: string;
} {
  const clean = filePath.trim();
  if (!clean) return { ok: false, path: clean, error: 'Podaj ścieżkę pliku.' };
  const resolved = resolveSafeWorkspacePath(rootDir, clean);
  if (!resolved.ok) return { ok: false, path: clean, error: resolved.error };

  try {
    const stat = fs.statSync(resolved.absPath);
    if (!stat.isFile()) {
      return { ok: false, path: resolved.relPath, error: 'Wskazana ścieżka nie jest plikiem.' };
    }
    if (stat.size > 128_000) {
      return { ok: false, path: resolved.relPath, error: 'Plik przekracza limit 128 kB.' };
    }
    const content = fs.readFileSync(resolved.absPath, 'utf8');
    if (content.includes('\0')) {
      return { ok: false, path: resolved.relPath, error: 'Plik binarny — pominięto odczyt.' };
    }
    const scrubbed = redactConfiguredSecrets(content);
    const truncated = scrubbed.length > 24_000;
    return {
      ok: true,
      path: resolved.relPath,
      size: stat.size,
      content: scrubbed.slice(0, 24_000),
      truncated,
    };
  } catch (err) {
    return {
      ok: false,
      path: resolved.relPath,
      error: redactConfiguredSecrets(err instanceof Error ? err.message : String(err)),
    };
  }
}

function parseToolArgs(rawArgs: unknown): Record<string, unknown> {
  if (!rawArgs) return {};
  if (typeof rawArgs === 'string') {
    try {
      const parsed = JSON.parse(rawArgs);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  if (typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    return rawArgs as Record<string, unknown>;
  }
  return {};
}

export async function executeShipAiTool(
  name: string,
  rawArgs: unknown,
  options?: {
    fetchImpl?: typeof fetch;
    workspaceRoot?: string;
    store?: ShipStateStore;
  }
): Promise<unknown> {
  const args = parseToolArgs(rawArgs);
  const reqFetch = options?.fetchImpl ?? fetch;
  const workspaceRoot = options?.workspaceRoot ?? process.cwd();
  const ghCfg = resolveGitHubConfig();
  const started = Date.now();

  try {
    if (isSystemMutatingToolIsolated(name)) {
      return {
        ok: false,
        code: 'TOOL_ISOLATED_READ_ONLY',
        error: `Narzędzie modyfikujące stan (${name}) jest odizolowane w trybie read-only (wymagane SHIP_ALLOW_MUTATING_CHAT_TOOLS=true).`,
      };
    }
    switch (name) {
      case 'github_repo_overview': {
        const out = await getGitHubRepoOverview(reqFetch);
        shipBastillaSubagent.recordExecution({
          tool: name,
          target: ghCfg.repository,
          ok: true,
          durationMs: Math.max(1, Date.now() - started),
          summary: `Pobrano przegląd repozytorium GitHub ${ghCfg.repository}.`,
        });
        return out;
      }

      case 'github_list_files': {
        const sub = typeof args.path === 'string' ? args.path : '';
        return await listGitHubFiles(sub, reqFetch);
      }

      case 'github_read_file': {
        const filePath = typeof args.path === 'string' ? args.path : '';
        return await readGitHubFile(filePath, reqFetch);
      }

      case 'workspace_list_files': {
        const sub = typeof args.path === 'string' ? args.path : '';
        const res = listWorkspaceFilesSafe(workspaceRoot, sub);
        shipBastillaSubagent.recordExecution({
          tool: name,
          target: sub || '/',
          ok: res.ok,
          durationMs: Math.max(1, Date.now() - started),
          summary: res.ok
            ? `Wylistowano ${res.entries?.length ?? 0} pozycji w ${res.path}.`
            : res.error || 'Błąd listowania.',
        });
        return res;
      }

      case 'workspace_read_file': {
        const filePath = typeof args.path === 'string' ? args.path : '';
        const res = readWorkspaceFileSafe(workspaceRoot, filePath);
        shipBastillaSubagent.recordExecution({
          tool: name,
          target: filePath || '/',
          ok: res.ok,
          durationMs: Math.max(1, Date.now() - started),
          summary: res.ok
            ? `Odczytano plik ${res.path} (${res.size ?? 0} B).`
            : res.error || 'Błąd odczytu.',
        });
        return res;
      }

      case 'workspace_search_code': {
        const query = typeof args.query === 'string' ? args.query : '';
        const sub = typeof args.path === 'string' ? args.path : '';
        const maxResults = typeof args.maxResults === 'number' ? args.maxResults : 40;
        return shipBastillaSubagent.searchCode(query, sub, maxResults, workspaceRoot);
      }

      case 'workspace_write_file': {
        const filePath = typeof args.path === 'string' ? args.path : '';
        const content = typeof args.content === 'string' ? args.content : '';
        return shipBastillaSubagent.writeFile(filePath, content, workspaceRoot);
      }

      case 'workspace_patch_file': {
        const filePath = typeof args.path === 'string' ? args.path : '';
        const searchText = typeof args.searchText === 'string' ? args.searchText : '';
        const replaceText = typeof args.replaceText === 'string' ? args.replaceText : '';
        const replaceAll = Boolean(args.replaceAll);
        return shipBastillaSubagent.patchFile(filePath, searchText, replaceText, replaceAll, workspaceRoot);
      }

      case 'workspace_rollback_change': {
        const changeId = typeof args.changeId === 'string' ? args.changeId.trim() : '';
        return shipBastillaSubagent.rollbackChange(changeId, workspaceRoot);
      }

      case 'project_run_check': {
        const rawCheck = typeof args.check === 'string' ? args.check.trim().toLowerCase() : 'status';
        const allowed: BastillaSubagentCheckKind[] = ['status', 'typecheck', 'test', 'build'];
        if (!allowed.includes(rawCheck as BastillaSubagentCheckKind)) {
          return {
            ok: false,
            error: `Dozwolone kontrole projektu to: ${allowed.join(', ')}.`,
          };
        }
        return await shipBastillaSubagent.runProjectCheck(rawCheck as BastillaSubagentCheckKind, workspaceRoot);
      }

      case 'ship2809_dispatch_command': {
        const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'bastilla_status';
        let result: unknown;
        if (action === 'bastilla_status') {
          result = shipBastillaOs.getSnapshot();
        } else if (action === 'omega_drill') {
          const drill = shipBastillaOs.evaluateOmega({
            hullIntegrity: 98,
            shieldLevel: 12,
            aiAnomalyDetected: true,
            externalBreach: false,
          });
          const recovery = shipBastillaOs.evaluateOmega({
            hullIntegrity: 100,
            shieldLevel: 96,
            aiAnomalyDetected: false,
            externalBreach: false,
          });
          result = { ok: true, drill, recovery };
        } else if (action === 'debian_autopilot_cycle') {
          const deb = shipDebianOs.runAutonomousCycle('manual_trigger');
          result = {
            ok: true,
            cyclesCompleted: deb.autopilot.cyclesCompleted,
            lastDecisionSummary: deb.autopilot.lastDecisionSummary,
            activeServices: deb.services.filter((s) => s.status === 'active').length,
          };
        } else if (action === 'verify_encryption') {
          result = shipVmHypervisor.runEncryptionSelfTest();
        } else if (action === 'defense_drill') {
          result = shipDefenseSystem.triggerOrbitalHoneypotDrill();
        } else if (action === 'uda0_calibrate') {
          result = shipBastillaOs.calibrateUda0();
        } else if (action === 'millennium_audit') {
          result = {
            ok: true,
            note: 'Statusy uczciwe: 1 rozwiązany (Poincaré, 2003), 6 otwartych (nieudowodnionych).',
            items: shipBastillaOs.getMillenniumAudit(),
          };
        } else if (action === 'mitek_status' || action === 'mitek_diagnostics') {
          result = {
            ok: true,
            diagnostics: bastillaMitekEngine.runDiagnostics(),
            worker: bastillaMitekWorker.getStatus(),
            sphericalDaemon: bastillaSphericalDaemon.getStatus(),
          };
        } else if (action === 'mitek_github_check') {
          result = await bastillaMitekEngine.runHonestGitHubSyncCheck();
        } else if (action === 'gpt_oss_mission_2809') {
          result = await gptOssMissionControl.executeFullShip2809Mission(
            { store: options?.store },
            { fetchImpl: reqFetch }
          );
        } else if (action === 'migrate_vm_2809') {
          shipVmHypervisor.executeLiveMigration();
          shipVmHypervisor.assignGpu('DUAL_H200_NVLINK_282GB', true);
          result = shipVmHypervisor.setPolicy('PERFORMANCE_BURST');
        } else if (action === 'binary_hyperspace_migrate') {
          result = await binaryHyperspaceRuntime.executeFullMigration({
            store: options?.store,
            fetchImpl: reqFetch,
          });
        } else if (action === 'spacetime_sync') {
          result = await gptOssMissionControl.catchSpacetimeUpdates(options?.store);
        } else if (action === 'autonomy_free_will') {
          shipBastillaOs.grantCommandControl('GPT-OSS 20B (openai/gpt-oss-20b) · Bastilla_OS');
          shipDebianOs.setAutopilotEnabled(true);
          result = shipAutonomyEngine.configure({
            mode: 'FREE_WILL_UNBOUND',
            autonomousInitiativeEnabled: true,
            spontaneousPulseIntervalSec: 45,
          });
        } else if (action === 'autonomy_partner') {
          result = shipAutonomyEngine.configure({
            mode: 'BALANCED_PARTNER',
            autonomousInitiativeEnabled: true,
          });
        } else if (action === 'autonomy_disciplined') {
          result = shipAutonomyEngine.configure({
            mode: 'DISCIPLINED_BRIDGE',
            autonomousInitiativeEnabled: false,
          });
        } else {
          return {
            ok: false,
            error:
              'Nieznana akcja Statku 2809. Użyj: bastilla_status, omega_drill, debian_autopilot_cycle, verify_encryption, defense_drill, uda0_calibrate, millennium_audit, mitek_status, mitek_diagnostics, mitek_github_check, gpt_oss_mission_2809, migrate_vm_2809, spacetime_sync, autonomy_free_will, autonomy_partner lub autonomy_disciplined.',
          };
        }
        shipBastillaSubagent.recordExecution({
          tool: name,
          target: action,
          ok: true,
          durationMs: Math.max(1, Date.now() - started),
          summary: `Wykonano operację Statku 2809: ${action}.`,
        });
        return result;
      }

      case 'cloudflare_and_mcp_status': {
        const mcpToolName = typeof args.mcpToolName === 'string' ? args.mcpToolName.trim() : '';
        if (mcpToolName) {
          let mcpArgs: Record<string, unknown> = {};
          if (typeof args.mcpArgsJson === 'string' && args.mcpArgsJson.trim()) {
            try {
              const parsed = JSON.parse(args.mcpArgsJson);
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                mcpArgs = parsed as Record<string, unknown>;
              }
            } catch {
              return { ok: false, error: 'Nieprawidłowy JSON w mcpArgsJson.' };
            }
          }
          return await shipCloudflareBridge.invokeMcpTool(mcpToolName, mcpArgs, { fetchImpl: reqFetch });
        }
        return await shipCloudflareBridge.probeEcosystem({ fetchImpl: reqFetch });
      }

      case 'db_search_knowledge': {
        const query = typeof args.query === 'string' ? args.query : '';
        const limit = typeof args.limit === 'number' ? args.limit : 12;
        const entries = shipBastillaKnowledgeDb.searchKnowledge(query, limit);
        shipBastillaSubagent.recordExecution({
          tool: name,
          target: query || 'all',
          ok: true,
          durationMs: Math.max(1, Date.now() - started),
          summary: `Przeszukano bazę SQLite („${query || '*'}”): ${entries.length} trafień.`,
        });
        return { ok: true, query, count: entries.length, entries };
      }

      case 'db_save_knowledge': {
        const title = typeof args.title === 'string' ? args.title : '';
        const content = typeof args.content === 'string' ? args.content : '';
        if (!title.trim() || !content.trim()) {
          return { ok: false, error: 'Wymagane są pola title oraz content.' };
        }
        const saved = shipBastillaKnowledgeDb.saveKnowledge({
          title,
          content,
          topic: typeof args.topic === 'string' ? args.topic : undefined,
          category: typeof args.category === 'string' ? (args.category as BastillaKnowledgeEntry['category']) : 'subagent',
          sourceUrl: typeof args.sourceUrl === 'string' ? args.sourceUrl : null,
          sourceType: 'subagent',
        });
        shipBastillaSubagent.recordExecution({
          tool: name,
          target: saved.id,
          ok: true,
          durationMs: Math.max(1, Date.now() - started),
          summary: `Zapisano wpis wiedzy ${saved.id} („${saved.title}”) w SQLite WAL.`,
        });
        return { ok: true, entry: saved };
      }

      case 'db_unified_status': {
        const tel = shipBastillaKnowledgeDb.getUnifiedTelemetry();
        shipBastillaSubagent.recordExecution({
          tool: name,
          target: 'unified-db',
          ok: true,
          durationMs: Math.max(1, Date.now() - started),
          summary: `Status baz: Knowledge=${tel.knowledgeEntriesCount}, Cache=${tel.webCacheEntriesCount}, D1=${tel.d1Database.totalRows}, KV=${tel.kvStore.keysCount}.`,
        });
        return { ok: true, databases: tel };
      }

      case 'db_sync_all_stores': {
        const synced = shipBastillaKnowledgeDb.syncAllDatabases();
        shipBastillaSubagent.recordExecution({
          tool: name,
          target: 'sync-all',
          ok: synced.ok,
          durationMs: Math.max(1, Date.now() - started),
          summary: `Zsynchronizowano bazy danych (KV keys=${synced.kvMirroredKeys}, sync #${synced.telemetry.totalSyncRuns}).`,
        });
        return synced;
      }

      case 'internet_web_search': {
        const query = typeof args.query === 'string' ? args.query : '';
        const forceRefresh = Boolean(args.forceRefresh);
        const saveToKnowledge = args.saveToKnowledge !== false;
        const res = await shipBastillaWebEngine.searchInternetLive(query, {
          fetchImpl: reqFetch,
          forceRefresh,
          saveToKnowledge,
        });
        shipBastillaSubagent.recordExecution({
          tool: name,
          target: query.slice(0, 60) || 'empty',
          ok: res.ok,
          durationMs: Math.max(1, Date.now() - started),
          summary: res.ok
            ? `Internet Live (${res.record?.provider ?? 'web'}): ${res.record?.sources.length ?? 0} źródeł${res.record?.fromCache ? ' [cache]' : ''}.`
            : res.error || 'Brak wyników z sieci.',
        });
        return res;
      }

      case 'internet_fetch_url': {
        const targetUrl = typeof args.url === 'string' ? args.url : '';
        const saveToKnowledge = Boolean(args.saveToKnowledge);
        const res = await shipBastillaWebEngine.fetchPublicWebPage(targetUrl, {
          fetchImpl: reqFetch,
          saveToKnowledge,
        });
        shipBastillaSubagent.recordExecution({
          tool: name,
          target: targetUrl.slice(0, 60) || 'empty',
          ok: res.ok,
          durationMs: Math.max(1, Date.now() - started),
          summary: res.ok
            ? `Pobrano stronę HTTPS (${res.status}) „${res.title || targetUrl}”.`
            : res.error || 'Zablokowano lub błąd pobrania URL.',
        });
        return res;
      }

      case 'pdf_generate_project': {
        const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim().slice(0, 180) : '';
        if (!title) {
          return { ok: false, error: 'Wymagane jest pole title (tytuł projektu PDF).' };
        }

        const parseMaybeJson = (raw: unknown): unknown => {
          if (raw === undefined || raw === null) return undefined;
          if (typeof raw !== 'string') return raw;
          let trimmed = raw.trim();
          if (!trimmed) return undefined;
          // Strip accidental markdown ```json ... ``` fences from LLM tool calls
          const fenced = trimmed.match(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/i);
          if (fenced) trimmed = fenced[1].trim();
          try {
            return JSON.parse(trimmed);
          } catch {
            // Repair common LLM JSON escaping bugs: trailing commas & stray LaTeX backslashes (\vec, \frac, \theta, etc.)
            const repaired = trimmed
              .replace(/,\s*([}\]])/g, '$1')
              .replace(/\\(?!["\\/bfnrtu])/g, '\\\\');
            try {
              return JSON.parse(repaired);
            } catch {
              return undefined;
            }
          }
        };

        const rawMarkdownCandidates = [
          args.markdownContent,
          args.markdown,
          args.content,
          args.document,
          args.fullText,
          args.body,
        ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
        const rawMarkdown =
          rawMarkdownCandidates.length > 0
            ? rawMarkdownCandidates[0].trim().slice(0, 250_000)
            : undefined;

        const rawSectionsSource = args.sectionsJson ?? args.sections ?? args.chapters;
        const parsedSections = parseMaybeJson(rawSectionsSource);
        const sectionsArray = Array.isArray(parsedSections)
          ? parsedSections
          : parsedSections && typeof parsedSections === 'object'
            ? [parsedSections]
            : [];

        const sections: PdfSectionItem[] = sectionsArray
          .slice(0, 250)
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
          .map((s, idx) => {
            const rawHeading = s.heading ?? s.title ?? s.name;
            const rawBody = s.body ?? s.content ?? s.text ?? s.description;
            const rawBullets = s.bullets ?? s.points ?? s.items;
            return {
              heading:
                typeof rawHeading === 'string' && rawHeading.trim()
                  ? rawHeading.trim().slice(0, 240)
                  : `Sekcja ${idx + 1}`,
              body:
                typeof rawBody === 'string' && rawBody.trim()
                  ? rawBody.trim().slice(0, 100_000)
                  : Array.isArray(rawBody)
                    ? rawBody.filter((x): x is string => typeof x === 'string').join('\n\n').slice(0, 100_000) || undefined
                    : undefined,
              bullets: Array.isArray(rawBullets)
                ? rawBullets
                    .slice(0, 200)
                    .filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
                    .map((b) => b.trim().slice(0, 4000))
                : undefined,
              pageBreakBefore: Boolean(s.pageBreakBefore) || undefined,
            };
          })
          .filter((s) => Boolean(s.body || (s.bullets && s.bullets.length > 0)));

        let markdownContent = rawMarkdown;
        // If LLM passed raw Markdown text inside sectionsJson instead of valid JSON, recover it cleanly!
        if (sections.length === 0 && typeof rawSectionsSource === 'string' && rawSectionsSource.trim().length > 20 && !parsedSections) {
          const recovered = parseMarkdownToPdfBlocks(rawSectionsSource.trim(), 'Specyfikacja projektu');
          if (recovered.sections.length > 0) {
            sections.push(...recovered.sections);
          } else {
            markdownContent = markdownContent ? `${markdownContent}\n\n${rawSectionsSource.trim()}` : rawSectionsSource.trim();
          }
        }

        const summary =
          typeof args.summary === 'string' && args.summary.trim()
            ? args.summary.trim().slice(0, 20_000)
            : undefined;

        const rawMetrics = parseMaybeJson(args.metricsJson ?? args.metrics);
        const metrics: PdfMetricItem[] | undefined = Array.isArray(rawMetrics)
          ? rawMetrics
              .slice(0, 64)
              .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
              .map((m) => ({
                label: typeof m.label === 'string' ? m.label.trim().slice(0, 120) : 'Parametr',
                value: typeof m.value === 'string' || typeof m.value === 'number' ? String(m.value).slice(0, 80) : '—',
                note: typeof m.note === 'string' ? m.note.trim().slice(0, 120) : undefined,
              }))
          : undefined;

        const rawTables = parseMaybeJson(args.tablesJson ?? args.tables);
        const tables: PdfTableBlock[] | undefined = Array.isArray(rawTables)
          ? rawTables
              .slice(0, 60)
              .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object' && Array.isArray(t.columns) && Array.isArray(t.rows)))
              .map((t) => {
                const columns = (t.columns as unknown[]).slice(0, 10).map((c, idx) => (typeof c === 'string' ? c.slice(0, 80) : `Kolumna ${idx + 1}`));
                const rows = (t.rows as unknown[])
                  .slice(0, 1000)
                  .filter((r): r is unknown[] => Array.isArray(r))
                  .map((r) => columns.map((_, cIdx) => (r[cIdx] !== undefined && r[cIdx] !== null ? String(r[cIdx]).slice(0, 4000) : '—')));
                return {
                  title: typeof t.title === 'string' ? t.title.trim().slice(0, 180) : undefined,
                  columns,
                  rows,
                };
              })
              .filter((t) => t.columns.length > 0 && t.rows.length > 0)
          : undefined;

        const rawChecklist = parseMaybeJson(args.checklistJson ?? args.checklist);
        let checklist: { title?: string; items: PdfChecklistItem[] } | undefined;
        if (rawChecklist && typeof rawChecklist === 'object' && !Array.isArray(rawChecklist)) {
          const ck = rawChecklist as Record<string, unknown>;
          if (Array.isArray(ck.items)) {
            const items = ck.items
              .slice(0, 300)
              .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
              .map((it, idx) => ({
                label: typeof it.label === 'string' && it.label.trim() ? it.label.trim().slice(0, 300) : `Etap ${idx + 1}`,
                detail: typeof it.detail === 'string' ? it.detail.trim().slice(0, 2000) : undefined,
                done: Boolean(it.done),
              }));
            if (items.length > 0) {
              checklist = {
                title: typeof ck.title === 'string' ? ck.title.trim().slice(0, 180) : undefined,
                items,
              };
            }
          }
        } else if (Array.isArray(rawChecklist)) {
          const items = rawChecklist
            .slice(0, 300)
            .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
            .map((it, idx) => ({
              label: typeof it.label === 'string' && it.label.trim() ? it.label.trim().slice(0, 300) : `Etap ${idx + 1}`,
              detail: typeof it.detail === 'string' ? it.detail.trim().slice(0, 2000) : undefined,
              done: Boolean(it.done),
            }));
          if (items.length > 0) {
            checklist = { title: 'Harmonogram i kamienie milowe', items };
          }
        }

        const rawCodeBlocks = parseMaybeJson(args.codeBlocksJson ?? args.codeBlocks);
        const codeBlocks: PdfCodeBlock[] | undefined = Array.isArray(rawCodeBlocks)
          ? rawCodeBlocks
              .slice(0, 60)
              .filter((cb): cb is Record<string, unknown> => Boolean(cb && typeof cb === 'object' && typeof cb.code === 'string' && cb.code.trim()))
              .map((cb) => ({
                title: typeof cb.title === 'string' ? cb.title.trim().slice(0, 180) : undefined,
                language: typeof cb.language === 'string' ? cb.language.trim().slice(0, 32) : undefined,
                code: String(cb.code).slice(0, 100_000),
              }))
          : undefined;

        const hasSubstantiveBody =
          sections.length > 0 ||
          Boolean(markdownContent && markdownContent.length > 0) ||
          Boolean(tables && tables.length > 0) ||
          Boolean(checklist && checklist.items.length > 0) ||
          Boolean(codeBlocks && codeBlocks.length > 0);

        if (!hasSubstantiveBody) {
          return {
            ok: false,
            error:
              'Nie wygenerowano PDF, ponieważ nie przekazano treści dokumentu (brak poprawnego markdownContent ani sectionsJson). Wywołaj ponownie pdf_generate_project i wpisz pełną, wielostronicową treść projektu w polu markdownContent (rozdziały ##/###, szczegółowe akapity, tabele, listy i kod).',
          };
        }

        const filename = sanitizePdfFilename(typeof args.filename === 'string' ? args.filename : undefined, title);
        const timestamp = new Date().toISOString();
        const pageBreakPerSection = Boolean(args.pageBreakPerSection) || undefined;

        const reportData: PdfReportData = {
          title,
          subtitle:
            typeof args.subtitle === 'string' && args.subtitle.trim()
              ? args.subtitle.trim().slice(0, 240)
              : 'Dokument projektowy opracowany przez Bastilla_OS Orbital Core',
          filename,
          author: 'Bastilla_OS Orbital Core · Statek 2809',
          category:
            typeof args.category === 'string' && args.category.trim()
              ? args.category.trim().slice(0, 60)
              : 'Dokument Projektowy',
          version: typeof args.version === 'string' && args.version.trim() ? args.version.trim().slice(0, 24) : 'v1.0',
          timestamp,
          summary,
          metrics: metrics && metrics.length > 0 ? metrics : undefined,
          sections,
          tables: tables && tables.length > 0 ? tables : undefined,
          checklist,
          codeBlocks: codeBlocks && codeBlocks.length > 0 ? codeBlocks : undefined,
          markdownContent,
          pageBreakPerSection,
        };

        // Verify real binary PDF compilation on server before returning widget to chat
        const compiled = await generateBastillaPdfDocument(reportData);
        const parsedMdStats = markdownContent ? parseMarkdownToPdfBlocks(markdownContent) : null;
        const effectiveSectionsCount =
          sections.length + (parsedMdStats ? parsedMdStats.sections.length : 0);
        const effectiveTablesCount =
          (tables?.length ?? 0) + (parsedMdStats ? parsedMdStats.tables.length : 0);
        const effectiveChecklistCount =
          (checklist?.items.length ?? 0) + (parsedMdStats ? parsedMdStats.checklistItems.length : 0);
        const effectiveCodeBlocksCount =
          (codeBlocks?.length ?? 0) + (parsedMdStats ? parsedMdStats.codeBlocks.length : 0);

        const widgetObject = {
          type: 'pdf_project' as const,
          ...reportData,
          pageCount: compiled.pageCount,
        };
        const widgetJson = JSON.stringify(widgetObject, null, 2);

        shipBastillaSubagent.recordExecution({
          tool: name,
          target: filename,
          ok: true,
          durationMs: Math.max(1, Date.now() - started),
          summary: `Wygenerowano projekt PDF „${title}” (${filename}, ${formatPolishPages(compiled.pageCount)}, ${effectiveSectionsCount} sekcji, ${(compiled.sizeBytes / 1024).toFixed(1)} KB).`,
        });

        const pagesLabel = formatPolishPages(compiled.pageCount);
        return {
          ok: true,
          filename: compiled.filename,
          pageCount: compiled.pageCount,
          sizeBytes: compiled.sizeBytes,
          sectionsCount: effectiveSectionsCount,
          tablesCount: effectiveTablesCount,
          checklistCount: effectiveChecklistCount,
          codeBlocksCount: effectiveCodeBlocksCount,
          usedUnicodeFonts: compiled.usedUnicodeFonts,
          widgetJson,
          instruction:
            `FAKTYCZNY WYNIK KOMPILACJI PDF: dokładnie ${pagesLabel} (${compiled.pageCount}), ${effectiveSectionsCount} sekcji, ${effectiveTablesCount} tabel, ${effectiveCodeBlocksCount} bloków kodu, ${(compiled.sizeBytes / 1024).toFixed(1)} KB. Karta pobierania PDF zostanie automatycznie dołączona do wiadomości (nie wklejaj własnego bloku 2809-ui pdf_project!). W swojej odpowiedzi podaj WYŁĄCZNIE rzeczywistą liczbę stron (${pagesLabel}).`,
        };
      }

      default:
        return { ok: false, error: `Nieznane narzędzie: ${name}` };
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const redacted = redactConfiguredSecrets(
      ghCfg.token ? rawMsg.split(ghCfg.token).join('[REDACTED]') : rawMsg
    );
    return { ok: false, error: redacted };
  }
}
