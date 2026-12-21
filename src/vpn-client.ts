import type {
  ChatTarget,
  OnboardComputerTelemetry,
  ShipMessage,
  ShipTelemetry,
  VpnDecryptedResponsePayload,
  VpnPacketLogEntry,
  VpnTunnelPublicState,
} from './app-types';

const VPN_HKDF_SALT = new TextEncoder().encode('ship-2809-vpn-e2e-salt-v1');

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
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
  private seq = 0;

  isConnected(): boolean {
    return Boolean(this.tunnelId && this.aesKey);
  }

  getTunnelId(): string | null {
    return this.tunnelId;
  }

  async connect(): Promise<HandshakeBootstrapResponse> {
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

    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Nie udało się zestawić tunelu VPN End-to-End.');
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
    const hkdfKey = await window.crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
    const aesKey = await window.crypto.subtle.deriveKey(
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
      };
      messages = Array.isArray(parsedBoot.messages) ? parsedBoot.messages : [];
      auditLog = Array.isArray(parsedBoot.auditLog) ? parsedBoot.auditLog : [];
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
    this.tunnelId = null;
    this.aesKey = null;
    this.seq = 0;

    const res = await fetch('/api/vpn/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transport: 'vpn-e2e', tunnelId: id }),
    });
    const data = await res.json();
    return data.tunnel || null;
  }

  async sendEncryptedAction(
    target: ChatTarget,
    action: Record<string, unknown>
  ): Promise<VpnDecryptedResponsePayload> {
    if (!this.tunnelId || !this.aesKey) {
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

    const data = await res.json();
    if (!res.ok || !data.ok || !data.packet) {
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
    const res = await fetch(trapPath, {
      method: 'GET',
      headers: { 'x-honeypot-selftest': '1' },
    });
    const text = await res.text().catch(() => '');
    return {
      status: res.status,
      path: trapPath,
      preview: text.trim().slice(0, 120) || `HTTP ${res.status}`,
    };
  }
}
