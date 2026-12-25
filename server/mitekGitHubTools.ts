import {
  compareWorkspaceWithGitHub,
  createGitHubIssue,
  listGitHubBranches,
  listGitHubCommits,
  listGitHubFiles,
  listGitHubIssues,
  listGitHubPullRequests,
  listGitHubReleases,
  listGitHubWorkflowRuns,
  readGitHubFile,
  verifyGitHubToken,
  writeGitHubFile,
} from './github.ts';
import { bastillaGitHubAutoSync } from './githubAutoSync.ts';

export interface MitekFunctionToolDeclaration {
  type: 'function';
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export const MITEK_GITHUB_TOOLS: MitekFunctionToolDeclaration[] = [
  {
    type: 'function',
    name: 'github_verify_and_status',
    description:
      'Weryfikuje aktywny GITHUB_TOKEN, konto, uprawnienia (pull/push/admin), zdalny commit HEAD, limit API oraz aktualny stan usługi automatycznej synchronizacji GitHub Auto-Sync.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'github_sync_check',
    description:
      'Porównuje lokalny workspace (SHA-1 git blob, z wyłączeniem sekretów i baz) ze zdalnym drzewem repozytorium GitHub i zwraca listy plików zgodnych, zmienionych lokalnie, tylko lokalnych i tylko zdalnych.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'github_list_files',
    description: 'Zwraca listę plików i katalogów w podanym podkatalogu repozytorium GitHub.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Ścieżka względna katalogu w repozytorium (puste = katalog główny).',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'github_read_file',
    description: 'Odczytuje treść pliku tekstowego (do 64 kB) z repozytorium GitHub.',
    parameters: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Ścieżka względna pliku w repozytorium GitHub.',
        },
      },
      required: ['path'],
    },
  },
  {
    type: 'function',
    name: 'github_write_file',
    description:
      'Tworzy lub aktualizuje pojedynczy bezpieczny plik tekstowy w repozytorium GitHub przez REST API (z ochroną sekretów i detekcją konfliktów SHA). Nie używaj do .env, kluczy ani baz SQLite.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Bezpieczna ścieżka względna pliku w repozytorium.' },
        content: { type: 'string', description: 'Pełna treść UTF-8 pliku do zapisania.' },
        commitMessage: { type: 'string', description: 'Opis commita.' },
        expectedSha: {
          type: 'string',
          description: 'Opcjonalny oczekiwany SHA zdalnego pliku dla bezpiecznej detekcji konfliktów.',
        },
      },
      required: ['path', 'content', 'commitMessage'],
    },
  },
  {
    type: 'function',
    name: 'github_list_commits',
    description: 'Zwraca ostatnie commity z domyślnej gałęzi repozytorium GitHub.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Liczba commitów do pobrania (1–30, domyślnie 10).' },
      },
    },
  },
  {
    type: 'function',
    name: 'github_list_branches',
    description: 'Zwraca listę gałęzi (branches) w repozytorium GitHub wraz z SHA i flagą ochrony.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'github_list_issues',
    description: 'Zwraca listę zgłoszeń (issues, bez PR) w repozytorium GitHub.',
    parameters: {
      type: 'object',
      properties: {
        state: { type: 'string', enum: ['open', 'closed', 'all'], description: 'Stan zgłoszeń.' },
        limit: { type: 'number', description: 'Liczba wyników (1–30).' },
      },
    },
  },
  {
    type: 'function',
    name: 'github_create_issue',
    description: 'Tworzy nowe zgłoszenie (issue) w repozytorium GitHub.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Tytuł zgłoszenia.' },
        body: { type: 'string', description: 'Treść zgłoszenia w markdown.' },
        labels: {
          type: 'array',
          items: { type: 'string' },
          description: 'Opcjonalne etykiety.',
        },
      },
      required: ['title', 'body'],
    },
  },
  {
    type: 'function',
    name: 'github_list_pull_requests',
    description: 'Zwraca listę Pull Requestów w repozytorium GitHub.',
    parameters: {
      type: 'object',
      properties: {
        state: { type: 'string', enum: ['open', 'closed', 'all'], description: 'Stan PR.' },
        limit: { type: 'number', description: 'Liczba wyników (1–30).' },
      },
    },
  },
  {
    type: 'function',
    name: 'github_list_workflow_runs',
    description: 'Zwraca ostatnie uruchomienia GitHub Actions (CI/CD).',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Liczba uruchomień (1–30).' },
      },
    },
  },
  {
    type: 'function',
    name: 'github_list_releases',
    description: 'Zwraca ostatnie wydania (releases) w repozytorium GitHub.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Liczba wydań (1–30).' },
      },
    },
  },
  {
    type: 'function',
    name: 'github_set_auto_sync',
    description:
      'Włącza lub wyłącza automatyczne sprawdzanie synchronizacji GitHub w tle (tryb bezpieczny READ_ONLY_TREE_DIFF) oraz opcjonalnie zmienia interwał w sekundach (15–3600).',
    parameters: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean', description: 'Czy auto-sync ma być włączony.' },
        intervalSec: { type: 'number', description: 'Interwał sprawdzania w sekundach (15–3600).' },
      },
      required: ['enabled'],
    },
  },
];

export interface ExecuteMitekGitHubToolOptions {
  request?: typeof fetch;
  cwd?: string;
}

export async function executeMitekGitHubTool(
  name: string,
  args: Record<string, unknown> = {},
  options?: ExecuteMitekGitHubToolOptions
): Promise<unknown> {
  const req = options?.request ?? fetch;
  const cwd = options?.cwd ?? process.cwd();

  switch (name) {
    case 'github_verify_and_status': {
      const verification = await verifyGitHubToken(req, { cwd });
      const autoSync = bastillaGitHubAutoSync.getStatus();
      return { verification, autoSync };
    }
    case 'github_sync_check': {
      return await compareWorkspaceWithGitHub({ cwd, request: req });
    }
    case 'github_list_files': {
      return await listGitHubFiles(typeof args.path === 'string' ? args.path : '', req);
    }
    case 'github_read_file': {
      return await readGitHubFile(typeof args.path === 'string' ? args.path : '', req);
    }
    case 'github_write_file': {
      return await writeGitHubFile(
        typeof args.path === 'string' ? args.path : '',
        typeof args.content === 'string' ? args.content : '',
        typeof args.commitMessage === 'string' ? args.commitMessage : 'Update via Bastilla Mitek',
        typeof args.expectedSha === 'string' ? args.expectedSha : undefined,
        req
      );
    }
    case 'github_list_commits': {
      return await listGitHubCommits(typeof args.limit === 'number' ? args.limit : 10, req);
    }
    case 'github_list_branches': {
      return await listGitHubBranches(req);
    }
    case 'github_list_issues': {
      const st = args.state === 'closed' || args.state === 'all' ? args.state : 'open';
      return await listGitHubIssues(st, typeof args.limit === 'number' ? args.limit : 15, req);
    }
    case 'github_create_issue': {
      const labels = Array.isArray(args.labels)
        ? args.labels.filter((l): l is string => typeof l === 'string')
        : [];
      return await createGitHubIssue(
        typeof args.title === 'string' ? args.title : '',
        typeof args.body === 'string' ? args.body : '',
        labels,
        req
      );
    }
    case 'github_list_pull_requests': {
      const st = args.state === 'closed' || args.state === 'all' ? args.state : 'open';
      return await listGitHubPullRequests(st, typeof args.limit === 'number' ? args.limit : 15, req);
    }
    case 'github_list_workflow_runs': {
      return await listGitHubWorkflowRuns(typeof args.limit === 'number' ? args.limit : 10, req);
    }
    case 'github_list_releases': {
      return await listGitHubReleases(typeof args.limit === 'number' ? args.limit : 10, req);
    }
    case 'github_set_auto_sync': {
      const enabled = Boolean(args.enabled);
      const intervalSec = typeof args.intervalSec === 'number' ? args.intervalSec : undefined;
      return bastillaGitHubAutoSync.setEnabled(enabled, intervalSec);
    }
    default:
      return { ok: false, error: `Nieznane narzędzie GitHub: ${name}` };
  }
}
