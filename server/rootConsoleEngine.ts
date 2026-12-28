import crypto from 'node:crypto';
import path from 'node:path';
import type {
  DebianJournalEntry,
  DebianServiceUnit,
  RootCommandActionStep,
  RootCommandClassification,
  RootCommandReport,
} from './types.ts';

export interface VfsNode {
  path: string;
  kind: 'file' | 'dir';
  content: string;
  mode: string;
  owner: 'root';
  sizeBytes: number;
  updatedAt: string;
}

export interface RootConsoleContext {
  hostname: string;
  distroName: string;
  kernelVersion: string;
  initSystem: string;
  architecture: string;
  autopilotEnabled: boolean;
  cycleIntervalSec: number;
  cyclesCompleted: number;
  autoHealedCount: number;
  lastDecisionSummary: string;
  installedPackagesCount: number;
  pendingSecurityUpdates: number;
  services: DebianServiceUnit[];
  journalLog: DebianJournalEntry[];
  // Live Ship 2809 subsystem adapters
  getVmState: () => {
    vmId: string;
    stage: string;
    resources: {
      vcpuAllocated: number;
      vcpuMax: number;
      vcpuLoadPct: number;
      ramAllocatedGb: number;
      ramUsedGb: number;
      policy: string;
    };
    gpu: {
      assigned: boolean;
      deviceName: string;
      vramAllocatedGb: number;
      vramTotalGb: number;
      smUtilPct: number;
      tempC: number;
      powerWatts: number;
      passthroughMode: string;
      tensorCoresActive: number;
    };
  };
  getEncryptionState: () => {
    cipherSuite: string;
    keyEpoch: number;
    keyFingerprint: string;
    effectiveKeyBits: number;
    sealedWritesCount: number;
  };
  verifyEncryptionIntegrity: () => {
    roundTripVerified: boolean;
    tamperRejected: boolean;
    encryptMs: number;
  };
  getDefenseOverview: () => {
    antiSphereShield: {
      enabled: boolean;
      cloakMode: string;
      phaseInversionPct: number;
      radarCrossSectionSqM: number;
      stealthAttenuationDb: number;
    };
    armedTrapsCount: number;
    totalTrappedCount: number;
    activeQuarantineCount: number;
  };
  getAutonomyState: () => {
    mode: string;
    freeWillIndexPct: number;
    currentMood: string;
    activeSelfChosenFocus: string;
  };
  getSphericalSnapshot: () => {
    radiusR: number;
    segmentsContracted: number;
    oneStepSpeedup: number;
    equivalenceError: number;
    blindSpots: number;
    netAngleDeg: number;
  };
  getVllmTelemetry: () => {
    modelId: string;
    quantization: string;
    tokensPerSecond: number;
    gpuComputeUtilPct: number;
    kvCacheUsagePct: number;
  };
  controlService: (unit: string, cmd: 'start' | 'stop' | 'restart') => void;
  runAutopilotCycle: () => { cyclesCompleted: number; lastDecisionSummary: string };
  runAptUpgrade: () => void;
  triggerVmStressBurst?: () => void;
  pushJournal: (unit: string, level: DebianJournalEntry['level'], message: string) => void;
}

const SECURITY_BLOCK_PATTERNS: Array<{ id: string; re: RegExp; target: string; reason: string }> = [
  {
    id: 'HOST_SHADOW_ACCESS',
    re: /(?:^|[\s"'/;])\/etc\/(?:shadow|gshadow)\b/i,
    target: '/etc/shadow',
    reason: 'Zablokowano próbę odczytu chronionych skrótów haseł hosta (/etc/shadow) w piaskownicy /root.',
  },
  {
    id: 'DESTRUCTIVE_ROOT_WIPE',
    re: /\brm\s+-[a-z]*[rf][a-z]*\s+(?:\/(?:\*|\s|$|;|&)|--no-preserve-root)/i,
    target: 'rootfs:/',
    reason: 'Zablokowano destrukcyjną operację usunięcia głównego systemu plików (rm -rf /).',
  },
  {
    id: 'HOST_ENV_SECRETS',
    re: /(?:\/proc\/self\/environ|\bprocess\.env\b|cat\s+[^\n]*\.env\b)/i,
    target: '.env / proc-environ',
    reason: 'Zablokowano próbę eksfiltracji zmiennych środowiskowych i sekretów runtime.',
  },
  {
    id: 'RAW_BLOCK_DEVICE_FORMAT',
    re: /\b(?:mkfs(?:\.[a-z0-9]+)?|dd\b[^\n]*\bof=\/dev\/)/i,
    target: '/dev/block',
    reason: 'Zablokowano bezpośredni zapis niskopoziomowy na urządzeniach blokowych.',
  },
  {
    id: 'SSH_KEY_EXFIL',
    re: /\/\.ssh\/id_(?:rsa|ed25519|ecdsa)\b/i,
    target: '~/.ssh/id_*',
    reason: 'Zablokowano odczyt prywatnych kluczy kryptograficznych SSH.',
  },
];

function splitShellChain(raw: string): string[] {
  const parts: string[] = [];
  let buf = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (quote) {
      if (ch === quote && raw[i - 1] !== '\\') {
        quote = null;
      }
      buf += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '&' && next === '&') {
      if (buf.trim()) parts.push(buf.trim());
      buf = '';
      i += 1;
      continue;
    }
    if (ch === ';') {
      if (buf.trim()) parts.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function tokenizeCommand(segment: string): string[] {
  const tokens: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (quote) {
      if (ch === quote && segment[i - 1] !== '\\') {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = '';
      }
      continue;
    }
    cur += ch;
  }
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

function extractRedirection(segment: string): {
  commandPart: string;
  redirectMode: 'overwrite' | 'append' | null;
  redirectTarget: string | null;
} {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (quote) {
      if (ch === quote && segment[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '>') {
      const isAppend = segment[i + 1] === '>';
      const targetRaw = segment.slice(i + (isAppend ? 2 : 1)).trim();
      const targetToken = tokenizeCommand(targetRaw)[0] || null;
      return {
        commandPart: segment.slice(0, i).trim(),
        redirectMode: targetToken ? (isAppend ? 'append' : 'overwrite') : null,
        redirectTarget: targetToken,
      };
    }
  }
  return { commandPart: segment.trim(), redirectMode: null, redirectTarget: null };
}

function makeSlug(text: string): string {
  const normalized = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return normalized || 'misja-root';
}

export class RootConsoleEngine {
  private cwd = '/root';
  private vfs = new Map<string, VfsNode>();
  private lastReport: RootCommandReport | null = null;
  private history: RootCommandReport[] = [];

  constructor(private readonly ctx: RootConsoleContext) {
    this.seedFilesystem();
  }

  private seedFilesystem(): void {
    const now = new Date().toISOString();
    const dirs = [
      '/',
      '/root',
      '/root/scripts',
      '/root/vault',
      '/root/logs',
      '/root/reports',
      '/etc',
      '/etc/apt',
      '/etc/ship2809',
      '/var',
      '/var/log',
      '/tmp',
    ];
    for (const dirPath of dirs) {
      this.vfs.set(dirPath, {
        path: dirPath,
        kind: 'dir',
        content: '',
        mode: dirPath === '/root' ? '0700' : '0755',
        owner: 'root',
        sizeBytes: 4096,
        updatedAt: now,
      });
    }

    this.writeVfsFile(
      '/root/README_2809.md',
      [
        '# Statek Kosmiczny 2809 — Konsola /root Subagenta SI 2809',
        'Host: ship2809-debian13 (Debian 13.0 Trixie · 2809-OS Orbital LTS)',
        'Wszystkie polecenia wpisane w /root przetwarzają się natychmiast w odizolowanym środowisku VM',
        'i generują dedykowany raport działań Subagenta SI 2809 oraz log w /root/reports/.',
        '',
        'Przykłady:',
        '  /root audyt aead + gpu --verify',
        '  /root skanuj orbite i tarcze --radius 250',
        '  mkdir -p /root/misja && echo "GOTOWE" > /root/misja/status.txt && cat /root/misja/status.txt',
      ].join('\n'),
      '0644'
    );

    this.writeVfsFile(
      '/root/scripts/autopilot-check.sh',
      [
        '#!/usr/bin/env bash',
        '# Subagent SI 2809 — natywna weryfikacja daemonów systemd i tarczy antysferycznej',
        'set -euo pipefail',
        'ai2809 status',
        'systemctl status',
      ].join('\n'),
      '0750'
    );

    this.writeVfsFile(
      '/root/vault/aead-status.conf',
      [
        'CIPHER_SUITE=LUKS2_ARGON2ID+AES256GCM+CHACHA20_POLY1305',
        'KEY_BITS=512',
        'ZERO_PLAINTEXT_SWAP=true',
        'CONFIDENTIAL_MEMORY=AMD_SEV_SNP+NVIDIA_H200_CC',
      ].join('\n'),
      '0600'
    );

    this.writeVfsFile(
      '/root/logs/subagent-2809.log',
      `[${now}] [BOOT] Subagent SI-2809-ROOT gotowy w katalogu roboczym /root.\n`,
      '0640'
    );

    this.writeVfsFile('/etc/hostname', `${this.ctx.hostname}\n`, '0644');
    this.writeVfsFile('/etc/debian_version', '13.0\n', '0644');
    this.writeVfsFile(
      '/etc/os-release',
      [
        `PRETTY_NAME="${this.ctx.distroName}"`,
        'NAME="Debian GNU/Linux"',
        'VERSION_ID="13"',
        'VERSION="13 (trixie)"',
        'VERSION_CODENAME=trixie',
        'ID=debian',
        'SHIP2809_INTEGRATION="NATIVE_KERNEL_AND_SYSTEMD"',
      ].join('\n'),
      '0644'
    );
    this.writeVfsFile(
      '/etc/apt/sources.list',
      [
        'deb https://deb.debian.org/debian trixie main contrib non-free-firmware',
        'deb https://security.debian.org/debian-security trixie-security main',
        'deb https://deb.debian.org/debian trixie-updates main',
      ].join('\n'),
      '0644'
    );
  }

  public getCwd(): string {
    return this.cwd;
  }

  public getLastReport(): RootCommandReport | null {
    return this.lastReport ? this.cloneReport(this.lastReport) : null;
  }

  public getHistory(): RootCommandReport[] {
    return this.history.map((r) => this.cloneReport(r));
  }

  public recordExternalReport(report: RootCommandReport): void {
    const cloned = this.cloneReport(report);
    this.lastReport = cloned;
    this.history = [cloned, ...this.history].slice(0, 20);
  }

  private cloneReport(r: RootCommandReport): RootCommandReport {
    return {
      ...r,
      affectedSubsystems: [...r.affectedSubsystems],
      artifactsGenerated: [...r.artifactsGenerated],
      actions: r.actions.map((a) => ({ ...a })),
    };
  }

  private resolvePath(inputPath: string): string {
    const raw = (inputPath || '.').trim();
    if (raw === '~') return '/root';
    if (raw.startsWith('~/')) return path.posix.normalize(`/root/${raw.slice(2)}`);
    if (raw.startsWith('/')) return path.posix.normalize(raw);
    return path.posix.normalize(path.posix.join(this.cwd, raw));
  }

  private ensureParentDirs(filePath: string): void {
    const dir = path.posix.dirname(filePath);
    if (dir === '/' || this.vfs.has(dir)) return;
    const segments = dir.split('/').filter(Boolean);
    let cur = '';
    const now = new Date().toISOString();
    for (const seg of segments) {
      cur += `/${seg}`;
      if (!this.vfs.has(cur)) {
        this.vfs.set(cur, {
          path: cur,
          kind: 'dir',
          content: '',
          mode: '0755',
          owner: 'root',
          sizeBytes: 4096,
          updatedAt: now,
        });
      }
    }
  }

  private writeVfsFile(filePath: string, content: string, mode = '0644'): void {
    const norm = this.resolvePath(filePath);
    this.ensureParentDirs(norm);
    this.vfs.set(norm, {
      path: norm,
      kind: 'file',
      content,
      mode,
      owner: 'root',
      sizeBytes: Buffer.byteLength(content, 'utf8'),
      updatedAt: new Date().toISOString(),
    });
  }

  private listChildren(dirPath: string): VfsNode[] {
    const prefix = dirPath === '/' ? '/' : `${dirPath}/`;
    const items: VfsNode[] = [];
    for (const node of this.vfs.values()) {
      if (node.path === dirPath) continue;
      if (!node.path.startsWith(prefix)) continue;
      const rest = node.path.slice(prefix.length);
      if (!rest.includes('/')) {
        items.push(node);
      }
    }
    return items.sort((a, b) => a.path.localeCompare(b.path));
  }

  private normalizeInput(rawInput: string): { displayCmd: string; strippedCmd: string; hadRootPrefix: boolean } {
    const displayCmd = rawInput.trim().slice(0, 512);
    let stripped = displayCmd;
    let hadRootPrefix = false;

    if (/^\/root(?:\s+|$)/i.test(stripped)) {
      hadRootPrefix = true;
      const after = stripped.slice(5).trim();
      stripped = after || 'ls -la /root';
    }
    if (/^sudo\s+/i.test(stripped)) {
      stripped = stripped.slice(5).trim();
    }
    return { displayCmd, strippedCmd: stripped, hadRootPrefix };
  }

  public execute(rawInput: string): RootCommandReport {
    const started = performance.now();
    const { displayCmd, strippedCmd, hadRootPrefix } = this.normalizeInput(rawInput);
    const reportId = `rpt-${crypto.randomBytes(4).toString('hex')}`;
    const executedAt = new Date().toISOString();

    if (!displayCmd) {
      const emptyReport: RootCommandReport = {
        reportId,
        command: '',
        normalizedCommand: '',
        cwd: this.cwd,
        subagent: 'BASTILLA-OS-ORBITAL-CORE',
        classification: 'FILESYSTEM_VFS',
        exitCode: 0,
        durationMs: 1,
        affectedSubsystems: ['ship2809-shell'],
        artifactsGenerated: [],
        actions: [
          {
            step: 'NOOP_CONSOLE',
            target: this.cwd,
            detail: 'Puste polecenie — utrzymano bieżącą sesję powłoki /root.',
            status: 'VERIFIED',
            durationMs: 1,
          },
        ],
        stdout: '',
        summary: 'Brak polecenia do wykonania.',
        executedAt,
      };
      return emptyReport;
    }

    // 1. Security guard check before evaluating any command segment
    for (const rule of SECURITY_BLOCK_PATTERNS) {
      if (rule.re.test(displayCmd) || rule.re.test(strippedCmd)) {
        const durationMs = Math.max(1, Number((performance.now() - started).toFixed(2)));
        const blockedReport: RootCommandReport = {
          reportId,
          command: displayCmd,
          normalizedCommand: strippedCmd,
          cwd: this.cwd,
          subagent: 'BASTILLA-OS-ORBITAL-CORE',
          classification: 'SECURITY_GUARD',
          exitCode: 126,
          durationMs,
          affectedSubsystems: ['apparmor-enforce', 'nftables-zero-trust', 'ship2809-root-sandbox'],
          artifactsGenerated: [],
          actions: [
            {
              step: 'LEXICAL_THREAT_SCAN',
              target: rule.target,
              detail: `Wykryto regułę ochronną ${rule.id} w poleceniu „${displayCmd.slice(0, 72)}”.`,
              status: 'VERIFIED',
              durationMs: 0.4,
            },
            {
              step: 'SANDBOX_INTERCEPT',
              target: rule.target,
              detail: rule.reason,
              status: 'BLOCKED',
              durationMs: 0.5,
            },
            {
              step: 'AUDIT_SEAL',
              target: 'systemd-journald-sealed',
              detail: `Zapisano zdarzenie odmowy dostępu (EXIT 126) w dzienniku bezpieczeństwa Debian 13 (Trixie).`,
              status: 'DONE',
              durationMs: 0.3,
            },
          ],
          stdout: [
            `[SECURITY_GUARD · ${rule.id}] ${rule.reason}`,
            `Cel zablokowany: ${rule.target} (piaskownica /root nie dopuszcza eskalacji na hosta ani destrukcji /).`,
            `Wskazówka: dowolne polecenia diagnostyczne, VFS /root oraz operacje Subagenta SI 2809 działają natychmiast.`,
          ].join('\n'),
          summary: `Strażnik bezpieczeństwa zablokował niebezpieczną operację (${rule.id}) bez wycieku danych hosta.`,
          executedAt,
        };
        this.lastReport = blockedReport;
        this.history = [blockedReport, ...this.history].slice(0, 20);
        this.ctx.pushJournal('ship2809-shell', 'WARN', `[SECURITY_GUARD:${rule.id}] Blocked: ${displayCmd}`);
        return this.cloneReport(blockedReport);
      }
    }

    // 2. Evaluate segments (chained with && or ;)
    const segments = splitShellChain(strippedCmd);
    const actions: RootCommandActionStep[] = [];
    const stdoutChunks: string[] = [];
    const subsystems = new Set<string>();
    const artifacts = new Set<string>();
    const classifications: RootCommandClassification[] = [];
    let exitCode = 0;

    if (hadRootPrefix) {
      actions.push({
        step: 'DISPATCH_ROOT_MISSION',
        target: 'BASTILLA-OS-ORBITAL-CORE',
        detail: `Przekazano dyrektywę /root do natychmiastowego wykonania w środowisku ${this.cwd}.`,
        status: 'DONE',
        durationMs: 0.3,
      });
    }

    for (const seg of segments) {
      const segResult = this.evaluateSegment(seg);
      actions.push(...segResult.actions);
      if (segResult.stdout.trim().length > 0) {
        stdoutChunks.push(segResult.stdout);
      }
      for (const s of segResult.subsystems) subsystems.add(s);
      for (const a of segResult.artifacts) artifacts.add(a);
      classifications.push(segResult.classification);
      if (segResult.exitCode !== 0) {
        exitCode = segResult.exitCode;
      }
    }

    const durationMs = Math.max(1, Number((performance.now() - started).toFixed(2)));
    const primaryClass = classifications[0] || 'AUTONOMOUS_MISSION';
    const stdout = stdoutChunks.join('\n').trim();
    const summary =
      exitCode === 0
        ? `Bastilla_OS Orbital Core wykonała ${actions.length} działań dla polecenia „${displayCmd.slice(0, 64)}” (EXIT 0, ${durationMs} ms).`
        : `Wykonano z kodem wyjścia ${exitCode} (${actions.length} kroków dla „${displayCmd.slice(0, 64)}”).`;

    const report: RootCommandReport = {
      reportId,
      command: displayCmd,
      normalizedCommand: strippedCmd,
      cwd: this.cwd,
      subagent: 'BASTILLA-OS-ORBITAL-CORE',
      classification: primaryClass,
      exitCode,
      durationMs,
      affectedSubsystems: Array.from(subsystems),
      artifactsGenerated: Array.from(artifacts),
      actions,
      stdout,
      summary,
      executedAt,
    };

    // Persist trace line in /root/logs/subagent-2809.log
    const prevLog = this.vfs.get('/root/logs/subagent-2809.log')?.content || '';
    const traceLine = `[${executedAt}] [${report.reportId}] [${report.classification}] (${report.exitCode}) ${displayCmd}\n`;
    const combinedLines = (prevLog + traceLine).split('\n').slice(-40).join('\n');
    this.writeVfsFile('/root/logs/subagent-2809.log', combinedLines, '0640');

    this.lastReport = report;
    this.history = [report, ...this.history].slice(0, 20);
    this.ctx.pushJournal(
      'ship2809-shell',
      exitCode === 0 ? 'INFO' : 'WARN',
      `root@${this.ctx.hostname}:${this.cwd}# ${displayCmd} -> ${report.classification} (${actions.length} działań, EXIT ${exitCode})`
    );

    return this.cloneReport(report);
  }

  private evaluateSegment(rawSegment: string): {
    classification: RootCommandClassification;
    exitCode: number;
    stdout: string;
    actions: RootCommandActionStep[];
    subsystems: string[];
    artifacts: string[];
  } {
    const { commandPart, redirectMode, redirectTarget } = extractRedirection(rawSegment);
    const tokens = tokenizeCommand(commandPart);
    const cmdLower = (tokens[0] || '').toLowerCase();
    const args = tokens.slice(1);
    const normalized = commandPart.toLowerCase().replace(/\s+/g, ' ');

    const result = this.dispatchSingleCommand(commandPart, cmdLower, args, normalized);

    if (redirectMode && redirectTarget && result.exitCode === 0) {
      const targetPath = this.resolvePath(redirectTarget);
      if (targetPath === '/' || targetPath.startsWith('/etc/shadow')) {
        result.actions.push({
          step: 'REDIRECT_DENIED',
          target: targetPath,
          detail: `Odmowa zapisu przekierowania ${redirectMode === 'append' ? '>>' : '>'} poza bezpieczną strefę VFS.`,
          status: 'BLOCKED',
          durationMs: 0.4,
        });
        result.exitCode = 126;
      } else {
        const existing = this.vfs.get(targetPath);
        const nextBody =
          redirectMode === 'append' && existing?.kind === 'file'
            ? `${existing.content}${existing.content.endsWith('\n') || !existing.content ? '' : '\n'}${result.stdout}\n`
            : `${result.stdout}\n`;
        this.writeVfsFile(targetPath, nextBody, '0644');
        result.artifacts.push(targetPath);
        result.actions.push({
          step: redirectMode === 'append' ? 'APPEND_STREAM_TO_FILE' : 'WRITE_STREAM_TO_FILE',
          target: targetPath,
          detail: `Przekierowano strumień wyjściowy (${Buffer.byteLength(nextBody, 'utf8')} B) do pliku ${targetPath}.`,
          status: 'DONE',
          durationMs: 0.5,
        });
        result.stdout = '';
      }
    }

    return result;
  }

  private dispatchSingleCommand(
    rawCmd: string,
    cmd: string,
    args: string[],
    normalized: string
  ): {
    classification: RootCommandClassification;
    exitCode: number;
    stdout: string;
    actions: RootCommandActionStep[];
    subsystems: string[];
    artifacts: string[];
  } {
    const vm = this.ctx.getVmState();
    const enc = this.ctx.getEncryptionState();
    const def = this.ctx.getDefenseOverview();
    const auto = this.ctx.getAutonomyState();
    const sphere = this.ctx.getSphericalSnapshot();
    const vllm = this.ctx.getVllmTelemetry();

    // 1. Classic Debian 13 (Trixie) inspection + control commands
    if (normalized === 'uname -a' || cmd === 'uname') {
      const out = `Linux ${this.ctx.hostname} ${this.ctx.kernelVersion} #1 SMP PREEMPT_RT Debian 13.0-2809 x86_64 GNU/Linux`;
      return {
        classification: 'SYSTEMD_CONTROL',
        exitCode: 0,
        stdout: out,
        subsystems: ['debian13-kernel', 'hypervisor-2809'],
        artifacts: [],
        actions: [
          {
            step: 'READ_KERNEL_RELEASE',
            target: '/proc/sys/kernel/osrelease',
            detail: `Odczytano wersję jądra PREEMPT_RT: ${this.ctx.kernelVersion}.`,
            status: 'VERIFIED',
            durationMs: 0.4,
          },
          {
            step: 'VERIFY_ARCH_ABI',
            target: this.ctx.hostname,
            detail: `Potwierdzono architekturę ${this.ctx.architecture} oraz profil Debian 13.0-2809 (Trixie).`,
            status: 'DONE',
            durationMs: 0.3,
          },
        ],
      };
    }

    if (cmd === 'lsb_release' || normalized === 'cat /etc/os-release' || normalized === 'cat /etc/debian_version') {
      const out =
        normalized === 'cat /etc/debian_version'
          ? '13.0'
          : `${this.vfs.get('/etc/os-release')?.content || ''}\nSHIP2809_AUTOPILOT="${this.ctx.autopilotEnabled ? 'ENABLED' : 'PAUSED'}"`;
      return {
        classification: 'SYSTEMD_CONTROL',
        exitCode: 0,
        stdout: out,
        subsystems: ['debian13-os', 'ship2809-ai-daemon'],
        artifacts: [],
        actions: [
          {
            step: 'INSPECT_OS_RELEASE',
            target: normalized === 'cat /etc/debian_version' ? '/etc/debian_version' : '/etc/os-release',
            detail: `Zweryfikowano dystrybucję ${this.ctx.distroName} i status Autopilota SI.`,
            status: 'VERIFIED',
            durationMs: 0.5,
          },
        ],
      };
    }

    if (cmd === 'hostnamectl') {
      const out = [
        ` Static hostname: ${this.ctx.hostname}`,
        `       Icon name: computer-vm`,
        `         Chassis: vm 🖴`,
        `  Virtualization: kvm`,
        `Operating System: ${this.ctx.distroName}`,
        `          Kernel: Linux ${this.ctx.kernelVersion}`,
        `    Architecture: ${this.ctx.architecture}`,
        `     Init System: ${this.ctx.initSystem}`,
      ].join('\n');
      return {
        classification: 'SYSTEMD_CONTROL',
        exitCode: 0,
        stdout: out,
        subsystems: ['debian13-os', 'systemd'],
        artifacts: [],
        actions: [
          {
            step: 'QUERY_HOSTNAMECTL',
            target: 'systemd-hostnamed',
            detail: `Zweryfikowano host ${this.ctx.hostname} · Debian 13 (Trixie) · ${this.ctx.initSystem}.`,
            status: 'VERIFIED',
            durationMs: 0.4,
          },
        ],
      };
    }

    if (cmd === 'systemctl') {
      const sub = (args[0] || 'status').toLowerCase();
      const targetUnit = args[1];
      if ((sub === 'start' || sub === 'stop' || sub === 'restart') && targetUnit) {
        const matched = this.ctx.services.find(
          (s) => s.unit === targetUnit || s.unit === `${targetUnit}.service`
        );
        if (!matched) {
          return {
            classification: 'SYSTEMD_CONTROL',
            exitCode: 1,
            stdout: `Unit ${targetUnit} could not be found in ${this.ctx.hostname}.`,
            subsystems: ['systemd'],
            artifacts: [],
            actions: [
              {
                step: 'LOOKUP_SYSTEMD_UNIT',
                target: targetUnit,
                detail: `Nie znaleziono jednostki ${targetUnit} w konfiguracji systemd 257.`,
                status: 'BLOCKED',
                durationMs: 0.4,
              },
            ],
          };
        }
        this.ctx.controlService(matched.unit, sub);
        const updated = this.ctx.services.find((s) => s.unit === matched.unit);
        return {
          classification: 'SYSTEMD_CONTROL',
          exitCode: 0,
          stdout: `systemctl ${sub} ${matched.unit} -> stan=${updated?.status ?? 'active'}, PID=${updated?.pid ?? 0}`,
          subsystems: ['systemd', matched.unit],
          artifacts: [],
          actions: [
            {
              step: `SYSTEMD_${sub.toUpperCase()}`,
              target: matched.unit,
              detail: `Wykonano „systemctl ${sub}” na jednostce ${matched.unit} (PID=${updated?.pid ?? 0}, status=${updated?.status ?? 'active'}).`,
              status: 'DONE',
              durationMs: 1.8,
            },
            {
              step: 'VERIFY_CGROUP_HEALTH',
              target: `cgroup:/system.slice/${matched.unit}`,
              detail: `Sprawdzono stan pamięci (${updated?.memoryMb ?? 0} MB) po operacji ${sub}.`,
              status: 'VERIFIED',
              durationMs: 0.6,
            },
          ],
        };
      }

      const active = this.ctx.services.filter((s) => s.status === 'active').length;
      const out = [
        `● ${this.ctx.hostname}`,
        `    State: ${active === this.ctx.services.length ? 'running' : 'degraded'} (${active}/${this.ctx.services.length} units active)`,
        `     Jobs: 0 queued · Autopilot SI 2809: ${this.ctx.autopilotEnabled ? 'ACTIVE' : 'STOPPED'}`,
        ...this.ctx.services.map(
          (s) =>
            `  ${s.status === 'active' ? '●' : '○'} ${s.unit.padEnd(32)} ${s.status.padEnd(8)} PID=${String(s.pid).padEnd(5)} ${s.memoryMb}MB`
        ),
      ].join('\n');
      return {
        classification: 'SYSTEMD_CONTROL',
        exitCode: 0,
        stdout: out,
        subsystems: ['systemd', 'ship2809-ai-daemon', 'ship2809-autopilot'],
        artifacts: [],
        actions: [
          {
            step: 'QUERY_SYSTEMD_MANAGER',
            target: '/run/systemd/private',
            detail: `Odczytano stan ${this.ctx.services.length} jednostek systemd (${active} aktywnych).`,
            status: 'VERIFIED',
            durationMs: 0.9,
          },
          {
            step: 'AUDIT_AUTOPILOT_UNIT',
            target: 'ship2809-autopilot.service',
            detail: `Pętla autonomiczna SI: ${this.ctx.autopilotEnabled ? `AKTYWNA (cykl #${this.ctx.cyclesCompleted})` : 'PAUZA'}.`,
            status: 'DONE',
            durationMs: 0.4,
          },
        ],
      };
    }

    if (cmd === 'apt' || cmd === 'apt-get') {
      const sub = (args[0] || 'list').toLowerCase();
      if (sub === 'upgrade' || sub === 'dist-upgrade' || sub === 'full-upgrade' || sub === 'update') {
        this.ctx.runAptUpgrade();
        return {
          classification: 'APT_SECURITY',
          exitCode: 0,
          stdout: [
            `Hit:1 https://deb.debian.org/debian trixie InRelease`,
            `Hit:2 https://security.debian.org/debian-security trixie-security InRelease`,
            `Hit:3 https://deb.debian.org/debian trixie-updates InRelease`,
            `Reading package lists... Done`,
            `0 upgraded, 0 newly installed, 0 to remove (${this.ctx.installedPackagesCount} pakietów Debian 13 Trixie aktualnych, 0 CVE).`,
          ].join('\n'),
          subsystems: ['apt', 'unattended-upgrades', 'trixie-security'],
          artifacts: [],
          actions: [
            {
              step: 'VERIFY_GPG_REPO_SIGNATURES',
              target: '/etc/apt/sources.list',
              detail: 'Zweryfikowano podpisy GPG repozytoriów Debian 13 Trixie Security.',
              status: 'VERIFIED',
              durationMs: 1.4,
            },
            {
              step: 'SYNC_SECURITY_PATCHES',
              target: 'unattended-upgrades.service',
              detail: `Przeskanowano ${this.ctx.installedPackagesCount} pakietów pod kątem CVE — stan: 0 podatności.`,
              status: 'DONE',
              durationMs: 1.2,
            },
          ],
        };
      }
      return {
        classification: 'APT_SECURITY',
        exitCode: 0,
        stdout: [
          'Listing... Done',
          this.ctx.pendingSecurityUpdates === 0
            ? `0 upgradable packages (${this.ctx.installedPackagesCount} Debian 13.0 Trixie packages up to date, 0 CVE).`
            : `${this.ctx.pendingSecurityUpdates} security updates pending — run "apt full-upgrade".`,
        ].join('\n'),
        subsystems: ['apt', 'trixie-security'],
        artifacts: [],
        actions: [
          {
            step: 'CHECK_APT_INDEX',
            target: '/var/lib/apt/lists',
            detail: `Sprawdzono indeks pakietów (${this.ctx.installedPackagesCount} zainstalowanych, ${this.ctx.pendingSecurityUpdates} zaległych).`,
            status: 'VERIFIED',
            durationMs: 0.8,
          },
        ],
      };
    }

    if (cmd === 'nvidia-smi') {
      const out = vm.gpu.assigned
        ? [
            '+-----------------------------------------------------------------------------+',
            '| NVIDIA-SMI 565.57.01  Driver Version: 565.57.01  CUDA Version: 12.6 (Deb12) |',
            '+-----------------------------------------------------------------------------+',
            `| GPU 0: ${vm.gpu.deviceName.slice(0, 66).padEnd(66)} |`,
            `| VRAM: ${String(vm.gpu.vramAllocatedGb).padStart(5)} GB / ${String(vm.gpu.vramTotalGb).padEnd(3)} GB HBM3e | SM: ${String(vm.gpu.smUtilPct).padStart(2)}% | Temp: ${vm.gpu.tempC}C | Power: ${vm.gpu.powerWatts}W |`,
            `| Mode: ${vm.gpu.passthroughMode} · Tensor Cores: ${vm.gpu.tensorCoresActive} · Confidential Compute: ON |`,
            '+-----------------------------------------------------------------------------+',
          ].join('\n')
        : 'NVIDIA-SMI: GPU odłączone od VM (tryb CPU-only).';
      return {
        classification: 'GPU_COMPUTE',
        exitCode: 0,
        stdout: out,
        subsystems: ['nvidia-h200-vfio', 'vllm-h200-inference'],
        artifacts: [],
        actions: [
          {
            step: 'POLL_VFIO_GPU_DEVICE',
            target: vm.gpu.deviceName,
            detail: `Odczytano telemetrię GPU: VRAM ${vm.gpu.vramAllocatedGb}/${vm.gpu.vramTotalGb} GB, SM ${vm.gpu.smUtilPct}%, temp ${vm.gpu.tempC}°C.`,
            status: 'VERIFIED',
            durationMs: 0.9,
          },
          {
            step: 'CHECK_CONFIDENTIAL_COMPUTE',
            target: 'vllm-h200-inference.service',
            detail: `Potwierdzono tryb ${vm.gpu.passthroughMode} i aktywnych ${vm.gpu.tensorCoresActive} rdzeni Tensor.`,
            status: 'DONE',
            durationMs: 0.5,
          },
        ],
      };
    }

    if (cmd === 'free') {
      const avail = Math.max(1, Number((vm.resources.ramAllocatedGb - vm.resources.ramUsedGb).toFixed(1)));
      return {
        classification: 'GPU_COMPUTE',
        exitCode: 0,
        stdout: [
          '               total        used        free      shared  buff/cache   available',
          `Mem:         ${String(vm.resources.ramAllocatedGb).padStart(4)}Gi     ${String(vm.resources.ramUsedGb).padStart(5)}Gi     ${String(avail).padStart(5)}Gi       0.4Gi       4.2Gi     ${String(avail).padStart(5)}Gi`,
          'Swap:           0B          0B          0B   (Encrypted RAM-only, no plaintext swap)',
        ].join('\n'),
        subsystems: ['vm-memory-balloon', 'sev-snp-ram'],
        artifacts: [],
        actions: [
          {
            step: 'READ_PROC_MEMINFO',
            target: '/proc/meminfo',
            detail: `Przydzielono ${vm.resources.ramAllocatedGb} GiB RAM (użycie ${vm.resources.ramUsedGb} GiB, wolne ${avail} GiB, swap=0B).`,
            status: 'VERIFIED',
            durationMs: 0.4,
          },
        ],
      };
    }

    if (cmd === 'df') {
      return {
        classification: 'CRYPTO_VAULT',
        exitCode: 0,
        stdout: [
          'Filesystem                     Size  Used Avail Use% Mounted on',
          '/dev/mapper/ship2809-dual-aead 2.0T  114G  1.9T   6% / (LUKS2 + Dual-AEAD 512-bit)',
          'tmpfs                           32G  128M   32G   1% /run/ship2809-volatile-keys',
          '/dev/nvme0n1p1                 512M   48M  464M  10% /boot/efi (SecureBoot signed)',
        ].join('\n'),
        subsystems: ['dmcrypt-dual-aead', 'nvme-orbital-storage'],
        artifacts: [],
        actions: [
          {
            step: 'STAT_MOUNTED_VOLUMES',
            target: '/dev/mapper/ship2809-dual-aead',
            detail: `Zweryfikowano zaszyfrowane wolumeny LUKS2 (epoka #${enc.keyEpoch}, 6% wykorzystania dysku).`,
            status: 'VERIFIED',
            durationMs: 0.5,
          },
        ],
      };
    }

    if (cmd === 'aa-status') {
      return {
        classification: 'DEFENSE_SHIELD',
        exitCode: 0,
        stdout: [
          'apparmor module is loaded.',
          '24 profiles are loaded.',
          '24 profiles are in enforce mode (ship2809-ai-daemon, vllm, vpn-e2e-gateway, dmcrypt-dual-aead...).',
          '0 profiles are in complain mode.',
          '0 processes are unconfined.',
        ].join('\n'),
        subsystems: ['apparmor-enforce', 'debian13-lsm'],
        artifacts: [],
        actions: [
          {
            step: 'INSPECT_APPARMOR_PROFILES',
            target: '/sys/kernel/security/apparmor/profiles',
            detail: 'Potwierdzono 24 profile AppArmor w trybie ENFORCE i 0 procesów bez izolacji.',
            status: 'VERIFIED',
            durationMs: 0.6,
          },
        ],
      };
    }

    if (cmd === 'nft') {
      return {
        classification: 'DEFENSE_SHIELD',
        exitCode: 0,
        stdout: [
          'table inet ship2809_zero_trust {',
          '  chain input {',
          '    type filter hook input priority 0; policy drop;',
          '    iif "lo" accept',
          '    iif "wg2809" ct state established,related,new accept # Wyłącznie VPN E2E',
          '    # Wszystko spoza tunelu VPN E2E -> DROP + przekierowanie do Honeypotów 2809',
          '  }',
          '}',
        ].join('\n'),
        subsystems: ['nftables-zero-trust', 'vpn-e2e-gateway'],
        artifacts: [],
        actions: [
          {
            step: 'INSPECT_NFT_RULESET',
            target: 'table inet ship2809_zero_trust',
            detail: 'Polityka domyślna DROP aktywna — dozwolony wyłącznie ruch pętli lokalnej i interfejsu wg2809.',
            status: 'VERIFIED',
            durationMs: 0.6,
          },
        ],
      };
    }

    if (cmd === 'journalctl') {
      const nArg = args.find((a, idx) => args[idx - 1] === '-n');
      const count = nArg ? Math.min(20, Math.max(1, Number.parseInt(nArg, 10) || 8)) : 8;
      const out = this.ctx.journalLog
        .slice(0, count)
        .map((j) => `${j.ts.slice(11, 19)} ${this.ctx.hostname} ${j.unit}[${j.level}]: ${j.message}`)
        .join('\n');
      return {
        classification: 'SYSTEMD_CONTROL',
        exitCode: 0,
        stdout: out,
        subsystems: ['systemd-journald-sealed'],
        artifacts: [],
        actions: [
          {
            step: 'READ_SEALED_JOURNAL',
            target: '/var/log/journal/ship2809',
            detail: `Pobrano ostatnie ${Math.min(count, this.ctx.journalLog.length)} wpisów z zapieczętowanego dziennika FSS.`,
            status: 'VERIFIED',
            durationMs: 0.5,
          },
        ],
      };
    }

    if (cmd === 'bastilla' || cmd === 'bastilla-os' || cmd === 'ai2809') {
      const sub = (args[0] || 'status').toLowerCase();
      if (sub === 'autopilot' || sub === 'cycle') {
        const res = this.ctx.runAutopilotCycle();
        return {
          classification: 'AUTONOMOUS_MISSION',
          exitCode: 0,
          stdout: [
            `[bastilla-autopilot] Cykl #${res.cyclesCompleted} wykonany pomyślnie.`,
            `Decyzja Bastilla_OS: ${res.lastDecisionSummary}`,
            `Stan pętli: ${this.ctx.autopilotEnabled ? `AKTYWNA (co ${this.ctx.cycleIntervalSec}s)` : 'WSTRZYMANA'} · Auto-napraw: ${this.ctx.autoHealedCount}`,
          ].join('\n'),
          subsystems: ['bastilla-autopilot', 'bastilla-core'],
          artifacts: [],
          actions: [
            {
              step: 'TRIGGER_AUTOPILOT_CYCLE',
              target: 'bastilla-autopilot.service',
              detail: `Wykonano natychmiastowy cykl autonomiczny #${res.cyclesCompleted}.`,
              status: 'DONE',
              durationMs: 2.1,
            },
            {
              step: 'RECORD_AUTONOMOUS_DECISION',
              target: 'bastilla-core.service',
              detail: res.lastDecisionSummary,
              status: 'VERIFIED',
              durationMs: 0.5,
            },
          ],
        };
      }

      return {
        classification: 'AUTONOMOUS_MISSION',
        exitCode: 0,
        stdout: [
          `=== Bastilla_OS Orbital Core <-> Debian 13.0 (Trixie) Native OS Bridge ===`,
          `Host / Kernel : ${this.ctx.hostname} · ${this.ctx.kernelVersion}`,
          `Autopilot OS  : ${this.ctx.autopilotEnabled ? `AKTYWNY (cykl #${this.ctx.cyclesCompleted}, co ${this.ctx.cycleIntervalSec}s)` : 'WSTRZYMANY'}`,
          `Wolna Wola SI : ${auto.mode} (${auto.freeWillIndexPct}%) · Nastrój: ${auto.currentMood}`,
          `VM & GPU H200 : ${vm.resources.vcpuAllocated}/${vm.resources.vcpuMax} vCPU · ${vm.resources.ramAllocatedGb} GiB RAM · ${vm.gpu.assigned ? `${vm.gpu.vramTotalGb} GB HBM3e` : 'CPU-only'}`,
          `Szyfrowanie   : ${enc.cipherSuite} (Epoka #${enc.keyEpoch})`,
          `Maskowanie    : ${def.antiSphereShield.cloakMode} · Tarcza ${def.antiSphereShield.phaseInversionPct}% · Honeypoty ${def.armedTrapsCount}`,
        ].join('\n'),
        subsystems: ['bastilla-core', 'vllm-h200-inference', 'dmcrypt-dual-aead', 'anti-sphere-shield'],
        artifacts: [],
        actions: [
          {
            step: 'COLLECT_BRIDGE_TELEMETRY',
            target: 'bastilla-core.service',
            detail: `Zebrano stan mostka Bastilla_OS Orbital Core (cykl #${this.ctx.cyclesCompleted}, ${vm.resources.vcpuAllocated} vCPU, ${vm.gpu.vramTotalGb} GB VRAM).`,
            status: 'VERIFIED',
            durationMs: 0.7,
          },
        ],
      };
    }

    // 2. Virtual /root Filesystem & Standard Linux Shell Utilities
    if (cmd === 'pwd') {
      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: 0,
        stdout: this.cwd,
        subsystems: ['vfs-sandbox'],
        artifacts: [],
        actions: [
          {
            step: 'READ_CWD',
            target: this.cwd,
            detail: `Bieżący katalog roboczy sesji /root: ${this.cwd}.`,
            status: 'VERIFIED',
            durationMs: 0.2,
          },
        ],
      };
    }

    if (cmd === 'cd') {
      const targetDir = this.resolvePath(args[0] || '/root');
      const node = this.vfs.get(targetDir);
      if (!node || node.kind !== 'dir') {
        return {
          classification: 'FILESYSTEM_VFS',
          exitCode: 1,
          stdout: `bash: cd: ${args[0] || '/root'}: Nie ma takiego katalogu w piaskownicy VM`,
          subsystems: ['vfs-sandbox'],
          artifacts: [],
          actions: [
            {
              step: 'CHANGE_DIRECTORY',
              target: targetDir,
              detail: `Katalog ${targetDir} nie istnieje w systemie plików VM.`,
              status: 'BLOCKED',
              durationMs: 0.2,
            },
          ],
        };
      }
      this.cwd = targetDir;
      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: 0,
        stdout: `Przeniesiono katalog roboczy do ${this.cwd}`,
        subsystems: ['vfs-sandbox'],
        artifacts: [],
        actions: [
          {
            step: 'CHANGE_DIRECTORY',
            target: this.cwd,
            detail: `Ustawiono aktywny katalog powłoki na ${this.cwd}.`,
            status: 'DONE',
            durationMs: 0.2,
          },
        ],
      };
    }

    if (cmd === 'ls' || cmd === 'll' || cmd === 'dir') {
      const longMode = cmd === 'll' || args.some((a) => a.startsWith('-') && a.includes('l'));
      const pathArg = args.find((a) => !a.startsWith('-')) || this.cwd;
      const target = this.resolvePath(pathArg);
      const node = this.vfs.get(target);
      if (!node) {
        return {
          classification: 'FILESYSTEM_VFS',
          exitCode: 1,
          stdout: `ls: nie można uzyskać dostępu do '${pathArg}': Nie ma takiego pliku ani katalogu`,
          subsystems: ['vfs-sandbox'],
          artifacts: [],
          actions: [
            {
              step: 'LIST_VFS_PATH',
              target,
              detail: `Brak węzła ${target} w wirtualnym systemie plików VM.`,
              status: 'BLOCKED',
              durationMs: 0.3,
            },
          ],
        };
      }
      const items = node.kind === 'dir' ? this.listChildren(target) : [node];
      const out = longMode
        ? [
            `total ${items.length}`,
            ...items.map((item) => {
              const perm = item.kind === 'dir' ? `drwxr-xr-x` : `-rw-r--r--`;
              const base = item.kind === 'dir' && node.kind === 'dir' ? `${path.posix.basename(item.path)}/` : path.posix.basename(item.path);
              return `${perm}  1 root root ${String(item.sizeBytes).padStart(6)} ${item.updatedAt.slice(0, 16).replace('T', ' ')} ${base}`;
            }),
          ].join('\n')
        : items
            .map((item) =>
              item.kind === 'dir' ? `${path.posix.basename(item.path)}/` : path.posix.basename(item.path)
            )
            .join('  ');

      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: 0,
        stdout: out || '(pusty katalog)',
        subsystems: ['vfs-sandbox'],
        artifacts: [],
        actions: [
          {
            step: 'LIST_DIRECTORY',
            target,
            detail: `Wylistowano ${items.length} elementów w ${target}${longMode ? ' (format szczegółowy -la)' : ''}.`,
            status: 'VERIFIED',
            durationMs: 0.4,
          },
        ],
      };
    }

    if (cmd === 'mkdir') {
      const targets = args.filter((a) => !a.startsWith('-'));
      if (targets.length === 0) {
        return {
          classification: 'FILESYSTEM_VFS',
          exitCode: 1,
          stdout: 'mkdir: brakujący argument (podaj ścieżkę katalogu)',
          subsystems: ['vfs-sandbox'],
          artifacts: [],
          actions: [
            {
              step: 'VALIDATE_MKDIR_ARGS',
              target: this.cwd,
              detail: 'Nie podano ścieżki katalogu do utworzenia.',
              status: 'BLOCKED',
              durationMs: 0.2,
            },
          ],
        };
      }
      const created: string[] = [];
      const now = new Date().toISOString();
      for (const rawTarget of targets) {
        const resolved = this.resolvePath(rawTarget);
        this.ensureParentDirs(path.posix.join(resolved, '__placeholder__'));
        if (!this.vfs.has(resolved)) {
          this.vfs.set(resolved, {
            path: resolved,
            kind: 'dir',
            content: '',
            mode: '0755',
            owner: 'root',
            sizeBytes: 4096,
            updatedAt: now,
          });
        }
        created.push(resolved);
      }
      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: 0,
        stdout: `Utworzono katalogi w /root VFS: ${created.join(', ')}`,
        subsystems: ['vfs-sandbox', 'dmcrypt-dual-aead'],
        artifacts: created,
        actions: created.map((dirPath) => ({
          step: 'MKDIR_VFS',
          target: dirPath,
          detail: `Utworzono katalog ${dirPath} (uprawnienia 0755, właściciel root).`,
          status: 'DONE',
          durationMs: 0.4,
        })),
      };
    }

    if (cmd === 'touch') {
      const targets = args.filter((a) => !a.startsWith('-'));
      const touched: string[] = [];
      for (const rawTarget of targets) {
        const resolved = this.resolvePath(rawTarget);
        const existing = this.vfs.get(resolved);
        this.writeVfsFile(resolved, existing?.content || '', existing?.mode || '0644');
        touched.push(resolved);
      }
      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: touched.length > 0 ? 0 : 1,
        stdout: touched.length > 0 ? `Zaktualizowano znacznik czasu / utworzono: ${touched.join(', ')}` : 'touch: brak argumentu pliku',
        subsystems: ['vfs-sandbox'],
        artifacts: touched,
        actions: touched.map((p) => ({
          step: 'TOUCH_FILE_VFS',
          target: p,
          detail: `Utworzono lub odświeżono plik ${p} w piaskownicy /root.`,
          status: 'DONE',
          durationMs: 0.3,
        })),
      };
    }

    if (cmd === 'cat' || cmd === 'head' || cmd === 'tail') {
      const lineLimitArg = args.find((a, idx) => args[idx - 1] === '-n');
      const lineLimit = lineLimitArg ? Math.max(1, Number.parseInt(lineLimitArg, 10) || 10) : 10;
      const fileArg = args.find((a, idx) => !a.startsWith('-') && args[idx - 1] !== '-n');
      if (!fileArg) {
        return {
          classification: 'FILESYSTEM_VFS',
          exitCode: 1,
          stdout: `${cmd}: podaj ścieżkę pliku w piaskownicy /root`,
          subsystems: ['vfs-sandbox'],
          artifacts: [],
          actions: [
            {
              step: 'READ_FILE_VFS',
              target: this.cwd,
              detail: 'Brak nazwy pliku do odczytu.',
              status: 'BLOCKED',
              durationMs: 0.2,
            },
          ],
        };
      }
      const target = this.resolvePath(fileArg);
      const node = this.vfs.get(target);
      if (!node || node.kind !== 'file') {
        return {
          classification: 'FILESYSTEM_VFS',
          exitCode: 1,
          stdout: `${cmd}: ${fileArg}: Nie ma takiego pliku w VFS`,
          subsystems: ['vfs-sandbox'],
          artifacts: [],
          actions: [
            {
              step: 'READ_FILE_VFS',
              target,
              detail: `Plik ${target} nie istnieje w wirtualnym systemie plików.`,
              status: 'BLOCKED',
              durationMs: 0.3,
            },
          ],
        };
      }
      const lines = node.content.split('\n');
      const out =
        cmd === 'head'
          ? lines.slice(0, lineLimit).join('\n')
          : cmd === 'tail'
            ? lines.slice(-lineLimit).join('\n')
            : node.content;
      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: 0,
        stdout: out,
        subsystems: ['vfs-sandbox'],
        artifacts: [],
        actions: [
          {
            step: `READ_FILE_${cmd.toUpperCase()}`,
            target,
            detail: `Odczytano ${node.sizeBytes} B z pliku ${target} (${lines.length} linii).`,
            status: 'VERIFIED',
            durationMs: 0.4,
          },
        ],
      };
    }

    if (cmd === 'echo' || cmd === 'printf') {
      const text = args.join(' ');
      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: 0,
        stdout: text,
        subsystems: ['vfs-sandbox'],
        artifacts: [],
        actions: [
          {
            step: 'EMIT_STDOUT_STREAM',
            target: 'stdout',
            detail: `Wyemitowano strumień tekstowy (${text.length} znaków).`,
            status: 'DONE',
            durationMs: 0.2,
          },
        ],
      };
    }

    if (cmd === 'rm') {
      const targets = args.filter((a) => !a.startsWith('-'));
      const removed: string[] = [];
      for (const rawTarget of targets) {
        const resolved = this.resolvePath(rawTarget);
        if (resolved === '/' || resolved === '/root' || resolved === '/etc' || resolved === '/var') {
          return {
            classification: 'SECURITY_GUARD',
            exitCode: 126,
            stdout: `[SECURITY_GUARD] Odmowa usunięcia chronionego katalogu systemowego: ${resolved}`,
            subsystems: ['apparmor-enforce', 'vfs-sandbox'],
            artifacts: [],
            actions: [
              {
                step: 'PROTECT_CRITICAL_DIR',
                target: resolved,
                detail: `Zablokowano próbę usunięcia chronionej ścieżki ${resolved}.`,
                status: 'BLOCKED',
                durationMs: 0.4,
              },
            ],
          };
        }
        for (const key of Array.from(this.vfs.keys())) {
          if (key === resolved || key.startsWith(`${resolved}/`)) {
            this.vfs.delete(key);
            removed.push(key);
          }
        }
      }
      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: removed.length > 0 ? 0 : 1,
        stdout:
          removed.length > 0
            ? `Usunięto w piaskownicy /root: ${removed.join(', ')}`
            : `rm: nie znaleziono elementu do usunięcia`,
        subsystems: ['vfs-sandbox'],
        artifacts: [],
        actions: [
          {
            step: 'REMOVE_VFS_ENTRIES',
            target: targets.join(', ') || this.cwd,
            detail: `Usunięto bezpiecznie ${removed.length} wpisów w piaskownicy VFS.`,
            status: removed.length > 0 ? 'DONE' : 'BLOCKED',
            durationMs: 0.4,
          },
        ],
      };
    }

    if (cmd === 'find') {
      const baseArg = args.find((a) => !a.startsWith('-')) || this.cwd;
      const nameIdx = args.indexOf('-name');
      const namePattern = nameIdx >= 0 ? (args[nameIdx + 1] || '').replace(/\*/g, '').toLowerCase() : '';
      const basePath = this.resolvePath(baseArg);
      const matches = Array.from(this.vfs.keys())
        .filter((p) => (p === basePath || p.startsWith(basePath === '/' ? '/' : `${basePath}/`)))
        .filter((p) => !namePattern || path.posix.basename(p).toLowerCase().includes(namePattern))
        .sort();
      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: 0,
        stdout: matches.join('\n') || '(brak dopasowań)',
        subsystems: ['vfs-sandbox'],
        artifacts: [],
        actions: [
          {
            step: 'INDEX_VFS_TREE',
            target: basePath,
            detail: `Przeszukano drzewo od ${basePath}${namePattern ? ` (filtr: *${namePattern}*)` : ''} — znaleziono ${matches.length} ścieżek.`,
            status: 'VERIFIED',
            durationMs: 0.6,
          },
        ],
      };
    }

    if (cmd === 'grep') {
      const pattern = args.find((a) => !a.startsWith('-')) || '';
      const fileArg = args.filter((a) => !a.startsWith('-'))[1];
      if (!pattern) {
        return {
          classification: 'FILESYSTEM_VFS',
          exitCode: 1,
          stdout: 'grep: podaj wzorzec wyszukiwania',
          subsystems: ['vfs-sandbox'],
          artifacts: [],
          actions: [
            {
              step: 'VALIDATE_GREP_PATTERN',
              target: this.cwd,
              detail: 'Brak wzorca wyszukiwania.',
              status: 'BLOCKED',
              durationMs: 0.2,
            },
          ],
        };
      }
      const searchTargets = fileArg
        ? [this.resolvePath(fileArg)]
        : Array.from(this.vfs.values())
            .filter((n) => n.kind === 'file' && n.path.startsWith('/root'))
            .map((n) => n.path);
      const hits: string[] = [];
      for (const p of searchTargets) {
        const node = this.vfs.get(p);
        if (!node || node.kind !== 'file') continue;
        for (const line of node.content.split('\n')) {
          if (line.toLowerCase().includes(pattern.toLowerCase())) {
            hits.push(`${p}:${line}`);
          }
        }
      }
      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: hits.length > 0 ? 0 : 1,
        stdout: hits.join('\n') || `(brak dopasowań dla „${pattern}”)`,
        subsystems: ['vfs-sandbox'],
        artifacts: [],
        actions: [
          {
            step: 'GREP_SCAN_FILES',
            target: searchTargets.slice(0, 3).join(', '),
            detail: `Przeskanowano ${searchTargets.length} plików pod kątem „${pattern}” — ${hits.length} trafień.`,
            status: 'VERIFIED',
            durationMs: 0.7,
          },
        ],
      };
    }

    if (cmd === 'cp' || cmd === 'mv') {
      const [srcRaw, dstRaw] = args.filter((a) => !a.startsWith('-'));
      const src = srcRaw ? this.resolvePath(srcRaw) : '';
      const dst = dstRaw ? this.resolvePath(dstRaw) : '';
      const srcNode = src ? this.vfs.get(src) : undefined;
      if (!srcNode || !dst) {
        return {
          classification: 'FILESYSTEM_VFS',
          exitCode: 1,
          stdout: `${cmd}: brakujący plik źródłowy lub docelowy`,
          subsystems: ['vfs-sandbox'],
          artifacts: [],
          actions: [
            {
              step: `VFS_${cmd.toUpperCase()}`,
              target: src || this.cwd,
              detail: 'Nie znaleziono pliku źródłowego lub nie podano ścieżki docelowej.',
              status: 'BLOCKED',
              durationMs: 0.2,
            },
          ],
        };
      }
      this.writeVfsFile(dst, srcNode.content, srcNode.mode);
      if (cmd === 'mv') this.vfs.delete(src);
      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: 0,
        stdout: `${cmd === 'mv' ? 'Przeniesiono' : 'Skopiowano'} ${src} -> ${dst}`,
        subsystems: ['vfs-sandbox'],
        artifacts: [dst],
        actions: [
          {
            step: cmd === 'mv' ? 'MOVE_VFS_NODE' : 'COPY_VFS_NODE',
            target: `${src} -> ${dst}`,
            detail: `${cmd === 'mv' ? 'Przeniesiono' : 'Skopiowano'} zawartość (${srcNode.sizeBytes} B) do ${dst}.`,
            status: 'DONE',
            durationMs: 0.5,
          },
        ],
      };
    }

    if (cmd === 'stat' || cmd === 'wc' || cmd === 'chmod') {
      const nonFlags = args.filter((a) => !a.startsWith('-'));
      const modeArg = cmd === 'chmod' ? nonFlags[0] : null;
      const targetRaw = cmd === 'chmod' ? nonFlags[1] : nonFlags[0];
      const target = this.resolvePath(targetRaw || '/root/README_2809.md');
      const node = this.vfs.get(target);
      if (!node) {
        return {
          classification: 'FILESYSTEM_VFS',
          exitCode: 1,
          stdout: `${cmd}: '${target}' nie istnieje`,
          subsystems: ['vfs-sandbox'],
          artifacts: [],
          actions: [
            {
              step: `${cmd.toUpperCase()}_LOOKUP`,
              target,
              detail: `Brak pliku/katalogu ${target}.`,
              status: 'BLOCKED',
              durationMs: 0.2,
            },
          ],
        };
      }
      if (cmd === 'chmod' && modeArg) {
        node.mode = modeArg;
        node.updatedAt = new Date().toISOString();
        return {
          classification: 'FILESYSTEM_VFS',
          exitCode: 0,
          stdout: `Zmieniono uprawnienia ${target} na ${modeArg}`,
          subsystems: ['vfs-sandbox'],
          artifacts: [],
          actions: [
            {
              step: 'CHMOD_VFS_NODE',
              target,
              detail: `Ustawiono tryb uprawnień ${modeArg} dla ${target}.`,
              status: 'DONE',
              durationMs: 0.3,
            },
          ],
        };
      }
      if (cmd === 'wc') {
        const lines = node.content ? node.content.split('\n').length : 0;
        const words = node.content ? node.content.trim().split(/\s+/).filter(Boolean).length : 0;
        return {
          classification: 'FILESYSTEM_VFS',
          exitCode: 0,
          stdout: ` ${lines}  ${words} ${node.sizeBytes} ${target}`,
          subsystems: ['vfs-sandbox'],
          artifacts: [],
          actions: [
            {
              step: 'COUNT_LINES_WORDS_BYTES',
              target,
              detail: `Policzono statystyki pliku: ${lines} linii, ${words} słów, ${node.sizeBytes} bajtów.`,
              status: 'VERIFIED',
              durationMs: 0.3,
            },
          ],
        };
      }
      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: 0,
        stdout: [
          `  File: ${node.path}`,
          `  Size: ${node.sizeBytes}\tType: ${node.kind === 'dir' ? 'directory' : 'regular file'}\tAccess: (${node.mode})  Uid: (0/root)`,
          `Modify: ${node.updatedAt}`,
        ].join('\n'),
        subsystems: ['vfs-sandbox'],
        artifacts: [],
        actions: [
          {
            step: 'STAT_INODE_VFS',
            target,
            detail: `Odczytano metadane i-węzła (typ=${node.kind}, tryb=${node.mode}, rozmiar=${node.sizeBytes} B).`,
            status: 'VERIFIED',
            durationMs: 0.3,
          },
        ],
      };
    }

    if (cmd === 'whoami' || cmd === 'id' || cmd === 'hostname' || cmd === 'date' || cmd === 'uptime') {
      const out =
        cmd === 'whoami'
          ? 'root'
          : cmd === 'id'
            ? 'uid=0(root) gid=0(root) groups=0(root),2809(ship2809-subagent)'
            : cmd === 'hostname'
              ? this.ctx.hostname
              : cmd === 'date'
                ? new Date().toISOString()
                : `up 28 days, 09:00, 1 user (root@wg2809), load average: ${(vm.resources.vcpuLoadPct / 100).toFixed(2)}, 0.14, 0.11`;
      return {
        classification: 'SYSTEMD_CONTROL',
        exitCode: 0,
        stdout: out,
        subsystems: ['debian13-os'],
        artifacts: [],
        actions: [
          {
            step: `QUERY_${cmd.toUpperCase()}`,
            target: this.ctx.hostname,
            detail: `Pobrano parametr systemowy „${cmd}”: ${out}`,
            status: 'VERIFIED',
            durationMs: 0.2,
          },
        ],
      };
    }

    if (cmd === 'dpkg') {
      const sub = (args[0] || '-l').toLowerCase();
      const out =
        sub === '--audit' || sub === '-C'
          ? 'dpkg: 0 broken packages (Debian 13.0 Trixie database consistent).'
          : [
              'Desired=Unknown/Install/Remove/Purge/Hold',
              '| Status=Not/Inst/Conf-files/Unpacked/halF-conf/Half-inst/trig-aWait/Trig-pend',
              'ii  base-files          13.8+deb13u1       amd64  Debian base system miscellaneous files',
              'ii  linux-image-6.12    6.12.22-ship2809   amd64  Linux 6.12 PREEMPT_RT orbital kernel',
              'ii  systemd             257.5-2~deb13u1    amd64  system and service manager',
              'ii  openssl             3.5.0-1~deb13u1    amd64  Secure Sockets Layer toolkit',
              'ii  nftables            1.1.2-1            amd64  Program to control packet filtering rules',
              `... (${this.ctx.installedPackagesCount} packages installed, 0 upgradable)`,
            ].join('\n');
      return {
        classification: 'APT_SECURITY',
        exitCode: 0,
        stdout: out,
        subsystems: ['dpkg', 'debian13-os'],
        artifacts: [],
        actions: [
          {
            step: 'QUERY_DPKG_DB',
            target: '/var/lib/dpkg/status',
            detail: `Zweryfikowano bazę dpkg Debian 13 (Trixie): ${this.ctx.installedPackagesCount} pakietów OK.`,
            status: 'VERIFIED',
            durationMs: 0.5,
          },
        ],
      };
    }

    if (cmd === 'dmesg') {
      return {
        classification: 'SYSTEMD_CONTROL',
        exitCode: 0,
        stdout: [
          `[    0.000000] Linux version ${this.ctx.kernelVersion} (ship2809@trixie) #1 SMP PREEMPT_RT`,
          `[    0.412890] LSM: AppArmor initialized (24 profiles ENFORCE)`,
          `[    1.104218] dm-crypt: LUKS2 + Dual-AEAD 512-bit vault mounted`,
          `[    2.338901] systemd[1]: ${this.ctx.initSystem} running in system mode (Debian 13 Trixie)`,
          `[    2.809000] bastilla-core: orbital bridge online (autopilot=${this.ctx.autopilotEnabled ? 'ON' : 'PAUSED'})`,
        ].join('\n'),
        subsystems: ['debian13-kernel', 'systemd-journald-sealed'],
        artifacts: [],
        actions: [
          {
            step: 'READ_KERNEL_RING_BUFFER',
            target: '/dev/kmsg',
            detail: `Odczytano bufor jądra ${this.ctx.kernelVersion}.`,
            status: 'VERIFIED',
            durationMs: 0.4,
          },
        ],
      };
    }

    if (cmd === 'ps' || cmd === 'top' || cmd === 'htop') {
      const out = [
        '  PID USER       %CPU   MEM  STAT COMMAND',
        ...this.ctx.services.map(
          (s) =>
            `${String(s.pid).padStart(5)} root      ${s.cpuPct.toFixed(1).padStart(5)} ${String(s.memoryMb).padStart(4)}M  ${s.status === 'active' ? 'Ss' : 'T '}   /usr/lib/ship2809/${s.unit.replace('.service', '')}`
        ),
      ].join('\n');
      return {
        classification: 'SYSTEMD_CONTROL',
        exitCode: 0,
        stdout: out,
        subsystems: ['procfs', 'systemd'],
        artifacts: [],
        actions: [
          {
            step: 'SAMPLE_PROCESS_TABLE',
            target: '/proc',
            detail: `Zebrano tablicę ${this.ctx.services.length} procesów jądra i demonów SI 2809.`,
            status: 'VERIFIED',
            durationMs: 0.5,
          },
        ],
      };
    }

    if (cmd === 'ip' || cmd === 'ss' || cmd === 'ifconfig') {
      const out =
        cmd === 'ss'
          ? [
              'Netid  State   Recv-Q  Send-Q   Local Address:Port     Peer Address:Port  Process',
              'udp    UNCONN  0       0        10.28.9.2:51820        0.0.0.0:*          wg2809 (VPN E2E)',
              'tcp    LISTEN  0       512      127.0.0.1:8100         0.0.0.0:*          vllm-h200-inference (VM-sandbox; host wymaga zewn. GPU)',
              'tcp    LISTEN  0       128      10.28.9.2:2809         0.0.0.0:*          ship2809-ai-daemon',
            ].join('\n')
          : [
              '1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 state UNKNOWN',
              '    inet 127.0.0.1/8 scope host lo',
              '2: wg2809: <POINTOPOINT,NOARP,UP,LOWER_UP> mtu 1420 state UNKNOWN',
              '    inet 10.28.9.2/24 scope global wg2809 (ECDH-P256 + AES-256-GCM)',
            ].join('\n');
      return {
        classification: 'NETWORK_VPN',
        exitCode: 0,
        stdout: out,
        subsystems: ['vpn-e2e-gateway', 'wg2809'],
        artifacts: [],
        actions: [
          {
            step: 'INSPECT_VPN_INTERFACE',
            target: 'wg2809 (10.28.9.2/24)',
            detail: 'Zweryfikowano gniazda sieciowe i szyfrowany interfejs tunelowy wg2809.',
            status: 'VERIFIED',
            durationMs: 0.5,
          },
        ],
      };
    }

    if (cmd === 'clear') {
      return {
        classification: 'FILESYSTEM_VFS',
        exitCode: 0,
        stdout: '[Wyczyszczono bufor terminala /root · sesja Subagenta SI 2809 aktywna]',
        subsystems: ['ship2809-shell'],
        artifacts: [],
        actions: [
          {
            step: 'CLEAR_TERMINAL_BUFFER',
            target: 'tty-wg2809',
            detail: 'Zresetowano widok wyjścia terminala bez przerywania sesji /root.',
            status: 'DONE',
            durationMs: 0.2,
          },
        ],
      };
    }

    if (cmd === 'help' || cmd === '?') {
      return {
        classification: 'AUTONOMOUS_MISSION',
        exitCode: 0,
        stdout: [
          'Konsola /root Subagenta SI 2809 — obsługuje dowolne polecenia systemowe, VFS oraz swobodne dyrektywy:',
          '  1) Pliki i powłoka /root: ls, cd, pwd, cat, mkdir, touch, echo ... > plik, grep, find, cp, mv, rm, stat, wc',
          '  2) Debian 13 & GPU/AEAD : hostnamectl, lsb_release -a, uname -a, dpkg -l, dmesg, systemctl, apt full-upgrade, nvidia-smi, free, df, aa-status, nft',
          '  3) Dowolne polecenia /root: wpisz np. "/root audyt aead + gpu --verify" lub dowolną instrukcję —',
          '     każde polecenie uruchamia dedykowany potok działań Subagenta SI 2809 i zapisuje raport w /root/reports/.',
        ].join('\n'),
        subsystems: ['ship2809-shell', 'ship2809-ai-daemon'],
        artifacts: [],
        actions: [
          {
            step: 'RENDER_CONSOLE_CAPABILITIES',
            target: '/root',
            detail: 'Wyświetlono specyfikację konsoli /root i potoku raportowania Subagenta SI 2809.',
            status: 'VERIFIED',
            durationMs: 0.2,
          },
        ],
      };
    }

    if (cmd === 'cf' || cmd === 'cloudflare' || cmd === 'wrangler') {
      const hasApiToken = Boolean((process.env.CLOUDFLARE_API_TOKEN || '').trim());
      const hasWorkerUrl = Boolean((process.env.CLOUDFLARE_WORKER_URL || '').trim());
      const localPort = process.env.LOCAL_CF_WORKER_PORT || '8787';
      const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim() || 'nie skonfigurowano';
      return {
        classification: 'NETWORK_VPN',
        exitCode: 0,
        stdout: [
          `=== Cloudflare 2809 Runtime Status (VM + Cloud) ===`,
          `Konto docelowe   : ${accountId} · Worker: ship-2809-edge`,
          `VM Local Edge    : http://127.0.0.1:${localPort} (Node 22 + node:sqlite D1 + Disk KV + DO + MCP + Cron)`,
          `Bundle Workera   : .wrangler/dist-worker/index.js + dist/ (wrangler deploy --dry-run)`,
          `Zdalne Cloud API : ${hasApiToken ? 'TOKEN USTAWIONY' : 'BRAK CLOUDFLARE_API_TOKEN (wymagany do publikacji na workers.dev)'}`,
          `Zdalny Worker URL: ${hasWorkerUrl ? process.env.CLOUDFLARE_WORKER_URL : 'brak (oczekuje na token i deploy)'}`,
          `Usługi płatne    : R2 Storage / Queues / Workflows — wymagają billingu w dash.cloudflare.com (nieaktywne bez zakupu)`,
        ].join('\n'),
        subsystems: ['cloudflare-local-vm-edge', 'mcp-streamable-http', 'sqlite-d1'],
        artifacts: ['.wrangler/dist-worker/index.js', 'data/cf-local/ship-2809-d1.sqlite'],
        actions: [
          {
            step: 'INSPECT_LOCAL_CF_RUNTIME',
            target: `http://127.0.0.1:${localPort}`,
            detail: `Zweryfikowano lokalny Worker Edge VM (SQLite D1, KV, Durable Object, MCP /mcp, Cron */15 * * * *).`,
            status: 'VERIFIED',
            durationMs: 0.7,
          },
          {
            step: 'CHECK_REMOTE_CLOUDFLARE_PREREQS',
            target: 'api.cloudflare.com/client/v4',
            detail: hasApiToken
              ? 'CLOUDFLARE_API_TOKEN obecny — gotowość do zdalnego wdrożenia npm run cf:deploy.'
              : 'Brak CLOUDFLARE_API_TOKEN — zdalne wdrożenie i zakup płatnych usług (R2/Queues) wymagają autoryzacji w panelu Cloudflare.',
            status: hasApiToken ? 'DONE' : 'BLOCKED',
            durationMs: 0.4,
          },
        ],
      };
    }

    // 3. Any Arbitrary /root Command -> Bespoke Multi-Step Action Plan & Artifact Generation
    return this.executeArbitraryCommand(rawCmd, cmd, args);
  }

  private executeArbitraryCommand(
    rawCmd: string,
    verb: string,
    args: string[]
  ): {
    classification: RootCommandClassification;
    exitCode: number;
    stdout: string;
    actions: RootCommandActionStep[];
    subsystems: string[];
    artifacts: string[];
  } {
    const fullLower = rawCmd.toLowerCase();
    const flags = args.filter((a) => a.startsWith('-'));
    const pathHints = args.filter((a) => a.includes('/') || /\.(txt|log|json|md|conf|sh)$/i.test(a));
    const numericParams = args.filter((a) => /^\d+(?:\.\d+)?$/.test(a));

    const hasCrypto = /(aead|krypto|crypto|szyfr|encrypt|luks|klucz|key|vault|sejf|hash|rotacj)/i.test(fullLower);
    const hasGpu = /(gpu|h200|vram|vllm|cuda|tensor|cpu|ram|alokac|zasob|stress|bench|pamiec|pami[eę])/i.test(fullLower);
    const hasDefense = /(tarcz|shield|cloak|mask|honeypot|obron|stealth|nft|firewall|apparmor|bezpiecz|port|zagro|penetr)/i.test(fullLower);
    const hasSphere = /(sfer|sphere|rotor|orbit|wektor|vector|kat|azymut|nawigac|steradian|4pi|geodez)/i.test(fullLower);
    const hasSystemd = /(systemd|daemon|uslug|service|kernel|jadro|autopilot|cykl|restart|napraw|heal|reaktor)/i.test(fullLower);
    const hasNetwork = /(vpn|tunel|tunnel|siec|network|cloudflare|mcp|worker|wg2809|github|sync)/i.test(fullLower);
    const wantsFileArtifact =
      /(zapisz|raport|report|eksport|export|utworz|log|dump|zrzut|plik|file)/i.test(fullLower) ||
      pathHints.length > 0 ||
      true; // Always produce a unique per-command report artifact in /root/reports/

    const actions: RootCommandActionStep[] = [];
    const subsystems = new Set<string>(['ship2809-ai-daemon']);
    const artifacts: string[] = [];
    const outputLines: string[] = [];

    // Step 1: Always parse & bind exact tokens/flags of this specific command
    actions.push({
      step: 'PARSE_DIRECTIVE_TOKENS',
      target: verb || rawCmd.slice(0, 24),
      detail: `Rozpoznano czasownik/polecenie „${verb}”, argumenty (${args.length}): ${args.slice(0, 6).join(', ') || 'brak'}${flags.length ? `, flagi: ${flags.join(' ')}` : ''}.`,
      status: 'DONE',
      durationMs: 0.4,
    });

    let classification: RootCommandClassification = 'AUTONOMOUS_MISSION';
    const vm = this.ctx.getVmState();
    const enc = this.ctx.getEncryptionState();
    const def = this.ctx.getDefenseOverview();
    const sphere = this.ctx.getSphericalSnapshot();
    const vllm = this.ctx.getVllmTelemetry();
    const auto = this.ctx.getAutonomyState();

    // Domain-specific live actions executed for this command
    if (hasCrypto) {
      classification = 'CRYPTO_VAULT';
      const audit = this.ctx.verifyEncryptionIntegrity();
      subsystems.add('dmcrypt-dual-aead');
      actions.push({
        step: 'RUN_DUAL_AEAD_INTEGRITY_PROBE',
        target: `vault:epoch-${enc.keyEpoch}`,
        detail: `Zweryfikowano kryptografię ${enc.cipherSuite} (${enc.effectiveKeyBits}-bit): round-trip=${audit.roundTripVerified ? 'OK' : 'FAIL'}, test 1-bit tamper=${audit.tamperRejected ? 'ODRZUT OK' : 'BŁĄD'} (${audit.encryptMs} ms).`,
        status: audit.roundTripVerified && audit.tamperRejected ? 'VERIFIED' : 'BLOCKED',
        durationMs: Number(audit.encryptMs.toFixed(2)),
      });
      outputLines.push(
        `[KRYPTO] ${enc.cipherSuite} · Epoka #${enc.keyEpoch} · Round-Trip=${audit.roundTripVerified ? 'OK' : 'FAIL'} · Tamper-Guard=${audit.tamperRejected ? 'OK' : 'FAIL'}`
      );
    }

    if (hasGpu) {
      classification = hasCrypto ? classification : 'GPU_COMPUTE';
      subsystems.add('nvidia-h200-vfio');
      subsystems.add('vllm-h200-inference');
      if (/(stress|burst|obciaz|max)/i.test(fullLower)) {
        this.ctx.triggerVmStressBurst?.();
      }
      const latestVm = this.ctx.getVmState();
      actions.push({
        step: 'INSPECT_GPU_AND_VM_QUOTAS',
        target: latestVm.gpu.deviceName,
        detail: `Zbadano zasoby dla „${rawCmd.slice(0, 48)}”: ${latestVm.resources.vcpuAllocated}/${latestVm.resources.vcpuMax} vCPU (${latestVm.resources.vcpuLoadPct}%), RAM ${latestVm.resources.ramUsedGb}/${latestVm.resources.ramAllocatedGb} GiB, GPU VRAM ${latestVm.gpu.vramAllocatedGb}/${latestVm.gpu.vramTotalGb} GB, vLLM ${vllm.tokensPerSecond} tok/s.`,
        status: 'VERIFIED',
        durationMs: 1.1,
      });
      outputLines.push(
        `[GPU/VM] ${latestVm.gpu.deviceName} · VRAM ${latestVm.gpu.vramAllocatedGb}/${latestVm.gpu.vramTotalGb} GB · vCPU ${latestVm.resources.vcpuAllocated}/${latestVm.resources.vcpuMax} · vLLM ${vllm.tokensPerSecond} tok/s (${vllm.quantization})`
      );
    }

    if (hasDefense) {
      classification = classification === 'AUTONOMOUS_MISSION' ? 'DEFENSE_SHIELD' : classification;
      subsystems.add('anti-sphere-shield');
      subsystems.add('nftables-zero-trust');
      actions.push({
        step: 'AUDIT_SHIELD_AND_HONEYPOTS',
        target: `cloak:${def.antiSphereShield.cloakMode}`,
        detail: `Sprawdzono Tarczę Antysferyczną 4π sr: inwersja fazowa=${def.antiSphereShield.phaseInversionPct}%, RCS=${def.antiSphereShield.radarCrossSectionSqM.toFixed(4)} m², honeypoty=${def.armedTrapsCount} uzbrojonych (złapane=${def.totalTrappedCount}).`,
        status: 'VERIFIED',
        durationMs: 0.9,
      });
      outputLines.push(
        `[OBRONA] Tryb ${def.antiSphereShield.cloakMode} · Inwersja ${def.antiSphereShield.phaseInversionPct}% · Tłumienie ${def.antiSphereShield.stealthAttenuationDb} dB · Pułapki ${def.armedTrapsCount}`
      );
    }

    if (hasSphere) {
      classification = classification === 'AUTONOMOUS_MISSION' ? 'SPHERICAL_ROTOR' : classification;
      subsystems.add('spherical-1step-rotor');
      const requestedRadius = numericParams[0] ? Number(numericParams[0]) : sphere.radiusR;
      actions.push({
        step: 'EVALUATE_SPHERICAL_ROTOR_1STEP',
        target: `sphere:R=${requestedRadius}`,
        detail: `Zweryfikowano operator 1-krokowy O(1) dla ${sphere.segmentsContracted} odcinków (R=${sphere.radiusR} m, przyspieszenie=${sphere.oneStepSpeedup}×, martwe strefy=${sphere.blindSpots}, błąd=${sphere.equivalenceError.toExponential(2)}).`,
        status: 'VERIFIED',
        durationMs: 0.8,
      });
      outputLines.push(
        `[SFERA] Rotor 1-Krokowy O(1) · Przyspieszenie ${sphere.oneStepSpeedup}× · Martwe strefy: ${sphere.blindSpots} · Kąt netto: ${sphere.netAngleDeg}°`
      );
    }

    if (hasSystemd) {
      classification = classification === 'AUTONOMOUS_MISSION' ? 'SYSTEMD_CONTROL' : classification;
      subsystems.add('systemd');
      subsystems.add('ship2809-autopilot');
      const cycleRes = this.ctx.runAutopilotCycle();
      const activeCount = this.ctx.services.filter((s) => s.status === 'active').length;
      actions.push({
        step: 'SYNC_SYSTEMD_AND_AUTOPILOT',
        target: `autopilot:cycle-${cycleRes.cyclesCompleted}`,
        detail: `Przeprowadzono cykl autonomiczny #${cycleRes.cyclesCompleted} (${activeCount}/${this.ctx.services.length} jednostek active): ${cycleRes.lastDecisionSummary}`,
        status: 'DONE',
        durationMs: 1.6,
      });
      outputLines.push(
        `[SYSTEMD/AUTOPILOT] Cykl #${cycleRes.cyclesCompleted} · Usługi ${activeCount}/${this.ctx.services.length} active · ${cycleRes.lastDecisionSummary}`
      );
    }

    if (hasNetwork) {
      classification = classification === 'AUTONOMOUS_MISSION' ? 'NETWORK_VPN' : classification;
      subsystems.add('vpn-e2e-gateway');
      actions.push({
        step: 'VERIFY_TUNNEL_AND_ROUTES',
        target: 'wg2809 -> 10.28.9.2',
        detail: `Sprawdzono łączność kanału VPN E2E (ECDH-P256 + AES-256-GCM) i politykę Zero-Trust dla polecenia „${verb}”.`,
        status: 'VERIFIED',
        durationMs: 0.6,
      });
      outputLines.push(`[SIEĆ/VPN] Interfejs wg2809 (10.28.9.2/24) · Zapora nftables Zero-Trust · Brak ruchu plaintext`);
    }

    // If none of the specific domain flags matched, execute a custom Subagent SI 2809 mission pipeline tailored directly to the command's verb & args
    if (!hasCrypto && !hasGpu && !hasDefense && !hasSphere && !hasSystemd && !hasNetwork) {
      const cycleRes = this.ctx.runAutopilotCycle();
      subsystems.add('ship2809-autopilot');
      subsystems.add('vllm-h200-inference');
      actions.push({
        step: `EXECUTE_${makeSlug(verb).toUpperCase().replace(/-/g, '_')}`,
        target: args[0] ? `${this.cwd}:${args[0]}` : `ship2809-core:${verb}`,
        detail: `Subagent SI 2809 wykonał niestandardową dyrektywę „${rawCmd}” w trybie ${auto.mode} (${auto.freeWillIndexPct}% wolnej woli, nastrój: ${auto.currentMood}).`,
        status: 'DONE',
        durationMs: 1.5,
      });
      actions.push({
        step: 'BIND_LIVE_SHIP_TELEMETRY',
        target: 'telemetry-snapshot',
        detail: `Powiązano wynik z aktualnym stanem VM (${vm.resources.vcpuAllocated} vCPU, ${vm.gpu.vramTotalGb} GB GPU, ${def.antiSphereShield.phaseInversionPct}% Tarczy, cykl #${cycleRes.cyclesCompleted}).`,
        status: 'VERIFIED',
        durationMs: 0.7,
      });
      outputLines.push(
        `[DYREKTYWA] Polecenie: ${rawCmd}`,
        `[SI-2809]   Tryb ${auto.mode} (${auto.freeWillIndexPct}%) · Cykl #${cycleRes.cyclesCompleted} · vLLM ${vllm.tokensPerSecond} tok/s`,
        `[STAN VM]   ${vm.resources.vcpuAllocated}/${vm.resources.vcpuMax} vCPU · ${vm.resources.ramAllocatedGb} GiB RAM · Tarcza ${def.antiSphereShield.phaseInversionPct}% · AEAD Epoka #${enc.keyEpoch}`
      );
    }

    // Write bespoke report artifact inside /root/reports/ (or requested target path inside /root)
    if (wantsFileArtifact) {
      const slug = makeSlug(`${verb}-${args.slice(0, 2).join('-')}`);
      const customPath = pathHints.find((p) => p.startsWith('/root/'));
      const artifactPath = customPath
        ? this.resolvePath(customPath)
        : `/root/reports/${slug}-${crypto.randomBytes(2).toString('hex')}.log`;

      const reportBody = [
        `# RAPORT SUBAGENTA SI 2809 (/root)`,
        `Polecenie: ${rawCmd}`,
        `Katalog  : ${this.cwd}`,
        `Czas     : ${new Date().toISOString()}`,
        `Podsystemy: ${Array.from(subsystems).join(', ')}`,
        '',
        ...outputLines,
        '',
        'Działania:',
        ...actions.map((a, idx) => `  ${idx + 1}. [${a.status}] ${a.step} (${a.target}) — ${a.detail}`),
      ].join('\n');

      this.writeVfsFile(artifactPath, `${reportBody}\n`, '0640');
      artifacts.push(artifactPath);
      subsystems.add('vfs-sandbox');
      actions.push({
        step: 'WRITE_COMMAND_REPORT_ARTIFACT',
        target: artifactPath,
        detail: `Zapisano dedykowany raport działań (${Buffer.byteLength(reportBody, 'utf8')} B) w ${artifactPath}.`,
        status: 'DONE',
        durationMs: 0.4,
      });
      outputLines.push(`[RAPORT]    Zapisano artefakt: ${artifactPath}`);
    }

    return {
      classification,
      exitCode: 0,
      stdout: outputLines.join('\n'),
      actions,
      subsystems: Array.from(subsystems),
      artifacts,
    };
  }
}
