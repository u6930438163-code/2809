import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInitialAlgorithmState } from './communicationAlgorithm.ts';
import type {
  ChatTarget,
  LocalAlgorithmState,
  ShipMessage,
  ShipPersistedState,
  ShipTelemetry,
  VpnPacketLogEntry,
} from './types.ts';
import { isSealedVmVaultEnvelope, shipVmEncryption } from './vmEncryptionEngine.ts';

const MAX_MESSAGES = 1000;
const MAX_AUDIT_LOG = 200;

export function createInitialTelemetry(nowIso = new Date().toISOString()): ShipTelemetry {
  return {
    shipId: '2809',
    shipName: 'Statek Kosmiczny 2809',
    hullIntegrityPct: 100,
    shieldStrengthPct: 96,
    reactorOutputMw: 480,
    propulsionMode: 'ION_CRUISE',
    cabinPressureKpa: 101.3,
    cabinTempC: 21.4,
    orbitVector: 'LEO-2809 · INC 51.6° · ALT 418 km',
    activeDirectives: [
      'Wyłączny kanał łączności: VPN End-to-End (ECDH-P256 + HKDF-SHA256 + AES-256-GCM) + warstwa SSP/1.0',
      'Blokada wszystkich połączeń nieszyfrowanych oraz zewnętrznych bez tunelu (HTTP 403)',
      'Aktywny silnik czatu: Bastilla Mitek · GPT-OSS 20B (openai/gpt-oss-20b przez vLLM Statku 2809) + lokalne komendy SQLite WAL',
      'Sferyczny Silnik 1-Krokowy O(N)->O(1) + rendering 360° SH',
      'Silnik Uniwersalny ARS-360 (R = 0 · 360°÷24h=15) + Pierścień Honeypota BHR 4π sr + Dual-AEAD v2 (rotacja 15 min)',
      'Bastilla Mitek Worker (5 s) + Bastilla Spherical Daemon (30 s) + SQLite WAL',
    ],
    updatedAt: nowIso,
  };
}

export function createInitialMessages(nowIso = new Date().toISOString()): ShipMessage[] {
  return [
    {
      id: `init-bastilla-${crypto.randomBytes(4).toString('hex')}`,
      target: 'ship_2809',
      role: 'ship',
      senderName: 'Bastilla Mitek',
      content:
        'Cześć! Jestem **Bastilla Mitek** — główny moduł zarządzający **Statkiem Kosmicznym 2809**. Swobodną rozmowę prowadzi wyłącznie model **`openai/gpt-oss-20b` (GPT-OSS 20B przez vLLM Statku 2809 · `127.0.0.1:8100`)**, a polecenia systemowe, pamięć trwałą SQLite WAL, kolejkę `bastilla-mitek-worker` oraz `bastilla-spherical-daemon` wykonuję lokalnie. Możesz pisać naturalnie albo wpisać `bastilla mitek`, `vllm status`, `mitek kolejka`, `uda-0`, `mitek github` czy `help`.',
      ts: nowIso,
      vpnSeq: 0,
      tunnelId: 'system-init',
      engine: 'Bastilla Mitek · openai/gpt-oss-20b (vLLM)',
    },
  ];
}

export function createEmptyShipState(nowIso = new Date().toISOString()): ShipPersistedState {
  return {
    version: 1,
    updatedAt: nowIso,
    messages: createInitialMessages(nowIso),
    shipTelemetry: createInitialTelemetry(nowIso),
    algorithmState: createInitialAlgorithmState(nowIso),
    vpnAuditLog: [],
    blockedAttemptsTotal: 0,
  };
}

export class ShipStateStore {
  private readonly filePath: string;
  private state: ShipPersistedState;

  constructor(workspaceRoot: string) {
    this.filePath = path.join(workspaceRoot, 'data', 'ship2809-state.json');
    this.state = this.load();
  }

  private ensure0600(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (fs.existsSync(dir)) {
        fs.chmodSync(dir, 0o700);
      }
      if (fs.existsSync(this.filePath)) {
        fs.chmodSync(this.filePath, 0o600);
      }
    } catch {
      // ignore non-POSIX fs
    }
  }

  private load(): ShipPersistedState {
    try {
      if (!fs.existsSync(this.filePath)) {
        const empty = createEmptyShipState();
        this.state = empty;
        this.save();
        return empty;
      }
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as unknown;
      let raw: Partial<ShipPersistedState>;
      let migratedFromPlaintext = false;
      if (isSealedVmVaultEnvelope(parsed)) {
        raw = shipVmEncryption.unsealJson<Partial<ShipPersistedState>>(parsed);
      } else if (parsed && typeof parsed === 'object') {
        raw = parsed as Partial<ShipPersistedState>;
        migratedFromPlaintext = true;
      } else {
        throw new Error('Invalid state file format');
      }

      const base = createEmptyShipState();
      const rawMessages =
        Array.isArray(raw.messages) && raw.messages.length > 0 ? raw.messages.slice(-MAX_MESSAGES) : base.messages;
      const deletedChannels = new Set(['chan_aethelgard', 'chan_kaelen', 'chan_lyra', 'chan_global_omega']);
      const normalizedMessages = rawMessages
        .filter(
          (m) =>
            !m.id.startsWith('init-comp-') &&
            !m.id.startsWith('init-ship-') &&
            !deletedChannels.has(m.target)
        )
        .map((m) => ({
          ...m,
          senderName:
            m.role === 'user'
              ? 'Ty'
              : m.target === 'chan_8ball'
                ? '8Ball · Null-Node'
                : 'Bastilla Mitek',
        }));

      const loaded: ShipPersistedState = {
        version: 1,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : base.updatedAt,
        messages: normalizedMessages.length > 0 ? normalizedMessages : base.messages,
        shipTelemetry: raw.shipTelemetry ? { ...base.shipTelemetry, ...raw.shipTelemetry } : base.shipTelemetry,
        algorithmState: raw.algorithmState ? { ...base.algorithmState, ...raw.algorithmState } : base.algorithmState,
        vpnAuditLog: Array.isArray(raw.vpnAuditLog) ? raw.vpnAuditLog.slice(0, MAX_AUDIT_LOG) : [],
        blockedAttemptsTotal: typeof raw.blockedAttemptsTotal === 'number' ? raw.blockedAttemptsTotal : 0,
      };
      this.state = loaded;
      if (migratedFromPlaintext) {
        this.save();
      } else {
        this.ensure0600();
      }
      return loaded;
    } catch (err) {
      let backupInfo = 'brak';
      try {
        if (fs.existsSync(this.filePath)) {
          const backupDir = path.join(path.dirname(this.filePath), 'backups');
          fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          const backupPath = path.join(backupDir, `ship2809-state-unreadable-${stamp}.json`);
          fs.copyFileSync(this.filePath, backupPath);
          fs.chmodSync(backupPath, 0o600);
          backupInfo = backupPath;
        }
      } catch {
        // ignore backup failure
      }
      console.warn(
        `[Ship 2809 Vault] Could not decrypt/load persisted state (backup saved: ${backupInfo}):`,
        err instanceof Error ? err.message : String(err)
      );
      const empty = createEmptyShipState();
      this.state = empty;
      this.save();
      return empty;
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      this.state.updatedAt = new Date().toISOString();
      const sealed = shipVmEncryption.sealJson(this.state, 'ship-2809-vm-state-vault');
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(sealed, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, this.filePath);
      this.ensure0600();
    } catch {
      // Keep running in memory if FS is read-only
    }
  }

  resealVault(): void {
    this.save();
  }

  getState(): ShipPersistedState {
    return this.state;
  }

  getMessages(target?: ChatTarget): ShipMessage[] {
    if (!target) return this.state.messages;
    return this.state.messages.filter((m) => m.target === target);
  }

  appendMessage(msg: ShipMessage): ShipMessage {
    this.state.messages = [...this.state.messages.slice(-(MAX_MESSAGES - 1)), msg];
    this.save();
    return msg;
  }

  clearMessages(target: ChatTarget): ShipMessage[] {
    if (target === 'bridge') {
      this.state.messages = this.state.messages.filter((m) => m.target !== 'bridge');
    } else {
      this.state.messages = this.state.messages.filter((m) => m.target !== target);
    }
    this.save();
    return this.state.messages;
  }

  updateShipTelemetry(patch: Partial<ShipTelemetry>): ShipTelemetry {
    this.state.shipTelemetry = {
      ...this.state.shipTelemetry,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.save();
    return this.state.shipTelemetry;
  }

  addDirective(directive: string): ShipTelemetry {
    const clean = directive.trim();
    if (!clean) return this.state.shipTelemetry;
    const existing = this.state.shipTelemetry.activeDirectives.filter((d) => d !== clean);
    this.state.shipTelemetry = {
      ...this.state.shipTelemetry,
      activeDirectives: [...existing.slice(-7), clean],
      updatedAt: new Date().toISOString(),
    };
    this.save();
    return this.state.shipTelemetry;
  }

  updateAlgorithmState(nextState: LocalAlgorithmState): LocalAlgorithmState {
    this.state.algorithmState = nextState;
    this.save();
    return this.state.algorithmState;
  }

  appendAudit(entry: VpnPacketLogEntry): void {
    if (entry.direction === 'blocked') {
      this.state.blockedAttemptsTotal += 1;
    }
    this.state.vpnAuditLog = [entry, ...this.state.vpnAuditLog].slice(0, MAX_AUDIT_LOG);
    this.save();
  }
}
