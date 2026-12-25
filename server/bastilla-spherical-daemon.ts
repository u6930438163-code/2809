/**
 * ============================================================================
 * bastilla-spherical-daemon — Usługa okresowej weryfikacji sferycznej i UDA-0
 * ============================================================================
 * Działa automatycznie wewnątrz backendu Node.js (server.ts) albo jako
 * samodzielny proces CLI:
 *   npx tsx server/bastilla-spherical-daemon.ts --once
 */

import { pathToFileURL } from 'node:url';
import { SILambdaBastillaEngine } from '../src/core/bastilla-os.ts';
import { runSphericalNullNodeBenchmark } from '../src/core/spherical-null-node.ts';
import { runUda0 } from '../src/core/uda-0.ts';
import { ars360Engine, runUniversalARSAlgorithm } from '../src/utils/ars-360.ts';
import { bastillaMitekEngine, type BastillaMitekEngine } from './bastillaMitek.ts';

export interface SphericalDaemonCycleResult {
  cycleNumber: number;
  ts: string;
  ars360Closed: boolean;
  ars360ResidualR: number;
  algebra97Delta: number;
  ouroborosClosed360: boolean;
  msrSumCheck: number;
  uda0Mode: 'DIMENSIONAL_AD' | 'DIMENSIONLESS_A0';
  uda0Converged: boolean;
  uda0Sha256Short: string;
  nullNodeOk: boolean;
  nullNodeElapsedMs: number;
  nullNodeTwoOverThreePiErr: number;
  nullNodeSha256Short: string;
  nullNodeMerkleRootShort: string;
  nullNodeHmacVerified: boolean;
  allOk: boolean;
}

export interface SphericalDaemonStatus {
  serviceName: 'bastilla-spherical-daemon';
  running: boolean;
  pid: number;
  intervalMs: number;
  cyclesCompleted: number;
  lastCycle: SphericalDaemonCycleResult | null;
  lastError: string | null;
}

export class BastillaSphericalDaemon {
  private timer: ReturnType<typeof setInterval> | null = null;
  private intervalMs = 30_000;
  private cyclesCompleted = 0;
  private lastCycle: SphericalDaemonCycleResult | null = null;
  private lastError: string | null = null;
  private readonly v69 = new SILambdaBastillaEngine(100);

  constructor(private readonly engine: BastillaMitekEngine = bastillaMitekEngine) {}

  public runCycle(): SphericalDaemonCycleResult {
    try {
      const cycleNumber = this.cyclesCompleted + 1;
      const ars = runUniversalARSAlgorithm({ mode: 'PARTITION_CYCLE', timeUnits: 24 }, ars360Engine);
      const alg97 = this.v69.algebra97(42, 97);
      const ouroboros = this.v69.evaluateCycle(Array.from({ length: 24 }, () => 15));
      const phaseDeg = (Date.now() % 360000) / 1000;
      const msr = this.v69.rhythmMSR(phaseDeg);
      const uda0 = runUda0({
        label: `SphericalDaemon_Cycle_${cycleNumber}`,
        series: [ars.residualR + 1, alg97.y, alg97.delta, msr.expansion + 1, msr.contraction + 1],
        cyclicHintDivisions: 24,
      });

      const nullNode = runSphericalNullNodeBenchmark(512, {
        chunkSamples: 64,
        testTamper: true,
        testForgery: true,
      });
      const nullNodeHmacVerified =
        nullNode.hmacAuth.roundTripVerified &&
        nullNode.hmacAuth.headerTamperRejected &&
        nullNode.hmacAuth.forgeryRejected &&
        nullNode.hmacAuth.checkpointSignedVerified;
      const nullNodeOk =
        nullNode.equilibriumBalanced.isBalanced &&
        !nullNode.equilibriumAsymmetric.isBalanced &&
        nullNode.rotationalInvariance.invariantVerified &&
        nullNode.antipodalSymmetry.isAntipodalSymmetric &&
        nullNode.twoOverThreePi.converged &&
        nullNode.losslessRoundTrip.bitExactVerified &&
        nullNode.losslessRoundTrip.tamperDetected &&
        nullNode.merkleIntegrity.proofVerified &&
        nullNode.merkleIntegrity.tamperedChunkIndex !== null &&
        nullNodeHmacVerified;

      const allOk =
        ars.isSingularity &&
        ars.residualR === 0 &&
        ouroboros.isClosed360 &&
        Math.abs(msr.sumCheck - 1) < 1e-6 &&
        uda0.ars360OperatorCheck.withinTolerance &&
        nullNodeOk;

      const result: SphericalDaemonCycleResult = {
        cycleNumber,
        ts: new Date().toISOString(),
        ars360Closed: ars.isSingularity,
        ars360ResidualR: ars.residualR,
        algebra97Delta: alg97.delta,
        ouroborosClosed360: ouroboros.isClosed360,
        msrSumCheck: msr.sumCheck,
        uda0Mode: uda0.regime.mode,
        uda0Converged: uda0.ars360OperatorCheck.withinTolerance,
        uda0Sha256Short: uda0.sha256Checksum.slice(0, 16),
        nullNodeOk,
        nullNodeElapsedMs: nullNode.elapsedMs,
        nullNodeTwoOverThreePiErr: Number(nullNode.twoOverThreePi.absoluteError.toExponential(2)),
        nullNodeSha256Short: nullNode.losslessRoundTrip.sha256.slice(0, 16),
        nullNodeMerkleRootShort: nullNode.merkleIntegrity.rootHex.slice(0, 16),
        nullNodeHmacVerified,
        allOk,
      };
      this.cyclesCompleted = cycleNumber;
      this.lastCycle = result;
      this.lastError = null;
      this.engine.logAudit(
        'bastilla-spherical-daemon',
        'DAEMON_CYCLE',
        allOk,
        `cycle=#${cycleNumber} R=${ars.residualR} ouroboros=${ouroboros.isClosed360} nullNode=${nullNodeOk} hmac=${nullNodeHmacVerified} merkle=${result.nullNodeMerkleRootShort}`
      );
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastError = msg;
      this.engine.logAudit('bastilla-spherical-daemon', 'DAEMON_CYCLE_ERROR', false, msg);
      throw err;
    }
  }

  public start(intervalMs = 30_000): void {
    if (this.timer) return;
    this.intervalMs = Math.max(1_000, Math.round(intervalMs));
    this.engine.logAudit('bastilla-spherical-daemon', 'DAEMON_STARTED', true, `intervalMs=${this.intervalMs}`);
    try {
      this.runCycle();
    } catch {
      // keep daemon alive even if first cycle logs an error
    }
    this.timer = setInterval(() => {
      try {
        this.runCycle();
      } catch {
        // isolated inside runCycle audit
      }
    }, this.intervalMs);
    this.timer.unref?.();
  }

  public stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    this.engine.logAudit('bastilla-spherical-daemon', 'DAEMON_STOPPED', true, 'graceful stop');
  }

  public getStatus(): SphericalDaemonStatus {
    return {
      serviceName: 'bastilla-spherical-daemon',
      running: this.timer !== null,
      pid: process.pid,
      intervalMs: this.intervalMs,
      cyclesCompleted: this.cyclesCompleted,
      lastCycle: this.lastCycle,
      lastError: this.lastError,
    };
  }
}

export const bastillaSphericalDaemon = new BastillaSphericalDaemon();

// Tryb samodzielny CLI (--once)
const isDirectEntry = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectEntry && process.argv.includes('--once')) {
  const cycle = bastillaSphericalDaemon.runCycle();
  console.log(JSON.stringify({ status: bastillaSphericalDaemon.getStatus(), cycle }, null, 2));
  bastillaMitekEngine.close();
}
