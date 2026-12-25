import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createInitialAlgorithmState } from './communication-algorithm.ts';
import type {
  ChatTarget,
  LocalAlgorithmState,
  ShipMessage,
  ShipPersistedState,
  ShipTelemetry,
  VpnPacketLogEntry,
} from './domain-types.ts';

const MAX_MESSAGES = 200;
const MAX_AUDIT_LOG = 100;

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
      'Wyłączny kanał łączności: VPN End-to-End (ECDH-P256 + HKDF-SHA256 + AES-256-GCM)',
      'Blokada wszystkich połączeń nieszyfrowanych oraz zewnętrznych bez tunelu (HTTP 403)',
      'Jedyny model czatu: GPT-OSS 20B (Ollama lokalnie)',
      'Sferyczny Silnik 1-Krokowy O(N)->O(1) + rendering 360° SH (Subagent 2809)',
    ],
    updatedAt: nowIso,
  };
}

export function createInitialMessages(nowIso = new Date().toISOString()): ShipMessage[] {
  return [
    {
      id: `init-ship-${crypto.randomBytes(4).toString('hex')}`,
      target: 'ship_2809',
      role: 'system',
      senderName: 'System 2809',
      content:
        'Cześć — tu **2809**. Tunel **VPN End-to-End** jest aktywny (`ECDH-P256 + AES-256-GCM`), a czat pracuje na hybrydzie **Gemini `gemini-3.5-flash-lite` + vLLM (AWQ-4bit)**. Możesz pisać ze mną swobodnie na dowolny temat.',
      ts: nowIso,
      vpnSeq: 0,
      tunnelId: 'system-init',
      engine: '2809 · konfiguracja systemowa',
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
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<ShipPersistedState>;
      const base = createEmptyShipState();
      const rawMessages =
        Array.isArray(raw.messages) ? raw.messages.slice(-MAX_MESSAGES) : base.messages;
      const normalizedMessages = rawMessages
        .filter((m) => !m.id.startsWith('init-comp-') && !m.id.startsWith('init-ship-'))
        .map((m) => ({
          ...m,
          senderName: m.role === 'user' ? 'Ty' : m.role === 'system' ? 'System 2809' : '2809',
        }));

      const loaded: ShipPersistedState = {
        version: 1,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : base.updatedAt,
        messages: normalizedMessages,
        shipTelemetry: raw.shipTelemetry ? {
          ...base.shipTelemetry, ...raw.shipTelemetry,
          activeDirectives: [...new Set([
            'Jedyny model czatu: GPT-OSS 20B (Ollama lokalnie)',
            ...(raw.shipTelemetry.activeDirectives ?? base.shipTelemetry.activeDirectives)
              .filter(d => !d.startsWith('Hybrydowy napęd rozmowy:')),
          ])],
        } : base.shipTelemetry,
        algorithmState: raw.algorithmState ? { ...base.algorithmState, ...raw.algorithmState } : base.algorithmState,
        vpnAuditLog: Array.isArray(raw.vpnAuditLog) ? raw.vpnAuditLog.slice(0, MAX_AUDIT_LOG) : [],
        blockedAttemptsTotal: typeof raw.blockedAttemptsTotal === 'number' ? raw.blockedAttemptsTotal : 0,
      };
      this.ensure0600();
      return loaded;
    } catch {
      const empty = createEmptyShipState();
      this.state = empty;
      this.save();
      return empty;
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      fs.mkdirSync(dir, { recursive: true });
      this.state.updatedAt = new Date().toISOString();
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, this.filePath);
      this.ensure0600();
    } catch {
      // Keep running in memory if FS is read-only
    }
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
