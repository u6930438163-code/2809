import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const resourcesDir = path.resolve(__dirname, '../resources');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const crcVal = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function blendPixel(buf, idx, r, g, b, a) {
  const alpha = clamp(a, 0, 1);
  if (alpha <= 0) return;
  const inv = 1 - alpha;
  buf[idx] = Math.round(r * alpha + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
  buf[idx + 3] = Math.round(clamp(alpha + (buf[idx + 3] / 255) * inv, 0, 1) * 255);
}

function roundedRectSdf(x, y, halfW, halfH, radius) {
  const dx = Math.abs(x) - halfW + radius;
  const dy = Math.abs(y) - halfH + radius;
  const out = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return out + inside - radius;
}

function segmentDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy || 1e-6;
  const t = clamp((wx * vx + wy * vy) / lenSq, 0, 1);
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}

function renderIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const aa = 1.6 / size;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      // Normalized coordinates in [-1, 1]
      const nx = ((px + 0.5) / size) * 2 - 1;
      const ny = ((py + 0.5) / size) * 2 - 1;
      const idx = (py * size + px) * 4;

      // Outer rounded squircle container
      const cardSdf = roundedRectSdf(nx, ny, 0.9, 0.9, 0.24);
      const cardAlpha = clamp(0.5 - cardSdf / aa, 0, 1);
      if (cardAlpha <= 0) continue;

      // Deep Meridian slate-navy gradient background
      const gradT = clamp((nx + ny + 2) / 4, 0, 1);
      let r = mix(10, 17, gradT);
      let g = mix(18, 30, gradT);
      let b = mix(34, 52, gradT);

      // Subtle cyan-emerald radial glow at center
      const rad = Math.hypot(nx, ny);
      const glow = Math.exp(-rad * rad * 2.8);
      r += glow * 12;
      g += glow * 44;
      b += glow * 58;

      buf[idx] = Math.round(clamp(r, 0, 255));
      buf[idx + 1] = Math.round(clamp(g, 0, 255));
      buf[idx + 2] = Math.round(clamp(b, 0, 255));
      buf[idx + 3] = Math.round(cardAlpha * 255);

      // Border highlight ring on rounded container
      const borderDist = Math.abs(cardSdf + 0.03);
      const borderAlpha = clamp(0.5 - (borderDist - 0.018) / aa, 0, 1) * cardAlpha;
      if (borderAlpha > 0) {
        const bt = clamp((nx - ny + 2) / 4, 0, 1);
        blendPixel(buf, idx, mix(34, 16, bt), mix(211, 185, bt), mix(238, 129, bt), borderAlpha * 0.8);
      }

      // Outer orbital ring
      const ringDist = Math.abs(rad - 0.58);
      const ringAlpha = clamp(0.5 - (ringDist - 0.032) / aa, 0, 1);
      if (ringAlpha > 0) {
        const rt = clamp((nx + 1) / 2, 0, 1);
        blendPixel(buf, idx, mix(56, 16, rt), mix(189, 185, rt), mix(248, 129, rt), ringAlpha * 0.92);
      }

      // Inner orbital accent arc (top-right / bottom-left)
      const innerRing = Math.abs(rad - 0.42);
      const innerAlpha = clamp(0.5 - (innerRing - 0.014) / aa, 0, 1) * 0.45;
      if (innerAlpha > 0) {
        blendPixel(buf, idx, 103, 232, 249, innerAlpha);
      }

      // Geometric Bastilla "B" / Command Chevron glyph
      const stem = segmentDist(nx, ny, -0.22, -0.34, -0.22, 0.34);
      const topBar = segmentDist(nx, ny, -0.22, -0.34, 0.14, -0.34);
      const topDiag = segmentDist(nx, ny, 0.14, -0.34, 0.24, -0.18);
      const topRet = segmentDist(nx, ny, 0.24, -0.18, 0.12, -0.02);
      const midBar = segmentDist(nx, ny, -0.22, -0.02, 0.16, -0.02);
      const botDiag = segmentDist(nx, ny, 0.16, -0.02, 0.28, 0.16);
      const botRet = segmentDist(nx, ny, 0.28, 0.16, 0.16, 0.34);
      const botBar = segmentDist(nx, ny, -0.22, 0.34, 0.16, 0.34);

      const glyphDist = Math.min(stem, topBar, topDiag, topRet, midBar, botDiag, botRet, botBar);
      const stroke = size <= 32 ? 0.075 : 0.058;
      const glyphAlpha = clamp(0.5 - (glyphDist - stroke) / aa, 0, 1);
      if (glyphAlpha > 0) {
        const gt = clamp((ny + 0.4) / 0.8, 0, 1);
        blendPixel(buf, idx, mix(240, 167, gt), mix(253, 243, gt), mix(250, 208, gt), glyphAlpha);
      }

      // Small emerald status beacon dot at top-right of orbital ring
      const dotDist = Math.hypot(nx - 0.41, ny + 0.41);
      const dotAlpha = clamp(0.5 - (dotDist - 0.075) / aa, 0, 1);
      if (dotAlpha > 0) {
        blendPixel(buf, idx, 52, 211, 153, dotAlpha);
      }
    }
  }

  return buf;
}

function buildIco(pngEntries) {
  const count = pngEntries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: ICO
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, png } of pngEntries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0; // color palette
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...pngEntries.map((e) => e.png)]);
}

fs.mkdirSync(resourcesDir, { recursive: true });

const png512 = encodePng(512, 512, renderIconRgba(512));
fs.writeFileSync(path.join(resourcesDir, 'icon.png'), png512);

const png32 = encodePng(32, 32, renderIconRgba(32));
fs.writeFileSync(path.join(resourcesDir, 'tray-icon.png'), png32);

const icoSizes = [256, 64, 48, 32, 16];
const icoEntries = icoSizes.map((size) => ({
  size,
  png: size === 32 ? png32 : encodePng(size, size, renderIconRgba(size)),
}));
const icoBuffer = buildIco(icoEntries);
fs.writeFileSync(path.join(resourcesDir, 'icon.ico'), icoBuffer);

console.log(
  `[icons] Generated resources/icon.png (${png512.length} B), tray-icon.png (${png32.length} B), icon.ico (${icoBuffer.length} B)`
);
