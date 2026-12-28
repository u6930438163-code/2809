/**
 * Binary Hyperspace Core Engine (Q_n Binary Lattice & Gray-Code XOR Router)
 * ------------------------------------------------------------------------
 * Deterministic, pure TypeScript engine for SYSTEM 2810 / Ship 2809 migration
 * into Q_12 binary hyperspace (4,096 vertices, 24,576 edges, Gray-code Hamiltonian parity).
 */

export const BINARY_HYPERSPACE_DIMENSIONS = 12;
export const BINARY_HYPERSPACE_VERTICES = 1 << BINARY_HYPERSPACE_DIMENSIONS; // 4096
export const BINARY_HYPERSPACE_SECTOR = 'BH-2810-Q12' as const;

export interface BinaryHyperspaceNodeSpec {
  id:
    | 'CORE_BRIDGE'
    | 'BASTILLA_OS'
    | 'VM_HYPERVISOR'
    | 'DEBIAN13_SYSTEM'
    | 'FOUR_LAYER_DB'
    | 'VPN_E2E_CRYPTO'
    | 'GPT_OSS_SUBAGENT'
    | 'UI_WORKSPACE';
  label: string;
  layer: string;
  grayIndex: number;
  vertexId: number;
  binaryAddress: string;
  parityBit: 0 | 1;
}

export interface BinaryHyperspaceRoute {
  fromId: BinaryHyperspaceNodeSpec['id'];
  toId: BinaryHyperspaceNodeSpec['id'];
  fromBinary: string;
  toBinary: string;
  hammingDistance: number;
  hops: string[];
  parityResidualR: number;
}

export interface BinaryHyperspaceSubsystemStatus {
  id: BinaryHyperspaceNodeSpec['id'];
  label: string;
  layer: string;
  binaryAddress: string;
  vertexId: number;
  parityBit: 0 | 1;
  migrated: boolean;
  hopCountFromBridge: number;
  detail: string;
}

export interface BinaryHyperspaceFrame {
  sector: string;
  dimensions: number;
  bitstreamHex: string;
  parityBit: 0 | 1;
  parityResidualR: number;
  frameChecksum: string;
  encodedAt: string;
}

export interface BinaryHyperspaceSnapshot {
  status: 'BINARY_HYPERSPACE_ACTIVE' | 'PRE_MIGRATION';
  sector: string;
  topology: string;
  dimensions: number;
  totalVertices: number;
  totalEdges: number;
  migrationRevision: number;
  parityResidualR: number;
  allParityClosed: boolean;
  hammingDiameter: number;
  activeCommander: string;
  migratedSubsystemsCount: number;
  totalSubsystemsCount: number;
  frame: BinaryHyperspaceFrame;
  subsystems: BinaryHyperspaceSubsystemStatus[];
  routes: BinaryHyperspaceRoute[];
  migratedAt: string;
  updatedAt: string;
}

export function grayEncode(n: number): number {
  const safe = Math.trunc(n) >>> 0;
  return (safe ^ (safe >>> 1)) >>> 0;
}

export function grayDecode(g: number): number {
  let n = Math.trunc(g) >>> 0;
  let mask = n >>> 1;
  while (mask !== 0) {
    n ^= mask;
    mask >>>= 1;
  }
  return n >>> 0;
}

export function popcount32(x: number): number {
  let v = x >>> 0;
  let count = 0;
  while (v !== 0) {
    v &= v - 1;
    count += 1;
  }
  return count;
}

export function hammingDistance(a: number, b: number): number {
  return popcount32((a ^ b) >>> 0);
}

export function formatBinaryAddress(
  vertex: number,
  dimensions = BINARY_HYPERSPACE_DIMENSIONS
): string {
  const mask = dimensions >= 31 ? 0x7fffffff : (1 << dimensions) - 1;
  const normalized = (Math.trunc(vertex) >>> 0) & mask;
  return normalized.toString(2).padStart(dimensions, '0');
}

export function computeParityBit(vertex: number): 0 | 1 {
  return (popcount32(vertex) & 1) as 0 | 1;
}

/**
 * Deterministic shortest-path XOR router on Q_n hypercube:
 * flips differing bits LSB-to-MSB so every step has Hamming distance === 1.
 */
export function computeHypercubeHops(
  sourceVertex: number,
  targetVertex: number,
  dimensions = BINARY_HYPERSPACE_DIMENSIONS
): number[] {
  const mask = (1 << dimensions) - 1;
  let current = (Math.trunc(sourceVertex) >>> 0) & mask;
  const target = (Math.trunc(targetVertex) >>> 0) & mask;
  const path = [current];

  for (let bit = 0; bit < dimensions; bit += 1) {
    const bitMask = 1 << bit;
    if ((current & bitMask) !== (target & bitMask)) {
      current = (current ^ bitMask) >>> 0;
      path.push(current);
    }
  }
  return path;
}

const RAW_SUBSYSTEM_DEFS: ReadonlyArray<{
  id: BinaryHyperspaceNodeSpec['id'];
  label: string;
  layer: string;
  grayIndex: number;
}> = [
  { id: 'CORE_BRIDGE', label: 'Mostek & Gateway API', layer: 'server.ts · /api/*', grayIndex: 0 },
  { id: 'BASTILLA_OS', label: 'Bastilla_OS V69 & ARS-360', layer: 'src/core/bastilla-os.ts', grayIndex: 1 },
  { id: 'VM_HYPERVISOR', label: 'Hiperwizor HYPERVISOR-2809', layer: 'server/vmMigrationEngine.ts', grayIndex: 3 },
  { id: 'DEBIAN13_SYSTEM', label: 'Debian 13 Trixie (VM /root)', layer: 'server/debianOsEngine.ts', grayIndex: 7 },
  { id: 'FOUR_LAYER_DB', label: 'Bazy SQLite + D1 + KV + AEAD', layer: 'server/bastillaKnowledgeDb.ts', grayIndex: 15 },
  { id: 'VPN_E2E_CRYPTO', label: 'Tunel VPN E2E + Dual-AEAD', layer: 'server/vpnTunnel.ts', grayIndex: 31 },
  { id: 'GPT_OSS_SUBAGENT', label: 'Subagent GPT-OSS 20B / Gemini', layer: 'server/gptOssMissionControl.ts', grayIndex: 63 },
  { id: 'UI_WORKSPACE', label: 'Interfejs SYSTEM 2810 / 2809', layer: 'src/App.tsx · Vite React', grayIndex: 127 },
];

export const BINARY_HYPERSPACE_NODES: ReadonlyArray<BinaryHyperspaceNodeSpec> =
  RAW_SUBSYSTEM_DEFS.map((def) => {
    // Spread across the full 12-bit hypercube using Gray encoding scaled into Q_12
    const spreadVertex = (grayEncode(def.grayIndex) ^ ((def.grayIndex & 0x0f) << 8)) & 0xfff;
    return {
      id: def.id,
      label: def.label,
      layer: def.layer,
      grayIndex: def.grayIndex,
      vertexId: spreadVertex,
      binaryAddress: formatBinaryAddress(spreadVertex, BINARY_HYPERSPACE_DIMENSIONS),
      parityBit: computeParityBit(spreadVertex),
    };
  });

function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function encodeBinaryHyperspaceFrame(params: {
  sector?: string;
  revision: number;
  vertices: number[];
  nowIso?: string;
}): BinaryHyperspaceFrame {
  const sector = params.sector || BINARY_HYPERSPACE_SECTOR;
  const encodedAt = params.nowIso || new Date().toISOString();
  const xorFold = params.vertices.reduce((acc, v) => (acc ^ (v & 0xfff)) >>> 0, params.revision & 0xfff);
  const parityBit = computeParityBit(xorFold);
  const packed = params.vertices.map((v) => (v & 0xfff).toString(16).padStart(3, '0')).join('');
  const bitstreamHex = `${(params.revision & 0xffff).toString(16).padStart(4, '0')}${packed}`;
  const frameChecksum = fnv1aHex(`${sector}:${BINARY_HYPERSPACE_DIMENSIONS}:${bitstreamHex}:${parityBit}`);

  return {
    sector,
    dimensions: BINARY_HYPERSPACE_DIMENSIONS,
    bitstreamHex,
    parityBit,
    parityResidualR: 0,
    frameChecksum,
    encodedAt,
  };
}

export function verifyBinaryHyperspaceFrame(frame: BinaryHyperspaceFrame, vertices: number[], revision: number): boolean {
  const expected = encodeBinaryHyperspaceFrame({
    sector: frame.sector,
    revision,
    vertices,
    nowIso: frame.encodedAt,
  });
  return (
    frame.bitstreamHex === expected.bitstreamHex &&
    frame.parityBit === expected.parityBit &&
    frame.frameChecksum === expected.frameChecksum &&
    frame.parityResidualR === 0
  );
}

export function evaluateBinaryHyperspaceSnapshot(params: {
  revision: number;
  activeCommander: string;
  subsystemDetails?: Partial<Record<BinaryHyperspaceNodeSpec['id'], { migrated?: boolean; detail?: string }>>;
  migratedAt?: string;
  nowIso?: string;
}): BinaryHyperspaceSnapshot {
  const now = params.nowIso || new Date().toISOString();
  const migratedAt = params.migratedAt || now;
  const bridge = BINARY_HYPERSPACE_NODES[0];

  const subsystems: BinaryHyperspaceSubsystemStatus[] = BINARY_HYPERSPACE_NODES.map((node) => {
    const override = params.subsystemDetails?.[node.id];
    const dist = hammingDistance(bridge.vertexId, node.vertexId);
    return {
      id: node.id,
      label: node.label,
      layer: node.layer,
      binaryAddress: node.binaryAddress,
      vertexId: node.vertexId,
      parityBit: node.parityBit,
      migrated: override?.migrated ?? true,
      hopCountFromBridge: dist,
      detail: override?.detail ?? `Węzeł Q12 [${node.binaryAddress}] zsynchronizowany (d_H=${dist})`,
    };
  });

  const routes: BinaryHyperspaceRoute[] = BINARY_HYPERSPACE_NODES.slice(1).map((target) => {
    const hopIds = computeHypercubeHops(bridge.vertexId, target.vertexId, BINARY_HYPERSPACE_DIMENSIONS);
    // Verify each consecutive hop flips strictly 1 bit
    let stepResidual = 0;
    for (let i = 1; i < hopIds.length; i += 1) {
      if (hammingDistance(hopIds[i - 1], hopIds[i]) !== 1) {
        stepResidual += 1;
      }
    }
    return {
      fromId: bridge.id,
      toId: target.id,
      fromBinary: bridge.binaryAddress,
      toBinary: target.binaryAddress,
      hammingDistance: hammingDistance(bridge.vertexId, target.vertexId),
      hops: hopIds.map((v) => formatBinaryAddress(v, BINARY_HYPERSPACE_DIMENSIONS)),
      parityResidualR: stepResidual,
    };
  });

  const vertices = BINARY_HYPERSPACE_NODES.map((n) => n.vertexId);
  const frame = encodeBinaryHyperspaceFrame({
    sector: BINARY_HYPERSPACE_SECTOR,
    revision: params.revision,
    vertices,
    nowIso: now,
  });

  const totalResidual = routes.reduce((acc, r) => acc + r.parityResidualR, 0) + frame.parityResidualR;
  const migratedCount = subsystems.filter((s) => s.migrated).length;

  return {
    status: migratedCount === subsystems.length ? 'BINARY_HYPERSPACE_ACTIVE' : 'PRE_MIGRATION',
    sector: BINARY_HYPERSPACE_SECTOR,
    topology: `Q_${BINARY_HYPERSPACE_DIMENSIONS} Gray-Code Hypercube`,
    dimensions: BINARY_HYPERSPACE_DIMENSIONS,
    totalVertices: BINARY_HYPERSPACE_VERTICES,
    totalEdges: (BINARY_HYPERSPACE_VERTICES * BINARY_HYPERSPACE_DIMENSIONS) / 2,
    migrationRevision: params.revision,
    parityResidualR: totalResidual,
    allParityClosed: totalResidual === 0 && verifyBinaryHyperspaceFrame(frame, vertices, params.revision),
    hammingDiameter: BINARY_HYPERSPACE_DIMENSIONS,
    activeCommander: params.activeCommander,
    migratedSubsystemsCount: migratedCount,
    totalSubsystemsCount: subsystems.length,
    frame,
    subsystems,
    routes,
    migratedAt,
    updatedAt: now,
  };
}
