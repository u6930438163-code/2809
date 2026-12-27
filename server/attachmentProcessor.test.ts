import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import {
  buildGeminiMultimodalBlocks,
  classifyAttachmentCategory,
  inferAttachmentMime,
  MAX_ATTACHMENT_FILE_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  sanitizeAttachmentName,
  sanitizePreviewDataUrl,
  ShipAttachmentVault,
} from './attachmentProcessor.ts';

/**
 * Builds a minimal valid uncompressed ZIP/DOCX buffer containing word/document.xml
 * so mammoth can parse it cleanly in deterministic unit tests.
 */
function createMinimalDocxBuffer(paragraphText: string): Buffer {
  const files: Array<{ name: string; content: Buffer }> = [
    {
      name: '[Content_Types].xml',
      content: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          '</Types>',
        'utf8'
      ),
    },
    {
      name: '_rels/.rels',
      content: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
          '</Relationships>',
        'utf8'
      ),
    },
    {
      name: 'word/document.xml',
      content: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
          `<w:body><w:p><w:r><w:t>${paragraphText}</w:t></w:r></w:p></w:body>` +
          '</w:document>',
        'utf8'
      ),
    },
  ];

  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const data = f.content;
    const crc = zlib.crc32(data) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8); // store
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, data);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(0, 8);
    cdHeader.writeUInt16LE(0, 10);
    cdHeader.writeUInt32LE(crc, 16);
    cdHeader.writeUInt32LE(data.length, 20);
    cdHeader.writeUInt32LE(data.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt32LE(offset, 42);
    centralParts.push(cdHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + data.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('sanitizeAttachmentName blocks path traversal and control characters', () => {
  assert.equal(sanitizeAttachmentName('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeAttachmentName('C:\\Windows\\System32\\secret.docx'), 'secret.docx');
  assert.equal(sanitizeAttachmentName('raport\u0000_2809.pdf'), 'raport_2809.pdf');
  assert.equal(sanitizeAttachmentName('...'), 'plik.bin');
});

test('sanitizePreviewDataUrl allows safe raster data URLs and blocks SVG/XSS', () => {
  assert.ok(sanitizePreviewDataUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg=='));
  assert.ok(sanitizePreviewDataUrl('data:image/png;base64,iVBORw0KGgo='));
  assert.equal(sanitizePreviewDataUrl('data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Lz48L3N2Zz4='), undefined);
  assert.equal(sanitizePreviewDataUrl('javascript:alert(1)'), undefined);
});

test('ShipAttachmentVault reassembles chunked DOCX, extracts text, and isolates by tunnelId', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-att-'));
  try {
    const vault = new ShipAttachmentVault(tmpDir);
    const docxBuf = createMinimalDocxBuffer('Raport orbitalny Statku 2809 — test DOCX');
    const mid = Math.floor(docxBuf.length / 2);
    const part0 = docxBuf.subarray(0, mid);
    const part1 = docxBuf.subarray(mid);

    const ack0 = await vault.receiveChunk({
      tunnelId: 'tunnel-alpha',
      uploadId: 'upl_docx_0001',
      chunkIndex: 0,
      totalChunks: 2,
      name: '../folder/Raport_2809.docx',
      mimeType: '',
      sizeBytes: docxBuf.length,
      dataB64: part0.toString('base64'),
    });
    assert.equal(ack0.complete, false);

    const ack1 = await vault.receiveChunk({
      tunnelId: 'tunnel-alpha',
      uploadId: 'upl_docx_0001',
      chunkIndex: 1,
      totalChunks: 2,
      name: '../folder/Raport_2809.docx',
      mimeType: '',
      sizeBytes: docxBuf.length,
      dataB64: part1.toString('base64'),
    });
    assert.equal(ack1.complete, true);
    assert.equal(ack1.attachment?.name, 'Raport_2809.docx');
    assert.equal(ack1.attachment?.category, 'docx');

    // Cross-tunnel access must be rejected
    assert.throws(
      () => vault.resolveAttachmentsForTunnel('tunnel-other', ['upl_docx_0001']),
      /Nie znaleziono załącznika/
    );

    const resolved = vault.resolveAttachmentsForTunnel('tunnel-alpha', ['upl_docx_0001']);
    assert.equal(resolved.length, 1);
    assert.match(resolved[0].extractedText || '', /Raport orbitalny Statku 2809/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ShipAttachmentVault enforces per-file 50 MiB cap and max attachment count', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-cap-'));
  try {
    const vault = new ShipAttachmentVault(tmpDir);
    await assert.rejects(
      () =>
        vault.receiveChunk({
          tunnelId: 'tunnel-1',
          uploadId: 'upl_huge_0001',
          chunkIndex: 0,
          totalChunks: 1,
          name: 'giant.pdf',
          mimeType: 'application/pdf',
          sizeBytes: MAX_ATTACHMENT_FILE_BYTES + 1,
          dataB64: Buffer.from('abc').toString('base64'),
        }),
      /przekracza maksymalny rozmiar/
    );

    const tooManyIds = Array.from({ length: MAX_ATTACHMENTS_PER_MESSAGE + 1 }, (_, i) => `upl_id_000${i}`);
    assert.throws(
      () => vault.resolveAttachmentsForTunnel('tunnel-1', tooManyIds),
      /Maksymalna liczba załączników/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildGeminiMultimodalBlocks emits native image and PDF document blocks plus extracted DOCX text', () => {
  const jpgMime = inferAttachmentMime('photo.jpg', '');
  const pdfMime = inferAttachmentMime('spec.pdf', '');
  const docxMime = inferAttachmentMime('notes.docx', '');

  assert.equal(classifyAttachmentCategory('photo.jpg', jpgMime), 'image');
  assert.equal(classifyAttachmentCategory('spec.pdf', pdfMime), 'pdf');
  assert.equal(classifyAttachmentCategory('notes.docx', docxMime), 'docx');

  const blocks = buildGeminiMultimodalBlocks('Przeanalizuj wszystko', [
    {
      meta: {
        id: 'att-1',
        name: 'photo.jpg',
        mimeType: jpgMime,
        sizeBytes: 4,
        category: 'image',
        sha256Short: '111111111111',
      },
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
    },
    {
      meta: {
        id: 'att-2',
        name: 'spec.pdf',
        mimeType: pdfMime,
        sizeBytes: 8,
        category: 'pdf',
        sha256Short: '222222222222',
      },
      buffer: Buffer.from('%PDF-1.4'),
    },
    {
      meta: {
        id: 'att-3',
        name: 'notes.docx',
        mimeType: docxMime,
        sizeBytes: 32,
        category: 'docx',
        sha256Short: '333333333333',
      },
      buffer: Buffer.from('PK'),
      extractedText: 'Tajne parametry silnika 2809',
    },
  ]);

  assert.equal(blocks[0].type, 'image');
  assert.equal(blocks[0].mime_type, 'image/jpeg');
  assert.equal(blocks[1].type, 'document');
  assert.equal(blocks[1].mime_type, 'application/pdf');
  assert.equal(blocks[2].type, 'text');
  assert.match(String(blocks[2].text), /Tajne parametry silnika 2809/);
});

test('attachment upload rejects truncated content, invalid base64 and fractional size', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-integrity-'));
  try {
    const vault = new ShipAttachmentVault(tmpDir);
    const input = {
      tunnelId: 'tunnel-alpha', uploadId: 'upl_integrity01', totalChunks: 1,
      chunkIndex: 0, name: 'notes.txt', mimeType: 'text/plain',
      sizeBytes: 4, dataB64: Buffer.from('abc').toString('base64'),
    };
    await assert.rejects(() => vault.receiveChunk(input), /rozmiar/);
    await assert.rejects(() => vault.receiveChunk({ ...input, sizeBytes: 3.5 }), /rozmiar/);
    await assert.rejects(() => vault.receiveChunk({ ...input, sizeBytes: 3, dataB64: 'YWJj!!' }), /base64/);
    const ack = await vault.receiveChunk({ ...input, sizeBytes: 3 });
    assert.equal(ack.complete, true);
    assert.equal(vault.resolveAttachmentsForTunnel(input.tunnelId, [input.uploadId])[0].buffer.toString(), 'abc');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('attachment chunks cannot change declared metadata or replace already received bytes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-chunks-'));
  try {
    const vault = new ShipAttachmentVault(tmpDir);
    const first = {
      tunnelId: 'tunnel-alpha', uploadId: 'upl_integrity02', totalChunks: 2,
      chunkIndex: 0, name: 'notes.txt', mimeType: 'text/plain',
      sizeBytes: 4, dataB64: Buffer.from('ab').toString('base64'),
    };
    assert.equal((await vault.receiveChunk(first)).complete, false);
    await assert.rejects(() => vault.receiveChunk({ ...first, sizeBytes: 6 }), /metadanych/);
    await assert.rejects(() => vault.receiveChunk({ ...first, name: 'other.txt' }), /metadanych/);
    await assert.rejects(() => vault.receiveChunk({ ...first, dataB64: Buffer.from('xx').toString('base64') }), /fragment/);
    assert.equal((await vault.receiveChunk(first)).complete, false);
    const final = { ...first, chunkIndex: 1, dataB64: Buffer.from('cd').toString('base64') };
    assert.equal((await vault.receiveChunk(final)).complete, true);
    await assert.rejects(() => vault.receiveChunk({ ...first, totalChunks: 1, sizeBytes: 2 }), /zakończon/);
    assert.equal(vault.resolveAttachmentsForTunnel(first.tunnelId, [first.uploadId])[0].buffer.toString(), 'abcd');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('attachment upload reserves bounded space and frees expired incomplete uploads', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-quota-'));
  try {
    const vault = new ShipAttachmentVault(tmpDir);
    const input = {
      tunnelId: 'tunnel-alpha', uploadId: 'upl_quota_000', totalChunks: 2,
      chunkIndex: 0, name: 'large.txt', sizeBytes: MAX_ATTACHMENT_FILE_BYTES,
      dataB64: Buffer.from('a').toString('base64'),
    };
    for (let i = 0; i < 3; i++) {
      assert.equal((await vault.receiveChunk({ ...input, uploadId: 'upl_quota_00' + i })).complete, false);
    }
    await assert.rejects(() => vault.receiveChunk({ ...input, uploadId: 'upl_quota_003' }), /Limit oczekujących/);
    vault.pruneStale(Date.now() + 46 * 60 * 1000);
    assert.equal((await vault.receiveChunk({ ...input, uploadId: 'upl_quota_003' })).complete, false);
    const empty = await vault.receiveChunk({
      ...input, uploadId: 'upl_empty_001', totalChunks: 1, sizeBytes: 0, dataB64: '',
    });
    assert.equal(empty.attachment?.sizeBytes, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('concurrent final uploads with the same ID cannot overwrite a stored file', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ship2809-concurrent-'));
  try {
    const vault = new ShipAttachmentVault(tmpDir);
    const input = {
      tunnelId: 'tunnel-alpha', uploadId: 'upl_concur_001', totalChunks: 1,
      chunkIndex: 0, name: 'notes.txt', sizeBytes: 3,
      dataB64: Buffer.from('abc').toString('base64'),
    };
    const first = vault.receiveChunk(input);
    await assert.rejects(() => vault.receiveChunk({
      ...input, dataB64: Buffer.from('xxx').toString('base64'),
    }), /finalizacja|zakończon/);
    assert.equal((await first).complete, true);
    assert.equal(fs.readdirSync(path.join(tmpDir, 'data', 'attachments')).length, 1);
    assert.equal(vault.resolveAttachmentsForTunnel(input.tunnelId, [input.uploadId])[0].buffer.toString(), 'abc');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
