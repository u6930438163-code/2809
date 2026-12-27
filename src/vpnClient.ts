import type {
  ChatAttachmentMeta,
  ChatTarget,
  OnboardComputerTelemetry,
  ShipMessage,
  ShipTelemetry,
  VpnDecryptedResponsePayload,
  VpnPacketLogEntry,
  VpnTunnelPublicState,
} from './types';

const VPN_HKDF_SALT = new TextEncoder().encode('ship-2809-vpn-e2e-salt-v1');
export const CLIENT_UPLOAD_CHUNK_BYTES = 6 * 1024 * 1024; // 6 MiB raw per encrypted VPN frame
const SAFE_THUMBNAIL_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

function toBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    let bin = '';
    for (let j = 0; j < slice.length; j += 1) {
      bin += String.fromCharCode(slice[j]);
    }
    parts.push(bin);
  }
  return btoa(parts.join(''));
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function createUploadId(): string {
  const bytes = window.crypto.getRandomValues(new Uint8Array(12));
  let hex = 'upl_';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function generateSafeImageThumbnail(file: File): Promise<string | undefined> {
  const mime = (file.type || '').toLowerCase();
  if (!SAFE_THUMBNAIL_MIMES.has(mime)) return undefined;
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = objectUrl;
    });
    const maxDim = 280;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    return dataUrl.length <= 80_000 ? dataUrl : undefined;
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface HandshakeBootstrapResponse {
  tunnel: VpnTunnelPublicState;
  shipTelemetry: ShipTelemetry;
  computerTelemetry: OnboardComputerTelemetry;
  messages: ShipMessage[];
  auditLog: VpnPacketLogEntry[];
}

export class ClientVpnTunnel {
  private tunnelId: string | null = null;
  private aesKey: CryptoKey | null = null;
  private honeypotSelfTestToken: string | null = null;
  private seq = 0;
  private manuallyDisconnected = false;
  private connectPromise: Promise<HandshakeBootstrapResponse> | null = null;

  isConnected(): boolean {
    return Boolean(this.tunnelId && this.aesKey);
  }

  isManuallyDisconnected(): boolean {
    return this.manuallyDisconnected;
  }

  getTunnelId(): string | null {
    return this.tunnelId;
  }

  async connect(): Promise<HandshakeBootstrapResponse> {
    if (this.connectPromise) {
      return this.connectPromise;
    }
    this.manuallyDisconnected = false;
    const promise = this.performConnect().finally(() => {
      if (this.connectPromise === promise) {
        this.connectPromise = null;
      }
    });
    this.connectPromise = promise;
    return promise;
  }

  private async performConnect(): Promise<HandshakeBootstrapResponse> {
    if (!window.crypto?.subtle) {
      throw new Error('Przeglądarka nie obsługuje Web Crypto API wymaganego dla tunelu VPN End-to-End.');
    }

    const clientKp = await window.crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    );
    const clientRaw = new Uint8Array(await window.crypto.subtle.exportKey('raw', clientKp.publicKey));

    const res = await fetch('/api/vpn/handshake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transport: 'vpn-e2e',
        clientPublicKeyB64: toBase64(clientRaw),
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Nie udało się zestawić tunelu VPN End-to-End (HTTP ${res.status}).`);
    }

    const serverRaw = fromBase64(data.serverPublicKeyB64);
    const serverPub = await window.crypto.subtle.importKey(
      'raw',
      serverRaw,
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      []
    );
    const sharedBits = await window.crypto.subtle.deriveBits(
      { name: 'ECDH', public: serverPub },
      clientKp.privateKey,
      256
    );

    const tunnelId: string = data.tunnel.tunnelId;
    let aesKey: CryptoKey;
    try {
      const hkdfKey = await window.crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
      aesKey = await window.crypto.subtle.deriveKey(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: VPN_HKDF_SALT,
          info: new TextEncoder().encode(`ship-2809-tunnel:${tunnelId}`),
        },
        hkdfKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    } finally {
      new Uint8Array(sharedBits).fill(0);
    }

    this.tunnelId = tunnelId;
    this.aesKey = aesKey;
    this.seq = 0;

    let messages: ShipMessage[] = [];
    let auditLog: VpnPacketLogEntry[] = [];

    if (data.encryptedBootstrap && typeof data.encryptedBootstrap === 'object') {
      const boot = data.encryptedBootstrap as {
        transport: string;
        tunnelId: string;
        seq: number;
        iv: string;
        ciphertext: string;
        target: ChatTarget;
      };
      if (boot.transport !== 'vpn-e2e' || boot.tunnelId !== tunnelId) {
        throw new Error('Nieprawidłowa zaszyfrowana ramka startowa spoza tunelu VPN E2E.');
      }
      const bootAad = new TextEncoder().encode(`${boot.tunnelId}:s2c:${boot.seq}:${boot.target}`);
      const decryptedBoot = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromBase64(boot.iv), additionalData: bootAad, tagLength: 128 },
        aesKey,
        fromBase64(boot.ciphertext)
      );
      const parsedBoot = JSON.parse(new TextDecoder().decode(decryptedBoot)) as {
        messages?: ShipMessage[];
        auditLog?: VpnPacketLogEntry[];
        honeypotSelfTestToken?: string;
      };
      messages = Array.isArray(parsedBoot.messages) ? parsedBoot.messages : [];
      auditLog = Array.isArray(parsedBoot.auditLog) ? parsedBoot.auditLog : [];
      this.honeypotSelfTestToken =
        typeof parsedBoot.honeypotSelfTestToken === 'string' && parsedBoot.honeypotSelfTestToken.trim()
          ? parsedBoot.honeypotSelfTestToken.trim()
          : null;
    } else {
      messages = Array.isArray(data.messages) ? data.messages : [];
      auditLog = Array.isArray(data.auditLog) ? data.auditLog : [];
    }

    return {
      tunnel: data.tunnel,
      shipTelemetry: data.shipTelemetry,
      computerTelemetry: data.computerTelemetry,
      messages,
      auditLog,
    };
  }

  async disconnect(): Promise<VpnTunnelPublicState | null> {
    const id = this.tunnelId;
    this.manuallyDisconnected = true;
    this.tunnelId = null;
    this.aesKey = null;
    this.honeypotSelfTestToken = null;
    this.seq = 0;

    const res = await fetch('/api/vpn/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transport: 'vpn-e2e', tunnelId: id }),
    });
    const data = await res.json().catch(() => ({}));
    return data.tunnel || null;
  }

  // Keep the tunnel sequence ordered when a snapshot races a user command.
  private pending: Promise<void> = Promise.resolve();
  sendEncryptedAction(target: ChatTarget, action: Record<string, unknown>, allowReconnect = true) {
    const result = this.pending.then(() => this.transmit(target, action, allowReconnect));
    this.pending = result.then(() => undefined, () => undefined);
    return result;
  }

  private async transmit(
    target: ChatTarget,
    action: Record<string, unknown>,
    allowReconnect = true
  ): Promise<VpnDecryptedResponsePayload> {
    if (!this.tunnelId || !this.aesKey) {
      if (allowReconnect && !this.manuallyDisconnected) {
        await this.connect();
        return this.transmit(target, action, false);
      }
      throw new Error('Tunel VPN E2E jest rozłączony — połączenie zablokowane.');
    }

    this.seq += 1;
    const currentSeq = this.seq;
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const aad = new TextEncoder().encode(`${this.tunnelId}:c2s:${currentSeq}:${target}`);
    const plaintext = new TextEncoder().encode(JSON.stringify(action));

    const cipherBuf = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
      this.aesKey,
      plaintext
    );

    const res = await fetch('/api/vpn/packet', {
      signal: action.kind === 'sync_snapshot' ? AbortSignal.timeout(12000) : undefined,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transport: 'vpn-e2e',
        tunnelId: this.tunnelId,
        seq: currentSeq,
        iv: toBase64(iv),
        ciphertext: toBase64(new Uint8Array(cipherBuf)),
        target,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok || !data.packet) {
      if (
        allowReconnect &&
        !this.manuallyDisconnected &&
        res.status === 403 &&
        data.code === 'VPN_TUNNEL_OFFLINE'
      ) {
        await this.connect();
        return this.transmit(target, action, false);
      }
      throw new Error(data.error || `Pakiet VPN odrzucony (HTTP ${res.status}).`);
    }

    const reply = data.packet as {
      transport: string;
      tunnelId: string;
      seq: number;
      iv: string;
      ciphertext: string;
      target: ChatTarget;
    };

    if (reply.transport !== 'vpn-e2e' || reply.tunnelId !== this.tunnelId) {
      throw new Error('Nieprawidłowa ramka odpowiedzi spoza aktywnego tunelu VPN E2E.');
    }

    const replyAad = new TextEncoder().encode(`${reply.tunnelId}:s2c:${reply.seq}:${reply.target}`);
    const decryptedBuf = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(reply.iv), additionalData: replyAad, tagLength: 128 },
      this.aesKey,
      fromBase64(reply.ciphertext)
    );

    return JSON.parse(new TextDecoder().decode(decryptedBuf)) as VpnDecryptedResponsePayload;
  }

  async uploadAttachment(
    target: ChatTarget,
    file: File,
    onProgress?: (pct: number) => void
  ): Promise<ChatAttachmentMeta> {
    if (!this.tunnelId || !this.aesKey) {
      throw new Error('Tunel VPN E2E jest rozłączony — przesyłanie zablokowane.');
    }

    const uploadId = createUploadId();
    const totalChunks = Math.max(1, Math.ceil(file.size / CLIENT_UPLOAD_CHUNK_BYTES));
    const previewDataUrl = await generateSafeImageThumbnail(file);
    let finalMeta: ChatAttachmentMeta | undefined;

    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
      const start = chunkIndex * CLIENT_UPLOAD_CHUNK_BYTES;
      const end = Math.min(file.size, start + CLIENT_UPLOAD_CHUNK_BYTES);
      const sliceBuf = await file.slice(start, end).arrayBuffer();
      const dataB64 = toBase64(new Uint8Array(sliceBuf));

      const res = await this.sendEncryptedAction(target, {
        kind: 'upload_chunk',
        uploadId,
        chunkIndex,
        totalChunks,
        name: file.name || 'plik.bin',
        mimeType: file.type || '',
        sizeBytes: file.size,
        dataB64,
        ...(chunkIndex === 0 && previewDataUrl ? { previewDataUrl } : {}),
        target,
      });

      onProgress?.(Math.round(((chunkIndex + 1) / totalChunks) * 100));
      if (res.uploadAck?.complete && res.uploadAck.attachment) {
        finalMeta = res.uploadAck.attachment;
      }
    }

    if (!finalMeta) {
      throw new Error(`Serwer nie potwierdził zakończenia odbioru pliku "${file.name}".`);
    }
    return finalMeta;
  }

  async testNonVpnBlocked(): Promise<{ status: number; error: string }> {
    const res = await fetch('/api/chat/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transport: 'cleartext', text: 'test-bypass' }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      status: res.status,
      error: data.error || `HTTP ${res.status}`,
    };
  }

  async testHoneypotTrap(
    trapPath: '/.env' | '/api/debug/keys' | '/wp-login.php' = '/.env'
  ): Promise<{ status: number; path: string; preview: string }> {
    const headers: Record<string, string> = {};
    if (this.honeypotSelfTestToken) {
      headers['x-honeypot-selftest'] = this.honeypotSelfTestToken;
    }
    const res = await fetch(trapPath, {
      method: 'GET',
      headers,
    });
    const text = await res.text().catch(() => '');
    return {
      status: res.status,
      path: trapPath,
      preview: text.trim().slice(0, 120) || `HTTP ${res.status}`,
    };
  }
}
