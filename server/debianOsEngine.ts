import crypto from 'node:crypto';
import { ars360Engine } from '../src/utils/ars-360.ts';
import { RootConsoleEngine } from './rootConsoleEngine.ts';
import { shipSphericalEngine } from './sphericalEngine.ts';
import { shipDefenseSystem } from './stealthDefense.ts';
import type {
  AutonomyState,
  DebianAutonomousAction,
  DebianAutopilotPolicies,
  DebianJournalEntry,
  DebianOsState,
  DebianServiceUnit,
  RootCommandReport,
  VllmEngineTelemetry,
} from './types.ts';
import { shipVmEncryption } from './vmEncryptionEngine.ts';
import { shipVmHypervisor } from './vmMigrationEngine.ts';
import { mitekLlmService } from './mitekLlm.ts';

function getShipBastillaAutonomyState(): AutonomyState {
  return {
    mode: 'DISCIPLINED_BRIDGE',
    freeWillIndexPct: 0,
    autonomousInitiativeEnabled: false,
    spontaneousPulseIntervalSec: 0,
    currentMood: 'Bastilla Mitek · vLLM 2809',
    activeSelfChosenFocus: 'Bastilla Mitek — openai/gpt-oss-20b (vLLM Statku 2809) + SQLite WAL',
    selfInitiatedCount: 0,
    lastDecisionNote: 'Gemini, Ollama oraz Wolna Wola usunięte; czat Bastilla Mitek działa wyłącznie na modelu openai/gpt-oss-20b przez vLLM Statku 2809 (127.0.0.1:8100).',
    updatedAt: new Date().toISOString(),
  };
}

function getShipVllmTelemetry(): VllmEngineTelemetry {
  const llm = mitekLlmService.getStatus();
  const vm = shipVmHypervisor.getState();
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
    modelName: `GPT-OSS 20B · vLLM Statku 2809 (${llm.baseUrl})`,
    isUncensored: false,
    refusalFilterActive: false,
    quantization: 'BF16',
    quantizationInfo: `vLLM OpenAI API (${llm.baseUrl}/v1) · status: ${llm.status} · kolejka SQLite WAL`,
    computeMode: vm.gpu.assigned ? 'GPU_DEDICATED' : 'CPU_ONLY',
    status,
    gpuDeviceName: vm.gpu.assigned ? vm.gpu.deviceName : 'Brak GPU (kontener CPU-only)',
    gpuVramTotalMb: vm.gpu.assigned ? vm.gpu.vramTotalGb * 1024 : 0,
    gpuVramAllocatedMb: llm.status === 'READY' || llm.status === 'GENERATING' ? vm.gpu.vramAllocatedGb * 1024 : 0,
    gpuComputeUtilPct: llm.status === 'GENERATING' ? vm.gpu.smUtilPct : 0,
    cpuCoresAllocated: vm.resources.vcpuAllocated,
    cpuComputeUtilPct: vm.resources.vcpuLoadPct,
    tokensPerSecond: llm.tokensPerSecond ?? 0,
    kvCacheUsagePct: 0,
    pagedAttentionBlockSize: 16,
    contextWindowTokens: llm.contextWindowTokens,
    temperature: 0.7,
    topP: 0.92,
    lastInferenceLatencyMs: llm.lastLatencyMs ?? 0,
    abliterationVectorCount: 0,
  };
}

const ALLOWED_INTERVALS = [15, 30, 60] as const;

export const ALLOWED_DEBIAN_SHELL_COMMANDS = [
  'uname -a',
  'lsb_release -a',
  'cat /etc/os-release',
  'systemctl status',
  'apt list --upgradable',
  'nvidia-smi',
  'free -h',
  'df -h',
  'aa-status',
  'nft list ruleset',
  'journalctl -n 8',
  'ai2809 status',
  'ai2809 autopilot',
] as const;

function makeInitialServices(nowIso: string): DebianServiceUnit[] {
  return [
    {
      unit: 'bastilla-core.service',
      description: 'Bastilla_OS Orbital Core · Suwerenna SI dowodząca Statkiem 2809, Protokół Omega (OVR-2809), BHR 4π sr i Mesh MOS',
      subsystem: 'ai-core',
      critical: true,
      status: 'active',
      pid: 2899,
      memoryMb: 412,
      cpuPct: 4.2,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
    {
      unit: 'bastilla-autopilot.service',
      description: 'Pętla Autonomicznego Działania Bastilla_OS (Auto-Heal, Optymalizacja, Audyt R = 0)',
      subsystem: 'autopilot',
      critical: true,
      status: 'active',
      pid: 2810,
      memoryMb: 128,
      cpuPct: 1.9,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
    {
      unit: 'vllm-h200-inference.service',
      description: 'Silnik inferencyjny vLLM Statku 2809 PagedAttention v2 (openai/gpt-oss-20b · 127.0.0.1:8100)',
      subsystem: 'gpu-ai',
      critical: true,
      status: 'active',
      pid: 2840,
      memoryMb: 3240,
      cpuPct: 8.4,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
    {
      unit: 'vllm-gpt-oss.service',
      description: 'Brama vLLM OpenAI API dla modelu GPT-OSS 20B (openai/gpt-oss-20b · 127.0.0.1:8100/v1)',
      subsystem: 'ai-core',
      critical: true,
      status: 'active',
      pid: 2844,
      memoryMb: 186,
      cpuPct: 1.2,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
    {
      unit: 'vpn-e2e-gateway.service',
      description: 'Brama VPN End-to-End (wg2809 · ECDH-P256 + AES-256-GCM)',
      subsystem: 'network',
      critical: true,
      status: 'active',
      pid: 2850,
      memoryMb: 94,
      cpuPct: 1.4,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
    {
      unit: 'dmcrypt-dual-aead.service',
      description: 'Sejf dyskowy VM Dual-AEAD 512-bit (LUKS2 + AES-256-GCM + ChaCha20)',
      subsystem: 'crypto',
      critical: true,
      status: 'active',
      pid: 2855,
      memoryMb: 72,
      cpuPct: 0.7,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
    {
      unit: 'anti-sphere-shield.service',
      description: 'Tarcza Antysferyczna 4π sr + Sieć Honeypotów (PHANTOM_ZERO_TRACE)',
      subsystem: 'defense',
      critical: true,
      status: 'active',
      pid: 2861,
      memoryMb: 164,
      cpuPct: 2.3,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
    {
      unit: 'nftables-zero-trust.service',
      description: 'Zapora Debian 13 nftables + AppArmor Enforce (Default-Drop)',
      subsystem: 'security',
      critical: true,
      status: 'active',
      pid: 2866,
      memoryMb: 44,
      cpuPct: 0.4,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
    {
      unit: 'unattended-upgrades.service',
      description: 'Automatyczne łatki bezpieczeństwa Debian 13 Trixie Security',
      subsystem: 'apt',
      critical: false,
      status: 'active',
      pid: 2872,
      memoryMb: 58,
      cpuPct: 0.2,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
    {
      unit: 'systemd-journald-sealed.service',
      description: 'Zapieczętowany dziennik systemowy (Forward Secure Sealing)',
      subsystem: 'system',
      critical: false,
      status: 'active',
      pid: 2878,
      memoryMb: 66,
      cpuPct: 0.3,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
    {
      unit: 'ars-360-guardian.service',
      description: 'Demon ARS-360 (Algebra Relacyjna Sferyczna · weryfikacja ruchu i honeypotów, R = 0)',
      subsystem: 'defense',
      critical: true,
      status: 'active',
      pid: 2890,
      memoryMb: 84,
      cpuPct: 0.9,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
    {
      unit: 'alex1-hyperspace-bridge.service',
      description: 'Most Binarnej Hiperprzestrzeni Statku Alex_1 (64-bit Hamming(7,4)/XOR Gate · VPN E2E)',
      subsystem: 'hyperspace',
      critical: true,
      status: 'active',
      pid: 2895,
      memoryMb: 142,
      cpuPct: 1.6,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
    {
      unit: 'alex1-debian13-clientd.service',
      description: 'Demon Klienta Debian 13 (Trixie) połączonego ze Statkiem Alex_1 (Heartbeat & Sync)',
      subsystem: 'network',
      critical: true,
      status: 'active',
      pid: 2898,
      memoryMb: 96,
      cpuPct: 1.1,
      restartsCount: 0,
      lastChangedAt: nowIso,
    },
  ];
}

export class Debian13OsEngine {
  private readonly distroName = 'Debian GNU/Linux 13 (Trixie) · Alex_1 Binary Hyperspace OS';
  private readonly codename = 'trixie' as const;
  private readonly releaseVersion = '13.0' as const;
  private readonly hostname = 'alex1-debian13';
  private readonly kernelVersion = '6.12.22-alex1-rt-amd64';
  private readonly initSystem = 'systemd 257.4-1~deb13u1';
  private readonly architecture = 'x86_64';
  private readonly aptRepositories = [
    'deb https://deb.debian.org/debian trixie main contrib non-free-firmware',
    'deb https://security.debian.org/debian-security trixie-security main',
    'deb https://deb.debian.org/debian trixie-updates main',
    'deb [signed-by=/etc/apt/keyrings/alex1-ship.gpg] https://hyperspace.alex1.internal/apt trixie-alex1 main',
  ];

  private installedPackagesCount = 442;
  private pendingSecurityUpdates = 0;
  private lastAptUpgradeAt: string;

  // Autonomous operation enabled by default per user directive
  private autopilotEnabled = true;
  private cycleIntervalSec = 30;
  private cyclesCompleted = 0;
  private autoHealedCount = 0;
  private lastCycleAt: string;
  private lastDecisionSummary = 'Inicjalizacja systemu Debian GNU/Linux 13 (Trixie) dla statku Alex_1 w binarnej hiperprzestrzeni z klientem Debian 13.';
  private policies: DebianAutopilotPolicies = {
    autoHealServices: true,
    autoOptimizeResources: true,
    autoCryptoAudit: true,
    autoSecurityUpdates: true,
  };

  private services: DebianServiceUnit[];
  private autonomousLog: DebianAutonomousAction[] = [];
  private journalLog: DebianJournalEntry[] = [];
  private lastShellCommand = 'ai2809 status';
  private lastShellOutput = '';
  private updatedAt: string;
  private rootConsole: RootConsoleEngine;

  private timer: NodeJS.Timeout | null = null;
  private onCycleComplete: (() => void) | null = null;

  constructor() {
    const now = new Date().toISOString();
    this.lastAptUpgradeAt = now;
    this.lastCycleAt = now;
    this.updatedAt = now;
    this.services = makeInitialServices(now);

    this.pushJournal('kernel', 'INFO', `Linux version ${this.kernelVersion} (PREEMPT_RT, AMD SEV-SNP, VFIO-PCI, dm-crypt Dual-AEAD v2, Alex_1 Binary Hyperspace Bridge, Bastilla_OS Orbital Core) booted on ALEX_1 / HYPERVISOR-2809-CORE.`);
    this.pushJournal('systemd', 'INFO', `Started ${this.distroName} + Bastilla_OS — ${this.services.length}/${this.services.length} units active (alex1-hyperspace-bridge.service, alex1-debian13-clientd.service, bastilla-core.service, bastilla-autopilot.service, ars-360-guardian.service), AppArmor Paranoid Enforce (29 profili).`);
    this.pushJournal('alex1-hyperspace-bridge', 'NOTICE', 'Statek Alex_1 aktywny w Binarnej Hiperprzestrzeni — uruchomiono most klienta Debian 13 (Trixie) po tunelu VPN E2E.');

    this.rootConsole = new RootConsoleEngine({
      hostname: this.hostname,
      distroName: this.distroName,
      kernelVersion: this.kernelVersion,
      initSystem: this.initSystem,
      architecture: this.architecture,
      get autopilotEnabled() {
        return true;
      },
      cycleIntervalSec: this.cycleIntervalSec,
      cyclesCompleted: this.cyclesCompleted,
      autoHealedCount: this.autoHealedCount,
      lastDecisionSummary: this.lastDecisionSummary,
      installedPackagesCount: this.installedPackagesCount,
      pendingSecurityUpdates: this.pendingSecurityUpdates,
      services: this.services,
      journalLog: this.journalLog,
      getVmState: () => shipVmHypervisor.getState(),
      getEncryptionState: () => shipVmEncryption.getState(),
      verifyEncryptionIntegrity: () => shipVmEncryption.verifyIntegrity(),
      getDefenseOverview: () => shipDefenseSystem.getOverview(),
      getAutonomyState: () => getShipBastillaAutonomyState(),
      getSphericalSnapshot: () => shipSphericalEngine.getSnapshot(),
      getVllmTelemetry: () => getShipVllmTelemetry(),
      controlService: (unit, cmd) => {
        this.controlService(unit, cmd);
      },
      runAutopilotCycle: () => {
        this.runAutonomousCycle('manual_trigger');
        return { cyclesCompleted: this.cyclesCompleted, lastDecisionSummary: this.lastDecisionSummary };
      },
      runAptUpgrade: () => {
        this.runAptSecurityUpgrade();
      },
      triggerVmStressBurst: () => {
        shipVmHypervisor.triggerStressBurst();
      },
      pushJournal: (unit, level, message) => {
        this.pushJournal(unit, level, message);
      },
    });

    // Bind live getters dynamically so RootConsoleEngine always sees updated engine flags/counters
    const engineRef = this;
    this.rootConsole = new RootConsoleEngine({
      hostname: this.hostname,
      distroName: this.distroName,
      kernelVersion: this.kernelVersion,
      initSystem: this.initSystem,
      architecture: this.architecture,
      get autopilotEnabled() {
        return engineRef.autopilotEnabled;
      },
      get cycleIntervalSec() {
        return engineRef.cycleIntervalSec;
      },
      get cyclesCompleted() {
        return engineRef.cyclesCompleted;
      },
      get autoHealedCount() {
        return engineRef.autoHealedCount;
      },
      get lastDecisionSummary() {
        return engineRef.lastDecisionSummary;
      },
      get installedPackagesCount() {
        return engineRef.installedPackagesCount;
      },
      get pendingSecurityUpdates() {
        return engineRef.pendingSecurityUpdates;
      },
      get services() {
        return engineRef.services;
      },
      get journalLog() {
        return engineRef.journalLog;
      },
      getVmState: () => shipVmHypervisor.getState(),
      getEncryptionState: () => shipVmEncryption.getState(),
      verifyEncryptionIntegrity: () => shipVmEncryption.verifyIntegrity(),
      getDefenseOverview: () => shipDefenseSystem.getOverview(),
      getAutonomyState: () => getShipBastillaAutonomyState(),
      getSphericalSnapshot: () => shipSphericalEngine.getSnapshot(),
      getVllmTelemetry: () => getShipVllmTelemetry(),
      controlService: (unit, cmd) => {
        this.controlService(unit, cmd);
      },
      runAutopilotCycle: () => {
        this.runAutonomousCycle('manual_trigger');
        return { cyclesCompleted: this.cyclesCompleted, lastDecisionSummary: this.lastDecisionSummary };
      },
      runAptUpgrade: () => {
        this.runAptSecurityUpgrade();
      },
      triggerVmStressBurst: () => {
        shipVmHypervisor.triggerStressBurst();
      },
      pushJournal: (unit, level, message) => {
        this.pushJournal(unit, level, message);
      },
    });

    // Execute initial autonomous verification cycle at boot
    this.runAutonomousCycle('boot_init');
    const bootReport = this.rootConsole.execute('bastilla status');
    this.lastShellCommand = bootReport.command;
    this.lastShellOutput = bootReport.stdout;
  }

  private pushJournal(unit: string, level: DebianJournalEntry['level'], message: string): void {
    const entry: DebianJournalEntry = {
      id: `jrn-${crypto.randomBytes(4).toString('hex')}`,
      ts: new Date().toISOString(),
      unit,
      level,
      message,
    };
    this.journalLog = [entry, ...this.journalLog].slice(0, 24);
    this.updatedAt = entry.ts;
  }

  private pushAutonomousAction(
    cycleNumber: number,
    trigger: DebianAutonomousAction['trigger'],
    subsystem: DebianAutonomousAction['subsystem'],
    decision: string,
    outcome: DebianAutonomousAction['outcome']
  ): void {
    const entry: DebianAutonomousAction = {
      id: `auto-${crypto.randomBytes(4).toString('hex')}`,
      ts: new Date().toISOString(),
      cycleNumber,
      trigger,
      subsystem,
      decision,
      outcome,
    };
    this.autonomousLog = [entry, ...this.autonomousLog].slice(0, 20);
    this.lastDecisionSummary = decision;
    this.updatedAt = entry.ts;
  }

  public startBackgroundAutopilot(onCycleComplete?: () => void): void {
    this.onCycleComplete = onCycleComplete ?? this.onCycleComplete;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (!this.autopilotEnabled) return;

    this.timer = setInterval(() => {
      if (!this.autopilotEnabled) return;
      try {
        this.runAutonomousCycle('autopilot_timer');
        this.onCycleComplete?.();
      } catch (err) {
        console.warn(
          '[Ship 2809 Autopilot] Background cycle failed:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }, this.cycleIntervalSec * 1000);
    // Never keep Node process alive during tests or shutdown
    this.timer.unref();
  }

  public stopBackgroundAutopilot(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public setAutopilotEnabled(enabled: boolean): DebianOsState {
    this.autopilotEnabled = enabled;
    const autopilotUnit = this.services.find((s) => s.unit === 'bastilla-autopilot.service');
    if (autopilotUnit) {
      autopilotUnit.status = enabled ? 'active' : 'stopped';
      autopilotUnit.lastChangedAt = new Date().toISOString();
    }
    this.pushJournal(
      'bastilla-autopilot',
      'NOTICE',
      enabled
        ? `Autonomiczne działanie Bastilla_OS w VM WŁĄCZONE (interwał ${this.cycleIntervalSec}s).`
        : 'Autonomiczne działanie Bastilla_OS wstrzymane na żądanie operatora.'
    );
    if (enabled) {
      this.startBackgroundAutopilot();
    } else {
      this.stopBackgroundAutopilot();
    }
    return this.getState();
  }

  public setCycleInterval(seconds: number): DebianOsState {
    const valid = ALLOWED_INTERVALS.includes(seconds as (typeof ALLOWED_INTERVALS)[number]) ? seconds : 30;
    this.cycleIntervalSec = valid;
    this.pushJournal('bastilla-autopilot', 'INFO', `Zmieniono interwał pętli autonomicznej Bastilla_OS na ${valid}s.`);
    if (this.autopilotEnabled && this.timer) {
      this.startBackgroundAutopilot();
    }
    return this.getState();
  }

  public setAutopilotPolicy(key: keyof DebianAutopilotPolicies, value: boolean): DebianOsState {
    if (key in this.policies) {
      this.policies = { ...this.policies, [key]: value };
      this.pushJournal(
        'ship2809-autopilot',
        'INFO',
        `Polityka autonomiczna ${key} ustawiona na ${value ? 'ON' : 'OFF'}.`
      );
    }
    return this.getState();
  }

  public controlService(unitName: string, command: 'start' | 'stop' | 'restart'): DebianOsState {
    const svc = this.services.find((s) => s.unit === unitName);
    if (!svc) {
      return this.getState();
    }
    const now = new Date().toISOString();
    if (command === 'stop') {
      svc.status = 'stopped';
      svc.cpuPct = 0;
      svc.lastChangedAt = now;
      if (svc.unit === 'bastilla-autopilot.service') {
        this.autopilotEnabled = false;
        this.stopBackgroundAutopilot();
      }
      this.pushJournal('systemd', 'WARN', `Stopped ${svc.unit} (operator VPN E2E).`);
    } else if (command === 'start') {
      svc.status = 'active';
      svc.pid = 2900 + Math.floor(Math.random() * 900);
      svc.cpuPct = svc.critical ? 1.8 : 0.4;
      svc.lastChangedAt = now;
      if (svc.unit === 'bastilla-autopilot.service') {
        this.autopilotEnabled = true;
        this.startBackgroundAutopilot();
      }
      this.pushJournal('systemd', 'INFO', `Started ${svc.unit} (PID ${svc.pid}).`);
    } else {
      svc.status = 'active';
      svc.restartsCount += 1;
      svc.pid = 2900 + Math.floor(Math.random() * 900);
      svc.lastChangedAt = now;
      this.pushJournal('systemd', 'INFO', `Restarted ${svc.unit} (PID ${svc.pid}, restart #${svc.restartsCount}).`);
    }
    return this.getState();
  }

  public runAptSecurityUpgrade(): DebianOsState {
    const now = new Date().toISOString();
    const patchedCount = this.pendingSecurityUpdates;
    this.pendingSecurityUpdates = 0;
    this.lastAptUpgradeAt = now;
    this.installedPackagesCount = Math.max(442, this.installedPackagesCount);
    this.pushJournal(
      'unattended-upgrades',
      'NOTICE',
      patchedCount > 0
        ? `apt-get dist-upgrade (trixie-security): zainstalowano ${patchedCount} łatek bezpieczeństwa. 0 podatności CVE.`
        : `apt-get update && upgrade (trixie-security): wszystkie ${this.installedPackagesCount} pakietów Debian 13 Trixie aktualne (0 zaległych CVE).`
    );
    this.pushAutonomousAction(
      this.cyclesCompleted,
      'manual_trigger',
      'apt-security',
      patchedCount > 0
        ? `Zainstalowano ${patchedCount} aktualizacji bezpieczeństwa Debian 13 (Trixie) dla statku Alex_1 i zweryfikowano podpisy GPG.`
        : 'Zweryfikowano repozytoria Debian GNU/Linux 13 (Trixie Security) dla statku Alex_1 — 0 zaległych łatek CVE.',
      patchedCount > 0 ? 'patched' : 'ok'
    );
    return this.getState();
  }

  public runAutonomousCycle(trigger: DebianAutonomousAction['trigger'] = 'manual_trigger'): DebianOsState {
    this.cyclesCompleted += 1;
    const cycle = this.cyclesCompleted;
    const now = new Date().toISOString();
    this.lastCycleAt = now;

    // 1. Auto-heal any stopped critical systemd services (excluding autopilot itself if manually disabled)
    if (this.policies.autoHealServices) {
      const stoppedCritical = this.services.filter(
        (s) => s.critical && s.status !== 'active' && s.unit !== 'bastilla-autopilot.service'
      );
      if (stoppedCritical.length > 0) {
        for (const svc of stoppedCritical) {
          svc.status = 'active';
          svc.restartsCount += 1;
          svc.pid = 3100 + Math.floor(Math.random() * 800);
          svc.cpuPct = 2.1;
          svc.lastChangedAt = now;
          this.autoHealedCount += 1;
          this.pushJournal(
            'bastilla-autopilot',
            'NOTICE',
            `[AUTO-HEAL] Wykryto zatrzymaną usługę krytyczną ${svc.unit} -> natychmiastowo przywrócono (PID ${svc.pid}).`
          );
          this.pushAutonomousAction(
            cycle,
            trigger,
            'systemd',
            `Auto-naprawa systemd: wykryto zatrzymaną usługę ${svc.unit} i przywrócono ją w 14 ms (PID ${svc.pid}).`,
            'healed'
          );
        }
        return this.getState();
      }
    }

    // 2. Rotate through real autonomous maintenance checks so every cycle performs concrete system work
    const step = cycle % 4;
    if (step === 1 && this.policies.autoCryptoAudit) {
      const audit = shipVmEncryption.verifyIntegrity();
      const enc = shipVmEncryption.getState();
      const msg = `Autonomiczny audyt Dual-AEAD (Epoka #${enc.keyEpoch}): round-trip=${audit.roundTripVerified ? 'OK' : 'BŁĄD'}, blokada 1-bit=${audit.tamperRejected ? 'OK' : 'BŁĄD'} (${audit.encryptMs} ms).`;
      this.pushJournal('dmcrypt-dual-aead', 'INFO', msg);
      this.pushAutonomousAction(cycle, trigger, 'crypto-aead', msg, 'ok');
    } else if (step === 2 && this.policies.autoOptimizeResources) {
      const vm = shipVmHypervisor.getState();
      const msg = `Optymalizacja zasobów VM Bastilla_OS: ${vm.resources.vcpuAllocated}/${vm.resources.vcpuMax} vCPU (${vm.resources.vcpuLoadPct}%), RAM ${vm.resources.ramAllocatedGb} GiB, GPU ${vm.gpu.assigned ? `${vm.gpu.vramTotalGb} GB HBM3e (SM ${vm.gpu.smUtilPct}%)` : 'CPU-only'} — profil optymalny.`;
      this.pushJournal('bastilla-core', 'INFO', msg);
      this.pushAutonomousAction(cycle, trigger, 'vm-resources', msg, 'optimized');
    } else if (step === 3 && this.policies.autoSecurityUpdates) {
      const def = shipDefenseSystem.getOverview();
      const ars = ars360Engine.partitionCycle(24);
      const cloak = def.antiSphereShield.cloakMode;
      const msg = `Audyt bezpieczeństwa Bastilla_OS + ARS-360 + Tarcza Antysferyczna: AppArmor PARANOID ENFORCE (29 profili), nftables Zero-Trust, ARS-360 (360°÷24h=15 R ${ars.residualR}), maskowanie ${cloak} (${def.antiSphereShield.phaseInversionPct}%), ${def.armedTrapsCount} honeypotów uzbrojonych, 0 CVE.`;
      this.pushJournal('ars-360-guardian', 'INFO', msg);
      this.pushAutonomousAction(cycle, trigger, 'anti-sphere', msg, 'ok');
    } else {
      const activeCount = this.services.filter((s) => s.status === 'active').length;
      const msg = `Synchronizacja Bastilla Mitek z usługami (${activeCount}/${this.services.length} active): czat openai/gpt-oss-20b (vLLM Statku 2809) + SQLite WAL.`;
      this.pushJournal('bastilla-core', 'INFO', msg);
      this.pushAutonomousAction(cycle, trigger, 'mitek-core', msg, 'ok');
    }

    return this.getState();
  }

  public runShellCommand(rawCommand: string): DebianOsState {
    const clean = rawCommand.trim().slice(0, 512);
    if (!clean) return this.getState();
    const report = this.rootConsole.execute(clean);
    this.lastShellCommand = report.command;
    this.lastShellOutput = report.stdout;
    this.updatedAt = report.executedAt;
    return this.getState();
  }

  public recordAiReport(report: RootCommandReport): DebianOsState {
    this.rootConsole.recordExternalReport(report);
    this.lastShellCommand = report.command;
    this.lastShellOutput = report.stdout;
    this.updatedAt = report.executedAt;
    this.pushJournal(
      'bastilla-core',
      report.exitCode === 0 ? 'INFO' : 'WARN',
      `[GPT-OSS 20B /root] ${report.command.slice(0, 90)} -> ${report.summary}`
    );
    return this.getState();
  }

  public configureOllamaService(params: {
    modelTag: string;
    hfWeightsRepo: string;
    endpoint?: string;
    quantization?: string;
  }): DebianOsState {
    const nowIso = new Date().toISOString();
    const safeModel = params.modelTag.trim().slice(0, 120) || 'gpt-oss:20b';
    const safeRepo = params.hfWeightsRepo.trim().slice(0, 160) || 'huihui-ai/Huihui-gpt-oss-20b-abliterated';
    const safeEndpoint = params.endpoint?.trim() || '127.0.0.1:8100';
    const safeQuant = params.quantization?.trim().toUpperCase() || 'FP8';
    const description = `Ollama Runtime Statku 2809 (${safeModel} · ${safeRepo} [${safeQuant}] @ http://${safeEndpoint}/v1)`;
    const existing = this.services.find((s) => s.unit === 'ollama-ship2809.service');
    if (existing) {
      existing.description = description;
      existing.status = 'active';
      existing.restartsCount += 1;
      existing.lastChangedAt = nowIso;
    } else {
      this.services.push({
        unit: 'ollama-ship2809.service',
        description,
        subsystem: 'gpu-ai',
        critical: false,
        status: 'active',
        pid: 2912,
        memoryMb: 288,
        cpuPct: 1.6,
        restartsCount: 0,
        lastChangedAt: nowIso,
      });
      this.installedPackagesCount += 1;
    }
    this.updatedAt = nowIso;
    this.pushJournal(
      'ollama-ship2809',
      'INFO',
      `Zainstalowano/skonfigurowano usługę ollama-ship2809.service (Debian 13 VM): model=${safeModel}, wagi=${safeRepo}, endpoint=http://${safeEndpoint}/v1.`
    );
    return this.getState();
  }

  public enableBinaryHyperspaceService(sector = 'BH-2810-Q12'): DebianOsState {
    const nowIso = new Date().toISOString();
    const description = `Binary Hyperspace Q12 Lattice Router (${sector} · Gray-code XOR parity R=0)`;
    const existing = this.services.find((s) => s.unit === 'binary-hyperspace.service');
    if (existing) {
      existing.description = description;
      existing.status = 'active';
      existing.restartsCount += 1;
      existing.lastChangedAt = nowIso;
    } else {
      this.services.push({
        unit: 'binary-hyperspace.service',
        description,
        subsystem: 'ai-core',
        critical: true,
        status: 'active',
        pid: 2810,
        memoryMb: 192,
        cpuPct: 1.1,
        restartsCount: 0,
        lastChangedAt: nowIso,
      });
      this.installedPackagesCount += 1;
    }
    this.updatedAt = nowIso;
    this.pushJournal(
      'binary-hyperspace',
      'NOTICE',
      `Przeniesiono demony systemd do Binarnej Hiperprzestrzeni (${sector}): binary-hyperspace.service ACTIVE (PID 2810).`
    );
    return this.getState();
  }

  public getState(): DebianOsState {
    const enc = shipVmEncryption.getState();
    return {
      distroName: this.distroName,
      codename: this.codename,
      releaseVersion: this.releaseVersion,
      hostname: this.hostname,
      kernelVersion: this.kernelVersion,
      initSystem: this.initSystem,
      architecture: this.architecture,
      rootfsEncryption: `LUKS2 (Argon2id) + ${enc.cipherSuite}`,
      aiIntegrationLevel: 'NATIVE_KERNEL_AND_SYSTEMD',
      installedPackagesCount: this.installedPackagesCount,
      pendingSecurityUpdates: this.pendingSecurityUpdates,
      lastAptUpgradeAt: this.lastAptUpgradeAt,
      aptRepositories: [...this.aptRepositories],
      securityStack: {
        apparmorMode: 'enforce',
        apparmorProfilesLoaded: 29,
        firewall: 'nftables (Zero-Trust Paranoid Default-Drop + ARS-360 & Bastilla BHR 4π sr poza wg2809)',
        unattendedUpgrades: true,
        kernelHardeningScorePct: 100,
        sysctlProfile: 'kptr_restrict=2 · unprivileged_bpf_disabled=1 · yama.ptrace_scope=2 · bastilla.singularity=R0',
      },
      autopilot: {
        enabled: this.autopilotEnabled,
        cycleIntervalSec: this.cycleIntervalSec,
        cyclesCompleted: this.cyclesCompleted,
        autoHealedCount: this.autoHealedCount,
        lastCycleAt: this.lastCycleAt,
        lastDecisionSummary: this.lastDecisionSummary,
        policies: { ...this.policies },
      },
      services: this.services.map((s) => ({ ...s })),
      autonomousLog: [...this.autonomousLog],
      journalLog: [...this.journalLog],
      cwd: this.rootConsole.getCwd(),
      lastShellCommand: this.lastShellCommand,
      lastShellOutput: this.lastShellOutput,
      lastRootReport: this.rootConsole.getLastReport(),
      rootHistory: this.rootConsole.getHistory(),
      updatedAt: this.updatedAt,
    };
  }
}

export const Debian12OsEngine = Debian13OsEngine;

export const shipDebianOs = new Debian13OsEngine();
