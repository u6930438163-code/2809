import crypto, { webcrypto } from 'node:crypto';
import os from 'node:os';
import type {
  ChatTarget,
  HostNetworkInterfaceInfo,
  VpnEncryptedPacket,
  VpnEncryptedResponsePacket,
  VpnPacketLogEntry,
  VpnTunnelPublicState,
} from './types.ts';

const subtle = webcrypto.subtle;
const VPN_HKDF_SALT = new TextEncoder().encode('ship-2809-vpn-e2e-salt-v1');

export class VpnPolicyError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(code: string, message: string, statusCode = 403) {
    super(message);
    this.name = 'VpnPolicyError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const VPN_SESSION_IDLE_TTL_MS = 2 * 60 * 60 * 1000;
const VPN_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const VPN_PACKET_MAX_SKEW_MS = 5 * 60 * 1000;
const MAX_STORED_NONCES_PER_SESSION = 2048;
const MAX_ACTIVE_TUNNELS = 32;
const TUNNEL_ID_REGEX = /^vpn2809-[a-f0-9]{12}$/;
export const ALLOWED_CHANNELS: ReadonlySet<ChatTarget> = new Set(['chan_gpt_oss', 'chan_bastilla_mitek']);
const SOLE_ALLOWED_CHANNEL: ChatTarget = 'chan_gpt_oss';

interface ActiveTunnelSession {
  tunnelId: string;
  aesKey: webcrypto.CryptoKey;
  sessionTokenHash: Buffer;
  clientFingerprint: string;
  peerFingerprint: string;
  lastClientSeq: number;
  serverSeq: number;
  usedPacketNonces: Set<string>;
  txPackets: number;
  rxPackets: number;
  establishedAt: string;
  establishedAtMs: number;
  lastActivityAtMs: number;
  lastPacketAt: string | null;
}

function hashSessionToken(token: string): Buffer {
  return crypto.createHash('sha256').update(token, 'utf8').digest();
}

export function extractBearerToken(headerOrToken: string | undefined | null): string | null {
  if (!headerOrToken || typeof headerOrToken !== 'string') return null;
  const trimmed = headerOrToken.trim();
  if (!trimmed) return null;
  const bearerMatch = trimmed.match(/^Bearer\s+(.+)$/i);
  const raw = bearerMatch ? bearerMatch[1].trim() : trimmed;
  return raw.length >= 16 && raw.length <= 256 ? raw : null;
}

export function detectHostInterfaces(readInterfaces = os.networkInterfaces): HostNetworkInterfaceInfo[] {
  let ifaces: ReturnType<typeof os.networkInterfaces>;
  try {
    ifaces = readInterfaces();
  } catch {
    // Restricted hosts may deny interface enumeration. Telemetry is optional.
    return [];
  }
  const list: HostNetworkInterfaceInfo[] = [];
  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.internal) continue;
      list.push({
        name,
        address: entry.address,
        family: entry.family,
        isTunnel: /^(wg|tun|tap|utun|ipsec|tailscale|ppp)/i.test(name),
      });
    }
  }
  return list;
}

export function getExternalWireGuardConfig(): {
  configured: boolean;
  endpoint: string | null;
} {
  const endpoint = (process.env.SHIP_2809_VPN_ENDPOINT || process.env.SHIP_2809_WG_ENDPOINT || '').trim();
  return {
    configured: Boolean(endpoint),
    endpoint: endpoint || null,
  };
}

export async function sha256Fingerprint(bytes: Uint8Array): Promise<string> {
  const digest = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(':');
}

export function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

export function fromBase64(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function isLoopbackHost(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '[::1]'
  );
}

export function isTrustedOrigin(originHeader: string | undefined, hostHeader: string | undefined, forwardedHost?: string): boolean {
  if (!originHeader) return true;
  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  const allowedHosts = [hostHeader, forwardedHost]
    .filter((v): v is string => Boolean(v && v.trim()))
    .flatMap((v) =>
      v.split(',').map((s) => {
        const clean = s.trim().toLowerCase();
        if (clean.startsWith('[')) {
          const endIdx = clean.indexOf(']');
          return endIdx > 0 ? clean.slice(0, endIdx + 1) : clean;
        }
        return clean.split(':')[0];
      })
    );

  if (allowedHosts.includes(hostname)) return true;

  // Allow loopback origins only when the server itself is accessed via loopback or without a host header
  if (isLoopbackHost(hostname) && (allowedHosts.length === 0 || allowedHosts.some((h) => isLoopbackHost(h)))) {
    return true;
  }

  const envUrls = [process.env.APP_URL, process.env.SHARED_APP_URL]
    .map((v) => (v || '').trim())
    .filter(Boolean);
  for (const rawUrl of envUrls) {
    try {
      const parsedEnvHost = new URL(rawUrl).hostname.toLowerCase();
      if (parsedEnvHost === hostname) return true;
      if (parsedEnvHost.startsWith('ais-dev-') && `ais-pre-${parsedEnvHost.slice('ais-dev-'.length)}` === hostname) {
        return true;
      }
      if (parsedEnvHost.startsWith('ais-pre-') && `ais-dev-${parsedEnvHost.slice('ais-pre-'.length)}` === hostname) {
        return true;
      }
    } catch {
      // ignore invalid env URL
    }
  }
  return false;
}

export function isStrictBrowserOrigin(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  forwardedHost?: string
): boolean {
  if (!originHeader || !originHeader.trim()) return false;
  return isTrustedOrigin(originHeader, hostHeader, forwardedHost);
}

export function isNonVpnConnectionAttempt(params: {
  path?: string;
  transport?: unknown;
  bypassVpn?: unknown;
  cleartext?: unknown;
  mode?: unknown;
}): { blocked: boolean; reason: string } {
  const path = (params.path || '').toLowerCase();
  const forbiddenLegacyPaths = [
    '/chat/send',
    '/terminal',
    '/exec',
    '/files',
    '/subagent',
    '/subagents',
    '/si97',
    '/integrations',
  ];
  if (forbiddenLegacyPaths.some((p) => path === p || path.startsWith(`${p}/`))) {
    return {
      blocked: true,
      reason: `Kanał ${path} jest trwale zablokowany — jedyną dozwoloną drogą łączności jest szyfrowany tunel VPN E2E.`,
    };
  }
  if (params.bypassVpn === true || params.cleartext === true || params.mode === 'direct' || params.mode === 'cleartext') {
    return {
      blocked: true,
      reason: 'Odrzucono połączenie nieszyfrowane (direct/cleartext): wymagany tunel VPN End-to-End.',
    };
  }
  if (params.transport !== undefined && params.transport !== 'vpn-e2e') {
    return {
      blocked: true,
      reason: `Niedozwolony transport "${String(params.transport)}" — aktywna polityka VPN-only (vpn-e2e).`,
    };
  }
  return { blocked: false, reason: '' };
}

export class VpnEndToEndGateway {
  private readonly tunnels = new Map<string, ActiveTunnelSession>();
  private latestTunnelId: string | null = null;
  private blockedAttempts = 0;
  private readonly onAudit?: (entry: VpnPacketLogEntry) => void;

  constructor(options?: { initialBlockedAttempts?: number; onAudit?: (entry: VpnPacketLogEntry) => void }) {
    this.blockedAttempts = options?.initialBlockedAttempts ?? 0;
    this.onAudit = options?.onAudit;
  }

  private recordAudit(entry: Omit<VpnPacketLogEntry, 'id' | 'ts'>): VpnPacketLogEntry {
    const full: VpnPacketLogEntry = {
      id: `vpn-${crypto.randomBytes(4).toString('hex')}`,
      ts: new Date().toISOString(),
      ...entry,
    };
    this.onAudit?.(full);
    return full;
  }

  recordBlockedAttempt(reason: string, target = 'non-vpn', seq = 0): VpnPacketLogEntry {
    this.blockedAttempts += 1;
    return this.recordAudit({
      direction: 'blocked',
      tunnelId: this.latestTunnelId || 'none',
      seq,
      target,
      bytes: 0,
      status: 'rejected',
      reason,
    });
  }

  private purgeExpiredTunnels(nowMs = Date.now()): void {
    for (const [id, session] of this.tunnels.entries()) {
      if (
        nowMs - session.lastActivityAtMs > VPN_SESSION_IDLE_TTL_MS ||
        nowMs - session.establishedAtMs > VPN_SESSION_MAX_AGE_MS
      ) {
        this.tunnels.delete(id);
        if (this.latestTunnelId === id) {
          this.latestTunnelId = null;
        }
      }
    }
  }

  private getValidSession(tunnelId: string, nowMs = Date.now()): ActiveTunnelSession | undefined {
    if (!tunnelId || !TUNNEL_ID_REGEX.test(tunnelId)) return undefined;
    const session = this.tunnels.get(tunnelId);
    if (!session) return undefined;
    if (
      nowMs - session.lastActivityAtMs > VPN_SESSION_IDLE_TTL_MS ||
      nowMs - session.establishedAtMs > VPN_SESSION_MAX_AGE_MS
    ) {
      this.tunnels.delete(tunnelId);
      if (this.latestTunnelId === tunnelId) {
        this.latestTunnelId = null;
      }
      return undefined;
    }
    return session;
  }

  authenticateSession(tunnelId: string, headerOrToken: string | undefined | null): ActiveTunnelSession | null {
    const token = extractBearerToken(headerOrToken);
    if (!token) return null;
    const session = this.getValidSession(tunnelId);
    if (!session) return null;
    const candidateHash = hashSessionToken(token);
    if (candidateHash.length !== session.sessionTokenHash.length) return null;
    return crypto.timingSafeEqual(candidateHash, session.sessionTokenHash) ? session : null;
  }

  authenticateBearerToken(headerOrToken: string | undefined | null): ActiveTunnelSession | null {
    const token = extractBearerToken(headerOrToken);
    if (!token) return null;
    const candidateHash = hashSessionToken(token);
    this.purgeExpiredTunnels();
    for (const session of this.tunnels.values()) {
      if (
        candidateHash.length === session.sessionTokenHash.length &&
        crypto.timingSafeEqual(candidateHash, session.sessionTokenHash)
      ) {
        return session;
      }
    }
    return null;
  }

  async performHandshake(clientPublicKeyB64: string): Promise<{
    tunnel: VpnTunnelPublicState;
    serverPublicKeyB64: string;
    sessionToken: string;
  }> {
    this.purgeExpiredTunnels();
    if (!clientPublicKeyB64 || typeof clientPublicKeyB64 !== 'string' || clientPublicKeyB64.length > 256) {
      this.recordBlockedAttempt('Brak lub nieprawidłowy rozmiar klucza publicznego ECDH P-256 podczas handshake VPN.');
      throw new VpnPolicyError('VPN_HANDSHAKE_INVALID', 'Brak lub nieprawidłowy klucz publiczny ECDH P-256.', 400);
    }

    const clientRaw = fromBase64(clientPublicKeyB64);
    if (clientRaw.length !== 65 || clientRaw[0] !== 0x04) {
      this.recordBlockedAttempt('Nieprawidłowy format klucza publicznego ECDH P-256.');
      throw new VpnPolicyError('VPN_HANDSHAKE_INVALID', 'Nieprawidłowy format klucza publicznego ECDH P-256.', 400);
    }

    const clientPubKey = await subtle.importKey(
      'raw',
      clientRaw,
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      []
    );

    const serverKeyPair = await subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    );

    const serverRaw = new Uint8Array(await subtle.exportKey('raw', serverKeyPair.publicKey));
    const sharedBits = await subtle.deriveBits(
      { name: 'ECDH', public: clientPubKey },
      serverKeyPair.privateKey,
      256
    );

    const tunnelId = `vpn2809-${crypto.randomBytes(6).toString('hex')}`;
    let aesKey: webcrypto.CryptoKey;
    try {
      const hkdfKey = await subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
      aesKey = await subtle.deriveKey(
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

    const clientFingerprint = await sha256Fingerprint(clientRaw);
    const peerFingerprint = await sha256Fingerprint(serverRaw);
    const sessionToken = crypto.randomBytes(32).toString('base64url');
    const sessionTokenHash = hashSessionToken(sessionToken);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const session: ActiveTunnelSession = {
      tunnelId,
      aesKey,
      sessionTokenHash,
      clientFingerprint,
      peerFingerprint,
      lastClientSeq: 0,
      serverSeq: 0,
      usedPacketNonces: new Set(),
      txPackets: 0,
      rxPackets: 0,
      establishedAt: nowIso,
      establishedAtMs: nowMs,
      lastActivityAtMs: nowMs,
      lastPacketAt: null,
    };

    // Bounded LRU of active tunnels
    if (this.tunnels.size >= MAX_ACTIVE_TUNNELS) {
      const oldestKey = this.tunnels.keys().next().value;
      if (oldestKey) this.tunnels.delete(oldestKey);
    }
    this.tunnels.set(tunnelId, session);
    this.latestTunnelId = tunnelId;

    this.recordAudit({
      direction: 'rx',
      tunnelId,
      seq: 0,
      target: 'handshake',
      bytes: clientRaw.length + serverRaw.length,
      status: 'verified',
      reason: `Zestawiono tunel VPN E2E (ECDH-P256 + HKDF-SHA256 + AES-256-GCM · ${peerFingerprint}).`,
    });

    return {
      tunnel: this.getPublicState(tunnelId),
      serverPublicKeyB64: toBase64(serverRaw),
      sessionToken,
    };
  }

  disconnectTunnel(tunnelId?: string): VpnTunnelPublicState {
    const id = tunnelId || this.latestTunnelId;
    if (id && this.tunnels.has(id)) {
      this.tunnels.delete(id);
      this.recordAudit({
        direction: 'tx',
        tunnelId: id,
        seq: 0,
        target: 'tunnel',
        bytes: 0,
        status: 'verified',
        reason: 'Tunel VPN E2E rozłączony przez operatora — łączność zewnętrzna zablokowana (fail-closed).',
      });
    }
    if (!id || id === this.latestTunnelId) {
      this.latestTunnelId = null;
    }
    const base = this.getPublicState();
    return {
      ...base,
      tunnelId: 'disconnected',
      status: 'disconnected',
      clientFingerprint: 'none',
      peerFingerprint: 'none',
      establishedAt: null,
    };
  }

  hasActiveTunnel(tunnelId: string): boolean {
    return Boolean(this.getValidSession(tunnelId));
  }

  async decryptPacket<T = unknown>(packet: VpnEncryptedPacket): Promise<{ payload: T; session: ActiveTunnelSession }> {
    if (!packet || typeof packet !== 'object') {
      this.recordBlockedAttempt('Pusty pakiet VPN.');
      throw new VpnPolicyError('VPN_PACKET_INVALID', 'Wymagany zaszyfrowany pakiet VPN E2E.', 403);
    }
    if (packet.transport !== 'vpn-e2e') {
      this.recordBlockedAttempt(`Próba użycia niedozwolonego transportu: ${String(packet.transport)}`, packet.target, packet.seq || 0);
      throw new VpnPolicyError('VPN_E2E_REQUIRED', 'Dostęp zablokowany (403): wymagany wyłącznie transport vpn-e2e.', 403);
    }
    if (!ALLOWED_CHANNELS.has(packet.target)) {
      this.recordBlockedAttempt(`Odrzucono niedozwolony kanał: ${String(packet.target)} (dozwolone: ${Array.from(ALLOWED_CHANNELS).join(', ')}).`, String(packet.target || 'unknown'), packet.seq || 0);
      throw new VpnPolicyError('CHANNEL_FORBIDDEN', `Dozwolonymi kanałami czatu są: ${Array.from(ALLOWED_CHANNELS).join(', ')}.`, 403);
    }

    const session = this.getValidSession(packet.tunnelId);
    if (!session) {
      this.recordBlockedAttempt('Pakiet odrzucony: brak aktywnego lub nieprzeterminowanego tunelu VPN E2E.', packet.target, packet.seq || 0);
      throw new VpnPolicyError('VPN_TUNNEL_OFFLINE', 'Tunel VPN E2E jest nieaktywny lub wygasł (403).', 403);
    }

    if (!Number.isSafeInteger(packet.seq) || packet.seq <= session.lastClientSeq) {
      this.recordBlockedAttempt(
        `Odrzucono powtórzony lub nieprawidłowy numer sekwencyjny pakietu (seq=${packet.seq}, last=${session.lastClientSeq}).`,
        packet.target,
        Number(packet.seq) || 0
      );
      throw new VpnPolicyError('VPN_REPLAY_REJECTED', 'Wykryto powtórzony pakiet VPN (anti-replay 403).', 403);
    }

    const packetNonce = typeof packet.packetNonce === 'string' ? packet.packetNonce.trim() : '';
    if (packetNonce.length < 16 || packetNonce.length > 128 || session.usedPacketNonces.has(packetNonce)) {
      this.recordBlockedAttempt(
        `Odrzucono brakujący lub powtórzony nonce pakietu VPN (seq=${packet.seq}).`,
        packet.target,
        packet.seq
      );
      throw new VpnPolicyError('VPN_REPLAY_REJECTED', 'Wykryto powtórzony lub nieprawidłowy nonce pakietu VPN (anti-replay 403).', 403);
    }

    const nowMs = Date.now();
    if (
      typeof packet.sentAtMs !== 'number' ||
      !Number.isFinite(packet.sentAtMs) ||
      Math.abs(nowMs - packet.sentAtMs) > VPN_PACKET_MAX_SKEW_MS
    ) {
      this.recordBlockedAttempt(
        `Odrzucono przeterminowany lub sfałszowany znacznik czasu pakietu VPN (seq=${packet.seq}).`,
        packet.target,
        packet.seq
      );
      throw new VpnPolicyError('VPN_PACKET_EXPIRED', 'Pakiet VPN przekroczył okno czasowe ważności (anti-replay 403).', 403);
    }

    if (
      typeof packet.iv !== 'string' ||
      packet.iv.length > 40 ||
      typeof packet.ciphertext !== 'string' ||
      packet.ciphertext.length > 36_000_000
    ) {
      this.recordBlockedAttempt('Nieprawidłowy rozmiar lub typ pól AES-256-GCM.', packet.target, packet.seq);
      throw new VpnPolicyError('VPN_CIPHER_INVALID', 'Nieprawidłowa ramka AES-256-GCM (403).', 403);
    }

    const iv = fromBase64(packet.iv);
    const ciphertext = fromBase64(packet.ciphertext);
    if (iv.length !== 12 || ciphertext.length < 16) {
      this.recordBlockedAttempt('Nieprawidłowy wektor IV lub rozmiar szyfrogramu AES-256-GCM.', packet.target, packet.seq);
      throw new VpnPolicyError('VPN_CIPHER_INVALID', 'Nieprawidłowa ramka AES-256-GCM (403).', 403);
    }

    const aad = new TextEncoder().encode(
      `${packet.tunnelId}:c2s:${packet.seq}:${packet.target}:${packetNonce}:${packet.sentAtMs}`
    );
    let payload: T;
    try {
      const plaintextBuf = await subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
        session.aesKey,
        ciphertext
      );
      const text = new TextDecoder().decode(plaintextBuf);
      payload = JSON.parse(text) as T;
    } catch {
      this.recordBlockedAttempt(
        `Błąd weryfikacji tagu AES-256-GCM dla pakietu seq=${packet.seq}.`,
        packet.target,
        packet.seq
      );
      throw new VpnPolicyError('VPN_AUTH_FAILED', 'Weryfikacja szyfrogramu VPN E2E nie powiodła się (403).', 403);
    }

    if (
      payload &&
      typeof payload === 'object' &&
      'target' in (payload as Record<string, unknown>) &&
      (payload as Record<string, unknown>).target !== undefined &&
      !ALLOWED_CHANNELS.has((payload as Record<string, unknown>).target as ChatTarget)
    ) {
      this.recordBlockedAttempt(
        `Odrzucono odszyfrowany ładunek wskazujący zabroniony kanał: ${String((payload as Record<string, unknown>).target)}.`,
        packet.target,
        packet.seq
      );
      throw new VpnPolicyError('CHANNEL_FORBIDDEN', `Dozwolonymi kanałami czatu są: ${Array.from(ALLOWED_CHANNELS).join(', ')}.`, 403);
    }

    if (session.usedPacketNonces.size >= MAX_STORED_NONCES_PER_SESSION) {
      const oldestNonce = session.usedPacketNonces.values().next().value;
      if (oldestNonce) session.usedPacketNonces.delete(oldestNonce);
    }
    session.usedPacketNonces.add(packetNonce);
    session.lastClientSeq = packet.seq;
    session.rxPackets += 1;
    session.lastActivityAtMs = nowMs;
    session.lastPacketAt = new Date(nowMs).toISOString();
    // Refresh LRU entry position
    this.tunnels.delete(session.tunnelId);
    this.tunnels.set(session.tunnelId, session);

    this.recordAudit({
      direction: 'rx',
      tunnelId: session.tunnelId,
      seq: packet.seq,
      target: packet.target,
      bytes: ciphertext.length,
      status: 'verified',
      reason: `Odszyfrowano i uwierzytelniono pakiet VPN E2E (AES-256-GCM · seq=${packet.seq}).`,
    });

    return { payload, session };
  }

  async encryptReply<T>(tunnelId: string, target: ChatTarget = 'chan_gpt_oss', payload: T): Promise<VpnEncryptedResponsePacket> {
    if (!ALLOWED_CHANNELS.has(target)) {
      throw new VpnPolicyError('CHANNEL_FORBIDDEN', `Niedozwolony kanał odpowiedzi: ${target}.`, 403);
    }
    const session = this.tunnels.get(tunnelId);
    if (!session) {
      throw new VpnPolicyError('VPN_TUNNEL_OFFLINE', 'Tunel VPN E2E został rozłączony przed wysłaniem odpowiedzi.', 403);
    }
    session.serverSeq += 1;
    const seq = session.serverSeq;
    const iv = crypto.randomBytes(12);
    const aad = new TextEncoder().encode(`${tunnelId}:s2c:${seq}:${target}`);
    const plaintext = new TextEncoder().encode(JSON.stringify(payload));
    const cipherBuf = await subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad, tagLength: 128 },
      session.aesKey,
      plaintext
    );
    const ciphertext = new Uint8Array(cipherBuf);
    session.txPackets += 1;
    session.lastPacketAt = new Date().toISOString();

    this.recordAudit({
      direction: 'tx',
      tunnelId,
      seq,
      target,
      bytes: ciphertext.length,
      status: 'verified',
      reason: `Wysłano zaszyfrowaną odpowiedź VPN E2E (AES-256-GCM · seq=${seq}).`,
    });

    return {
      transport: 'vpn-e2e',
      tunnelId,
      seq,
      iv: toBase64(iv),
      ciphertext: toBase64(ciphertext),
      target,
    };
  }

  getPublicState(tunnelId?: string): VpnTunnelPublicState {
    const session = (tunnelId ? this.tunnels.get(tunnelId) : undefined) || (this.latestTunnelId ? this.tunnels.get(this.latestTunnelId) : undefined);
    const wg = getExternalWireGuardConfig();
    const detectedHostInterfaces = detectHostInterfaces();

    return {
      tunnelId: session?.tunnelId || 'disconnected',
      status: session ? 'connected' : 'disconnected',
      transport: 'vpn-e2e',
      cipher: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM',
      onlyVpnAllowed: true,
      cleartextBlocked: true,
      clientVpnIp: '10.28.9.10',
      shipVpnIp: '10.28.9.1',
      computerVpnIp: '10.28.9.2',
      clientFingerprint: session?.clientFingerprint || 'none',
      peerFingerprint: session?.peerFingerprint || 'none',
      txPackets: session?.txPackets ?? 0,
      rxPackets: session?.rxPackets ?? 0,
      blockedAttempts: this.blockedAttempts,
      establishedAt: session?.establishedAt ?? null,
      lastPacketAt: session?.lastPacketAt ?? null,
      externalWireGuard: {
        configured: wg.configured,
        endpoint: wg.endpoint,
        detectedHostInterfaces,
      },
    };
  }
}
