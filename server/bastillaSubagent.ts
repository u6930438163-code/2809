import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { redactConfiguredSecrets } from './security.ts';
import type {
  BastillaSubagentCheckKind,
  BastillaSubagentCheckState,
  BastillaSubagentExecutionEntry,
  BastillaSubagentSnapshotInfo,
  BastillaSubagentTelemetry,
} from './types.ts';

const execFileAsync = promisify(execFile);

const BLOCKED_WORKSPACE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'data',
  '.wrangler',
  '.playwright-cli',
]);

const SENSITIVE_READ_PATTERNS = [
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

const BLOCKED_WRITE_FILES = new Set([
  'metadata.json',
  'package-lock.json',
  'bun.lock',
  'bun.lockb',
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  '.dev.vars',
  '.vault-key',
]);

const ALLOWED_WRITE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.jsonc',
  '.css',
  '.html',
  '.md',
  '.txt',
  '.sh',
  '.yml',
  '.yaml',
  '.sql',
  '.toml',
]);

const MAX_WRITE_BYTES = 128_000;
const MAX_SEARCH_FILE_BYTES = 256_000;
const MAX_SEARCH_FILES = 220;
const MAX_SEARCH_HITS = 60;
const MAX_CHECK_TIMEOUT_MS = 60_000;

interface StoredFileSnapshot {
  changeId: string;
  path: string;
  existedBefore: boolean;
  previousContent: string | null;
  ts: string;
  rolledBack: boolean;
}

export interface WorkspaceMutationEvent {
  relPath: string;
  absPath: string;
  isUiFile: boolean;
  changeId: string;
  action: 'write' | 'patch' | 'rollback';
  revision: number;
  ts: string;
}

function isFrontendUiPath(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  return (
    norm === 'index.html' ||
    norm.startsWith('src/') ||
    norm.startsWith('public/')
  );
}

export function scrubSecretsFromText(input: string): string {
  return redactConfiguredSecrets(input);
}

export function isBlockedProjectRelPath(relPath: string, forWrite = false): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized) return forWrite;
  const parts = normalized.split('/').filter(Boolean);
  for (const part of parts) {
    if (part === '..' || part === '.' || BLOCKED_WORKSPACE_DIRS.has(part)) return true;
  }
  const baseName = (parts[parts.length - 1] || '').toLowerCase();
  if (SENSITIVE_READ_PATTERNS.some((re) => re.test(baseName))) return true;
  if (forWrite) {
    if (BLOCKED_WRITE_FILES.has(baseName)) return true;
    if (baseName.startsWith('.env')) return true;
    const ext = path.extname(baseName);
    if (!ext || !ALLOWED_WRITE_EXTENSIONS.has(ext)) return true;
  }
  return false;
}

export function resolveSafeWritePath(
  rootDir: string,
  rawSubpath: string
): { ok: true; absPath: string; relPath: string } | { ok: false; error: string } {
  const cleanRel = rawSubpath.trim().replace(/^\/+|\/+$/g, '');
  if (!cleanRel || cleanRel.includes('\\') || cleanRel.includes('\0')) {
    return { ok: false, error: 'Nieprawidłowa ścieżka pliku w projekcie.' };
  }
  if (isBlockedProjectRelPath(cleanRel, true)) {
    return {
      ok: false,
      error:
        'Zapis do tej ścieżki lub rozszerzenia jest zablokowany przez politykę bezpieczeństwa AI Studio (.env, .git, data, metadata.json, pliki binarne).',
    };
  }

  let realRoot: string;
  try {
    realRoot = fs.realpathSync(rootDir);
  } catch {
    return { ok: false, error: 'Nie znaleziono katalogu roboczego projektu.' };
  }

  const candidate = path.resolve(realRoot, cleanRel);
  if (!candidate.startsWith(realRoot + path.sep)) {
    return { ok: false, error: 'Ścieżka wykracza poza katalog projektu AI Studio.' };
  }

  // Verify nearest existing ancestor does not escape via symlink
  let probe = candidate;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  try {
    const realAncestor = fs.realpathSync(probe);
    if (realAncestor !== realRoot && !realAncestor.startsWith(realRoot + path.sep)) {
      return { ok: false, error: 'Wykryto dowiązanie symboliczne poza katalog projektu.' };
    }
  } catch {
    return { ok: false, error: 'Nie udało się zweryfikować bezpieczeństwa ścieżki docelowej.' };
  }

  return { ok: true, absPath: candidate, relPath: cleanRel };
}

export interface WorkspaceSearchHit {
  file: string;
  line: number;
  preview: string;
}

export function searchWorkspaceCodeSafe(
  rootDir: string,
  rawQuery: string,
  subpath = '',
  maxResults = 40
): {
  ok: boolean;
  query: string;
  scannedFiles: number;
  matches: WorkspaceSearchHit[];
  truncated: boolean;
  error?: string;
} {
  const query = rawQuery.trim();
  if (!query) {
    return { ok: false, query: '', scannedFiles: 0, matches: [], truncated: false, error: 'Podaj frazę do wyszukania.' };
  }
  if (query.length > 120) {
    return {
      ok: false,
      query: query.slice(0, 120),
      scannedFiles: 0,
      matches: [],
      truncated: false,
      error: 'Zapytanie wyszukiwania przekracza limit 120 znaków.',
    };
  }

  const cleanSub = subpath.trim().replace(/^\/+|\/+$/g, '');
  if (cleanSub.includes('\\') || cleanSub.includes('\0') || isBlockedProjectRelPath(cleanSub, false)) {
    return {
      ok: false,
      query,
      scannedFiles: 0,
      matches: [],
      truncated: false,
      error: 'Ścieżka wyszukiwania jest zablokowana przez politykę bezpieczeństwa.',
    };
  }

  let realRoot: string;
  try {
    realRoot = fs.realpathSync(rootDir);
  } catch {
    return { ok: false, query, scannedFiles: 0, matches: [], truncated: false, error: 'Brak katalogu projektu.' };
  }

  const startDir = cleanSub ? path.resolve(realRoot, cleanSub) : realRoot;
  if (startDir !== realRoot && !startDir.startsWith(realRoot + path.sep)) {
    return { ok: false, query, scannedFiles: 0, matches: [], truncated: false, error: 'Ścieżka poza katalogiem projektu.' };
  }
  if (!fs.existsSync(startDir)) {
    return { ok: false, query, scannedFiles: 0, matches: [], truncated: false, error: `Nie znaleziono ścieżki: ${cleanSub || '/'}` };
  }

  const limit = Math.min(Math.max(1, Math.floor(maxResults || 40)), MAX_SEARCH_HITS);
  const lowerQuery = query.toLowerCase();
  const matches: WorkspaceSearchHit[] = [];
  let scannedFiles = 0;
  let truncated = false;

  const stack: string[] = [startDir];
  while (stack.length > 0 && scannedFiles < MAX_SEARCH_FILES && matches.length < limit) {
    const current = stack.pop()!;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(current);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;

    if (stat.isDirectory()) {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      entries.sort((a, b) => b.name.localeCompare(a.name));
      for (const entry of entries) {
        const nextAbs = path.join(current, entry.name);
        const rel = path.relative(realRoot, nextAbs).replace(/\\/g, '/');
        if (isBlockedProjectRelPath(rel, false)) continue;
        stack.push(nextAbs);
      }
      continue;
    }

    if (!stat.isFile() || stat.size > MAX_SEARCH_FILE_BYTES) continue;
    const relFile = path.relative(realRoot, current).replace(/\\/g, '/');
    if (isBlockedProjectRelPath(relFile, false)) continue;

    let content: string;
    try {
      content = fs.readFileSync(current, 'utf8');
    } catch {
      continue;
    }
    if (content.includes('\0')) continue;
    scannedFiles += 1;

    const lines = content.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx += 1) {
      if (lines[idx].toLowerCase().includes(lowerQuery)) {
        matches.push({
          file: relFile,
          line: idx + 1,
          preview: scrubSecretsFromText(lines[idx].trim().slice(0, 180)),
        });
        if (matches.length >= limit) {
          truncated = true;
          break;
        }
      }
    }
  }

  if (scannedFiles >= MAX_SEARCH_FILES && stack.length > 0) {
    truncated = true;
  }

  return {
    ok: true,
    query,
    scannedFiles,
    matches,
    truncated,
  };
}

export interface ProjectCheckOutput {
  ok: boolean;
  check: BastillaSubagentCheckKind;
  exitCode: number;
  durationMs: number;
  summary: string;
  output: string;
}

export async function runAllowlistedProjectCheckSafe(
  rootDir: string,
  check: BastillaSubagentCheckKind
): Promise<ProjectCheckOutput> {
  const started = Date.now();
  let realRoot: string;
  try {
    realRoot = fs.realpathSync(rootDir);
  } catch {
    return {
      ok: false,
      check,
      exitCode: 1,
      durationMs: 1,
      summary: 'Nie znaleziono katalogu roboczego projektu.',
      output: '',
    };
  }

  if (check === 'status') {
    const pkgPath = path.join(realRoot, 'package.json');
    let pkgName = path.basename(realRoot);
    let scripts: string[] = [];
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        name?: string;
        scripts?: Record<string, string>;
      };
      if (pkg.name) pkgName = pkg.name;
      if (pkg.scripts) scripts = Object.keys(pkg.scripts);
    } catch {
      // keep defaults
    }

    const countInDir = (sub: string): number => {
      const target = path.join(realRoot, sub);
      if (!fs.existsSync(target)) return 0;
      let count = 0;
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (BLOCKED_WORKSPACE_DIRS.has(entry.name)) continue;
          const p = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(p);
          else if (entry.isFile()) count += 1;
        }
      };
      try {
        walk(target);
      } catch {
        return count;
      }
      return count;
    };

    const srcFiles = countInDir('src');
    const serverFiles = countInDir('server');
    const workerFiles = countInDir('worker');
    const durationMs = Math.max(1, Date.now() - started);
    const outLines = [
      `Projekt AI Studio : ${pkgName} (${path.basename(realRoot)})`,
      `Moduły            : src/ (${srcFiles} plików) · server/ (${serverFiles} plików) · worker/ (${workerFiles} plików)`,
      `Skrypty npm       : ${scripts.join(', ') || 'brak'}`,
      `Rdzeń Bastilla_OS : src/core/bastilla-os.ts · server/bastillaOsEngine.ts · server/bastillaSubagent.ts`,
    ].join('\n');

    return {
      ok: true,
      check,
      exitCode: 0,
      durationMs,
      summary: `Projekt ${pkgName}: ${srcFiles + serverFiles + workerFiles} plików źródłowych gotowych pod nadzorem Subagenta Bastilla_OS.`,
      output: outLines,
    };
  }

  // Strictly allowlisted static commands with shell: false (zero command injection surface)
  let command: string;
  let args: string[];
  if (check === 'typecheck') {
    const localTsc = path.join(realRoot, 'node_modules', 'typescript', 'bin', 'tsc');
    if (fs.existsSync(localTsc)) {
      command = process.execPath;
      args = [localTsc, '--noEmit'];
    } else {
      command = 'npm';
      args = ['run', 'lint'];
    }
  } else if (check === 'test') {
    command = 'npm';
    args = ['test'];
  } else if (check === 'build') {
    command = 'npm';
    args = ['run', 'build'];
  } else {
    return {
      ok: false,
      check,
      exitCode: 2,
      durationMs: 1,
      summary: `Nieobsługiwana kontrola: ${String(check)}`,
      output: '',
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd: realRoot,
      shell: false,
      timeout: MAX_CHECK_TIMEOUT_MS,
      maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, CI: '1' },
    });
    const combined = scrubSecretsFromText([stdout, stderr].filter(Boolean).join('\n').trim());
    const durationMs = Math.max(1, Date.now() - started);
    const trimmedOutput = combined.length > 6000 ? `${combined.slice(-6000)}` : combined;
    return {
      ok: true,
      check,
      exitCode: 0,
      durationMs,
      summary: `Kontrola „${check}” zakończona sukcesem (EXIT 0, ${durationMs} ms).`,
      output: trimmedOutput || '(brak wyjścia — EXIT 0)',
    };
  } catch (err) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
    const exitCode = typeof e.code === 'number' ? e.code : 1;
    const rawCombined = [e.stdout, e.stderr, e.message].filter(Boolean).join('\n').trim();
    const combined = scrubSecretsFromText(rawCombined);
    const durationMs = Math.max(1, Date.now() - started);
    return {
      ok: false,
      check,
      exitCode,
      durationMs,
      summary: `Kontrola „${check}” zgłosiła błąd (EXIT ${exitCode}, ${durationMs} ms).`,
      output: combined.slice(-6000),
    };
  }
}

export class BastillaAiStudioSubagent {
  private readonly agentId = 'BASTILLA-OS-AISTUDIO-SUBAGENT';
  private readonly connectedAt = new Date().toISOString();
  private workspaceRoot: string;
  private toolsCount = 11;
  private commandsProcessed = 0;
  private filesModifiedCount = 0;
  private activeMissions: string[] = [
    'Nadzór nad kodem i architekturą projektu AI Studio Statku 2809 (Bastilla_OS Orbital Core).',
  ];
  private recentExecutions: BastillaSubagentExecutionEntry[] = [];
  private snapshots: StoredFileSnapshot[] = [];
  private uiRevision = 0;
  private lastUiChangedPath: string | null = null;
  private lastUiChangedAt: string | null = null;
  private mutationListeners = new Set<(evt: WorkspaceMutationEvent) => void>();
  private lastChecks: Record<'typecheck' | 'test' | 'build', BastillaSubagentCheckState> = {
    typecheck: { status: 'IDLE', durationMs: null, checkedAt: null, summary: 'Gotowy do weryfikacji TypeScript' },
    test: { status: 'IDLE', durationMs: null, checkedAt: null, summary: 'Gotowy do uruchomienia testów node:test' },
    build: { status: 'IDLE', durationMs: null, checkedAt: null, summary: 'Gotowy do kompilacji Vite' },
  };

  constructor(workspaceRoot = process.cwd()) {
    this.workspaceRoot = workspaceRoot;
  }

  public onFileMutated(listener: (evt: WorkspaceMutationEvent) => void): () => void {
    this.mutationListeners.add(listener);
    return () => {
      this.mutationListeners.delete(listener);
    };
  }

  public getUiSyncState(): { revision: number; lastChangedPath: string | null; lastChangedAt: string | null } {
    return {
      revision: this.uiRevision,
      lastChangedPath: this.lastUiChangedPath,
      lastChangedAt: this.lastUiChangedAt,
    };
  }

  private emitFileMutated(params: {
    relPath: string;
    absPath: string;
    changeId: string;
    action: 'write' | 'patch' | 'rollback';
  }): void {
    const isUiFile = isFrontendUiPath(params.relPath);
    const ts = new Date().toISOString();
    if (isUiFile) {
      this.uiRevision += 1;
      this.lastUiChangedPath = params.relPath;
      this.lastUiChangedAt = ts;
    }
    const evt: WorkspaceMutationEvent = {
      relPath: params.relPath,
      absPath: params.absPath,
      isUiFile,
      changeId: params.changeId,
      action: params.action,
      revision: this.uiRevision,
      ts,
    };
    for (const listener of this.mutationListeners) {
      try {
        listener(evt);
      } catch {
        // never let a listener break file writes
      }
    }
  }

  public setToolsCount(count: number): void {
    if (Number.isInteger(count) && count > 0) {
      this.toolsCount = count;
    }
  }

  public recordExecution(entry: Omit<BastillaSubagentExecutionEntry, 'id' | 'ts'>): BastillaSubagentExecutionEntry {
    const full: BastillaSubagentExecutionEntry = {
      id: `sub-${crypto.randomBytes(4).toString('hex')}`,
      ts: new Date().toISOString(),
      ...entry,
    };
    this.commandsProcessed += 1;
    this.recentExecutions = [full, ...this.recentExecutions].slice(0, 20);
    return full;
  }

  public registerMission(directive: string): void {
    const clean = directive.trim().slice(0, 240);
    if (!clean) return;
    this.activeMissions = [clean, ...this.activeMissions.filter((m) => m !== clean)].slice(0, 10);
  }

  public searchCode(
    query: string,
    subpath = '',
    maxResults = 40,
    rootOverride?: string
  ): ReturnType<typeof searchWorkspaceCodeSafe> {
    const started = Date.now();
    const res = searchWorkspaceCodeSafe(rootOverride ?? this.workspaceRoot, query, subpath, maxResults);
    this.recordExecution({
      tool: 'workspace_search_code',
      target: subpath || '/',
      ok: res.ok,
      durationMs: Math.max(1, Date.now() - started),
      summary: res.ok
        ? `Wyszukano „${res.query}”: ${res.matches.length} trafień w ${res.scannedFiles} plikach.`
        : res.error || 'Błąd wyszukiwania.',
    });
    return res;
  }

  public writeFile(
    filePath: string,
    content: string,
    rootOverride?: string
  ): {
    ok: boolean;
    path: string;
    bytesWritten?: number;
    existedBefore?: boolean;
    changeId?: string;
    error?: string;
  } {
    const started = Date.now();
    const root = rootOverride ?? this.workspaceRoot;
    if (typeof content !== 'string') {
      return { ok: false, path: filePath, error: 'Zawartość pliku musi być tekstem UTF-8.' };
    }
    if (content.includes('\0')) {
      return { ok: false, path: filePath, error: 'Zapis plików binarnych (null bytes) jest zablokowany.' };
    }
    const byteLen = Buffer.byteLength(content, 'utf8');
    if (byteLen > MAX_WRITE_BYTES) {
      return {
        ok: false,
        path: filePath,
        error: `Plik przekracza bezpieczny limit zapisu (${MAX_WRITE_BYTES} B).`,
      };
    }

    const resolved = resolveSafeWritePath(root, filePath);
    if (!resolved.ok) {
      this.recordExecution({
        tool: 'workspace_write_file',
        target: filePath,
        ok: false,
        durationMs: Math.max(1, Date.now() - started),
        summary: resolved.error,
      });
      return { ok: false, path: filePath, error: resolved.error };
    }

    try {
      const existedBefore = fs.existsSync(resolved.absPath);
      const previousContent = existedBefore ? fs.readFileSync(resolved.absPath, 'utf8') : null;
      fs.mkdirSync(path.dirname(resolved.absPath), { recursive: true });
      fs.writeFileSync(resolved.absPath, content, 'utf8');

      const changeId = `chg-${crypto.randomBytes(4).toString('hex')}`;
      this.snapshots = [
        {
          changeId,
          path: resolved.relPath,
          existedBefore,
          previousContent,
          ts: new Date().toISOString(),
          rolledBack: false,
        },
        ...this.snapshots,
      ].slice(0, 25);
      this.filesModifiedCount += 1;

      this.recordExecution({
        tool: 'workspace_write_file',
        target: resolved.relPath,
        ok: true,
        durationMs: Math.max(1, Date.now() - started),
        summary: `${existedBefore ? 'Zaktualizowano' : 'Utworzono'} plik ${resolved.relPath} (${byteLen} B, snapshot ${changeId}).`,
        changeId,
      });

      this.emitFileMutated({
        relPath: resolved.relPath,
        absPath: resolved.absPath,
        changeId,
        action: 'write',
      });

      return {
        ok: true,
        path: resolved.relPath,
        bytesWritten: byteLen,
        existedBefore,
        changeId,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.recordExecution({
        tool: 'workspace_write_file',
        target: resolved.relPath,
        ok: false,
        durationMs: Math.max(1, Date.now() - started),
        summary: msg,
      });
      return { ok: false, path: resolved.relPath, error: msg };
    }
  }

  public patchFile(
    filePath: string,
    searchText: string,
    replaceText: string,
    replaceAll = false,
    rootOverride?: string
  ): {
    ok: boolean;
    path: string;
    replacements?: number;
    changeId?: string;
    bytesWritten?: number;
    error?: string;
  } {
    const started = Date.now();
    const root = rootOverride ?? this.workspaceRoot;
    if (!searchText) {
      return { ok: false, path: filePath, error: 'Podaj dokładny fragment searchText do podmiany.' };
    }
    if (searchText.includes('\0') || replaceText.includes('\0')) {
      return { ok: false, path: filePath, error: 'Binarny znak null jest niedozwolony.' };
    }

    const resolved = resolveSafeWritePath(root, filePath);
    if (!resolved.ok) {
      this.recordExecution({
        tool: 'workspace_patch_file',
        target: filePath,
        ok: false,
        durationMs: Math.max(1, Date.now() - started),
        summary: resolved.error,
      });
      return { ok: false, path: filePath, error: resolved.error };
    }

    if (!fs.existsSync(resolved.absPath)) {
      return { ok: false, path: resolved.relPath, error: `Plik nie istnieje: ${resolved.relPath}` };
    }

    try {
      const previousContent = fs.readFileSync(resolved.absPath, 'utf8');
      if (previousContent.includes('\0')) {
        return { ok: false, path: resolved.relPath, error: 'Plik binarny — pominięto patch.' };
      }

      const occurrences = previousContent.split(searchText).length - 1;
      if (occurrences === 0) {
        return {
          ok: false,
          path: resolved.relPath,
          error: 'Nie znaleziono dokładnego dopasowania searchText w pliku.',
        };
      }
      if (!replaceAll && occurrences > 1) {
        return {
          ok: false,
          path: resolved.relPath,
          error: `Znaleziono ${occurrences} wystąpień searchText — zawęź fragment lub ustaw replaceAll=true.`,
        };
      }

      const updated = replaceAll
        ? previousContent.split(searchText).join(replaceText)
        : previousContent.replace(searchText, replaceText);
      const byteLen = Buffer.byteLength(updated, 'utf8');
      if (byteLen > MAX_WRITE_BYTES) {
        return { ok: false, path: resolved.relPath, error: `Wynik przekracza limit ${MAX_WRITE_BYTES} B.` };
      }

      fs.writeFileSync(resolved.absPath, updated, 'utf8');
      const changeId = `chg-${crypto.randomBytes(4).toString('hex')}`;
      this.snapshots = [
        {
          changeId,
          path: resolved.relPath,
          existedBefore: true,
          previousContent,
          ts: new Date().toISOString(),
          rolledBack: false,
        },
        ...this.snapshots,
      ].slice(0, 25);
      this.filesModifiedCount += 1;

      const replacements = replaceAll ? occurrences : 1;
      this.recordExecution({
        tool: 'workspace_patch_file',
        target: resolved.relPath,
        ok: true,
        durationMs: Math.max(1, Date.now() - started),
        summary: `Zastosowano patch (${replacements} zmiana/y) w ${resolved.relPath} (snapshot ${changeId}).`,
        changeId,
      });

      this.emitFileMutated({
        relPath: resolved.relPath,
        absPath: resolved.absPath,
        changeId,
        action: 'patch',
      });

      return {
        ok: true,
        path: resolved.relPath,
        replacements,
        changeId,
        bytesWritten: byteLen,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, path: resolved.relPath, error: msg };
    }
  }

  public rollbackChange(
    changeId: string,
    rootOverride?: string
  ): { ok: boolean; changeId: string; path?: string; action?: 'restored' | 'deleted'; error?: string } {
    const started = Date.now();
    const root = rootOverride ?? this.workspaceRoot;
    const snap = this.snapshots.find((s) => s.changeId === changeId);
    if (!snap) {
      return { ok: false, changeId, error: `Nie znaleziono snapshotu o ID ${changeId}.` };
    }
    if (snap.rolledBack) {
      return { ok: false, changeId, path: snap.path, error: `Zmiana ${changeId} została już wycofana.` };
    }

    const resolved = resolveSafeWritePath(root, snap.path);
    if (!resolved.ok) {
      return { ok: false, changeId, path: snap.path, error: resolved.error };
    }

    try {
      let action: 'restored' | 'deleted';
      if (snap.existedBefore && snap.previousContent !== null) {
        fs.writeFileSync(resolved.absPath, snap.previousContent, 'utf8');
        action = 'restored';
      } else {
        if (fs.existsSync(resolved.absPath)) {
          fs.unlinkSync(resolved.absPath);
        }
        action = 'deleted';
      }
      snap.rolledBack = true;

      this.recordExecution({
        tool: 'workspace_rollback',
        target: snap.path,
        ok: true,
        durationMs: Math.max(1, Date.now() - started),
        summary:
          action === 'restored'
            ? `Przywrócono poprzednią wersję pliku ${snap.path} (cofnięto ${changeId}).`
            : `Usunięto nowo utworzony plik ${snap.path} (cofnięto ${changeId}).`,
        changeId,
      });

      this.emitFileMutated({
        relPath: snap.path,
        absPath: resolved.absPath,
        changeId,
        action: 'rollback',
      });

      return { ok: true, changeId, path: snap.path, action };
    } catch (err) {
      return {
        ok: false,
        changeId,
        path: snap.path,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public async runProjectCheck(
    check: BastillaSubagentCheckKind,
    rootOverride?: string
  ): Promise<ProjectCheckOutput> {
    const res = await runAllowlistedProjectCheckSafe(rootOverride ?? this.workspaceRoot, check);
    const now = new Date().toISOString();
    if (check === 'typecheck' || check === 'test' || check === 'build') {
      this.lastChecks[check] = {
        status: res.ok ? 'PASS' : 'FAIL',
        durationMs: res.durationMs,
        checkedAt: now,
        summary: res.summary,
      };
    }
    this.recordExecution({
      tool: 'project_run_check',
      target: check,
      ok: res.ok,
      durationMs: res.durationMs,
      summary: res.summary,
    });
    return res;
  }

  public getTelemetry(): BastillaSubagentTelemetry {
    const snapshotsPublic: BastillaSubagentSnapshotInfo[] = this.snapshots.slice(0, 10).map((s) => ({
      changeId: s.changeId,
      path: s.path,
      existedBefore: s.existedBefore,
      ts: s.ts,
      rolledBack: s.rolledBack,
    }));

    return {
      connected: true,
      agentId: this.agentId,
      commander: 'Bastilla_OS Orbital Core',
      managedShip: 'Statek Kosmiczny 2809',
      environment: 'Google AI Studio Project Workspace',
      mode: 'ACTIVE_PROJECT_EXECUTOR',
      workspaceName: path.basename(this.workspaceRoot),
      toolsCount: this.toolsCount,
      commandsProcessed: this.commandsProcessed,
      filesModifiedCount: this.filesModifiedCount,
      activeMissions: [...this.activeMissions],
      lastChecks: {
        typecheck: { ...this.lastChecks.typecheck },
        test: { ...this.lastChecks.test },
        build: { ...this.lastChecks.build },
      },
      recentExecutions: this.recentExecutions.slice(0, 12),
      snapshots: snapshotsPublic,
      connectedAt: this.connectedAt,
      updatedAt: new Date().toISOString(),
    };
  }
}

export const shipBastillaSubagent = new BastillaAiStudioSubagent();
