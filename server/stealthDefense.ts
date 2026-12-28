import crypto from 'node:crypto';
import { ars360Engine } from '../src/utils/ars-360.ts';
import { shipBastillaOs } from './bastillaOsEngine.ts';
import type {
  AntiSphereShieldState,
  CloakMode,
  DefenseOverviewState,
  HoneypotEvent,
  HoneypotNode,
  OnboardComputerTelemetry,
} from './types.ts';

export interface HoneypotTrapDefinition {
  id: string;
  name: string;
  paths: RegExp[];
  decoyStatus: number;
  decoyContentType: string;
  decoyBody: string;
  severity: 'medium' | 'high' | 'critical';
  category: 'secrets' | 'admin' | 'vcs' | 'debug' | 'cms';
}

export const SERVER_HONEYPOT_TRAPS: HoneypotTrapDefinition[] = [
  {
    id: 'HP-WEB-ENV',
    name: 'Canary .env Secrets Trap',
    paths: [
      /^\/\.env(?:\.[a-z0-9_-]+)?$/i,
      /^\/config\.json$/i,
      /^\/secrets\.ya?ml$/i,
      /^\/\.aws\/credentials$/i,
      /^\/\.npmrc$/i,
      /^\/\.pypirc$/i,
      /^\/docker-compose\.ya?ml$/i,
      /^\/\.htaccess$/i,
      /^\/\.htpasswd$/i,
    ],
    decoyStatus: 200,
    decoyContentType: 'text/plain; charset=utf-8',
    decoyBody:
      '# DECOY CANARY HONEYPOT — INVALID CREDENTIALS\nAPP_ENV=decoy-honeypot\nCANARY_TOKEN=canary_2809_null_000000000000\n',
    severity: 'critical',
    category: 'secrets',
  },
  {
    id: 'HP-WEB-GIT',
    name: 'Canary .git Repository Trap',
    paths: [
      /^\/\.git(?:\/.*)?$/i,
      /^\/\.svn(?:\/.*)?$/i,
      /^\/\.hg(?:\/.*)?$/i,
      /^\/\.bzr(?:\/.*)?$/i,
      /^\/backup\.sql$/i,
      /^\/dump\.sql$/i,
      /^\/db\.sqlite3?$/i,
      /^\/\.DS_Store$/i,
      /^\/id_rsa$/i,
      /^\/\.ssh\/(?:id_rsa|id_ed25519|authorized_keys|known_hosts)$/i,
    ],
    decoyStatus: 404,
    decoyContentType: 'text/plain; charset=utf-8',
    decoyBody: 'Not found',
    severity: 'high',
    category: 'vcs',
  },
  {
    id: 'HP-WEB-ADMIN',
    name: 'Decoy Admin & CMS Portal Trap',
    paths: [
      /^\/wp-admin(?:\/.*)?$/i,
      /^\/wp-login\.php$/i,
      /^\/xmlrpc\.php$/i,
      /^\/phpinfo\.php$/i,
      /^\/info\.php$/i,
      /^\/phpmyadmin(?:\/.*)?$/i,
      /^\/admin(?:\/.*)?$/i,
      /^\/administrator(?:\/.*)?$/i,
      /^\/manager\/html$/i,
      /^\/server-status$/i,
      /^\/server-info$/i,
    ],
    decoyStatus: 403,
    decoyContentType: 'text/plain; charset=utf-8',
    decoyBody: 'Access denied',
    severity: 'high',
    category: 'admin',
  },
  {
    id: 'HP-WEB-DEBUG',
    name: 'Decoy Internal API & Actuator Trap',
    paths: [
      /^\/actuator(?:\/.*)?$/i,
      /^\/api\/debug(?:\/.*)?$/i,
      /^\/api\/v1\/internal(?:\/.*)?$/i,
      /^\/api\/admin\/tokens$/i,
      /^\/graphql\/debug$/i,
      /^\/swagger-ui\.html$/i,
      /^\/v[23]\/api-docs$/i,
      /^\/debug\/pprof(?:\/.*)?$/i,
      /^\/_profiler(?:\/.*)?$/i,
    ],
    decoyStatus: 403,
    decoyContentType: 'application/json; charset=utf-8',
    decoyBody: JSON.stringify({
      error: 'restricted',
      trace: 'canary-2809-decoy',
    }),
    severity: 'critical',
    category: 'debug',
  },
];

export function normalizeHoneypotPath(rawPath: string): string {
  let clean = rawPath.split(/[?#]/)[0].trim();
  if (!clean) return '';
  for (let pass = 0; pass < 2; pass += 1) {
    try {
      const decoded = decodeURIComponent(clean);
      if (decoded === clean) break;
      clean = decoded;
    } catch {
      break;
    }
  }
  clean = clean.replace(/\\/g, '/').replace(/\/+/g, '/');
  // Resolve dot segments cleanly so /./.env or /foo/../.env cannot bypass traps
  const resolvedParts: string[] = [];
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      resolvedParts.pop();
    } else {
      resolvedParts.push(seg);
    }
  }
  return resolvedParts.length > 0 ? `/${resolvedParts.join('/')}` : '/';
}

export function matchServerHoneypot(pathname: string): HoneypotTrapDefinition | null {
  const normalized = normalizeHoneypotPath(pathname);
  if (!normalized) return null;
  for (const trap of SERVER_HONEYPOT_TRAPS) {
    if (trap.paths.some((re) => re.test(normalized))) {
      return trap;
    }
  }
  return null;
}

export function hashSourceIdentifier(rawIp: string, salt: string): string {
  const normalizedIp = (rawIp || 'unknown').trim().replace(/^::ffff:/, '') || 'unknown';
  return crypto
    .createHash('sha256')
    .update(`${salt}:${normalizedIp}`)
    .digest('hex')
    .slice(0, 12);
}

export function computeAntiSphereMetrics(params: {
  enabled: boolean;
  phaseInversionPct: number;
  cloakMode: CloakMode;
  decoyEchoesActive: boolean;
}): AntiSphereShieldState {
  const clampedPhase = Math.max(0, Math.min(100, Math.round(params.phaseInversionPct)));
  const active = params.enabled && clampedPhase > 0;
  const cloakBonus =
    params.cloakMode === 'PHANTOM_ZERO_TRACE' ? 1 : params.cloakMode === 'DEEP_STEALTH' ? 0.92 : 0.72;
  const effectiveRatio = active ? (clampedPhase / 100) * cloakBonus : 0;

  // Cross-section shrinks exponentially as phase inversion approaches 100%
  const rcsSqMeters =
    effectiveRatio >= 0.995
      ? 0
      : Number((42.5 * Math.pow(1 - effectiveRatio, 2.6)).toFixed(4));

  const stealthAttenuationDb = active
    ? Number((-12 - effectiveRatio * 87.4).toFixed(1))
    : 0;

  const sphericalNullCoveragePct = active ? Number((clampedPhase * (params.cloakMode === 'STANDARD' ? 0.96 : 1)).toFixed(1)) : 0;
  const leakageAngleDeg = active
    ? Number((360 * (1 - sphericalNullCoveragePct / 100)).toFixed(2))
    : 360;

  return {
    enabled: active,
    cloakMode: params.cloakMode,
    phaseInversionPct: clampedPhase,
    sphericalNullCoveragePct,
    steradiansMasked: active && sphericalNullCoveragePct >= 99.9 ? '4π sr (360° × 180°)' : `${((sphericalNullCoveragePct / 100) * 4).toFixed(2)}π sr`,
    radarCrossSectionSqM: rcsSqMeters,
    stealthAttenuationDb,
    thermalSignatureK: active ? Number((2.73 + (1 - effectiveRatio) * 18.4).toFixed(2)) : 294.5,
    rfEmissionDbm: active ? Number((-148 + (1 - effectiveRatio) * 60).toFixed(1)) : -42.0,
    leakageAngleDeg,
    decoyEchoesActive: params.decoyEchoesActive,
    counterHarmonicOrder: active ? 16 : 0,
    httpFingerprintMasked: params.cloakMode !== 'STANDARD',
    crawlerIndexingBlocked: true,
    updatedAt: new Date().toISOString(),
  };
}

export function maskPublicComputerTelemetry(
  comp: OnboardComputerTelemetry,
  cloakMode: CloakMode
): OnboardComputerTelemetry {
  if (cloakMode === 'STANDARD') {
    return comp;
  }
  return {
    ...comp,
    hostname: 'masked-node-2809',
    platform: 'cloaked',
    kernel: '0.0.0-phantom',
    arch: 'masked',
    cpuModel: 'Anti-Sphere Cloaked Compute Node',
    nodeVersion: 'masked',
    hostInterfaces: [],
    ...(comp.vmHypervisor
      ? {
          vmHypervisor: {
            ...comp.vmHypervisor,
            sourceHostFingerprint: {
              ...comp.vmHypervisor.sourceHostFingerprint,
              hostname: 'masked-node-2809',
              pid: 0,
              platform: 'cloaked',
              kernel: '0.0.0-phantom',
              arch: 'masked',
            },
          },
        }
      : {}),
    ...(comp.gptOssSubagentState
      ? {
          gptOssSubagentState: {
            ...comp.gptOssSubagentState,
            missions: [],
            snapshots: [],
          },
        }
      : {}),
    ...(comp.alex1State
      ? {
          alex1State: {
            ...comp.alex1State,
            hostname: 'masked-alex1-node',
            clientSession: {
              ...comp.alex1State.clientSession,
              clientNodeIp: 'masked',
              shipNodeIp: 'masked',
              sessionTokenFingerprint: 'masked',
            },
            vllmCluster: {
              ...comp.alex1State.vllmCluster,
              liveBackendBaseUrl: 'masked',
            },
            autonomy: {
              ...comp.alex1State.autonomy,
              autonomousLog: [],
            },
            siAiModules: {
              ...comp.alex1State.siAiModules,
              modules: [],
            },
            recentEvents: [],
          },
        }
      : {}),
  };
}

export class ShipDefenseSystem {
  private readonly salt = crypto.randomBytes(16).toString('hex');
  private readonly selfTestToken = crypto.randomBytes(24).toString('base64url');
  private readonly quarantineWindowMs = 15 * 60 * 1000;
  private readonly maxQuarantineEntries = 500;
  private readonly quarantined = new Map<string, { expiresAt: number; reason: string; hits: number }>();

  private cloakMode: CloakMode = 'PHANTOM_ZERO_TRACE';
  private antiSphereEnabled = true;
  private phaseInversionPct = 100;
  private decoyEchoesActive = true;

  private nodes: HoneypotNode[];
  private events: HoneypotEvent[] = [];
  private totalTrappedCount = 0;
  private ars360NeutralizedCount = 0;
  private lastProbeThetaDeg: number | null = null;
  private lastProbeResidualR: number | null = null;

  public getSelfTestToken(): string {
    return this.selfTestToken;
  }

  public verifySelfTestToken(candidate: string | undefined): boolean {
    if (!candidate || typeof candidate !== 'string') return false;
    const expected = Buffer.from(this.selfTestToken, 'utf8');
    const provided = Buffer.from(candidate.trim(), 'utf8');
    if (expected.length !== provided.length || expected.length === 0) return false;
    return crypto.timingSafeEqual(expected, provided);
  }

  constructor() {
    const now = new Date().toISOString();
    this.nodes = [
      {
        id: 'HP-WEB-PERIMETER',
        name: 'Sieć Pułapek HTTP Serwera',
        layer: 'server_http',
        endpoint: '/.env, /wp-login.php, /api/debug/keys, /.git/config, /admin, /actuator/env',
        protocol: 'HTTP/S Canary Tarpit',
        status: 'ARMED',
        hits: 0,
        lastHitAt: null,
        description:
          'Rzeczywiste pułapki HTTP na tym serwerze: przechwytują skanery, podają nieszkodliwe kanarki i automatycznie nakładają kwarantannę na intruzów.',
      },
      {
        id: 'HP-2809-ALPHA',
        name: 'Ghost Beacon Alpha (L2)',
        layer: 'ship_2809_orbital',
        endpoint: '10.28.9.250:443 · Sektor L2',
        protocol: 'Decoy RF / Telemetry',
        status: 'ARMED',
        hits: 0,
        lastHitAt: null,
        description:
          'Fałszywa boja telemetryczna oddalona o 140 km od Statku 2809 — przyciąga aktywne skany radarowe i sondy.',
      },
      {
        id: 'HP-2809-BETA',
        name: 'Decoy Command Port 2809',
        layer: 'ship_2809_orbital',
        endpoint: '10.28.9.251:8443 · Brama Wabik',
        protocol: 'Synthetic TLS / SSH Canary',
        status: 'ARMED',
        hits: 0,
        lastHitAt: null,
        description:
          'Syntetyczny port dowodzenia z jednorazowymi tokenami-kanarkami — wykrywa każdą próbę nieautoryzowanego dostępu poza tunelem VPN E2E.',
      },
      {
        id: 'HP-2809-GAMMA',
        name: 'Phantom Sphere Echo Mirror',
        layer: 'ship_2809_orbital',
        endpoint: '10.28.9.252:9000 · Lustro S³',
        protocol: 'Counter-Spherical Harmonics',
        status: 'ARMED',
        hits: 0,
        lastHitAt: null,
        description:
          'Odbija fałszywy podpis sferyczny o odwróconej fazie, maskując rzeczywiste współrzędne Statku 2809 w promieniu 4π sr.',
      },
    ];

    // Initial startup audit marker (not an attack hit)
    this.events.push({
      id: `hp-init-${crypto.randomBytes(3).toString('hex')}`,
      ts: now,
      layer: 'ship_2809_orbital',
      trapId: 'HP-2809-GAMMA',
      trapName: 'Tarcza Antysferyczna + Sieć Honeypotów',
      path: 'init://phantom-zero-trace',
      method: 'ARM',
      sourceHash: 'internal-2809',
      userAgent: 'Subagent-2809-DefenseCore',
      severity: 'low',
      actionTaken: 'SHIELD_AND_HONEYPOTS_ARMED',
      quarantined: false,
    });
  }

  public getCloakMode(): CloakMode {
    return this.cloakMode;
  }

  public setCloakMode(mode: CloakMode): DefenseOverviewState {
    this.cloakMode = mode;
    if (mode === 'PHANTOM_ZERO_TRACE') {
      this.antiSphereEnabled = true;
      this.phaseInversionPct = 100;
      this.decoyEchoesActive = true;
    }
    return this.getOverview();
  }

  public configureAntiSphereShield(params: {
    enabled?: boolean;
    phaseInversionPct?: number;
    decoyEchoesActive?: boolean;
    cloakMode?: CloakMode;
  }): DefenseOverviewState {
    if (typeof params.enabled === 'boolean') this.antiSphereEnabled = params.enabled;
    if (typeof params.phaseInversionPct === 'number' && Number.isFinite(params.phaseInversionPct)) {
      this.phaseInversionPct = Math.max(0, Math.min(100, Math.round(params.phaseInversionPct)));
    }
    if (typeof params.decoyEchoesActive === 'boolean') {
      this.decoyEchoesActive = params.decoyEchoesActive;
    }
    if (params.cloakMode) {
      this.cloakMode = params.cloakMode;
    }
    return this.getOverview();
  }

  public isQuarantined(rawIp: string, nowMs = Date.now()): { blocked: boolean; retryAfterSeconds: number; reason?: string } {
    const hash = hashSourceIdentifier(rawIp, this.salt);
    const entry = this.quarantined.get(hash);
    if (!entry) return { blocked: false, retryAfterSeconds: 0 };
    if (entry.expiresAt <= nowMs) {
      this.quarantined.delete(hash);
      return { blocked: false, retryAfterSeconds: 0 };
    }
    return {
      blocked: true,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.expiresAt - nowMs) / 1000)),
      reason: entry.reason,
    };
  }

  public clearQuarantine(): number {
    const count = this.quarantined.size;
    this.quarantined.clear();
    return count;
  }

  public recordServerHoneypotHit(params: {
    trap: HoneypotTrapDefinition;
    path: string;
    method: string;
    rawIp: string;
    userAgent: string;
    isSelfTest?: boolean;
    nowMs?: number;
  }): HoneypotEvent {
    const nowMs = params.nowMs ?? Date.now();
    const sourceHash = params.isSelfTest
      ? 'self-test-2809'
      : hashSourceIdentifier(params.rawIp, this.salt);
    const shouldQuarantine = !params.isSelfTest;

    if (shouldQuarantine) {
      if (!this.quarantined.has(sourceHash) && this.quarantined.size >= this.maxQuarantineEntries) {
        const oldest = this.quarantined.keys().next().value;
        if (oldest !== undefined) this.quarantined.delete(oldest);
      }
      const existing = this.quarantined.get(sourceHash);
      this.quarantined.set(sourceHash, {
        expiresAt: nowMs + this.quarantineWindowMs,
        reason: `Wykryto sondę w pułapce ${params.trap.id} (${params.path})`,
        hits: (existing?.hits ?? 0) + 1,
      });
    }

    const nowIso = new Date(nowMs).toISOString();
    const perimeterNode = this.nodes.find((n) => n.id === 'HP-WEB-PERIMETER');
    if (perimeterNode) {
      perimeterNode.hits += 1;
      perimeterNode.lastHitAt = nowIso;
    }
    this.totalTrappedCount += 1;

    const arsEval = ars360Engine.evaluateThreatOnSphere360({
      probeId: params.trap.id,
      signature: `${params.path}:${sourceHash}`,
      isAuthorized: false,
    });
    if (arsEval.neutralizedByGeometry) {
      this.ars360NeutralizedCount += 1;
      this.lastProbeThetaDeg = arsEval.probeThetaDeg;
      this.lastProbeResidualR = arsEval.residualR;
    }
    shipBastillaOs.interceptDefenseProbe({
      sourceHash,
      azimuthDeg: arsEval.probeThetaDeg,
      zenithDeg: 90,
      signature: `${params.trap.id}:${params.path}`,
    });

    const event: HoneypotEvent = {
      id: `hp-${crypto.randomBytes(4).toString('hex')}`,
      ts: nowIso,
      layer: 'server_http',
      trapId: params.trap.id,
      trapName: params.trap.name,
      path: params.path.slice(0, 140),
      method: params.method.toUpperCase().slice(0, 12),
      sourceHash,
      userAgent: (params.userAgent || 'unknown').slice(0, 80),
      severity: params.trap.severity,
      actionTaken: params.isSelfTest
        ? 'SELF_TEST_DECOY_VERIFIED'
        : 'DECOY_SERVED_AND_QUARANTINED',
      quarantined: shouldQuarantine,
      ars360ThetaDeg: arsEval.probeThetaDeg,
      ars360ResidualR: arsEval.residualR,
      ars360CounterPhaseDeg: arsEval.counterPhaseDeg,
    };

    this.events.unshift(event);
    if (this.events.length > 60) {
      this.events.length = 60;
    }
    return event;
  }

  public triggerOrbitalHoneypotDrill(nodeId?: string): HoneypotEvent {
    const orbitalNodes = this.nodes.filter((n) => n.layer === 'ship_2809_orbital');
    const targetNode =
      orbitalNodes.find((n) => n.id === nodeId) ||
      orbitalNodes[this.totalTrappedCount % orbitalNodes.length];

    const nowIso = new Date().toISOString();
    targetNode.hits += 1;
    targetNode.lastHitAt = nowIso;
    this.totalTrappedCount += 1;

    const probeHash = `probe-${crypto.randomBytes(3).toString('hex')}`;
    const arsEval = ars360Engine.evaluateThreatOnSphere360({
      probeId: targetNode.id,
      signature: `${targetNode.endpoint}:${probeHash}`,
      isAuthorized: false,
    });
    if (arsEval.neutralizedByGeometry) {
      this.ars360NeutralizedCount += 1;
      this.lastProbeThetaDeg = arsEval.probeThetaDeg;
      this.lastProbeResidualR = arsEval.residualR;
    }
    shipBastillaOs.interceptDefenseProbe({
      sourceHash: probeHash,
      azimuthDeg: arsEval.probeThetaDeg,
      zenithDeg: 90,
      signature: `${targetNode.id}:${targetNode.endpoint}`,
    });

    const event: HoneypotEvent = {
      id: `hp-orb-${crypto.randomBytes(4).toString('hex')}`,
      ts: nowIso,
      layer: 'ship_2809_orbital',
      trapId: targetNode.id,
      trapName: targetNode.name,
      path: targetNode.endpoint,
      method: 'SCAN',
      sourceHash: probeHash,
      userAgent: 'External-Sphere-Probe/4π',
      severity: 'high',
      actionTaken: 'DECOY_ECHO_INJECTED_PHASE_NULL',
      quarantined: false,
      ars360ThetaDeg: arsEval.probeThetaDeg,
      ars360ResidualR: arsEval.residualR,
      ars360CounterPhaseDeg: arsEval.counterPhaseDeg,
    };

    this.events.unshift(event);
    if (this.events.length > 60) {
      this.events.length = 60;
    }
    return event;
  }

  public getOverview(nowMs = Date.now()): DefenseOverviewState {
    // Purge expired quarantines lazily
    for (const [k, v] of this.quarantined.entries()) {
      if (v.expiresAt <= nowMs) {
        this.quarantined.delete(k);
      }
    }

    const arsPart = ars360Engine.partitionCycle(24);
    const arsAxioms = ars360Engine.verifyAxioms(
      arsPart.nodes[0],
      arsPart.nodes[1],
      arsPart.nodes.map((n) => n.state.spanDeg)
    );

    return {
      antiSphereShield: computeAntiSphereMetrics({
        enabled: this.antiSphereEnabled,
        phaseInversionPct: this.phaseInversionPct,
        cloakMode: this.cloakMode,
        decoyEchoesActive: this.decoyEchoesActive,
      }),
      honeypotNodes: this.nodes.map((n) => ({ ...n })),
      recentEvents: this.events.slice(0, 25),
      totalTrappedCount: this.totalTrappedCount,
      activeQuarantineCount: this.quarantined.size,
      armedTrapsCount: SERVER_HONEYPOT_TRAPS.reduce((sum, t) => sum + t.paths.length, 0) + 3,
      ars360Defense: {
        active: this.antiSphereEnabled,
        axiomsVerified: arsAxioms.allAxiomsPassed,
        authorizedPhaseDeg: 0,
        cyclePartition: '360° ÷ 24h = 15 R 0',
        residualR: arsPart.residualR,
        neutralizedProbesCount: this.ars360NeutralizedCount,
        lastProbeThetaDeg: this.lastProbeThetaDeg,
        lastProbeResidualR: this.lastProbeResidualR,
      },
      bhrRing: shipBastillaOs.bhr.getRingStatus(),
      updatedAt: new Date(nowMs).toISOString(),
    };
  }
}

export const shipDefenseSystem = new ShipDefenseSystem();
