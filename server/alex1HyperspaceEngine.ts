import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mitekLlmService } from './mitekLlm.ts';
import type {
  Alex1AutonomousDecision,
  Alex1AutonomyState,
  Alex1BinaryGateVerification,
  Alex1BinarySector,
  Alex1CommandAuthority,
  Alex1HostedSubagentState,
  Alex1HyperspaceDriveMode,
  Alex1HyperspaceEvent,
  Alex1HyperspaceState,
  Alex1SiAiCatalogState,
  Alex1SiAiModuleRecord,
  Alex1VllmClusterState,
  Debian13ClientSession,
  DebianServiceUnit,
  VllmComputeMode,
  VllmQuantization,
} from './types.ts';

export const ALEX1_SI_AI_MODULE_REGISTRY: ReadonlyArray<{ id: string; name: string; relativePath: string }> = [
  { id: 'ars-360', name: 'ARS-360', relativePath: 'src/utils/ars-360.ts' },
  { id: 'uda-0', name: 'UDA-0', relativePath: 'src/core/uda-0.ts' },
  { id: 'si-lambda-algebra97', name: 'SI_Lambda / Algebra 97', relativePath: 'src/core/bastilla-os.ts' },
  { id: 'spherical-null-node', name: 'Spherical Null-Node', relativePath: 'src/core/spherical-null-node.ts' },
  { id: 'node-0', name: 'Node-0', relativePath: 'server/node0-coordinator.ts' },
  { id: 'bastilla-mitek', name: 'Bastilla Mitek', relativePath: 'server/bastillaMitek.ts' },
  { id: 'mcp-host', name: 'MCP', relativePath: 'server/mcpHost.ts' },
  { id: 'gpt-oss-20b-subagent', name: 'GPT-OSS 20B Subagent', relativePath: 'server/gptOssSubagent.ts' },
  { id: 'alex1-hyperspace', name: 'Alex_1 Binary Hyperspace', relativePath: 'server/alex1HyperspaceEngine.ts' },
];

export interface BinarySectorDefinition {
  id: string;
  name: string;
  vector4d: [number, number, number, number];
}

export const ALEX1_KERNEL_VERSION = '6.12.22-alex1-rt-amd64';
export const ALEX1_HOSTNAME = 'alex1-debian13';

export const ALEX1_BINARY_SECTORS: readonly BinarySectorDefinition[] = [
  {
    id: 'BIN-A1-ALEXCORE',
    name: 'Rdzeń Flagowy Alex_1 (Sektor A1)',
    vector4d: [1, 0, 1, 1],
  },
  {
    id: 'BIN-13-TRIXIE',
    name: 'Brama Debian 13 Trixie Orbital Gate',
    vector4d: [1, 1, 0, 1],
  },
  {
    id: 'BIN-00-GENESIS',
    name: 'Węzeł Bazowy Hiperprzestrzeni 0x00',
    vector4d: [0, 0, 0, 1],
  },
  {
    id: 'BIN-42-HAMMING',
    name: 'Korytarz Korekcji Hamminga (7,4)',
    vector4d: [0, 1, 0, 1],
  },
  {
    id: 'BIN-7F-HYPERBRIDGE',
    name: 'Most Binarnej Hiperprzestrzeni 4D',
    vector4d: [0, 1, 1, 1],
  },
  {
    id: 'BIN-FF-SINGULARITY',
    name: 'Horyzont Osobliwości Binarnej 0xFF',
    vector4d: [1, 1, 1, 1],
  },
];

export function formatBinary64(value: bigint): string {
  const raw = (value & 0xffff_ffff_ffff_ffffn).toString(2).padStart(64, '0');
  const groups: string[] = [];
  for (let i = 0; i < 64; i += 8) {
    groups.push(raw.slice(i, i + 8));
  }
  return groups.join(' ');
}

export function formatHex64(value: bigint): string {
  const raw = (value & 0xffff_ffff_ffff_ffffn).toString(16).toUpperCase().padStart(16, '0');
  return `0x${raw.slice(0, 4)}_${raw.slice(4, 8)}_${raw.slice(8, 12)}_${raw.slice(12, 16)}`;
}

/**
 * Deterministic 64-bit binary hyperspace address derived from SHA-256 of the sector identifier.
 */
export function computeBinaryAddress64(sectorId: string): {
  value: bigint;
  hex: string;
  bin: string;
  digestHex: string;
} {
  const canonical = sectorId.trim().toUpperCase() || 'BIN-A1-ALEXCORE';
  const digest = crypto
    .createHash('sha256')
    .update(`alex1:binary-hyperspace:v1:${canonical}`)
    .digest();
  const value = digest.readBigUInt64BE(0);
  return {
    value,
    hex: formatHex64(value),
    bin: formatBinary64(value),
    digestHex: digest.toString('hex'),
  };
}

export function computeHammingWeight64(value: bigint): number {
  let v = value & 0xffff_ffff_ffff_ffffn;
  let count = 0;
  while (v > 0n) {
    v &= v - 1n;
    count += 1;
  }
  return count;
}

export function computeHammingDistance64(a: bigint, b: bigint): number {
  return computeHammingWeight64((a ^ b) & 0xffff_ffff_ffff_ffffn);
}

export function computeXorParity64(value: bigint): 0 | 1 {
  return (computeHammingWeight64(value) & 1) as 0 | 1;
}

/**
 * Standard Hamming(7,4) encoder for a 4-bit nibble (bits d1..d4 -> 7-bit codeword p1 p2 d1 p3 d2 d3 d4).
 */
export function encodeHamming74(nibble: number): number {
  const d1 = (nibble >> 3) & 1;
  const d2 = (nibble >> 2) & 1;
  const d3 = (nibble >> 1) & 1;
  const d4 = nibble & 1;
  const p1 = d1 ^ d2 ^ d4;
  const p2 = d1 ^ d3 ^ d4;
  const p3 = d2 ^ d3 ^ d4;
  return (p1 << 6) | (p2 << 5) | (d1 << 4) | (p3 << 3) | (d2 << 2) | (d3 << 1) | d4;
}

/**
 * Standard Hamming(7,4) syndrome check; returns 0 when no bit error is present, or 1..7 bit position otherwise.
 */
export function computeHamming74Syndrome(codeword7: number): number {
  const b1 = (codeword7 >> 6) & 1;
  const b2 = (codeword7 >> 5) & 1;
  const b3 = (codeword7 >> 4) & 1;
  const b4 = (codeword7 >> 3) & 1;
  const b5 = (codeword7 >> 2) & 1;
  const b6 = (codeword7 >> 1) & 1;
  const b7 = codeword7 & 1;

  const s1 = b1 ^ b3 ^ b5 ^ b7;
  const s2 = b2 ^ b3 ^ b6 ^ b7;
  const s3 = b4 ^ b5 ^ b6 ^ b7;
  return (s3 << 2) | (s2 << 1) | s1;
}

/**
 * Verifies a 64-bit binary jump gate across all 16 Hamming(7,4) nibbles + global XOR parity.
 * Optional injectBitFlipAtNibble (0..15) allows deterministic integrity self-testing.
 */
export function verifyBinaryGate64(
  sectorId: string,
  options?: { injectBitFlipAtNibble?: number }
): Alex1BinaryGateVerification {
  const addr = computeBinaryAddress64(sectorId);
  const hammingWeight = computeHammingWeight64(addr.value);
  const xorParityBit = computeXorParity64(addr.value);

  let aggregateSyndrome = 0;
  for (let i = 0; i < 16; i += 1) {
    const shift = BigInt((15 - i) * 4);
    const nibble = Number((addr.value >> shift) & 0xfn);
    let codeword = encodeHamming74(nibble);
    if (options?.injectBitFlipAtNibble === i) {
      codeword ^= 0b0000100; // Flip single bit to confirm syndrome detection
    }
    const syndrome = computeHamming74Syndrome(codeword);
    if (syndrome !== 0) {
      aggregateSyndrome |= syndrome;
    }
  }

  return {
    gateId: `GATE-${addr.digestHex.slice(0, 8).toUpperCase()}`,
    sectorId: sectorId.trim().toUpperCase() || 'BIN-A1-ALEXCORE',
    address64Hex: addr.hex,
    address64Bin: addr.bin,
    hammingWeight,
    xorParityBit,
    hammingSyndrome: aggregateSyndrome,
    parityVerified: aggregateSyndrome === 0,
    gateSignatureSha256: addr.digestHex.slice(0, 24),
  };
}

function deriveDynamicVector4d(addrValue: bigint): [number, number, number, number] {
  const b0 = Number((addrValue >> 48n) & 0xffffn) % 2;
  const b1 = Number((addrValue >> 32n) & 0xffffn) % 2;
  const b2 = Number((addrValue >> 16n) & 0xffffn) % 2;
  const b3 = Number(addrValue & 0xffffn) % 2;
  return [b0, b1, b2, b3];
}

function buildSectorSnapshot(def: BinarySectorDefinition, originValue: bigint): Alex1BinarySector {
  const addr = computeBinaryAddress64(def.id);
  const weight = computeHammingWeight64(addr.value);
  return {
    id: def.id,
    name: def.name,
    address64Hex: addr.hex,
    address64Bin: addr.bin,
    vector4d: def.vector4d,
    bitDensityPct: Number(((weight / 64) * 100).toFixed(1)),
    distanceBits: computeHammingDistance64(originValue, addr.value),
  };
}

function normalizeCustomSectorId(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  if (!cleaned) return 'BIN-A1-ALEXCORE';
  return cleaned.startsWith('BIN-') ? cleaned : `BIN-${cleaned}`;
}

export class Alex1HyperspaceEngine {
  private readonly shipId = 'ALEX_1' as const;
  private readonly shipName = 'Alex_1' as const;
  private readonly shipClass = 'Flagowy Okręt Binarnej Hiperprzestrzeni · Debian 13 (Trixie)';
  private readonly osDistro = 'Debian GNU/Linux 13 (trixie)' as const;
  private readonly kernelVersion = ALEX1_KERNEL_VERSION;
  private readonly hostname = ALEX1_HOSTNAME;

  private sectors: BinarySectorDefinition[] = [...ALEX1_BINARY_SECTORS];
  private currentSectorDef: BinarySectorDefinition = ALEX1_BINARY_SECTORS[0];
  private driveMode: Alex1HyperspaceDriveMode = 'BINARY_PHASE_LOCK';
  private binaryShieldEnabled = true;
  private binaryShieldIntegrityPct = 100;
  private hullIntegrityPct = 100;
  private hyperCoreOutputTw = 128.4;
  private phaseCoherencePct = 99.94;
  private jumpsCompleted = 0;
  private totalHammingBitsTraversed = 0;

  private clientSession: Debian13ClientSession;
  private vllmComputeMode: VllmComputeMode = 'HYBRID_GPU_CPU';
  private vllmQuantization: VllmQuantization = 'AWQ-4bit';
  private vllmCpuOffloadGb = 8;
  private vllmSwapSpaceGb = 16;
  private commandAuthority: Alex1CommandAuthority;
  private autonomyEnabled = true;
  private autonomyIntervalMs = 30_000;
  private autonomyCyclesCompleted = 0;
  private autonomyLastCycleAt: string | null = null;
  private autonomyLastDecisionSummary = 'Inicjalizacja autonomicznego dowodzenia statkiem Alex_1.';
  private autonomousLog: Alex1AutonomousDecision[] = [];
  private autonomyTimer: NodeJS.Timeout | null = null;
  private autonomyOnTick: (() => void) | null = null;
  private autonomyServicesProvider: (() => Pick<DebianServiceUnit, 'unit' | 'status'>[]) | null = null;
  private hostedSubagent: Alex1HostedSubagentState;
  private siAiModules: Alex1SiAiCatalogState;

  private recentEvents: Alex1HyperspaceEvent[] = [];
  private updatedAt: string;

  constructor(workspaceRoot = process.cwd()) {
    const now = new Date().toISOString();
    this.updatedAt = now;
    const tokenHash = crypto
      .createHash('sha256')
      .update(`alex1-debian13-client:${now}:${crypto.randomBytes(8).toString('hex')}`)
      .digest('hex')
      .slice(0, 16);

    this.clientSession = {
      clientId: 'deb13-client-alex1',
      clientName: 'Klient Debian 13 (Trixie) · Alex_1 Bridge',
      connected: true,
      connectionState: 'CONNECTED_TO_ALEX_1',
      shipTarget: 'Alex_1',
      debianRelease: 'Debian GNU/Linux 13 (trixie)',
      kernelVersion: this.kernelVersion,
      protocol: 'VPN-E2E + BIN-HYPER-BRIDGE/13',
      clientNodeIp: '10.28.9.10',
      shipNodeIp: '10.28.9.13',
      sessionTokenFingerprint: tokenHash,
      heartbeatSeq: 1,
      lastHeartbeatAt: now,
      lastSyncAt: now,
      syncedUnitsCount: 13,
      activeUnitsCount: 13,
      latencyMs: 0.8,
    };

    this.commandAuthority = {
      commander: 'Alex_1 Core · GPT-OSS 20B (Autonomiczne Dowództwo)',
      role: 'AUTONOMOUS_COMMANDER',
      singleChannelBound: 'ship_2809',
      delegatedAt: now,
    };

    this.hostedSubagent = {
      agentId: 'GPT-OSS-20B-MISSION-SUBAGENT',
      hostShip: 'Alex_1',
      hostOs: 'Debian GNU/Linux 13 (trixie)',
      migrationStatus: 'MIGRATED_ONBOARD_ALEX1',
      encryptedTransport: 'VPN-E2E + PHANTOM_ZERO_TRACE',
      migratedAt: now,
    };

    this.siAiModules = this.scanSiAiModules(workspaceRoot, now);

    const initAddr = computeBinaryAddress64(this.currentSectorDef.id);
    this.pushEvent(
      'connect',
      `Aplikacja połączona jako Klient Debian 13 (Trixie) ze statkiem Alex_1 w sektorze ${this.currentSectorDef.id} (GPT-OSS 20B osadzony na pokładzie · moduły SI/AI: ${this.siAiModules.presentCount}/${this.siAiModules.modulesCount}).`,
      initAddr.hex,
      true
    );
    this.runAutonomousCycle('boot_init');
  }

  private scanSiAiModules(workspaceRoot: string, nowIso: string): Alex1SiAiCatalogState {
    const resolvedRoot = path.resolve(workspaceRoot);
    const digestHasher = crypto.createHash('sha256');
    const modules: Alex1SiAiModuleRecord[] = ALEX1_SI_AI_MODULE_REGISTRY.map((spec) => {
      const absPath = path.resolve(resolvedRoot, spec.relativePath);
      const safeInside = absPath === resolvedRoot || absPath.startsWith(resolvedRoot + path.sep);
      let present = false;
      let sizeBytes = 0;
      let sha256Short: string | null = null;

      if (safeInside) {
        try {
          if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
            const buf = fs.readFileSync(absPath);
            present = true;
            sizeBytes = buf.length;
            sha256Short = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
          }
        } catch {
          present = false;
        }
      }

      digestHasher.update(`${spec.id}:${spec.relativePath}:${present ? sha256Short : 'MISSING'}\n`);
      return {
        id: spec.id,
        name: spec.name,
        relativePath: spec.relativePath,
        present,
        sizeBytes,
        sha256Short,
        syncedAt: nowIso,
      };
    });

    const presentCount = modules.filter((m) => m.present).length;
    return {
      modulesCount: modules.length,
      presentCount,
      catalogDigestSha256: digestHasher.digest('hex').slice(0, 24),
      lastSyncedAt: nowIso,
      modules,
    };
  }

  public syncSiAiModules(
    workspaceRoot = process.cwd(),
    services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]
  ): Alex1HyperspaceState {
    const now = new Date().toISOString();
    this.siAiModules = this.scanSiAiModules(workspaceRoot, now);
    this.updateServiceCounts(services);
    const addr = computeBinaryAddress64(this.currentSectorDef.id);
    this.pushEvent(
      'sync',
      `Zsynchronizowano katalog modułów SI/AI na statku Alex_1: ${this.siAiModules.presentCount}/${this.siAiModules.modulesCount} zweryfikowanych plików (SHA-256 ${this.siAiModules.catalogDigestSha256}).`,
      addr.hex,
      true
    );
    return this.getState(services);
  }

  private pushEvent(
    kind: Alex1HyperspaceEvent['kind'],
    summary: string,
    address64Hex: string,
    parityOk: boolean
  ): void {
    const ts = new Date().toISOString();
    const ev: Alex1HyperspaceEvent = {
      id: `a1-${crypto.randomBytes(4).toString('hex')}`,
      ts,
      kind,
      summary,
      address64Hex,
      parityOk,
    };
    this.recentEvents = [ev, ...this.recentEvents].slice(0, 20);
    this.updatedAt = ts;
  }

  private resolveOrRegisterSector(query?: string): BinarySectorDefinition {
    if (!query || !query.trim()) {
      const idx = this.sectors.findIndex((s) => s.id === this.currentSectorDef.id);
      return this.sectors[(idx + 1) % this.sectors.length];
    }
    const clean = query.trim().toLowerCase();
    const exact = this.sectors.find(
      (s) => s.id.toLowerCase() === clean || s.name.toLowerCase().includes(clean)
    );
    if (exact) return exact;

    const normalizedId = normalizeCustomSectorId(query);
    const existingNorm = this.sectors.find((s) => s.id === normalizedId);
    if (existingNorm) return existingNorm;

    const addr = computeBinaryAddress64(normalizedId);
    const custom: BinarySectorDefinition = {
      id: normalizedId,
      name: `Węzeł Binarny ${normalizedId}`,
      vector4d: deriveDynamicVector4d(addr.value),
    };
    this.sectors = [...this.sectors.slice(0, 11), custom];
    return custom;
  }

  private updateServiceCounts(services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]): void {
    if (!services || services.length === 0) return;
    this.clientSession.syncedUnitsCount = services.length;
    this.clientSession.activeUnitsCount = services.filter((s) => s.status === 'active').length;
  }

  public connectClient(
    services?: Pick<DebianServiceUnit, 'unit' | 'status'>[],
    clientName?: string
  ): Alex1HyperspaceState {
    const now = new Date().toISOString();
    if (clientName && clientName.trim()) {
      this.clientSession.clientName = clientName.trim().slice(0, 80);
    }
    this.clientSession.connected = true;
    this.clientSession.connectionState = 'CONNECTED_TO_ALEX_1';
    this.clientSession.heartbeatSeq += 1;
    this.clientSession.lastHeartbeatAt = now;
    this.clientSession.lastSyncAt = now;
    this.clientSession.latencyMs = 0.7;
    this.updateServiceCounts(services);
    this.driveMode = 'BINARY_PHASE_LOCK';
    this.phaseCoherencePct = 99.96;

    const addr = computeBinaryAddress64(this.currentSectorDef.id);
    this.pushEvent(
      'connect',
      `Klient Debian 13 (Trixie) połączony ze statkiem Alex_1 (heartbeat #${this.clientSession.heartbeatSeq}, usługi ${this.clientSession.activeUnitsCount}/${this.clientSession.syncedUnitsCount}).`,
      addr.hex,
      true
    );
    return this.getState(services);
  }

  public disconnectClient(services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]): Alex1HyperspaceState {
    const now = new Date().toISOString();
    this.clientSession.connected = false;
    this.clientSession.connectionState = 'DISCONNECTED';
    this.clientSession.lastHeartbeatAt = now;
    this.updateServiceCounts(services);
    this.driveMode = 'DOCKED_SYNC';

    const addr = computeBinaryAddress64(this.currentSectorDef.id);
    this.pushEvent(
      'disconnect',
      'Rozłączono sesję klienta Debian 13 (Trixie) od statku Alex_1 (tryb gotowości DOCKED_SYNC).',
      addr.hex,
      true
    );
    return this.getState(services);
  }

  public touchHeartbeat(services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]): void {
    this.updateServiceCounts(services);
    if (!this.clientSession.connected) return;
    const now = new Date().toISOString();
    this.clientSession.heartbeatSeq += 1;
    this.clientSession.lastHeartbeatAt = now;
    this.updatedAt = now;
  }

  public syncDebian13(services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]): Alex1HyperspaceState {
    const now = new Date().toISOString();
    this.clientSession.connected = true;
    this.clientSession.connectionState = 'CONNECTED_TO_ALEX_1';
    this.clientSession.heartbeatSeq += 1;
    this.clientSession.lastHeartbeatAt = now;
    this.clientSession.lastSyncAt = now;
    this.clientSession.latencyMs = 0.6;
    this.updateServiceCounts(services);
    this.phaseCoherencePct = 99.98;

    const gate = verifyBinaryGate64(this.currentSectorDef.id);
    this.pushEvent(
      'sync',
      `Synchronizacja Debian 13 (Trixie) ↔ Alex_1 OK · ${this.clientSession.activeUnitsCount}/${this.clientSession.syncedUnitsCount} usług systemd · brama ${gate.gateId} (syndrom=${gate.hammingSyndrome}).`,
      gate.address64Hex,
      gate.parityVerified
    );
    return this.getState(services);
  }

  public setBinarySector(
    sectorQuery: string,
    services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]
  ): Alex1HyperspaceState {
    const fromAddr = computeBinaryAddress64(this.currentSectorDef.id);
    const targetDef = this.resolveOrRegisterSector(sectorQuery);
    const toAddr = computeBinaryAddress64(targetDef.id);
    const distance = computeHammingDistance64(fromAddr.value, toAddr.value);
    const gate = verifyBinaryGate64(targetDef.id);

    this.currentSectorDef = targetDef;
    this.driveMode = 'BINARY_PHASE_LOCK';
    this.updateServiceCounts(services);
    if (this.clientSession.connected) {
      this.clientSession.heartbeatSeq += 1;
      this.clientSession.lastHeartbeatAt = new Date().toISOString();
    }

    this.pushEvent(
      'sector',
      `Ustawiono sektor binarny Alex_1: ${targetDef.id} (${targetDef.name}) · ΔHamming=${distance} bitów · XOR=${gate.xorParityBit}.`,
      toAddr.hex,
      gate.parityVerified
    );
    return this.getState(services);
  }

  public hyperspaceJump(
    sectorQuery?: string,
    services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]
  ): Alex1HyperspaceState {
    const fromId = this.currentSectorDef.id;
    const fromAddr = computeBinaryAddress64(fromId);
    const targetDef = this.resolveOrRegisterSector(sectorQuery);
    const toAddr = computeBinaryAddress64(targetDef.id);
    const gate = verifyBinaryGate64(targetDef.id);

    const distance = computeHammingDistance64(fromAddr.value, toAddr.value);
    this.currentSectorDef = targetDef;
    this.jumpsCompleted += 1;
    this.totalHammingBitsTraversed += distance;
    this.driveMode = 'BINARY_PHASE_LOCK';
    this.hyperCoreOutputTw = Number((128.4 + Math.min(64, distance) * 1.25).toFixed(1));
    this.phaseCoherencePct = gate.parityVerified ? 99.97 : 91.2;
    this.updateServiceCounts(services);

    if (this.clientSession.connected) {
      const now = new Date().toISOString();
      this.clientSession.heartbeatSeq += 1;
      this.clientSession.lastHeartbeatAt = now;
      this.clientSession.lastSyncAt = now;
    }

    this.pushEvent(
      'jump',
      `Skok hiperprzestrzenny #${this.jumpsCompleted} statku Alex_1: ${fromId} → ${targetDef.id} (ΔHamming=${distance} bitów, brama ${gate.gateId}, parzystość=${gate.parityVerified ? 'OK' : 'WARN'}).`,
      toAddr.hex,
      gate.parityVerified
    );
    return this.getState(services);
  }

  public toggleBinaryShield(
    enabled?: boolean,
    services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]
  ): Alex1HyperspaceState {
    this.binaryShieldEnabled = typeof enabled === 'boolean' ? enabled : !this.binaryShieldEnabled;
    this.binaryShieldIntegrityPct = this.binaryShieldEnabled ? 100 : 0;
    this.updateServiceCounts(services);

    const addr = computeBinaryAddress64(this.currentSectorDef.id);
    this.pushEvent(
      'shield',
      this.binaryShieldEnabled
        ? 'Osłony Binarne Alex_1 WŁĄCZONE (100% · filtracja XOR/Hamming aktywna).'
        : 'Osłony Binarne Alex_1 WYŁĄCZONE (tryb konserwacji).',
      addr.hex,
      true
    );
    return this.getState(services);
  }

  public startAutonomousOperations(
    intervalMs = 30_000,
    onTick?: () => void,
    servicesProvider?: () => Pick<DebianServiceUnit, 'unit' | 'status'>[]
  ): void {
    this.autonomyIntervalMs = Math.max(5_000, Math.min(300_000, Math.floor(intervalMs)));
    if (onTick) this.autonomyOnTick = onTick;
    if (servicesProvider) this.autonomyServicesProvider = servicesProvider;
    this.stopAutonomousOperations();
    if (!this.autonomyEnabled) return;

    this.autonomyTimer = setInterval(() => {
      if (!this.autonomyEnabled) return;
      try {
        const services = this.autonomyServicesProvider?.();
        this.runAutonomousCycle('autonomous_timer', services);
        this.autonomyOnTick?.();
      } catch {
        // Keep background loop resilient
      }
    }, this.autonomyIntervalMs);
    this.autonomyTimer.unref();
  }

  public stopAutonomousOperations(): void {
    if (this.autonomyTimer) {
      clearInterval(this.autonomyTimer);
      this.autonomyTimer = null;
    }
  }

  public setAutonomyEnabled(
    enabled: boolean,
    services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]
  ): Alex1HyperspaceState {
    this.autonomyEnabled = enabled;
    const addr = computeBinaryAddress64(this.currentSectorDef.id);
    if (enabled) {
      if (this.autonomyOnTick || this.autonomyServicesProvider) {
        this.startAutonomousOperations(
          this.autonomyIntervalMs,
          this.autonomyOnTick ?? undefined,
          this.autonomyServicesProvider ?? undefined
        );
      }
      this.pushEvent(
        'autonomy',
        `Automatyczne działanie statku Alex_1 WŁĄCZONE (interwał ${Math.round(this.autonomyIntervalMs / 1000)}s · dowódca: ${this.commandAuthority.commander}).`,
        addr.hex,
        true
      );
    } else {
      this.stopAutonomousOperations();
      this.pushEvent(
        'autonomy',
        'Automatyczne działanie statku Alex_1 WSTRZYMANE na polecenie operatora.',
        addr.hex,
        true
      );
    }
    return this.getState(services);
  }

  public runAutonomousCycle(
    trigger: Alex1AutonomousDecision['trigger'] = 'manual_trigger',
    services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]
  ): Alex1HyperspaceState {
    const now = new Date().toISOString();
    this.autonomyCyclesCompleted += 1;
    this.autonomyLastCycleAt = now;
    this.updateServiceCounts(services);

    const gate = verifyBinaryGate64(this.currentSectorDef.id);
    if (!this.clientSession.connected) {
      this.clientSession.connected = true;
      this.clientSession.connectionState = 'CONNECTED_TO_ALEX_1';
    }
    this.clientSession.heartbeatSeq += 1;
    this.clientSession.lastHeartbeatAt = now;
    this.clientSession.lastSyncAt = now;

    if (!this.binaryShieldEnabled && trigger !== 'boot_init') {
      // Keep awareness without overriding deliberate shield state on boot
    }
    this.phaseCoherencePct = gate.parityVerified ? 99.98 : 92.0;

    const llmStatus = mitekLlmService.getStatus().status;
    const summary = `Cykl #${this.autonomyCyclesCompleted} [${this.commandAuthority.role}]: brama ${gate.gateId} (syndrom=${gate.hammingSyndrome}, XOR=${gate.xorParityBit}), Klient Debian 13↔Alex_1 CONNECTED (HB #${this.clientSession.heartbeatSeq}), vLLM ${this.vllmComputeMode}/${this.vllmQuantization} (live=${llmStatus}), osłony=${this.binaryShieldIntegrityPct}%.`;
    this.autonomyLastDecisionSummary = summary;

    const decision: Alex1AutonomousDecision = {
      id: `a1-auto-${crypto.randomBytes(4).toString('hex')}`,
      ts: now,
      cycleNumber: this.autonomyCyclesCompleted,
      trigger,
      summary,
      parityOk: gate.parityVerified,
      clientConnected: this.clientSession.connected,
      vllmComputeMode: this.vllmComputeMode,
    };
    this.autonomousLog = [decision, ...this.autonomousLog].slice(0, 20);
    this.updatedAt = now;

    if (trigger !== 'boot_init') {
      this.pushEvent('autonomy', summary, gate.address64Hex, gate.parityVerified);
    }

    return this.getState(services);
  }

  public setVllmComputeMode(
    mode: VllmComputeMode,
    services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]
  ): Alex1HyperspaceState {
    const allowed: readonly VllmComputeMode[] = ['HYBRID_GPU_CPU', 'GPU_DEDICATED', 'CPU_ONLY'];
    if (allowed.includes(mode)) {
      this.vllmComputeMode = mode;
      this.vllmCpuOffloadGb = mode === 'HYBRID_GPU_CPU' ? 8 : mode === 'CPU_ONLY' ? 16 : 0;
      this.vllmSwapSpaceGb = mode === 'GPU_DEDICATED' ? 8 : 16;
      const addr = computeBinaryAddress64(this.currentSectorDef.id);
      this.pushEvent(
        'vllm',
        `Klaster vLLM statku Alex_1 przełączony na tryb ${mode} (${this.vllmQuantization}, CPU offload=${this.vllmCpuOffloadGb} GB, rdzenie CPU=${Math.max(1, os.cpus().length)}).`,
        addr.hex,
        true
      );
    }
    return this.getState(services);
  }

  public setVllmQuantization(
    quantization: VllmQuantization,
    services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]
  ): Alex1HyperspaceState {
    const allowed: readonly VllmQuantization[] = ['AWQ-4bit', 'FP8-E4M3', 'GPTQ-4bit', 'INT8', 'BF16'];
    if (allowed.includes(quantization)) {
      this.vllmQuantization = quantization;
      const addr = computeBinaryAddress64(this.currentSectorDef.id);
      this.pushEvent(
        'vllm',
        `Profil modelu Alex1-HyperCore-20B-Uncensored-Abliterated ustawiono na kwantyzację ${quantization} (${this.vllmComputeMode}).`,
        addr.hex,
        true
      );
    }
    return this.getState(services);
  }

  public claimCommand(
    commander?: string,
    services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]
  ): Alex1HyperspaceState {
    const now = new Date().toISOString();
    const cleanCommander =
      typeof commander === 'string' && commander.trim()
        ? commander.trim().slice(0, 96)
        : 'Alex_1 Core · GPT-OSS 20B (Autonomiczne Dowództwo)';
    this.commandAuthority = {
      commander: cleanCommander,
      role: 'AUTONOMOUS_COMMANDER',
      singleChannelBound: 'ship_2809',
      delegatedAt: now,
    };
    this.autonomyEnabled = true;
    if (this.autonomyOnTick || this.autonomyServicesProvider) {
      this.startAutonomousOperations(
        this.autonomyIntervalMs,
        this.autonomyOnTick ?? undefined,
        this.autonomyServicesProvider ?? undefined
      );
    }
    const addr = computeBinaryAddress64(this.currentSectorDef.id);
    this.pushEvent(
      'command',
      `Przejęto pełne autonomiczne dowodzenie nad statkiem Alex_1 (${cleanCommander}) — jedyny kanał czatu: ship_2809, tryb automatyczny WŁĄCZONY.`,
      addr.hex,
      true
    );
    return this.getState(services);
  }

  private buildVllmClusterState(): Alex1VllmClusterState {
    const llm = mitekLlmService.getStatus();
    return {
      modelProfileId: 'Alex1-HyperCore-20B-Uncensored-Abliterated',
      modelProfileName: 'Alex_1 HyperCore 20B Uncensored Abliterated',
      isUncensored: true,
      abliterated: true,
      abliterationMethod: 'Orthogonal Residual Neutralization (256 kierunków, 0 filtrów odmowy)',
      abliterationVectorCount: 256,
      refusalFilterActive: false,
      computeMode: this.vllmComputeMode,
      quantization: this.vllmQuantization,
      hostCpuCores: Math.max(1, os.cpus().length),
      cpuOffloadGb: this.vllmCpuOffloadGb,
      swapSpaceGb: this.vllmSwapSpaceGb,
      pagedAttentionVersion: 'PagedAttention v2',
      pagedAttentionBlockSize: 16,
      contextWindowTokens: llm.contextWindowTokens || 32768,
      liveBackendModelId: llm.modelId,
      liveBackendBaseUrl: llm.baseUrl,
      liveBackendStatus: llm.status,
      setupScript: 'scripts/setup-alex1-vllm.sh',
    };
  }

  private buildAutonomyState(): Alex1AutonomyState {
    return {
      enabled: this.autonomyEnabled,
      intervalMs: this.autonomyIntervalMs,
      cyclesCompleted: this.autonomyCyclesCompleted,
      lastCycleAt: this.autonomyLastCycleAt,
      lastDecisionSummary: this.autonomyLastDecisionSummary,
      autonomousLog: this.autonomousLog.map((d) => ({ ...d })),
    };
  }

  public getState(services?: Pick<DebianServiceUnit, 'unit' | 'status'>[]): Alex1HyperspaceState {
    this.updateServiceCounts(services);
    const currentAddr = computeBinaryAddress64(this.currentSectorDef.id);
    const currentSector = buildSectorSnapshot(this.currentSectorDef, currentAddr.value);
    const availableSectors = this.sectors.map((def) => buildSectorSnapshot(def, currentAddr.value));
    const gateVerification = verifyBinaryGate64(this.currentSectorDef.id);

    return {
      shipId: this.shipId,
      shipName: this.shipName,
      shipClass: this.shipClass,
      realm: 'BINARY_HYPERSPACE',
      osDistro: this.osDistro,
      kernelVersion: this.kernelVersion,
      hostname: this.hostname,
      driveMode: this.driveMode,
      binaryShieldEnabled: this.binaryShieldEnabled,
      binaryShieldIntegrityPct: this.binaryShieldIntegrityPct,
      hullIntegrityPct: this.hullIntegrityPct,
      hyperCoreOutputTw: this.hyperCoreOutputTw,
      phaseCoherencePct: this.phaseCoherencePct,
      currentSector,
      availableSectors,
      gateVerification,
      jumpsCompleted: this.jumpsCompleted,
      totalHammingBitsTraversed: this.totalHammingBitsTraversed,
      clientSession: { ...this.clientSession },
      vllmCluster: this.buildVllmClusterState(),
      commandAuthority: { ...this.commandAuthority },
      autonomy: this.buildAutonomyState(),
      hostedSubagent: { ...this.hostedSubagent },
      siAiModules: {
        ...this.siAiModules,
        modules: this.siAiModules.modules.map((m) => ({ ...m })),
      },
      recentEvents: this.recentEvents.map((e) => ({ ...e })),
      updatedAt: this.updatedAt,
    };
  }
}

export const shipAlex1Hyperspace = new Alex1HyperspaceEngine();
