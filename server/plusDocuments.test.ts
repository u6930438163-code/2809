import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generatePlusDocument } from './plusDocuments';

// Validate ZIP headers, directory, offsets, and CRCs independently of generator.
function unpackStoredZip(bytes: Buffer): Record<string, string> {
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50, 'ZIP directory terminator');
  const count = bytes.readUInt16LE(end + 10);
  let cursor = bytes.readUInt32LE(end + 16);
  assert.equal(cursor + bytes.readUInt32LE(end + 12), end, 'directory size');
  const parts: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    assert.equal(bytes.readUInt32LE(cursor), 0x02014b50, 'central directory record');
    const crc = bytes.readUInt32LE(cursor + 16);
    const length = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const local = bytes.readUInt32LE(cursor + 42);
    const name = bytes.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    assert.equal(bytes.readUInt32LE(local), 0x04034b50, 'local record');
    assert.equal(bytes.readUInt16LE(local + 8), 0, 'store (uncompressed)');
    assert.equal(bytes.readUInt32LE(local + 14), crc);
    assert.equal(bytes.readUInt32LE(local + 18), length);
    const localNameLength = bytes.readUInt16LE(local + 26);
    assert.equal(bytes.toString('utf8', local + 30, local + 30 + localNameLength), name);
    const start = local + 30 + localNameLength + bytes.readUInt16LE(local + 28);
    const payload = bytes.subarray(start, start + length);
    const crcTable = Array.from({ length: 256 }, (_, value) => {
      for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
      return value >>> 0;
    });
    let checked = 0xffffffff;
    for (const byte of payload) checked = ((checked >>> 8) ^ crcTable[(checked ^ byte) & 255]) >>> 0;
    assert.equal((checked ^ 0xffffffff) >>> 0, crc, 'ZIP part CRC32');
    parts[name] = payload.toString('utf8');
    cursor += 46 + nameLength + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
  }
  assert.equal(cursor, end, 'all directory entries read');
  return parts;
}

test('PDF generator returns actual bytes, MIME and verified checksum', async () => {
  const out = await generatePlusDocument({
    format: 'pdf', title: 'Raport 2810', author: 'Mateusz', body: '## Próba\nWeryfikacja 123.',
  });
  assert.equal(out.mimeType, 'application/pdf');
  assert.equal(out.bytes.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.ok(out.bytes.length > 5000);
  assert.equal(out.sha256, createHash('sha256').update(out.bytes).digest('hex'));
});

test('DOCX is a real OOXML package with escaped Polish content', async () => {
  const out = await generatePlusDocument({
    format: 'docx', title: '../../Zażółć <tekst>', body: '# Wstęp\nWartość <script> & "cytat"',
  });
  assert.equal(out.mimeType, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.match(out.filename, /^[a-zA-Z0-9_-]+\.docx$/);
  const parts = unpackStoredZip(out.bytes);
  assert.match(parts['[Content_Types].xml'], /word\/document\.xml/);
  assert.match(parts['_rels/.rels'], /Target="word\/document\.xml"/);
  assert.match(parts['word/document.xml'], /w:document/);
  assert.match(parts['word/document.xml'], /Zażółć &lt;tekst&gt;/);
  assert.match(parts['word/document.xml'], /&lt;script&gt; &amp; &quot;cytat&quot;/);
  assert.doesNotMatch(parts['word/document.xml'], /<script>/);
});

test('XLSX uses proper numeric and boolean cells, not executable formulas', async () => {
  const out = await generatePlusDocument({
    format: 'xlsx', title: 'Wyniki', columns: ['Opis', 'Liczba', 'Flaga', 'Tekst'],
    rows: [['=HYPERLINK("https://example.invalid")', 42.5, true, '<tag>'], [null, -5, false, 'Zażółć']],
  });
  assert.equal(out.mimeType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const parts = unpackStoredZip(out.bytes);
  assert.match(parts['[Content_Types].xml'], /xl\/worksheets\/sheet1\.xml/);
  assert.match(parts['xl/workbook.xml'], /<sheet name="Raport"/);
  const sheet = parts['xl/worksheets/sheet1.xml'];
  assert.match(sheet, /A2" t="inlineStr"><is><t xml:space="preserve">=HYPERLINK/);
  assert.match(sheet, /B2" t="n"><v>42\.5<\/v>/);
  assert.match(sheet, /C2" t="b"><v>1<\/v>/);
  assert.match(sheet, /&lt;tag&gt;/);
  assert.doesNotMatch(sheet, /<f(?:>|\s)/);
});

test('HTML report is standalone, uses CSP, and never interpolates HTML input', async () => {
  const out = await generatePlusDocument({
    format: 'html', title: '<title>x</title>', author: 'A & B',
    body: '# Wyniki\n<img src=x onerror=alert(1)>\n<script>alert(1)</script>',
  });
  const html = out.bytes.toString('utf8');
  assert.equal(out.mimeType, 'text/html; charset=utf-8');
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /<h2>Wyniki<\/h2>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<img|<script/);
});

test('CSV escapes formula strings and delimiters while keeping numbers numeric', async () => {
  const out = await generatePlusDocument({ format: 'csv', title: 'Lista', rows: [
    [' =SUM(A1:A2)', '-1', 42, true, 'a,"b"'],
  ] });
  assert.match(out.bytes.toString('utf8'), /"' =SUM\(A1:A2\)","'-1","42","true","a,""b"""/);
});

test('invalid format, controls, excessive lengths and unsafe cell objects are rejected', async () => {
  for (const input of [
    { format: 'exe', title: 'T', body: 'B' },
    { format: 'html', title: 'T', body: 'b'.repeat(30001) },
    { format: 'docx', title: 'T\0', body: 'ok' },
    { format: 'docx', title: 'T', body: 'line\n'.repeat(1002) },
    { format: 'xlsx', title: 'T', rows: [[{ formula: '=1+2' }]] },
    { format: 'xlsx', title: 'T', rows: [[Infinity]] },
    { format: 'xlsx', title: 'T', rows: [Array(31).fill('X')] },
    { format: 'xlsx', title: 'T', rows: Array.from({ length: 501 }, () => ['X']) },
    { format: 'csv', title: 'T', rows: [[null]], columns: ['X'.repeat(1025)] },
  ]) await assert.rejects(() => generatePlusDocument(input));
});
