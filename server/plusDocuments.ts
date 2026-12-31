import { createHash } from 'node:crypto';
import { makePdf, templates, type Project } from '../src/lib/pdfProject';

export type PlusDocumentFormat = 'pdf' | 'docx' | 'xlsx' | 'html' | 'csv';
export type DocumentCell = string | number | boolean | null;

export interface PlusDocumentInput {
  format: PlusDocumentFormat;
  title: string;
  author?: string;
  body?: string;
  columns?: string[];
  rows?: DocumentCell[][];
}

export interface PlusDocument {
  format: PlusDocumentFormat;
  filename: string;
  mimeType: string;
  bytes: Buffer;
  sha256: string;
}

export const PLUS_DOCUMENT_FORMATS = ['pdf', 'docx', 'xlsx', 'html', 'csv'] as const;
export const PLUS_DOCUMENT_MAX_BYTES = 2_000_000;
const MIME: Record<PlusDocumentFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  html: 'text/html; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
};

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const S_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const illegalXml = /[^\u0009\u000a\u000d\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

function stringValue(value: unknown, label: string, limit: number, allowEmpty = false): string {
  if (
    typeof value !== 'string' || value.length > limit ||
    (!allowEmpty && !value.trim()) || illegalXml.test(value)
  ) {
    throw Error(`Invalid ${label}: expected ${allowEmpty ? '0' : '1'}-${limit} text characters with no illegal XML controls.`);
  }
  return value;
}

// No original user string is inserted into markup or ZIP paths without escaping.
const escapeXml = (value: string) => value
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function normalizedFilename(title: string, ext: PlusDocumentFormat) {
  const name = title.normalize('NFKD').replace(/\p{Mark}/gu, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return `${name || 'raport'}.${ext}`;
}

function parseInput(input: unknown): Required<Pick<PlusDocumentInput, 'format' | 'title' | 'author' | 'body'>> & { rows: DocumentCell[][] } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Invalid document input.');
  const raw = input as Record<string, unknown>;
  if (!PLUS_DOCUMENT_FORMATS.includes(raw.format as PlusDocumentFormat)) throw Error('Unsupported document format.');
  const format = raw.format as PlusDocumentFormat;
  const title = stringValue(raw.title, 'title', 200);
  const author = stringValue(raw.author ?? 'Bastilla Mitek', 'author', 200, true);
  const body = stringValue(raw.body ?? '', 'body', 30000, true).replace(/\r\n?/g, '\n');
  if (body.split('\n').length > 1000) throw Error('Document exceeds 1000 lines.');
  if (format !== 'xlsx' && format !== 'csv') {
    if (!body.trim()) throw Error('Document body is required.');
    if (raw.rows !== undefined || raw.columns !== undefined) throw Error('Structured rows are supported only in XLSX and CSV.');
    return { format, title, author, body, rows: [] };
  }

  const rows: DocumentCell[][] = [];
  if (raw.columns !== undefined) {
    if (!Array.isArray(raw.columns) || raw.columns.length < 1 || raw.columns.length > 30) throw Error('Columns must be an array of 1-30 headings.');
    rows.push(raw.columns.map((cell, i) => stringValue(cell, `column ${i + 1}`, 1024, true)));
  }
  if (raw.rows !== undefined) {
    if (!Array.isArray(raw.rows) || raw.rows.length > 500) throw Error('Rows must be an array of at most 500 rows.');
    for (const [r, row] of raw.rows.entries()) {
      if (!Array.isArray(row) || row.length < 1 || row.length > 30) throw Error('Rows must contain 1-30 cells.');
      rows.push(row.map((cell: unknown, c: number): DocumentCell => {
        if (typeof cell === 'string') return stringValue(cell, `row ${r + 1} cell ${c + 1}`, 1024, true);
        if (typeof cell === 'number' && Number.isFinite(cell)) return cell;
        if (typeof cell === 'boolean' || cell === null) return cell;
        throw Error('Spreadsheet cells must be strings, finite numbers, booleans or null.');
      }));
    }
  }
  if (raw.rows === undefined && body.trim()) {
    // Text report fallback: each line is a cell, not a formula or auto-parsed command.
    for (const line of body.split('\n')) rows.push([stringValue(line, 'spreadsheet line', 1024, true)]);
  }
  if (!rows.length) throw Error('Spreadsheet requires rows or a text body.');
  if (rows.length > 501 || rows.reduce((n, row) => n + row.length, 0) > 4000) throw Error('Spreadsheet exceeds the row/cell limit.');
  const total = rows.reduce((n, row) => n + row.reduce<number>((m, v) => m + Buffer.byteLength(String(v ?? ''), 'utf8'), 0), 0);
  if (total > 120_000) throw Error('Spreadsheet text exceeds 120 KB.');
  return { format, title, author, body, rows };
}

/**
 * Minimal ZIP32 "store" encoder. Only fixed ASCII paths controlled by this file
 * and bounded UTF-8 parts are accepted; no dependencies, shell, or filesystem.
 * Local and central headers include correct sizes, offsets and CRC-32.
 */
function storedZip(parts: Record<string, string>): Buffer {
  const crc32 = (bytes: Buffer) => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [filename, body] of Object.entries(parts)) {
    if (!/^[\w.\[\]\/\-]+$/.test(filename) || filename.startsWith('/') || filename.split('/').includes('..')) {
      throw Error('Invalid archive part name.');
    }
    const name = Buffer.from(filename, 'ascii');
    const data = Buffer.from(body, 'utf8');
    const crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x21, 12); // 1980-01-01; reproducible timestamp
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    local.push(header, name, data);
    const directoryEntry = Buffer.alloc(46);
    directoryEntry.writeUInt32LE(0x02014b50, 0);
    directoryEntry.writeUInt16LE(20, 4);
    directoryEntry.writeUInt16LE(20, 6);
    directoryEntry.writeUInt16LE(0x21, 14);
    directoryEntry.writeUInt32LE(crc, 16);
    directoryEntry.writeUInt32LE(data.length, 20);
    directoryEntry.writeUInt32LE(data.length, 24);
    directoryEntry.writeUInt16LE(name.length, 28);
    directoryEntry.writeUInt32LE(offset, 42);
    central.push(directoryEntry, name);
    offset += header.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

const rootRels = (target: string) =>
  `${XML_HEAD}<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL}/officeDocument" Target="${target}"/></Relationships>`;
const contentTypes = (overrides: string) =>
  `${XML_HEAD}<Types xmlns="${CT_NS}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides}</Types>`;
const override = (part: string, type: string) => `<Override PartName="/${part}" ContentType="${type}"/>`;

function docx(title: string, author: string, body: string): Buffer {
  const para = (text: string, size = 22, bold = false, color = '14243C') => (
    `<w:p><w:pPr><w:spacing w:after="140"/></w:pPr><w:r><w:rPr>${bold ? '<w:b/>' : ''}<w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`
  );
  const paragraphs = [
    para(title, 44, true),
    ...(author ? [para(author, 22, true, '08766F')] : []),
    ...body.split('\n').map(line => {
      const heading = /^(#{1,4})\s+(.+)$/.exec(line);
      if (heading) return para(heading[2], [36, 30, 26, 24][heading[1].length - 1], true, '08766F');
      return para(line);
    }),
  ].join('');
  return storedZip({
    '[Content_Types].xml': contentTypes(override('word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml')),
    '_rels/.rels': rootRels('word/document.xml'),
    'word/document.xml': `${XML_HEAD}<w:document xmlns:w="${W_NS}"><w:body>${paragraphs}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  });
}

function columnName(col: number) {
  let name = '';
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

function xlsx(rows: DocumentCell[][]): Buffer {
  const width = Math.max(...rows.map(row => row.length));
  const render = (cell: DocumentCell, r: number, c: number) => {
    const ref = `r="${columnName(c)}${r + 1}"`;
    if (typeof cell === 'number') return `<c ${ref} t="n"><v>${cell}</v></c>`;
    if (typeof cell === 'boolean') return `<c ${ref} t="b"><v>${cell ? '1' : '0'}</v></c>`;
    // inlineStr prohibits an attacker-provided formula, e.g. =HYPERLINK(...).
    return `<c ${ref} t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell ?? '')}</t></is></c>`;
  };
  const sheetRows = rows.map((row, r) =>
    `<row r="${r + 1}">${row.map((cell, c) => render(cell, r, c)).join('')}</row>`).join('');
  return storedZip({
    '[Content_Types].xml': contentTypes(
      override('xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml') +
      override('xl/worksheets/sheet1.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'),
    ),
    '_rels/.rels': rootRels('xl/workbook.xml'),
    'xl/workbook.xml': `${XML_HEAD}<workbook xmlns="${S_NS}" xmlns:r="${OFFICE_REL}"><sheets><sheet name="Raport" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${XML_HEAD}<Relationships xmlns="${REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': `${XML_HEAD}<worksheet xmlns="${S_NS}"><dimension ref="A1:${columnName(width - 1)}${rows.length}"/><sheetData>${sheetRows}</sheetData></worksheet>`,
  });
}

function html(title: string, author: string, body: string): Buffer {
  const sections = body.split('\n').map(line => {
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) {
      const level = Math.min(heading[1].length + 1, 5);
      return `<h${level}>${escapeXml(heading[2])}</h${level}>`;
    }
    return line ? `<p>${escapeXml(line)}</p>` : '';
  }).join('\n');
  return Buffer.from(`<!doctype html>
<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escapeXml(title)}</title>
<style>body{max-width:54rem;margin:2rem auto;padding:0 1.5rem;color:#14243c;background:#f7fafc;font:1rem/1.65 system-ui,sans-serif}main{background:white;padding:2rem;border-top:.4rem solid #08766f}h1{font-size:2rem;line-height:1.2}h2,h3,h4,h5{color:#08766f}p{white-space:pre-wrap;overflow-wrap:anywhere}footer{margin-top:2rem;font-size:.85rem;color:#53647a}@media print{body{background:white;margin:0}main{padding:0}}</style>
</head><body><main><h1>${escapeXml(title)}</h1><p>${escapeXml(author)}</p>${sections}<footer>SYSTEM 2810 · Bastilla Mitek</footer></main></body></html>`, 'utf8');
}

function csv(rows: DocumentCell[][]): Buffer {
  const field = (cell: DocumentCell) => {
    let value = cell === null ? '' : String(cell);
    // Spreadsheet apps can evaluate formulas from CSV even when fields are quoted.
    if (typeof cell === 'string' && (/^\s*[=+\-@]/.test(cell) || /^[\t\r\n]/.test(cell))) value = "'" + value;
    return '"' + value.replace(/"/g, '""') + '"';
  };
  return Buffer.from('\uFEFF' + rows.map(row => row.map(field).join(',')).join('\r\n') + '\r\n', 'utf8');
}

/** Generate an actual downloadable artifact entirely in memory. */
export async function generatePlusDocument(input: unknown): Promise<PlusDocument> {
  const { format, title, author, body, rows } = parseInput(input);
  let bytes: Buffer;
  switch (format) {
    case 'pdf': {
      const theme: Project['theme'] = Object.hasOwn(templates, 'Raport badawczy') ? 'Raport badawczy' : 'Projekt techniczny';
      const blob = await makePdf({ title, author, body, theme, paper: 'A4', landscape: false, cover: true, toc: true });
      if (blob.size > PLUS_DOCUMENT_MAX_BYTES) throw Error('PDF exceeds document output limit.');
      bytes = Buffer.from(await blob.arrayBuffer());
      if (bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw Error('Invalid PDF signature.');
      break;
    }
    case 'docx': bytes = docx(title, author, body); break;
    case 'xlsx': bytes = xlsx(rows); break;
    case 'html': bytes = html(title, author, body); break;
    case 'csv': bytes = csv(rows); break;
  }
  if (bytes.length > PLUS_DOCUMENT_MAX_BYTES) throw Error('Document exceeds output limit.');
  return { format, filename: normalizedFilename(title, format), mimeType: MIME[format], bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}
