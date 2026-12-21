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

export type InteractiveWidgetData =
  | MetricsWidgetData
  | ChartWidgetData
  | ChecklistWidgetData
  | ActionsWidgetData
  | SimulatorWidgetData
  | TableWidgetData
  | CodeWidgetData
  | TabsWidgetData;

export type ParsedMessageSegment =
  | { kind: 'markdown'; content: string }
  | { kind: 'widget'; widget: InteractiveWidgetData };

const SAFE_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const DEFAULT_SERIES_COLORS = ['#06b6d4', '#10b981', '#f59e0b', '#38bdf8', '#f43f5e'];
const VALID_TONES = new Set<WidgetTone>(['cyan', 'emerald', 'amber', 'rose', 'slate']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function sanitizeMarkdownUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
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
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object' && typeof c.key === 'string'))
      .map((c) => ({
        key: asString(c.key, '', 40),
        label: asString(c.label, asString(c.key, '', 40), 80),
      }))
      .filter((c) => Boolean(c.key));

    const rows = obj.rows
      .slice(0, 100)
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object' && !Array.isArray(r)))
      .map((r) => {
        const clean: Record<string, string | number> = {};
        for (const col of columns) {
          const v = r[col.key];
          if (typeof v === 'number' && Number.isFinite(v)) {
            clean[col.key] = v;
          } else {
            clean[col.key] = asString(v, '—', 240);
          }
        }
        return clean;
      });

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

const FENCE_RE = /```2809-ui\s*\n([\s\S]*?)```/g;

export function parseInteractiveMessage(content: string): ParsedMessageSegment[] {
  if (!content.includes('```2809-ui')) {
    return [{ kind: 'markdown', content }];
  }

  const segments: ParsedMessageSegment[] = [];
  let lastIndex = 0;
  FENCE_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = FENCE_RE.exec(content)) !== null) {
    const start = match.index;
    const end = FENCE_RE.lastIndex;

    if (start > lastIndex) {
      const md = content.slice(lastIndex, start).trim();
      if (md) segments.push({ kind: 'markdown', content: md });
    }

    const rawJson = match[1].trim();
    let parsedWidget: InteractiveWidgetData | null = null;
    try {
      const obj = safeJsonParse(rawJson);
      parsedWidget = validateInteractiveWidget(obj);
    } catch {
      parsedWidget = null;
    }

    if (parsedWidget) {
      segments.push({ kind: 'widget', widget: parsedWidget });
    } else {
      // Safe fallback: render malformed JSON as regular markdown code block
      segments.push({ kind: 'markdown', content: `\`\`\`json\n${rawJson}\n\`\`\`` });
    }

    lastIndex = end;
  }

  if (lastIndex < content.length) {
    const tail = content.slice(lastIndex).trim();
    if (tail) segments.push({ kind: 'markdown', content: tail });
  }

  return segments.length > 0 ? segments : [{ kind: 'markdown', content }];
}
