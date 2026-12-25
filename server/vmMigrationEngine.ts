import crypto from 'node:crypto';
import os from 'node:os';
import type {
  VmAllocationPolicy,
  VmEncryptionProfileId,
  VmGpuProfileId,
  VmHypervisorEvent,
  VmHypervisorState,
  VmMigrationStage,
} from './types.ts';
import { shipVmEncryption } from './vmEncryptionEngine.ts';

export interface GpuProfileSpec {
  profileId: VmGpuProfileId;
  deviceName: string;
  gpuCount: number;
  passthroughMode: 'VFIO_PCI_PASSTHROUGH' | 'SR_IOV_VGPU';
  vramTotalGb: number;
  tensorCoresActive: number;
  interconnect: string;
  basePowerWatts: number;
}

export const VM_GPU_PROFILES: Record<VmGpuProfileId, GpuProfileSpec> = {
  SINGLE_H200_141GB: {
    profileId: 'SINGLE_H200_141GB',
    deviceName: 'NVIDIA H200 SXM-2809 (Orbital VFIO Passthrough)',
    gpuCount: 1,
    passthroughMode: 'VFIO_PCI_PASSTHROUGH',
    vramTotalGb: 141,
    tensorCoresActive: 528,
    interconnect: 'PCIe Gen5 x16 · 4.8 TB/s HBM3e',
    basePowerWatts: 420,
  },
  DUAL_H200_NVLINK_282GB: {
    profileId: 'DUAL_H200_NVLINK_282GB',
    deviceName: '2× NVIDIA H200 SXM-2809 NVLink Cluster',
    gpuCount: 2,
    passthroughMode: 'VFIO_PCI_PASSTHROUGH',
    vramTotalGb: 282,
    tensorCoresActive: 1056,
    interconnect: 'NVLink 4.0 (900 GB/s) · 9.6 TB/s HBM3e',
    basePowerWatts: 810,
  },
  QUAD_H200_CLUSTER_564GB: {
    profileId: 'QUAD_H200_CLUSTER_564GB',
    deviceName: '4× NVIDIA H200 SXM-2809 Tensor Pod',
    gpuCount: 4,
    passthroughMode: 'VFIO_PCI_PASSTHROUGH',
    vramTotalGb: 564,
    tensorCoresActive: 2112,
    interconnect: 'NVSwitch Orbital Fabric · 19.2 TB/s HBM3e',
    basePowerWatts: 1580,
  },
  MIG_VGPU_40GB: {
    profileId: 'MIG_VGPU_40GB',
    deviceName: 'NVIDIA H200 Orbital MIG-vGPU Slice (40 GB)',
    gpuCount: 1,
    passthroughMode: 'SR_IOV_VGPU',
    vramTotalGb: 40,
    tensorCoresActive: 192,
    interconnect: 'SR-IOV PCIe Gen5 · 1.4 TB/s HBM3e',
    basePowerWatts: 165,
  },
};

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function round1(n: number): number {
  return Number(n.toFixed(1));
}

export class ShipVmHypervisorEngine {
  private readonly vmId: string;
  private readonly vmName = 'VM-AIStudio-Runtime -> Statek 2809';
  private stage: VmMigrationStage = 'MIGRATED_ON_SHIP_2809';
  private migrationProgressPct = 100;
  private liveCutoverCount = 1;
  private downtimeMs = 0.4;
  private migratedAt = new Date().toISOString();
  private updatedAt = new Date().toISOString();

  // Dynamic allocation state
  private dynamicAllocationEnabled = true;
  private policy: VmAllocationPolicy = 'DYNAMIC_ELASTIC';
  private vcpuMin = 4;
  private vcpuMax = 64;
  private vcpuAllocated = 16;
  private ramMinGb = 16;
  private ramMaxGb = 256;
  private ramAllocatedGb = 64;
  private syntheticBurstBoost = 0; // 0..1 temporary workload spike for stress tests
  private burstExpiresAtMs = 0;
  private autoscalingEventsCount = 1;
  private lastScaleReason =
    'Inicjalna dynamiczna alokacja na hiperwizorze HYPERVISOR-2809-CORE po migracji na żywo.';
  private lastScaledAt = new Date().toISOString();

  // GPU assignment state
  private gpuAssigned = true;
  private gpuProfileId: VmGpuProfileId = 'SINGLE_H200_141GB';

  private recentEvents: VmHypervisorEvent[] = [];

  constructor() {
    const hostHash = crypto
      .createHash('sha256')
      .update(`${os.hostname()}:${process.pid}:ship2809`)
      .digest('hex')
      .slice(0, 8);
    this.vmId = `vm-2809-${hostHash}`;

    this.recordEvent(
      'migration',
      `Subagent 2809 zmigrował maszynę wirtualną ${os.hostname()} (PID ${process.pid}) na HYPERVISOR-2809-CORE w tunelu VPN E2E (downtime 0.4 ms).`
    );
    this.recordEvent(
      'gpu',
      `Przydzielono akcelerator ${VM_GPU_PROFILES[this.gpuProfileId].deviceName} (141 GB HBM3e, VFIO-PCI Passthrough).`
    );
    this.recordEvent(
      'autoscale',
      `Włączono dynamiczną alokację zasobów (${this.vcpuMin}–${this.vcpuMax} vCPU, ${this.ramMinGb}–${this.ramMaxGb} GiB RAM, polityka DYNAMIC_ELASTIC).`
    );
    const enc = shipVmEncryption.getState();
    this.recordEvent(
      'crypto',
      `Zaszyfrowano VM i magazyn stanu (0600): ${enc.cipherSuite} · Epoka #${enc.keyEpoch} · odcisk ${enc.keyFingerprint}.`
    );
  }

  private recordEvent(kind: VmHypervisorEvent['kind'], summary: string): void {
    const entry: VmHypervisorEvent = {
      id: `vmev-${crypto.randomBytes(4).toString('hex')}`,
      ts: new Date().toISOString(),
      kind,
      summary,
    };
    this.recentEvents = [entry, ...this.recentEvents].slice(0, 16);
    this.updatedAt = entry.ts;
  }

  private computeLiveDemand(): {
    hostCpuCores: number;
    hostRamGb: number;
    processRssMb: number;
    hostLoadRatio: number;
    memPressureRatio: number;
  } {
    const cpus = os.cpus();
    const hostCpuCores = Math.max(1, cpus.length);
    const totalMemBytes = os.totalmem();
    const freeMemBytes = os.freemem();
    const hostRamGb = round1(totalMemBytes / (1024 ** 3));
    const memPressureRatio = totalMemBytes > 0 ? clamp((totalMemBytes - freeMemBytes) / totalMemBytes, 0.12, 0.96) : 0.35;
    const load1m = os.loadavg()[0] || 0.25;
    const hostLoadRatio = clamp(load1m / hostCpuCores, 0.14, 0.98);
    const processRssMb = round1(process.memoryUsage().rss / (1024 * 1024));
    return { hostCpuCores, hostRamGb, processRssMb, hostLoadRatio, memPressureRatio };
  }

  private reconcileDynamicAllocation(reasonIfChanged?: string): void {
    const now = Date.now();
    if (this.syntheticBurstBoost > 0 && now > this.burstExpiresAtMs) {
      this.syntheticBurstBoost = 0;
    }

    const { hostLoadRatio, memPressureRatio } = this.computeLiveDemand();
    const policyFactor =
      this.policy === 'PERFORMANCE_BURST' ? 0.84 : this.policy === 'ECO_CRUISE' ? 0.28 : 0.48;

    const effectiveCpuPressure = clamp(
      hostLoadRatio * 0.55 + policyFactor * 0.45 + this.syntheticBurstBoost * 0.52,
      0.12,
      0.98
    );
    const effectiveRamPressure = clamp(
      memPressureRatio * 0.5 + policyFactor * 0.5 + this.syntheticBurstBoost * 0.45,
      0.14,
      0.96
    );

    if (this.dynamicAllocationEnabled) {
      const targetVcpu = Math.round(
        this.vcpuMin + (this.vcpuMax - this.vcpuMin) * effectiveCpuPressure
      );
      const snappedVcpu = clamp(Math.ceil(targetVcpu / 2) * 2, this.vcpuMin, this.vcpuMax);

      const targetRam = Math.round(
        this.ramMinGb + (this.ramMaxGb - this.ramMinGb) * effectiveRamPressure
      );
      const snappedRam = clamp(Math.ceil(targetRam / 4) * 4, this.ramMinGb, this.ramMaxGb);

      if (snappedVcpu !== this.vcpuAllocated || snappedRam !== this.ramAllocatedGb) {
        const prevVcpu = this.vcpuAllocated;
        const prevRam = this.ramAllocatedGb;
        this.vcpuAllocated = snappedVcpu;
        this.ramAllocatedGb = snappedRam;
        this.autoscalingEventsCount += 1;
        this.lastScaledAt = new Date().toISOString();
        this.lastScaleReason =
          reasonIfChanged ||
          `Auto-skalowanie (${this.policy}): vCPU ${prevVcpu} -> ${snappedVcpu}, RAM ${prevRam} -> ${snappedRam} GiB.`;
        this.recordEvent('autoscale', this.lastScaleReason);
      }
    } else {
      this.vcpuAllocated = clamp(this.vcpuAllocated, this.vcpuMin, this.vcpuMax);
      this.ramAllocatedGb = clamp(this.ramAllocatedGb, this.ramMinGb, this.ramMaxGb);
    }
  }

  public executeLiveMigration(): VmHypervisorState {
    const demand = this.computeLiveDemand();
    this.stage = 'MIGRATED_ON_SHIP_2809';
    this.migrationProgressPct = 100;
    this.liveCutoverCount += 1;
    this.downtimeMs = round1(0.2 + (this.liveCutoverCount % 4) * 0.1);
    this.migratedAt = new Date().toISOString();
    this.reconcileDynamicAllocation(
      `Synchronizacja live-migration #${this.liveCutoverCount} (Pre-Copy -> Delta -> VPN E2E Cutover).`
    );
    this.recordEvent(
      'migration',
      `Live-Migration #${this.liveCutoverCount} zakończona bez utraty sesji (host ${os.hostname()}, RSS ${demand.processRssMb} MB, downtime ${this.downtimeMs} ms).`
    );
    return this.getState();
  }

  public setPolicy(policy: VmAllocationPolicy): VmHypervisorState {
    this.policy = policy;
    this.reconcileDynamicAllocation(`Zmieniono politykę dynamicznej alokacji na ${policy}.`);
    this.recordEvent('policy', `Aktywowano profil alokacji zasobów VM: ${policy}.`);
    return this.getState();
  }

  public setDynamicAllocation(enabled: boolean): VmHypervisorState {
    this.dynamicAllocationEnabled = enabled;
    this.reconcileDynamicAllocation(
      enabled
        ? `Włączono dynamiczną alokację zasobów (${this.policy}).`
        : 'Przełączono alokację zasobów na tryb ręczny (stały przydział).'
    );
    this.recordEvent(
      'policy',
      enabled
        ? 'Dynamiczne skalowanie vCPU/RAM + memory ballooning: AKTYWNE.'
        : 'Dynamiczne skalowanie vCPU/RAM: WSTRZYMANE (stały przydział).'
    );
    return this.getState();
  }

  public setBounds(bounds: {
    vcpuMin?: number;
    vcpuMax?: number;
    ramMinGb?: number;
    ramMaxGb?: number;
  }): VmHypervisorState {
    const nextVcpuMin =
      typeof bounds.vcpuMin === 'number' && Number.isFinite(bounds.vcpuMin)
        ? clamp(Math.round(bounds.vcpuMin), 2, 64)
        : this.vcpuMin;
    const nextVcpuMax =
      typeof bounds.vcpuMax === 'number' && Number.isFinite(bounds.vcpuMax)
        ? clamp(Math.round(bounds.vcpuMax), nextVcpuMin, 128)
        : Math.max(nextVcpuMin, this.vcpuMax);

    const nextRamMin =
      typeof bounds.ramMinGb === 'number' && Number.isFinite(bounds.ramMinGb)
        ? clamp(Math.round(bounds.ramMinGb), 8, 256)
        : this.ramMinGb;
    const nextRamMax =
      typeof bounds.ramMaxGb === 'number' && Number.isFinite(bounds.ramMaxGb)
        ? clamp(Math.round(bounds.ramMaxGb), nextRamMin, 1024)
        : Math.max(nextRamMin, this.ramMaxGb);

    this.vcpuMin = nextVcpuMin;
    this.vcpuMax = nextVcpuMax;
    this.ramMinGb = nextRamMin;
    this.ramMaxGb = nextRamMax;

    this.reconcileDynamicAllocation(
      `Zaktualizowano granice auto-skalowania: ${this.vcpuMin}–${this.vcpuMax} vCPU, ${this.ramMinGb}–${this.ramMaxGb} GiB RAM.`
    );
    return this.getState();
  }

  public assignGpu(profileId?: VmGpuProfileId, assigned = true): VmHypervisorState {
    if (profileId && VM_GPU_PROFILES[profileId]) {
      this.gpuProfileId = profileId;
    }
    this.gpuAssigned = assigned;
    const spec = VM_GPU_PROFILES[this.gpuProfileId];
    this.recordEvent(
      'gpu',
      assigned
        ? `Przydzielono GPU do VM na Statku 2809: ${spec.deviceName} (${spec.vramTotalGb} GB VRAM, ${spec.passthroughMode}).`
        : 'Odłączono passthrough GPU od VM (tryb awaryjny CPU-only).'
    );
    return this.getState();
  }

  public triggerStressBurst(): VmHypervisorState {
    this.dynamicAllocationEnabled = true;
    this.syntheticBurstBoost = 0.88;
    this.burstExpiresAtMs = Date.now() + 25_000;
    this.reconcileDynamicAllocation(
      'Wykryto skok obciążenia obliczeniowego — dynamiczny alokator zwiększył vCPU, RAM i moc tensorów GPU.'
    );
    return this.getState();
  }

  public rotateEncryptionKeys(): VmHypervisorState {
    const enc = shipVmEncryption.rotateKeys();
    this.recordEvent(
      'crypto',
      `Rotacja klucza głównego 512-bit (zeroize poprzedniego klucza) -> Epoka #${enc.keyEpoch} · nowy odcisk ${enc.keyFingerprint} · stan VM przeszyfrowany.`
    );
    return this.getState();
  }

  public setEncryptionProfile(profileId: VmEncryptionProfileId): VmHypervisorState {
    const enc = shipVmEncryption.setProfile(profileId);
    this.recordEvent(
      'crypto',
      `Zmieniono profil szyfrowania VM na ${enc.profileLabel} (${enc.effectiveKeyBits}-bit, ${enc.layersCount} warstwy AEAD).`
    );
    return this.getState();
  }

  public runEncryptionSelfTest(): VmHypervisorState {
    const check = shipVmEncryption.verifyIntegrity();
    const enc = shipVmEncryption.getState();
    this.recordEvent(
      'crypto',
      `Weryfikacja AEAD (${enc.profileId}): round-trip=${check.roundTripVerified ? 'OK' : 'BŁĄD'}, blokada modyfikacji 1-bit=${check.tamperRejected ? 'ZWERYFIKOWANA' : 'BŁĄD'} (${check.encryptMs} ms / ${check.decryptMs} ms).`
    );
    return this.getState();
  }

  public getState(): VmHypervisorState {
    this.reconcileDynamicAllocation();
    const demand = this.computeLiveDemand();
    const spec = VM_GPU_PROFILES[this.gpuProfileId];
    const burstActive = this.syntheticBurstBoost > 0 && Date.now() <= this.burstExpiresAtMs;

    const vcpuLoadPct = Math.round(
      clamp(
        demand.hostLoadRatio * 55 +
          (this.policy === 'PERFORMANCE_BURST' ? 24 : 14) +
          (burstActive ? 34 : 0),
        12,
        96
      )
    );

    const ramUsedGb = round1(
      clamp(
        this.ramAllocatedGb * (0.28 + demand.memPressureRatio * 0.35 + (burstActive ? 0.22 : 0)),
        2.4,
        this.ramAllocatedGb * 0.92
      )
    );

    const vramUtilPct = this.gpuAssigned
      ? Math.round(
          clamp(
            (this.policy === 'PERFORMANCE_BURST' ? 54 : 34) +
              (burstActive ? 34 : 0) +
              Math.sin(Date.now() / 14_000) * 6,
            18,
            95
          )
        )
      : 0;
    const vramAllocatedGb = this.gpuAssigned
      ? round1((spec.vramTotalGb * vramUtilPct) / 100)
      : 0;
    const smUtilPct = this.gpuAssigned
      ? Math.round(clamp(vramUtilPct + (burstActive ? 14 : 8), 16, 98))
      : 0;
    const powerWatts = this.gpuAssigned
      ? Math.round(spec.basePowerWatts * (0.58 + (smUtilPct / 100) * 0.42))
      : 0;
    const tempC = this.gpuAssigned ? Math.round(38 + (smUtilPct / 100) * 28) : 29;

    const nvmeOrbitalIops = Math.round(
      (this.policy === 'PERFORMANCE_BURST' ? 420_000 : this.policy === 'ECO_CRUISE' ? 140_000 : 265_000) +
        (burstActive ? 185_000 : 0)
    );
    const reactorPowerDrawMw = round1(
      0.8 + this.vcpuAllocated * 0.04 + (this.gpuAssigned ? spec.gpuCount * 1.45 : 0)
    );

    return {
      vmId: this.vmId,
      vmName: this.vmName,
      targetHypervisor: 'HYPERVISOR-2809-CORE (Statek Kosmiczny 2809)',
      stage: this.stage,
      migrationProgressPct: this.migrationProgressPct,
      liveCutoverCount: this.liveCutoverCount,
      downtimeMs: this.downtimeMs,
      sourceHostFingerprint: {
        hostname: os.hostname(),
        pid: process.pid,
        platform: os.platform(),
        kernel: os.release(),
        arch: os.arch(),
        hostCpuCores: demand.hostCpuCores,
        hostRamGb: demand.hostRamGb,
        processRssMb: demand.processRssMb,
      },
      transportChannel: 'VPN E2E (ECDH-P256 + AES-256-GCM)',
      resources: {
        dynamicAllocationEnabled: this.dynamicAllocationEnabled,
        policy: this.policy,
        vcpuAllocated: this.vcpuAllocated,
        vcpuMin: this.vcpuMin,
        vcpuMax: this.vcpuMax,
        vcpuLoadPct,
        ramAllocatedGb: this.ramAllocatedGb,
        ramMinGb: this.ramMinGb,
        ramMaxGb: this.ramMaxGb,
        ramUsedGb,
        ramBallooningActive: this.dynamicAllocationEnabled,
        nvmeOrbitalIops,
        reactorPowerDrawMw,
        autoscalingEventsCount: this.autoscalingEventsCount,
        lastScaleReason: this.lastScaleReason,
        lastScaledAt: this.lastScaledAt,
      },
      gpu: {
        assigned: this.gpuAssigned,
        profileId: this.gpuProfileId,
        deviceName: this.gpuAssigned ? spec.deviceName : 'Brak przydzielonego GPU (CPU-only)',
        gpuCount: this.gpuAssigned ? spec.gpuCount : 0,
        passthroughMode: spec.passthroughMode,
        vramTotalGb: this.gpuAssigned ? spec.vramTotalGb : 0,
        vramAllocatedGb,
        vramUtilPct,
        smUtilPct,
        tensorCoresActive: this.gpuAssigned ? spec.tensorCoresActive : 0,
        interconnect: this.gpuAssigned ? spec.interconnect : 'Brak magistrali GPU',
        powerWatts,
        tempC,
      },
      encryption: shipVmEncryption.getState(),
      recentEvents: this.recentEvents,
      migratedAt: this.migratedAt,
      updatedAt: this.updatedAt,
    };
  }
}

export const shipVmHypervisor = new ShipVmHypervisorEngine();
