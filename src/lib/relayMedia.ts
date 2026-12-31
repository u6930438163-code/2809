/** Bounded, transport-neutral PNG payloads for the authenticated 2809 relay. */
export const RELAY_IMAGE_MAX_BYTES = 24 * 1024;
export const RELAY_IMAGE_MAX_DIMENSION = 256;
export const RELAY_IMAGE_PROVIDER = 'bastilla-local-diagnostic' as const;
export const RELAY_IMAGE_MODEL = 'none' as const;

export interface RelayImage {
  mimeType: 'image/png';
  data: string;
  sha256: string;
}

const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1, b = 0;
  for (const byte of bytes) { a = (a + byte) % 65521; b = (b + a) % 65521; }
  return ((b << 16) | a) >>> 0;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((size, p) => size + p.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

function uint32(value: number): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(4);
  new DataView(result.buffer).setUint32(0, value);
  return result;
}

function pngChunk(name: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const contents = concat(new TextEncoder().encode(name), data);
  return concat(uint32(data.length), contents, uint32(crc32(contents)));
}

/** A valid zlib stream with one final stored DEFLATE block. No native codec or external source. */
function deflateStored(data: Uint8Array): Uint8Array<ArrayBuffer> {
  if (data.length > 65535) throw new RangeError('PNG_DIAGNOSTIC_PIXEL_LIMIT');
  const length = data.length;
  const complement = (~length) & 0xffff;
  return concat(new Uint8Array([0x78, 0x01, 0x01, length & 255, length >>> 8, complement & 255, complement >>> 8]), data, uint32(adler32(data)));
}

function base64(bytes: Uint8Array): string {
  // Payload capped at 24 KiB; avoid large spread/apply or platform Buffer APIs.
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Generate a real, deterministic, locally synthesized 32×24 RGB checkerboard PNG. */
export async function makeRelayTestImage(): Promise<RelayImage> {
  const width = 32, height = 24;
  const header = concat(uint32(width), uint32(height), new Uint8Array([8, 2, 0, 0, 0]));
  const pixels = new Uint8Array(height * (width * 3 + 1));
  const colors = [[25, 68, 95], [67, 201, 202], [245, 190, 62], [240, 240, 240]];
  let offset = 0;
  for (let y = 0; y < height; y++) {
    pixels[offset++] = 0; // PNG row filter: none
    for (let x = 0; x < width; x++) {
      const color = colors[(Math.floor(x / 8) + Math.floor(y / 8)) % colors.length];
      for (const component of color) pixels[offset++] = component;
    }
  }
  const bytes = concat(signature, pngChunk('IHDR', header), pngChunk('IDAT', deflateStored(pixels)), pngChunk('IEND', new Uint8Array()));
  return { mimeType: 'image/png', data: base64(bytes), sha256: await sha256(bytes) };
}

/** Strict transport validation, without reading files, accepting URLs, or decoding untrusted pixels. */
export async function validateRelayImage(input: unknown): Promise<RelayImage | null> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const image = input as Record<string, unknown>;
  if (Object.keys(image).some(key => !['mimeType', 'data', 'sha256'].includes(key))) return null;
  if (image.mimeType !== 'image/png' || typeof image.data !== 'string' || typeof image.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(image.sha256)) return null;
  const encoded = image.data;
  if (!encoded.length || encoded.length > 4 * Math.ceil(RELAY_IMAGE_MAX_BYTES / 3) || encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return null;
  try {
    const binary = atob(encoded);
    if (binary.length < 45 || binary.length > RELAY_IMAGE_MAX_BYTES) return null;
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    if (base64(bytes) !== encoded || !signature.every((byte, i) => byte === bytes[i])) return null;
    const view = new DataView(bytes.buffer);
    if (view.getUint32(8) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return null;
    const width = view.getUint32(16), height = view.getUint32(20);
    if (!width || !height || width > RELAY_IMAGE_MAX_DIMENSION || height > RELAY_IMAGE_MAX_DIMENSION) return null;
    // Accept a single, non-interlaced, 8-bit RGB/RGBA PNG only; reject animation and metadata.
    if (bytes[24] !== 8 || ![2, 6].includes(bytes[25]) || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] !== 0) return null;
    let offset = 8, sawData = false, ended = false;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset);
      if (length > bytes.length - offset - 12) return null;
      const start = offset + 4, end = start + 4 + length;
      const kind = String.fromCharCode(...bytes.subarray(start, start + 4));
      if (view.getUint32(end) !== crc32(bytes.subarray(start, end))) return null;
      if (kind === 'IHDR') { if (offset !== 8 || length !== 13) return null; }
      else if (kind === 'IDAT') { if (!length) return null; sawData = true; }
      else if (kind === 'IEND') { if (length || !sawData || end + 4 !== bytes.length) return null; ended = true; break; }
      else return null;
      offset = end + 4;
    }
    if (!ended || await sha256(bytes) !== image.sha256) return null;
    return { mimeType: 'image/png', data: encoded, sha256: image.sha256 };
  } catch { return null; }
}
