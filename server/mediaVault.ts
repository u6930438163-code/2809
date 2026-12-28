import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ChatAttachmentMeta, ChatTarget } from './types.ts';
import { isSealedVmVaultEnvelope, shipVmEncryption } from './vmEncryptionEngine.ts';

const execFileAsync = promisify(execFile);

export const MEDIA_ID_RE = /^med_[a-f0-9]{24}$/;
export const MAX_VAULT_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MiB per stored image
export const MAX_VAULT_ITEMS = 250;
export const MAX_THUMBNAIL_DATA_URL_CHARS = 92_000;

export type SafeImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

export interface SniffedImageInfo {
  mimeType: SafeImageMime;
  ext: '.png' | '.jpg' | '.webp';
  width: number;
  height: number;
}

export interface VaultMediaRecord {
  mediaId: string;
  fileName: string;
  storageFile: string;
  mimeType: SafeImageMime;
  sizeBytes: number;
  width: number;
  height: number;
  sha256: string;
  sha256Short: string;
  caption: string;
  orderIndex: number;
  createdBy: 'user' | 'assistant';
  ownerChannel: ChatTarget;
  ownerTunnelId: string;
  ownerScope: 'tunnel_private' | 'channel_shared';
  sourceKind: 'upload' | 'local_render' | 'vision_artifact';
  messageId?: string;
  previewDataUrl?: string;
  createdAt: string;
}

interface PersistedVaultIndex {
  version: 1;
  updatedAt: string;
  records: VaultMediaRecord[];
}

const FORBIDDEN_INPUT_PATTERNS = [
  /\.\.[/\\]/,
  /[/\\]\.\./,
  /(?:^|[/\\])\.env(?:\.|$)/i,
  /(?:^|[/\\])\.git(?:[/\\]|$)/i,
  /\/etc\/|\/proc\/|\/sys\/|\/root\//i,
  /^(?:https?|file|ftp|javascript|vbscript|data):/i,
  /<script[\s>]|<svg[\s>]|<!doctype\s+html|<html[\s>]/i,
];

export function isDangerousMediaReference(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return true;
  if (trimmed.includes('\0')) return true;
  return FORBIDDEN_INPUT_PATTERNS.some((re) => re.test(trimmed));
}

export function sanitizeMediaFileName(raw: unknown, fallbackExt: '.png' | '.jpg' | '.webp' = '.png'): string {
  const str = typeof raw === 'string' ? raw : '';
  const base = str
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .split(/[\\/]/)
    .pop()
    ?.replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\.\.+/g, '.')
    .trim();
  if (!base || base === '.' || base === '..') {
    return `image-${Date.now()}${fallbackExt}`;
  }
  const truncated = base.slice(0, 120);
  const ext = path.extname(truncated).toLowerCase();
  if (ext === '.png' || ext === '.jpg' || ext === '.jpeg' || ext === '.webp') {
    return truncated;
  }
  return `${truncated.replace(/\.[^.]+$/, '')}${fallbackExt}`;
}

export function sanitizeMediaCaption(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/<\/?script[^>]*>/gi, '')
    .trim()
    .slice(0, 400);
}

function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  if (
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47 ||
    buf[4] !== 0x0d ||
    buf[5] !== 0x0a ||
    buf[6] !== 0x1a ||
    buf[7] !== 0x0a
  ) {
    return null;
  }
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width < 1 || height < 1 || width > 16_384 || height > 16_384) return null;
  return { width, height };
}

function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
    return null;
  }
  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) break;
    const marker = buf[offset];
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && segLen >= 7) {
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      if (width >= 1 && height >= 1 && width <= 16_384 && height <= 16_384) {
        return { width, height };
      }
      return null;
    }
    offset += segLen;
  }
  return { width: 0, height: 0 };
}

function parseWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X' && buf.length >= 30) {
    const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    if (width >= 1 && height >= 1 && width <= 16_384 && height <= 16_384) {
      return { width, height };
    }
  } else if (chunk === 'VP8 ' && buf.length >= 30) {
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    if (width >= 1 && height >= 1) return { width, height };
  } else if (chunk === 'VP8L' && buf.length >= 25) {
    const bits = buf.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    if (width >= 1 && height >= 1) return { width, height };
  }
  return { width: 0, height: 0 };
}

/**
 * Strictly sniffs binary magic bytes and rejects disguised HTML/SVG/scripts.
 * Only PNG, JPEG, and WebP pass.
 */
export function sniffSafeImageFormat(buffer: Buffer): SniffedImageInfo | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12 || buffer.length > MAX_VAULT_IMAGE_BYTES) {
    return null;
  }
  const headText = buffer.subarray(0, Math.min(buffer.length, 512)).toString('utf8').trimStart();
  if (/^(?:<!doctype\s+html|<html|<svg|<\?xml|<script)/i.test(headText)) {
    return null;
  }

  const png = parsePngDimensions(buffer);
  if (png) {
    return { mimeType: 'image/png', ext: '.png', width: png.width, height: png.height };
  }
  const jpg = parseJpegDimensions(buffer);
  if (jpg) {
    return { mimeType: 'image/jpeg', ext: '.jpg', width: jpg.width, height: jpg.height };
  }
  const webp = parseWebpDimensions(buffer);
  if (webp) {
    return { mimeType: 'image/webp', ext: '.webp', width: webp.width, height: webp.height };
  }
  return null;
}

async function generateBoundedPreviewDataUrl(buffer: Buffer, mimeType: SafeImageMime): Promise<string | undefined> {
  if (buffer.length <= 52_000) {
    const direct = `data:${mimeType};base64,${buffer.toString('base64')}`;
    if (direct.length <= MAX_THUMBNAIL_DATA_URL_CHARS) return direct;
  }
  try {
    const srcFormat = mimeType === 'image/png' ? 'png:-' : mimeType === 'image/webp' ? 'webp:-' : 'jpeg:-';
    const child = execFileAsync(
      '/usr/bin/convert',
      [srcFormat, '-strip', '-auto-orient', '-resize', '420x420>', '-quality', '78', 'jpeg:-'],
      {
        encoding: 'buffer',
        maxBuffer: 2 * 1024 * 1024,
        timeout: 4500,
      }
    );
    const proc = child.child;
    if (proc.stdin) {
      proc.stdin.end(buffer);
    }
    const { stdout } = await child;
    const outBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
    if (outBuf.length > 0 && outBuf.length <= 64_000) {
      const dataUrl = `data:image/jpeg;base64,${outBuf.toString('base64')}`;
      if (dataUrl.length <= MAX_THUMBNAIL_DATA_URL_CHARS) return dataUrl;
    }
  } catch {
    // Fallback gracefully if convert fails
  }
  return undefined;
}

export class PrivateMediaVault {
  private readonly baseDir: string;
  private readonly indexPath: string;
  private readonly records = new Map<string, VaultMediaRecord>();

  constructor(workspaceRoot: string) {
    this.baseDir = path.resolve(workspaceRoot, 'data', 'media-vault');
    this.indexPath = path.join(this.baseDir, 'index.json');
    fs.mkdirSync(this.baseDir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(this.baseDir, 0o700);
    } catch {
      // ignore non-POSIX fs
    }
    this.loadIndex();
  }

  private resolveSafeVaultPath(storageFile: string): string {
    if (!/^[a-zA-Z0-9._-]+$/.test(storageFile) || storageFile.includes('..')) {
      throw new Error('Odrzucono nieprawidłową nazwę pliku w prywatnym magazynie mediów.');
    }
    const resolved = path.resolve(this.baseDir, storageFile);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new Error('Odrzucono próbę wyjścia poza katalog prywatnego magazynu mediów.');
    }
    return resolved;
  }

  private loadIndex(): void {
    try {
      if (!fs.existsSync(this.indexPath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.indexPath, 'utf8')) as unknown;
      let raw: PersistedVaultIndex;
      if (isSealedVmVaultEnvelope(parsed)) {
        raw = shipVmEncryption.unsealJson<PersistedVaultIndex>(parsed);
      } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as PersistedVaultIndex).records)) {
        raw = parsed as PersistedVaultIndex;
      } else {
        return;
      }
      for (const rec of raw.records) {
        if (!rec || !MEDIA_ID_RE.test(rec.mediaId)) continue;
        try {
          const full = this.resolveSafeVaultPath(rec.storageFile);
          if (fs.existsSync(full)) {
            this.records.set(rec.mediaId, rec);
          }
        } catch {
          // skip invalid entry
        }
      }
    } catch {
      // keep running cleanly if index is unreadable
    }
  }

  private saveIndex(): void {
    try {
      fs.mkdirSync(this.baseDir, { recursive: true, mode: 0o700 });
      const payload: PersistedVaultIndex = {
        version: 1,
        updatedAt: new Date().toISOString(),
        records: Array.from(this.records.values()).slice(-MAX_VAULT_ITEMS),
      };
      const sealed = shipVmEncryption.sealJson(payload, 'ship-2809-media-vault-index');
      const tmp = `${this.indexPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(sealed, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, this.indexPath);
      try {
        fs.chmodSync(this.indexPath, 0o600);
      } catch {
        // ignore
      }
    } catch {
      // ignore if FS read-only
    }
  }

  private pruneOverflow(): void {
    while (this.records.size > MAX_VAULT_ITEMS) {
      const oldestId = this.records.keys().next().value;
      if (!oldestId) break;
      const rec = this.records.get(oldestId);
      this.records.delete(oldestId);
      if (rec) {
        try {
          const filePath = this.resolveSafeVaultPath(rec.storageFile);
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch {
          // ignore
        }
      }
    }
  }

  public async storeImage(params: {
    buffer: Buffer;
    fileName?: string;
    caption?: string;
    orderIndex?: number;
    createdBy: 'user' | 'assistant';
    ownerChannel?: ChatTarget;
    ownerTunnelId: string;
    ownerScope?: 'tunnel_private' | 'channel_shared';
    sourceKind: 'upload' | 'local_render' | 'vision_artifact';
    messageId?: string;
    existingPreviewDataUrl?: string;
  }): Promise<VaultMediaRecord> {
    if (!Buffer.isBuffer(params.buffer) || params.buffer.length === 0) {
      throw new Error('Pusty bufor obrazu.');
    }
    if (params.buffer.length > MAX_VAULT_IMAGE_BYTES) {
      throw new Error(`Obraz przekracza maksymalny rozmiar ${Math.round(MAX_VAULT_IMAGE_BYTES / (1024 * 1024))} MB.`);
    }

    const sniffed = sniffSafeImageFormat(params.buffer);
    if (!sniffed) {
      throw new Error('Odrzucono plik: dozwolone są wyłącznie zweryfikowane obrazy PNG, JPEG lub WebP (SVG/HTML/skrypty są zablokowane).');
    }

    const mediaId = `med_${crypto.randomBytes(12).toString('hex')}`;
    const storageFile = `${mediaId}${sniffed.ext}`;
    const filePath = this.resolveSafeVaultPath(storageFile);
    const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');

    fs.writeFileSync(filePath, params.buffer, { mode: 0o600 });
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // ignore
    }

    const safeExistingPreview =
      typeof params.existingPreviewDataUrl === 'string' &&
      params.existingPreviewDataUrl.length <= MAX_THUMBNAIL_DATA_URL_CHARS &&
      /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(params.existingPreviewDataUrl)
        ? params.existingPreviewDataUrl
        : undefined;

    const previewDataUrl =
      safeExistingPreview ?? (await generateBoundedPreviewDataUrl(params.buffer, sniffed.mimeType));

    const record: VaultMediaRecord = {
      mediaId,
      fileName: sanitizeMediaFileName(params.fileName, sniffed.ext),
      storageFile,
      mimeType: sniffed.mimeType,
      sizeBytes: params.buffer.length,
      width: sniffed.width,
      height: sniffed.height,
      sha256,
      sha256Short: sha256.slice(0, 12),
      caption: sanitizeMediaCaption(params.caption),
      orderIndex: Number.isInteger(params.orderIndex) && (params.orderIndex ?? 0) >= 0 ? (params.orderIndex as number) : 0,
      createdBy: params.createdBy,
      ownerChannel: params.ownerChannel ?? 'chan_gpt_oss',
      ownerTunnelId: params.ownerTunnelId,
      ownerScope: params.ownerScope ?? 'channel_shared',
      sourceKind: params.sourceKind,
      ...(params.messageId ? { messageId: params.messageId } : {}),
      ...(previewDataUrl ? { previewDataUrl } : {}),
      createdAt: new Date().toISOString(),
    };

    this.records.set(mediaId, record);
    this.pruneOverflow();
    this.saveIndex();
    return { ...record };
  }

  public promoteToChannelShared(mediaId: string, tunnelId: string, messageId?: string): VaultMediaRecord | null {
    if (!MEDIA_ID_RE.test(mediaId)) return null;
    const rec = this.records.get(mediaId);
    if (!rec) return null;
    if (rec.ownerScope === 'tunnel_private' && rec.ownerTunnelId !== tunnelId) {
      throw new Error('Brak uprawnień właściciela do pliku mediów.');
    }
    rec.ownerScope = 'channel_shared';
    if (messageId) rec.messageId = messageId;
    this.saveIndex();
    return { ...rec };
  }

  public assertAccess(
    mediaId: string,
    ctx: { tunnelId: string; channel?: ChatTarget; requirePrivateOwner?: boolean }
  ): VaultMediaRecord {
    if (typeof mediaId !== 'string' || isDangerousMediaReference(mediaId) || !MEDIA_ID_RE.test(mediaId.trim())) {
      const err = new Error('Nieprawidłowy identyfikator mediów (dozwolone wyłącznie ID med_<24hex>; ścieżki i URL są zablokowane).') as Error & {
        statusCode?: number;
        code?: string;
      };
      err.statusCode = 400;
      err.code = 'INVALID_MEDIA_ID';
      throw err;
    }

    const rec = this.records.get(mediaId.trim());
    if (!rec) {
      const err = new Error('Nie znaleziono pliku w prywatnym magazynie mediów.') as Error & {
        statusCode?: number;
        code?: string;
      };
      err.statusCode = 404;
      err.code = 'MEDIA_NOT_FOUND';
      throw err;
    }

    const requestedChannel = ctx.channel ?? 'chan_gpt_oss';
    if (rec.ownerChannel !== requestedChannel) {
      const err = new Error('Brak dostępu: plik należy do innego kanału.') as Error & {
        statusCode?: number;
        code?: string;
      };
      err.statusCode = 403;
      err.code = 'MEDIA_CHANNEL_FORBIDDEN';
      throw err;
    }

    if ((rec.ownerScope === 'tunnel_private' || ctx.requirePrivateOwner) && rec.ownerTunnelId !== ctx.tunnelId) {
      const err = new Error('Brak uprawnień właściciela sesji VPN do tego pliku.') as Error & {
        statusCode?: number;
        code?: string;
      };
      err.statusCode = 403;
      err.code = 'MEDIA_OWNER_FORBIDDEN';
      throw err;
    }

    return { ...rec };
  }

  public readImageForSession(
    mediaId: string,
    ctx: { tunnelId: string; channel?: ChatTarget; requirePrivateOwner?: boolean }
  ): { record: VaultMediaRecord; buffer: Buffer } {
    const record = this.assertAccess(mediaId, ctx);
    const filePath = this.resolveSafeVaultPath(record.storageFile);
    const lstat = fs.lstatSync(filePath);
    if (!lstat.isFile() || lstat.isSymbolicLink()) {
      throw new Error('Odrzucono odczyt: zasób nie jest zwykłym plikiem.');
    }
    const realBase = fs.realpathSync(this.baseDir);
    const realFile = fs.realpathSync(filePath);
    if (!realFile.startsWith(realBase + path.sep)) {
      throw new Error('Odrzucono odczyt: symlink poza magazynem mediów.');
    }
    const buffer = fs.readFileSync(realFile);
    if (buffer.length > MAX_VAULT_IMAGE_BYTES) {
      throw new Error('Plik przekracza dozwolony limit rozmiaru.');
    }
    const verified = sniffSafeImageFormat(buffer);
    if (!verified || verified.mimeType !== record.mimeType) {
      throw new Error('Niezgodność sygnatury binarnej obrazu w magazynie.');
    }
    return { record, buffer };
  }

  public listChannelMedia(channel: ChatTarget = 'chan_gpt_oss', limitCount = 40): VaultMediaRecord[] {
    const safeLimit = Math.max(1, Math.min(limitCount, 100));
    return Array.from(this.records.values())
      .filter((r) => r.ownerChannel === channel && r.ownerScope === 'channel_shared')
      .slice(-safeLimit)
      .map((r) => ({ ...r }));
  }

  public toChatAttachmentMeta(record: VaultMediaRecord, captionOverride?: string): ChatAttachmentMeta {
    const caption = captionOverride ? sanitizeMediaCaption(captionOverride) : record.caption;
    return {
      id: record.mediaId,
      mediaId: record.mediaId,
      name: record.fileName,
      mimeType: record.mimeType,
      sizeBytes: record.sizeBytes,
      category: 'image',
      sha256Short: record.sha256Short,
      width: record.width || undefined,
      height: record.height || undefined,
      caption: caption || undefined,
      orderIndex: record.orderIndex,
      origin: record.createdBy,
      extractedSummary: `${record.mimeType.replace('image/', '').toUpperCase()} ${record.width || '?'}×${record.height || '?'} · prywatny magazyn mediów 2810`,
      ...(record.previewDataUrl ? { previewDataUrl: record.previewDataUrl } : {}),
    };
  }
}
