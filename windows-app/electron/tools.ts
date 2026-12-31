import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ToolName } from '../shared/types';

export interface ToolSchemaDefinition {
  name: ToolName;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string; enum?: string[] }>;
    required?: string[];
  };
}

export interface ToolRuntimeHooks {
  openExternal?: (url: string) => Promise<void>;
  openPath?: (targetPath: string) => Promise<string>;
  clipboardRead?: () => string;
  clipboardWrite?: (text: string) => void;
  fetchImpl?: typeof fetch;
  platform?: NodeJS.Platform;
}

export interface ToolExecutionContext {
  workingDirectory: string;
  signal?: AbortSignal;
  hooks?: ToolRuntimeHooks;
}

export interface ToolExecutionResult {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  summary: string;
  durationMs: number;
}

const MAX_OUTPUT_CHARS = 32_000;
const MAX_READ_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;

export const WINDOWS_TOOL_DEFINITIONS: ToolSchemaDefinition[] = [
  {
    name: 'run_powershell',
    description:
      'Wykonuje polecenie lub krótki skrypt w Windows PowerShell i zwraca stdout, stderr oraz kod wyjścia.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Polecenie lub skrypt PowerShell do uruchomienia.' },
        cwd: { type: 'string', description: 'Opcjonalny katalog roboczy.' },
        timeoutMs: { type: 'number', description: 'Limit czasu w milisekundach (domyślnie 30000, maks. 120000).' },
      },
      required: ['command'],
    },
  },
  {
    name: 'run_cmd',
    description: 'Wykonuje polecenie w wierszu poleceń Windows (cmd.exe /c).',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Polecenie CMD do uruchomienia.' },
        cwd: { type: 'string', description: 'Opcjonalny katalog roboczy.' },
        timeoutMs: { type: 'number', description: 'Limit czasu w milisekundach (domyślnie 30000, maks. 120000).' },
      },
      required: ['command'],
    },
  },
  {
    name: 'system_info',
    description: 'Zwraca pełną diagnostykę komputera: OS, CPU, RAM, dyski, uptime i aktywne interfejsy sieciowe.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'list_processes',
    description: 'Zwraca listę uruchomionych procesów w systemie, opcjonalnie przefiltrowaną po nazwie.',
    parameters: {
      type: 'object',
      properties: {
        filter: { type: 'string', description: 'Opcjonalny fragment nazwy procesu (case-insensitive).' },
        limit: { type: 'number', description: 'Maksymalna liczba procesów na liście (domyślnie 40).' },
      },
    },
  },
  {
    name: 'list_directory',
    description: 'Wyświetla listę plików i podkatalogów w podanej ścieżce (domyślnie katalog roboczy).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Ścieżka katalogu (absolutna lub względna do katalogu roboczego).' },
      },
    },
  },
  {
    name: 'read_file',
    description: 'Odczytuje zawartość pliku tekstowego (limit 256 KB).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Ścieżka do pliku.' },
        maxChars: { type: 'number', description: 'Opcjonalny limit zwracanych znaków (domyślnie 24000).' },
      },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    description: 'Tworzy nowy plik tekstowy lub nadpisuje istniejący (automatycznie tworzy brakujące foldery).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Docelowa ścieżka pliku.' },
        content: { type: 'string', description: 'Pełna treść tekstowa do zapisania.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'search_files',
    description: 'Wyszukuje pliki po fragmencie nazwy lub wzorcu glob (*, ?) w katalogu i podkatalogach.',
    parameters: {
      type: 'object',
      properties: {
        directory: { type: 'string', description: 'Katalog startowy (domyślnie katalog roboczy).' },
        pattern: { type: 'string', description: 'Fragment nazwy lub wzorzec np. *.pdf, raport*.' },
        maxResults: { type: 'number', description: 'Limit wyników (domyślnie 50, maks. 200).' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'open_path_or_url',
    description: 'Otwiera aplikację, dokument, folder lub adres URL (http/https) w systemie Windows.',
    parameters: {
      type: 'object',
      properties: {
        target: { type: 'string', description: 'Ścieżka pliku/folderu albo adres URL.' },
      },
      required: ['target'],
    },
  },
  {
    name: 'clipboard_read',
    description: 'Odczytuje aktualną zawartość tekstową schowka systemowego.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'clipboard_write',
    description: 'Zapisuje podany tekst do schowka systemowego Windows.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Tekst do skopiowania do schowka.' },
      },
      required: ['text'],
    },
  },
  {
    name: 'http_request',
    description: 'Wykonuje bezpieczne zapytanie HTTP GET/POST/PUT/DELETE do podanego adresu URL.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Pełny adres URL (http:// lub https://).' },
        method: { type: 'string', description: 'Metoda HTTP.', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        body: { type: 'string', description: 'Opcjonalne ciało żądania (np. JSON jako tekst).' },
        contentType: { type: 'string', description: 'Opcjonalny nagłówek Content-Type (domyślnie application/json).' },
      },
      required: ['url'],
    },
  },
];

function truncateOutput(text: string, limit = MAX_OUTPUT_CHARS): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}\n\n... [przycięto ${text.length - limit} znaków]`;
}

export function resolveSafePath(inputPath: string | undefined, workingDirectory: string): string {
  const raw = (inputPath ?? '').trim();
  if (!raw || raw === '.') return path.resolve(workingDirectory);
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    return path.resolve(os.homedir(), raw.slice(2));
  }
  return path.resolve(workingDirectory, raw);
}

function clampTimeout(raw: unknown): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? raw : DEFAULT_TIMEOUT_MS;
  return Math.max(1_000, Math.min(MAX_TIMEOUT_MS, Math.round(n)));
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let u = 0;
  while (val >= 1024 && u < units.length - 1) {
    val /= 1024;
    u++;
  }
  return `${val.toFixed(u === 0 ? 0 : 2)} ${units[u]}`;
}

function runProcess(
  executable: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean; aborted: boolean }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const child = spawn(executable, args, {
      cwd: fs.existsSync(cwd) ? cwd : os.homedir(),
      windowsHide: true,
      env: process.env,
    });

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve({
        exitCode,
        stdout: truncateOutput(stdout.trimEnd()),
        stderr: truncateOutput(stderr.trimEnd()),
        timedOut,
        aborted,
      });
    };

    const killChild = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 1500).unref();
    };

    const onAbort = () => {
      aborted = true;
      killChild();
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killChild();
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_CHARS * 1.5) {
        stdout += chunk.toString('utf8');
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_CHARS * 1.5) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (err) => {
      stderr = stderr ? `${stderr}\n${err.message}` : err.message;
      finish(-1);
    });

    child.on('close', (code) => {
      finish(code);
    });
  });
}

function globToRegex(pattern: string): RegExp {
  const trimmed = pattern.trim();
  const hasWildcard = trimmed.includes('*') || trimmed.includes('?');
  const escaped = trimmed.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(hasWildcard ? `^${escaped}$` : escaped, 'i');
}

async function getDiskReport(platform: NodeJS.Platform, cwd: string, signal?: AbortSignal): Promise<string> {
  if (platform === 'win32') {
    const ps = await runProcess(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-PSDrive -PSProvider FileSystem | Select-Object Name,@{N="UsedGB";E={[math]::Round($_.Used/1GB,2)}},@{N="FreeGB";E={[math]::Round($_.Free/1GB,2)}} | Format-Table -AutoSize | Out-String -Width 140',
      ],
      cwd,
      8_000,
      signal
    );
    if (ps.exitCode === 0 && ps.stdout.trim()) return ps.stdout.trim();
    return '(nie udało się pobrać listy dysków PowerShell)';
  }
  const df = await runProcess('df', ['-h', '--output=source,size,used,avail,pcent,target'], cwd, 5_000, signal);
  return df.exitCode === 0 && df.stdout ? df.stdout : '(brak danych o dyskach)';
}

export async function executeTool(
  toolName: ToolName,
  args: Record<string, unknown>,
  ctx: ToolExecutionContext
): Promise<ToolExecutionResult> {
  const started = Date.now();
  const platform = ctx.hooks?.platform ?? process.platform;
  const cwd = resolveSafePath(typeof args.cwd === 'string' ? args.cwd : undefined, ctx.workingDirectory);

  try {
    switch (toolName) {
      case 'run_powershell': {
        const command = typeof args.command === 'string' ? args.command.trim() : '';
        if (!command) {
          return {
            ok: false,
            exitCode: 1,
            stdout: '',
            stderr: 'Brak polecenia PowerShell (parametr command jest pusty).',
            summary: 'Błąd: puste polecenie PowerShell.',
            durationMs: Date.now() - started,
          };
        }
        const timeoutMs = clampTimeout(args.timeoutMs);
        const res =
          platform === 'win32'
            ? await runProcess(
                'powershell.exe',
                [
                  '-NoProfile',
                  '-NonInteractive',
                  '-ExecutionPolicy',
                  'Bypass',
                  '-Command',
                  `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${command}`,
                ],
                cwd,
                timeoutMs,
                ctx.signal
              )
            : await runProcess('bash', ['-lc', command], cwd, timeoutMs, ctx.signal);

        const suffix = res.aborted
          ? '\n[Przerwano przez operatora]'
          : res.timedOut
            ? `\n[Przekroczono limit czasu ${timeoutMs} ms]`
            : '';
        const ok = !res.aborted && !res.timedOut && res.exitCode === 0;
        return {
          ok,
          exitCode: res.exitCode,
          stdout: res.stdout,
          stderr: `${res.stderr}${suffix}`.trim(),
          summary: ok ? `PowerShell zakończony (kod 0).` : `PowerShell zakończony z kodem ${res.exitCode ?? 'null'}.`,
          durationMs: Date.now() - started,
        };
      }

      case 'run_cmd': {
        const command = typeof args.command === 'string' ? args.command.trim() : '';
        if (!command) {
          return {
            ok: false,
            exitCode: 1,
            stdout: '',
            stderr: 'Brak polecenia CMD (parametr command jest pusty).',
            summary: 'Błąd: puste polecenie CMD.',
            durationMs: Date.now() - started,
          };
        }
        const timeoutMs = clampTimeout(args.timeoutMs);
        const res =
          platform === 'win32'
            ? await runProcess('cmd.exe', ['/d', '/s', '/c', `chcp 65001>nul & ${command}`], cwd, timeoutMs, ctx.signal)
            : await runProcess('sh', ['-c', command], cwd, timeoutMs, ctx.signal);

        const suffix = res.aborted
          ? '\n[Przerwano przez operatora]'
          : res.timedOut
            ? `\n[Przekroczono limit czasu ${timeoutMs} ms]`
            : '';
        const ok = !res.aborted && !res.timedOut && res.exitCode === 0;
        return {
          ok,
          exitCode: res.exitCode,
          stdout: res.stdout,
          stderr: `${res.stderr}${suffix}`.trim(),
          summary: ok ? `CMD zakończony (kod 0).` : `CMD zakończony z kodem ${res.exitCode ?? 'null'}.`,
          durationMs: Date.now() - started,
        };
      }

      case 'system_info': {
        const cpus = os.cpus();
        const totalMem = os.totalmem();
        const freeMem = os.freemem();
        const usedMem = totalMem - freeMem;
        const uptimeHours = (os.uptime() / 3600).toFixed(2);
        const nets = os.networkInterfaces();
        const netLines: string[] = [];
        for (const [name, addrs] of Object.entries(nets)) {
          for (const a of addrs ?? []) {
            if (!a.internal && a.family === 'IPv4') {
              netLines.push(`  - ${name}: ${a.address} (MAC: ${a.mac})`);
            }
          }
        }
        const disks = await getDiskReport(platform, cwd, ctx.signal);
        const report = [
          `Host: ${os.hostname()} (${os.userInfo().username})`,
          `System: ${os.type()} ${os.release()} (${os.arch()} / platforma: ${platform})`,
          `CPU: ${cpus[0]?.model ?? 'nieznany'} × ${cpus.length} wątków`,
          `RAM: ${formatBytes(usedMem)} użyte / ${formatBytes(totalMem)} łącznie (wolne: ${formatBytes(freeMem)})`,
          `Uptime: ${uptimeHours} godz.`,
          `Katalog roboczy: ${ctx.workingDirectory}`,
          `Sieć (IPv4):`,
          ...(netLines.length > 0 ? netLines : ['  - brak aktywnych interfejsów zewnętrznych IPv4']),
          '',
          'Dyski:',
          disks,
        ].join('\n');

        return {
          ok: true,
          exitCode: 0,
          stdout: report,
          stderr: '',
          summary: `Diagnostyka hosta ${os.hostname()} pobrana pomyślnie.`,
          durationMs: Date.now() - started,
        };
      }

      case 'list_processes': {
        const filter = typeof args.filter === 'string' ? args.filter.trim().toLowerCase() : '';
        const limit = Math.max(5, Math.min(150, typeof args.limit === 'number' ? Math.round(args.limit) : 40));

        if (platform === 'win32') {
          const psCmd = `Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 200 Id,ProcessName,@{N='MemMB';E={[math]::Round($_.WorkingSet64/1MB,1)}},CPU | ConvertTo-Json -Compress`;
          const res = await runProcess(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-Command', psCmd],
            cwd,
            15_000,
            ctx.signal
          );
          if (res.exitCode !== 0) {
            return {
              ok: false,
              exitCode: res.exitCode,
              stdout: res.stdout,
              stderr: res.stderr || 'Nie udało się pobrać listy procesów.',
              summary: 'Błąd pobierania procesów.',
              durationMs: Date.now() - started,
            };
          }
          try {
            const parsed = JSON.parse(res.stdout || '[]');
            const arr = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{
              Id?: number;
              ProcessName?: string;
              MemMB?: number;
              CPU?: number;
            }>;
            const filtered = arr
              .filter((p) => !filter || String(p.ProcessName ?? '').toLowerCase().includes(filter))
              .slice(0, limit);
            const lines = [
              'PID      | RAM (MB) | Nazwa procesu',
              '---------+----------+--------------------------------',
              ...filtered.map(
                (p) =>
                  `${String(p.Id ?? '').padEnd(8)} | ${String(p.MemMB ?? 0).padStart(8)} | ${String(p.ProcessName ?? '')}`
              ),
            ];
            return {
              ok: true,
              exitCode: 0,
              stdout: lines.join('\n'),
              stderr: '',
              summary: `Znaleziono ${filtered.length} procesów${filter ? ` (filtr: "${filter}")` : ''}.`,
              durationMs: Date.now() - started,
            };
          } catch {
            return {
              ok: true,
              exitCode: 0,
              stdout: res.stdout,
              stderr: '',
              summary: 'Pobrano listę procesów.',
              durationMs: Date.now() - started,
            };
          }
        } else {
          const res = await runProcess('ps', ['-eo', 'pid,pmem,comm', '--sort=-pmem'], cwd, 10_000, ctx.signal);
          const rows = res.stdout.split('\n');
          const header = rows[0] ?? 'PID %MEM COMMAND';
          const body = rows
            .slice(1)
            .filter((line) => line.trim() && (!filter || line.toLowerCase().includes(filter)))
            .slice(0, limit);
          return {
            ok: res.exitCode === 0,
            exitCode: res.exitCode,
            stdout: [header, ...body].join('\n'),
            stderr: res.stderr,
            summary: `Znaleziono ${body.length} procesów${filter ? ` (filtr: "${filter}")` : ''}.`,
            durationMs: Date.now() - started,
          };
        }
      }

      case 'list_directory': {
        const target = resolveSafePath(typeof args.path === 'string' ? args.path : undefined, ctx.workingDirectory);
        const entries = await fs.promises.readdir(target, { withFileTypes: true });
        entries.sort((a, b) => {
          if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
          return a.name.localeCompare(b.name);
        });

        const limited = entries.slice(0, 200);
        const lines: string[] = [`Katalog: ${target} (${entries.length} elementów)`, ''];
        for (const entry of limited) {
          const full = path.join(target, entry.name);
          let sizeStr = '<DIR>';
          if (!entry.isDirectory()) {
            try {
              const st = await fs.promises.stat(full);
              sizeStr = formatBytes(st.size);
            } catch {
              sizeStr = '?';
            }
          }
          const icon = entry.isDirectory() ? '[DIR] ' : '[FILE]';
          lines.push(`${icon} ${sizeStr.padStart(10)}  ${entry.name}`);
        }
        if (entries.length > limited.length) {
          lines.push(`... oraz jeszcze ${entries.length - limited.length} elementów.`);
        }

        return {
          ok: true,
          exitCode: 0,
          stdout: lines.join('\n'),
          stderr: '',
          summary: `Wylistowano ${entries.length} elementów w ${target}.`,
          durationMs: Date.now() - started,
        };
      }

      case 'read_file': {
        const target = resolveSafePath(typeof args.path === 'string' ? args.path : '', ctx.workingDirectory);
        const st = await fs.promises.stat(target);
        if (st.isDirectory()) {
          return {
            ok: false,
            exitCode: 1,
            stdout: '',
            stderr: `Ścieżka jest katalogiem, a nie plikiem: ${target}`,
            summary: 'Błąd: wskazano katalog zamiast pliku.',
            durationMs: Date.now() - started,
          };
        }
        const fh = await fs.promises.open(target, 'r');
        try {
          const readLen = Math.min(st.size, MAX_READ_BYTES);
          const buf = Buffer.alloc(readLen);
          await fh.read(buf, 0, readLen, 0);
          const maxChars =
            typeof args.maxChars === 'number' && Number.isFinite(args.maxChars)
              ? Math.max(200, Math.min(MAX_OUTPUT_CHARS, Math.round(args.maxChars)))
              : 24_000;
          let text = buf.toString('utf8');
          const truncatedNote =
            st.size > MAX_READ_BYTES ? `\n\n... [plik ma ${formatBytes(st.size)}, pokazano pierwsze 256 KB]` : '';
          text = truncateOutput(text, maxChars) + truncatedNote;
          return {
            ok: true,
            exitCode: 0,
            stdout: text,
            stderr: '',
            summary: `Odczytano plik ${path.basename(target)} (${formatBytes(st.size)}).`,
            durationMs: Date.now() - started,
          };
        } finally {
          await fh.close();
        }
      }

      case 'write_file': {
        const rawPath = typeof args.path === 'string' ? args.path.trim() : '';
        if (!rawPath) {
          return {
            ok: false,
            exitCode: 1,
            stdout: '',
            stderr: 'Brak docelowej ścieżki pliku (parametr path).',
            summary: 'Błąd: brak ścieżki.',
            durationMs: Date.now() - started,
          };
        }
        const content = typeof args.content === 'string' ? args.content : '';
        const target = resolveSafePath(rawPath, ctx.workingDirectory);
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        await fs.promises.writeFile(target, content, 'utf8');
        return {
          ok: true,
          exitCode: 0,
          stdout: `Zapisano plik: ${target}\nRozmiar: ${formatBytes(Buffer.byteLength(content, 'utf8'))}`,
          stderr: '',
          summary: `Zapisano ${target}.`,
          durationMs: Date.now() - started,
        };
      }

      case 'search_files': {
        const pattern = typeof args.pattern === 'string' ? args.pattern.trim() : '';
        if (!pattern) {
          return {
            ok: false,
            exitCode: 1,
            stdout: '',
            stderr: 'Parametr pattern jest wymagany.',
            summary: 'Błąd: brak wzorca wyszukiwania.',
            durationMs: Date.now() - started,
          };
        }
        const baseDir = resolveSafePath(
          typeof args.directory === 'string' ? args.directory : undefined,
          ctx.workingDirectory
        );
        const maxResults = Math.max(1, Math.min(200, typeof args.maxResults === 'number' ? Math.round(args.maxResults) : 50));
        const matcher = globToRegex(pattern);
        const matches: string[] = [];
        const skipped = new Set(['node_modules', '.git', '$Recycle.Bin', 'System Volume Information']);
        let visitedDirs = 0;
        const MAX_DIRS = 2000;

        const queue: Array<{ dir: string; depth: number }> = [{ dir: baseDir, depth: 0 }];
        while (queue.length > 0 && matches.length < maxResults && visitedDirs < MAX_DIRS) {
          if (ctx.signal?.aborted) break;
          const item = queue.shift()!;
          visitedDirs++;
          let entries: fs.Dirent[];
          try {
            entries = await fs.promises.readdir(item.dir, { withFileTypes: true });
          } catch {
            continue;
          }
          for (const entry of entries) {
            if (matches.length >= maxResults) break;
            const full = path.join(item.dir, entry.name);
            if (matcher.test(entry.name)) {
              matches.push(full);
            }
            if (entry.isDirectory() && item.depth < 6 && !skipped.has(entry.name)) {
              queue.push({ dir: full, depth: item.depth + 1 });
            }
          }
        }

        const out =
          matches.length > 0
            ? matches.join('\n')
            : `Brak wyników pasujących do "${pattern}" w ${baseDir}.`;
        return {
          ok: true,
          exitCode: 0,
          stdout: out,
          stderr: '',
          summary: `Znaleziono ${matches.length} plików dla wzorca "${pattern}".`,
          durationMs: Date.now() - started,
        };
      }

      case 'open_path_or_url': {
        const target = typeof args.target === 'string' ? args.target.trim() : '';
        if (!target) {
          return {
            ok: false,
            exitCode: 1,
            stdout: '',
            stderr: 'Parametr target jest wymagany.',
            summary: 'Błąd: brak celu do otwarcia.',
            durationMs: Date.now() - started,
          };
        }
        const isUrl = /^https?:\/\//i.test(target);
        if (isUrl) {
          if (ctx.hooks?.openExternal) {
            await ctx.hooks.openExternal(target);
          } else {
            return {
              ok: false,
              exitCode: 1,
              stdout: '',
              stderr: 'Brak handlera powłoki do otwarcia adresu URL.',
              summary: 'Nie można otworzyć URL poza powłoką desktopową.',
              durationMs: Date.now() - started,
            };
          }
          return {
            ok: true,
            exitCode: 0,
            stdout: `Otwarto adres URL w domyślnej przeglądarce: ${target}`,
            stderr: '',
            summary: `Otwarto ${target}.`,
            durationMs: Date.now() - started,
          };
        }

        const resolved = resolveSafePath(target, ctx.workingDirectory);
        if (ctx.hooks?.openPath) {
          const errMsg = await ctx.hooks.openPath(resolved);
          if (errMsg) {
            return {
              ok: false,
              exitCode: 1,
              stdout: '',
              stderr: errMsg,
              summary: `Nie udało się otworzyć: ${resolved}`,
              durationMs: Date.now() - started,
            };
          }
          return {
            ok: true,
            exitCode: 0,
            stdout: `Otwarto w systemie: ${resolved}`,
            stderr: '',
            summary: `Otwarto ${resolved}.`,
            durationMs: Date.now() - started,
          };
        }

        return {
          ok: false,
          exitCode: 1,
          stdout: '',
          stderr: 'Brak handlera powłoki do otwierania ścieżek lokalnych.',
          summary: 'Nie można otworzyć ścieżki poza powłoką desktopową.',
          durationMs: Date.now() - started,
        };
      }

      case 'clipboard_read': {
        if (!ctx.hooks?.clipboardRead) {
          return {
            ok: false,
            exitCode: 1,
            stdout: '',
            stderr: 'Schowek systemowy jest niedostępny w tym środowisku.',
            summary: 'Brak dostępu do schowka.',
            durationMs: Date.now() - started,
          };
        }
        const text = ctx.hooks.clipboardRead();
        return {
          ok: true,
          exitCode: 0,
          stdout: truncateOutput(text || '(schowek jest pusty)'),
          stderr: '',
          summary: `Odczytano schowek (${text.length} znaków).`,
          durationMs: Date.now() - started,
        };
      }

      case 'clipboard_write': {
        if (!ctx.hooks?.clipboardWrite) {
          return {
            ok: false,
            exitCode: 1,
            stdout: '',
            stderr: 'Schowek systemowy jest niedostępny w tym środowisku.',
            summary: 'Brak dostępu do schowka.',
            durationMs: Date.now() - started,
          };
        }
        const text = typeof args.text === 'string' ? args.text : '';
        ctx.hooks.clipboardWrite(text);
        return {
          ok: true,
          exitCode: 0,
          stdout: `Skopiowano do schowka (${text.length} znaków).`,
          stderr: '',
          summary: `Zapisano ${text.length} znaków do schowka.`,
          durationMs: Date.now() - started,
        };
      }

      case 'http_request': {
        const urlStr = typeof args.url === 'string' ? args.url.trim() : '';
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(urlStr);
        } catch {
          return {
            ok: false,
            exitCode: 1,
            stdout: '',
            stderr: `Nieprawidłowy adres URL: ${urlStr}`,
            summary: 'Błąd: nieprawidłowy URL.',
            durationMs: Date.now() - started,
          };
        }
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          return {
            ok: false,
            exitCode: 1,
            stdout: '',
            stderr: `Dozwolone są wyłącznie protokoły http:// i https:// (otrzymano: ${parsedUrl.protocol}).`,
            summary: 'Błąd: niedozwolony protokół.',
            durationMs: Date.now() - started,
          };
        }

        const method = typeof args.method === 'string' ? args.method.toUpperCase() : 'GET';
        const allowedMethods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
        if (!allowedMethods.has(method)) {
          return {
            ok: false,
            exitCode: 1,
            stdout: '',
            stderr: `Nieobsługiwana metoda HTTP: ${method}`,
            summary: 'Błąd: nieobsługiwana metoda HTTP.',
            durationMs: Date.now() - started,
          };
        }

        const fetchFn = ctx.hooks?.fetchImpl ?? fetch;
        const headers: Record<string, string> = {
          'User-Agent': 'Bastilla-Desktop-2810/1.0',
        };
        let body: string | undefined;
        if (typeof args.body === 'string' && method !== 'GET') {
          body = args.body;
          headers['Content-Type'] =
            typeof args.contentType === 'string' && args.contentType.trim()
              ? args.contentType.trim()
              : 'application/json';
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 20_000);
        const onParentAbort = () => controller.abort();
        ctx.signal?.addEventListener('abort', onParentAbort, { once: true });

        try {
          const resp = await fetchFn(parsedUrl.toString(), {
            method,
            headers,
            body,
            signal: controller.signal,
          });
          const text = await resp.text();
          return {
            ok: resp.ok,
            exitCode: resp.ok ? 0 : resp.status,
            stdout: truncateOutput(`HTTP ${resp.status} ${resp.statusText}\n\n${text}`),
            stderr: resp.ok ? '' : `Serwer zwrócił status ${resp.status} ${resp.statusText}`,
            summary: `${method} ${parsedUrl.host} → HTTP ${resp.status}`,
            durationMs: Date.now() - started,
          };
        } finally {
          clearTimeout(timeout);
          ctx.signal?.removeEventListener('abort', onParentAbort);
        }
      }

      default:
        return {
          ok: false,
          exitCode: 1,
          stdout: '',
          stderr: `Nieznane narzędzie: ${String(toolName)}`,
          summary: `Nieznane narzędzie: ${String(toolName)}`,
          durationMs: Date.now() - started,
        };
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      exitCode: 1,
      stdout: '',
      stderr: msg,
      summary: `Błąd wykonania ${toolName}: ${msg}`,
      durationMs: Date.now() - started,
    };
  }
}
