import type { ExecutionMode, ToolName, ToolRiskLevel } from '../shared/types';

export interface RiskAssessment {
  level: ToolRiskLevel;
  reason?: string;
}

const READ_ONLY_TOOLS = new Set<ToolName>([
  'system_info',
  'list_directory',
  'read_file',
  'list_processes',
  'search_files',
  'clipboard_read',
]);

const DESTRUCTIVE_PATTERNS: Array<{ regex: RegExp; reason: string }> = [
  { regex: /(^|[;&|\s])format(\.com|\.exe)?\s+[a-z]:/i, reason: 'Formatowanie woluminu/dysku (format)' },
  { regex: /(^|[;&|\s])diskpart(\.exe)?\b/i, reason: 'Modyfikacja partycji dysku (diskpart)' },
  { regex: /\bclear-disk\b|\binitialize-disk\b|\bformat-volume\b/i, reason: 'Niszcząca operacja dyskowa PowerShell' },
  {
    regex: /\b(remove-item|ri|rm|del)\b[^\n]*(-recurse|-r)\b[^\n]*(-force|-fo)\b[^\n]*([a-z]:\\(\s|$|["']|windows|users|program\s*files)|\/(\s|$))/i,
    reason: 'Rekurencyjne wymuszone usuwanie katalogu systemowego lub dysku',
  },
  {
    regex: /\b(remove-item|ri|rm|del)\b[^\n]*([a-z]:\\(\s|$|["']|windows|program\s*files))[^\n]*(-recurse|-r)/i,
    reason: 'Rekurencyjne usuwanie chronionej ścieżki systemowej',
  },
  {
    regex: /\b(rd|rmdir)\b[^\n]*\/s[^\n]*\/q[^\n]*([a-z]:\\(\s|$|["']|windows|users|program\s*files))/i,
    reason: 'Masowe usuwanie katalogów (rd /s /q na dysku/ścieżce systemowej)',
  },
  {
    regex: /\bdel\b[^\n]*\/f[^\n]*\/s[^\n]*\/q[^\n]*([a-z]:\\(\s|$|["']|windows|users|program\s*files))/i,
    reason: 'Masowe wymuszone usuwanie plików (del /f /s /q)',
  },
  { regex: /\brm\s+-rf\s+\/(\s|$|\*)/i, reason: 'Rekurencyjne usuwanie katalogu głównego (/)' },
  {
    regex: /\bshutdown(\.exe)?\b[^\n]*(\/p|\/s|\/r|\/f|-p|-s|-r)/i,
    reason: 'Wyłączenie lub natychmiastowy restart systemu (shutdown)',
  },
  {
    regex: /\b(stop-computer|restart-computer)\b/i,
    reason: 'Wyłączenie lub restart komputera przez PowerShell',
  },
  { regex: /\bbcdedit(\.exe)?\b/i, reason: 'Modyfikacja konfiguracji rozruchu Windows (bcdedit)' },
  { regex: /\bcipher(\.exe)?\b[^\n]*\/w:/i, reason: 'Nadpisywanie wolnego miejsca na dysku (cipher /w)' },
  {
    regex: /\breg(\.exe)?\s+delete\s+(hklm|hkey_local_machine)\\(system|software|sam|security)/i,
    reason: 'Usuwanie kluczowych gałęzi rejestru Windows (HKLM)',
  },
  {
    regex: /\bmkfs(\.[a-z0-9]+)?\b|\bdd\s+if=.*of=\/dev\//i,
    reason: 'Niskopoziomowe nadpisywanie systemu plików lub urządzenia',
  },
];

const CRITICAL_WRITE_PATHS: RegExp[] = [
  /^[a-z]:\\windows(\\|$)/i,
  /^[a-z]:\\program files( \(x86\))?(\\|$)/i,
  /^[a-z]:\\boot(\\|$)/i,
  /^\/(etc|boot|usr|bin|sbin)(\/|$)/i,
];

export function assessCommandDestructiveness(command: string): string | null {
  const normalized = command.trim();
  if (!normalized) return null;
  for (const rule of DESTRUCTIVE_PATTERNS) {
    if (rule.regex.test(normalized)) {
      return rule.reason;
    }
  }
  return null;
}

export function classifyToolRisk(toolName: ToolName, args: Record<string, unknown>): RiskAssessment {
  if (READ_ONLY_TOOLS.has(toolName)) {
    return { level: 'read-only' };
  }

  if (toolName === 'run_powershell' || toolName === 'run_cmd') {
    const command = typeof args.command === 'string' ? args.command : '';
    const destructiveReason = assessCommandDestructiveness(command);
    if (destructiveReason) {
      return { level: 'destructive', reason: destructiveReason };
    }
    return {
      level: 'mutating',
      reason: toolName === 'run_powershell' ? 'Wykonanie polecenia PowerShell' : 'Wykonanie polecenia CMD',
    };
  }

  if (toolName === 'write_file') {
    const targetPath = typeof args.path === 'string' ? args.path.trim() : '';
    for (const critical of CRITICAL_WRITE_PATHS) {
      if (critical.test(targetPath)) {
        return {
          level: 'destructive',
          reason: `Zapis do chronionej lokalizacji systemowej: ${targetPath}`,
        };
      }
    }
    return { level: 'mutating', reason: 'Zapis lub nadpisanie pliku na dysku' };
  }

  if (toolName === 'open_path_or_url') {
    return { level: 'mutating', reason: 'Otwarcie aplikacji, pliku lub adresu URL w systemie' };
  }

  if (toolName === 'clipboard_write') {
    return { level: 'mutating', reason: 'Nadpisanie zawartości schowka Windows' };
  }

  if (toolName === 'http_request') {
    const method = typeof args.method === 'string' ? args.method.toUpperCase() : 'GET';
    return {
      level: 'mutating',
      reason: `Zewnętrzne żądanie HTTP (${method})`,
    };
  }

  return { level: 'mutating', reason: 'Operacja wykonawcza' };
}

export function requiresApproval(
  risk: RiskAssessment,
  executionMode: ExecutionMode,
  isExplicitOperatorSlash = false
): boolean {
  if (risk.level === 'destructive') {
    // Hard safety invariant: destructive commands ALWAYS require explicit user approval.
    return true;
  }
  if (isExplicitOperatorSlash) {
    // Operator directly typed /ps, /cmd or /open — execute without double-prompting unless destructive.
    return false;
  }
  if (risk.level === 'read-only') {
    return false;
  }
  return executionMode === 'confirm';
}

export function buildCommandPreview(toolName: ToolName, args: Record<string, unknown>): string {
  switch (toolName) {
    case 'run_powershell':
      return `powershell> ${String(args.command ?? '')}`;
    case 'run_cmd':
      return `cmd> ${String(args.command ?? '')}`;
    case 'system_info':
      return 'system_info()';
    case 'list_processes':
      return args.filter ? `list_processes(filter="${String(args.filter)}")` : 'list_processes()';
    case 'list_directory':
      return `list_directory("${String(args.path ?? '.')}")`;
    case 'read_file':
      return `read_file("${String(args.path ?? '')}")`;
    case 'write_file': {
      const contentLen = typeof args.content === 'string' ? args.content.length : 0;
      return `write_file("${String(args.path ?? '')}", ${contentLen} znaków)`;
    }
    case 'search_files':
      return `search_files(dir="${String(args.directory ?? '.')}", pattern="${String(args.pattern ?? '*')}")`;
    case 'open_path_or_url':
      return `open("${String(args.target ?? '')}")`;
    case 'clipboard_read':
      return 'clipboard_read()';
    case 'clipboard_write': {
      const text = String(args.text ?? '');
      const snippet = text.length > 60 ? `${text.slice(0, 60)}…` : text;
      return `clipboard_write("${snippet}")`;
    }
    case 'http_request':
      return `${String(args.method ?? 'GET').toUpperCase()} ${String(args.url ?? '')}`;
    default:
      return `${toolName}(${JSON.stringify(args)})`;
  }
}
