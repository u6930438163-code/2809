import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import type { SafeImageMime } from './mediaVault.ts';

const execFileAsync = promisify(execFile);

export type LocalRenderKind =
  | 'bar_chart'
  | 'line_chart'
  | 'radar_triangle'
  | 'diagram'
  | 'orbital_map'
  | 'infographic';

export type LocalImageFormat = 'png' | 'jpeg' | 'webp';

export interface LocalRenderRequest {
  kind: LocalRenderKind;
  title: string;
  subtitle?: string;
  format?: LocalImageFormat;
  width?: number;
  height?: number;
  labels?: string[];
  values?: number[];
  series?: Array<{ name: string; values: number[]; color?: string }>;
  nodes?: Array<{ id: string; label: string; sublabel?: string }>;
  edges?: Array<{ from: string; to: string; label?: string }>;
  metrics?: Array<{ label: string; value: string; pct?: number }>;
  unit?: string;
}

export interface LocalRenderResult {
  buffer: Buffer;
  mimeType: SafeImageMime;
  ext: '.png' | '.jpg' | '.webp';
  width: number;
  height: number;
  rendererEngine: string;
}

type Rgba = [number, number, number, number];

const PALETTE: Record<string, Rgba> = {
  bg: [7, 9, 14, 255],
  card: [13, 17, 24, 255],
  cardInner: [9, 13, 20, 255],
  border: [30, 41, 59, 255],
  borderBright: [51, 65, 85, 255],
  grid: [24, 34, 50, 255],
  text: [241, 245, 249, 255],
  muted: [148, 163, 184, 255],
  cyan: [6, 182, 212, 255],
  cyanSoft: [103, 232, 249, 255],
  emerald: [16, 185, 129, 255],
  amber: [245, 158, 11, 255],
  rose: [244, 63, 94, 255],
  violet: [139, 92, 246, 255],
  sky: [56, 189, 248, 255],
};

const SERIES_COLORS: Rgba[] = [
  PALETTE.cyan,
  PALETTE.emerald,
  PALETTE.amber,
  PALETTE.rose,
  PALETTE.violet,
  PALETTE.sky,
];

// Minimal crisp 5x7 bitmap font for uppercase ASCII + digits + symbols
const FONT_5X7: Record<string, string[]> = {
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ',': ['00000', '00000', '00000', '00000', '00100', '00100', '01000'],
  ':': ['00000', '00100', '00100', '00000', '00100', '00100', '00000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '+': ['00000', '00100', '00100', '11111', '00100', '00100', '00000'],
  '%': ['11001', '11010', '00100', '00100', '01011', '10011', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  '=': ['00000', '00000', '11111', '00000', '11111', '00000', '00000'],
  '#': ['01010', '11111', '01010', '01010', '11111', '01010', '00000'],
  '_': ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '>': ['10000', '01000', '00100', '00010', '00100', '01000', '10000'],
  '<': ['00010', '00100', '01000', '10000', '01000', '00100', '00010'],
  '[': ['01110', '01000', '01000', '01000', '01000', '01000', '01110'],
  ']': ['01110', '00010', '00010', '00010', '00010', '00010', '01110'],
  '|': ['00100', '00100', '00100', '00100', '00100', '00100', '00100'],
};

function normalizeGlyphText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[łŁ]/g, 'L')
    .replace(/[·•]/g, '|')
    .replace(/[→⇒]/g, '>')
    .replace(/[×]/g, 'X')
    .toUpperCase();
}

function parseHexColor(hex?: string): Rgba | null {
  if (!hex || typeof hex !== 'string') return null;
  const m = hex.trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255, 255];
}

class PixelSurface {
  public readonly width: number;
  public readonly height: number;
  public readonly data: Uint8Array;

  constructor(width: number, height: number, bg: Rgba = PALETTE.bg) {
    this.width = Math.max(320, Math.min(1600, Math.round(width)));
    this.height = Math.max(240, Math.min(1200, Math.round(height)));
    this.data = new Uint8Array(this.width * this.height * 4);
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = bg[0];
      this.data[i + 1] = bg[1];
      this.data[i + 2] = bg[2];
      this.data[i + 3] = bg[3];
    }
  }

  public blendPixel(x: number, y: number, color: Rgba): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= this.width || iy >= this.height) return;
    const idx = (iy * this.width + ix) * 4;
    const a = color[3] / 255;
    if (a >= 0.999) {
      this.data[idx] = color[0];
      this.data[idx + 1] = color[1];
      this.data[idx + 2] = color[2];
      this.data[idx + 3] = 255;
      return;
    }
    const inv = 1 - a;
    this.data[idx] = Math.round(color[0] * a + this.data[idx] * inv);
    this.data[idx + 1] = Math.round(color[1] * a + this.data[idx + 1] * inv);
    this.data[idx + 2] = Math.round(color[2] * a + this.data[idx + 2] * inv);
    this.data[idx + 3] = 255;
  }

  public fillRect(x: number, y: number, w: number, h: number, color: Rgba): void {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    for (let py = y0; py < y1; py += 1) {
      for (let px = x0; px < x1; px += 1) {
        this.blendPixel(px, py, color);
      }
    }
  }

  public strokeRect(x: number, y: number, w: number, h: number, color: Rgba, thickness = 1): void {
    this.fillRect(x, y, w, thickness, color);
    this.fillRect(x, y + h - thickness, w, thickness, color);
    this.fillRect(x, y, thickness, h, color);
    this.fillRect(x + w - thickness, y, thickness, h, color);
  }

  public drawLine(x0: number, y0: number, x1: number, y1: number, color: Rgba, thickness = 1): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
    const r = Math.max(0, Math.floor((thickness - 1) / 2));
    for (let i = 0; i <= steps; i += 1) {
      const px = x0 + (dx * i) / steps;
      const py = y0 + (dy * i) / steps;
      if (r === 0) {
        this.blendPixel(px, py, color);
      } else {
        this.fillRect(px - r, py - r, thickness, thickness, color);
      }
    }
  }

  public fillCircle(cx: number, cy: number, radius: number, color: Rgba): void {
    const r2 = radius * radius;
    for (let dy = -Math.ceil(radius); dy <= Math.ceil(radius); dy += 1) {
      for (let dx = -Math.ceil(radius); dx <= Math.ceil(radius); dx += 1) {
        if (dx * dx + dy * dy <= r2) {
          this.blendPixel(cx + dx, cy + dy, color);
        }
      }
    }
  }

  public strokeCircle(cx: number, cy: number, radius: number, color: Rgba, thickness = 1.5): void {
    const steps = Math.max(64, Math.ceil(2 * Math.PI * radius));
    for (let i = 0; i < steps; i += 1) {
      const angle = (2 * Math.PI * i) / steps;
      const px = cx + radius * Math.cos(angle);
      const py = cy + radius * Math.sin(angle);
      if (thickness <= 1.5) {
        this.blendPixel(px, py, color);
      } else {
        this.fillCircle(px, py, thickness / 2, color);
      }
    }
  }

  public fillPolygon(points: Array<[number, number]>, color: Rgba): void {
    if (points.length < 3) return;
    let minY = this.height;
    let maxY = 0;
    for (const [, y] of points) {
      minY = Math.min(minY, Math.floor(y));
      maxY = Math.max(maxY, Math.ceil(y));
    }
    minY = Math.max(0, minY);
    maxY = Math.min(this.height - 1, maxY);
    for (let y = minY; y <= maxY; y += 1) {
      const intersections: number[] = [];
      for (let i = 0; i < points.length; i += 1) {
        const [x1, y1] = points[i];
        const [x2, y2] = points[(i + 1) % points.length];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          const t = (y - y1) / (y2 - y1);
          intersections.push(x1 + t * (x2 - x1));
        }
      }
      intersections.sort((a, b) => a - b);
      for (let i = 0; i + 1 < intersections.length; i += 2) {
        const startX = Math.max(0, Math.floor(intersections[i]));
        const endX = Math.min(this.width - 1, Math.ceil(intersections[i + 1]));
        for (let x = startX; x <= endX; x += 1) {
          this.blendPixel(x, y, color);
        }
      }
    }
  }

  public strokePolygon(points: Array<[number, number]>, color: Rgba, thickness = 2): void {
    for (let i = 0; i < points.length; i += 1) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      this.drawLine(a[0], a[1], b[0], b[1], color, thickness);
    }
  }

  public drawText(text: string, x: number, y: number, color: Rgba, scale = 2, maxChars = 64): void {
    const clean = normalizeGlyphText(text).slice(0, maxChars);
    let cursorX = Math.round(x);
    const startY = Math.round(y);
    for (const ch of clean) {
      const glyph = FONT_5X7[ch] ?? FONT_5X7[' '];
      for (let row = 0; row < 7; row += 1) {
        const line = glyph[row];
        for (let col = 0; col < 5; col += 1) {
          if (line[col] === '1') {
            this.fillRect(cursorX + col * scale, startY + row * scale, scale, scale, color);
          }
        }
      }
      cursorX += 6 * scale;
    }
  }

  public measureTextWidth(text: string, scale = 2, maxChars = 64): number {
    const clean = normalizeGlyphText(text).slice(0, maxChars);
    return Math.max(0, clean.length * 6 * scale - scale);
  }
}

// Pure-Node CRC32 + PNG encoder (zero native deps)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, payload: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(payload.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, payload])), 0);
  return Buffer.concat([len, typeBuf, payload, crcBuf]);
}

export function encodePngRgba(width: number, height: number, rgba: Uint8Array): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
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
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawFrameHeader(surface: PixelSurface, title: string, subtitle: string, badge: string): void {
  surface.strokeRect(12, 12, surface.width - 24, surface.height - 24, PALETTE.border, 2);
  surface.fillRect(14, 14, surface.width - 28, 72, PALETTE.card);
  surface.fillRect(14, 86, surface.width - 28, 2, PALETTE.border);
  surface.fillRect(14, 14, 4, 72, PALETTE.cyan);

  surface.drawText(badge, 30, 24, PALETTE.cyan, 1, 56);
  surface.drawText(title, 30, 38, PALETTE.text, 2, 46);
  if (subtitle) {
    surface.drawText(subtitle, 30, 62, PALETTE.muted, 1, 96);
  }
  const footer = 'SYSTEM 2810 | LOCAL RENDER ENGINE | ZERO-CLOUD | VPN E2E';
  surface.drawText(footer, 26, surface.height - 28, PALETTE.muted, 1, 76);
}

function renderBarChart(surface: PixelSurface, req: LocalRenderRequest): void {
  const labels = req.labels && req.labels.length > 0 ? req.labels.slice(0, 10) : ['C', 'P', 'K', 'VPN', 'ARS'];
  const rawValues = req.values && req.values.length > 0 ? req.values.slice(0, labels.length) : [94, 88, 100, 99, 92];
  const values = labels.map((_, idx) => {
    const v = Number(rawValues[idx]);
    return Number.isFinite(v) ? v : 0;
  });

  const left = 84;
  const right = surface.width - 44;
  const top = 122;
  const bottom = surface.height - 82;
  const plotW = right - left;
  const plotH = bottom - top;
  const maxVal = Math.max(1, ...values.map((v) => Math.abs(v))) * 1.12;

  surface.fillRect(left, top, plotW, plotH, PALETTE.cardInner);
  surface.strokeRect(left, top, plotW, plotH, PALETTE.border, 1);

  for (let i = 0; i <= 4; i += 1) {
    const gy = bottom - (plotH * i) / 4;
    surface.drawLine(left, gy, right, gy, PALETTE.grid, 1);
    const tick = ((maxVal * i) / 4).toFixed(maxVal < 10 ? 1 : 0);
    surface.drawText(tick, 24, gy - 4, PALETTE.muted, 1, 9);
  }

  const slotW = plotW / labels.length;
  const barW = Math.max(20, Math.min(76, slotW * 0.56));
  const unit = req.unit ? ` ${req.unit}` : '';

  for (let i = 0; i < labels.length; i += 1) {
    const val = Math.max(0, values[i]);
    const barH = Math.max(4, (val / maxVal) * (plotH - 18));
    const bx = left + i * slotW + (slotW - barW) / 2;
    const by = bottom - barH;
    const col = SERIES_COLORS[i % SERIES_COLORS.length];
    surface.fillRect(bx, by, barW, barH, [col[0], col[1], col[2], 210]);
    surface.strokeRect(bx, by, barW, barH, col, 2);

    const valLabel = `${Number(val.toFixed(1))}${unit}`;
    const vw = surface.measureTextWidth(valLabel, 1, 12);
    surface.drawText(valLabel, bx + (barW - vw) / 2, Math.max(top + 4, by - 14), PALETTE.text, 1, 12);

    const lbl = labels[i].slice(0, 10);
    const lw = surface.measureTextWidth(lbl, 1, 10);
    surface.drawText(lbl, bx + (barW - lw) / 2, bottom + 12, PALETTE.cyanSoft, 1, 10);
  }
}

function renderLineChart(surface: PixelSurface, req: LocalRenderRequest): void {
  const labels = req.labels && req.labels.length > 0 ? req.labels.slice(0, 12) : ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'];
  const series =
    req.series && req.series.length > 0
      ? req.series.slice(0, 4)
      : [
          {
            name: 'POMIAR',
            values: req.values && req.values.length > 0 ? req.values : [24, 41, 58, 72, 86, 97],
          },
        ];

  const allVals = series.flatMap((s) => s.values.filter((v) => Number.isFinite(v)));
  const minVal = Math.min(0, ...(allVals.length ? allVals : [0]));
  const maxVal = Math.max(1, ...(allVals.length ? allVals : [100])) * 1.1;
  const span = Math.max(1e-6, maxVal - minVal);

  const left = 84;
  const right = surface.width - 44;
  const top = 128;
  const bottom = surface.height - 84;
  const plotW = right - left;
  const plotH = bottom - top;

  surface.fillRect(left, top, plotW, plotH, PALETTE.cardInner);
  surface.strokeRect(left, top, plotW, plotH, PALETTE.border, 1);

  for (let i = 0; i <= 4; i += 1) {
    const gy = bottom - (plotH * i) / 4;
    surface.drawLine(left, gy, right, gy, PALETTE.grid, 1);
    const tick = (minVal + (span * i) / 4).toFixed(span < 10 ? 1 : 0);
    surface.drawText(tick, 24, gy - 4, PALETTE.muted, 1, 9);
  }

  let legendX = left;
  series.forEach((s, sIdx) => {
    const col = parseHexColor(s.color) ?? SERIES_COLORS[sIdx % SERIES_COLORS.length];
    surface.fillRect(legendX, 102, 16, 6, col);
    surface.drawText(s.name.slice(0, 14), legendX + 22, 100, PALETTE.text, 1, 14);
    legendX += Math.max(110, surface.measureTextWidth(s.name, 1, 14) + 42);

    const pts: Array<[number, number]> = [];
    const n = Math.max(2, s.values.length);
    for (let i = 0; i < s.values.length; i += 1) {
      const px = left + 20 + ((plotW - 40) * i) / (n - 1);
      const py = bottom - ((s.values[i] - minVal) / span) * (plotH - 20) - 10;
      pts.push([px, py]);
    }
    for (let i = 0; i + 1 < pts.length; i += 1) {
      surface.drawLine(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], col, 3);
    }
    for (const [px, py] of pts) {
      surface.fillCircle(px, py, 5, col);
      surface.fillCircle(px, py, 2, PALETTE.bg);
    }
  });

  const denom = Math.max(1, labels.length - 1);
  for (let i = 0; i < labels.length; i += 1) {
    const px = left + 20 + ((plotW - 40) * i) / denom;
    const lbl = labels[i].slice(0, 8);
    const lw = surface.measureTextWidth(lbl, 1, 8);
    surface.drawText(lbl, px - lw / 2, bottom + 12, PALETTE.cyanSoft, 1, 8);
  }
}

function renderRadarTriangle(surface: PixelSurface, req: LocalRenderRequest): void {
  const labels = req.labels && req.labels.length >= 3 ? req.labels.slice(0, 6) : ['CAPABILITIES C', 'PERFORMANCE P', 'CORRECTNESS K'];
  const vals = req.values && req.values.length >= 3 ? req.values.slice(0, labels.length) : [100, 94, 100];
  const cx = surface.width / 2;
  const cy = (surface.height + 64) / 2;
  const rMax = Math.min(surface.width, surface.height - 130) * 0.36;

  const polar = (r: number, idx: number): [number, number] => {
    const angle = -Math.PI / 2 + (2 * Math.PI * idx) / labels.length;
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
  };

  for (const ring of [1, 0.66, 0.33]) {
    const poly = labels.map((_, idx) => polar(rMax * ring, idx));
    surface.strokePolygon(poly, ring === 1 ? PALETTE.borderBright : PALETTE.grid, ring === 1 ? 2 : 1);
  }
  for (let i = 0; i < labels.length; i += 1) {
    const [ox, oy] = polar(rMax, i);
    surface.drawLine(cx, cy, ox, oy, PALETTE.grid, 1);
  }

  const antiPoly = labels.map((_, i) => polar(Math.max(10, rMax * (1 - Math.max(0, Math.min(100, vals[i])) / 100)), i));
  surface.fillPolygon(antiPoly, [244, 63, 94, 48]);
  surface.strokePolygon(antiPoly, PALETTE.rose, 2);

  const valPoly = labels.map((_, i) => polar(Math.max(10, rMax * (Math.max(0, Math.min(100, vals[i])) / 100)), i));
  surface.fillPolygon(valPoly, [6, 182, 212, 84]);
  surface.strokePolygon(valPoly, PALETTE.cyan, 3);

  surface.fillCircle(cx, cy, 4, PALETTE.text);
  surface.drawText('0D', cx + 8, cy - 4, PALETTE.muted, 1, 4);

  for (let i = 0; i < labels.length; i += 1) {
    const [lx, ly] = polar(rMax + 26, i);
    const txt = `${labels[i]} ${Math.round(vals[i])}%`;
    const w = surface.measureTextWidth(txt, 1, 20);
    surface.drawText(txt, Math.max(24, Math.min(surface.width - w - 24, lx - w / 2)), ly - 4, PALETTE.cyanSoft, 1, 20);
  }
}

function renderDiagram(surface: PixelSurface, req: LocalRenderRequest): void {
  const nodes =
    req.nodes && req.nodes.length > 0
      ? req.nodes.slice(0, 6)
      : [
          { id: 'n1', label: 'VPN E2E', sublabel: 'AES-256-GCM' },
          { id: 'n2', label: 'MEDIA VAULT', sublabel: 'PNG/JPG/WEBP' },
          { id: 'n3', label: 'VISION VLLM', sublabel: 'LLAMA-4-SCOUT' },
          { id: 'n4', label: 'GPT-OSS 20B', sublabel: 'CHAN_GPT_OSS' },
        ];

  const cols = Math.min(nodes.length, 3);
  const rows = Math.ceil(nodes.length / cols);
  const boxW = Math.min(220, Math.floor((surface.width - 110) / cols) - 24);
  const boxH = 82;
  const startY = rows === 1 ? Math.floor((surface.height + 60 - boxH) / 2) : 138;
  const rowGap = 128;

  const positions = new Map<string, { cx: number; cy: number; x: number; y: number }>();

  nodes.forEach((node, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const rowItems = Math.min(cols, nodes.length - r * cols);
    const totalRowW = rowItems * boxW + (rowItems - 1) * 44;
    const rowStartX = Math.floor((surface.width - totalRowW) / 2);
    const x = rowStartX + c * (boxW + 44);
    const y = startY + r * rowGap;
    positions.set(node.id, { cx: x + boxW / 2, cy: y + boxH / 2, x, y });
  });

  const edges: Array<{ from: string; to: string; label?: string }> =
    req.edges && req.edges.length > 0
      ? req.edges
      : nodes.slice(0, -1).map((n, idx) => ({ from: n.id, to: nodes[idx + 1].id }));

  for (const edge of edges) {
    const a = positions.get(edge.from);
    const b = positions.get(edge.to);
    if (!a || !b) continue;
    surface.drawLine(a.cx, a.cy, b.cx, b.cy, PALETTE.cyan, 2);
    const mx = (a.cx + b.cx) / 2;
    const my = (a.cy + b.cy) / 2;
    surface.fillCircle(mx, my, 4, PALETTE.emerald);
    if (edge.label) {
      surface.drawText(edge.label.slice(0, 12), mx + 8, my - 10, PALETTE.amber, 1, 12);
    }
  }

  nodes.forEach((node, idx) => {
    const pos = positions.get(node.id);
    if (!pos) return;
    const accent = SERIES_COLORS[idx % SERIES_COLORS.length];
    surface.fillRect(pos.x, pos.y, boxW, boxH, PALETTE.card);
    surface.strokeRect(pos.x, pos.y, boxW, boxH, accent, 2);
    surface.fillRect(pos.x, pos.y, boxW, 5, accent);
    surface.drawText(node.label, pos.x + 14, pos.y + 22, PALETTE.text, 2, 16);
    if (node.sublabel) {
      surface.drawText(node.sublabel, pos.x + 14, pos.y + 52, PALETTE.muted, 1, 28);
    }
  });
}

function renderOrbitalMap(surface: PixelSurface, req: LocalRenderRequest): void {
  const cx = surface.width * 0.42;
  const cy = (surface.height + 70) / 2;
  const rOuter = Math.min(surface.width * 0.3, (surface.height - 140) * 0.44);

  for (const frac of [1, 0.72, 0.45, 0.2]) {
    surface.strokeCircle(cx, cy, rOuter * frac, frac === 1 ? PALETTE.cyan : PALETTE.grid, frac === 1 ? 2 : 1);
  }
  surface.drawLine(cx - rOuter - 18, cy, cx + rOuter + 18, cy, PALETTE.grid, 1);
  surface.drawLine(cx, cy - rOuter - 18, cx, cy + rOuter + 18, PALETTE.grid, 1);
  surface.fillCircle(cx, cy, 10, PALETTE.cyan);
  surface.drawText('2809', cx + 14, cy - 6, PALETTE.text, 1, 8);

  const labels = req.labels && req.labels.length > 0 ? req.labels.slice(0, 6) : ['LEO', 'SHIELD', 'VLLM', 'VISION'];
  labels.forEach((lbl, idx) => {
    const ang = (2 * Math.PI * idx) / labels.length - Math.PI / 4;
    const rad = rOuter * (0.45 + ((idx % 3) * 0.24));
    const px = cx + rad * Math.cos(ang);
    const py = cy + rad * Math.sin(ang);
    const col = SERIES_COLORS[idx % SERIES_COLORS.length];
    surface.drawLine(cx, cy, px, py, [col[0], col[1], col[2], 120], 1);
    surface.fillCircle(px, py, 6, col);
    surface.drawText(lbl.slice(0, 10), px + 10, py - 4, col, 1, 10);
  });

  const panelX = Math.floor(surface.width * 0.68);
  const panelW = surface.width - panelX - 28;
  surface.fillRect(panelX, 114, panelW, surface.height - 160, PALETTE.card);
  surface.strokeRect(panelX, 114, panelW, surface.height - 160, PALETTE.border, 1);
  surface.drawText('ORBITAL TELEMETRY', panelX + 14, 130, PALETTE.cyan, 1, 22);
  const metrics =
    req.metrics && req.metrics.length > 0
      ? req.metrics.slice(0, 5)
      : [
          { label: 'ORBIT', value: 'LEO-2809 418KM' },
          { label: 'SHIELD', value: '96 PCT' },
          { label: 'REACTOR', value: '480 MW' },
          { label: 'VPN E2E', value: 'AES-256-GCM' },
        ];
  metrics.forEach((m, i) => {
    const my = 160 + i * 54;
    surface.drawText(m.label.slice(0, 18), panelX + 14, my, PALETTE.muted, 1, 18);
    surface.drawText(m.value.slice(0, 20), panelX + 14, my + 14, PALETTE.text, 1, 20);
    surface.fillRect(panelX + 14, my + 32, panelW - 28, 1, PALETTE.grid);
  });
}

function renderInfographic(surface: PixelSurface, req: LocalRenderRequest): void {
  const metrics =
    req.metrics && req.metrics.length > 0
      ? req.metrics.slice(0, 6)
      : [
          { label: 'CONVERSATION MODEL', value: 'GPT-OSS 20B', pct: 100 },
          { label: 'VISION BRIDGE', value: 'LLAMA-4-SCOUT', pct: 100 },
          { label: 'MEDIA VAULT', value: 'ENCRYPTED', pct: 98 },
          { label: 'TRANSPORT', value: 'VPN E2E', pct: 100 },
        ];

  const cols = metrics.length <= 2 ? metrics.length : 2;
  const rows = Math.ceil(metrics.length / cols);
  const pad = 28;
  const gap = 20;
  const cardW = Math.floor((surface.width - pad * 2 - gap * (cols - 1)) / cols);
  const cardH = Math.min(132, Math.floor((surface.height - 160 - gap * (rows - 1)) / rows));

  metrics.forEach((m, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const x = pad + c * (cardW + gap);
    const y = 114 + r * (cardH + gap);
    const col = SERIES_COLORS[idx % SERIES_COLORS.length];
    surface.fillRect(x, y, cardW, cardH, PALETTE.card);
    surface.strokeRect(x, y, cardW, cardH, PALETTE.borderBright, 1);
    surface.fillRect(x, y, 5, cardH, col);
    surface.drawText(m.label.slice(0, 28), x + 18, y + 18, PALETTE.muted, 1, 28);
    surface.drawText(m.value.slice(0, 20), x + 18, y + 40, PALETTE.text, 2, 20);
    if (typeof m.pct === 'number' && Number.isFinite(m.pct)) {
      const clamped = Math.max(0, Math.min(100, m.pct));
      const barW = cardW - 36;
      surface.fillRect(x + 18, y + cardH - 28, barW, 10, PALETTE.grid);
      surface.fillRect(x + 18, y + cardH - 28, Math.round((barW * clamped) / 100), 10, col);
    }
  });
}

async function convertPngBufferToFormat(
  pngBuffer: Buffer,
  format: LocalImageFormat
): Promise<{ buffer: Buffer; mimeType: SafeImageMime; ext: '.png' | '.jpg' | '.webp'; encoder: string }> {
  if (format === 'png') {
    return {
      buffer: pngBuffer,
      mimeType: 'image/png',
      ext: '.png',
      encoder: 'local-pure-ts-png',
    };
  }
  const targetArg = format === 'webp' ? 'webp:-' : 'jpeg:-';
  const imBin =
    ['/usr/bin/convert', '/usr/bin/magick', '/usr/local/bin/convert', '/usr/local/bin/magick'].find((p) =>
      fs.existsSync(p)
    ) ?? 'convert';
  const child = execFileAsync(imBin, ['png:-', '-strip', '-quality', '88', targetArg], {
    encoding: 'buffer',
    maxBuffer: 12 * 1024 * 1024,
    timeout: 6000,
  });
  if (child.child.stdin) {
    child.child.stdin.end(pngBuffer);
  }
  const { stdout } = await child;
  const outBuf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
  if (outBuf.length < 16) {
    throw new Error(`Lokalna konwersja obrazu do formatu ${format.toUpperCase()} nie powiodła się.`);
  }
  return {
    buffer: outBuf,
    mimeType: format === 'webp' ? 'image/webp' : 'image/jpeg',
    ext: format === 'webp' ? '.webp' : '.jpg',
    encoder: `local-pure-ts-png+imagemagick-${format}`,
  };
}

export async function renderLocalGraphicImage(req: LocalRenderRequest): Promise<LocalRenderResult> {
  const width = Math.max(480, Math.min(1400, Math.round(req.width ?? 860)));
  const height = Math.max(320, Math.min(1000, Math.round(req.height ?? 520)));
  const format: LocalImageFormat =
    req.format === 'jpeg' || req.format === 'webp' || req.format === 'png' ? req.format : 'png';

  const surface = new PixelSurface(width, height, PALETTE.bg);
  const badgeMap: Record<LocalRenderKind, string> = {
    bar_chart: 'ARS-360 / LOCAL BAR CHART',
    line_chart: 'ARS-360 / LOCAL LINE SERIES',
    radar_triangle: 'ARS-360 / DUAL EVALUATION TRIANGLE',
    diagram: 'SYSTEM 2810 / ARCHITECTURE DIAGRAM',
    orbital_map: 'SHIP 2809 / ORBITAL VISUALIZATION',
    infographic: 'SYSTEM 2810 / METRICS INFOGRAPHIC',
  };

  drawFrameHeader(
    surface,
    (req.title || 'Wizualizacja Systemu 2810').slice(0, 60),
    (req.subtitle || `Format: ${format.toUpperCase()} | ${width}x${height} px`).slice(0, 96),
    badgeMap[req.kind] || 'SYSTEM 2810 / VISUAL'
  );

  if (req.kind === 'bar_chart') {
    renderBarChart(surface, req);
  } else if (req.kind === 'line_chart') {
    renderLineChart(surface, req);
  } else if (req.kind === 'radar_triangle') {
    renderRadarTriangle(surface, req);
  } else if (req.kind === 'diagram') {
    renderDiagram(surface, req);
  } else if (req.kind === 'orbital_map') {
    renderOrbitalMap(surface, req);
  } else {
    renderInfographic(surface, req);
  }

  const pngBuffer = encodePngRgba(surface.width, surface.height, surface.data);
  const encoded = await convertPngBufferToFormat(pngBuffer, format);

  return {
    buffer: encoded.buffer,
    mimeType: encoded.mimeType,
    ext: encoded.ext,
    width: surface.width,
    height: surface.height,
    rendererEngine: encoded.encoder,
  };
}
