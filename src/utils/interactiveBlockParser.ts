export type WidgetTone = 'cyan' | 'emerald' | 'amber' | 'rose' | 'slate';

export interface MetricsWidgetData {
  type: 'metrics';
  title?: string;
  items: Array<{
    label: string;
    value: string;
    unit?: string;
    delta?: string;
    tone: WidgetTone;
    progressPct?: number;
  }>;
}

export interface ChartWidgetData {
  type: 'chart';
  title?: string;
  chartType: 'bar' | 'line' | 'area';
  xKey: string;
  series: Array<{
    key: string;
    label: string;
    color: string;
  }>;
  data: Array<Record<string, string | number>>;
}

export interface ChecklistWidgetData {
  type: 'checklist';
  title?: string;
  items: Array<{
    id: string;
    label: string;
    detail?: string;
    done: boolean;
  }>;
}

export interface ActionsWidgetData {
  type: 'actions';
  title?: string;
  items: Array<{
    label: string;
    prompt: string;
    tone: 'primary' | 'secondary';
  }>;
}

export interface SimulatorSliderSpec {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  unit?: string;
}

export interface SimulatorOutputSpec {
  label: string;
  unit?: string;
  multiplier: number;
  offset?: number;
  mode?: 'linear' | 'constant' | 'segments' | 'vram_saved' | 'ratio';
}

export interface SimulatorWidgetData {
  type: 'simulator';
  title?: string;
  formula: 'speedup_ratio' | 'linear' | 'power_budget' | 'spherical_ops';
  sliders: SimulatorSliderSpec[];
  outputs: SimulatorOutputSpec[];
}

export interface TableWidgetData {
  type: 'table';
  title?: string;
  columns: Array<{ key: string; label: string }>;
  rows: Array<Record<string, string | number>>;
}

export interface CodeWidgetData {
  type: 'code';
  title?: string;
  language: string;
  filename?: string;
  code: string;
}

export interface TabsWidgetData {
  type: 'tabs';
  title?: string;
  tabs: Array<{
    id: string;
    label: string;
    content: string;
  }>;
}

export interface PdfProjectWidgetData {
  type: 'pdf_project';
  title: string;
  subtitle?: string;
  filename: string;
  author?: string;
  category?: string;
  version?: string;
  timestamp?: string;
  summary?: string;
  tags?: string[];
  pageCount?: number;
  pageBreakPerSection?: boolean;
  markdownContent?: string;
  metrics?: Array<{
    label: string;
    value: string;
    note?: string;
  }>;
  sections: Array<{
    heading: string;
    body?: string;
    bullets?: string[];
    pageBreakBefore?: boolean;
  }>;
  tables?: Array<{
    title?: string;
    columns: string[];
    rows: string[][];
  }>;
  checklist?: {
    title?: string;
    items: Array<{
      label: string;
      detail?: string;
      done?: boolean;
    }>;
  };
  codeBlocks?: Array<{
    title?: string;
    language?: string;
    code: string;
  }>;
}

export type InteractiveWidgetData =
  | MetricsWidgetData
  | ChartWidgetData
  | ChecklistWidgetData
  | ActionsWidgetData
  | SimulatorWidgetData
  | TableWidgetData
  | CodeWidgetData
  | TabsWidgetData
  | PdfProjectWidgetData;

export type ParsedMessageSegment =
  | { kind: 'markdown'; content: string }
  | { kind: 'widget'; widget: InteractiveWidgetData };

const SAFE_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const DEFAULT_SERIES_COLORS = ['#06b6d4', '#10b981', '#f59e0b', '#38bdf8', '#f43f5e'];
const VALID_TONES = new Set<WidgetTone>(['cyan', 'emerald', 'amber', 'rose', 'slate']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function sanitizeMarkdownUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || /[\\\u0000-\u001f\u007f]/.test(trimmed)) return '';
  if (trimmed.startsWith('#') || (trimmed.startsWith('/') && !trimmed.startsWith('//'))) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function safeJsonParse(raw: string): unknown {
  return JSON.parse(raw, (key, value) => {
    if (FORBIDDEN_KEYS.has(key)) return undefined;
    return value;
  });
}

function asString(val: unknown, fallback = '', maxLen = 4000): string {
  if (typeof val === 'string') return val.slice(0, maxLen);
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return fallback;
}

function asFiniteNumber(val: unknown, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function asTone(val: unknown): WidgetTone {
  return typeof val === 'string' && VALID_TONES.has(val as WidgetTone) ? (val as WidgetTone) : 'cyan';
}

export function validateInteractiveWidget(rawObj: unknown): InteractiveWidgetData | null {
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) return null;
  const obj = rawObj as Record<string, unknown>;
  const type = obj.type;
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 180) : undefined;

  if (type === 'metrics' && Array.isArray(obj.items)) {
    const items = obj.items
      .slice(0, 12)
      .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
      .map((it) => {
        const progressRaw = it.progressPct;
        const progressPct =
          progressRaw !== undefined && Number.isFinite(Number(progressRaw))
            ? Math.max(0, Math.min(100, Number(progressRaw)))
            : undefined;
        return {
          label: asString(it.label, 'Metryka', 80),
          value: asString(it.value, '—', 60),
          unit: typeof it.unit === 'string' ? it.unit.slice(0, 24) : undefined,
          delta: typeof it.delta === 'string' ? it.delta.slice(0, 60) : undefined,
          tone: asTone(it.tone),
          progressPct,
        };
      });
    return items.length > 0 ? { type: 'metrics', title, items } : null;
  }

  if (type === 'chart' && Array.isArray(obj.data) && Array.isArray(obj.series)) {
    const chartType = obj.chartType === 'line' || obj.chartType === 'area' ? obj.chartType : 'bar';
    const xKey = asString(obj.xKey, 'name', 40) || 'name';
    const series = obj.series
      .slice(0, 6)
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object' && typeof s.key === 'string'))
      .map((s, idx) => ({
        key: asString(s.key, `s${idx}`, 40),
        label: asString(s.label, asString(s.key, `Seria ${idx + 1}`, 40), 60),
        color:
          typeof s.color === 'string' && SAFE_COLOR_RE.test(s.color.trim())
            ? s.color.trim()
            : DEFAULT_SERIES_COLORS[idx % DEFAULT_SERIES_COLORS.length],
      }));

    const data = obj.data
      .slice(0, 50)
      .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object' && !Array.isArray(row)))
      .map((row) => {
        const cleanRow: Record<string, string | number> = {};
        cleanRow[xKey] = asString(row[xKey], '', 60);
        for (const s of series) {
          const val = row[s.key];
          cleanRow[s.key] = asFiniteNumber(val, 0);
        }
        return cleanRow;
      });

    return series.length > 0 && data.length > 0
      ? { type: 'chart', title, chartType, xKey, series, data }
      : null;
  }

  if (type === 'checklist' && Array.isArray(obj.items)) {
    const items = obj.items
      .slice(0, 30)
      .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
      .map((it, idx) => ({
        id: asString(it.id, `chk-${idx}`, 40),
        label: asString(it.label, `Zadanie ${idx + 1}`, 240),
        detail: typeof it.detail === 'string' ? it.detail.slice(0, 320) : undefined,
        done: Boolean(it.done),
      }));
    return items.length > 0 ? { type: 'checklist', title, items } : null;
  }

  if (type === 'actions' && Array.isArray(obj.items)) {
    const items = obj.items
      .slice(0, 10)
      .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
      .map((it) => ({
        label: asString(it.label, 'Akcja', 80),
        prompt: asString(it.prompt, '', 4000),
        tone: (it.tone === 'primary' ? 'primary' : 'secondary') as 'primary' | 'secondary',
      }))
      .filter((it) => Boolean(it.prompt.trim()));
    return items.length > 0 ? { type: 'actions', title, items } : null;
  }

  if (type === 'simulator' && Array.isArray(obj.sliders)) {
    const formula =
      obj.formula === 'speedup_ratio' ||
      obj.formula === 'power_budget' ||
      obj.formula === 'spherical_ops'
        ? obj.formula
        : 'linear';

    const sliders: SimulatorSliderSpec[] = obj.sliders
      .slice(0, 8)
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s, idx) => {
        const min = asFiniteNumber(s.min, 0);
        const max = Math.max(min + 1, asFiniteNumber(s.max, min + 100));
        const step = Math.max(0.001, asFiniteNumber(s.step, 1));
        const defVal = Math.max(min, Math.min(max, asFiniteNumber(s.defaultValue, min)));
        return {
          id: asString(s.id, `slider-${idx}`, 40),
          label: asString(s.label, `Parametr ${idx + 1}`, 120),
          min,
          max,
          step,
          defaultValue: defVal,
          unit: typeof s.unit === 'string' ? s.unit.slice(0, 24) : undefined,
        };
      });

    const outputs: SimulatorOutputSpec[] = Array.isArray(obj.outputs)
      ? obj.outputs
          .slice(0, 6)
          .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
          .map((o, idx) => ({
            label: asString(o.label, `Wynik ${idx + 1}`, 100),
            unit: typeof o.unit === 'string' ? o.unit.slice(0, 24) : undefined,
            multiplier: asFiniteNumber(o.multiplier, 1),
            offset: o.offset !== undefined ? asFiniteNumber(o.offset, 0) : 0,
            mode:
              o.mode === 'constant' || o.mode === 'segments' || o.mode === 'vram_saved' || o.mode === 'ratio'
                ? o.mode
                : 'linear',
          }))
      : [{ label: 'Wynik zbiorczy', multiplier: 1, mode: 'linear' }];

    return sliders.length > 0 ? { type: 'simulator', title, formula, sliders, outputs } : null;
  }

  if (type === 'table' && Array.isArray(obj.columns) && Array.isArray(obj.rows)) {
    const columns = obj.columns
      .slice(0, 12)
      .map((c, idx): { key: string; label: string } | null => {
        if (typeof c === 'string' && c.trim()) {
          return { key: `c${idx}`, label: asString(c.trim(), `Kolumna ${idx + 1}`, 80) };
        }
        if (c && typeof c === 'object' && typeof (c as Record<string, unknown>).key === 'string') {
          const rec = c as Record<string, unknown>;
          const key = asString(rec.key, '', 40);
          return key ? { key, label: asString(rec.label, key, 80) } : null;
        }
        return null;
      })
      .filter((c): c is { key: string; label: string } => Boolean(c));

    const rows = obj.rows
      .slice(0, 100)
      .map((r): Record<string, string | number> | null => {
        if (Array.isArray(r)) {
          const clean: Record<string, string | number> = {};
          columns.forEach((col, idx) => {
            const v = r[idx];
            clean[col.key] =
              typeof v === 'number' && Number.isFinite(v) ? v : asString(v, '—', 240);
          });
          return clean;
        }
        if (r && typeof r === 'object') {
          const rec = r as Record<string, unknown>;
          const clean: Record<string, string | number> = {};
          for (const col of columns) {
            const v = rec[col.key];
            clean[col.key] =
              typeof v === 'number' && Number.isFinite(v) ? v : asString(v, '—', 240);
          }
          return clean;
        }
        return null;
      })
      .filter((r): r is Record<string, string | number> => Boolean(r));

    return columns.length > 0 && rows.length > 0 ? { type: 'table', title, columns, rows } : null;
  }

  if (type === 'code' && typeof obj.code === 'string') {
    return {
      type: 'code',
      title,
      language: asString(obj.language, 'text', 32),
      filename: typeof obj.filename === 'string' ? obj.filename.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80) : undefined,
      code: obj.code,
    };
  }

  if (type === 'tabs' && Array.isArray(obj.tabs)) {
    const tabs = obj.tabs
      .slice(0, 8)
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
      .map((t, idx) => ({
        id: asString(t.id, `tab-${idx}`, 40),
        label: asString(t.label, `Zakładka ${idx + 1}`, 60),
        content: asString(t.content, '', 20000),
      }));
    return tabs.length > 0 ? { type: 'tabs', title, tabs } : null;
  }

  if (type === 'pdf_project') {
    const docTitle = asString(obj.title, 'Projekt Bastilla_OS · Statek 2809', 180).trim();
    if (!docTitle) return null;

    const rawFilename = typeof obj.filename === 'string' ? obj.filename.trim() : '';
    const slugSource = (rawFilename || docTitle)
      .replace(/\.pdf$/i, '')
      .replace(/\.\.+/g, ' ')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[łŁ]/g, 'l')
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^[._-]+|[._-]+$/g, '')
      .slice(0, 72);
    const filename = `${slugSource || 'bastilla-os-projekt'}.pdf`;

    const metrics = Array.isArray(obj.metrics)
      ? obj.metrics
          .slice(0, 64)
          .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
          .map((m) => ({
            label: asString(m.label, 'Parametr', 120),
            value: asString(m.value, '—', 80),
            note: typeof m.note === 'string' ? m.note.slice(0, 120) : undefined,
          }))
      : undefined;

    const sections = Array.isArray(obj.sections)
      ? obj.sections
          .slice(0, 250)
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
          .map((s, idx) => ({
            heading: asString(s.heading ?? s.title, `Sekcja ${idx + 1}`, 240),
            body:
              typeof s.body === 'string' && s.body.trim()
                ? s.body.slice(0, 100_000)
                : typeof s.content === 'string' && s.content.trim()
                  ? s.content.slice(0, 100_000)
                  : undefined,
            bullets: Array.isArray(s.bullets)
              ? s.bullets
                  .slice(0, 200)
                  .map((b) => asString(b, '', 4000).trim())
                  .filter(Boolean)
              : undefined,
            pageBreakBefore: Boolean(s.pageBreakBefore) || undefined,
          }))
          .filter((s) => Boolean(s.heading && (s.body || (s.bullets && s.bullets.length > 0))))
      : [];

    const tables = Array.isArray(obj.tables)
      ? obj.tables
          .slice(0, 60)
          .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object' && Array.isArray(t.columns) && Array.isArray(t.rows)))
          .map((t) => {
            const cols = (t.columns as unknown[]).slice(0, 10).map((c, idx) => asString(c, `Kolumna ${idx + 1}`, 80));
            const rows = (t.rows as unknown[])
              .slice(0, 1000)
              .filter((r): r is unknown[] => Array.isArray(r))
              .map((r) => cols.map((_, cIdx) => asString(r[cIdx], '—', 4000)));
            return {
              title: typeof t.title === 'string' ? t.title.slice(0, 180) : undefined,
              columns: cols,
              rows,
            };
          })
          .filter((t) => t.columns.length > 0 && t.rows.length > 0)
      : undefined;

    let checklist: PdfProjectWidgetData['checklist'];
    if (obj.checklist && typeof obj.checklist === 'object' && !Array.isArray(obj.checklist)) {
      const ck = obj.checklist as Record<string, unknown>;
      if (Array.isArray(ck.items)) {
        const items = ck.items
          .slice(0, 300)
          .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === 'object'))
          .map((it, idx) => ({
            label: asString(it.label, `Etap ${idx + 1}`, 300),
            detail: typeof it.detail === 'string' ? it.detail.slice(0, 2000) : undefined,
            done: Boolean(it.done),
          }));
        if (items.length > 0) {
          checklist = {
            title: typeof ck.title === 'string' ? ck.title.slice(0, 180) : undefined,
            items,
          };
        }
      }
    }

    const codeBlocks = Array.isArray(obj.codeBlocks)
      ? obj.codeBlocks
          .slice(0, 60)
          .filter((cb): cb is Record<string, unknown> => Boolean(cb && typeof cb === 'object' && typeof cb.code === 'string' && cb.code.trim()))
          .map((cb) => ({
            title: typeof cb.title === 'string' ? cb.title.slice(0, 180) : undefined,
            language: typeof cb.language === 'string' ? cb.language.slice(0, 32) : undefined,
            code: asString(cb.code, '', 100_000),
          }))
      : undefined;

    const tags = Array.isArray(obj.tags)
      ? obj.tags
          .slice(0, 16)
          .map((t) => asString(t, '', 48).trim())
          .filter(Boolean)
      : undefined;

    const markdownContent =
      typeof obj.markdownContent === 'string' && obj.markdownContent.trim()
        ? obj.markdownContent.slice(0, 250_000)
        : undefined;

    const pageCountRaw = Number(obj.pageCount);
    const pageCount =
      Number.isFinite(pageCountRaw) && pageCountRaw >= 1 && pageCountRaw <= 5000
        ? Math.floor(pageCountRaw)
        : undefined;

    const finalSections =
      sections.length > 0 || markdownContent
        ? sections
        : [
            {
              heading: '1. Opis projektu',
              body: asString(obj.summary, 'Dokument projektowy wygenerowany przez Bastilla_OS Orbital Core.', 20_000),
            },
          ];

    return {
      type: 'pdf_project',
      title: docTitle,
      subtitle: typeof obj.subtitle === 'string' ? obj.subtitle.slice(0, 240) : undefined,
      filename,
      author: typeof obj.author === 'string' ? obj.author.slice(0, 120) : 'Bastilla_OS Orbital Core · Statek 2809',
      category: typeof obj.category === 'string' ? obj.category.slice(0, 60) : 'Dokument Projektowy',
      version: typeof obj.version === 'string' ? obj.version.slice(0, 24) : 'v1.0',
      timestamp: typeof obj.timestamp === 'string' ? obj.timestamp.slice(0, 60) : undefined,
      summary: typeof obj.summary === 'string' ? obj.summary.slice(0, 20_000) : undefined,
      tags: tags && tags.length > 0 ? tags : undefined,
      pageCount,
      pageBreakPerSection: Boolean(obj.pageBreakPerSection) || undefined,
      markdownContent,
      metrics: metrics && metrics.length > 0 ? metrics : undefined,
      sections: finalSections,
      tables: tables && tables.length > 0 ? tables : undefined,
      checklist,
      codeBlocks: codeBlocks && codeBlocks.length > 0 ? codeBlocks : undefined,
    };
  }

  return null;
}

export function evaluateSimulatorOutput(
  widget: SimulatorWidgetData,
  output: SimulatorOutputSpec,
  values: Record<string, number>
): number {
  const sliderIds = widget.sliders.map((s) => s.id);
  const primary = values[sliderIds[0]] ?? widget.sliders[0]?.defaultValue ?? 0;
  const secondary = sliderIds[1] ? (values[sliderIds[1]] ?? widget.sliders[1]?.defaultValue ?? 1) : 1;
  const sumAll = sliderIds.reduce((acc, id) => acc + (values[id] ?? 0), 0);

  if (output.mode === 'constant') {
    return Number((output.multiplier + (output.offset ?? 0)).toFixed(2));
  }
  if (output.mode === 'segments' || widget.formula === 'spherical_ops') {
    if (output.mode === 'vram_saved') {
      const pct = Math.min(94, Math.max(12, 42 + Math.log10(Math.max(10, primary)) * 11 * output.multiplier));
      return Number(pct.toFixed(1));
    }
    const speedup = Math.max(1, primary * output.multiplier * (1 + Math.log10(Math.max(1, secondary)) * 0.08));
    return Number(speedup.toFixed(1));
  }
  if (output.mode === 'ratio' || widget.formula === 'speedup_ratio') {
    const ratio = secondary !== 0 ? (primary / secondary) * output.multiplier : primary * output.multiplier;
    return Number((ratio + (output.offset ?? 0)).toFixed(2));
  }
  if (widget.formula === 'power_budget') {
    const res = Math.max(0, primary * output.multiplier - secondary * 0.1 + (output.offset ?? 0));
    return Number(res.toFixed(2));
  }
  return Number((sumAll * output.multiplier + (output.offset ?? 0)).toFixed(2));
}

export interface ExtractedWidgetBlock {
  start: number;
  end: number;
  full: string;
  body: string;
  incomplete?: boolean;
}

/**
 * Extracts ```2809-ui ... ``` widget blocks using a JSON-string-aware balanced
 * scanner so literal ``` code fences inside JSON strings (e.g. pdf_project
 * markdownContent or codeBlocks) never terminate the widget prematurely.
 */
export function extract2809UiBlocks(content: string): ExtractedWidgetBlock[] {
  if (!content || !content.includes('```2809-ui')) return [];

  const blocks: ExtractedWidgetBlock[] = [];
  const openRe = /```2809-ui[ \t]*(?:\r?\n|[ \t]+(?=[{\[]))/g;
  let openMatch: RegExpExecArray | null;

  while ((openMatch = openRe.exec(content)) !== null) {
    const start = openMatch.index;
    const bodyStart = openMatch.index + openMatch[0].length;
    if (bodyStart >= content.length) break;

    let pos = bodyStart;
    while (
      pos < content.length &&
      (content[pos] === ' ' || content[pos] === '\t' || content[pos] === '\r' || content[pos] === '\n')
    ) {
      pos += 1;
    }

    let bodyEnd = -1;
    let closingEnd = -1;
    let incomplete = false;

    if (content[pos] === '{' || content[pos] === '[') {
      let depth = 0;
      let inString = false;
      let escaped = false;
      let jsonEnd = -1;

      for (let i = pos; i < content.length; i += 1) {
        const ch = content[i];
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }
        if (ch === '"') {
          inString = true;
        } else if (ch === '{' || ch === '[') {
          depth += 1;
        } else if (ch === '}' || ch === ']') {
          depth -= 1;
          if (depth === 0) {
            jsonEnd = i + 1;
            break;
          }
        }
      }

      if (jsonEnd !== -1) {
        let after = jsonEnd;
        while (
          after < content.length &&
          (content[after] === ' ' || content[after] === '\t' || content[after] === '\r' || content[after] === '\n')
        ) {
          after += 1;
        }
        if (content.startsWith('```', after)) {
          bodyEnd = jsonEnd;
          closingEnd = after + 3;
          while (closingEnd < content.length && (content[closingEnd] === ' ' || content[closingEnd] === '\t')) {
            closingEnd += 1;
          }
        }
      }
    }

    // Fallback for malformed/non-JSON bodies: require closing ``` on its own line
    if (closingEnd === -1) {
      const closeRe = /^[ \t]*```[ \t]*(?:\r?\n|$)/gm;
      closeRe.lastIndex = bodyStart;
      const closeMatch = closeRe.exec(content);
      // A malformed block must not consume the next valid widget's closing fence.
      const nextOpenRe = /^[ \t]*```2809-ui[ \t]*(?:\r?\n|[ \t]+(?=[{\[]))/gm;
      nextOpenRe.lastIndex = bodyStart;
      const nextOpen = nextOpenRe.exec(content);
      if (nextOpen && (!closeMatch || nextOpen.index < closeMatch.index)) {
        bodyEnd = nextOpen.index;
        closingEnd = nextOpen.index;
        incomplete = true;
      } else if (closeMatch) {
        bodyEnd = closeMatch.index;
        closingEnd = closeMatch.index + closeMatch[0].length;
        if (content[closingEnd - 1] === '\n') {
          closingEnd -= 1;
          if (closingEnd > bodyStart && content[closingEnd - 1] === '\r') {
            closingEnd -= 1;
          }
        }
      } else {
        break;
      }
    }

    blocks.push({
      start,
      end: closingEnd,
      full: content.slice(start, closingEnd),
      body: content.slice(bodyStart, bodyEnd),
      ...(incomplete ? { incomplete: true } : {}),
    });

    openRe.lastIndex = closingEnd;
  }

  return blocks;
}

export function replace2809UiBlocks(
  content: string,
  replacer: (full: string, body: string) => string
): string {
  const blocks = extract2809UiBlocks(content);
  if (blocks.length === 0) return content;

  const parts: string[] = [];
  let lastIndex = 0;
  for (const block of blocks) {
    if (block.start > lastIndex) {
      parts.push(content.slice(lastIndex, block.start));
    }
    parts.push(block.incomplete ? block.full : replacer(block.full, block.body));
    lastIndex = block.end;
  }
  if (lastIndex < content.length) {
    parts.push(content.slice(lastIndex));
  }
  return parts.join('');
}

export function parseInteractiveMessage(content: string): ParsedMessageSegment[] {
  const blocks = extract2809UiBlocks(content);
  if (blocks.length === 0) {
    return [{ kind: 'markdown', content }];
  }

  const segments: ParsedMessageSegment[] = [];
  let lastIndex = 0;

  for (const block of blocks) {
    if (block.start > lastIndex) {
      const md = content.slice(lastIndex, block.start).trim();
      if (md) segments.push({ kind: 'markdown', content: md });
    }

    const rawJson = block.body.trim();
    let parsedWidget: InteractiveWidgetData | null = null;
    try {
      const obj = safeJsonParse(rawJson);
      parsedWidget = block.incomplete ? null : validateInteractiveWidget(obj);
    } catch {
      parsedWidget = null;
    }

    if (parsedWidget) {
      segments.push({ kind: 'widget', widget: parsedWidget });
    } else {
      // Safe fallback: render malformed JSON as regular markdown code block
      segments.push({ kind: 'markdown', content: `\`\`\`json\n${rawJson}\n\`\`\`` });
    }

    lastIndex = block.end;
  }

  if (lastIndex < content.length) {
    const tail = content.slice(lastIndex).trim();
    if (tail) segments.push({ kind: 'markdown', content: tail });
  }

  return segments.length > 0 ? segments : [{ kind: 'markdown', content }];
}
