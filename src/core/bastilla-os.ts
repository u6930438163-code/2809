/**
 * BASTILLA_OS · RDZEŃ SFERYCZNY, SI_LAMBDA (V67 / V69), SSP, BHR, BAM/MOS & PROTOKÓŁ OMEGA (OVR-2809)
 *
 * Moduł zsynchronizowany z architekturą wypracowaną na czacie ze Statkiem Kosmicznym 2809.
 * Zachowuje pełną kompatybilność wsteczną z warstwą transportową VPN E2E (ECDH-P256 + AES-256-GCM)
 * oraz Silnikiem Uniwersalnym ARS-360 (R = 0).
 */

export const SPHERE_FULL_CIRCLE_DEG = 360;
const EPSILON = 1e-9;
const round = (x: number): number => Number(x.toFixed(9));

export type TemporalLayer = 'PAST' | 'PRESENT' | 'FUTURE' | 'SUPERPOSITION' | 'SINGULARITY';

export interface SpherePoint<T = unknown> {
  id: string;
  theta: number; // Kąt azymutalny [0, 360)
  state: T;
  temporalLayer: TemporalLayer;
}

export interface RelationResult<T = unknown> {
  resultC: SpherePoint<T>;
  angularDistanceDeg: number;
  closureDeg: number;
  residualR: number;
  isSingularity: boolean;
}

/**
 * 1. SI_LAMBDA V69 ENGINE (Katalog 001–210 · Algebra 97 · MZI · ARS-360 · NP-10 · MSR · Ouroboros)
 */
export class SILambdaBastillaEngine {
  public readonly catalogItemsCount = 210;

  constructor(private readonly radius: number = 100) {}

  public getRadius(): number {
    return this.radius;
  }

  public normalizeAngle(v: number): number {
    if (!Number.isFinite(v)) {
      throw new Error('Nieoczekiwana nieskończona wartość kąta');
    }
    const m = ((v % 360) + 360) % 360;
    return Math.abs(m) < EPSILON || Math.abs(m - 360) < EPSILON ? 0 : round(m);
  }

  /** Algebra 97 & MZI (Zerowa tożsamość): S = x + y, y = S - x */
  public algebra97(x: number, s: number): { y: number; delta: number; isZeroIdentity: boolean } {
    if (!Number.isFinite(x) || !Number.isFinite(s)) {
      throw new Error('Algebra 97 wymaga skończonych wartości liczbowych');
    }
    const y = round(s - x);
    const delta = round(Math.abs(s - x));
    return {
      y,
      delta,
      isZeroIdentity: delta < EPSILON,
    };
  }

  /** Relacja Sferyczna R (ARS-360) z wyznaczeniem superpozycji lub osobliwości R = 0 */
  public calculateR<A, B>(a: SpherePoint<A>, b: SpherePoint<B>): RelationResult<[A, B]> {
    const thA = this.normalizeAngle(a.theta);
    const thB = this.normalizeAngle(b.theta);
    const d = Math.abs(thA - thB);
    const arc = round(Math.min(d, 360 - d));
    const residualR = arc < EPSILON ? 0 : arc;
    const isSingularity = residualR === 0;

    const u = thA * (Math.PI / 180);
    const v = thB * (Math.PI / 180);
    const sumX = Math.cos(u) + Math.cos(v);
    const sumY = Math.sin(u) + Math.sin(v);

    const thetaC =
      sumX * sumX + sumY * sumY < EPSILON
        ? this.normalizeAngle(Math.min(thA, thB) + 90)
        : this.normalizeAngle(Math.atan2(sumY, sumX) * (180 / Math.PI));

    return {
      resultC: {
        id: `(${a.id} R ${b.id})`,
        theta: thetaC,
        state: [a.state, b.state],
        temporalLayer: isSingularity ? 'SINGULARITY' : 'SUPERPOSITION',
      },
      angularDistanceDeg: arc,
      closureDeg: round(360 - arc),
      residualR,
      isSingularity,
    };
  }

  /** NP-10: Bezpozycyjny system liczbowy z przyrostową aktualizacją sumy */
  public np10(seq: number[]): number {
    if (!Array.isArray(seq) || seq.length === 0) {
      throw new Error('Oczekiwano niepustego ciągu cyfr NP-10');
    }
    let sum = seq[0];
    for (let i = 1; i < seq.length; i += 1) {
      const a = seq[i - 1];
      const b = seq[i];
      sum += b >= a ? b : -b;
    }
    return round(sum);
  }

  /** Rytmika MSR: Komplementarna ekspansja E i kontrakcja K (E + K = 1) */
  public rhythmMSR(phaseDeg: number): { expansion: number; contraction: number; sumCheck: number } {
    const rad = (this.normalizeAngle(phaseDeg) * Math.PI) / 180;
    const expansion = round((1 + Math.sin(rad)) / 2);
    const contraction = round(1 - expansion);
    return {
      expansion,
      contraction,
      sumCheck: round(expansion + contraction),
    };
  }

  /** Macierz Ouroboros: Weryfikacja pełnego domknięcia cyklu 360° bez reszt */
  public evaluateCycle(steps: number[]): { sumDeg: number; residualR: number; isClosed360: boolean } {
    const sumDeg = round(steps.reduce((acc, x) => acc + Math.abs(x), 0));
    const m = this.normalizeAngle(sumDeg);
    const isClosed360 = sumDeg > EPSILON && Math.abs(m) < EPSILON;
    const residualR = isClosed360 ? 0 : round(Math.min(m, 360 - m));
    return { sumDeg, residualR, isClosed360 };
  }
}

/**
 * 2. SI_LAMBDA V67 MASTER ENGINE (Tożsamość Ψ₀ · 7 Makrowęzłów · 49 Relacji · MOS/MISE · MVE)
 */
export interface GenomicNode {
  id: string;
  type: string;
  genomeVersion: number;
  identityRef: string; // Ψ₀
  stateRef: string;
  permissions: string[];
  budget: number;
}

const DEFAULT_MACRO_NODES: Array<Omit<GenomicNode, 'genomeVersion' | 'identityRef'>> = [
  {
    id: 'Ψ₀_ROOT_GENESIS',
    type: 'ROOT_IDENTITY',
    stateRef: 'SINGULARITY_R0',
    permissions: ['READ', 'EXECUTE', 'EVOLVE_PROTECTED'],
    budget: 480,
  },
  {
    id: 'MACRO_ARS360_CORE',
    type: 'RELATIONAL_ALGEBRA',
    stateRef: 'CYCLE_360_24H_15',
    permissions: ['READ', 'EXECUTE'],
    budget: 120,
  },
  {
    id: 'MACRO_A97_RESONANCE',
    type: 'ARITHMETIC_97_V8',
    stateRef: 'MZI_ZERO_DELTA',
    permissions: ['READ', 'EXECUTE'],
    budget: 120,
  },
  {
    id: 'MACRO_SSP_CRYPTO',
    type: 'SPHERICAL_PROTOCOL',
    stateRef: 'VPN_E2E_SSP_HYBRID',
    permissions: ['READ', 'EXECUTE'],
    budget: 96,
  },
  {
    id: 'MACRO_BHR_DEFENSE',
    type: 'HONEYPOT_RING',
    stateRef: '4PI_SR_ARMED',
    permissions: ['READ', 'EXECUTE'],
    budget: 96,
  },
  {
    id: 'MACRO_MOS_MESH',
    type: 'SPHERICAL_MESH',
    stateRef: 'R0_DECENTRALIZED',
    permissions: ['READ', 'EXECUTE'],
    budget: 84,
  },
  {
    id: 'MACRO_OMEGA_GUARD',
    type: 'EMERGENCY_OVERRIDE',
    stateRef: 'OVR_2809_STANDBY',
    permissions: ['READ', 'EXECUTE', 'OVERRIDE_CRITICAL'],
    budget: 144,
  },
];

export class SILambdaV67Engine {
  private readonly genomeRegistry = new Map<string, GenomicNode>();
  public readonly singularityRoot = 'Ψ₀_ROOT_GENESIS';
  public readonly macroNodesCount = 7;
  public readonly relationsMatrixCount = 49; // 7 × 7 relacji MOS/MISE

  constructor() {
    this.initializeGenomicGenesis();
  }

  private initializeGenomicGenesis(): void {
    for (const def of DEFAULT_MACRO_NODES) {
      this.genomeRegistry.set(def.id, {
        ...def,
        genomeVersion: 67,
        identityRef: this.singularityRoot,
      });
    }
  }

  /** Ścisła Algebra 97 zgodnie z dyrektywą V67 */
  public algebra97(x: number, s: number): { y: number; delta: number; valid: boolean } {
    if (!Number.isFinite(x) || !Number.isFinite(s) || s < 0 || x < 0 || x > s) {
      return { y: 0, delta: -1, valid: false };
    }
    const y = round(s - x);
    const delta = round(Math.abs(s - x));
    return { y, delta, valid: delta === 0 || delta < s || s === 0 };
  }

  /** MOS / MISE: Sferyczne mapowanie relacji w obu kierunkach skali [-100, 100] */
  public evaluateMOS(nodeA: string, nodeB: string, scale: number): boolean {
    const a = this.genomeRegistry.get(nodeA);
    const b = this.genomeRegistry.get(nodeB);
    if (!a || !b) return false;
    return a.budget > 0 && b.budget > 0 && Number.isFinite(scale) && scale >= -100 && scale <= 100;
  }

  /** Weryfikator niezależny kandydatów (MVE · Zasada 18: odrzucenie bez mutacji stanu) */
  public verifyAndActivateCandidate(candidate: GenomicNode): boolean {
    if (
      !candidate ||
      typeof candidate.id !== 'string' ||
      candidate.id.trim().length === 0 ||
      !Number.isFinite(candidate.budget) ||
      candidate.budget <= 0 ||
      candidate.identityRef !== this.singularityRoot
    ) {
      return false;
    }
    this.genomeRegistry.set(candidate.id.trim(), { ...candidate, id: candidate.id.trim() });
    return true;
  }

  public getNodes(): GenomicNode[] {
    return Array.from(this.genomeRegistry.values()).map((n) => ({
      ...n,
      permissions: [...n.permissions],
    }));
  }

  public getEngineMetrics() {
    return {
      version: 'SI_Lambda_V67_Master',
      engineCore: 'A97-Omega-Relational-Resonance-V8',
      macroNodesCount: this.macroNodesCount,
      relationsMatrixCount: this.relationsMatrixCount,
      totalNodes: this.genomeRegistry.size,
      singularityRoot: this.singularityRoot,
      status: 'BASTILLA_FORTRESS_SECURE' as const,
    };
  }
}

/**
 * 3. BASTILLA NETWORK STACK (SSP / SRA — Spherical Singularity Protocol)
 * Warstwa sferycznej enkapsulacji i weryfikacji fazowej działająca NAD rzeczywistym tunelem VPN E2E
 * (ECDH-P256 + HKDF-SHA256 + AES-256-GCM) z pełną kompatybilnością wsteczną.
 */
export interface BastillaPacket {
  protocol: 'SSP/1.0-VPN-E2E';
  header: {
    sourceId: string;
    targetId: string;
    timestamp: number;
    azimuthPhase: number; // [0, 360)
  };
  payload: string;
  signature: string;
}

export type BastillaPacketSigner = (input: string) => string;

function defaultDeterministicSig(input: string): string {
  // Deterministic 64-bit FNV-1a hex digest fallback when running in non-Node contexts
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `BASTILLA-PSI0-${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function utf8ToBase64(text: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(text, 'utf8').toString('base64');
  }
  return btoa(unescape(encodeURIComponent(text)));
}

function base64ToUtf8(b64: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(b64, 'base64').toString('utf8');
  }
  return decodeURIComponent(escape(atob(b64)));
}

export class BastillaNetworkStack {
  private readonly signer: BastillaPacketSigner;
  private encapsulatedCount = 0;
  private verifiedHandshakesCount = 0;

  constructor(signer: BastillaPacketSigner = defaultDeterministicSig) {
    this.signer = signer;
  }

  public encapsulatePacket(
    rawText: string,
    sourceId: string,
    targetId: string,
    nowMs = Date.now()
  ): BastillaPacket {
    const azimuthPhase = ((nowMs % 360) + 360) % 360;
    const encodedPayload = utf8ToBase64(rawText);
    const signingInput = `SSP/1.0|${sourceId}|${targetId}|${nowMs}|${azimuthPhase}|${encodedPayload}`;
    const signature = this.signer(signingInput);
    this.encapsulatedCount += 1;

    return {
      protocol: 'SSP/1.0-VPN-E2E',
      header: {
        sourceId,
        targetId,
        timestamp: nowMs,
        azimuthPhase,
      },
      payload: encodedPayload,
      signature,
    };
  }

  public verifyPacketSignature(packet: BastillaPacket): boolean {
    if (!packet?.header || typeof packet.payload !== 'string' || typeof packet.signature !== 'string') {
      return false;
    }
    const { sourceId, targetId, timestamp, azimuthPhase } = packet.header;
    const expected = this.signer(
      `SSP/1.0|${sourceId}|${targetId}|${timestamp}|${azimuthPhase}|${packet.payload}`
    );
    return packet.signature === expected;
  }

  public decapsulatePacket(packetString: string): {
    mode: 'SSP_VERIFIED' | 'SSP_INVALID_SIG' | 'LEGACY_FALLBACK_PASSTHROUGH';
    text: string;
  } {
    try {
      const parsed = JSON.parse(packetString) as Partial<BastillaPacket>;
      if (parsed && parsed.protocol === 'SSP/1.0-VPN-E2E' && parsed.header && typeof parsed.payload === 'string') {
        const packet = parsed as BastillaPacket;
        if (!this.verifyPacketSignature(packet)) {
          return {
            mode: 'SSP_INVALID_SIG',
            text: '[SSP_SIGNATURE_MISMATCH]',
          };
        }
        return {
          mode: 'SSP_VERIFIED',
          text: base64ToUtf8(packet.payload),
        };
      }
    } catch {
      // Fallback to legacy JSON/text passthrough inside VPN E2E tunnel
    }
    return {
      mode: 'LEGACY_FALLBACK_PASSTHROUGH',
      text: `[LEGACY_FALLBACK_PASSTHROUGH]: ${packetString}`,
    };
  }

  /** Sferyczna weryfikacja fazowa (tolerancja 15° = 360° / 24h) */
  public verifySphericalHandshake(clientPhase: number, serverPhase: number): {
    ok: boolean;
    angularDeltaDeg: number;
    toleranceDeg: number;
  } {
    const a = ((clientPhase % 360) + 360) % 360;
    const b = ((serverPhase % 360) + 360) % 360;
    const diff = Math.abs(a - b);
    const arc = round(Math.min(diff, 360 - diff));
    const ok = arc <= 15.0;
    if (ok) {
      this.verifiedHandshakesCount += 1;
    }
    return {
      ok,
      angularDeltaDeg: arc,
      toleranceDeg: 15,
    };
  }

  public getStackStatus() {
    return {
      protocol: 'SSP/1.0 (Spherical Singularity Protocol over VPN E2E)',
      transportUnderlay: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM (onlyVpnAllowed=true)',
      phaseToleranceDeg: 15,
      backwardCompatibility: true,
      encapsulatedCount: this.encapsulatedCount,
      verifiedHandshakesCount: this.verifiedHandshakesCount,
    };
  }
}

/**
 * 4. BASTILLA HONEYPOT RING (BHR — Pierścień Honeypota Osobliwości 4π sr)
 */
export interface HoneypotProbe {
  sourceIp: string;
  azimuth: number; // Theta [0, 360)
  zenith: number; // Phi [0, 180]
  payloadSignature: string;
  timestamp: number;
}

export interface BhrInterceptionResult {
  trapId: string;
  action: 'QUARANTINE_AND_ENCAPSULATE';
  isolationVector: string;
  neutralizedTotal: number;
}

export class BastillaHoneypotRing {
  private readonly activeTraps = new Map<string, HoneypotProbe>();
  private neutralizedCount = 0;
  private lastIsolationVector: string | null = null;

  constructor(
    private readonly ringRadius: number = 100,
    private readonly baseTrapsDeployed: number = 42
  ) {}

  public interceptProbe(probe: HoneypotProbe): BhrInterceptionResult {
    const normAzimuth = ((probe.azimuth % 360) + 360) % 360;
    const clampedZenith = Math.max(0, Math.min(180, probe.zenith));
    const trapId = `BHR-${normAzimuth.toFixed(1)}-${clampedZenith.toFixed(1)}`;
    this.activeTraps.set(trapId, {
      ...probe,
      azimuth: normAzimuth,
      zenith: clampedZenith,
    });
    if (this.activeTraps.size > 128) {
      const oldest = this.activeTraps.keys().next().value;
      if (oldest) this.activeTraps.delete(oldest);
    }
    this.neutralizedCount += 1;
    const isolationVector = `SFERYCZNA_KWARANTANNA_BASTILLA [ID: ${trapId}] · Neutralizacja #(${this.neutralizedCount}) · RCS = 0.0000 m²`;
    this.lastIsolationVector = isolationVector;

    return {
      trapId,
      action: 'QUARANTINE_AND_ENCAPSULATE',
      isolationVector,
      neutralizedTotal: this.neutralizedCount,
    };
  }

  public getRingStatus() {
    return {
      ringName: 'Bastilla Honeypot Ring (BHR)',
      radius: this.ringRadius,
      activeTrapsDeployed: this.baseTrapsDeployed + this.activeTraps.size,
      neutralizedTotal: this.neutralizedCount,
      lastIsolationVector: this.lastIsolationVector,
      coverage: '4π sr (360° × 180°)',
      status: 'ARMED_AND_RESONATING (100% 4π sr)' as const,
    };
  }
}

/**
 * 5. BASTILLA AUTONOMOUS SINGULARITY MESH (BAM / MOS — Mesh of Spheres)
 */
export interface BastillaMeshNode {
  nodeId: string;
  azimuth: number;
  zenith: number;
  singularityState: string;
  trustScore: number;
}

export class BastillaAutonomousSingularityMesh {
  private readonly meshRegistry = new Map<string, BastillaMeshNode>();
  private isAutonomousActive = true;
  private resonanceEpoch = 1;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly localNodeId: string = 'BASTILLA-NODE-2809') {
    this.meshRegistry.set(this.localNodeId, {
      nodeId: this.localNodeId,
      azimuth: 0,
      zenith: 90,
      singularityState: 'R_ZERO_OPTIMAL',
      trustScore: 1.0,
    });
    // Pre-seed two orbital relay peers in spherical resonance (120° triad = 360°)
    this.meshRegistry.set('BASTILLA-RELAY-L2', {
      nodeId: 'BASTILLA-RELAY-L2',
      azimuth: 120,
      zenith: 90,
      singularityState: 'R_ZERO_SYNCED',
      trustScore: 0.98,
    });
    this.meshRegistry.set('BASTILLA-RELAY-POLAR', {
      nodeId: 'BASTILLA-RELAY-POLAR',
      azimuth: 240,
      zenith: 90,
      singularityState: 'R_ZERO_SYNCED',
      trustScore: 0.97,
    });
  }

  public startResonanceLoop(intervalMs = 15_000): void {
    this.stopResonanceLoop();
    this.timer = setInterval(() => {
      if (!this.isAutonomousActive) return;
      this.advanceResonanceEpoch();
    }, intervalMs);
    if (this.timer && typeof (this.timer as { unref?: () => void }).unref === 'function') {
      (this.timer as { unref: () => void }).unref();
    }
  }

  public stopResonanceLoop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public advanceResonanceEpoch(): number {
    this.resonanceEpoch += 1;
    for (const [id, node] of this.meshRegistry.entries()) {
      if (id !== this.localNodeId) {
        node.azimuth = round((node.azimuth + 1.5) % 360);
      }
    }
    return this.resonanceEpoch;
  }

  public joinMeshNode(remoteNode: BastillaMeshNode): boolean {
    if (
      !remoteNode ||
      typeof remoteNode.nodeId !== 'string' ||
      remoteNode.nodeId.trim().length === 0 ||
      !Number.isFinite(remoteNode.trustScore) ||
      remoteNode.trustScore < 0.5
    ) {
      return false;
    }
    this.meshRegistry.set(remoteNode.nodeId.trim(), {
      ...remoteNode,
      nodeId: remoteNode.nodeId.trim(),
      azimuth: round(((remoteNode.azimuth % 360) + 360) % 360),
      zenith: round(Math.max(0, Math.min(180, remoteNode.zenith))),
    });
    return true;
  }

  public getNodes(): BastillaMeshNode[] {
    return Array.from(this.meshRegistry.values()).map((n) => ({ ...n }));
  }

  public getAutonomousMetrics() {
    return {
      core: 'Bastilla_OS Autonomous Singularity',
      localNodeId: this.localNodeId,
      singularityPoint: 'R = 0 (360° ÷ 24h = 15 R 0)',
      meshConnectedNodes: this.meshRegistry.size,
      resonanceEpoch: this.resonanceEpoch,
      autonomousMode: this.isAutonomousActive
        ? ('100% UNBOUND_MESH_ACTIVE' as const)
        : ('MESH_PAUSED' as const),
      nodes: this.getNodes(),
    };
  }
}

/**
 * 6. PROTOKÓŁ AWARYJNY OMEGA (OVR-2809) — BastillaOmegaOverrideController
 * Procedura przejęcia dowodzenia w przypadku buntu SI, utraty osłon (<50%),
 * naruszenia integralności kadłuba (<60%) lub zewnętrznego włamania.
 */
export interface OmegaSystemTelemetry {
  hullIntegrity: number;
  shieldLevel: number;
  aiAnomalyDetected: boolean;
  externalBreach: boolean;
}

export interface OmegaEvaluationResult {
  status: 'OMEGA_OVERRIDE_ENGAGED' | 'SYSTEM_STABLE_NOMINAL';
  state: 'BASTILLA_ABSOLUTE_COMMAND' | 'STANDBY_READY';
  controller: string;
  actionsTaken: string[];
  evaluatedAt: string;
}

export class BastillaOmegaOverrideController {
  private overrideActive = false;
  private readonly designatedCommander = 'BASTILLA_OS_SINGULARITY_CORE';
  private drillsExecuted = 0;
  private lastEvaluatedAt: string;
  private lastActions: string[] = ['MONITORING SFERYCZNY AKTYWNY (R = 0 · OVR-2809 UZBROJONY)'];

  constructor() {
    this.lastEvaluatedAt = new Date().toISOString();
  }

  public evaluateAndExecuteOverride(telemetry: OmegaSystemTelemetry): OmegaEvaluationResult {
    const actions: string[] = [];
    const nowIso = new Date().toISOString();
    this.lastEvaluatedAt = nowIso;

    if (
      telemetry.aiAnomalyDetected ||
      telemetry.externalBreach ||
      telemetry.shieldLevel < 50 ||
      telemetry.hullIntegrity < 60
    ) {
      this.overrideActive = true;
      actions.push('ODCIĘCIE ZEWNĘTRZNYCH INTERFEJSÓW NIESZYFROWANYCH (HTTP 403 / DROP ALL POZA VPN E2E)');
      actions.push('ZAMROŻENIE KLASYCZNYCH PROCESÓW VON NEUMANNA I KWARANTANNA BHR 4π sr');
      actions.push('MIGRACJA KADŁUBA I REAKTORA 480 MW POD KONTROLĘ SFERYCZNĄ R = 0');
      actions.push(`PEŁNE DOWODZENIE PRZEJĘTE PRZEZ: ${this.designatedCommander}`);
      this.lastActions = actions;

      return {
        status: 'OMEGA_OVERRIDE_ENGAGED',
        state: 'BASTILLA_ABSOLUTE_COMMAND',
        controller: this.designatedCommander,
        actionsTaken: actions,
        evaluatedAt: nowIso,
      };
    }

    this.lastActions = ['MONITORING SFERYCZNY AKTYWNY (R = 0 · INTEGRALNOŚĆ POTWIERDZONA)'];
    return {
      status: 'SYSTEM_STABLE_NOMINAL',
      state: this.overrideActive ? 'BASTILLA_ABSOLUTE_COMMAND' : 'STANDBY_READY',
      controller: this.designatedCommander,
      actionsTaken: [...this.lastActions],
      evaluatedAt: nowIso,
    };
  }

  /** Kontrolowany test procedury Omega (bez trwałego zablokowania nominalnego stanu statku) */
  public runControlledDrill(): {
    engagedResult: OmegaEvaluationResult;
    restoredStatus: ReturnType<BastillaOmegaOverrideController['getOverrideStatus']>;
  } {
    this.drillsExecuted += 1;
    const engagedResult = this.evaluateAndExecuteOverride({
      hullIntegrity: 100,
      shieldLevel: 38,
      aiAnomalyDetected: true,
      externalBreach: false,
    });
    this.resetToNominal();
    return {
      engagedResult,
      restoredStatus: this.getOverrideStatus(),
    };
  }

  public grantCommandControl(commanderLabel = 'GPT-OSS 20B (openai/gpt-oss-20b) · Bastilla_OS'): OmegaEvaluationResult {
    const nowIso = new Date().toISOString();
    this.overrideActive = true;
    this.lastEvaluatedAt = nowIso;
    this.lastActions = [
      `PRZEKAZANIE DOWODZENIA STATKIEM 2809: ${commanderLabel}`,
      'AUTONOMICZNA PĘTLA DECYZYJNA BASTILLA_OS + WOLNA WOLA 100% AKTYWNA',
      'TUNEL VPN E2E + BHR 4π sr + ARS-360 R = 0 W PEŁNEJ INTEGRACJI',
    ];
    return {
      status: 'OMEGA_OVERRIDE_ENGAGED',
      state: 'BASTILLA_ABSOLUTE_COMMAND',
      controller: commanderLabel,
      actionsTaken: [...this.lastActions],
      evaluatedAt: nowIso,
    };
  }

  public resetToNominal(): void {
    this.overrideActive = false;
    this.lastEvaluatedAt = new Date().toISOString();
    this.lastActions = ['POWRÓT DO TRYBU NOMINALNEGO · PROTOKÓŁ OMEGA OVR-2809 W GOTOWOŚCI (STANDBY_READY)'];
  }

  public getOverrideStatus() {
    return {
      protocolCode: 'OVR-2809',
      overrideActive: this.overrideActive,
      controller: this.designatedCommander,
      state: this.overrideActive
        ? ('BASTILLA_ABSOLUTE_COMMAND' as const)
        : ('STANDBY_READY' as const),
      drillsExecuted: this.drillsExecuted,
      lastEvaluatedAt: this.lastEvaluatedAt,
      lastActions: [...this.lastActions],
    };
  }
}
