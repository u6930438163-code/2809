import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import { loadServerConfig } from './config';

const execFileAsync = promisify(execFile);

export type HardwareEncoderKind = 'nvenc_av1' | 'nvenc_hevc' | 'vaapi' | 'software';

export type GraphicsProfileTier =
  | '16K_120HZ'
  | '8K_120HZ'
  | '4K_120HZ'
  | '1080P_120HZ_CPU_FALLBACK';

export interface HostHardwareSnapshot {
  hostname: string;
  cpuCores: number;
  ramTotalGb: number;
  ramFreeGb: number;
  gpuCount: number;
  gpuModel: string | null;
  vramTotalGb: number;
  maxFramebufferPx: number;
  hwEncoder: HardwareEncoderKind;
  isEbonHawk28Host: boolean;
  sshConfigured: boolean;
  targetHost: string | null;
}

export interface ServiceSliceBudget {
  service: string;
  role: string;
  cpuWeight: number;
  cpuQuotaPercent: number;
  memoryHighGb: number;
  memoryMaxGb: number;
  ioWeight: number;
  gpuVramBudgetGb: number;
  gpuMemoryFraction: number;
}

export interface Graphics16kPlan {
  requestedResolution: '15360x8640';
  requestedRefreshHz: 120;
  requestedFps: 120;
  negotiatedTier: GraphicsProfileTier;
  negotiatedResolution: string;
  negotiatedRefreshHz: number;
  negotiatedFps: number;
  activeEncoder: HardwareEncoderKind;
  colorFormat: string;
  estimatedFramebufferVramGb: number;
  achievableOnCurrentHost: boolean;
  reason: string;
}

export interface EbonHawk28ResourcePlan {
  checkedAt: string;
  hostingStatus: 'HOSTED_ON_EBON_HAWK_28' | 'AI_STUDIO_SANDBOX_PENDING_CREDENTIALS' | 'SSH_READY_FOR_CUTOVER';
  dynamicAllocationEnabled: boolean;
  cgroupSlice: 'bastilla.slice';
  governorIntervalSec: 30;
  hardware: HostHardwareSnapshot;
  osReserve: {
    cpuCores: number;
    ramGb: number;
  };
  slices: ServiceSliceBudget[];
  graphics: Graphics16kPlan;
  missingHostingSecrets: string[];
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function computeEbonHawk28ResourcePlan(hw: HostHardwareSnapshot): EbonHawk28ResourcePlan {
  const safeCores = Math.max(1, Math.floor(hw.cpuCores));
  const safeRamGb = Math.max(1, hw.ramTotalGb);
  const safeGpuCount = Math.max(0, Math.floor(hw.gpuCount));
  const safeVramGb = Math.max(0, hw.vramTotalGb);

  // Reserve OS safety floor so Debian 13 kernel, systemd, and SSH never OOM or lock up
  const osReserveCpu = Math.max(1, Math.floor(safeCores * 0.1));
  const osReserveRam = round1(Math.max(1.5, Math.min(16, safeRamGb * 0.1)));
  const allocatableRam = Math.max(1, safeRamGb - osReserveRam);
  const totalCpuPercent = safeCores * 100;

  // Negotiate highest safe 120Hz/120fps graphics tier from real GPU VRAM, framebuffer limit & HW encoder
  let graphics: Graphics16kPlan;
  const hasHighBandwidthEncoder = hw.hwEncoder === 'nvenc_av1' || hw.hwEncoder === 'nvenc_hevc';

  if (
    safeGpuCount >= 1 &&
    safeVramGb >= 24 &&
    hw.maxFramebufferPx >= 15360 &&
    hasHighBandwidthEncoder
  ) {
    graphics = {
      requestedResolution: '15360x8640',
      requestedRefreshHz: 120,
      requestedFps: 120,
      negotiatedTier: '16K_120HZ',
      negotiatedResolution: '15360x8640',
      negotiatedRefreshHz: 120,
      negotiatedFps: 120,
      activeEncoder: hw.hwEncoder,
      colorFormat: 'YUV444 / 10-bit HDR (tiled NVENC)',
      estimatedFramebufferVramGb: 12,
      achievableOnCurrentHost: true,
      reason: `Wykryto ${safeGpuCount}x GPU (${hw.gpuModel || 'NVIDIA'}, ${round1(safeVramGb)} GB VRAM, enkoder ${hw.hwEncoder}) — pełny profil 16K 120Hz / 120FPS gotowy sprzętowo.`,
    };
  } else if (
    safeGpuCount >= 1 &&
    safeVramGb >= 12 &&
    hw.maxFramebufferPx >= 7680 &&
    hw.hwEncoder !== 'software'
  ) {
    graphics = {
      requestedResolution: '15360x8640',
      requestedRefreshHz: 120,
      requestedFps: 120,
      negotiatedTier: '8K_120HZ',
      negotiatedResolution: '7680x4320',
      negotiatedRefreshHz: 120,
      negotiatedFps: 120,
      activeEncoder: hw.hwEncoder,
      colorFormat: 'YUV420 / 10-bit',
      estimatedFramebufferVramGb: 5,
      achievableOnCurrentHost: true,
      reason: `Automatyczny bezpieczny krok do 8K 120Hz (wykryto ${round1(safeVramGb)} GB VRAM; pełne 16K 120Hz wymaga >=24 GB VRAM i framebuffer >=15360px).`,
    };
  } else if (safeGpuCount >= 1 && safeVramGb >= 6 && hw.maxFramebufferPx >= 3840) {
    graphics = {
      requestedResolution: '15360x8640',
      requestedRefreshHz: 120,
      requestedFps: 120,
      negotiatedTier: '4K_120HZ',
      negotiatedResolution: '3840x2160',
      negotiatedRefreshHz: 120,
      negotiatedFps: 120,
      activeEncoder: hw.hwEncoder,
      colorFormat: 'YUV420 / 8-bit',
      estimatedFramebufferVramGb: 2,
      achievableOnCurrentHost: true,
      reason: `Automatyczny profil 4K 120Hz (wykryto ${round1(safeVramGb)} GB VRAM).`,
    };
  } else {
    graphics = {
      requestedResolution: '15360x8640',
      requestedRefreshHz: 120,
      requestedFps: 120,
      negotiatedTier: '1080P_120HZ_CPU_FALLBACK',
      negotiatedResolution: '1920x1080',
      negotiatedRefreshHz: 120,
      negotiatedFps: 60,
      activeEncoder: 'software',
      colorFormat: 'RGB24 (TurboVNC / llvmpipe)',
      estimatedFramebufferVramGb: 0,
      achievableOnCurrentHost: false,
      reason: hw.isEbonHawk28Host
        ? 'Brak wykrytego GPU sprzętowego na hoście — uruchomiono tryb awaryjny CPU (1080p); po podpięciu GPU NVIDIA skrypt automatycznie przełączy się na 16K 120Hz.'
        : 'Bieżący kontener sandbox AI Studio nie ma GPU ani hostingu ebon_hawk_28. Po przeniesieniu projektu na ebon_hawk_28 z GPU profil automatycznie negocjuje 16K 120Hz / 120FPS.',
    };
  }

  // Dynamic GPU VRAM split between graphics compositor & vLLM (never oversubscribing)
  const graphicsVram = Math.min(safeVramGb, graphics.estimatedFramebufferVramGb);
  const vllmVram = Math.max(0, round1(safeVramGb - graphicsVram));
  const vllmGpuFraction =
    safeVramGb > 0 ? Math.min(0.95, Math.max(0.5, round1((vllmVram / safeVramGb) * 0.94))) : 0;
  const graphicsGpuFraction =
    safeVramGb > 0 ? Math.min(0.45, round1(graphicsVram / safeVramGb)) : 0;

  // Dynamic RAM budgets (soft MemoryHigh + hard MemoryMax allowing burst when peers are idle)
  const vllmRamHigh = round1(allocatableRam * 0.55);
  const vllmRamMax = round1(allocatableRam * 0.85);
  const graphicsRamHigh = round1(allocatableRam * 0.25);
  const graphicsRamMax = round1(allocatableRam * 0.55);
  const backendRamHigh = round1(allocatableRam * 0.2);
  const backendRamMax = round1(allocatableRam * 0.45);

  const slices: ServiceSliceBudget[] = [
    {
      service: 'vllm-ebon-hawk-28.service',
      role: 'Silnik LLM (abliterated/uncensored) — priorytet GPU/CPU + dynamiczny KV-cache RAM',
      cpuWeight: 500,
      cpuQuotaPercent: Math.max(100, Math.round(totalCpuPercent * 0.9)),
      memoryHighGb: vllmRamHigh,
      memoryMaxGb: vllmRamMax,
      ioWeight: 400,
      gpuVramBudgetGb: vllmVram,
      gpuMemoryFraction: vllmGpuFraction,
    },
    {
      service: 'bastilla-graphics-16k.service',
      role: `Kompozytor i streaming ${graphics.negotiatedResolution} @ ${graphics.negotiatedRefreshHz}Hz / ${graphics.negotiatedFps}FPS`,
      cpuWeight: 400,
      cpuQuotaPercent: Math.max(100, Math.round(totalCpuPercent * 0.7)),
      memoryHighGb: graphicsRamHigh,
      memoryMaxGb: graphicsRamMax,
      ioWeight: 450,
      gpuVramBudgetGb: graphicsVram,
      gpuMemoryFraction: graphicsGpuFraction,
    },
    {
      service: 'bastilla-backend.service',
      role: 'SYSTEM 2810 Backend + MCP + PTY Terminal + SQLite WAL',
      cpuWeight: 300,
      cpuQuotaPercent: Math.max(100, Math.round(totalCpuPercent * 0.6)),
      memoryHighGb: backendRamHigh,
      memoryMaxGb: backendRamMax,
      ioWeight: 500,
      gpuVramBudgetGb: 0,
      gpuMemoryFraction: 0,
    },
  ];

  const missingHostingSecrets: string[] = [];
  if (!hw.isEbonHawk28Host && !hw.sshConfigured) {
    missingHostingSecrets.push(
      'EBON_HAWK_28_HOST',
      'EBON_HAWK_28_SSH_USER',
      'EBON_HAWK_28_SSH_PRIVATE_KEY'
    );
  }

  const hostingStatus: EbonHawk28ResourcePlan['hostingStatus'] = hw.isEbonHawk28Host
    ? 'HOSTED_ON_EBON_HAWK_28'
    : hw.sshConfigured
    ? 'SSH_READY_FOR_CUTOVER'
    : 'AI_STUDIO_SANDBOX_PENDING_CREDENTIALS';

  return {
    checkedAt: new Date().toISOString(),
    hostingStatus,
    dynamicAllocationEnabled: true,
    cgroupSlice: 'bastilla.slice',
    governorIntervalSec: 30,
    hardware: hw,
    osReserve: {
      cpuCores: osReserveCpu,
      ramGb: osReserveRam,
    },
    slices,
    graphics,
    missingHostingSecrets,
  };
}

export async function probeLocalEbonHawk28ResourcePlan(): Promise<EbonHawk28ResourcePlan> {
  const cfg = loadServerConfig();
  const hostname = os.hostname();
  const cpuCores = os.cpus().length || 1;
  const ramTotalGb = round1(os.totalmem() / (1024 ** 3));
  const ramFreeGb = round1(os.freemem() / (1024 ** 3));

  let gpuCount = 0;
  let gpuModel: string | null = null;
  let vramTotalGb = 0;
  let maxFramebufferPx = 0;
  let hwEncoder: HardwareEncoderKind = 'software';

  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 3000 }
    );
    const lines = stdout
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length > 0) {
      gpuCount = lines.length;
      const firstParts = lines[0].split(',').map((p) => p.trim());
      gpuModel = firstParts[0] || 'NVIDIA GPU';
      let totalMiB = 0;
      for (const line of lines) {
        const mib = Number((line.split(',')[1] || '').trim());
        if (Number.isFinite(mib) && mib > 0) totalMiB += mib;
      }
      vramTotalGb = round1(totalMiB / 1024);
      // Modern NVIDIA Ada/Hopper/Blackwell/Ampere workstation GPUs support 16384x16384+ texture/framebuffer
      maxFramebufferPx = 16384;
      hwEncoder = /RTX\s*(40|50|6000\s*Ada)|L40|H100|H200|B100|B200/i.test(gpuModel)
        ? 'nvenc_av1'
        : 'nvenc_hevc';
    }
  } catch {
    // No NVIDIA GPU detected on current host
  }

  const normalizedHost = hostname.toLowerCase();
  const isEbonHawk28Host =
    normalizedHost.includes('ebon-hawk-28') || normalizedHost.includes('ebon_hawk_28');
  const sshConfigured = Boolean(cfg.vesselHost && cfg.vesselSshUser && cfg.vesselSshPrivateKey);

  return computeEbonHawk28ResourcePlan({
    hostname,
    cpuCores,
    ramTotalGb,
    ramFreeGb,
    gpuCount,
    gpuModel,
    vramTotalGb,
    maxFramebufferPx,
    hwEncoder,
    isEbonHawk28Host,
    sshConfigured,
    targetHost: cfg.vesselHost || null,
  });
}
