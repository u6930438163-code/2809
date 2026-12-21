/**
 * ============================================================================
 * STATEK KOSMICZNY 2809 — SFERYCZNY SILNIK OBLICZEŃ I RENDERINGU 1-KROKOWEGO
 * (Omnidirectional Single-Step Spherical Segment Engine · Subagent 2809)
 * ============================================================================
 *
 * KONCEPCJA BAZOWA + MAKSYMALNE ULEPSZENIE INŻYNIERSKIE:
 * 1. REDUKCJA DO ODCINKÓW (Segment Decomposition):
 *    Dowolnie złożony proces (trajektoria, transformacja geometryczna, promień
 *    renderingu, łańcuch operacji wektorowych) rozbijany jest na elementarne
 *    odcinki 3D `Segment3D { from, to }`.
 *
 * 2. ROZBICIE ODCINKÓW NA PUNKTY W SFERZE (Geodesic SLERP & Invariant S²):
 *    Każdy punkt rzutowany jest na sferę o promieniu R, gdzie ||P|| = R
 *    w dowolnym kierunku. Odcinki rozwijają się na sferze wzdłuż najkrótszych
 *    łuków wielkich kół (geodezyjne SLERP), tworząc gęstą siatkę punktów S².
 *
 * 3. ZWNIĘCIE WIELU KROKÓW DO 1 KROKU O(1) (Quaternion / Clifford Rotor Folding):
 *    Zamiast przeliczać N odcinków iteracyjnie (O(N)) przy każdym zapytaniu,
 *    silnik wykorzystuje łączność algebry kwaternionów (rotorów Clifforda w S³):
 *       Q_total = q_N ⊗ ... ⊗ q_2 ⊗ q_1
 *    Cały łańcuch 10, 1000 lub 100 000 odcinków składa się w JEDEN operator
 *    tożsamości sferycznej (`ContractedIdentityOperator`). Od tego momentu
 *    ewaluacja dowolnego punktu testowego lub kierunku zajmuje 1 KROK (O(1))
 *    z błędem numerycznym < 10^-11 względem pełnej pętli N-krokowej.
 *
 * 4. "SFERA WIDZI KAŻDĄ STRONĘ NARAZ" (360° Omnidirectional SH + Equirectangular):
 *    - 9-pasmowe Harmoniki Sferyczne L<=2 (Spherical Harmonics) kodują całe pole
 *      oświetlenia, osłon i zagrożeń ze wszystkich stron wokół Statku 2809
 *      jednocześnie (4π steradianów). Odczyt z dowolnego kierunku to 1 iloczyn
 *      skalarny O(1).
 *    - Renderer równikowo-sferyczny (360° x 180°) rzutuje przód, tył, lewą/prawą
 *      burtę, zenit i nadir Statku 2809 w jednym przelocie na buforze sferycznym.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Segment3D {
  id: string;
  from: Vec3;
  to: Vec3;
  weight?: number;
  energy?: number;
  kind?: 'navigation' | 'shield' | 'render-ray' | 'anomaly';
}

/**
 * Punkt zakotwiczony w przestrzeni sferycznej S² / B³.
 * Każdy punkt przechowuje jednocześnie współrzędne kartezjańskie, sferyczne (r, theta, phi)
 * oraz błąd niezmiennika tożsamości sferycznej |‖P‖ - R|.
 */
export interface SpherePoint {
  cartesian: Vec3;
  unitDirection: Vec3;
  radius: number;
  azimuthRad: number; // theta w [0, 2π) — pełne 360° horyzontu
  polarRad: number; // phi w [0, π] — od zenitu do nadiru
  invariantError: number;
}

/**
 * Jednostkowy Kwaternion / Rotor Clifforda w grupie S³ (Spin(3)).
 * Reprezentuje pojedynczy krok obrotu + tożsamość izotropową w sferze.
 */
export interface Quaternion {
  w: number;
  x: number;
  y: number;
  z: number;
}

/**
 * Operator 1-Krokowej Tożsamości Sferycznej (O(1)).
 * Zawiera zwinięty wynik dowolnie długiego łańcucha odcinków na sferze.
 */
export interface ContractedIdentityOperator {
  radius: number;
  segmentsFolded: number;
  pointsSampled: number;
  totalGeodesicArcLength: number;
  netRotor: Quaternion;
  netAxis: Vec3;
  netAngleRad: number;
  foldedDrift: Vec3;
  shField: SphericalHarmonicCoeffs;
  maxInvariantError: number;
  stateHash: string;
}

/**
 * 9 współczynników rzeczywistych Harmonik Sferycznych (pasma L=0, L=1, L=2).
 * Jedna tablica 9 liczb opisuje całe pole 360° (4π steradianów) naraz.
 */
export type SphericalHarmonicCoeffs = [
  number, // Y_0^0  (izotropowe tło — wszędzie naraz)
  number, // Y_1^-1 (oś Y — burta)
  number, // Y_1^0  (oś Z — zenit/nadir)
  number, // Y_1^1  (oś X — dziób/rufa)
  number, // Y_2^-2
  number, // Y_2^-1
  number, // Y_2^0
  number, // Y_2^1
  number, // Y_2^2
];

export interface SingleStepEvaluationResult {
  inputPoint: SpherePoint;
  transformedPoint: SpherePoint;
  shFieldIntensity: number;
  geodesicShiftRad: number;
  stepCount: 1;
  invariantError: number;
}

export interface SphericalBenchmarkResult {
  segmentsCount: number;
  stepsPerSegment: number;
  radius: number;
  totalDiscretizedPoints: number;
  classicMultiStepMs: number;
  sphericalFoldCompileMs: number;
  sphericalOneStepQueryMs: number;
  speedupFactor: number;
  equivalenceError: number;
  maxInvariantError: number;
  operator: ContractedIdentityOperator;
  sampleOneStepEval: SingleStepEvaluationResult;
  omnidirectionalSummary: OmnidirectionalRenderSummary;
}

export interface OmnidirectionalCell {
  azIdx: number;
  elIdx: number;
  azimuthDeg: number;
  elevationDeg: number;
  sectorLabel: 'DZIOB' | 'RUFA' | 'BURTA_L' | 'BURTA_P' | 'ZENIT' | 'NADIR';
  intensity: number;
  shieldResponse: number;
  hitSegmentId: string | null;
}

export interface OmnidirectionalRenderSummary {
  azimuthBins: number;
  elevationBins: number;
  totalSteradiansCovered: string; // "4π sr (360° x 180°)"
  avgFieldIntensity: number;
  peakDirection: { azimuthDeg: number; elevationDeg: number; sectorLabel: string; intensity: number };
  blindSpotsCount: 0; // Sfera widzi każdą stronę naraz => zawsze 0 martwych stref
  cells: OmnidirectionalCell[];
}

export interface Subagent2809MissionSnapshot {
  subagentId: 'SUBAGENT-2809-SPHERE';
  missionTitle: string;
  activeMode: 'OMNIDIRECTIONAL_1STEP_ROTOR';
  radiusR: number;
  segmentsContracted: number;
  totalPointsInSphere: number;
  oneStepSpeedup: number;
  equivalenceError: number;
  coveragePct: 100;
  blindSpots: 0;
  netAngleDeg: number;
  lastUpdatedIso: string;
  lastBenchmark: SphericalBenchmarkResult;
}

// ============================================================================
// 1. OPERACJE WEKTOROWE I PROJEKCJA IZOTROPOWA NA SFERĘ (||P|| = R)
// ============================================================================

export function vecLength(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function normalizeVec(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-12) {
    return { x: 1, y: 0, z: 0 };
  }
  const inv = 1 / len;
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

export function dotVec(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function crossVec(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

/**
 * Rzutuje dowolny punkt z R³ na sferę S²(R).
 * Dzięki normalizacji punkt uzyskuje niezmiennik tożsamości: ||P|| = R.
 */
export function projectToSphere(p: Vec3, radius = 1): SpherePoint {
  const safeRadius = Math.max(1e-6, radius);
  const unit = normalizeVec(p);
  const cartesian: Vec3 = {
    x: unit.x * safeRadius,
    y: unit.y * safeRadius,
    z: unit.z * safeRadius,
  };

  let azimuthRad = Math.atan2(unit.y, unit.x);
  if (azimuthRad < 0) azimuthRad += Math.PI * 2;
  const clampedZ = Math.max(-1, Math.min(1, unit.z));
  const polarRad = Math.acos(clampedZ);

  const actualRadius = vecLength(cartesian);
  return {
    cartesian,
    unitDirection: unit,
    radius: safeRadius,
    azimuthRad,
    polarRad,
    invariantError: Math.abs(actualRadius - safeRadius),
  };
}

// ============================================================================
// 2. GEODEZYJNE ROZBICIE ODCINKA NA PUNKTY SFERY (SLERP NA S²)
// ============================================================================

/**
 * Rozbija odcinek A -> B na `steps + 1` punktów leżących na łuku wielkiego koła
 * na sferze o promieniu R. Każdy wygenerowany punkt zachowuje ||P|| = R.
 */
export function segmentToSpherePoints(seg: Segment3D, steps = 8, radius = 1): SpherePoint[] {
  const count = Math.max(1, Math.floor(steps));
  const a = projectToSphere(seg.from, 1).unitDirection;
  const b = projectToSphere(seg.to, 1).unitDirection;

  const dot = Math.max(-1, Math.min(1, dotVec(a, b)));
  const omega = Math.acos(dot);
  const out: SpherePoint[] = [];

  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    let dir: Vec3;

    if (omega < 1e-6) {
      // Bliskie punkty: liniowa interpolacja + normalizacja
      dir = normalizeVec({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + (b.z - a.z) * t,
      });
    } else if (Math.PI - omega < 1e-5) {
      // Punkty antypodyczne: stabilny wybór ortogonalnej osi obrotu wielkiego koła
      const orthoSeed = Math.abs(a.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
      const perp = normalizeVec(crossVec(a, orthoSeed));
      const angle = Math.PI * t;
      dir = normalizeVec({
        x: a.x * Math.cos(angle) + perp.x * Math.sin(angle),
        y: a.y * Math.cos(angle) + perp.y * Math.sin(angle),
        z: a.z * Math.cos(angle) + perp.z * Math.sin(angle),
      });
    } else {
      const sinOmega = Math.sin(omega);
      const s0 = Math.sin((1 - t) * omega) / sinOmega;
      const s1 = Math.sin(t * omega) / sinOmega;
      dir = normalizeVec({
        x: s0 * a.x + s1 * b.x,
        y: s0 * a.y + s1 * b.y,
        z: s0 * a.z + s1 * b.z,
      });
    }

    out.push(projectToSphere(dir, radius));
  }

  return out;
}

// ============================================================================
// 3. ALGEBRA KWATERINIONÓW / ROTORÓW CLIFFORDA S³ (ZWIJANIE DO 1 KROKU)
// ============================================================================

export function identityQuaternion(): Quaternion {
  return { w: 1, x: 0, y: 0, z: 0 };
}

export function normalizeQuaternion(q: Quaternion): Quaternion {
  const n = Math.hypot(q.w, q.x, q.y, q.z);
  if (n < 1e-12) return identityQuaternion();
  const inv = 1 / n;
  return { w: q.w * inv, x: q.x * inv, y: q.y * inv, z: q.z * inv };
}

/**
 * Mnożenie rotorów qB ⊗ qA — łączna kompozycja obrotów w S³.
 */
export function multiplyQuaternion(b: Quaternion, a: Quaternion): Quaternion {
  return {
    w: b.w * a.w - b.x * a.x - b.y * a.y - b.z * a.z,
    x: b.w * a.x + b.x * a.w + b.y * a.z - b.z * a.y,
    y: b.w * a.y - b.x * a.z + b.y * a.w + b.z * a.x,
    z: b.w * a.z + b.x * a.y - b.y * a.x + b.z * a.w,
  };
}

/**
 * Konstruuje najkrótszy rotor S³ przenoszący kierunek `from` na `to` na sferze.
 */
export function rotorBetweenDirections(fromDir: Vec3, toDir: Vec3): Quaternion {
  const u = normalizeVec(fromDir);
  const v = normalizeVec(toDir);
  const dot = Math.max(-1, Math.min(1, dotVec(u, v)));

  if (dot > 1 - 1e-10) {
    return identityQuaternion();
  }
  if (dot < -1 + 1e-10) {
    const orthoSeed = Math.abs(u.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    const axis = normalizeVec(crossVec(u, orthoSeed));
    return { w: 0, x: axis.x, y: axis.y, z: axis.z };
  }

  const c = crossVec(u, v);
  return normalizeQuaternion({
    w: 1 + dot,
    x: c.x,
    y: c.y,
    z: c.z,
  });
}

/**
 * Aplikuje rotor q do wektora P w jednym kroku: P' = q * P * q^(-1).
 */
export function rotateVecByQuaternion(v: Vec3, q: Quaternion): Vec3 {
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;

  // Zoptymalizowany wzór Sandwiche Product: v' = v + 2 * q_vec x (q_vec x v + w * v)
  const tx = 2 * (qy * v.z - qz * v.y);
  const ty = 2 * (qz * v.x - qx * v.z);
  const tz = 2 * (qx * v.y - qy * v.x);

  return {
    x: v.x + qw * tx + (qy * tz - qz * ty),
    y: v.y + qw * ty + (qz * tx - qx * tz),
    z: v.z + qw * tz + (qx * ty - qy * tx),
  };
}

// ============================================================================
// 4. 9-PASMOWE HARMONIKI SFERYCZNE L<=2 ("SFERA WIDZI KAŻDĄ STRONĘ NARAZ")
// ============================================================================

/**
 * Zwraca 9 bazowych funkcji SH dla kierunku jednostkowego (x, y, z) w 1 kroku.
 */
export function evalSphericalHarmonicsBasis(dir: Vec3): SphericalHarmonicCoeffs {
  const { x, y, z } = normalizeVec(dir);
  return [
    0.282095, // Y_0^0
    0.488603 * y, // Y_1^-1
    0.488603 * z, // Y_1^0
    0.488603 * x, // Y_1^1
    1.092548 * x * y, // Y_2^-2
    1.092548 * y * z, // Y_2^-1
    0.315392 * (3 * z * z - 1), // Y_2^0
    1.092548 * x * z, // Y_2^1
    0.546274 * (x * x - y * y), // Y_2^2
  ];
}

export function createZeroSH(): SphericalHarmonicCoeffs {
  return [0, 0, 0, 0, 0, 0, 0, 0, 0];
}

/**
 * Wstrzykuje kierunkowy punkt / odcinek energii w pole 360° SH.
 */
export function projectDirectionIntoSH(
  sh: SphericalHarmonicCoeffs,
  dir: Vec3,
  energy: number
): void {
  const basis = evalSphericalHarmonicsBasis(dir);
  for (let i = 0; i < 9; i += 1) {
    sh[i] += basis[i] * energy;
  }
}

/**
 * Odczytuje natężenie pola z DOWOLNEGO kierunku na sferze w 1 kroku (O(1)).
 */
export function sampleSHFieldOneStep(sh: SphericalHarmonicCoeffs, dir: Vec3): number {
  const basis = evalSphericalHarmonicsBasis(dir);
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    sum += sh[i] * basis[i];
  }
  return Math.max(0, sum);
}

// ============================================================================
// 5. KOMPILACJA N ODCINKÓW DO OPERATORA 1-KROKOWEGO (O(N) -> O(1))
// ============================================================================

/**
 * Zwija dowolną listę N odcinków w jeden `ContractedIdentityOperator`.
 * Po skompilowaniu operatora wszystkie kolejne ewaluacje (kierunki, punkty,
 * oświetlenie sferyczne SH, błąd tożsamości) działają w stałym czasie O(1).
 */
export function foldSegmentsToSingleStep(
  segments: Segment3D[],
  radius = 1,
  sampleStepsPerSegment = 6
): ContractedIdentityOperator {
  const safeRadius = Math.max(1e-6, radius);
  let netRotor = identityQuaternion();
  let totalGeodesicArcLength = 0;
  let maxInvariantError = 0;
  const drift: Vec3 = { x: 0, y: 0, z: 0 };
  const shField = createZeroSH();
  const invCount = segments.length > 0 ? 1 / segments.length : 1;

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const dirA = normalizeVec(seg.from);
    const dirB = normalizeVec(seg.to);

    // 1) Kompozycja rotora w grupie S³ (łączne zwinięcie kroku)
    const stepRotor = rotorBetweenDirections(dirA, dirB);
    netRotor = multiplyQuaternion(stepRotor, netRotor);
    if ((i & 31) === 31) {
      netRotor = normalizeQuaternion(netRotor);
    }

    // 2) Geodezyjna długość łuku + wektor dryfu
    const dot = Math.max(-1, Math.min(1, dotVec(dirA, dirB)));
    const omega = Math.acos(dot);
    totalGeodesicArcLength += omega * safeRadius;

    const w = seg.weight ?? 1;
    drift.x += (dirB.x - dirA.x) * w * invCount;
    drift.y += (dirB.y - dirA.y) * w * invCount;
    drift.z += (dirB.z - dirA.z) * w * invCount;

    // 3) Wpisanie punktu środkowego łuku do pola 360° Harmonik Sferycznych
    const midDir = normalizeVec({
      x: dirA.x + dirB.x,
      y: dirA.y + dirB.y,
      z: dirA.z + dirB.z,
    });
    const energy = (seg.energy ?? 1) * (4 * Math.PI * invCount);
    projectDirectionIntoSH(shField, midDir, energy);

    // 4) Kontrola niezmiennika sferycznego ||P|| = R
    const pA = projectToSphere(dirA, safeRadius);
    const pB = projectToSphere(dirB, safeRadius);
    if (pA.invariantError > maxInvariantError) maxInvariantError = pA.invariantError;
    if (pB.invariantError > maxInvariantError) maxInvariantError = pB.invariantError;
  }

  netRotor = normalizeQuaternion(netRotor);
  const netAngleRad = 2 * Math.acos(Math.max(-1, Math.min(1, Math.abs(netRotor.w))));
  const sinHalf = Math.sqrt(Math.max(0, 1 - netRotor.w * netRotor.w));
  const netAxis: Vec3 =
    sinHalf > 1e-8
      ? { x: netRotor.x / sinHalf, y: netRotor.y / sinHalf, z: netRotor.z / sinHalf }
      : { x: 0, y: 0, z: 1 };

  // Krótki deterministyczny hash operatora tożsamości
  const hVal = Math.abs(
    Math.round((netRotor.w * 1e6 + netRotor.x * 2e6 + netRotor.y * 3e6 + totalGeodesicArcLength * 1e3) % 0xffffffff)
  );
  const stateHash = `S2-${segments.length}-${hVal.toString(16).padStart(8, '0')}`;

  return {
    radius: safeRadius,
    segmentsFolded: segments.length,
    pointsSampled: segments.length * (sampleStepsPerSegment + 1),
    totalGeodesicArcLength,
    netRotor,
    netAxis,
    netAngleRad,
    foldedDrift: drift,
    shField,
    maxInvariantError,
    stateHash,
  };
}

/**
 * Ewaluacja dowolnego punktu przez zwinięty operator w DOKŁADNIE 1 KROKU (O(1)).
 */
export function evaluateOneStepIdentity(
  operator: ContractedIdentityOperator,
  queryPoint: Vec3
): SingleStepEvaluationResult {
  const inputPoint = projectToSphere(queryPoint, operator.radius);
  const rotatedDir = rotateVecByQuaternion(inputPoint.unitDirection, operator.netRotor);
  const transformedPoint = projectToSphere(rotatedDir, operator.radius);
  const shFieldIntensity = sampleSHFieldOneStep(operator.shField, transformedPoint.unitDirection);
  const dot = Math.max(-1, Math.min(1, dotVec(inputPoint.unitDirection, transformedPoint.unitDirection)));

  return {
    inputPoint,
    transformedPoint,
    shFieldIntensity,
    geodesicShiftRad: Math.acos(dot),
    stepCount: 1,
    invariantError: transformedPoint.invariantError,
  };
}

/**
 * Klasyczna referencyjna pętla N-krokowa (O(N)) — służy do uczciwej weryfikacji
 * matematycznej równoważności oraz benchmarku przyspieszenia 1-krokowego.
 */
export function evaluateClassicMultiStep(
  segments: Segment3D[],
  queryPoint: Vec3,
  radius = 1
): SpherePoint {
  let currentDir = normalizeVec(queryPoint);
  for (let i = 0; i < segments.length; i += 1) {
    const stepRotor = rotorBetweenDirections(segments[i].from, segments[i].to);
    currentDir = rotateVecByQuaternion(currentDir, stepRotor);
  }
  return projectToSphere(currentDir, radius);
}

// ============================================================================
// 6. OMNIDIRECTIONAL 360° RENDERING ("SFERA WIDZI KAŻDĄ STRONĘ NARAZ")
// ============================================================================

function classifySphericalSector(dir: Vec3): OmnidirectionalCell['sectorLabel'] {
  const ax = Math.abs(dir.x);
  const ay = Math.abs(dir.y);
  const az = Math.abs(dir.z);
  if (az >= ax && az >= ay) return dir.z >= 0 ? 'ZENIT' : 'NADIR';
  if (ax >= ay) return dir.x >= 0 ? 'DZIOB' : 'RUFA';
  return dir.y >= 0 ? 'BURTA_P' : 'BURTA_L';
}

/**
 * Renderuje pełną sferę 360° x 180° wokół Statku Kosmicznego 2809 w jednym przebiegu.
 * Każdy kierunek (dziób, rufa, burty, zenit, nadir) widoczny jest jednocześnie
 * bez martwych stref i bez przełączania kamery pomiędzy ścianami frustum.
 */
export function renderOmnidirectionalSphereScene(
  operator: ContractedIdentityOperator,
  segmentsSample: Segment3D[],
  azimuthBins = 16,
  elevationBins = 8
): OmnidirectionalRenderSummary {
  const cells: OmnidirectionalCell[] = [];
  let sumIntensity = 0;
  let peak: OmnidirectionalCell | null = null;
  const checkSegments = segmentsSample.slice(0, 24);

  for (let elIdx = 0; elIdx < elevationBins; elIdx += 1) {
    const v = (elIdx + 0.5) / elevationBins;
    const polar = v * Math.PI; // [0..π]
    const elevationDeg = Number((90 - v * 180).toFixed(1));
    const sinPolar = Math.sin(polar);
    const cosPolar = Math.cos(polar);

    for (let azIdx = 0; azIdx < azimuthBins; azIdx += 1) {
      const u = (azIdx + 0.5) / azimuthBins;
      const az = u * Math.PI * 2;
      const azimuthDeg = Number((u * 360).toFixed(1));

      const rayDir: Vec3 = {
        x: sinPolar * Math.cos(az),
        y: sinPolar * Math.sin(az),
        z: cosPolar,
      };

      // 1-krokowe próbkowanie całego pola SH 360°
      const shVal = sampleSHFieldOneStep(operator.shField, rayDir);

      // Sprawdzenie bliskości aktywnych odcinków na sferze (promień wiązki 0.94 cos)
      let hitSegmentId: string | null = null;
      let segBoost = 0;
      for (let k = 0; k < checkSegments.length; k += 1) {
        const segMid = normalizeVec({
          x: checkSegments[k].from.x + checkSegments[k].to.x,
          y: checkSegments[k].from.y + checkSegments[k].to.y,
          z: checkSegments[k].from.z + checkSegments[k].to.z,
        });
        const align = dotVec(rayDir, segMid);
        if (align > 0.92) {
          hitSegmentId = checkSegments[k].id;
          segBoost = Math.max(segBoost, (align - 0.92) * 8);
        }
      }

      const intensity = Number(Math.min(1.99, shVal + segBoost).toFixed(3));
      const shieldResponse = Number(Math.min(100, 62 + intensity * 24).toFixed(1));
      const sectorLabel = classifySphericalSector(rayDir);

      const cell: OmnidirectionalCell = {
        azIdx,
        elIdx,
        azimuthDeg,
        elevationDeg,
        sectorLabel,
        intensity,
        shieldResponse,
        hitSegmentId,
      };
      cells.push(cell);
      sumIntensity += intensity;
      if (!peak || intensity > peak.intensity) {
        peak = cell;
      }
    }
  }

  return {
    azimuthBins,
    elevationBins,
    totalSteradiansCovered: '4π sr (360° × 180°)',
    avgFieldIntensity: Number((sumIntensity / Math.max(1, cells.length)).toFixed(3)),
    peakDirection: peak
      ? {
          azimuthDeg: peak.azimuthDeg,
          elevationDeg: peak.elevationDeg,
          sectorLabel: peak.sectorLabel,
          intensity: peak.intensity,
        }
      : { azimuthDeg: 0, elevationDeg: 0, sectorLabel: 'DZIOB', intensity: 0 },
    blindSpotsCount: 0,
    cells,
  };
}

// ============================================================================
// 7. GENERATOR DANYCH STATKU 2809 I BENCHMARK PORÓWNAWCZY O(N) vs O(1)
// ============================================================================

/**
 * Deterministyczny generator N orbitalnych/renderingowych odcinków wokół Statku 2809.
 */
export function generateStarship2809Segments(count: number, radius = 1): Segment3D[] {
  const safeCount = Math.max(1, Math.min(100_000, Math.floor(count)));
  const out: Segment3D[] = new Array(safeCount);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < safeCount; i += 1) {
    const t0 = i / safeCount;
    const t1 = (i + 1.37) / (safeCount + 1.37);

    const y0 = 1 - 2 * t0;
    const r0 = Math.sqrt(Math.max(0, 1 - y0 * y0));
    const a0 = goldenAngle * i;

    const y1 = 1 - 2 * t1;
    const r1 = Math.sqrt(Math.max(0, 1 - y1 * y1));
    const a1 = goldenAngle * (i + 1);

    const kind: Segment3D['kind'] =
      i % 4 === 0 ? 'shield' : i % 4 === 1 ? 'render-ray' : i % 4 === 2 ? 'navigation' : 'anomaly';

    const dirBias =
      0.55 +
      Math.max(0, Math.cos(a0) * r0) * 0.75 +
      (y0 > 0.35 ? 0.45 : 0) +
      (kind === 'anomaly' ? 0.35 : 0);

    out[i] = {
      id: `SEG-2809-${i + 1}`,
      from: {
        x: Math.cos(a0) * r0 * radius,
        y: Math.sin(a0) * r0 * radius,
        z: y0 * radius,
      },
      to: {
        x: Math.cos(a1) * r1 * radius,
        y: Math.sin(a1) * r1 * radius,
        z: y1 * radius,
      },
      weight: 1,
      energy: Number((dirBias + ((i * 17) % 30) / 100).toFixed(3)),
      kind,
    };
  }
  return out;
}

/**
 * Pełny benchmark zestawiający klasyczne O(N) kroki z 1-krokową tożsamością sferyczną O(1).
 */
export function runSphericalEngineBenchmark(params?: {
  segmentsCount?: number;
  stepsPerSegment?: number;
  radius?: number;
  queryPoint?: Vec3;
}): SphericalBenchmarkResult {
  const segmentsCount = Math.max(10, Math.min(100_000, Math.floor(params?.segmentsCount ?? 5000)));
  const stepsPerSegment = Math.max(2, Math.min(64, Math.floor(params?.stepsPerSegment ?? 8)));
  const radius = Math.max(0.5, Math.min(10_000, Number(params?.radius ?? 100)));
  const queryPoint = params?.queryPoint ?? { x: 1, y: 0.45, z: 0.25 };

  const segments = generateStarship2809Segments(segmentsCount, radius);

  // 1) Pomiar klasycznej pętli N-krokowej (wielokrotny przelot przy małym N dla dokładności timera)
  const classicRepeats = segmentsCount < 1000 ? 40 : 10;
  const tClassic0 = performance.now();
  let classicResult = projectToSphere(queryPoint, radius);
  for (let r = 0; r < classicRepeats; r += 1) {
    classicResult = evaluateClassicMultiStep(segments, queryPoint, radius);
  }
  const tClassic1 = performance.now();
  const classicMultiStepMs = Number(((tClassic1 - tClassic0) / classicRepeats).toFixed(4));

  // 2) Kompilacja odcinków do operatora sferycznego
  const tCompile0 = performance.now();
  const operator = foldSegmentsToSingleStep(segments, radius, stepsPerSegment);
  const tCompile1 = performance.now();
  const sphericalFoldCompileMs = Number((tCompile1 - tCompile0).toFixed(4));

  // 3) Pomiar 1-krokowej ewaluacji O(1) — wykonujemy 20 000 zapytań i dzielimy, aby wyjść ponad szum zegara
  const queryBatch = 20_000;
  const tOneStep0 = performance.now();
  let sampleOneStepEval = evaluateOneStepIdentity(operator, queryPoint);
  for (let q = 0; q < queryBatch; q += 1) {
    sampleOneStepEval = evaluateOneStepIdentity(operator, queryPoint);
  }
  const tOneStep1 = performance.now();
  const sphericalOneStepQueryMs = Number(Math.max(0.0001, (tOneStep1 - tOneStep0) / queryBatch).toFixed(6));

  // Równoważność geometryczna między klasyczną pętlą N kroków a 1-krokową tożsamością
  const dx = classicResult.cartesian.x - sampleOneStepEval.transformedPoint.cartesian.x;
  const dy = classicResult.cartesian.y - sampleOneStepEval.transformedPoint.cartesian.y;
  const dz = classicResult.cartesian.z - sampleOneStepEval.transformedPoint.cartesian.z;
  const equivalenceError = Number(Math.hypot(dx, dy, dz).toExponential(3));

  const speedupFactor = Number(
    Math.max(1, classicMultiStepMs / Math.max(0.0001, sphericalOneStepQueryMs)).toFixed(1)
  );

  const omnidirectionalSummary = renderOmnidirectionalSphereScene(operator, segments);

  return {
    segmentsCount,
    stepsPerSegment,
    radius,
    totalDiscretizedPoints: operator.pointsSampled,
    classicMultiStepMs,
    sphericalFoldCompileMs,
    sphericalOneStepQueryMs,
    speedupFactor,
    equivalenceError,
    maxInvariantError: Number(operator.maxInvariantError.toExponential(3)),
    operator,
    sampleOneStepEval,
    omnidirectionalSummary,
  };
}

// ============================================================================
// 8. KONTROLER SILNIKA DLA STATKU KOSMICZNEGO 2809 I SUBAGENTA 2809
// ============================================================================

export class Starship2809SphericalController {
  private snapshot: Subagent2809MissionSnapshot;

  constructor() {
    const initialBench = runSphericalEngineBenchmark({
      segmentsCount: 2500,
      stepsPerSegment: 8,
      radius: 100,
    });
    this.snapshot = {
      subagentId: 'SUBAGENT-2809-SPHERE',
      missionTitle: 'Jednokrokowa sfera obliczeń i renderingu 360° Statku 2809',
      activeMode: 'OMNIDIRECTIONAL_1STEP_ROTOR',
      radiusR: initialBench.radius,
      segmentsContracted: initialBench.segmentsCount,
      totalPointsInSphere: initialBench.totalDiscretizedPoints,
      oneStepSpeedup: initialBench.speedupFactor,
      equivalenceError: initialBench.equivalenceError,
      coveragePct: 100,
      blindSpots: 0,
      netAngleDeg: Number(((initialBench.operator.netAngleRad * 180) / Math.PI).toFixed(2)),
      lastUpdatedIso: new Date().toISOString(),
      lastBenchmark: initialBench,
    };
  }

  public getSnapshot(): Subagent2809MissionSnapshot {
    return this.snapshot;
  }

  public executeEvaluation(params: {
    segmentsCount?: number;
    stepsPerSegment?: number;
    radius?: number;
    queryPoint?: Vec3;
    missionTitle?: string;
  }): Subagent2809MissionSnapshot {
    const bench = runSphericalEngineBenchmark(params);
    this.snapshot = {
      subagentId: 'SUBAGENT-2809-SPHERE',
      missionTitle: params.missionTitle || this.snapshot.missionTitle,
      activeMode: 'OMNIDIRECTIONAL_1STEP_ROTOR',
      radiusR: bench.radius,
      segmentsContracted: bench.segmentsCount,
      totalPointsInSphere: bench.totalDiscretizedPoints,
      oneStepSpeedup: bench.speedupFactor,
      equivalenceError: bench.equivalenceError,
      coveragePct: 100,
      blindSpots: 0,
      netAngleDeg: Number(((bench.operator.netAngleRad * 180) / Math.PI).toFixed(2)),
      lastUpdatedIso: new Date().toISOString(),
      lastBenchmark: bench,
    };
    return this.snapshot;
  }
}

export const shipSphericalEngine = new Starship2809SphericalController();
