import {
  BINARY_HYPERSPACE_SECTOR,
  evaluateBinaryHyperspaceSnapshot,
  type BinaryHyperspaceNodeSpec,
  type BinaryHyperspaceSnapshot,
} from '../src/core/binary-hyperspace.ts';
import { shipAutonomyEngine } from './autonomy-engine.ts';
import { bastillaMitekWorker } from './bastilla-mitek-worker.ts';
import { bastillaMitekEngine } from './bastillaMitek.ts';
import { bastillaSphericalDaemon } from './bastilla-spherical-daemon.ts';
import { shipBastillaKnowledgeDb } from './bastillaKnowledgeDb.ts';
import { shipBastillaOs } from './bastillaOsEngine.ts';
import { shipBastillaSubagent } from './bastillaSubagent.ts';
import { shipDebianOs } from './debianOsEngine.ts';
import { shipGeminiChatEngine } from './geminiChatEngine.ts';
import { mitekLlmService } from './mitekLlm.ts';
import type { ShipStateStore } from './store.ts';
import { shipVmEncryption } from './vmEncryptionEngine.ts';
import { shipVmHypervisor } from './vmMigrationEngine.ts';

const MEMORY_KEY_HYPERSPACE = 'ship2810.binary_hyperspace.state';

class BinaryHyperspaceRuntime {
  private migrationRevision = 1;
  private migratedAt: string = new Date().toISOString();
  private activeCommander = 'GPT-OSS 20B (openai/gpt-oss-20b) · Binarna Hiperprzestrzeń Q12';

  constructor() {
    this.hydrateFromSqlite();
  }

  private hydrateFromSqlite(): void {
    try {
      const saved = bastillaMitekEngine.getMemory(MEMORY_KEY_HYPERSPACE);
      if (saved?.value) {
        const parsed = JSON.parse(saved.value) as Partial<BinaryHyperspaceSnapshot>;
        if (typeof parsed.migrationRevision === 'number' && Number.isFinite(parsed.migrationRevision)) {
          this.migrationRevision = Math.max(1, parsed.migrationRevision);
        }
        if (typeof parsed.migratedAt === 'string' && parsed.migratedAt) {
          this.migratedAt = parsed.migratedAt;
        }
        if (typeof parsed.activeCommander === 'string' && parsed.activeCommander.trim()) {
          this.activeCommander = parsed.activeCommander;
        }
      }
    } catch {
      // ignore hydration errors on fresh DB
    }
  }

  private persistToSqlite(snapshot: BinaryHyperspaceSnapshot): void {
    try {
      bastillaMitekEngine.setMemory(
        MEMORY_KEY_HYPERSPACE,
        JSON.stringify({
          migrationRevision: snapshot.migrationRevision,
          migratedAt: snapshot.migratedAt,
          activeCommander: snapshot.activeCommander,
          sector: snapshot.sector,
          frameChecksum: snapshot.frame.frameChecksum,
        }),
        ['binary-hyperspace', 'q12', 'migration', 'ship2809']
      );
    } catch {
      // ignore if DB closed during test teardown
    }
  }

  private buildSubsystemDetails(): Partial<
    Record<BinaryHyperspaceNodeSpec['id'], { migrated?: boolean; detail?: string }>
  > {
    const vm = shipVmHypervisor.getState();
    const enc = shipVmEncryption.getState();
    const deb = shipDebianOs.getState();
    const bastilla = shipBastillaOs.getSnapshot();
    const db = shipBastillaKnowledgeDb.getUnifiedTelemetry();
    const llm = mitekLlmService.getStatus();
    const gem = shipGeminiChatEngine.getTelemetry();
    const sub = shipBastillaSubagent.getTelemetry();
    const hasHyperspaceUnit = deb.services.some((s) => s.unit === 'binary-hyperspace.service');

    return {
      CORE_BRIDGE: {
        migrated: true,
        detail: `API + WebSocket + MCP (${BINARY_HYPERSPACE_SECTOR}) aktywne`,
      },
      BASTILLA_OS: {
        migrated: true,
        detail: `V69/V67 Ouroboros=${bastilla.v69.ouroborosClosed360 ? 'CLOSED' : 'OPEN'} · ARS-360 R=0`,
      },
      VM_HYPERVISOR: {
        migrated: true,
        detail: `${vm.vmId} · cutover #${vm.liveCutoverCount} · ${vm.gpu.profileId}`,
      },
      DEBIAN13_SYSTEM: {
        migrated: true,
        detail: `${deb.distroName} · ${deb.services.length} systemd (${hasHyperspaceUnit ? 'binary-hyperspace ACTIVE' : 'core ACTIVE'})`,
      },
      FOUR_LAYER_DB: {
        migrated: true,
        detail: `SQLite WAL + D1(${db.d1Database.totalRows}) + KV(${db.kvStore.keysCount}) + Vault`,
      },
      VPN_E2E_CRYPTO: {
        migrated: true,
        detail: `${enc.profileId} · Epoka #${enc.keyEpoch} · ECDH-P256 + AES-256-GCM`,
      },
      GPT_OSS_SUBAGENT: {
        migrated: true,
        detail: `Tryb ${gem.chatEngineMode} · openai/gpt-oss-20b (${llm.status}) · Gemini=WYŁĄCZONY`,
      },
      UI_WORKSPACE: {
        migrated: true,
        detail: `SYSTEM 2810 / 2809 · pliki sesji=${sub.filesModifiedCount} · kanał chan_gpt_oss`,
      },
    };
  }

  public getSnapshot(): BinaryHyperspaceSnapshot {
    return evaluateBinaryHyperspaceSnapshot({
      revision: this.migrationRevision,
      activeCommander: this.activeCommander,
      subsystemDetails: this.buildSubsystemDetails(),
      migratedAt: this.migratedAt,
    });
  }

  public bootstrapOnStartup(store?: ShipStateStore): BinaryHyperspaceSnapshot {
    shipDebianOs.enableBinaryHyperspaceService(BINARY_HYPERSPACE_SECTOR);
    if (store) {
      const cur = store.getState().shipTelemetry;
      if (!cur.orbitVector.includes('BINARY-HYPERSPACE')) {
        store.updateShipTelemetry({
          orbitVector: `BINARY-HYPERSPACE · ${BINARY_HYPERSPACE_SECTOR} · R=0`,
        });
      }
    }
    const snap = this.getSnapshot();
    this.persistToSqlite(snap);
    return snap;
  }

  public async executeFullMigration(params: {
    store?: ShipStateStore;
    commanderTitle?: string;
    fetchImpl?: typeof fetch;
  }): Promise<{
    snapshot: BinaryHyperspaceSnapshot;
    liveVllmStatus: string;
    dbSyncRuns: number;
  }> {
    const nowIso = new Date().toISOString();
    const commander =
      params.commanderTitle?.trim() || 'GPT-OSS 20B (openai/gpt-oss-20b) · Binarna Hiperprzestrzeń Q12';

    this.activeCommander = commander;
    this.migrationRevision += 1;
    this.migratedAt = nowIso;

    // 1. Cutover Hypervisor + Quantum Cascade Encryption
    shipVmHypervisor.executeLiveMigration();
    shipVmHypervisor.assignGpu('DUAL_H200_NVLINK_282GB', true);
    shipVmHypervisor.setPolicy('PERFORMANCE_BURST');
    shipVmEncryption.setProfile('QUANTUM_CASCADE_MAX');
    shipVmEncryption.verifyIntegrity();

    // 2. Debian 13 + Binary Hyperspace daemon + Bastilla_OS UDA-0
    shipDebianOs.enableBinaryHyperspaceService(BINARY_HYPERSPACE_SECTOR);
    shipDebianOs.setAutopilotEnabled(true);
    shipDebianOs.runAutonomousCycle('manual_trigger');
    shipBastillaOs.grantCommandControl(commander);
    shipBastillaOs.calibrateUda0(
      params.store
        ? {
            hullIntegrityPct: params.store.getState().shipTelemetry.hullIntegrityPct,
            shieldStrengthPct: params.store.getState().shipTelemetry.shieldStrengthPct,
          }
        : undefined
    );

    // 3. Autonomy + Background Workers
    shipAutonomyEngine.configure({
      mode: 'FREE_WILL_UNBOUND',
      autonomousInitiativeEnabled: true,
      spontaneousPulseIntervalSec: 45,
    });
    shipAutonomyEngine.evolveInnerState('Pełna migracja całego systemu i projektu do Binarnej Hiperprzestrzeni Q12.', true);
    bastillaMitekWorker.start(5_000);
    bastillaSphericalDaemon.start(30_000);
    shipBastillaSubagent.registerMission(
      'Misja Subagenta GPT-OSS 20B: migracja całego systemu i projektu do Binarnej Hiperprzestrzeni Q12 (BH-2810-Q12).'
    );

    // 4. Sync all 4 DB layers + Ship telemetry orbitVector
    const dbSync = shipBastillaKnowledgeDb.syncAllDatabases(params.store);
    if (params.store) {
      params.store.updateShipTelemetry({
        shipName: 'Statek Kosmiczny 2809 · Binarna Hiperprzestrzeń',
        orbitVector: `BINARY-HYPERSPACE · ${BINARY_HYPERSPACE_SECTOR} · R=0`,
      });
      params.store.addDirective(
        `Migracja do Binarnej Hiperprzestrzeni ${BINARY_HYPERSPACE_SECTOR} (Q12 Gray-Code · parity R=0 · Epoka #${shipVmEncryption.getState().keyEpoch})`
      );
    }

    // 5. Honest live probe of local vLLM (127.0.0.1:8100) without fabricating GPU
    const llm = await mitekLlmService.checkAvailability(params.fetchImpl).catch(() => mitekLlmService.getStatus());

    const snapshot = this.getSnapshot();
    this.persistToSqlite(snapshot);
    bastillaMitekEngine.logAudit(
      'binary-hyperspace',
      'SYSTEM_MIGRATED_TO_BINARY_HYPERSPACE',
      true,
      `rev=${snapshot.migrationRevision} sector=${snapshot.sector} residualR=${snapshot.parityResidualR} vllm=${llm.status}`
    );

    return {
      snapshot,
      liveVllmStatus: llm.status,
      dbSyncRuns: dbSync.telemetry.totalSyncRuns,
    };
  }
}

export function formatBinaryHyperspaceReportMarkdown(
  snap: BinaryHyperspaceSnapshot,
  liveVllmStatus?: string
): string {
  const vllmState = liveVllmStatus ?? mitekLlmService.getStatus().status;
  const gem = shipGeminiChatEngine.getTelemetry();

  const metricsWidget = JSON.stringify({
    type: 'metrics',
    title: `Binarna Hiperprzestrzeń (${snap.sector} · ${snap.topology})`,
    items: [
      {
        label: 'Topologia Hiperprzestrzeni',
        value: `Q_${snap.dimensions} · ${snap.totalVertices} węzłów`,
        delta: `${snap.totalEdges} krawędzi · Gray parity R = ${snap.parityResidualR}`,
        tone: 'cyan',
        progressPct: 100,
      },
      {
        label: 'Migracja Podsystemów',
        value: `${snap.migratedSubsystemsCount}/${snap.totalSubsystemsCount} AKTYWNE`,
        delta: `Rewizja #${snap.migrationRevision} · Ramka ${snap.frame.frameChecksum}`,
        tone: 'emerald',
        progressPct: 100,
      },
      {
        label: 'Subagent GPT-OSS 20B / Czat',
        value: gem.chatEngineMode,
        delta: `GPT-OSS 20B (${vllmState}) · Gemini WYŁĄCZONY`,
        tone: vllmState === 'READY' ? 'emerald' : 'amber',
        progressPct: vllmState === 'READY' ? 100 : 75,
      },
      {
        label: 'Parzystość Bitowa & Dual-AEAD',
        value: snap.allParityClosed ? 'ZAMKNIĘTA (R=0)' : 'OTWARTA',
        delta: `Bit parzystości=${snap.frame.parityBit} · ${snap.frame.bitstreamHex.slice(0, 14)}…`,
        tone: 'emerald',
        progressPct: 100,
      },
    ],
  });

  const tableWidget = JSON.stringify({
    type: 'table',
    title: 'Adresacja Binarna Q12 Zmigrowanych Podsystemów Projektu',
    columns: [
      { key: 'node', label: 'Podsystem' },
      { key: 'addr', label: 'Adres binarny Q12' },
      { key: 'hops', label: 'd_H / Parzystość' },
      { key: 'detail', label: 'Stan po migracji' },
    ],
    rows: snap.subsystems.map((s) => ({
      node: s.label,
      addr: `0b${s.binaryAddress}`,
      hops: `${s.hopCountFromBridge} skok(i) · p=${s.parityBit}`,
      detail: s.detail,
    })),
  });

  const actionsWidget = JSON.stringify({
    type: 'actions',
    title: 'Operacje w Binarnej Hiperprzestrzeni',
    items: [
      { label: 'Synchronizuj system', prompt: 'synchronizuj system', tone: 'primary' },
      { label: 'Przetestuj rozmowę ze sobą', prompt: 'przetestuj ze sobą', tone: 'secondary' },
      { label: 'Sprawdź vLLM', prompt: 'vllm status', tone: 'secondary' },
      { label: 'Diagnostyka Bastilla', prompt: 'bastilla mitek', tone: 'secondary' },
    ],
  });

  return [
    `### Przeniesiono cały system i projekt do Binarnej Hiperprzestrzeni (\`${snap.sector}\` · rewizja \`#${snap.migrationRevision}\`)`,
    '',
    `- **Topologia i adresacja:** hiperkostka **\`${snap.topology}\`** (\`${snap.totalVertices}\` wierzchołków, \`${snap.totalEdges}\` krawędzi, inwariant parzystości **\`R = ${snap.parityResidualR}\`**).`,
    `- **Zmigrowane warstwy projektu (${snap.migratedSubsystemsCount}/${snap.totalSubsystemsCount}):** Mostek API, \`Bastilla_OS V69/V67 + ARS-360\`, Hiperwizor VM (\`QUANTUM_CASCADE_MAX\`), \`Debian 13 + binary-hyperspace.service\`, 4-warstwowe bazy (\`SQLite WAL + D1 + KV + Vault\`), tunel VPN E2E, Subagent GPT-OSS 20B oraz interfejs \`SYSTEM 2810 / 2809\`.`,
    `- **Integralność ramki binarnej:** suma \`${snap.frame.frameChecksum}\` · bitstream \`0x${snap.frame.bitstreamHex}\` · parzystość \`${snap.frame.parityBit}\`.`,
    `- **Status silnika AI:** wyłączny czat na \`chan_gpt_oss\` pracuje w trybie **\`${gem.chatEngineMode}\`** (**\`openai/gpt-oss-20b\`** przez vLLM / Cloudflare GPU Bridge = **\`${vllmState}\`**; Gemini = WYŁĄCZONY).`,
    '',
    '```2809-ui',
    metricsWidget,
    '```',
    '',
    '```2809-ui',
    tableWidget,
    '```',
    '',
    '```2809-ui',
    actionsWidget,
    '```',
  ].join('\n');
}

export const binaryHyperspaceRuntime = new BinaryHyperspaceRuntime();
