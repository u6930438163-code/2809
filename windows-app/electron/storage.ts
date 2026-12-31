import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AppSettingsPublic,
  AppSettingsStored,
  AppSettingsUpdate,
  ChatSession,
} from '../shared/types';

export interface SecretCryptoAdapter {
  isDpapiAvailable(): boolean;
  encrypt(plain: string): string;
  decrypt(encoded: string): string;
}

/**
 * Fallback obfuscation when Electron safeStorage (Windows DPAPI) is unavailable
 * (e.g., headless tests or non-desktop Linux environments).
 */
export function createFallbackCrypto(machineSeed?: string): SecretCryptoAdapter {
  const seed = machineSeed ?? `${os.hostname()}:${os.userInfo().username}:bastilla-2810`;
  const key = crypto.createHash('sha256').update(seed).digest();

  return {
    isDpapiAvailable: () => false,
    encrypt(plain: string): string {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return `fb1:${Buffer.concat([iv, tag, enc]).toString('base64')}`;
    },
    decrypt(encoded: string): string {
      if (!encoded.startsWith('fb1:')) return '';
      const raw = Buffer.from(encoded.slice(4), 'base64');
      if (raw.length < 28) return '';
      const iv = raw.subarray(0, 12);
      const tag = raw.subarray(12, 28);
      const data = raw.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    },
  };
}

export function createElectronSafeStorageAdapter(safeStorage: {
  isEncryptionAvailable: () => boolean;
  encryptString: (plain: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
}): SecretCryptoAdapter {
  const fallback = createFallbackCrypto();

  return {
    isDpapiAvailable(): boolean {
      try {
        return safeStorage.isEncryptionAvailable();
      } catch {
        return false;
      }
    },
    encrypt(plain: string): string {
      try {
        if (safeStorage.isEncryptionAvailable()) {
          const buf = safeStorage.encryptString(plain);
          return `dpapi:${buf.toString('base64')}`;
        }
      } catch {
        // Fallback below
      }
      return fallback.encrypt(plain);
    },
    decrypt(encoded: string): string {
      if (!encoded) return '';
      if (encoded.startsWith('dpapi:')) {
        try {
          if (safeStorage.isEncryptionAvailable()) {
            return safeStorage.decryptString(Buffer.from(encoded.slice(6), 'base64'));
          }
        } catch {
          return '';
        }
      }
      if (encoded.startsWith('fb1:')) {
        try {
          return fallback.decrypt(encoded);
        } catch {
          return '';
        }
      }
      return '';
    },
  };
}

export interface DecryptedSecrets {
  geminiApiKey: string;
  openaiApiKey: string;
  system2810Token: string;
}

export function defaultSettings(homeDir = os.homedir()): AppSettingsStored {
  return {
    provider: 'gemini',
    executionMode: 'confirm',
    workingDirectory: homeDir,
    geminiModel: 'gemini-2.5-flash',
    openaiBaseUrl: 'http://127.0.0.1:11434/v1',
    openaiModel: 'gpt-4o-mini',
    system2810Url: 'http://127.0.0.1:3000',
    minimizeToTray: true,
  };
}

export class DesktopStorage {
  private readonly settingsPath: string;
  private readonly sessionsPath: string;
  private readonly cryptoAdapter: SecretCryptoAdapter;

  constructor(private readonly dataDir: string, cryptoAdapter?: SecretCryptoAdapter) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.settingsPath = path.join(dataDir, 'settings.json');
    this.sessionsPath = path.join(dataDir, 'sessions.json');
    this.cryptoAdapter = cryptoAdapter ?? createFallbackCrypto();
  }

  private writeAtomic(filePath: string, data: unknown): void {
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  readStoredSettings(): AppSettingsStored {
    const base = defaultSettings();
    if (!fs.existsSync(this.settingsPath)) {
      return base;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8')) as Partial<AppSettingsStored>;
      return {
        ...base,
        ...parsed,
        provider:
          parsed.provider === 'gemini' || parsed.provider === 'openai' || parsed.provider === 'system2810'
            ? parsed.provider
            : base.provider,
        executionMode:
          parsed.executionMode === 'confirm' || parsed.executionMode === 'autonomous'
            ? parsed.executionMode
            : base.executionMode,
        workingDirectory:
          typeof parsed.workingDirectory === 'string' && parsed.workingDirectory.trim()
            ? parsed.workingDirectory.trim()
            : base.workingDirectory,
      };
    } catch {
      return base;
    }
  }

  getPublicSettings(): AppSettingsPublic {
    const s = this.readStoredSettings();
    const secrets = this.getSecrets();
    return {
      provider: s.provider,
      executionMode: s.executionMode,
      workingDirectory: s.workingDirectory,
      geminiModel: s.geminiModel,
      openaiBaseUrl: s.openaiBaseUrl,
      openaiModel: s.openaiModel,
      system2810Url: s.system2810Url,
      minimizeToTray: s.minimizeToTray,
      hasGeminiApiKey: secrets.geminiApiKey.length > 0,
      hasOpenaiApiKey: secrets.openaiApiKey.length > 0,
      hasSystem2810Token: secrets.system2810Token.length > 0,
      dpapiAvailable: this.cryptoAdapter.isDpapiAvailable(),
    };
  }

  getSecrets(): DecryptedSecrets {
    const s = this.readStoredSettings();
    return {
      geminiApiKey: s.geminiApiKeyEnc ? this.cryptoAdapter.decrypt(s.geminiApiKeyEnc) : '',
      openaiApiKey: s.openaiApiKeyEnc ? this.cryptoAdapter.decrypt(s.openaiApiKeyEnc) : '',
      system2810Token: s.system2810TokenEnc ? this.cryptoAdapter.decrypt(s.system2810TokenEnc) : '',
    };
  }

  updateSettings(patch: AppSettingsUpdate): AppSettingsPublic {
    const current = this.readStoredSettings();
    const next: AppSettingsStored = { ...current };

    if (patch.provider !== undefined) next.provider = patch.provider;
    if (patch.executionMode !== undefined) next.executionMode = patch.executionMode;
    if (patch.workingDirectory !== undefined && patch.workingDirectory.trim()) {
      next.workingDirectory = patch.workingDirectory.trim();
    }
    if (patch.geminiModel !== undefined && patch.geminiModel.trim()) {
      next.geminiModel = patch.geminiModel.trim();
    }
    if (patch.openaiBaseUrl !== undefined && patch.openaiBaseUrl.trim()) {
      next.openaiBaseUrl = patch.openaiBaseUrl.trim().replace(/\/+$/, '');
    }
    if (patch.openaiModel !== undefined && patch.openaiModel.trim()) {
      next.openaiModel = patch.openaiModel.trim();
    }
    if (patch.system2810Url !== undefined && patch.system2810Url.trim()) {
      next.system2810Url = patch.system2810Url.trim().replace(/\/+$/, '');
    }
    if (patch.minimizeToTray !== undefined) {
      next.minimizeToTray = Boolean(patch.minimizeToTray);
    }

    if (patch.geminiApiKey !== undefined) {
      const trimmed = patch.geminiApiKey.trim();
      next.geminiApiKeyEnc = trimmed ? this.cryptoAdapter.encrypt(trimmed) : undefined;
    }
    if (patch.openaiApiKey !== undefined) {
      const trimmed = patch.openaiApiKey.trim();
      next.openaiApiKeyEnc = trimmed ? this.cryptoAdapter.encrypt(trimmed) : undefined;
    }
    if (patch.system2810Token !== undefined) {
      const trimmed = patch.system2810Token.trim();
      next.system2810TokenEnc = trimmed ? this.cryptoAdapter.encrypt(trimmed) : undefined;
    }

    this.writeAtomic(this.settingsPath, next);
    return this.getPublicSettings();
  }

  listSessions(): ChatSession[] {
    if (!fs.existsSync(this.sessionsPath)) {
      return [];
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.sessionsPath, 'utf8'));
      if (!Array.isArray(parsed)) return [];
      return parsed as ChatSession[];
    } catch {
      return [];
    }
  }

  private saveSessions(sessions: ChatSession[]): void {
    this.writeAtomic(this.sessionsPath, sessions);
  }

  getSession(sessionId: string): ChatSession | undefined {
    return this.listSessions().find((s) => s.id === sessionId);
  }

  createSession(title = 'Nowa misja'): ChatSession {
    const now = new Date().toISOString();
    const session: ChatSession = {
      id: `sess-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      title: title.trim() || 'Nowa misja',
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    const sessions = [session, ...this.listSessions()];
    this.saveSessions(sessions);
    return session;
  }

  upsertSession(session: ChatSession): ChatSession {
    const sessions = this.listSessions();
    const updated: ChatSession = {
      ...session,
      updatedAt: new Date().toISOString(),
    };
    const idx = sessions.findIndex((s) => s.id === session.id);
    if (idx >= 0) {
      sessions[idx] = updated;
    } else {
      sessions.unshift(updated);
    }
    sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    this.saveSessions(sessions);
    return updated;
  }

  deleteSession(sessionId: string): ChatSession[] {
    const remaining = this.listSessions().filter((s) => s.id !== sessionId);
    this.saveSessions(remaining);
    return remaining;
  }

  formatSessionAsMarkdown(session: ChatSession): string {
    const lines: string[] = [
      `# ${session.title}`,
      '',
      `- **Aplikacja:** Bastilla Mitek Desktop (SYSTEM 2810)`,
      `- **Utworzono:** ${session.createdAt}`,
      `- **Zaktualizowano:** ${session.updatedAt}`,
      '',
      '---',
      '',
    ];

    for (const msg of session.messages) {
      const label =
        msg.role === 'user'
          ? 'Operator'
          : msg.role === 'assistant'
            ? `Bastilla Mitek${msg.model ? ` (${msg.model})` : ''}`
            : 'System';
      lines.push(`## ${label} — \`${msg.timestamp}\``);
      lines.push('');
      if (msg.content) {
        lines.push(msg.content);
        lines.push('');
      }
      if (msg.toolCalls && msg.toolCalls.length > 0) {
        for (const tc of msg.toolCalls) {
          lines.push(`### Narzędzie: \`${tc.toolName}\` (${tc.status})`);
          lines.push('');
          lines.push('```text');
          lines.push(tc.commandPreview);
          lines.push('```');
          if (tc.stdout) {
            lines.push('**STDOUT:**');
            lines.push('```text');
            lines.push(tc.stdout);
            lines.push('```');
          }
          if (tc.stderr) {
            lines.push('**STDERR:**');
            lines.push('```text');
            lines.push(tc.stderr);
            lines.push('```');
          }
          lines.push('');
        }
      }
    }

    return lines.join('\n');
  }
}
