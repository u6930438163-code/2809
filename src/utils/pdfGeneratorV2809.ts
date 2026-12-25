/**
 * BASTILLA_OS ADVANCED PDF GENERATION ENGINE V2809
 * Zsynchronizowana fasada wielostronicowego silnika PDF A4 (UTF-8 PL)
 * oparta na pdf-lib + @pdf-lib/fontkit (Liberation Sans / Mono) z pełnym wsparciem
 * Markdown, nieograniczonej liczby stron, tabel, KPI, checklist i bloków kodu.
 */

import {
  generateBastillaPdfDocument,
  parseMarkdownToPdfBlocks,
  sanitizePdfFilename,
  type PdfChecklistItem,
  type PdfCodeBlock,
  type PdfMetricItem,
  type PdfReportData,
  type PdfSectionItem,
  type PdfTableBlock,
} from './pdfGenerator2809';

export interface ProjectPdfOptions {
  title: string;
  subtitle?: string;
  filename?: string;
  author?: string;
  category?: string;
  version?: string;
  summary?: string;
  markdownContent?: string;
  sectionsJson?: string;
  tablesJson?: string;
  checklistJson?: string;
  codeBlocksJson?: string;
  metricsJson?: string;
  pageBreakPerSection?: boolean;
  footerNote?: string;
}

export interface ProjectPdfV2809Result {
  filename: string;
  pageCount: number;
  sizeBytes: number;
  usedUnicodeFonts: boolean;
  bytes: Uint8Array;
  dataBase64: string;
}

function parseResilientJson(raw?: string): unknown {
  if (typeof raw !== 'string') return undefined;
  let trimmed = raw.trim();
  if (!trimmed) return undefined;
  const fenced = trimmed.match(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/i);
  if (fenced) trimmed = fenced[1].trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    try {
      return JSON.parse(trimmed.replace(/,\s*([}\]])/g, '$1'));
    } catch {
      return undefined;
    }
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function generateProjectPdfV2809(
  options: ProjectPdfOptions
): Promise<ProjectPdfV2809Result> {
  const title = options.title?.trim() || 'Raport Architektoniczny SI_Lambda';

  // 1. Parse sectionsJson (or gracefully recover raw Markdown if passed directly)
  const parsedSectionsRaw = parseResilientJson(options.sectionsJson);
  const sectionsArr = Array.isArray(parsedSectionsRaw)
    ? parsedSectionsRaw
    : parsedSectionsRaw && typeof parsedSectionsRaw === 'object'
      ? [parsedSectionsRaw]
      : [];

  const sections: PdfSectionItem[] = sectionsArr
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .map((s, idx) => {
      const heading = s.heading ?? s.title ?? s.name;
      const body = s.body ?? s.content ?? s.text ?? s.description;
      const bullets = s.bullets ?? s.points ?? s.items;
      return {
        heading: typeof heading === 'string' && heading.trim() ? heading.trim() : `Sekcja ${idx + 1}`,
        body: typeof body === 'string' && body.trim() ? body.trim() : undefined,
        bullets: Array.isArray(bullets)
          ? bullets.filter((b): b is string => typeof b === 'string' && b.trim().length > 0).map((b) => b.trim())
          : undefined,
        pageBreakBefore: Boolean(s.pageBreakBefore) || undefined,
      };
    })
    .filter((s) => Boolean(s.body || (s.bullets && s.bullets.length > 0)));

  let markdownContent = options.markdownContent?.trim() || undefined;
  if (sections.length === 0 && options.sectionsJson?.trim() && !parsedSectionsRaw) {
    const recovered = parseMarkdownToPdfBlocks(options.sectionsJson.trim(), 'Specyfikacja projektu');
    if (recovered.sections.length > 0) {
      sections.push(...recovered.sections);
    } else {
      markdownContent = markdownContent
        ? `${markdownContent}\n\n${options.sectionsJson.trim()}`
        : options.sectionsJson.trim();
    }
  }

  // 2. Parse metricsJson
  const rawMetrics = parseResilientJson(options.metricsJson);
  const metrics: PdfMetricItem[] | undefined = Array.isArray(rawMetrics)
    ? rawMetrics
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
        .map((m) => ({
          label: typeof m.label === 'string' ? m.label.trim() : 'Parametr',
          value: typeof m.value === 'string' || typeof m.value === 'number' ? String(m.value) : '—',
          note: typeof m.note === 'string' ? m.note.trim() : undefined,
        }))
    : undefined;

  // 3. Parse tablesJson
  const rawTables = parseResilientJson(options.tablesJson);
  const tables: PdfTableBlock[] | undefined = Array.isArray(rawTables)
    ? rawTables
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object' && Array.isArray(t.columns) && Array.isArray(t.rows)))
        .map((t) => {
          const columns = (t.columns as unknown[]).map((c, idx) => (typeof c === 'string' ? c : `Kolumna ${idx + 1}`));
          const rows = (t.rows as unknown[])
            .filter((r): r is unknown[] => Array.isArray(r))
            .map((r) => columns.map((_, ci) => (r[ci] !== undefined && r[ci] !== null ? String(r[ci]) : '—')));
          return {
            title: typeof t.title === 'string' ? t.title.trim() : undefined,
            columns,
            rows,
          };
        })
        .filter((t) => t.columns.length > 0 && t.rows.length > 0)
    : undefined;

  // 4. Parse checklistJson
  const rawChecklist = parseResilientJson(options.checklistJson);
  let checklist: { title?: string; items: PdfChecklistItem[] } | undefined;
  if (rawChecklist && typeof rawChecklist === 'object' && !Array.isArray(rawChecklist)) {
    const ck = rawChecklist as Record<string, unknown>;
    if (Array.isArray(ck.items)) {
      const items = ck.items
        .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
        .map((it, idx) => ({
          label: typeof it.label === 'string' && it.label.trim() ? it.label.trim() : `Etap ${idx + 1}`,
          detail: typeof it.detail === 'string' ? it.detail.trim() : undefined,
          done: Boolean(it.done),
        }));
      if (items.length > 0) {
        checklist = { title: typeof ck.title === 'string' ? ck.title.trim() : undefined, items };
      }
    }
  } else if (Array.isArray(rawChecklist)) {
    const items = rawChecklist
      .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
      .map((it, idx) => ({
        label: typeof it.label === 'string' && it.label.trim() ? it.label.trim() : `Etap ${idx + 1}`,
        detail: typeof it.detail === 'string' ? it.detail.trim() : undefined,
        done: Boolean(it.done),
      }));
    if (items.length > 0) {
      checklist = { title: 'Harmonogram i kamienie milowe', items };
    }
  }

  // 5. Parse codeBlocksJson
  const rawCodeBlocks = parseResilientJson(options.codeBlocksJson);
  const codeBlocks: PdfCodeBlock[] | undefined = Array.isArray(rawCodeBlocks)
    ? rawCodeBlocks
        .filter((cb): cb is Record<string, unknown> => Boolean(cb && typeof cb === 'object' && typeof cb.code === 'string' && cb.code.trim()))
        .map((cb) => ({
          title: typeof cb.title === 'string' ? cb.title.trim() : undefined,
          language: typeof cb.language === 'string' ? cb.language.trim() : undefined,
          code: String(cb.code),
        }))
    : undefined;

  const reportData: PdfReportData = {
    title,
    subtitle: options.subtitle?.trim() || 'Autonomiczne opracowanie systemowe Bastilla_OS',
    filename: sanitizePdfFilename(options.filename, title),
    author: options.author?.trim() || 'Mateusz Mitek / Bastilla_OS',
    category: options.category?.trim() || 'Dokumentacja V2809',
    version: options.version?.trim() || 'v2809',
    summary: options.summary?.trim() || undefined,
    metrics: metrics && metrics.length > 0 ? metrics : undefined,
    sections: sections.length > 0 ? sections : undefined,
    tables: tables && tables.length > 0 ? tables : undefined,
    checklist,
    codeBlocks: codeBlocks && codeBlocks.length > 0 ? codeBlocks : undefined,
    markdownContent,
    pageBreakPerSection: options.pageBreakPerSection,
    footerNote:
      options.footerNote?.trim() ||
      'Statek Kosmiczny 2809 · Bastilla_OS Orbital Core v2.809 · SI_Lambda & Ouroboros A128',
  };

  const generated = await generateBastillaPdfDocument(reportData);
  const dataBase64 = `data:application/pdf;base64,${uint8ToBase64(generated.bytes)}`;

  return {
    filename: generated.filename,
    pageCount: generated.pageCount,
    sizeBytes: generated.sizeBytes,
    usedUnicodeFonts: generated.usedUnicodeFonts,
    bytes: generated.bytes,
    dataBase64,
  };
}
