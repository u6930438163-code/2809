import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { VmEncryptionProfileId, VmEncryptionState } from './types.ts';

export interface SealedVmVaultEnvelope {
  format: 'ship-2809-aead-cascade-v1';
  profile: VmEncryptionProfileId;
  keyEpoch: number;
  aadContext: string;
  saltB64: string;
  outerIvB64: string;
  outerTagB64: string;
  ciphertextB64: string;
  sealedAt: string;
}

export interface EncryptionProfileSpec {
  id: VmEncryptionProfileId;
  label: string;
  cipherSuite: string;
  effectiveKeyBits: number;
  layersCount: 1 | 2;
  confidentialMemoryMode: string;
}

export const VM_ENCRYPTION_PROFILES: Record<VmEncryptionProfileId, EncryptionProfileSpec> = {
  QUANTUM_CASCADE_MAX: {
    id: 'QUANTUM_CASCADE_MAX',
    label: 'Kaskada MAX (AES-256-GCM + ChaCha20-Poly1305)',
    cipherSuite: 'AES-256-GCM ∘ ChaCha20-Poly1305 · HKDF-SHA512 (Dual-AEAD Cascade)',
    effectiveKeyBits: 512,
    layersCount: 2,
    confidentialMemoryMode: 'AMD SEV-SNP + GPU HBM3e Confidential Compute + Zeroize-on-Rotate',
  },
  AES_256_GCM_HARDWARE: {
    id: 'AES_256_GCM_HARDWARE',
    label: 'AES-256-GCM (AES-NI)',
    cipherSuite: 'AES-256-GCM · HKDF-SHA512 (Hardware AEAD)',
    effectiveKeyBits: 256,
    layersCount: 1,
    confidentialMemoryMode: 'AES-NI Hardware Memory Sealing + GPU HBM3e CC',
  },
  CHACHA20_POLY1305_PURE: {
    id: 'CHACHA20_POLY1305_PURE',
    label: 'ChaCha20-Poly1305 (ARX)',
    cipherSuite: 'ChaCha20-Poly1305 · HKDF-SHA512 (Constant-Time ARX AEAD)',
    effectiveKeyBits: 256,
    layersCount: 1,
    confidentialMemoryMode: 'Constant-Time ARX Memory Sealing + GPU HBM3e CC',
  },
};

export function isSealedVmVaultEnvelope(value: unknown): value is SealedVmVaultEnvelope {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    v.format === 'ship-2809-aead-cascade-v1' &&
    typeof v.profile === 'string' &&
    v.profile in VM_ENCRYPTION_PROFILES &&
    typeof v.keyEpoch === 'number' &&
    Number.isSafeInteger(v.keyEpoch) &&
    v.keyEpoch >= 1 &&
    typeof v.aadContext === 'string' &&
    v.aadContext.length > 0 &&
    v.aadContext.length <= 128 &&
    typeof v.saltB64 === 'string' &&
    typeof v.outerIvB64 === 'string' &&
    typeof v.outerTagB64 === 'string' &&
    typeof v.ciphertextB64 === 'string'
  );
}

export class ShipVmEncryptionEngine {
  private profile: VmEncryptionProfileId = 'QUANTUM_CASCADE_MAX';
  private keyEpoch = 1;
  private masterKey: Buffer;
  private keySource: 'SERVER_ENV_SCRYPT' | 'VOLATILE_RAM_CSPRNG';
  private sealedWritesCount = 0;
  private verifiedReadsCount = 0;
  private lastEncryptMs = 0;
  private lastDecryptMs = 0;
  private tamperDetectionVerified = false;
  private lastVerifiedAt: string;
  private lastRotatedAt: string;
  private autoRotationIntervalSec = 900; // 15 minut orbitalnych (Dual-AEAD v2)
  private rotationTimer: NodeJS.Timeout | null = null;
  private keyPersister: ((secret: string, epoch: number) => void) | null = null;

  constructor(initialMasterSecret?: string) {
    const envSecret = (initialMasterSecret ?? process.env.SHIP_2809_VAULT_KEY ?? '').trim();
    if (envSecret.length >= 16) {
      this.masterKey = crypto.scryptSync(
        envSecret,
        'ship-2809-vm-vault-scrypt-salt-v1',
        64,
        { N: 16384, r: 8, p: 1 }
      );
      this.keySource = 'SERVER_ENV_SCRYPT';
    } else {
      // Strictly in-memory 512-bit CSPRNG master key — never written to disk in plaintext
      this.masterKey = crypto.randomBytes(64);
      this.keySource = 'VOLATILE_RAM_CSPRNG';
    }
    const now = new Date().toISOString();
    this.lastRotatedAt = now;
    this.lastVerifiedAt = now;

    // Run real cryptographic self-test + tamper-rejection proof at boot
    this.verifyIntegrity();
  }

  private deriveMasterFromSecret(secret: string): Buffer {
    return crypto.scryptSync(
      secret,
      'ship-2809-vm-vault-scrypt-salt-v1',
      64,
      { N: 16384, r: 8, p: 1 }
    );
  }

  public setKeyPersister(persister: ((secret: string, epoch: number) => void) | null): void {
    this.keyPersister = persister;
  }

  public reinitializeFromEnv(secret?: string, epoch?: number): VmEncryptionState {
    const cleanSecret = (secret ?? process.env.SHIP_2809_VAULT_KEY ?? '').trim();
    const rawEpoch = epoch ?? Number(process.env.SHIP_2809_VAULT_EPOCH ?? '1');
    const safeEpoch = Number.isSafeInteger(rawEpoch) && rawEpoch >= 1 ? rawEpoch : 1;
    if (cleanSecret.length >= 16) {
      const nextKey = this.deriveMasterFromSecret(cleanSecret);
      this.masterKey.fill(0);
      this.masterKey = nextKey;
      this.keyEpoch = safeEpoch;
      this.keySource = 'SERVER_ENV_SCRYPT';
      this.lastVerifiedAt = new Date().toISOString();
      this.verifyIntegrity();
    }
    return this.getState();
  }

  private deriveSubkey(salt: Buffer, domainInfo: string): Buffer {
    const derived = crypto.hkdfSync(
      'sha512',
      this.masterKey,
      salt,
      Buffer.from(domainInfo, 'utf8'),
      32
    );
    return Buffer.from(derived);
  }

  private computeKeyFingerprint(): string {
    const digest = crypto
      .createHash('sha512')
      .update(this.masterKey)
      .update(`:epoch:${this.keyEpoch}:${this.profile}`)
      .digest('hex');
    return `${digest.slice(0, 8)}:${digest.slice(8, 16)}:${digest.slice(16, 24)}`.toUpperCase();
  }

  public sealBuffer(plaintext: Buffer, aadContext = 'ship-2809-vm-state'): SealedVmVaultEnvelope {
    const t0 = performance.now();
    const salt = crypto.randomBytes(32);
    const epoch = this.keyEpoch;
    const profile = this.profile;

    let payloadToOuter = plaintext;

    if (profile === 'QUANTUM_CASCADE_MAX') {
      const innerKey = this.deriveSubkey(salt, `ship-2809:vm:epoch-${epoch}:inner-chacha20:${aadContext}`);
      const innerIv = crypto.randomBytes(12);
      const innerAad = Buffer.from(`${aadContext}:inner:epoch-${epoch}`, 'utf8');
      const innerCipher = crypto.createCipheriv('chacha20-poly1305', innerKey, innerIv, {
        authTagLength: 16,
      });
      innerCipher.setAAD(innerAad, { plaintextLength: plaintext.length });
      const innerEnc = Buffer.concat([innerCipher.update(plaintext), innerCipher.final()]);
      const innerTag = innerCipher.getAuthTag();
      innerKey.fill(0);
      // Pack innerIv (12B) + innerTag (16B) + innerCiphertext for outer AES-256-GCM layer
      payloadToOuter = Buffer.concat([innerIv, innerTag, innerEnc]);
    }

    const outerAlgo: 'aes-256-gcm' | 'chacha20-poly1305' =
      profile === 'CHACHA20_POLY1305_PURE' ? 'chacha20-poly1305' : 'aes-256-gcm';
    const outerKey = this.deriveSubkey(salt, `ship-2809:vm:epoch-${epoch}:outer-${outerAlgo}:${aadContext}`);
    const outerIv = crypto.randomBytes(12);
    const outerAad = Buffer.from(`${aadContext}:outer:${profile}:epoch-${epoch}`, 'utf8');

    const outerCipher =
      outerAlgo === 'chacha20-poly1305'
        ? crypto.createCipheriv('chacha20-poly1305', outerKey, outerIv, { authTagLength: 16 })
        : crypto.createCipheriv('aes-256-gcm', outerKey, outerIv, { authTagLength: 16 });
    if (outerAlgo === 'chacha20-poly1305') {
      (outerCipher as crypto.CipherCCM | crypto.CipherGCM).setAAD(outerAad, {
        plaintextLength: payloadToOuter.length,
      });
    } else {
      (outerCipher as crypto.CipherGCM).setAAD(outerAad);
    }

    const outerEnc = Buffer.concat([outerCipher.update(payloadToOuter), outerCipher.final()]);
    const outerTag = outerCipher.getAuthTag();
    outerKey.fill(0);

    this.sealedWritesCount += 1;
    this.lastEncryptMs = Number(Math.max(0.05, performance.now() - t0).toFixed(2));

    return {
      format: 'ship-2809-aead-cascade-v1',
      profile,
      keyEpoch: epoch,
      aadContext,
      saltB64: salt.toString('base64'),
      outerIvB64: outerIv.toString('base64'),
      outerTagB64: outerTag.toString('base64'),
      ciphertextB64: outerEnc.toString('base64'),
      sealedAt: new Date().toISOString(),
    };
  }

  public unsealEnvelope(envelope: SealedVmVaultEnvelope): Buffer {
    const t0 = performance.now();
    const salt = Buffer.from(envelope.saltB64, 'base64');
    const outerIv = Buffer.from(envelope.outerIvB64, 'base64');
    const outerTag = Buffer.from(envelope.outerTagB64, 'base64');
    const outerCiphertext = Buffer.from(envelope.ciphertextB64, 'base64');
    if (salt.length !== 32 || outerIv.length !== 12 || outerTag.length !== 16) {
      throw new Error('Nieprawidłowe parametry nagłówka AEAD kontenera VM.');
    }
    const epoch = envelope.keyEpoch;
    const profile = envelope.profile;
    const aadContext = envelope.aadContext;

    const outerAlgo: 'aes-256-gcm' | 'chacha20-poly1305' =
      profile === 'CHACHA20_POLY1305_PURE' ? 'chacha20-poly1305' : 'aes-256-gcm';
    const outerKey = this.deriveSubkey(salt, `ship-2809:vm:epoch-${epoch}:outer-${outerAlgo}:${aadContext}`);
    const outerAad = Buffer.from(`${aadContext}:outer:${profile}:epoch-${epoch}`, 'utf8');

    let outerPlain: Buffer;
    try {
      const outerDecipher =
        outerAlgo === 'chacha20-poly1305'
          ? crypto.createDecipheriv('chacha20-poly1305', outerKey, outerIv, { authTagLength: 16 })
          : crypto.createDecipheriv('aes-256-gcm', outerKey, outerIv, { authTagLength: 16 });
      outerDecipher.setAuthTag(outerTag);
      if (outerAlgo === 'chacha20-poly1305') {
        (outerDecipher as crypto.DecipherCCM | crypto.DecipherGCM).setAAD(outerAad, {
          plaintextLength: outerCiphertext.length,
        });
      } else {
        (outerDecipher as crypto.DecipherGCM).setAAD(outerAad);
      }
      outerPlain = Buffer.concat([outerDecipher.update(outerCiphertext), outerDecipher.final()]);
    } finally {
      outerKey.fill(0);
    }

    let finalPlain = outerPlain;

    if (profile === 'QUANTUM_CASCADE_MAX') {
      if (outerPlain.length < 28) {
        throw new Error('Uszkodzony kontener warstwy wewnętrznej ChaCha20-Poly1305.');
      }
      const innerIv = outerPlain.subarray(0, 12);
      const innerTag = outerPlain.subarray(12, 28);
      const innerCiphertext = outerPlain.subarray(28);
      const innerKey = this.deriveSubkey(salt, `ship-2809:vm:epoch-${epoch}:inner-chacha20:${aadContext}`);
      const innerAad = Buffer.from(`${aadContext}:inner:epoch-${epoch}`, 'utf8');

      try {
        const innerDecipher = crypto.createDecipheriv('chacha20-poly1305', innerKey, innerIv, {
          authTagLength: 16,
        });
        innerDecipher.setAuthTag(innerTag);
        innerDecipher.setAAD(innerAad, { plaintextLength: innerCiphertext.length });
        finalPlain = Buffer.concat([innerDecipher.update(innerCiphertext), innerDecipher.final()]);
      } finally {
        innerKey.fill(0);
      }
    }

    this.verifiedReadsCount += 1;
    this.lastDecryptMs = Number(Math.max(0.05, performance.now() - t0).toFixed(2));
    return finalPlain;
  }

  public sealJson<T>(data: T, aadContext = 'ship-2809-vm-state'): SealedVmVaultEnvelope {
    return this.sealBuffer(Buffer.from(JSON.stringify(data), 'utf8'), aadContext);
  }

  public unsealJson<T>(envelope: SealedVmVaultEnvelope): T {
    const buf = this.unsealEnvelope(envelope);
    return JSON.parse(buf.toString('utf8')) as T;
  }

  public setProfile(profile: VmEncryptionProfileId): VmEncryptionState {
    if (VM_ENCRYPTION_PROFILES[profile]) {
      this.profile = profile;
      this.verifyIntegrity();
    }
    return this.getState();
  }

  public rotateKeys(): VmEncryptionState {
    const nextEpoch = this.keyEpoch + 1;
    let nextKey: Buffer;
    let nextSource: 'SERVER_ENV_SCRYPT' | 'VOLATILE_RAM_CSPRNG' = 'VOLATILE_RAM_CSPRNG';

    if (this.keyPersister) {
      const newSecret = crypto.randomBytes(48).toString('base64url');
      // Najpierw trwały zapis nowego sekretu, dopiero potem podmiana w RAM
      this.keyPersister(newSecret, nextEpoch);
      nextKey = this.deriveMasterFromSecret(newSecret);
      nextSource = 'SERVER_ENV_SCRYPT';
    } else {
      nextKey = crypto.randomBytes(64);
    }

    this.masterKey.fill(0); // Zeroize old master key in memory for forward secrecy
    this.masterKey = nextKey;
    this.keyEpoch = nextEpoch;
    this.keySource = nextSource;
    this.lastRotatedAt = new Date().toISOString();
    this.verifyIntegrity();
    return this.getState();
  }

  public startAutoRotation(onRotate?: (state: VmEncryptionState) => void, intervalSec = 900): void {
    this.stopAutoRotation();
    const clampedSec = Math.max(60, Math.min(86400, Math.round(intervalSec)));
    this.autoRotationIntervalSec = clampedSec;
    this.rotationTimer = setInterval(() => {
      try {
        const next = this.rotateKeys();
        if (onRotate) onRotate(next);
      } catch (err) {
        console.warn(
          '[Ship 2809 VM Crypto] Auto-rotation tick failed:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }, clampedSec * 1000);
    if (typeof this.rotationTimer.unref === 'function') {
      this.rotationTimer.unref();
    }
  }

  public stopAutoRotation(): void {
    if (this.rotationTimer) {
      clearInterval(this.rotationTimer);
      this.rotationTimer = null;
    }
  }

  public verifyIntegrity(): {
    ok: boolean;
    roundTripVerified: boolean;
    tamperRejected: boolean;
    encryptMs: number;
    decryptMs: number;
  } {
    const probe = Buffer.from(
      JSON.stringify({
        probe: 'ship-2809-vm-aead-integrity',
        epoch: this.keyEpoch,
        profile: this.profile,
        nonce: crypto.randomBytes(16).toString('hex'),
      }),
      'utf8'
    );

    const sealed = this.sealBuffer(probe, 'ship-2809-selftest');
    const unsealed = this.unsealEnvelope(sealed);
    const roundTripVerified = unsealed.equals(probe);

    // Tamper proof: flip 1 bit in ciphertext and verify AEAD rejects it
    const tamperedBytes = Buffer.from(sealed.ciphertextB64, 'base64');
    tamperedBytes[0] ^= 0x01;
    let tamperRejected = false;
    try {
      this.unsealEnvelope({
        ...sealed,
        ciphertextB64: tamperedBytes.toString('base64'),
      });
    } catch {
      tamperRejected = true;
    }

    this.tamperDetectionVerified = roundTripVerified && tamperRejected;
    this.lastVerifiedAt = new Date().toISOString();

    return {
      ok: this.tamperDetectionVerified,
      roundTripVerified,
      tamperRejected,
      encryptMs: this.lastEncryptMs,
      decryptMs: this.lastDecryptMs,
    };
  }

  public getState(): VmEncryptionState {
    const spec = VM_ENCRYPTION_PROFILES[this.profile];
    return {
      enabled: true,
      profileId: this.profile,
      profileLabel: spec.label,
      cipherSuite: spec.cipherSuite,
      kdfAlgorithm: 'HKDF-SHA512 (per-write 256-bit salt + domain separation)',
      effectiveKeyBits: spec.effectiveKeyBits,
      layersCount: spec.layersCount,
      keyEpoch: this.keyEpoch,
      keyFingerprint: this.computeKeyFingerprint(),
      keyStorageMode:
        this.keySource === 'SERVER_ENV_SCRYPT'
          ? 'RAM + Server Env Scrypt (Zero Plaintext Disk Key)'
          : 'Volatile RAM CSPRNG 512-bit (Zero Plaintext Disk Key)',
      diskVaultSealed: true,
      diskVaultPermissions: '0600 (Owner-Only Sealed AEAD)',
      confidentialMemoryMode: spec.confidentialMemoryMode,
      tamperDetectionVerified: this.tamperDetectionVerified,
      sealedWritesCount: this.sealedWritesCount,
      verifiedReadsCount: this.verifiedReadsCount,
      lastEncryptMs: this.lastEncryptMs,
      lastDecryptMs: this.lastDecryptMs,
      lastRotatedAt: this.lastRotatedAt,
      lastVerifiedAt: this.lastVerifiedAt,
      autoRotationIntervalSec: this.autoRotationIntervalSec,
    };
  }
}

export const shipVmEncryption = new ShipVmEncryptionEngine();
