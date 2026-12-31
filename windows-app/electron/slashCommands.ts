import type { ToolName } from '../shared/types';

export type ParsedSlashCommand =
  | { kind: 'none' }
  | { kind: 'help' }
  | { kind: 'clear' }
  | { kind: 'invalid'; message: string }
  | {
      kind: 'tool';
      slash: string;
      toolName: ToolName;
      args: Record<string, unknown>;
    };

export const SLASH_COMMANDS_HELP_MD = `### Dostępne komendy bezpośrednie (działają również bez klucza API)

| Komenda | Działanie |
| --- | --- |
| \`/ps <polecenie>\` | Uruchamia polecenie w **PowerShell** (np. \`/ps Get-Volume\`) |
| \`/cmd <polecenie>\` | Uruchamia polecenie w **CMD** (np. \`/cmd ipconfig /all\`) |
| \`/sysinfo\` | Pełna diagnostyka komputera (CPU, RAM, OS, dyski, sieć, uptime) |
| \`/ls [ścieżka]\` | Lista plików i folderów w podanej lub bieżącej lokalizacji |
| \`/read <ścieżka>\` | Podgląd zawartości pliku tekstowego |
| \`/open <ścieżka_lub_url>\` | Otwiera aplikację, folder, dokument lub adres URL w Windows |
| \`/procs [filtr]\` | Lista uruchomionych procesów (opcjonalnie filtr po nazwie) |
| \`/clear\` | Czyści historię bieżącej rozmowy |
| \`/help\` | Wyświetla tę listę poleceń |

> **Wskazówka:** Aby wydawać złożone polecenia językiem naturalnym (np. *„znajdź największe pliki w Pobranych i podsumuj”*), skonfiguruj w **Ustawieniach** klucz **Google Gemini**, serwer **OpenAI / vLLM / Ollama** albo most **SYSTEM 2810**.`;

export function parseSlashCommand(input: string): ParsedSlashCommand {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) {
    return { kind: 'none' };
  }

  const spaceIdx = trimmed.search(/\s/);
  const cmd = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase();
  const rest = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();

  switch (cmd) {
    case '/help':
    case '/?':
      return { kind: 'help' };

    case '/clear':
      return { kind: 'clear' };

    case '/ps':
    case '/powershell':
      if (!rest) {
        return { kind: 'invalid', message: 'Użycie: `/ps <polecenie PowerShell>` (np. `/ps Get-Process | Select -First 10`).' };
      }
      return {
        kind: 'tool',
        slash: '/ps',
        toolName: 'run_powershell',
        args: { command: rest },
      };

    case '/cmd':
      if (!rest) {
        return { kind: 'invalid', message: 'Użycie: `/cmd <polecenie CMD>` (np. `/cmd dir C:\\`).' };
      }
      return {
        kind: 'tool',
        slash: '/cmd',
        toolName: 'run_cmd',
        args: { command: rest },
      };

    case '/sysinfo':
      return {
        kind: 'tool',
        slash: '/sysinfo',
        toolName: 'system_info',
        args: {},
      };

    case '/ls':
    case '/dir':
      return {
        kind: 'tool',
        slash: '/ls',
        toolName: 'list_directory',
        args: rest ? { path: rest } : {},
      };

    case '/read':
    case '/cat':
      if (!rest) {
        return { kind: 'invalid', message: 'Użycie: `/read <ścieżka_do_pliku>`.' };
      }
      return {
        kind: 'tool',
        slash: '/read',
        toolName: 'read_file',
        args: { path: rest },
      };

    case '/open':
      if (!rest) {
        return { kind: 'invalid', message: 'Użycie: `/open <ścieżka_folderu_aplikacji_lub_url>`.' };
      }
      return {
        kind: 'tool',
        slash: '/open',
        toolName: 'open_path_or_url',
        args: { target: rest },
      };

    case '/procs':
    case '/pslist':
      return {
        kind: 'tool',
        slash: '/procs',
        toolName: 'list_processes',
        args: rest ? { filter: rest } : {},
      };

    default:
      return {
        kind: 'invalid',
        message: `Nieznana komenda \`${cmd}\`. Wpisz \`/help\`, aby zobaczyć listę obsługiwanych komend.`,
      };
  }
}
