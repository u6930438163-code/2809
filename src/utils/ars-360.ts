/**
 * ============================================================================
 * SILNIK UNIWERSALNY ARS-360 I ALGORYTM UNIWERSALNY
 * Algebra Relacyjna Sferyczna (ARS) — jedna operacja R na sferze 360°
 * Równanie czasoprzestrzenne: 360 ÷ 24 = 15 R 0 (Punkt Osobliwości: R = 0)
 * + Sferyczny Moduł Obrony Honeypot (neutralizacja intruzów przez geometrię)
 * ============================================================================
 */

export const SPHERE_FULL_CIRCLE_DEG = 360;
export const DEFAULT_DAY_HOURS = 24;
export const DEFAULT_NODES_PER_CYCLE = 15; // 360° ÷ 24 h = 15 węzłów z R = 0
const EPSILON = 1e-9;

export type TemporalLayer =
  | 'PAST'
  | 'PRESENT'
  | 'FUTURE'
  | 'SUPERPOSITION'
  | 'SINGULARITY';

export interface SpherePoint<TState = unknown> {
  id: string;
  theta: number; // [0, 360)
  temporalLayer: TemporalLayer;
  state: TState;
}

export interface RelationResult<TState = unknown> {
  resultC: SpherePoint<TState>;
  angularDistanceDeg: number;
  closureDeg: number;
  temporalSuperposition: TemporalLayer[];
  residualR: number;
  isSingularity: boolean;
}

export interface AxiomsVerificationReport {
  reflexivityValid: boolean;
  commutativityValid: boolean;
  closure360Valid: boolean;
  allAxiomsPassed: boolean;
}

export interface CyclePartitionResult {
  totalSpaceDeg: number;
  timeUnits: number;
  nodesPerUnitDeg: number;
  nodes: SpherePoint<{ nodeIndex: number; spanDeg: number }>[];
  sumDeg: number;
  residualR: number;
  isSingularity: boolean;
}

export interface SphericalThreatEvaluation {
  probeId: string;
  probeThetaDeg: number;
  authorizedPhaseDeg: number;
  angularDeviationDeg: number;
  residualR: number;
  counterPhaseDeg: number;
  neutralizedByGeometry: boolean;
  verdict: 'AUTHORIZED_SINGULARITY_R0' | 'INTRUSION_DEVIATION_QUARANTINE';
}

export function normalizeAngle360(deg: number): number {
  if (!Number.isFinite(deg)) {
    throw new Error('Kąt na sferze 360° musi być skończoną liczbą.');
  }
  const mod = ((deg % SPHERE_FULL_CIRCLE_DEG) + SPHERE_FULL_CIRCLE_DEG) % SPHERE_FULL_CIRCLE_DEG;
  if (Math.abs(mod) < EPSILON || Math.abs(mod - SPHERE_FULL_CIRCLE_DEG) < EPSILON) {
    return 0;
  }
  return Number(mod.toFixed(9));
}

export function isZeroResidual(value: number): boolean {
  return Math.abs(value) < EPSILON;
}

export function sphereAngularDistance(thetaA: number, thetaB: number): number {
  const a = normalizeAngle360(thetaA);
  const b = normalizeAngle360(thetaB);
  const diff = Math.abs(a - b);
  const arc = Math.min(diff, SPHERE_FULL_CIRCLE_DEG - diff);
  return isZeroResidual(arc) ? 0 : Number(arc.toFixed(9));
}

export function superposeAngles(thetaA: number, thetaB: number): number {
  const a = normalizeAngle360(thetaA);
  const b = normalizeAngle360(thetaB);
  const radA = (a * Math.PI) / 180;
  const radB = (b * Math.PI) / 180;
  const x = Math.cos(radA) + Math.cos(radB);
  const y = Math.sin(radA) + Math.sin(radB);

  if (x * x + y * y < EPSILON) {
    return normalizeAngle360(Math.min(a, b) + 90);
  }
  const midDeg = (Math.atan2(y, x) * 180) / Math.PI;
  return normalizeAngle360(midDeg);
}

/**
 * Deterministyczne mapowanie dowolnego podpisu sondy/pakietu na kąt θ ∈ (0°, 360°)
 * dla sferycznej obrony Honeypot. Zawsze niezerowe dla nieautoryzowanych ścieżek pułapek.
 */
export function mapProbeSignatureToSphereDeg(signature: string): number {
  let hash = 2166136261;
  for (let i = 0; i < signature.length; i += 1) {
    hash ^= signature.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  // Map to [1.0°, 359.0°] so unauthorized probes never accidentally collide with authorized phase 0°
  const normalized = 1 + ((hash % 35800) / 100);
  return Number(normalized.toFixed(2));
}

export class ARS360UniversalEngine {
  // Bounded 0D memory: only pure geometry, never mutable point state.
  private readonly zeroStepGeometry = new Map<string, { angularDistanceDeg: number; closureDeg: number; mergedTheta: number }>();
  private zeroStepHits = 0;
  private zeroStepMisses = 0;

  public zeroStepStats() {
    return { hits: this.zeroStepHits, misses: this.zeroStepMisses, entries: this.zeroStepGeometry.size };
  }

  public createPoint<TState>(
    id: string,
    thetaDeg: number,
    state: TState,
    temporalLayer: TemporalLayer = 'PRESENT'
  ): SpherePoint<TState> {
    return {
      id,
      theta: normalizeAngle360(thetaDeg),
      temporalLayer,
      state,
    };
  }

  /**
   * Jedyna operacja bazowa ARS: Operator Sferyczno-Relacyjny R (A R B = C).
   */
  public R<TA, TB>(
    a: SpherePoint<TA>,
    b: SpherePoint<TB>
  ): RelationResult<{ members: [TA, TB] | [TB, TA] }> {
    const key = `${a.theta}|${b.theta}`;
    let geometry = this.zeroStepGeometry.get(key);
    if (geometry) {
      this.zeroStepHits++;
      this.zeroStepGeometry.delete(key);
      this.zeroStepGeometry.set(key, geometry);
    } else {
      this.zeroStepMisses++;
      const angularDistanceDeg = sphereAngularDistance(a.theta, b.theta);
      geometry = {
        angularDistanceDeg,
        closureDeg: Number((SPHERE_FULL_CIRCLE_DEG - angularDistanceDeg).toFixed(9)),
        mergedTheta: superposeAngles(a.theta, b.theta),
      };
      if (this.zeroStepGeometry.size >= 4096) {
        const oldest = this.zeroStepGeometry.keys().next();
        if (!oldest.done) this.zeroStepGeometry.delete(oldest.value);
      }
      this.zeroStepGeometry.set(key, geometry);
    }
    const { angularDistanceDeg, closureDeg, mergedTheta } = geometry;
    const temporalSuperposition = Array.from(
      new Set<TemporalLayer>([a.temporalLayer, b.temporalLayer])
    ).sort();

    const residualR = isZeroResidual(angularDistanceDeg) ? 0 : angularDistanceDeg;
    const isSingularity = residualR === 0;
    const orderedPair = a.id <= b.id ? ([a, b] as const) : ([b, a] as const);

    const resultC: SpherePoint<{ members: [TA, TB] | [TB, TA] }> = {
      id: `(${orderedPair[0].id} R ${orderedPair[1].id})`,
      theta: mergedTheta,
      temporalLayer: isSingularity ? 'SINGULARITY' : 'SUPERPOSITION',
      state: {
        members: [orderedPair[0].state, orderedPair[1].state] as [TA, TB] | [TB, TA],
      },
    };

    return {
      resultC,
      angularDistanceDeg,
      closureDeg,
      temporalSuperposition,
      residualR,
      isSingularity,
    };
  }

  public evaluateClosedCycle(arcStepsDeg: number[]): {
    sumDeg: number;
    residualR: number;
    isClosed360: boolean;
  } {
    const rawSum = arcStepsDeg.reduce((acc, step) => acc + Math.abs(step), 0);
    const sumDeg = Number(rawSum.toFixed(9));
    const mod360 = normalizeAngle360(sumDeg);
    const isClosed360 = sumDeg > EPSILON && isZeroResidual(mod360);
    const residualR = isClosed360
      ? 0
      : Number(Math.min(mod360, SPHERE_FULL_CIRCLE_DEG - mod360).toFixed(9));

    return { sumDeg, residualR, isClosed360 };
  }

  public partitionCycle(timeUnits: number = DEFAULT_DAY_HOURS): CyclePartitionResult {
    if (!Number.isFinite(timeUnits) || timeUnits <= 0) {
      throw new Error('Liczba jednostek czasu musi być dodatnia.');
    }

    const spanDeg = SPHERE_FULL_CIRCLE_DEG / timeUnits;
    const nodes: SpherePoint<{ nodeIndex: number; spanDeg: number }>[] = [];
    const arcs: number[] = [];

    for (let i = 0; i < timeUnits; i += 1) {
      nodes.push(
        this.createPoint(
          `wezel_${i + 1}`,
          i * spanDeg,
          { nodeIndex: i + 1, spanDeg },
          'SINGULARITY'
        )
      );
      arcs.push(spanDeg);
    }

    const cycleCheck = this.evaluateClosedCycle(arcs);

    return {
      totalSpaceDeg: SPHERE_FULL_CIRCLE_DEG,
      timeUnits,
      nodesPerUnitDeg: Number(spanDeg.toFixed(9)),
      nodes,
      sumDeg: cycleCheck.sumDeg,
      residualR: cycleCheck.residualR,
      isSingularity: cycleCheck.residualR === 0,
    };
  }

  public unifyTimeInSingularity<T>(input: {
    past?: SpherePoint<T>;
    present?: SpherePoint<T>;
    future?: SpherePoint<T>;
  }): {
    knownPoints: SpherePoint<T>[];
    missingLayer: 'PAST' | 'PRESENT' | 'FUTURE' | null;
    computedMissingPoint: SpherePoint<{ derivedByClosure360: true }> | null;
    singularityPoint: SpherePoint<{ unifiedTime: true }>;
    cycleSumDeg: number;
    residualR: number;
    isSingularity: boolean;
  } {
    const knownPoints: SpherePoint<T>[] = [];
    if (input.past) knownPoints.push(input.past);
    if (input.present) knownPoints.push(input.present);
    if (input.future) knownPoints.push(input.future);

    if (knownPoints.length === 0) {
      throw new Error('Podaj co najmniej jeden punkt czasowy (PAST, PRESENT lub FUTURE).');
    }

    const missingLayer: 'PAST' | 'PRESENT' | 'FUTURE' | null = !input.future
      ? 'FUTURE'
      : !input.past
        ? 'PAST'
        : !input.present
          ? 'PRESENT'
          : null;

    const knownArcs: number[] = [];
    for (let i = 0; i < knownPoints.length - 1; i += 1) {
      const rel = this.R(knownPoints[i], knownPoints[i + 1]);
      knownArcs.push(rel.angularDistanceDeg);
    }
    const knownSum = knownArcs.reduce((s, v) => s + v, 0);

    const remainingArcTo360 = normalizeAngle360(SPHERE_FULL_CIRCLE_DEG - knownSum);
    let computedMissingPoint: SpherePoint<{ derivedByClosure360: true }> | null = null;

    if (missingLayer !== null) {
      const anchor = knownPoints[knownPoints.length - 1];
      const missingTheta = normalizeAngle360(anchor.theta + remainingArcTo360);
      computedMissingPoint = this.createPoint(
        `X_${missingLayer}`,
        missingTheta,
        { derivedByClosure360: true as const },
        missingLayer
      );
      knownArcs.push(remainingArcTo360);
    } else if (knownPoints.length >= 2) {
      const closingArc = SPHERE_FULL_CIRCLE_DEG - knownSum;
      knownArcs.push(Math.max(0, closingArc));
    }

    const effectiveArcs = knownArcs.every((a) => isZeroResidual(a))
      ? [SPHERE_FULL_CIRCLE_DEG]
      : knownArcs;
    const closure = this.evaluateClosedCycle(effectiveArcs);

    let foldedAngle = knownPoints[0].theta;
    for (let i = 1; i < knownPoints.length; i += 1) {
      foldedAngle = superposeAngles(foldedAngle, knownPoints[i].theta);
    }
    if (computedMissingPoint) {
      foldedAngle = superposeAngles(foldedAngle, computedMissingPoint.theta);
    }

    const singularityPoint = this.createPoint(
      'PUNKT_OSOBLIWOSCI_R0',
      foldedAngle,
      { unifiedTime: true as const },
      closure.residualR === 0 ? 'SINGULARITY' : 'SUPERPOSITION'
    );

    return {
      knownPoints,
      missingLayer,
      computedMissingPoint,
      singularityPoint,
      cycleSumDeg: closure.sumDeg,
      residualR: closure.residualR,
      isSingularity: closure.residualR === 0,
    };
  }

  public joinSetsByR<TA, TB>(
    setA: SpherePoint<TA>[],
    setB: SpherePoint<TB>[],
    maxResidualDeg = 0
  ): RelationResult<{ members: [TA, TB] | [TB, TA] }>[] {
    const matches: RelationResult<{ members: [TA, TB] | [TB, TA] }>[] = [];
    // Zero-step candidate lookup: circular buckets, preserving original B order.
    // Wide tolerances and small inputs retain the reference scan.
    if (maxResidualDeg === 0 && setA.length > 0 && setB.length >= 32) {
      const width = 1e-6;
      const count = 360000000;
      const bucket = (theta: number) => Math.min(count - 1, Math.floor(normalizeAngle360(theta) / width));
      const index = new Map<number, number[]>();
      for (let j = 0; j < setB.length; j++) {
        const key = bucket(setB[j].theta);
        const entries = index.get(key);
        if (entries) entries.push(j);
        else index.set(key, [j]);
      }
      for (const a of setA) {
        const key = bucket(a.theta);
        const candidates = [
          ...(index.get((key + count - 1) % count) ?? []),
          ...(index.get(key) ?? []),
          ...(index.get((key + 1) % count) ?? []),
        ].sort((x, y) => x - y);
        for (const j of candidates) {
          const b = setB[j];
          const distance = sphereAngularDistance(a.theta, b.theta);
          const residual = isZeroResidual(distance) ? 0 : distance;
          if (residual <= EPSILON) matches.push(this.R(a, b));
        }
      }
      return matches;
    }

    for (const a of setA) {
      for (const b of setB) {
        // Reject non-matching pairs before constructing full relation objects.
        // Use the same distance and residual rules as R to preserve results.
        const distance = sphereAngularDistance(a.theta, b.theta);
        const residual = isZeroResidual(distance) ? 0 : distance;
        if (residual <= maxResidualDeg + EPSILON) {
          matches.push(this.R(a, b));
        }
      }
    }
    return matches;
  }

  public verifyAxioms<TA, TB>(
    a: SpherePoint<TA>,
    b: SpherePoint<TB>,
    cycleArcsDeg: number[]
  ): AxiomsVerificationReport {
    const selfRel = this.R(a, a);
    const reflexivityValid =
      Math.abs(selfRel.closureDeg - SPHERE_FULL_CIRCLE_DEG) < EPSILON &&
      selfRel.residualR === 0;

    const ab = this.R(a, b);
    const ba = this.R(b, a);
    const commutativityValid =
      Math.abs(ab.angularDistanceDeg - ba.angularDistanceDeg) < EPSILON &&
      Math.abs(ab.closureDeg - ba.closureDeg) < EPSILON &&
      Math.abs(ab.residualR - ba.residualR) < EPSILON &&
      Math.abs(ab.resultC.theta - ba.resultC.theta) < EPSILON;

    const cycle = this.evaluateClosedCycle(cycleArcsDeg);
    const closure360Valid = cycle.isClosed360 && cycle.residualR === 0;

    return {
      reflexivityValid,
      commutativityValid,
      closure360Valid,
      allAxiomsPassed: reflexivityValid && commutativityValid && closure360Valid,
    };
  }

  /**
   * Sferyczna obrona Honeypot ARS-360:
   * Prześwietla sondę/skan w punkcie θ operatorem R względem autoryzowanej fazy tunelu (0°).
   * R ≠ 0 oznacza intruza i wyznacza natychmiastową fazę przeciwstawnego echa (θ + 180°).
   */
  public evaluateThreatOnSphere360(params: {
    probeId: string;
    signature: string;
    authorizedPhaseDeg?: number;
    isAuthorized?: boolean;
  }): SphericalThreatEvaluation {
    const authPhase = normalizeAngle360(params.authorizedPhaseDeg ?? 0);
    const probeTheta = params.isAuthorized
      ? authPhase
      : mapProbeSignatureToSphereDeg(`${params.probeId}:${params.signature}`);

    const authPt = this.createPoint('VPN_E2E_AUTH', authPhase, { authorized: true }, 'SINGULARITY');
    const probePt = this.createPoint(params.probeId, probeTheta, { signature: params.signature }, 'PRESENT');
    const rel = this.R(authPt, probePt);

    return {
      probeId: params.probeId,
      probeThetaDeg: probeTheta,
      authorizedPhaseDeg: authPhase,
      angularDeviationDeg: rel.angularDistanceDeg,
      residualR: rel.residualR,
      counterPhaseDeg: normalizeAngle360(probeTheta + 180),
      neutralizedByGeometry: rel.residualR > 0,
      verdict:
        rel.residualR === 0
          ? 'AUTHORIZED_SINGULARITY_R0'
          : 'INTRUSION_DEVIATION_QUARANTINE',
    };
  }
}

export type UniversalProblemRequest =
  | {
      mode: 'SYNC_PAIR';
      a: { id: string; theta: number; state: unknown; temporalLayer?: TemporalLayer };
      b: { id: string; theta: number; state: unknown; temporalLayer?: TemporalLayer };
    }
  | {
      mode: 'PARTITION_CYCLE';
      timeUnits: number;
    }
  | {
      mode: 'UNIFY_TIME_OR_SOLVE_X';
      past?: { id: string; theta: number; state: unknown };
      present?: { id: string; theta: number; state: unknown };
      future?: { id: string; theta: number; state: unknown };
    }
  | {
      mode: 'JOIN_SETS';
      setA: Array<{ id: string; theta: number; state: unknown; temporalLayer?: TemporalLayer }>;
      setB: Array<{ id: string; theta: number; state: unknown; temporalLayer?: TemporalLayer }>;
      maxResidualDeg?: number;
    }
  | {
      mode: 'VERIFY_CYCLE';
      arcStepsDeg: number[];
    };

export interface UniversalAlgorithmOutput {
  mode: UniversalProblemRequest['mode'];
  residualR: number;
  isSingularity: boolean;
  axioms: AxiomsVerificationReport;
  solution: unknown;
}

export function runUniversalARSAlgorithm(
  request: UniversalProblemRequest,
  engine: ARS360UniversalEngine = ars360Engine
): UniversalAlgorithmOutput {
  switch (request.mode) {
    case 'SYNC_PAIR': {
      const pA = engine.createPoint(
        request.a.id,
        request.a.theta,
        request.a.state,
        request.a.temporalLayer ?? 'PRESENT'
      );
      const pB = engine.createPoint(
        request.b.id,
        request.b.theta,
        request.b.state,
        request.b.temporalLayer ?? 'PRESENT'
      );
      const rel = engine.R(pA, pB);
      const cycleArcs =
        rel.angularDistanceDeg === 0
          ? [SPHERE_FULL_CIRCLE_DEG]
          : [rel.angularDistanceDeg, SPHERE_FULL_CIRCLE_DEG - rel.angularDistanceDeg];

      return {
        mode: request.mode,
        residualR: rel.residualR,
        isSingularity: rel.isSingularity,
        axioms: engine.verifyAxioms(pA, pB, cycleArcs),
        solution: rel,
      };
    }

    case 'PARTITION_CYCLE': {
      const part = engine.partitionCycle(request.timeUnits);
      const first = part.nodes[0];
      const second = part.nodes[1] ?? first;
      const arcs = part.nodes.map((n) => n.state.spanDeg);

      return {
        mode: request.mode,
        residualR: part.residualR,
        isSingularity: part.isSingularity,
        axioms: engine.verifyAxioms(first, second, arcs),
        solution: part,
      };
    }

    case 'UNIFY_TIME_OR_SOLVE_X': {
      const past = request.past
        ? engine.createPoint(request.past.id, request.past.theta, request.past.state, 'PAST')
        : undefined;
      const present = request.present
        ? engine.createPoint(request.present.id, request.present.theta, request.present.state, 'PRESENT')
        : undefined;
      const future = request.future
        ? engine.createPoint(request.future.id, request.future.theta, request.future.state, 'FUTURE')
        : undefined;

      const unified = engine.unifyTimeInSingularity({ past, present, future });
      const refA = unified.knownPoints[0];
      const refB = unified.knownPoints[1] ?? unified.singularityPoint;

      return {
        mode: request.mode,
        residualR: unified.residualR,
        isSingularity: unified.isSingularity,
        axioms: engine.verifyAxioms(refA, refB, [unified.cycleSumDeg]),
        solution: unified,
      };
    }

    case 'JOIN_SETS': {
      const ptsA = request.setA.map((p) =>
        engine.createPoint(p.id, p.theta, p.state, p.temporalLayer ?? 'PRESENT')
      );
      const ptsB = request.setB.map((p) =>
        engine.createPoint(p.id, p.theta, p.state, p.temporalLayer ?? 'PRESENT')
      );
      const joined = engine.joinSetsByR(ptsA, ptsB, request.maxResidualDeg ?? 0);
      const refA = ptsA[0] ?? engine.createPoint('zeroA', 0, null);
      const refB = ptsB[0] ?? engine.createPoint('zeroB', 0, null);
      const maxResidual = joined.reduce((m, item) => Math.max(m, item.residualR), 0);

      return {
        mode: request.mode,
        residualR: maxResidual,
        isSingularity: joined.length > 0 && maxResidual === 0,
        axioms: engine.verifyAxioms(refA, refB, [SPHERE_FULL_CIRCLE_DEG]),
        solution: joined,
      };
    }

    case 'VERIFY_CYCLE': {
      const check = engine.evaluateClosedCycle(request.arcStepsDeg);
      const missingClosureDeg = check.isClosed360
        ? 0
        : normalizeAngle360(SPHERE_FULL_CIRCLE_DEG - check.sumDeg);
      const p0 = engine.createPoint('start', 0, 'start');
      const p1 = engine.createPoint('koniec', normalizeAngle360(check.sumDeg), 'koniec');

      return {
        mode: request.mode,
        residualR: check.residualR,
        isSingularity: check.isClosed360,
        axioms: engine.verifyAxioms(p0, p1, request.arcStepsDeg),
        solution: {
          ...check,
          missingClosureDeg,
        },
      };
    }
  }
}

export const ars360Engine = new ARS360UniversalEngine();
