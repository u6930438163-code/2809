import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createElectronSafeStorageAdapter, DesktopStorage } from '../storage';

describe('DesktopStorage persistence & encrypted secrets', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-storage-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('persists sessions across storage instances and exports Markdown', () => {
    const store1 = new DesktopStorage(tmpDir);
    const created = store1.createSession('Misja Diagnostyczna');
    created.messages.push({
      id: 'm1',
      role: 'user',
      content: '/sysinfo',
      timestamp: '2026-12-31T12:00:00.000Z',
    });
    store1.upsertSession(created);

    const store2 = new DesktopStorage(tmpDir);
    const loaded = store2.listSessions();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].title).toBe('Misja Diagnostyczna');
    expect(loaded[0].messages).toHaveLength(1);

    const md = store2.formatSessionAsMarkdown(loaded[0]);
    expect(md).toContain('# Misja Diagnostyczna');
    expect(md).toContain('/sysinfo');

    const remaining = store2.deleteSession(created.id);
    expect(remaining).toHaveLength(0);
  });

  it('encrypts API keys via safeStorage adapter and never stores plaintext in settings.json', () => {
    const mockSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (plain: string) => Buffer.from(`DPAPI::${plain}`, 'utf8'),
      decryptString: (buf: Buffer) => buf.toString('utf8').replace(/^DPAPI::/, ''),
    };

    const adapter = createElectronSafeStorageAdapter(mockSafeStorage);
    const store = new DesktopStorage(tmpDir, adapter);

    const pub = store.updateSettings({
      provider: 'gemini',
      geminiApiKey: 'AIza-SUPER-SECRET-999',
      executionMode: 'autonomous',
    });

    expect(pub.dpapiAvailable).toBe(true);
    expect(pub.hasGeminiApiKey).toBe(true);
    expect(pub.executionMode).toBe('autonomous');

    const rawFile = fs.readFileSync(path.join(tmpDir, 'settings.json'), 'utf8');
    expect(rawFile).not.toContain('AIza-SUPER-SECRET-999');
    expect(rawFile).toContain('dpapi:');

    const secrets = store.getSecrets();
    expect(secrets.geminiApiKey).toBe('AIza-SUPER-SECRET-999');

    // Empty string clears stored secret
    const cleared = store.updateSettings({ geminiApiKey: '' });
    expect(cleared.hasGeminiApiKey).toBe(false);
    expect(store.getSecrets().geminiApiKey).toBe('');
  });
});
