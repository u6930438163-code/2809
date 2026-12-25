import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'pdf-lib';
import { replace2809UiBlocks } from './interactiveBlockParser.ts';

export interface PdfMetricItem {
  label: string;
  value: string;
  note?: string;
}

export interface PdfSectionItem {
  heading: string;
  body?: string;
  bullets?: string[];
  pageBreakBefore?: boolean;
}

export interface PdfTableBlock {
  title?: string;
  columns: string[];
  rows: string[][];
}

export interface PdfChecklistItem {
  label: string;
  detail?: string;
  done?: boolean;
}

export interface PdfCodeBlock {
  title?: string;
  language?: string;
  code: string;
}

export interface PdfReportData {
  title: string;
  subtitle?: string;
  filename?: string;
  author?: string;
  category?: string;
  version?: string;
  timestamp?: string;
  summary?: string;
  tags?: string[];
  metrics?: PdfMetricItem[];
  sections?: PdfSectionItem[];
  tables?: PdfTableBlock[];
  checklist?: {
    title?: string;
    items: PdfChecklistItem[];
  };
  codeBlocks?: PdfCodeBlock[];
  markdownContent?: string;
  pageBreakPerSection?: boolean;
  footerNote?: string;
}

export interface GeneratedPdfResult {
  bytes: Uint8Array;
  filename: string;
  pageCount: number;
  sizeBytes: number;
  usedUnicodeFonts: boolean;
}

interface LoadedFontsBytes {
  regular: Uint8Array;
  bold: Uint8Array;
  mono: Uint8Array;
}

interface ParsedMarkdownBlocks {
  sections: PdfSectionItem[];
  tables: PdfTableBlock[];
  checklistItems: PdfChecklistItem[];
  codeBlocks: PdfCodeBlock[];
}

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const MARGIN_X = 46;
const MARGIN_TOP_CONT = 56;
const MARGIN_BOTTOM = 54;
const CONTENT_WIDTH = A4_WIDTH - MARGIN_X * 2;
const FULL_CONT_BODY_HEIGHT = A4_HEIGHT - MARGIN_TOP_CONT - MARGIN_BOTTOM;

const COLOR_NAVY = rgb(11 / 255, 17 / 255, 29 / 255);
const COLOR_NAVY_SOFT = rgb(15 / 255, 23 / 255, 42 / 255);
const COLOR_CYAN = rgb(6 / 255, 182 / 255, 212 / 255);
const COLOR_EMERALD = rgb(16 / 255, 185 / 255, 129 / 255);
const COLOR_INK = rgb(15 / 255, 23 / 255, 42 / 255);
const COLOR_BODY = rgb(51 / 255, 65 / 255, 85 / 255);
const COLOR_MUTED = rgb(100 / 255, 116 / 255, 139 / 255);
const COLOR_LIGHT_TEXT = rgb(226 / 255, 232 / 255, 240 / 255);
const COLOR_WHITE = rgb(1, 1, 1);
const COLOR_SURFACE = rgb(248 / 255, 250 / 255, 252 / 255);
const COLOR_BORDER = rgb(203 / 255, 213 / 255, 225 / 255);
const COLOR_ROW_ALT = rgb(241 / 255, 245 / 255, 249 / 255);

const POLISH_ASCII_MAP: Record<string, string> = {
  ą: 'a',
  ć: 'c',
  ę: 'e',
  ł: 'l',
  ń: 'n',
  ó: 'o',
  ś: 's',
  ź: 'z',
  ż: 'z',
  Ą: 'A',
  Ć: 'C',
  Ę: 'E',
  Ł: 'L',
  Ń: 'N',
  Ó: 'O',
  Ś: 'S',
  Ź: 'Z',
  Ż: 'Z',
};

let cachedFontBytesPromise: Promise<LoadedFontsBytes | null> | null = null;

export function sanitizePdfFilename(rawFilename?: string, fallbackTitle?: string): string {
  const source = (rawFilename || fallbackTitle || 'bastilla-os-projekt')
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(/\.\.+/g, ' ')
    .replace(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, (ch) => POLISH_ASCII_MAP[ch] ?? ch)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 72);

  const base = source || 'bastilla-os-projekt';
  return `${base}.pdf`;
}

export function formatPolishNoun(count: number, one: string, few: string, many: string): string {
  const n = Math.max(0, Math.floor(count));
  if (n === 1) return `1 ${one}`;
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)) {
    return `${n} ${few}`;
  }
  return `${n} ${many}`;
}

export function formatPolishPages(count: number): string {
  return formatPolishNoun(count, 'strona', 'strony', 'stron');
}

async function loadUnicodeFontBytes(): Promise<LoadedFontsBytes | null> {
  if (cachedFontBytesPromise) return cachedFontBytesPromise;

  cachedFontBytesPromise = (async () => {
    try {
      if (typeof window !== 'undefined' && typeof fetch === 'function') {
        const [regRes, boldRes, monoRes] = await Promise.all([
          fetch('/assets/fonts/LiberationSans-Regular.ttf'),
          fetch('/assets/fonts/LiberationSans-Bold.ttf'),
          fetch('/assets/fonts/LiberationMono-Regular.ttf'),
        ]);
        if (!regRes.ok || !boldRes.ok || !monoRes.ok) return null;
        const [regular, bold, mono] = await Promise.all([
          regRes.arrayBuffer().then((b) => new Uint8Array(b)),
          boldRes.arrayBuffer().then((b) => new Uint8Array(b)),
          monoRes.arrayBuffer().then((b) => new Uint8Array(b)),
        ]);
        return { regular, bold, mono };
      }

      // Node.js runtime (server-side verification & unit tests)
      const fsMod = await import(/* @vite-ignore */ 'node:fs');
      const pathMod = await import(/* @vite-ignore */ 'node:path');
      const cwd = process.cwd();
      const candidateDirs = [
        pathMod.join(cwd, 'public', 'assets', 'fonts'),
        pathMod.join(cwd, 'dist', 'assets', 'fonts'),
        '/usr/share/fonts/truetype/liberation',
      ];

      for (const dir of candidateDirs) {
        const regPath = pathMod.join(dir, 'LiberationSans-Regular.ttf');
        const boldPath = pathMod.join(dir, 'LiberationSans-Bold.ttf');
        const monoPath = pathMod.join(dir, 'LiberationMono-Regular.ttf');
        if (fsMod.existsSync(regPath) && fsMod.existsSync(boldPath) && fsMod.existsSync(monoPath)) {
          return {
            regular: new Uint8Array(fsMod.readFileSync(regPath)),
            bold: new Uint8Array(fsMod.readFileSync(boldPath)),
            mono: new Uint8Array(fsMod.readFileSync(monoPath)),
          };
        }
      }
      return null;
    } catch {
      return null;
    }
  })();

  return cachedFontBytesPromise;
}

function createGlyphSanitizer(font: PDFFont, allowUnicode: boolean): (text: string) => string {
  const charCache = new Map<string, string>();
  const probeChar = (ch: string): string => {
    const cached = charCache.get(ch);
    if (cached !== undefined) return cached;

    if (!allowUnicode && POLISH_ASCII_MAP[ch]) {
      const mapped = POLISH_ASCII_MAP[ch];
      charCache.set(ch, mapped);
      return mapped;
    }

    try {
      font.widthOfTextAtSize(ch, 10);
      charCache.set(ch, ch);
      return ch;
    } catch {
      const fallback =
        POLISH_ASCII_MAP[ch] ??
        (ch === '•' || ch === '·' ? '-' : ch === '—' || ch === '–' ? '-' : ch === '„' || ch === '”' ? '"' : '');
      try {
        if (fallback) font.widthOfTextAtSize(fallback, 10);
        charCache.set(ch, fallback);
        return fallback;
      } catch {
        charCache.set(ch, '');
        return '';
      }
    }
  };

  return (raw: string) => {
    const normalized = String(raw ?? '')
      .replace(/\r\n/g, '\n')
      .replace(/\t/g, '  ')
      .replace(/\u00A0/g, ' ');
    let out = '';
    for (const ch of normalized) {
      if (ch === '\n') {
        out += '\n';
      } else {
        out += probeChar(ch);
      }
    }
    return out;
  };
}

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1');
}

function wrapTextLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const safeMaxWidth = Math.max(24, maxWidth);
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trimEnd();
    if (!trimmed) {
      lines.push('');
      continue;
    }

    const words = trimmed.split(/\s+/);
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= safeMaxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (font.widthOfTextAtSize(word, fontSize) <= safeMaxWidth) {
          current = word;
        } else {
          // Hard-wrap long token (URL, identifier, hash)
          let chunk = '';
          for (const ch of word) {
            const next = chunk + ch;
            if (font.widthOfTextAtSize(next, fontSize) <= safeMaxWidth) {
              chunk = next;
            } else {
              if (chunk) lines.push(chunk);
              chunk = ch;
            }
          }
          current = chunk;
        }
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [''];
}

function formatDocDate(isoOrDate?: string): string {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) return isoOrDate || new Date().toISOString().slice(0, 10);
  try {
    return new Intl.DateTimeFormat('pl-PL', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace('T', ' ');
  }
}

function parseTableRowCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => stripInlineMarkdown(c.trim()));
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed);
}

const PAGE_BREAK_LINE_RE = /^(?:---\s*pagebreak\s*---|<!--\s*pagebreak\s*-->|\\pagebreak|\f)$/i;

/**
 * Parses arbitrary-length Markdown (headings, paragraphs, bullet/numbered lists,
 * GFM tables, checklists, fenced code blocks, and explicit page breaks) into structured PDF blocks.
 */
export function parseMarkdownToPdfBlocks(
  markdown: string,
  defaultHeading = 'Treść projektu'
): ParsedMarkdownBlocks {
  const normalized = String(markdown ?? '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  const sections: PdfSectionItem[] = [];
  const tables: PdfTableBlock[] = [];
  const checklistItems: PdfChecklistItem[] = [];
  const codeBlocks: PdfCodeBlock[] = [];

  let currentHeading = defaultHeading;
  let hasExplicitHeading = false;
  let pendingPageBreak = false;
  let sectionHadBlock = false;
  let currentBody: string[] = [];
  let currentBullets: string[] = [];

  const flushSection = () => {
    const body = currentBody.join('\n').trim();
    if (body || currentBullets.length > 0 || (hasExplicitHeading && sectionHadBlock)) {
      sections.push({
        heading: currentHeading,
        body: body || undefined,
        bullets: currentBullets.length > 0 ? [...currentBullets] : undefined,
        pageBreakBefore: pendingPageBreak || undefined,
      });
      pendingPageBreak = false;
    }
    sectionHadBlock = false;
    currentBody = [];
    currentBullets = [];
  };

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Explicit page break
    if (PAGE_BREAK_LINE_RE.test(trimmed)) {
      flushSection();
      pendingPageBreak = true;
      i += 1;
      continue;
    }

    // Fenced code blocks
    const fenceOpen = trimmed.match(/^```([a-zA-Z0-9._+-]*)\s*$/);
    if (fenceOpen) {
      const lang = fenceOpen[1] || 'text';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // consume closing ```

      if (lang.toLowerCase() !== '2809-ui') {
        const codeText = codeLines.join('\n').trimEnd();
        if (codeText) {
          sectionHadBlock = true;
          codeBlocks.push({
            title: hasExplicitHeading ? `${currentHeading} — kod` : 'Specyfikacja / kod',
            language: lang,
            code: codeText,
          });
        }
      }
      continue;
    }

    // Markdown headings (#, ##, ###, ####)
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      flushSection();
      currentHeading = stripInlineMarkdown(headingMatch[2].trim());
      hasExplicitHeading = true;
      i += 1;
      continue;
    }

    // GFM Tables (header line + separator line + body rows)
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const columns = parseTableRowCells(trimmed).filter((c) => c.length > 0);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowTrimmed = lines[i].trim();
        if (!rowTrimmed || !rowTrimmed.includes('|') || isTableSeparatorLine(rowTrimmed)) {
          break;
        }
        const cells = parseTableRowCells(rowTrimmed);
        if (cells.length > 0) {
          const normalizedRow = columns.map((_, cIdx) => cells[cIdx] ?? '—');
          rows.push(normalizedRow);
        }
        i += 1;
      }
      if (columns.length > 0 && rows.length > 0) {
        sectionHadBlock = true;
        tables.push({
          title: hasExplicitHeading ? currentHeading : undefined,
          columns,
          rows,
        });
      }
      continue;
    }

    // Checklist items: - [x] / - [ ]
    const checkMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (checkMatch) {
      const done = checkMatch[1].toLowerCase() === 'x';
      const text = stripInlineMarkdown(checkMatch[2].trim());
      sectionHadBlock = true;
      const dashSplit = text.split(/\s+[—–-]\s+/);
      if (dashSplit.length >= 2) {
        checklistItems.push({
          label: dashSplit[0].trim(),
          detail: dashSplit.slice(1).join(' — ').trim(),
          done,
        });
      } else {
        checklistItems.push({ label: text, done });
      }
      i += 1;
      continue;
    }

    // Bullet lists (- item / * item / • item)
    const bulletMatch = trimmed.match(/^(?:[-*•])\s+(.+)$/);
    if (bulletMatch) {
      currentBullets.push(stripInlineMarkdown(bulletMatch[1].trim()));
      i += 1;
      continue;
    }

    // Numbered lists (1. item / 2) item)
    const numListMatch = trimmed.match(/^(\d+[.)])\s+(.+)$/);
    if (numListMatch) {
      currentBullets.push(`${numListMatch[1]} ${stripInlineMarkdown(numListMatch[2].trim())}`);
      i += 1;
      continue;
    }

    // Horizontal rule -> paragraph separator
    if (/^(?:---|\*\*\*|___)$/.test(trimmed)) {
      currentBody.push('');
      i += 1;
      continue;
    }

    currentBody.push(stripInlineMarkdown(rawLine));
    i += 1;
  }

  flushSection();

  return { sections, tables, checklistItems, codeBlocks };
}

function computeTableColumnWidths(columns: string[], rows: string[][], totalWidth: number): number[] {
  const colCount = columns.length;
  if (colCount <= 0) return [];
  if (colCount === 1) return [totalWidth];

  const weights = columns.map((col, cIdx) => {
    let maxLen = Math.max(6, col.length);
    const sampleCount = Math.min(rows.length, 30);
    for (let r = 0; r < sampleCount; r += 1) {
      const cellLen = String(rows[r]?.[cIdx] ?? '').length;
      if (cellLen > maxLen) maxLen = cellLen;
    }
    // Use sqrt damping so huge prose columns get more width without crushing short columns
    return Math.max(2.5, Math.min(14, Math.sqrt(maxLen)));
  });

  const minWidth = Math.min(54, totalWidth / (colCount + 0.5));
  const sumWeights = weights.reduce((acc, w) => acc + w, 0);
  const rawWidths = weights.map((w) => Math.max(minWidth, (w / sumWeights) * totalWidth));
  const rawSum = rawWidths.reduce((acc, w) => acc + w, 0);
  return rawWidths.map((w) => (w / rawSum) * totalWidth);
}

export async function generateBastillaPdfDocument(data: PdfReportData): Promise<GeneratedPdfResult> {
  const doc = await PDFDocument.create();
  const fontBytes = await loadUnicodeFontBytes();

  let fontRegular: PDFFont;
  let fontBold: PDFFont;
  let fontMono: PDFFont;
  let usedUnicodeFonts = false;

  if (fontBytes) {
    doc.registerFontkit(fontkit);
    fontRegular = await doc.embedFont(fontBytes.regular, { subset: true });
    fontBold = await doc.embedFont(fontBytes.bold, { subset: true });
    fontMono = await doc.embedFont(fontBytes.mono, { subset: true });
    usedUnicodeFonts = true;
  } else {
    fontRegular = await doc.embedFont(StandardFonts.Helvetica);
    fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
    fontMono = await doc.embedFont(StandardFonts.Courier);
  }

  const cleanReg = createGlyphSanitizer(fontRegular, usedUnicodeFonts);
  const cleanBold = createGlyphSanitizer(fontBold, usedUnicodeFonts);
  const cleanMono = createGlyphSanitizer(fontMono, usedUnicodeFonts);

  const title = cleanBold(data.title?.trim() || 'Projekt Bastilla_OS · Statek 2809');
  const subtitle = cleanReg(data.subtitle?.trim() || 'Dokumentacja projektowa wygenerowana na czacie Bastilla_OS');
  const author = cleanReg(data.author?.trim() || 'Bastilla_OS Orbital Core · Statek 2809');
  const category = cleanBold((data.category?.trim() || 'DOKUMENT PROJEKTOWY').toUpperCase());
  const version = cleanReg(data.version?.trim() || 'v1.0');
  const formattedDate = cleanReg(formatDocDate(data.timestamp));
  const filename = sanitizePdfFilename(data.filename, data.title);

  doc.setTitle(title);
  doc.setAuthor(author);
  doc.setSubject(subtitle);
  doc.setCreator('Bastilla_OS Orbital Core PDF Engine');
  doc.setProducer('Bastilla_OS · pdf-lib Unicode Multi-Page Engine');
  if (data.tags && data.tags.length > 0) {
    doc.setKeywords(data.tags.map((t) => cleanReg(t)));
  }

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let cursorY = A4_HEIGHT;
  let isAtPageTop = false;

  const addPage = (isFirst: boolean) => {
    page = doc.addPage([A4_WIDTH, A4_HEIGHT]);
    pages.push(page);

    if (isFirst) {
      const headerHeight = 118;
      page.drawRectangle({
        x: 0,
        y: A4_HEIGHT - headerHeight,
        width: A4_WIDTH,
        height: headerHeight,
        color: COLOR_NAVY,
      });
      page.drawRectangle({
        x: 0,
        y: A4_HEIGHT - headerHeight,
        width: A4_WIDTH,
        height: 2.5,
        color: COLOR_CYAN,
      });

      page.drawText(`${category}  ·  ${version}`, {
        x: MARGIN_X,
        y: A4_HEIGHT - 28,
        size: 8.5,
        font: fontBold,
        color: COLOR_CYAN,
      });

      const titleLines = wrapTextLines(title, fontBold, 19, CONTENT_WIDTH).slice(0, 2);
      let titleY = A4_HEIGHT - 54;
      for (const line of titleLines) {
        page.drawText(line, {
          x: MARGIN_X,
          y: titleY,
          size: 19,
          font: fontBold,
          color: COLOR_WHITE,
        });
        titleY -= 23;
      }

      const subLine = wrapTextLines(subtitle, fontRegular, 10, CONTENT_WIDTH)[0] || '';
      page.drawText(subLine, {
        x: MARGIN_X,
        y: Math.min(titleY + 4, A4_HEIGHT - 92),
        size: 10,
        font: fontRegular,
        color: COLOR_LIGHT_TEXT,
      });

      cursorY = A4_HEIGHT - headerHeight - 18;

      // Quiet metadata bar below cover band
      const metaText = cleanReg(`Autor: ${author}   ·   Data: ${formattedDate}   ·   Plik: ${filename}`);
      const metaLines = wrapTextLines(metaText, fontRegular, 8.5, CONTENT_WIDTH);
      for (const ml of metaLines) {
        page.drawText(ml, {
          x: MARGIN_X,
          y: cursorY,
          size: 8.5,
          font: fontRegular,
          color: COLOR_MUTED,
        });
        cursorY -= 12;
      }
      page.drawLine({
        start: { x: MARGIN_X, y: cursorY + 2 },
        end: { x: A4_WIDTH - MARGIN_X, y: cursorY + 2 },
        thickness: 0.75,
        color: COLOR_BORDER,
      });
      cursorY -= 16;
      isAtPageTop = false;
    } else {
      // Running top header on continuation pages
      page.drawLine({
        start: { x: MARGIN_X, y: A4_HEIGHT - 36 },
        end: { x: A4_WIDTH - MARGIN_X, y: A4_HEIGHT - 36 },
        thickness: 0.6,
        color: COLOR_BORDER,
      });
      const shortTitle = title.length > 72 ? `${title.slice(0, 69)}...` : title;
      page.drawText(shortTitle, {
        x: MARGIN_X,
        y: A4_HEIGHT - 28,
        size: 8.5,
        font: fontBold,
        color: COLOR_MUTED,
      });
      page.drawText(version, {
        x: A4_WIDTH - MARGIN_X - fontRegular.widthOfTextAtSize(version, 8.5),
        y: A4_HEIGHT - 28,
        size: 8.5,
        font: fontRegular,
        color: COLOR_MUTED,
      });
      cursorY = A4_HEIGHT - MARGIN_TOP_CONT;
      isAtPageTop = true;
    }
  };

  const ensureSpace = (neededHeight: number) => {
    if (!isAtPageTop && cursorY - neededHeight < MARGIN_BOTTOM) {
      addPage(false);
    }
  };

  const requestPageBreak = () => {
    if (!isAtPageTop) {
      addPage(false);
    }
  };

  // Merge optional markdownContent into structured blocks so arbitrarily long Markdown flows smoothly
  const mergedSections: PdfSectionItem[] = [...(data.sections ?? [])];
  const mergedTables: PdfTableBlock[] = [...(data.tables ?? [])];
  const mergedChecklistItems: PdfChecklistItem[] = [...(data.checklist?.items ?? [])];
  const mergedCodeBlocks: PdfCodeBlock[] = [...(data.codeBlocks ?? [])];

  if (data.markdownContent && data.markdownContent.trim()) {
    const parsedMd = parseMarkdownToPdfBlocks(data.markdownContent, 'Dokumentacja projektu');
    mergedSections.push(...parsedMd.sections);
    mergedTables.push(...parsedMd.tables);
    mergedChecklistItems.push(...parsedMd.checklistItems);
    mergedCodeBlocks.push(...parsedMd.codeBlocks);
  }

  // Reusable helper to draw a table with unlimited rows, full cell wrapping, and multi-page row continuation
  const drawTableBlock = (table: PdfTableBlock) => {
    if (!table.columns.length || !table.rows.length) return;
    const colCount = Math.min(10, table.columns.length);
    const columns = table.columns.slice(0, colCount).map((c) => cleanBold(c));
    const colWidths = computeTableColumnWidths(columns, table.rows, CONTENT_WIDTH);
    const colOffsets: number[] = [];
    let runningX = MARGIN_X;
    for (const w of colWidths) {
      colOffsets.push(runningX);
      runningX += w;
    }

    ensureSpace(68);

    if (table.title) {
      const titleLines = wrapTextLines(cleanBold(table.title), fontBold, 11.5, CONTENT_WIDTH);
      ensureSpace(titleLines.length * 15 + 42);
      for (const tl of titleLines) {
        page.drawText(tl, {
          x: MARGIN_X,
          y: cursorY,
          size: 11.5,
          font: fontBold,
          color: COLOR_INK,
        });
        cursorY -= 15;
      }
      cursorY -= 3;
      isAtPageTop = false;
    }

    const drawTableHeader = () => {
      const wrappedHeaders = columns.map((col, cIdx) =>
        wrapTextLines(col, fontBold, 8.3, colWidths[cIdx] - 10).slice(0, 2)
      );
      const maxHdrLines = Math.max(1, ...wrappedHeaders.map((h) => h.length));
      const hHeight = maxHdrLines * 11 + 10;

      page.drawRectangle({
        x: MARGIN_X,
        y: cursorY - hHeight,
        width: CONTENT_WIDTH,
        height: hHeight,
        color: COLOR_NAVY_SOFT,
      });
      wrappedHeaders.forEach((hLines, cIdx) => {
        let hy = cursorY - 13.5;
        for (const hl of hLines) {
          page.drawText(hl, {
            x: colOffsets[cIdx] + 5,
            y: hy,
            size: 8.3,
            font: fontBold,
            color: COLOR_WHITE,
          });
          hy -= 11;
        }
      });
      cursorY -= hHeight;
      isAtPageTop = false;
    };

    drawTableHeader();

    const lineStep = 11.8;
    const cellPadY = 10;

    table.rows.forEach((rawRow, rIdx) => {
      const wrappedCells = columns.map((_, cIdx) =>
        wrapTextLines(cleanReg(rawRow[cIdx] ?? '—'), fontRegular, 8.5, colWidths[cIdx] - 10)
      );
      const totalRowLines = Math.max(1, ...wrappedCells.map((c) => c.length));
      const fullRowHeight = totalRowLines * lineStep + cellPadY;

      // Fast path: row fits on a single page
      if (fullRowHeight <= FULL_CONT_BODY_HEIGHT - 36) {
        if (!isAtPageTop && cursorY - fullRowHeight < MARGIN_BOTTOM) {
          addPage(false);
          drawTableHeader();
        }

        page.drawRectangle({
          x: MARGIN_X,
          y: cursorY - fullRowHeight,
          width: CONTENT_WIDTH,
          height: fullRowHeight,
          color: rIdx % 2 === 1 ? COLOR_ROW_ALT : COLOR_WHITE,
          borderColor: COLOR_BORDER,
          borderWidth: 0.45,
        });

        wrappedCells.forEach((cellLines, cIdx) => {
          let cy = cursorY - 12.5;
          for (const cl of cellLines) {
            page.drawText(cl, {
              x: colOffsets[cIdx] + 5,
              y: cy,
              size: 8.5,
              font: fontRegular,
              color: COLOR_BODY,
            });
            cy -= lineStep;
          }
        });

        cursorY -= fullRowHeight;
        isAtPageTop = false;
        return;
      }

      // Multi-page split path for very tall rows so content is never truncated or clipped
      let lineOffset = 0;
      while (lineOffset < totalRowLines) {
        let availH = cursorY - MARGIN_BOTTOM;
        let maxSliceLines = Math.floor((availH - cellPadY) / lineStep);
        if (maxSliceLines < 2) {
          addPage(false);
          drawTableHeader();
          availH = cursorY - MARGIN_BOTTOM;
          maxSliceLines = Math.max(1, Math.floor((availH - cellPadY) / lineStep));
        }
        const sliceCount = Math.min(maxSliceLines, totalRowLines - lineOffset);
        const sliceHeight = sliceCount * lineStep + cellPadY;

        page.drawRectangle({
          x: MARGIN_X,
          y: cursorY - sliceHeight,
          width: CONTENT_WIDTH,
          height: sliceHeight,
          color: rIdx % 2 === 1 ? COLOR_ROW_ALT : COLOR_WHITE,
          borderColor: COLOR_BORDER,
          borderWidth: 0.45,
        });

        wrappedCells.forEach((cellLines, cIdx) => {
          const sliceLines = cellLines.slice(lineOffset, lineOffset + sliceCount);
          let cy = cursorY - 12.5;
          for (const cl of sliceLines) {
            page.drawText(cl, {
              x: colOffsets[cIdx] + 5,
              y: cy,
              size: 8.5,
              font: fontRegular,
              color: COLOR_BODY,
            });
            cy -= lineStep;
          }
        });

        cursorY -= sliceHeight;
        isAtPageTop = false;
        lineOffset += sliceCount;
      }
    });

    cursorY -= 14;
  };

  // Reusable helper to draw an arbitrarily long code block across any number of pages
  const drawCodeBlock = (block: PdfCodeBlock) => {
    if (!block.code.trim()) return;
    ensureSpace(54);
    const headerLabel = cleanBold(
      `${block.title || 'Specyfikacja techniczna'}${block.language ? ` (${block.language})` : ''}`
    );
    const headerLines = wrapTextLines(headerLabel, fontBold, 10.5, CONTENT_WIDTH);
    for (const hl of headerLines) {
      ensureSpace(16);
      page.drawText(hl, {
        x: MARGIN_X,
        y: cursorY,
        size: 10.5,
        font: fontBold,
        color: COLOR_INK,
      });
      cursorY -= 14;
      isAtPageTop = false;
    }

    const rawLines = cleanMono(block.code).split('\n');
    const wrappedCode: string[] = [];
    for (const rl of rawLines) {
      if (!rl) {
        wrappedCode.push('');
        continue;
      }
      const wl = wrapTextLines(rl, fontMono, 8.2, CONTENT_WIDTH - 20);
      wrappedCode.push(...wl);
    }

    let idx = 0;
    while (idx < wrappedCode.length) {
      const availableH = cursorY - MARGIN_BOTTOM - 8;
      let maxLinesFit = Math.floor((availableH - 16) / 11);
      if (maxLinesFit < 2) {
        if (!isAtPageTop) {
          addPage(false);
          continue;
        }
        maxLinesFit = 1;
      }

      const chunk = wrappedCode.slice(idx, idx + maxLinesFit);
      const boxH = chunk.length * 11 + 16;

      page.drawRectangle({
        x: MARGIN_X,
        y: cursorY - boxH,
        width: CONTENT_WIDTH,
        height: boxH,
        color: COLOR_NAVY_SOFT,
      });

      let cy = cursorY - 14;
      for (const cl of chunk) {
        if (cl) {
          page.drawText(cl, {
            x: MARGIN_X + 10,
            y: cy,
            size: 8.2,
            font: fontMono,
            color: COLOR_LIGHT_TEXT,
          });
        }
        cy -= 11;
      }

      cursorY -= boxH + 10;
      isAtPageTop = false;
      idx += chunk.length;
      if (idx < wrappedCode.length) {
        addPage(false);
      }
    }
  };

  addPage(true);

  // 1. Executive Summary (multi-page capable so arbitrarily long summaries never clip)
  if (data.summary && data.summary.trim()) {
    const summaryText = cleanReg(stripInlineMarkdown(data.summary.trim()));
    const lines = wrapTextLines(summaryText, fontRegular, 10, CONTENT_WIDTH - 24);
    let idx = 0;
    let isFirstChunk = true;

    while (idx < lines.length) {
      const availH = cursorY - MARGIN_BOTTOM - 10;
      let maxLinesFit = Math.floor((availH - 36) / 14.5);
      if (maxLinesFit < 2) {
        if (!isAtPageTop) {
          addPage(false);
          continue;
        }
        maxLinesFit = 1;
      }

      const chunk = lines.slice(idx, idx + maxLinesFit);
      const boxHeight = 24 + chunk.length * 14.5 + 10;

      page.drawRectangle({
        x: MARGIN_X,
        y: cursorY - boxHeight,
        width: CONTENT_WIDTH,
        height: boxHeight,
        color: COLOR_SURFACE,
        borderColor: COLOR_BORDER,
        borderWidth: 0.8,
      });

      page.drawText(
        cleanBold(isFirstChunk ? 'Streszczenie wykonawcze' : 'Streszczenie wykonawcze (cd.)'),
        {
          x: MARGIN_X + 12,
          y: cursorY - 17,
          size: 9.5,
          font: fontBold,
          color: COLOR_INK,
        }
      );

      let sy = cursorY - 33;
      for (const line of chunk) {
        if (line) {
          page.drawText(line, {
            x: MARGIN_X + 12,
            y: sy,
            size: 10,
            font: fontRegular,
            color: COLOR_BODY,
          });
        }
        sy -= 14.5;
      }

      cursorY -= boxHeight + 14;
      isAtPageTop = false;
      isFirstChunk = false;
      idx += chunk.length;
      if (idx < lines.length) {
        addPage(false);
      }
    }
  }

  // 2. KPI Metrics Grid (unlimited metrics, row-by-row pagination)
  if (data.metrics && data.metrics.length > 0) {
    const metrics = data.metrics;
    const cols = Math.min(4, Math.max(2, metrics.length));
    const gap = 8;
    const cardWidth = (CONTENT_WIDTH - gap * (cols - 1)) / cols;
    const cardHeight = 56;

    for (let i = 0; i < metrics.length; i += cols) {
      ensureSpace(cardHeight + 12);
      const rowItems = metrics.slice(i, i + cols);
      rowItems.forEach((m, idx) => {
        const x = MARGIN_X + idx * (cardWidth + gap);
        const y = cursorY - cardHeight;
        page.drawRectangle({
          x,
          y,
          width: cardWidth,
          height: cardHeight,
          color: COLOR_SURFACE,
          borderColor: COLOR_BORDER,
          borderWidth: 0.75,
        });

        const labelText = wrapTextLines(cleanReg(m.label), fontRegular, 7.5, cardWidth - 14)[0] || '';
        const valueText = wrapTextLines(cleanBold(m.value), fontBold, 11.5, cardWidth - 14)[0] || '';
        const noteText = m.note ? wrapTextLines(cleanReg(m.note), fontRegular, 7.2, cardWidth - 14)[0] || '' : '';

        page.drawText(labelText, {
          x: x + 7,
          y: y + cardHeight - 14,
          size: 7.5,
          font: fontRegular,
          color: COLOR_MUTED,
        });
        page.drawText(valueText, {
          x: x + 7,
          y: y + cardHeight - 32,
          size: 11.5,
          font: fontBold,
          color: COLOR_INK,
        });
        if (noteText) {
          page.drawText(noteText, {
            x: x + 7,
            y: y + 9,
            size: 7.2,
            font: fontRegular,
            color: COLOR_MUTED,
          });
        }
      });
      cursorY -= cardHeight + 10;
      isAtPageTop = false;
    }
    cursorY -= 6;
  }

  // 3. Structured Project Sections (unlimited sections, inline markdown + explicit page breaks)
  const sections: PdfSectionItem[] =
    mergedSections.length > 0
      ? mergedSections
      : [
          {
            heading: '1. Zakres i założenia projektu',
            body: 'Dokument wygenerowany przez Bastilla_OS Orbital Core dla Statku Kosmicznego 2809 w szyfrowanym tunelu VPN End-to-End.',
          },
        ];

  const drawBulletList = (bullets: string[]) => {
    for (const bullet of bullets) {
      const bLines = wrapTextLines(cleanReg(stripInlineMarkdown(bullet)), fontRegular, 9.7, CONTENT_WIDTH - 16);
      ensureSpace(Math.min(bLines.length, 2) * 14 + 4);
      bLines.forEach((bl, idx) => {
        ensureSpace(14);
        if (idx === 0) {
          page.drawCircle({
            x: MARGIN_X + 5,
            y: cursorY + 3.2,
            size: 1.8,
            color: COLOR_CYAN,
          });
        }
        page.drawText(bl, {
          x: MARGIN_X + 14,
          y: cursorY,
          size: 9.7,
          font: fontRegular,
          color: COLOR_BODY,
        });
        cursorY -= 14;
        isAtPageTop = false;
      });
      cursorY -= 2;
    }
  };

  sections.forEach((sec, secIdx) => {
    if (sec.pageBreakBefore || (data.pageBreakPerSection && secIdx > 0)) {
      requestPageBreak();
    }

    const heading = cleanBold(stripInlineMarkdown(sec.heading || `Sekcja ${secIdx + 1}`));
    const headingLines = wrapTextLines(heading, fontBold, 12.5, CONTENT_WIDTH);
    ensureSpace(headingLines.length * 16 + 38);

    for (const hl of headingLines) {
      page.drawText(hl, {
        x: MARGIN_X,
        y: cursorY,
        size: 12.5,
        font: fontBold,
        color: COLOR_INK,
      });
      cursorY -= 16;
      isAtPageTop = false;
    }
    cursorY += 11;
    page.drawLine({
      start: { x: MARGIN_X, y: cursorY },
      end: { x: MARGIN_X + 44, y: cursorY },
      thickness: 1.5,
      color: COLOR_CYAN,
    });
    cursorY -= 15;

    if (sec.body && sec.body.trim()) {
      const bodyRaw = sec.body.replace(/\r\n/g, '\n');
      const bodyLinesRaw = bodyRaw.split('\n');
      let bIdx = 0;

      while (bIdx < bodyLinesRaw.length) {
        const rawLine = bodyLinesRaw[bIdx];
        const trimmed = rawLine.trim();

        if (!trimmed) {
          cursorY -= 6;
          bIdx += 1;
          continue;
        }

        if (PAGE_BREAK_LINE_RE.test(trimmed)) {
          requestPageBreak();
          bIdx += 1;
          continue;
        }

        // Inline fenced code block inside section body
        const fence = trimmed.match(/^```([a-zA-Z0-9._+-]*)\s*$/);
        if (fence) {
          const lang = fence[1] || 'text';
          const codeAcc: string[] = [];
          bIdx += 1;
          while (bIdx < bodyLinesRaw.length && !bodyLinesRaw[bIdx].trim().startsWith('```')) {
            codeAcc.push(bodyLinesRaw[bIdx]);
            bIdx += 1;
          }
          if (bIdx < bodyLinesRaw.length) bIdx += 1;
          drawCodeBlock({ language: lang, code: codeAcc.join('\n') });
          continue;
        }

        // Inline GFM table inside section body
        if (
          trimmed.includes('|') &&
          bIdx + 1 < bodyLinesRaw.length &&
          isTableSeparatorLine(bodyLinesRaw[bIdx + 1])
        ) {
          const cols = parseTableRowCells(trimmed).filter((c) => c.length > 0);
          bIdx += 2;
          const rows: string[][] = [];
          while (bIdx < bodyLinesRaw.length) {
            const rt = bodyLinesRaw[bIdx].trim();
            if (!rt || !rt.includes('|') || isTableSeparatorLine(rt)) break;
            const cells = parseTableRowCells(rt);
            rows.push(cols.map((_, ci) => cells[ci] ?? '—'));
            bIdx += 1;
          }
          if (cols.length > 0 && rows.length > 0) {
            drawTableBlock({ columns: cols, rows });
          }
          continue;
        }

        // Inline subheading (### or ####)
        const subH = trimmed.match(/^#{2,4}\s+(.+)$/);
        if (subH) {
          const subLines = wrapTextLines(cleanBold(stripInlineMarkdown(subH[1].trim())), fontBold, 10.8, CONTENT_WIDTH);
          ensureSpace(subLines.length * 14 + 24);
          cursorY -= 4;
          for (const sl of subLines) {
            page.drawText(sl, {
              x: MARGIN_X,
              y: cursorY,
              size: 10.8,
              font: fontBold,
              color: COLOR_INK,
            });
            cursorY -= 14;
            isAtPageTop = false;
          }
          cursorY -= 3;
          bIdx += 1;
          continue;
        }

        // Inline bullet inside section body
        const inlineBullet = trimmed.match(/^(?:[-*•])\s+(.+)$/);
        if (inlineBullet) {
          drawBulletList([inlineBullet[1].trim()]);
          bIdx += 1;
          continue;
        }

        // Standard paragraph line
        const wrapped = wrapTextLines(cleanReg(stripInlineMarkdown(rawLine)), fontRegular, 10, CONTENT_WIDTH);
        for (const wl of wrapped) {
          if (!wl) {
            cursorY -= 6;
            continue;
          }
          ensureSpace(15);
          page.drawText(wl, {
            x: MARGIN_X,
            y: cursorY,
            size: 10,
            font: fontRegular,
            color: COLOR_BODY,
          });
          cursorY -= 14.5;
          isAtPageTop = false;
        }
        bIdx += 1;
      }
      cursorY -= 4;
    }

    if (sec.bullets && sec.bullets.length > 0) {
      drawBulletList(sec.bullets);
    }

    cursorY -= 10;
  });

  // 4. Tables
  for (const table of mergedTables) {
    drawTableBlock(table);
  }

  // 5. Project Milestones / Checklist (paginates line-by-line across unlimited pages)
  if (mergedChecklistItems.length > 0) {
    ensureSpace(48);
    const ckTitleLines = wrapTextLines(
      cleanBold(data.checklist?.title || 'Harmonogram i kamienie milowe'),
      fontBold,
      11.5,
      CONTENT_WIDTH
    );
    for (const ctl of ckTitleLines) {
      ensureSpace(16);
      page.drawText(ctl, {
        x: MARGIN_X,
        y: cursorY,
        size: 11.5,
        font: fontBold,
        color: COLOR_INK,
      });
      cursorY -= 15;
      isAtPageTop = false;
    }
    cursorY -= 3;

    for (const item of mergedChecklistItems) {
      const labelLines = wrapTextLines(cleanBold(stripInlineMarkdown(item.label)), fontBold, 9.5, CONTENT_WIDTH - 24);
      const detailLines = item.detail
        ? wrapTextLines(cleanReg(stripInlineMarkdown(item.detail)), fontRegular, 8.5, CONTENT_WIDTH - 24)
        : [];
      const minStartHeight = labelLines.length * 13 + Math.min(detailLines.length, 2) * 11.5 + 10;
      ensureSpace(minStartHeight);

      const boxY = cursorY - 8.5;
      page.drawRectangle({
        x: MARGIN_X + 2,
        y: boxY,
        width: 10,
        height: 10,
        color: item.done ? COLOR_EMERALD : COLOR_WHITE,
        borderColor: item.done ? COLOR_EMERALD : COLOR_MUTED,
        borderWidth: 0.9,
      });

      if (item.done) {
        page.drawLine({
          start: { x: MARGIN_X + 4.2, y: boxY + 5 },
          end: { x: MARGIN_X + 6.4, y: boxY + 2.6 },
          thickness: 1.4,
          color: COLOR_WHITE,
        });
        page.drawLine({
          start: { x: MARGIN_X + 6.4, y: boxY + 2.6 },
          end: { x: MARGIN_X + 10.2, y: boxY + 7.6 },
          thickness: 1.4,
          color: COLOR_WHITE,
        });
      }

      for (const ll of labelLines) {
        ensureSpace(14);
        page.drawText(ll, {
          x: MARGIN_X + 19,
          y: cursorY - 6,
          size: 9.5,
          font: fontBold,
          color: COLOR_INK,
        });
        cursorY -= 13;
        isAtPageTop = false;
      }
      for (const dl of detailLines) {
        ensureSpace(12.5);
        page.drawText(dl, {
          x: MARGIN_X + 19,
          y: cursorY - 4,
          size: 8.5,
          font: fontRegular,
          color: COLOR_MUTED,
        });
        cursorY -= 11.5;
        isAtPageTop = false;
      }
      cursorY -= 6;
    }

    cursorY -= 8;
  }

  // 6. Code / Technical Architecture Snippets (unlimited blocks & unlimited lines)
  for (const block of mergedCodeBlocks) {
    drawCodeBlock(block);
  }

  // 7. Page footers on every page
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    p.drawLine({
      start: { x: MARGIN_X, y: 38 },
      end: { x: A4_WIDTH - MARGIN_X, y: 38 },
      thickness: 0.6,
      color: COLOR_BORDER,
    });
    const leftFooter = cleanReg(
      data.footerNote?.trim() || 'Bastilla_OS Orbital Core · Statek Kosmiczny 2809 · VPN E2E'
    );
    const rightFooter = cleanReg(`Strona ${idx + 1} / ${totalPages}`);
    p.drawText(leftFooter, {
      x: MARGIN_X,
      y: 25,
      size: 7.8,
      font: fontRegular,
      color: COLOR_MUTED,
    });
    p.drawText(rightFooter, {
      x: A4_WIDTH - MARGIN_X - fontRegular.widthOfTextAtSize(rightFooter, 7.8),
      y: 25,
      size: 7.8,
      font: fontRegular,
      color: COLOR_MUTED,
    });
  });

  const bytes = await doc.save();
  return {
    bytes,
    filename,
    pageCount: totalPages,
    sizeBytes: bytes.byteLength,
    usedUnicodeFonts,
  };
}

/**
 * Convenience async wrapper returning raw PDF bytes.
 */
export async function generateBastillaPdfBuffer(data: PdfReportData): Promise<Uint8Array> {
  const result = await generateBastillaPdfDocument(data);
  return result.bytes;
}

/**
 * Triggers a clean client-side PDF file download in the browser.
 */
export function downloadPdfBytes(bytes: Uint8Array, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const safeName = sanitizePdfFilename(filename);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

/**
 * Converts a full chat response (Markdown + embedded 2809-ui widgets) into complete multi-page PdfReportData.
 */
export function buildPdfDataFromMarkdownMessage(params: {
  title?: string;
  content: string;
  author?: string;
  timestamp?: string;
}): PdfReportData {
  const extractedMetrics: PdfMetricItem[] = [];
  const extractedTables: PdfTableBlock[] = [];
  const extractedChecklist: PdfChecklistItem[] = [];
  const extractedCode: PdfCodeBlock[] = [];
  const extractedTabSections: PdfSectionItem[] = [];

  // Extract structured data from any ```2809-ui widgets instead of discarding them
  const proseOnly = replace2809UiBlocks(params.content, (_match, rawJson: string) => {
    try {
      const obj = JSON.parse(rawJson.trim()) as Record<string, unknown>;
      if (!obj || typeof obj !== 'object') return '';

      if (obj.type === 'metrics' && Array.isArray(obj.items)) {
        for (const it of obj.items) {
          if (it && typeof it === 'object') {
            const rec = it as Record<string, unknown>;
            extractedMetrics.push({
              label: String(rec.label ?? 'Parametr'),
              value: `${String(rec.value ?? '—')}${rec.unit ? ` ${String(rec.unit)}` : ''}`,
              note: typeof rec.delta === 'string' ? rec.delta : undefined,
            });
          }
        }
      } else if (obj.type === 'table' && Array.isArray(obj.columns) && Array.isArray(obj.rows)) {
        const cols: Array<{ key: string; label: string }> = [];
        obj.columns.forEach((c, idx) => {
          if (typeof c === 'string') cols.push({ key: `c${idx}`, label: c });
          else if (c && typeof c === 'object') {
            const rec = c as Record<string, unknown>;
            cols.push({ key: String(rec.key ?? `c${idx}`), label: String(rec.label ?? rec.key ?? `Kolumna ${idx + 1}`) });
          }
        });
        const rows: string[][] = [];
        for (const r of obj.rows) {
          if (Array.isArray(r)) {
            rows.push(cols.map((_, ci) => String(r[ci] ?? '—')));
          } else if (r && typeof r === 'object') {
            const rec = r as Record<string, unknown>;
            rows.push(cols.map((col) => String(rec[col.key] ?? '—')));
          }
        }
        if (cols.length > 0 && rows.length > 0) {
          extractedTables.push({
            title: typeof obj.title === 'string' ? obj.title : undefined,
            columns: cols.map((c) => c.label),
            rows,
          });
        }
      } else if (obj.type === 'checklist' && Array.isArray(obj.items)) {
        for (const it of obj.items) {
          if (it && typeof it === 'object') {
            const rec = it as Record<string, unknown>;
            extractedChecklist.push({
              label: String(rec.label ?? 'Etap'),
              detail: typeof rec.detail === 'string' ? rec.detail : undefined,
              done: Boolean(rec.done),
            });
          }
        }
      } else if (obj.type === 'code' && typeof obj.code === 'string' && obj.code.trim()) {
        extractedCode.push({
          title: typeof obj.title === 'string' ? obj.title : typeof obj.filename === 'string' ? obj.filename : 'Kod źródłowy',
          language: typeof obj.language === 'string' ? obj.language : 'text',
          code: obj.code,
        });
      } else if (obj.type === 'tabs' && Array.isArray(obj.tabs)) {
        for (const tab of obj.tabs) {
          if (tab && typeof tab === 'object') {
            const rec = tab as Record<string, unknown>;
            if (typeof rec.content === 'string' && rec.content.trim()) {
              extractedTabSections.push({
                heading: String(rec.label ?? 'Zakładka'),
                body: rec.content.trim(),
              });
            }
          }
        }
      }
    } catch {
      // ignore malformed widget JSON
    }
    return '';
  });

  const parsed = parseMarkdownToPdfBlocks(proseOnly.trim(), 'Treść projektu / odpowiedzi');
  const allSections = [...parsed.sections, ...extractedTabSections];
  const allTables = [...parsed.tables, ...extractedTables];
  const allChecklist = [...parsed.checklistItems, ...extractedChecklist];
  const allCode = [...parsed.codeBlocks, ...extractedCode];

  const derivedTitle =
    params.title?.trim() ||
    allSections[0]?.heading ||
    'Dokument Bastilla_OS · Statek 2809';

  return {
    title: derivedTitle,
    subtitle: 'Eksport dokumentu z czatu Bastilla_OS Orbital Core',
    filename: sanitizePdfFilename(undefined, derivedTitle),
    author: params.author || 'Bastilla_OS Orbital Core',
    category: 'EKSPORT CZATU PDF',
    version: 'v1.0',
    timestamp: params.timestamp || new Date().toISOString(),
    metrics: extractedMetrics.length > 0 ? extractedMetrics : undefined,
    sections:
      allSections.length > 0
        ? allSections
        : [{ heading: 'Treść dokumentu', body: proseOnly.trim() || 'Brak treści tekstowej.' }],
    tables: allTables.length > 0 ? allTables : undefined,
    checklist: allChecklist.length > 0 ? { title: 'Lista kontrolna i etapy', items: allChecklist } : undefined,
    codeBlocks: allCode.length > 0 ? allCode : undefined,
  };
}
