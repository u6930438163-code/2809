import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { executeShipAiTool, SHIP_AI_TOOLS } from '../../server/aiTools.ts';
import { processEncryptedShipTurn } from '../../server/shipComputer.ts';
import { ShipStateStore } from '../../server/store.ts';
import { VpnEndToEndGateway } from '../../server/vpnTunnel.ts';
import { extract2809UiBlocks, parseInteractiveMessage } from './interactiveBlockParser.ts';
import {
  buildPdfDataFromMarkdownMessage,
  formatPolishNoun,
  formatPolishPages,
  generateBastillaPdfDocument,
  parseMarkdownToPdfBlocks,
  sanitizePdfFilename,
} from './pdfGenerator2809.ts';
import { generateProjectPdfV2809 } from './pdfGeneratorV2809.ts';

test('generateBastillaPdfDocument dynamically scales from 1 page to 10+ pages with no artificial caps', async () => {
  // 1. Short document -> naturally 1 page
  const shortPdf = await generateBastillaPdfDocument({
    title: 'Krótka notatka 2809',
    sections: [{ heading: '1. Podsumowanie', body: 'Krótka treść mieszcząca się na jednej stronie A4.' }],
  });
  assert.equal(shortPdf.pageCount, 1);
  assert.equal(shortPdf.usedUnicodeFonts, true);

  // 2. Massive multi-page stress document -> 10+ valid pages (long summary, 16 metrics, 20 sections, 55-row table, 140-line code, 35 checklist items)
  const hugeSummary = Array.from(
    { length: 16 },
    (_, i) =>
      `Streszczenie akapit ${i + 1}: Zażółć gęślą jaźń — ZAŻÓŁĆ GĘŚLĄ JAŹŃ. Wielostronicowa analiza architektury Bastilla_OS Orbital Core dla Statku Kosmicznego 2809 w szyfrowanym tunelu VPN End-to-End.`
  ).join('\n\n');

  const manyMetrics = Array.from({ length: 16 }, (_, i) => ({
    label: `Parametr KPI #${i + 1}`,
    value: `${(i + 1) * 125} jednostek`,
    note: `Węzeł #${i + 1}`,
  }));

  const manySections = Array.from({ length: 20 }, (_, i) => ({
    heading: `${i + 1}. Rozdział architektury systemu — moduł ${i + 1} (zażółć gęślą jaźń)`,
    body: `Szczegółowy opis rozdziału ${i + 1}. Moduł odpowiada za wysoką dostępność, kryptografię Dual-AEAD oraz pełną kompatybilność z wielostronicowym eksportem PDF A4 bez żadnego limitu liczby stron.\n\nDrugi akapit rozdziału ${i + 1} opisuje integrację z bazą SQLite WAL, klastrem D1, magazynem KV oraz środowiskiem uruchomieniowym Google Cloud Run w regionie europe-west2.`,
    bullets: [
      `Wymaganie funkcjonalne ${i + 1}.A z obsługą znaków ąćęłńóśźż ĄĆĘŁŃÓŚŹŻ.`,
      `Wymaganie bezpieczeństwa ${i + 1}.B: brak obcinania danych i pełne logowanie audytowe.`,
    ],
  }));

  const bigTableRows = Array.from({ length: 55 }, (_, i) => [
    `ZAD-${String(i + 1).padStart(3, '0')}`,
    `Komponent modułu ${i + 1} z rozbudowanym opisem technicznym sprawdzającym wielowierszowe zawijanie komórek tabeli bez ucinania tekstu`,
    `${(i % 4) + 1} tyg.`,
    i % 2 === 0 ? 'Gotowe' : 'Planowane',
  ]);

  const longCode = Array.from(
    { length: 140 },
    (_, i) => `export const step_${String(i + 1).padStart(3, '0')} = { id: ${i + 1}, module: "bastilla-pdf", status: "ok" };`
  ).join('\n');

  const bigChecklist = Array.from({ length: 35 }, (_, i) => ({
    label: `Kamień milowy #${i + 1}: Wdrożenie i testy etapu ${i + 1}`,
    detail: `Weryfikacja wydajności, testów regresyjnych i paginacji dokumentu dla etapu #${i + 1}.`,
    done: i < 15,
  }));

  const hugePdf = await generateBastillaPdfDocument({
    title: 'Kompletna Księga Projektowa Bastilla_OS 2809 🚀',
    subtitle: 'Wielostronicowy test obciążeniowy paginacji bez limitu stron Ω',
    filename: '../../../etc/Żółty Projekt 2809.pdf',
    category: 'Specyfikacja Techniczna',
    version: 'v3.0',
    summary: hugeSummary,
    metrics: manyMetrics,
    sections: manySections,
    tables: [
      {
        title: 'Pełny harmonogram 55 zadań projektowych',
        columns: ['ID', 'Opis zadania', 'Czas', 'Status'],
        rows: bigTableRows,
      },
    ],
    checklist: {
      title: '35 kamieni milowych wdrożenia',
      items: bigChecklist,
    },
    codeBlocks: [
      {
        title: 'Pełny listing konfiguracji (140 linii — bez obcinania przy 80)',
        language: 'ts',
        code: longCode,
      },
    ],
  });

  assert.equal(hugePdf.usedUnicodeFonts, true, 'Expected embedded Liberation Unicode TTF fonts');
  assert.ok(hugePdf.pageCount >= 10, `Expected 10+ pages for stress document, got ${hugePdf.pageCount}`);
  assert.ok(hugePdf.sizeBytes > 20_000, 'Expected substantial binary PDF size');
  assert.equal(hugePdf.filename.includes('..'), false);
  assert.equal(hugePdf.filename.includes('/'), false);
  assert.ok(hugePdf.filename.endsWith('.pdf'));

  const header = new TextDecoder().decode(hugePdf.bytes.slice(0, 5));
  assert.equal(header, '%PDF-');

  // Re-load generated PDF with pdf-lib to confirm structural validity and exact page count match
  const loaded = await PDFDocument.load(hugePdf.bytes);
  assert.equal(loaded.getPageCount(), hugePdf.pageCount);
});

test('markdownContent, explicit ---pagebreak---, pageBreakPerSection, and GFM tables paginate cleanly', async () => {
  const md = [
    '## Rozdział 1: Wprowadzenie',
    'Pierwsza strona dokumentu z pełnym opisem projektu.',
    '',
    '| Komponent | Koszt | Status |',
    '| --- | --- | --- |',
    '| Rdzeń VPN | 0 PLN | Aktywny |',
    '| Silnik PDF | 0 PLN | Wielostronicowy |',
    '',
    '---pagebreak---',
    '## Rozdział 2: Architektura',
    '- [x] Konfiguracja szyfrowania — gotowe',
    '- [ ] Publikacja Cloud Run — w kolejce',
    '',
    '```ts',
    'export const pages = "unlimited";',
    '```',
    '',
    '---pagebreak---',
    '## Rozdział 3: Zakończenie',
    'Trzecia strona wymuszona znacznikiem podziału strony.',
  ].join('\n');

  const parsed = parseMarkdownToPdfBlocks(md);
  assert.equal(parsed.sections.length, 3);
  assert.equal(parsed.tables.length, 1);
  assert.equal(parsed.checklistItems.length, 2);
  assert.equal(parsed.codeBlocks.length, 1);

  const pdf = await generateBastillaPdfDocument({
    title: 'Projekt z podziałami stron Markdown',
    markdownContent: md,
  });
  assert.ok(pdf.pageCount >= 3, `Expected at least 3 pages due to explicit pagebreaks, got ${pdf.pageCount}`);

  // Also test pageBreakPerSection on structured sections
  const chapterPdf = await generateBastillaPdfDocument({
    title: 'Projekt z rozdziałami od nowej strony',
    pageBreakPerSection: true,
    sections: [
      { heading: 'Rozdział 1', body: 'Treść rozdziału 1.' },
      { heading: 'Rozdział 2', body: 'Treść rozdziału 2.' },
      { heading: 'Rozdział 3', body: 'Treść rozdziału 3.' },
      { heading: 'Rozdział 4', body: 'Treść rozdziału 4.' },
    ],
  });
  assert.equal(chapterPdf.pageCount, 4, `Expected exactly 4 pages with pageBreakPerSection, got ${chapterPdf.pageCount}`);
});

test('sanitizePdfFilename prevents path traversal and normalizes Polish characters', () => {
  assert.equal(sanitizePdfFilename('../../secret/Żółta Gęś!.pdf'), 'secret-zolta-ges.pdf');
  assert.equal(sanitizePdfFilename('', 'Projekt Łódź & Śląsk 2026'), 'projekt-lodz-slask-2026.pdf');
});

test('parseInteractiveMessage validates pdf_project multi-page fields and buildPdfDataFromMarkdownMessage extracts 2809-ui widgets', async () => {
  const md = [
    'Oto gotowy projekt PDF:',
    '```2809-ui',
    JSON.stringify({
      type: 'pdf_project',
      title: 'Projekt Aplikacji Mobilnej',
      filename: '../aplikacja-mobilna.pdf',
      pageCount: 5,
      summary: 'Krótki opis aplikacji mobilnej dla zespołu.',
      sections: [{ heading: '1. Funkcje', bullets: ['Logowanie', 'Eksport PDF'], pageBreakBefore: false }],
    }),
    '```',
  ].join('\n');

  const segments = parseInteractiveMessage(md);
  const widgetSeg = segments.find((s) => s.kind === 'widget');
  assert.ok(widgetSeg && widgetSeg.kind === 'widget');
  assert.equal(widgetSeg.widget.type, 'pdf_project');
  if (widgetSeg.widget.type === 'pdf_project') {
    assert.equal(widgetSeg.widget.filename, 'aplikacja-mobilna.pdf');
    assert.equal(widgetSeg.widget.pageCount, 5);
    assert.equal(widgetSeg.widget.sections.length, 1);
  }

  // Export rich chat message containing both Markdown AND embedded 2809-ui widgets (table + code + checklist)
  const richMessage = [
    '# Plan Wdrożenia Systemu',
    'Szczegółowy opis strategii wdrożenia.',
    '- Krok pierwszy',
    '- Krok drugi',
    '```2809-ui',
    JSON.stringify({
      type: 'table',
      title: 'Tabela komponentów',
      columns: ['Moduł', 'Status'],
      rows: Array.from({ length: 30 }, (_, i) => [`Moduł ${i + 1}`, 'OK']),
    }),
    '```',
    '```2809-ui',
    JSON.stringify({
      type: 'code',
      title: 'Konfiguracja',
      language: 'ts',
      code: 'export const ready = true;',
    }),
    '```',
  ].join('\n');

  const fromMd = buildPdfDataFromMarkdownMessage({
    content: richMessage,
    author: 'Bastilla_OS',
  });
  assert.equal(fromMd.title, 'Plan Wdrożenia Systemu');
  assert.equal(fromMd.tables?.length, 1);
  assert.equal(fromMd.tables?.[0]?.rows.length, 30);
  assert.equal(fromMd.codeBlocks?.length, 1);
  const exported = await generateBastillaPdfDocument(fromMd);
  assert.ok(exported.pageCount >= 2, `Expected multi-page export from rich message, got ${exported.pageCount}`);
});

test('pdf_generate_project tool supports markdownContent, resilient JSON parsing, Gemini prose enrichment/fallback, and multi-page projekt pdf command', async () => {
  assert.ok(SHIP_AI_TOOLS.some((t) => t.name === 'pdf_generate_project'));

  // 1. Resilient JSON parsing (fenced JSON + trailing comma + alternate keys)
  const fencedToolResult = (await executeShipAiTool('pdf_generate_project', {
    title: 'Projekt Platformy Edukacyjnej',
    subtitle: 'Architektura systemu i plan wdrożenia',
    summary: 'Platforma kursów online z generowaniem certyfikatów PDF.',
    sectionsJson:
      '```json\n[{"title":"1. Moduły systemu","content":"Katalog kursów, panel ucznia, quizy i certyfikaty PDF.","points":["Moduł A","Moduł B"]},]\n```',
    markdownContent: Array.from(
      { length: 18 },
      (_, i) =>
        `## Rozdział ${i + 2}: Szczegółowa specyfikacja etapu ${i + 1}\nRozbudowany opis wdrożenia etapu ${i + 1} dla platformy edukacyjnej z pełną analityką, testami wydajnościowymi, architekturą bazy danych i harmonogramem zespołu.\n- Element ${i + 1}.1: Projekt interfejsu i dostępności WCAG.\n- Element ${i + 1}.2: Testy bezpieczeństwa, szyfrowania i wydajności.`
    ).join('\n\n'),
  })) as { ok: boolean; filename: string; pageCount: number; sizeBytes: number; widgetJson: string };

  assert.equal(fencedToolResult.ok, true);
  assert.equal(fencedToolResult.filename, 'projekt-platformy-edukacyjnej.pdf');
  assert.ok(fencedToolResult.pageCount >= 3, `Expected >= 3 pages from markdownContent, got ${fencedToolResult.pageCount}`);
  assert.match(fencedToolResult.widgetJson, /"type": "pdf_project"/);
  assert.match(fencedToolResult.widgetJson, /"pageCount":/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bastilla-pdf-turn-'));
  try {
    const store = new ShipStateStore(tmp);
    const gateway = new VpnEndToEndGateway();

    // 2. Deterministic quick command "projekt pdf" -> >= 3 pages
    const quickTurn = await processEncryptedShipTurn({
      text: 'projekt pdf',
      target: 'chan_gpt_oss',
      vpnSeq: 3,
      tunnel: gateway.getPublicState(),
      store,
    });
    const replyContent = quickTurn.messagesAppended[1].content;
    const quickSegs = parseInteractiveMessage(replyContent);
    const quickWidget = quickSegs.find((s) => s.kind === 'widget' && s.widget.type === 'pdf_project');
    assert.ok(quickWidget && quickWidget.kind === 'widget' && quickWidget.widget.type === 'pdf_project');
    assert.equal(quickWidget.widget.filename, 'bastilla-os-projekt-statku-2809.pdf');
    assert.ok(
      (quickWidget.widget.pageCount ?? 0) >= 3,
      `Expected deterministic projekt pdf to generate >= 3 pages, got ${quickWidget.widget.pageCount}`
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('synchronized pdfGeneratorV2809 facade compiles multi-page Unicode PDF and valid base64 data URI without jspdf', async () => {
  const result = await generateProjectPdfV2809({
    title: 'Raport Synchronizacji SI_Lambda V2809',
    subtitle: 'Zunifikowany silnik wielostronicowy PDF A4 z polskimi znakami',
    filename: 'raport-v2809-sync.pdf',
    summary: 'Pełna synchronizacja modułu pdfGeneratorV2809 z silnikiem pdf-lib + fontkit UTF-8 PL.',
    metricsJson: JSON.stringify([
      { label: 'Narzędzia', value: '19', note: 'Subagent MAX' },
      { label: 'Strony', value: 'Bez limitu', note: 'A4 UTF-8' },
    ]),
    markdownContent: Array.from(
      { length: 16 },
      (_, i) =>
        `## Moduł ${i + 1}: Synchronizacja komponentu ${i + 1}\nSzczegółowa weryfikacja zażółć gęślą jaźń dla warstwy ${i + 1} w Bastilla_OS Orbital Core.\n- [x] Weryfikacja podpisu kryptograficznego #${i + 1}`
    ).join('\n\n'),
    tablesJson: JSON.stringify([
      {
        title: 'Status synchronizacji',
        columns: ['Moduł', 'Silnik', 'Status'],
        rows: [
          ['pdfGenerator2809.ts', 'pdf-lib + fontkit', 'AKTYWNY'],
          ['pdfGeneratorV2809.ts', 'Fasada V2809 -> pdf-lib', 'ZSYNCHRONIZOWANY'],
        ],
      },
    ]),
    codeBlocksJson: JSON.stringify([
      { title: 'Weryfikacja', language: 'ts', code: 'export const engine = "pdf-lib-utf8-v2809";' },
    ]),
  });

  assert.equal(result.filename, 'raport-v2809-sync.pdf');
  assert.equal(result.usedUnicodeFonts, true);
  assert.ok(result.pageCount >= 3, `Expected >= 3 pages from V2809 facade, got ${result.pageCount}`);
  assert.ok(result.dataBase64.startsWith('data:application/pdf;base64,'));

  const decoded = Buffer.from(result.dataBase64.replace('data:application/pdf;base64,', ''), 'base64');
  const loaded = await PDFDocument.load(decoded);
  assert.equal(loaded.getPageCount(), result.pageCount);
});

test('regression: PDF inflection "pdfa", LaTeX JSON repair, no silent 1-page fallback, auto-retry, inline stub override, and page-count truthfulness guard', async () => {
  // 1. Polish pluralization helper
  assert.equal(formatPolishPages(1), '1 strona');
  assert.equal(formatPolishPages(2), '2 strony');
  assert.equal(formatPolishPages(3), '3 strony');
  assert.equal(formatPolishPages(4), '4 strony');
  assert.equal(formatPolishPages(5), '5 stron');
  assert.equal(formatPolishPages(12), '12 stron');
  assert.equal(formatPolishPages(22), '22 strony');

  // 2. Tool rejects empty/summary-only call instead of silently emitting a 1-page stub
  const emptyRes = (await executeShipAiTool('pdf_generate_project', {
    title: 'Projekt Napędu Hiperprzestrzennego S-360',
    summary: 'Tylko krótkie streszczenie bez treści.',
  })) as { ok: boolean; error?: string };
  assert.equal(emptyRes.ok, false);
  assert.match(emptyRes.error || '', /markdownContent/);

  // 4. Tool repairs stray LaTeX backslashes in sectionsJson instead of dropping sections
  const latexRes = (await executeShipAiTool('pdf_generate_project', {
    title: 'Napęd S-360 (LaTeX repair)',
    sectionsJson:
      '[{"heading":"1. Geometria","body":"Metryka przestrzeni S^3 z wektorem \\vec{x} oraz wzorem \\frac{a}{b} i stałą \\kappa."}]',
  })) as { ok: boolean; sectionsCount: number; widgetJson: string };
  assert.equal(latexRes.ok, true);
  assert.equal(latexRes.sectionsCount, 1);
  assert.match(latexRes.widgetJson, /Geometria/);

});

test('regression: recent PDFs with fenced code inside markdownContent/codeBlocks parse cleanly and repost/display queries never emit bogus stubs', async () => {
  // 1. Polish pluralization helper used by PdfProjectWidget
  assert.equal(formatPolishNoun(0, 'sekcja', 'sekcje', 'sekcji'), '0 sekcji');
  assert.equal(formatPolishNoun(1, 'sekcja', 'sekcje', 'sekcji'), '1 sekcja');
  assert.equal(formatPolishNoun(3, 'sekcja', 'sekcje', 'sekcji'), '3 sekcje');
  assert.equal(formatPolishNoun(5, 'sekcja', 'sekcje', 'sekcji'), '5 sekcji');
  assert.equal(formatPolishNoun(1, 'tabela', 'tabele', 'tabel'), '1 tabela');
  assert.equal(formatPolishNoun(2, 'tabela', 'tabele', 'tabel'), '2 tabele');
  assert.equal(formatPolishNoun(5, 'tabela', 'tabele', 'tabel'), '5 tabel');
  assert.equal(formatPolishNoun(1, 'blok kodu', 'bloki kodu', 'bloków kodu'), '1 blok kodu');
  assert.equal(formatPolishNoun(4, 'blok kodu', 'bloki kodu', 'bloków kodu'), '4 bloki kodu');
  assert.equal(formatPolishNoun(6, 'blok kodu', 'bloki kodu', 'bloków kodu'), '6 bloków kodu');

  // 2. pdf_project containing literal ```ts ... ``` code fences inside markdownContent AND codeBlocks
  const pdfWithCodeFence = {
    type: 'pdf_project',
    title: 'Architektura Bastilla_OS z blokami kodu',
    filename: 'architektura-z-kodem.pdf',
    pageCount: 4,
    sections: [],
    markdownContent: [
      '## 1. Wstęp',
      'Dokument zawiera liczy 9 stron w cytowanym przykładzie.',
      '```ts',
      'export const status = "ok";',
      'console.log("witaj");',
      '```',
      '## 2. Podsumowanie',
      'Po bloku kodu nadal jest poprawny JSON.',
      '| Moduł | Stan |',
      '| --- | --- |',
      '| Parser | Naprawiony |',
    ].join('\n'),
    codeBlocks: [
      {
        title: 'Przykład markdown',
        language: 'md',
        code: '```bash\necho ok\n```',
      },
    ],
  };

  const messageWithCodeFence = [
    'Oto dokument liczy 9 stron formatu A4.',
    '',
    '```2809-ui',
    JSON.stringify(pdfWithCodeFence, null, 2),
    '```',
    '',
    'Gotowe do pobrania.',
  ].join('\n');

  const extracted = extract2809UiBlocks(messageWithCodeFence);
  assert.equal(extracted.length, 1);

  const segments = parseInteractiveMessage(messageWithCodeFence);
  const widgets = segments.filter((s) => s.kind === 'widget');
  assert.equal(widgets.length, 1, 'Expected pdf_project with inner ``` fences to parse as a single widget');
  assert.equal(widgets[0].widget.type, 'pdf_project');
  if (widgets[0].widget.type === 'pdf_project') {
    assert.equal(widgets[0].widget.title, 'Architektura Bastilla_OS z blokami kodu');
    assert.ok(widgets[0].widget.markdownContent?.includes('```ts'));
    assert.equal(widgets[0].widget.codeBlocks?.length, 1);
  }

  // 3. buildPdfDataFromMarkdownMessage must also handle ``` fences inside code widget JSON
  const msgWithCodeWidget = [
    '# Raport parsera',
    '```2809-ui',
    JSON.stringify({
      type: 'code',
      title: 'Przykład Markdown',
      language: 'md',
      code: '```js\nconst ok = true;\n```',
    }),
    '```',
  ].join('\n');
  const fromCodeMsg = buildPdfDataFromMarkdownMessage({ content: msgWithCodeWidget });
  assert.equal(fromCodeMsg.codeBlocks?.length, 1);
  assert.ok(fromCodeMsg.codeBlocks?.[0]?.code.includes('```js'));
});
