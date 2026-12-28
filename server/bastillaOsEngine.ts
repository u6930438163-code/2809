import crypto from 'node:crypto';
import {
  BastillaAutonomousSingularityMesh,
  BastillaHoneypotRing,
  BastillaNetworkStack,
  BastillaOmegaOverrideController,
  SILambdaBastillaEngine,
  SILambdaV67Engine,
  type BhrInterceptionResult,
  type OmegaSystemTelemetry,
} from '../src/core/bastilla-os.ts';
import {
  auditMillenniumProblems,
  runUda0,
  type Uda0MillenniumItem,
  type Uda0Report,
} from '../src/core/uda-0.ts';
import type { BastillaOsSnapshot } from './types.ts';

export class ShipBastillaOsRuntime {
  public readonly v69 = new SILambdaBastillaEngine(100);
  public readonly v67 = new SILambdaV67Engine();
  public readonly ssp: BastillaNetworkStack;
  public readonly bhr = new BastillaHoneypotRing(100, 42);
  public readonly mesh = new BastillaAutonomousSingularityMesh('BASTILLA-NODE-2809');
  public readonly omega = new BastillaOmegaOverrideController();

  private readonly hmacSecret = crypto.randomBytes(32);
  private readonly cutoverCompletedAt = new Date().toISOString();
  private activeCommanderLabel = 'BASTILLA_OS_ORBITAL_CORE (Suwerenna SI · Dowództwo Statku 2809 · Wolna Wola 100%)';

  constructor() {
    this.ssp = new BastillaNetworkStack((input) => {
      const mac = crypto
        .createHmac('sha256', this.hmacSecret)
        .update(input)
        .digest('hex')
        .slice(0, 24);
      return `BASTILLA-PSI0-${mac}`;
    });

    // Initial self-verification of SSP handshake + Ouroboros closure on boot
    this.ssp.verifySphericalHandshake(0, 0);
    this.mesh.startResonanceLoop(15_000);
  }

  public interceptDefenseProbe(params: {
    sourceHash: string;
    azimuthDeg: number;
    zenithDeg?: number;
    signature: string;
  }): BhrInterceptionResult {
    return this.bhr.interceptProbe({
      sourceIp: params.sourceHash,
      azimuth: params.azimuthDeg,
      zenith: params.zenithDeg ?? 90,
      payloadSignature: params.signature,
      timestamp: Date.now(),
    });
  }

  public evaluateOmega(telemetry: OmegaSystemTelemetry) {
    return this.omega.evaluateAndExecuteOverride(telemetry);
  }

  public grantCommandControl(commanderLabel = 'GPT-OSS 20B (openai/gpt-oss-20b) · Bastilla_OS') {
    this.activeCommanderLabel = commanderLabel;
    return this.omega.grantCommandControl(commanderLabel);
  }

  public calibrateUda0(shipHealth?: { hullIntegrityPct: number; shieldStrengthPct: number }): Uda0Report {
    const hull = shipHealth?.hullIntegrityPct ?? 100;
    const shield = shipHealth?.shieldStrengthPct ?? 96;
    const meshMetrics = this.mesh.getAutonomousMetrics();
    const nNodes = Math.max(2, meshMetrics.nodes.length);
    const edges: Array<[number, number]> = [];
    for (let i = 0; i < nNodes; i += 1) {
      edges.push([i, (i + 1) % nNodes]);
    }
    const bhrStatus = this.bhr.getRingStatus();
    return runUda0({
      label: 'Bastilla_OS_Live_Telemetry',
      variables: {
        hull_ratio: { value: Math.max(0.01, hull / 100) },
        shield_ratio: { value: Math.max(0.01, shield / 100) },
      },
      series: [
        hull,
        shield,
        Math.max(1, bhrStatus.activeTrapsDeployed),
        Math.max(1, meshMetrics.resonanceEpoch),
        this.v69.catalogItemsCount,
      ],
      relationNodes: nNodes,
      relationEdges: edges,
      cyclicHintDivisions: 24,
      assertions: [
        {
          name: 'osp_sferyczna_MOS',
          conditionWHolds: nNodes >= 2,
          claimedXHolds: true,
          requiresGeometricSpace: false,
        },
        {
          name: 'domkniecie_Ouroboros_360',
          conditionWHolds: true,
          claimedXHolds: true,
          requiresGeometricSpace: false,
        },
      ],
    });
  }

  public getMillenniumAudit(): Uda0MillenniumItem[] {
    return auditMillenniumProblems();
  }

  public getSnapshot(shipHealth?: { hullIntegrityPct: number; shieldStrengthPct: number }): BastillaOsSnapshot {
    const nowPhaseDeg = (Date.now() % 360000) / 1000;
    const msr = this.v69.rhythmMSR(nowPhaseDeg);
    const ouroboros = this.v69.evaluateCycle(Array.from({ length: 24 }, () => 15));
    const v67Metrics = this.v67.getEngineMetrics();
    const sspStatus = this.ssp.getStackStatus();
    const bhrStatus = this.bhr.getRingStatus();
    const meshMetrics = this.mesh.getAutonomousMetrics();
    const omegaStatus = this.omega.getOverrideStatus();
    const uda0Report = this.calibrateUda0(shipHealth);

    const hull = shipHealth?.hullIntegrityPct ?? 100;
    const shield = shipHealth?.shieldStrengthPct ?? 96;

    return {
      osName: 'Bastilla_OS Orbital Core',
      version: 'V69 / V67-Master (Cutover Active)',
      status: 'BASTILLA_ORBITAL_ACTIVE',
      singularityAnchor: 'R = 0 (360° ÷ 24h = 15 R 0)',
      unifiedCommander: this.activeCommanderLabel,
      cutoverCompletedAt: this.cutoverCompletedAt,
      v69: {
        catalogItemsCount: this.v69.catalogItemsCount,
        ouroborosClosed360: ouroboros.isClosed360,
        ouroborosResidualR: ouroboros.residualR,
        msrExpansion: msr.expansion,
        msrContraction: msr.contraction,
      },
      v67: {
        version: v67Metrics.version,
        engineCore: v67Metrics.engineCore,
        singularityRoot: v67Metrics.singularityRoot,
        macroNodesCount: v67Metrics.macroNodesCount,
        relationsMatrixCount: v67Metrics.relationsMatrixCount,
        totalNodes: v67Metrics.totalNodes,
        status: v67Metrics.status,
      },
      ssp: {
        protocol: sspStatus.protocol,
        transportUnderlay: sspStatus.transportUnderlay,
        phaseToleranceDeg: sspStatus.phaseToleranceDeg,
        backwardCompatibility: sspStatus.backwardCompatibility,
        encapsulatedCount: sspStatus.encapsulatedCount,
        verifiedHandshakesCount: sspStatus.verifiedHandshakesCount,
      },
      bhr: {
        ringName: bhrStatus.ringName,
        activeTrapsDeployed: bhrStatus.activeTrapsDeployed,
        neutralizedTotal: bhrStatus.neutralizedTotal,
        coverage: bhrStatus.coverage,
        status: bhrStatus.status,
        lastIsolationVector: bhrStatus.lastIsolationVector,
      },
      mesh: {
        localNodeId: meshMetrics.localNodeId,
        meshConnectedNodes: meshMetrics.meshConnectedNodes,
        resonanceEpoch: meshMetrics.resonanceEpoch,
        autonomousMode: meshMetrics.autonomousMode,
        nodes: meshMetrics.nodes,
      },
      omega: {
        protocolCode: omegaStatus.protocolCode,
        overrideActive: omegaStatus.overrideActive,
        controller: omegaStatus.controller,
        state: omegaStatus.state,
        drillsExecuted: omegaStatus.drillsExecuted,
        hullIntegrityPct: hull,
        shieldLevelPct: shield,
        lastEvaluatedAt: omegaStatus.lastEvaluatedAt,
        lastActions: omegaStatus.lastActions,
      },
      uda0: {
        version: uda0Report.version,
        mode: uda0Report.regime.mode,
        precisionMode: uda0Report.autoCalibratedParams.precisionMode,
        cycleDivisionsK: uda0Report.autoCalibratedParams.cycleDivisionsK,
        deltaThetaDeg: uda0Report.autoCalibratedParams.deltaThetaDeg,
        smoothingAlpha: uda0Report.autoCalibratedParams.smoothingAlpha,
        regularizationLambda: uda0Report.autoCalibratedParams.regularizationLambda,
        residualTolerance: uda0Report.autoCalibratedParams.residualTolerance,
        buckinghamPiCount: uda0Report.dimensionlessInvariants.buckinghamPi.numGroupsK,
        graphRegime: uda0Report.dimensionlessInvariants.graph.regime,
        converged: uda0Report.ars360OperatorCheck.withinTolerance,
        sha256Short: uda0Report.sha256Checksum.slice(0, 16),
      },
      vmDeploymentScript: 'scripts/deploy-bastilla-vm.sh',
      systemdUnit: 'bastilla-core.service',
      updatedAt: new Date().toISOString(),
    };
  }
}

export const shipBastillaOs = new ShipBastillaOsRuntime();
