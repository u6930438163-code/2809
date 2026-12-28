import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import mammoth from 'mammoth';
import { sniffSafeImageFormat } from './mediaVault.ts';
import type { ChatAttachmentMeta } from './types.ts';

export const MAX_ATTACHMENTS_PER_MESSAGE = 10;
export const MAX_ATTACHMENT_FILE_BYTES = 50 * 1024 * 1024; // 50 MiB per file
export const MAX_TOTAL_ATTACHMENTS_BYTES = 150 * 1024 * 1024; // 150 MiB total per message
export const MAX_CHUNK_RAW_BYTES = 6 * 1024 * 1024; // 6 MiB raw per encrypted VPN chunk
export const MAX_CHUNKS_PER_FILE = Math.ceil(MAX_ATTACHMENT_FILE_BYTES / MAX_CHUNK_RAW_BYTES) + 2;
export const MAX_GEMINI_INLINE_MEDIA_BYTES = 18 * 1024 * 1024; // 18 MiB inline media cap for Gemini API
export const MAX_EXTRACTED_TEXT_CHARS = 120_000;
const MAX_PREVIEW_DATA_URL_LENGTH = 96_000;
const STALE_TTL_MS = 45 * 60 * 1000;
const MAX_STORED_FILES = 60;
const MAX_PENDING_UPLOADS = 60;

export interface ResolvedChatAttachment {
  meta: ChatAttachmentMeta;
  buffer: Buffer;
  extractedText?: string;
}

export interface StagedUploadAck {
  uploadId: string;
  chunkIndex: number;
  totalChunks: number;
  complete: boolean;
  attachment?: ChatAttachmentMeta;
}

const EXTENSION_TO_MIME: Record<string, string> = {
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.ts': 'text/typescript',
  '.tsx': 'text/typescript',
  '.jsx': 'text/javascript',
  '.py': 'text/x-python',
  '.sql': 'application/sql',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.toml': 'application/toml',
  '.ini': 'text/plain',
  '.log': 'text/plain',
  '.tex': 'application/x-tex',
  '.sh': 'text/x-shellscript',
  '.rtf': 'application/rtf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.zip': 'application/zip',
};

const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.xml', '.html', '.htm',
  '.css', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.sql', '.yaml',
  '.yml', '.toml', '.ini', '.conf', '.cfg', '.log', '.tex', '.sh', '.bash',
  '.zsh', '.env', '.gitignore', '.dockerfile', '.c', '.h', '.cpp', '.hpp',
  '.rs', '.go', '.java', '.kt', '.rb', '.php', '.svg',
]);

const SAFE_RASTER_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const GEMINI_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/mp4',
  'audio/flac',
  'audio/webm',
  'audio/aac',
]);

const GEMINI_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/mpeg',
]);

export function sanitizeAttachmentName(rawName: unknown): string {
  const str = typeof rawName === 'string' ? rawName : '';
  const base = str
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.\.+/g, '.')
    .trim();
  if (!base || base === '.' || base === '..') {
    return 'plik.bin';
  }
  return base.slice(0, 180);
}

export function inferAttachmentMime(fileName: string, rawMime?: unknown): string {
  const ext = path.extname(fileName).toLowerCase();
  const cleanedRaw =
    typeof rawMime === 'string'
      ? rawMime.split(';')[0].trim().toLowerCase().slice(0, 120)
      : '';
  if (cleanedRaw && cleanedRaw !== 'application/octet-stream' && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(cleanedRaw)) {
    if (cleanedRaw === 'image/jpg') return 'image/jpeg';
    return cleanedRaw;
  }
  return EXTENSION_TO_MIME[ext] || cleanedRaw || 'application/octet-stream';
}

export function classifyAttachmentCategory(
  fileName: string,
  mimeType: string
): ChatAttachmentMeta['category'] {
  const ext = path.extname(fileName).toLowerCase();
  if (SAFE_RASTER_IMAGE_MIMES.has(mimeType)) return 'image';
  if (mimeType === 'application/pdf' || ext === '.pdf') return 'pdf';
  if (
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === '.docx'
  ) {
    return 'docx';
  }
  if (ext === '.xlsx' || ext === '.pptx' || ext === '.odt' || ext === '.doc') {
    return 'office';
  }
  if (mimeType.startsWith('audio/')) return 'audio';
  if (mimeType.startsWith('video/')) return 'video';
  if (
    mimeType.startsWith('text/') ||
    mimeType === 'application/json' ||
    mimeType === 'application/xml' ||
    mimeType === 'application/sql' ||
    mimeType === 'application/yaml' ||
    mimeType === 'application/x-tex' ||
    TEXT_EXTENSIONS.has(ext)
  ) {
    return 'text';
  }
  return 'binary';
}

export function sanitizePreviewDataUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_PREVIEW_DATA_URL_LENGTH) return undefined;
  if (!/^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function stripXmlTags(xml: string): string {
  return xml
    .replace(/<\/(?:w:p|a:p|text:p|row|tr|si|t)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Bounded ZIP XML extractor for OOXML (.pptx, .xlsx, .odt) with ZIP-bomb guards.
 */
function extractOoxmlTextSafely(buffer: Buffer): string {
  const MAX_ENTRIES = 150;
  const MAX_ENTRY_UNCOMPRESSED = 6 * 1024 * 1024;
  const MAX_TOTAL_UNCOMPRESSED = 18 * 1024 * 1024;

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  const minPos = Math.max(0, buffer.length - 65_557);
  let eocdOffset = -1;
  for (let pos = buffer.length - 22; pos >= minPos; pos -= 1) {
    if (buffer.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) return '';

  const entryCount = Math.min(buffer.readUInt16LE(eocdOffset + 10), MAX_ENTRIES);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (cdOffset >= buffer.length) return '';

  let offset = cdOffset;
  let totalDecompressed = 0;
  const textParts: string[] = [];

  for (let i = 0; i < entryCount && offset + 46 <= buffer.length; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const compression = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);

    const entryName = buffer.toString('utf8', offset + 46, offset + 46 + nameLen);
    offset += 46 + nameLen + extraLen + commentLen;

    const isRelevantXml =
      !entryName.includes('..') &&
      /^(?:word\/document\.xml|word\/header\d*\.xml|word\/footer\d*\.xml|ppt\/slides\/slide\d+\.xml|xl\/sharedStrings\.xml|xl\/worksheets\/sheet\d+\.xml|content\.xml)$/i.test(
        entryName
      );
    if (!isRelevantXml) continue;
    if (uncompressedSize > MAX_ENTRY_UNCOMPRESSED) continue;
    if (totalDecompressed + uncompressedSize > MAX_TOTAL_UNCOMPRESSED) break;
    if (localHeaderOffset + 30 > buffer.length) continue;
    if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) continue;

    const rawSlice = buffer.subarray(dataStart, dataEnd);
    try {
      let inflated: Buffer;
      if (compression === 0) {
        inflated = rawSlice;
      } else if (compression === 8) {
        inflated = zlib.inflateRawSync(rawSlice, { maxOutputLength: MAX_ENTRY_UNCOMPRESSED });
      } else {
        continue;
      }
      totalDecompressed += inflated.length;
      const cleaned = stripXmlTags(inflated.toString('utf8'));
      if (cleaned) {
        textParts.push(`[${entryName}]\n${cleaned}`);
      }
    } catch {
      // Skip malformed/oversized entry safely
    }
    if (textParts.join('\n').length >= MAX_EXTRACTED_TEXT_CHARS) break;
  }

  return textParts.join('\n\n').slice(0, MAX_EXTRACTED_TEXT_CHARS);
}

export async function extractAttachmentText(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
  category: ChatAttachmentMeta['category']
): Promise<{ text?: string; summary: string }> {
  if (category === 'docx') {
    try {
      const result = await mammoth.extractRawText({ buffer });
      const text = (result.value || '').trim().slice(0, MAX_EXTRACTED_TEXT_CHARS);
      if (text) {
        return {
          text,
          summary: `Wyodrębniono ${text.length.toLocaleString('pl-PL')} znaków z dokumentu DOCX`,
        };
      }
    } catch {
      // Fallback to safe OOXML XML extractor
    }
    const fallback = extractOoxmlTextSafely(buffer);
    if (fallback) {
      return {
        text: fallback,
        summary: `Wyodrębniono ${fallback.length.toLocaleString('pl-PL')} znaków (OOXML)`,
      };
    }
    return { summary: 'Dokument DOCX (brak warstwy tekstowej lub plik zaszyfrowany)' };
  }

  if (category === 'office') {
    const extracted = extractOoxmlTextSafely(buffer);
    if (extracted) {
      return {
        text: extracted,
        summary: `Wyodrębniono ${extracted.length.toLocaleString('pl-PL')} znaków z pliku biurowego`,
      };
    }
    return { summary: `Plik biurowy (${path.extname(fileName).toUpperCase() || 'OFFICE'})` };
  }

  if (category === 'text') {
    const text = buffer.toString('utf8').replace(/\u0000/g, '').slice(0, MAX_EXTRACTED_TEXT_CHARS);
    return {
      text,
      summary: `Plik tekstowy · ${text.length.toLocaleString('pl-PL')} znaków`,
    };
  }

  if (category === 'pdf') {
    const sample = buffer.subarray(0, Math.min(buffer.length, 2 * 1024 * 1024)).toString('latin1');
    const pageMatches = sample.match(/\/Type\s*\/Page\b/g);
    const pagesHint = pageMatches && pageMatches.length > 0 ? ` · ~${pageMatches.length} str.` : '';
    const nativeNote =
      buffer.length <= MAX_GEMINI_INLINE_MEDIA_BYTES
        ? 'zapisany w prywatnym sejfie 2810'
        : 'duży PDF (>18 MB) · zapisany w sejfie 2810';
    return {
      summary: `Dokument PDF${pagesHint} (${nativeNote})`,
    };
  }

  if (category === 'image') {
    return {
      summary:
        buffer.length <= MAX_GEMINI_INLINE_MEDIA_BYTES
          ? `Obraz ${mimeType.replace('image/', '').toUpperCase()} · analiza REAL VISION aktywna`
          : `Duży obraz (${formatBytesCompact(buffer.length)}) · zapisany w sejfie 2810`,
    };
  }

  if (category === 'audio' || category === 'video') {
    return {
      summary:
        buffer.length <= MAX_GEMINI_INLINE_MEDIA_BYTES
          ? `Plik ${category === 'audio' ? 'audio' : 'wideo'} (${mimeType}) · przekazany multimodalnie`
          : `Duży plik ${category} (${formatBytesCompact(buffer.length)}) · zapisany w sejfie 2809`,
    };
  }

  return {
    summary: `Plik binarny (${mimeType}) · SHA-256 zweryfikowany`,
  };
}

export function buildGeminiMultimodalBlocks(
  textPrompt: string,
  attachments: ResolvedChatAttachment[]
): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [];
  const textNotes: string[] = [];

  for (let i = 0; i < attachments.length; i += 1) {
    const att = attachments[i];
    const { meta, buffer, extractedText } = att;
    const header = `[ZAŁĄCZNIK #${i + 1}: "${meta.name}" | typ: ${meta.mimeType} | rozmiar: ${formatBytesCompact(meta.sizeBytes)} | sha256:${meta.sha256Short}]`;

    if (
      meta.category === 'image' &&
      SAFE_RASTER_IMAGE_MIMES.has(meta.mimeType) &&
      buffer.length <= MAX_GEMINI_INLINE_MEDIA_BYTES
    ) {
      blocks.push({
        type: 'image',
        mime_type: meta.mimeType,
        data: buffer.toString('base64'),
      });
      textNotes.push(`${header} (przekazany jako obraz multimodalny powyżej)`);
    } else if (
      meta.category === 'pdf' &&
      buffer.length <= MAX_GEMINI_INLINE_MEDIA_BYTES
    ) {
      blocks.push({
        type: 'document',
        mime_type: 'application/pdf',
        data: buffer.toString('base64'),
      });
      textNotes.push(`${header} (przekazany jako dokument PDF powyżej)`);
    } else if (
      meta.category === 'audio' &&
      GEMINI_AUDIO_MIMES.has(meta.mimeType) &&
      buffer.length <= MAX_GEMINI_INLINE_MEDIA_BYTES
    ) {
      blocks.push({
        type: 'audio',
        mime_type: meta.mimeType,
        data: buffer.toString('base64'),
      });
      textNotes.push(`${header} (przekazany jako audio powyżej)`);
    } else if (
      meta.category === 'video' &&
      GEMINI_VIDEO_MIMES.has(meta.mimeType) &&
      buffer.length <= MAX_GEMINI_INLINE_MEDIA_BYTES
    ) {
      blocks.push({
        type: 'video',
        mime_type: meta.mimeType,
        data: buffer.toString('base64'),
      });
      textNotes.push(`${header} (przekazany jako wideo powyżej)`);
    } else if (extractedText) {
      textNotes.push(`${header}\nZawartość pliku:\n"""\n${extractedText}\n"""`);
    } else {
      textNotes.push(
        `${header}\nStatus: ${meta.extractedSummary || 'Plik binarny odebrany przez VPN E2E (brak ekstrakcji tekstowej).'}`
      );
    }
  }

  const combinedText =
    textNotes.length > 0
      ? `${textPrompt}\n\n--- ZAŁĄCZNIKI UŻYTKOWNIKA (${attachments.length}) ---\n${textNotes.join('\n\n')}`
      : textPrompt;

  blocks.push({
    type: 'text',
    text: combinedText,
  });

  return blocks;
}

interface PendingUpload {
  uploadId: string;
  tunnelId: string;
  name: string;
  mimeType: string;
  declaredSizeBytes: number;
  totalChunks: number;
  chunks: Map<number, Buffer>;
  receivedBytes: number;
  previewDataUrl?: string;
  createdAtMs: number;
}

interface StoredAttachmentRecord {
  meta: ChatAttachmentMeta;
  tunnelId: string;
  filePath: string;
  extractedText?: string;
  createdAtMs: number;
}

const UPLOAD_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export class ShipAttachmentVault {
  private readonly baseDir: string;
  private readonly pending = new Map<string, PendingUpload>();
  private readonly stored = new Map<string, StoredAttachmentRecord>();
  private readonly finalizing = new Set<string>();

  constructor(workspaceRoot: string) {
    this.baseDir = path.resolve(workspaceRoot, 'data', 'attachments');
    fs.mkdirSync(this.baseDir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(this.baseDir, 0o700);
    } catch {
      // ignore non-POSIX fs
    }
  }

  private resolveSafePath(storageFileName: string): string {
    const resolved = path.resolve(this.baseDir, storageFileName);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new Error('Odrzucono próbę wyjścia poza katalog załączników.');
    }
    return resolved;
  }

  public pruneStale(nowMs = Date.now()): void {
    for (const [key, item] of this.pending.entries()) {
      if (!this.finalizing.has(key) && nowMs - item.createdAtMs > STALE_TTL_MS) {
        this.pending.delete(key);
      }
    }
    for (const [key, item] of this.stored.entries()) {
      if (nowMs - item.createdAtMs > STALE_TTL_MS) {
        this.stored.delete(key);
        try {
          if (fs.existsSync(item.filePath)) fs.unlinkSync(item.filePath);
        } catch {
          // ignore cleanup failure
        }
      }
    }
    while (this.stored.size > MAX_STORED_FILES) {
      const oldestKey = this.stored.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.stored.get(oldestKey);
      this.stored.delete(oldestKey);
      if (oldest) {
        try {
          if (fs.existsSync(oldest.filePath)) fs.unlinkSync(oldest.filePath);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  }

  public async receiveChunk(params: {
    tunnelId: string;
    uploadId: string;
    chunkIndex: number;
    totalChunks: number;
    name: string;
    mimeType?: string;
    sizeBytes: number;
    dataB64: string;
    previewDataUrl?: string;
  }): Promise<StagedUploadAck> {
    this.pruneStale();

    if (!UPLOAD_ID_RE.test(params.uploadId)) {
      throw new Error('Nieprawidłowy identyfikator uploadu załącznika.');
    }
    if (
      !Number.isInteger(params.totalChunks) ||
      params.totalChunks < 1 ||
      params.totalChunks > MAX_CHUNKS_PER_FILE
    ) {
      throw new Error('Nieprawidłowa liczba fragmentów załącznika.');
    }
    if (
      !Number.isInteger(params.chunkIndex) ||
      params.chunkIndex < 0 ||
      params.chunkIndex >= params.totalChunks
    ) {
      throw new Error('Nieprawidłowy indeks fragmentu załącznika.');
    }
    if (
      !Number.isSafeInteger(params.sizeBytes) ||
      params.sizeBytes < 0 ||
      params.sizeBytes > MAX_ATTACHMENT_FILE_BYTES
    ) {
      throw new Error(
        `Plik przekracza maksymalny rozmiar ${formatBytesCompact(MAX_ATTACHMENT_FILE_BYTES)}.`
      );
    }
    if (typeof params.dataB64 !== 'string') {
      throw new Error('Brak danych binarnych fragmentu załącznika.');
    }

    if (params.dataB64.length > 4 * Math.ceil(MAX_CHUNK_RAW_BYTES / 3)) {
      throw new Error('Fragment załącznika przekracza maksymalny rozmiar 6 MB.');
    }
    const chunkBuffer = Buffer.from(params.dataB64, 'base64');
    if (chunkBuffer.toString('base64') !== params.dataB64) {
      throw new Error('Nieprawidłowe kodowanie base64 fragmentu załącznika.');
    }
    if (chunkBuffer.length > MAX_CHUNK_RAW_BYTES) {
      throw new Error('Fragment załącznika przekracza maksymalny rozmiar 6 MB.');
    }

    const scopedKey = `${params.tunnelId}:${params.uploadId}`;
    if (this.stored.has(scopedKey) || this.finalizing.has(scopedKey)) {
      throw new Error('Przesyłanie załącznika zostało zakończone lub trwa jego finalizacja.');
    }
    const safeName = sanitizeAttachmentName(params.name);
    const mimeType = inferAttachmentMime(safeName, params.mimeType);
    let entry = this.pending.get(scopedKey);
    if (!entry) {
      if (chunkBuffer.length > params.sizeBytes) {
        throw new Error('Fragment przekracza zadeklarowany rozmiar pliku.');
      }
      const reservedBytes = Array.from(this.pending.values()).reduce(
        (total, upload) => total + upload.declaredSizeBytes, 0
      );
      if (this.pending.size >= MAX_PENDING_UPLOADS ||
          reservedBytes + params.sizeBytes > MAX_TOTAL_ATTACHMENTS_BYTES) {
        throw new Error('Limit oczekujących załączników został osiągnięty. Spróbuj ponownie później.');
      }
      entry = {
        uploadId: params.uploadId,
        tunnelId: params.tunnelId,
        name: safeName,
        mimeType,
        declaredSizeBytes: params.sizeBytes,
        totalChunks: params.totalChunks,
        chunks: new Map(),
        receivedBytes: 0,
        previewDataUrl: sanitizePreviewDataUrl(params.previewDataUrl),
        createdAtMs: Date.now(),
      };
      this.pending.set(scopedKey, entry);
    } else if (
      entry.tunnelId !== params.tunnelId || entry.totalChunks !== params.totalChunks ||
      entry.declaredSizeBytes !== params.sizeBytes || entry.name !== safeName || entry.mimeType !== mimeType
    ) {
      throw new Error('Niezgodność sesji lub metadanych przesyłanego załącznika.');
    }

    const previous = entry.chunks.get(params.chunkIndex);
    if (previous && !previous.equals(chunkBuffer)) {
      throw new Error('Próba zmiany już odebranego fragmentu załącznika.');
    }
    if (!previous) {
      if (entry.receivedBytes + chunkBuffer.length > entry.declaredSizeBytes) {
        throw new Error('Fragment przekracza zadeklarowany rozmiar pliku.');
      }
      entry.receivedBytes += chunkBuffer.length;
      entry.chunks.set(params.chunkIndex, chunkBuffer);
    }

    if (entry.chunks.size < entry.totalChunks) {
      return {
        uploadId: entry.uploadId,
        chunkIndex: params.chunkIndex,
        totalChunks: entry.totalChunks,
        complete: false,
      };
    }

    if (entry.receivedBytes !== entry.declaredSizeBytes) {
      this.pending.delete(scopedKey);
      throw new Error('Rzeczywisty rozmiar pliku nie odpowiada zadeklarowanemu rozmiarowi.');
    }

    // Reassemble all chunks in strict index order
    const ordered: Buffer[] = [];
    for (let i = 0; i < entry.totalChunks; i += 1) {
      const part = entry.chunks.get(i);
      if (!part) {
        throw new Error(`Brakujący fragment #${i} przesyłanego pliku.`);
      }
      ordered.push(part);
    }
    this.finalizing.add(scopedKey);
    try {
      const fullBuffer = Buffer.concat(ordered);
      const sha256Short = crypto.createHash('sha256').update(fullBuffer).digest('hex').slice(0, 12);
      let effectiveMime = entry.mimeType;
      const category = classifyAttachmentCategory(entry.name, effectiveMime);
      let imageWidth: number | undefined;
      let imageHeight: number | undefined;

      if (category === 'image') {
        const sniffed = sniffSafeImageFormat(fullBuffer);
        if (!sniffed) {
          throw new Error(
            `Odrzucono plik „${entry.name}”: nieprawidłowa sygnatura obrazu (dozwolone wyłącznie zweryfikowane PNG, JPEG lub WebP; HTML/SVG/skrypty są zablokowane).`
          );
        }
        effectiveMime = sniffed.mimeType;
        imageWidth = sniffed.width || undefined;
        imageHeight = sniffed.height || undefined;
      }

      const extracted = await extractAttachmentText(fullBuffer, entry.name, effectiveMime, category);
      const storageName = `${crypto.randomUUID()}.bin`;
      const filePath = this.resolveSafePath(storageName);
      fs.writeFileSync(filePath, fullBuffer, { mode: 0o600 });
      try {
        fs.chmodSync(filePath, 0o600);
      } catch {
        // ignore non-POSIX fs
      }

      const meta: ChatAttachmentMeta = {
        id: entry.uploadId,
        name: entry.name,
        mimeType: effectiveMime,
        sizeBytes: fullBuffer.length,
        category,
        sha256Short,
        ...(imageWidth ? { width: imageWidth } : {}),
        ...(imageHeight ? { height: imageHeight } : {}),
        origin: 'user',
        extractedSummary: extracted.summary,
        ...(entry.previewDataUrl ? { previewDataUrl: entry.previewDataUrl } : {}),
      };

      this.stored.set(scopedKey, {
        meta,
        tunnelId: entry.tunnelId,
        filePath,
        extractedText: extracted.text,
        createdAtMs: Date.now(),
      });

      return {
        uploadId: entry.uploadId,
        chunkIndex: params.chunkIndex,
        totalChunks: entry.totalChunks,
        complete: true,
        attachment: meta,
      };
    } finally {
      this.pending.delete(scopedKey);
      this.finalizing.delete(scopedKey);
    }
  }

  public resolveAttachmentsForTunnel(
    tunnelId: string,
    attachmentIds: string[]
  ): ResolvedChatAttachment[] {
    this.pruneStale();
    if (!Array.isArray(attachmentIds) || attachmentIds.length === 0) {
      return [];
    }
    if (attachmentIds.length > MAX_ATTACHMENTS_PER_MESSAGE) {
      throw new Error(`Maksymalna liczba załączników w jednej wiadomości to ${MAX_ATTACHMENTS_PER_MESSAGE}.`);
    }

    const uniqueIds = Array.from(new Set(attachmentIds.filter((id) => typeof id === 'string' && UPLOAD_ID_RE.test(id))));
    const resolved: ResolvedChatAttachment[] = [];
    let totalBytes = 0;

    for (const id of uniqueIds) {
      const scopedKey = `${tunnelId}:${id}`;
      const record = this.stored.get(scopedKey);
      if (!record || record.tunnelId !== tunnelId) {
        throw new Error('Nie znaleziono załącznika lub wygasła sesja przesyłania — dodaj plik ponownie.');
      }
      if (!fs.existsSync(record.filePath)) {
        this.stored.delete(scopedKey);
        throw new Error('Plik załącznika nie jest już dostępny — prześlij go ponownie.');
      }
      const buffer = fs.readFileSync(record.filePath);
      totalBytes += buffer.length;
      if (totalBytes > MAX_TOTAL_ATTACHMENTS_BYTES) {
        throw new Error(
          `Łączny rozmiar załączników przekracza limit ${formatBytesCompact(MAX_TOTAL_ATTACHMENTS_BYTES)}.`
        );
      }
      resolved.push({
        meta: {
          ...record.meta,
          orderIndex: resolved.length,
        },
        buffer,
        extractedText: record.extractedText,
      });
    }

    return resolved;
  }
}
