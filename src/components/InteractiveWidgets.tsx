import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Check,
  CheckSquare,
  Code2,
  Copy,
  Download,
  Gauge,
  Layers,
  Search,
  Send,
  Sliders,
  Square,
  Table as TableIcon,
  Zap,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  evaluateSimulatorOutput,
  sanitizeMarkdownUrl,
  type ActionsWidgetData,
  type ChartWidgetData,
  type ChecklistWidgetData,
  type CodeWidgetData,
  type InteractiveWidgetData,
  type MetricsWidgetData,
  type SimulatorWidgetData,
  type TableWidgetData,
  type TabsWidgetData,
  type WidgetTone,
} from '../utils/interactiveBlockParser';

const TONE_TEXT: Record<WidgetTone, string> = {
  cyan: 'text-cyan-300',
  emerald: 'text-emerald-400',
  amber: 'text-amber-300',
  rose: 'text-rose-400',
  slate: 'text-slate-200',
};

const TONE_BAR: Record<WidgetTone, string> = {
  cyan: 'bg-cyan-400',
  emerald: 'bg-emerald-400',
  amber: 'bg-amber-400',
  rose: 'bg-rose-400',
  slate: 'bg-slate-400',
};

interface WidgetRenderProps {
  widget: InteractiveWidgetData;
  onTriggerPrompt?: (prompt: string) => void;
  disabled?: boolean;
}

const MetricsWidget: React.FC<{ data: MetricsWidgetData }> = ({ data }) => (
  <div className="border border-slate-800 bg-[#07090e] p-3.5 sm:p-4 space-y-3 my-2">
    {data.title && (
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
        <span className="font-display text-xs sm:text-sm font-semibold text-slate-100">{data.title}</span>
        <span className="text-[11px] font-mono text-slate-400">Telemetria SI</span>
      </div>
    )}
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
      {data.items.map((item, idx) => (
        <div key={`${item.label}-${idx}`} className="border border-slate-800/80 bg-[#0d1118] p-3 space-y-1.5">
          <div className="text-[11px] text-slate-400 truncate" title={item.label}>
            {item.label}
          </div>
          <div className="flex items-baseline gap-1 font-mono tabular-nums">
            <span className={`text-xl font-bold ${TONE_TEXT[item.tone]}`}>{item.value}</span>
            {item.unit && <span className="text-xs text-slate-400">{item.unit}</span>}
          </div>
          {item.delta && <div className="text-[11px] font-mono text-slate-400">{item.delta}</div>}
          {item.progressPct !== undefined && (
            <div className="h-1.5 w-full bg-slate-800/90 overflow-hidden">
              <div
                className={`h-full ${TONE_BAR[item.tone]} transition-transform duration-200 origin-left`}
                style={{ width: `${item.progressPct}%` }}
              />
            </div>
          )}
        </div>
      ))}
    </div>
  </div>
);

const ChartWidget: React.FC<{ data: ChartWidgetData }> = ({ data }) => {
  const [hiddenKeys, setHiddenKeys] = useState<Record<string, boolean>>({});
  const [activeChartType, setActiveChartType] = useState<'bar' | 'line' | 'area'>(data.chartType);

  const toggleSeries = (key: string) => {
    setHiddenKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const visibleSeries = data.series.filter((s) => !hiddenKeys[s.key]);

  return (
    <div className="border border-slate-800 bg-[#07090e] p-3.5 sm:p-4 space-y-3 my-2">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
        <div className="flex items-center gap-2 min-w-0">
          <BarChart3 className="w-4 h-4 text-cyan-400 shrink-0" />
          <span className="font-display text-xs sm:text-sm font-semibold text-slate-100 truncate">
            {data.title || 'Interaktywny wykres SI'}
          </span>
        </div>
        <div className="flex items-center gap-1 bg-[#0d1118] border border-slate-800 p-0.5 text-[11px] font-mono">
          {(['bar', 'line', 'area'] as const).map((ct) => (
            <button
              key={ct}
              type="button"
              onClick={() => setActiveChartType(ct)}
              className={`px-2 py-1 cursor-pointer transition-colors whitespace-nowrap ${
                activeChartType === ct ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {ct === 'bar' ? 'Słupki' : ct === 'line' ? 'Linia' : 'Obszar'}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {data.series.map((s) => {
          const isHidden = Boolean(hiddenKeys[s.key]);
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => toggleSeries(s.key)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono border cursor-pointer transition-opacity whitespace-nowrap ${
                isHidden
                  ? 'border-slate-800 text-slate-500 opacity-50'
                  : 'border-slate-700 bg-[#0d1118] text-slate-200'
              }`}
            >
              <span className="inline-block w-2.5 h-2.5 shrink-0" style={{ backgroundColor: s.color }} />
              <span>{s.label}</span>
            </button>
          );
        })}
      </div>

      <div className="w-full h-56 sm:h-64">
        <ResponsiveContainer width="100%" height="100%">
          {activeChartType === 'line' ? (
            <LineChart data={data.data} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey={data.xKey} stroke="#94a3b8" tick={{ fontSize: 11 }} />
              <YAxis stroke="#94a3b8" tick={{ fontSize: 11 }} />
              <Tooltip
                contentStyle={{ backgroundColor: '#0d1118', borderColor: '#334155', fontSize: 12 }}
                labelStyle={{ color: '#e2e8f0' }}
              />
              {visibleSeries.map((s) => (
                <Line key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} strokeWidth={2} dot={{ r: 3 }} />
              ))}
            </LineChart>
          ) : activeChartType === 'area' ? (
            <AreaChart data={data.data} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey={data.xKey} stroke="#94a3b8" tick={{ fontSize: 11 }} />
              <YAxis stroke="#94a3b8" tick={{ fontSize: 11 }} />
              <Tooltip
                contentStyle={{ backgroundColor: '#0d1118', borderColor: '#334155', fontSize: 12 }}
                labelStyle={{ color: '#e2e8f0' }}
              />
              {visibleSeries.map((s) => (
                <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={s.color} fill={s.color} fillOpacity={0.18} />
              ))}
            </AreaChart>
          ) : (
            <BarChart data={data.data} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey={data.xKey} stroke="#94a3b8" tick={{ fontSize: 11 }} />
              <YAxis stroke="#94a3b8" tick={{ fontSize: 11 }} />
              <Tooltip
                contentStyle={{ backgroundColor: '#0d1118', borderColor: '#334155', fontSize: 12 }}
                labelStyle={{ color: '#e2e8f0' }}
              />
              {visibleSeries.map((s) => (
                <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} />
              ))}
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
};

const ChecklistWidget: React.FC<{
  data: ChecklistWidgetData;
  onTriggerPrompt?: (prompt: string) => void;
  disabled?: boolean;
}> = ({ data, onTriggerPrompt, disabled }) => {
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const item of data.items) init[item.id] = item.done;
    return init;
  });

  const doneCount = data.items.filter((i) => checkedMap[i.id]).length;
  const pct = Math.round((doneCount / Math.max(1, data.items.length)) * 100);

  const toggle = (id: string) => {
    setCheckedMap((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="border border-slate-800 bg-[#07090e] p-3.5 sm:p-4 space-y-3 my-2">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
        <span className="font-display text-xs sm:text-sm font-semibold text-slate-100">
          {data.title || 'Interaktywna lista kontrolna'}
        </span>
        <span className="text-xs font-mono text-cyan-300 tabular-nums">
          {doneCount} / {data.items.length} ({pct}%)
        </span>
      </div>

      <div className="h-1.5 w-full bg-slate-800 overflow-hidden">
        <div className="h-full bg-emerald-400 transition-all duration-200" style={{ width: `${pct}%` }} />
      </div>

      <div className="space-y-1.5">
        {data.items.map((item) => {
          const isDone = Boolean(checkedMap[item.id]);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => toggle(item.id)}
              aria-pressed={isDone}
              className={`w-full text-left flex items-start gap-2.5 p-2.5 border transition-colors cursor-pointer ${
                isDone
                  ? 'border-emerald-900/70 bg-emerald-950/20 text-slate-400'
                  : 'border-slate-800 bg-[#0d1118] text-slate-200 hover:border-slate-700'
              }`}
            >
              {isDone ? (
                <CheckSquare className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <Square className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <div className={`text-xs sm:text-sm font-medium ${isDone ? 'line-through text-slate-400' : 'text-slate-100'}`}>
                  {item.label}
                </div>
                {item.detail && <div className="text-[11px] font-mono text-slate-400 mt-0.5">{item.detail}</div>}
              </div>
            </button>
          );
        })}
      </div>

      {onTriggerPrompt && (
        <div className="pt-1 flex justify-end">
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              const summary = data.items
                .map((i) => `${checkedMap[i.id] ? '[x]' : '[ ]'} ${i.label}`)
                .join('; ');
              onTriggerPrompt(`Raport postępu listy „${data.title || 'Misja 2809'}” (${doneCount}/${data.items.length}): ${summary}`);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-cyan-800 text-cyan-300 hover:bg-cyan-950/40 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Wyślij postęp do 2809</span>
          </button>
        </div>
      )}
    </div>
  );
};

const ActionsWidget: React.FC<{
  data: ActionsWidgetData;
  onTriggerPrompt?: (prompt: string) => void;
  disabled?: boolean;
}> = ({ data, onTriggerPrompt, disabled }) => (
  <div className="border border-slate-800 bg-[#07090e] p-3.5 sm:p-4 space-y-2.5 my-2">
    {data.title && (
      <div className="flex items-center gap-2 text-xs font-display font-semibold text-slate-200">
        <Zap className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
        <span>{data.title}</span>
      </div>
    )}
    <div className="flex flex-wrap gap-2">
      {data.items.map((act, idx) => (
        <button
          key={`${act.label}-${idx}`}
          type="button"
          disabled={disabled || !onTriggerPrompt}
          onClick={() => onTriggerPrompt?.(act.prompt)}
          className={`px-3.5 py-2 text-xs font-mono transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
            act.tone === 'primary'
              ? 'bg-cyan-500 text-slate-950 font-semibold hover:bg-cyan-400'
              : 'border border-slate-700 bg-[#0d1118] text-slate-200 hover:border-cyan-500 hover:text-cyan-300'
          }`}
        >
          {act.label}
        </button>
      ))}
    </div>
  </div>
);

const SimulatorWidget: React.FC<{
  data: SimulatorWidgetData;
  onTriggerPrompt?: (prompt: string) => void;
  disabled?: boolean;
}> = ({ data, onTriggerPrompt, disabled }) => {
  const [values, setValues] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    for (const s of data.sliders) init[s.id] = s.defaultValue;
    return init;
  });

  const computedOutputs = useMemo(
    () =>
      data.outputs.map((out) => ({
        ...out,
        computed: evaluateSimulatorOutput(data, out, values),
      })),
    [data, values]
  );

  return (
    <div className="border border-slate-800 bg-[#07090e] p-3.5 sm:p-4 space-y-4 my-2">
      <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
        <div className="flex items-center gap-2 min-w-0">
          <Sliders className="w-4 h-4 text-cyan-400 shrink-0" />
          <span className="font-display text-xs sm:text-sm font-semibold text-slate-100 truncate">
            {data.title || 'Interaktywny symulator parametrów'}
          </span>
        </div>
        <span className="text-[11px] font-mono text-emerald-400 whitespace-nowrap">Przeliczanie na żywo</span>
      </div>

      <div className="space-y-3">
        {data.sliders.map((slider) => {
          const val = values[slider.id] ?? slider.defaultValue;
          return (
            <div key={slider.id} className="space-y-1">
              <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                <label htmlFor={`sim-${slider.id}`} className="text-slate-300">
                  {slider.label}
                </label>
                <span className="text-cyan-300 font-semibold">
                  {val.toLocaleString('pl-PL')} {slider.unit || ''}
                </span>
              </div>
              <input
                id={`sim-${slider.id}`}
                type="range"
                min={slider.min}
                max={slider.max}
                step={slider.step}
                value={val}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setValues((prev) => ({ ...prev, [slider.id]: next }));
                }}
                className="w-full accent-cyan-400 cursor-pointer h-2 bg-slate-800"
              />
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
        {computedOutputs.map((out, idx) => (
          <div key={`${out.label}-${idx}`} className="border border-slate-800 bg-[#0d1118] p-3">
            <div className="text-[11px] text-slate-400">{out.label}</div>
            <div className="text-lg font-mono font-bold text-cyan-300 tabular-nums mt-0.5">
              {out.computed.toLocaleString('pl-PL')}
              {out.unit && <span className="text-xs text-slate-400 ml-1">{out.unit}</span>}
            </div>
          </div>
        ))}
      </div>

      {onTriggerPrompt && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              const paramsStr = data.sliders
                .map((s) => `${s.label}=${values[s.id] ?? s.defaultValue}${s.unit ? ` ${s.unit}` : ''}`)
                .join(', ');
              onTriggerPrompt(`Przelicz szczegółowo w 2809 dla wybranych parametrów symulatora: ${paramsStr}`);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-cyan-800 text-cyan-300 hover:bg-cyan-950/40 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Gauge className="w-3.5 h-3.5" />
            <span>Przelicz z 2809 dla tych parametrów</span>
          </button>
        </div>
      )}
    </div>
  );
};

const TableWidget: React.FC<{ data: TableWidgetData }> = ({ data }) => {
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [copiedCsv, setCopiedCsv] = useState(false);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? data.rows.filter((row) =>
          data.columns.some((col) => String(row[col.key] ?? '').toLowerCase().includes(q))
        )
      : [...data.rows];

    if (!sortKey) return list;
    return list.sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (typeof av === 'number' && typeof bv === 'number') {
        return sortDir === 'asc' ? av - bv : bv - av;
      }
      const cmp = String(av ?? '').localeCompare(String(bv ?? ''), 'pl');
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [data.columns, data.rows, query, sortDir, sortKey]);

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const handleCopyCsv = async () => {
    const header = data.columns.map((c) => c.label).join(',');
    const lines = filteredRows.map((r) =>
      data.columns.map((c) => `"${String(r[c.key] ?? '').replace(/"/g, '""')}"`).join(',')
    );
    try {
      await navigator.clipboard.writeText([header, ...lines].join('\n'));
      setCopiedCsv(true);
      setTimeout(() => setCopiedCsv(false), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  return (
    <div className="border border-slate-800 bg-[#07090e] p-3.5 sm:p-4 space-y-3 my-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <TableIcon className="w-4 h-4 text-cyan-400 shrink-0" />
          <span className="font-display text-xs sm:text-sm font-semibold text-slate-100 truncate">
            {data.title || 'Interaktywna tabela danych'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtruj…"
              aria-label="Filtruj wiersze tabeli"
              className="bg-[#0d1118] border border-slate-700 focus:border-cyan-500 focus:outline-none pl-7 pr-2.5 py-1 text-xs font-mono text-slate-200 w-36 sm:w-44"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleCopyCsv()}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono border border-slate-700 bg-[#0d1118] text-slate-300 hover:border-cyan-500 cursor-pointer whitespace-nowrap"
          >
            {copiedCsv ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedCsv ? 'CSV OK' : 'CSV'}</span>
          </button>
        </div>
      </div>

      <div className="overflow-x-auto border border-slate-800">
        <table className="w-full text-left text-xs font-mono tabular-nums">
          <thead className="bg-[#0d1118] text-slate-300 border-b border-slate-800">
            <tr>
              {data.columns.map((col) => (
                <th key={col.key} className="px-3 py-2 font-medium whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => handleSort(col.key)}
                    className="inline-flex items-center gap-1 hover:text-cyan-300 cursor-pointer"
                  >
                    <span>{col.label}</span>
                    {sortKey === col.key ? (
                      sortDir === 'asc' ? (
                        <ArrowUp className="w-3 h-3 text-cyan-400" />
                      ) : (
                        <ArrowDown className="w-3 h-3 text-cyan-400" />
                      )
                    ) : (
                      <ArrowUpDown className="w-3 h-3 text-slate-500" />
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={data.columns.length} className="px-3 py-4 text-center text-slate-400">
                  Brak pasujących wierszy.
                </td>
              </tr>
            ) : (
              filteredRows.map((row, idx) => (
                <tr key={idx} className="hover:bg-[#0d1118]/70">
                  {data.columns.map((col) => (
                    <td key={col.key} className="px-3 py-2 text-slate-200 whitespace-nowrap">
                      {row[col.key]}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const CodeWidget: React.FC<{ data: CodeWidgetData }> = ({ data }) => {
  const [copied, setCopied] = useState(false);
  const lines = useMemo(() => data.code.split('\n'), [data.code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(data.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleDownload = () => {
    const blob = new Blob([data.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = data.filename || `snippet-2809.${data.language || 'txt'}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="border border-slate-800 bg-[#05070b] my-2 overflow-hidden">
      <div className="px-3 py-2 border-b border-slate-800 bg-[#0d1118] flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
        <div className="flex items-center gap-2 text-slate-200 min-w-0">
          <Code2 className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="truncate">{data.title || data.filename || data.language}</span>
          <span className="text-slate-500">· {lines.length} linii</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-700 text-slate-200 hover:border-cyan-500 cursor-pointer whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Skopiowano' : 'Kopiuj'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1 px-2.5 py-1 border border-slate-700 text-slate-200 hover:border-cyan-500 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Pobierz</span>
          </button>
        </div>
      </div>
      <div className="p-3 overflow-x-auto max-h-96 font-mono text-xs leading-relaxed text-slate-200">
        <pre className="m-0">
          <code>{data.code}</code>
        </pre>
      </div>
    </div>
  );
};

const TabsWidget: React.FC<{ data: TabsWidgetData }> = ({ data }) => {
  const [activeId, setActiveId] = useState(data.tabs[0]?.id || '');
  const activeTab = data.tabs.find((t) => t.id === activeId) || data.tabs[0];

  return (
    <div className="border border-slate-800 bg-[#07090e] my-2">
      <div className="px-3.5 pt-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
        {data.title && (
          <div className="flex items-center gap-2 pb-2">
            <Layers className="w-4 h-4 text-cyan-400 shrink-0" />
            <span className="font-display text-xs sm:text-sm font-semibold text-slate-100">{data.title}</span>
          </div>
        )}
        <div className="flex items-center gap-1 overflow-x-auto" role="tablist">
          {data.tabs.map((tab) => {
            const active = tab.id === activeTab?.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveId(tab.id)}
                className={`px-3 py-1.5 text-xs font-mono border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-cyan-400 text-cyan-300 font-semibold'
                    : 'border-transparent text-slate-400 hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>
      <div className="p-3.5 text-sm text-slate-200 leading-relaxed">
        {activeTab && (
          <ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={sanitizeMarkdownUrl}>
            {activeTab.content}
          </ReactMarkdown>
        )}
      </div>
    </div>
  );
};

export const InteractiveWidgetRenderer: React.FC<WidgetRenderProps> = React.memo(
  ({ widget, onTriggerPrompt, disabled }) => {
    switch (widget.type) {
      case 'metrics':
        return <MetricsWidget data={widget} />;
      case 'chart':
        return <ChartWidget data={widget} />;
      case 'checklist':
        return <ChecklistWidget data={widget} onTriggerPrompt={onTriggerPrompt} disabled={disabled} />;
      case 'actions':
        return <ActionsWidget data={widget} onTriggerPrompt={onTriggerPrompt} disabled={disabled} />;
      case 'simulator':
        return <SimulatorWidget data={widget} onTriggerPrompt={onTriggerPrompt} disabled={disabled} />;
      case 'table':
        return <TableWidget data={widget} />;
      case 'code':
        return <CodeWidget data={widget} />;
      case 'tabs':
        return <TabsWidget data={widget} />;
      default:
        return null;
    }
  }
);

InteractiveWidgetRenderer.displayName = 'InteractiveWidgetRenderer';

export interface LibraryCatalogItem {
  id: string;
  title: string;
  desc: string;
  prompt: string;
}

export const AI_INTERACTIVE_LIBRARY_CATALOG: LibraryCatalogItem[] = [
  {
    id: 'demo-all',
    title: 'Pełne demo Biblioteki SI (natychmiastowe)',
    desc: 'Wstawia na czat zestaw wszystkich 7 interaktywnych komponentów: KPI, wykres, suwaki, checklistę, tabelę, zakładki i akcje.',
    prompt: 'ui demo',
  },
  {
    id: 'chart',
    title: 'Interaktywny Wykres (Słupki / Linia / Obszar)',
    desc: 'Poproś 2809 o wykres porównawczy wydajności, baterii lub telemetrii z przełączaniem typów i serii.',
    prompt: 'Wygeneruj interaktywny wykres porównania wydajności i zużycia baterii iPhone przy renderingu 360° z Silnikiem Sferycznym 2809.',
  },
  {
    id: 'simulator',
    title: 'Symulator Suwakowy Parametrów',
    desc: 'Suwaki z przeliczaniem na żywo (60 FPS) oraz przyciskiem wysłania konfiguracji do 2809.',
    prompt: 'Stwórz interaktywny symulator suwakowy parametrów napędu i osłon Statku 2809.',
  },
  {
    id: 'checklist',
    title: 'Checklista Misji Subagenta 2809',
    desc: 'Klikalna lista kroków misji z paskiem postępu i raportowaniem wykonania przez VPN E2E.',
    prompt: 'Przygotuj interaktywną checklistę misji orbitalnej dla Subagenta 2809.',
  },
  {
    id: 'table',
    title: 'Tabela Sortowana z Filtrem i CSV',
    desc: 'Interaktywna tabela z wyszukiwarką, sortowaniem po kolumnach i eksportem CSV.',
    prompt: 'Pokaż interaktywną tabelę porównania kwantyzacji vLLM oraz modeli Gemini pod kątem opóźnienia i pamięci.',
  },
  {
    id: 'tabs',
    title: 'Zakładki Techniczne i Karta Kodu',
    desc: 'Organizacja długich opisów i kodu w klikalnych zakładkach z przyciskiem kopiowania i pobierania.',
    prompt: 'Opisz architekturę tunelu VPN E2E Statku 2809 w interaktywnych zakładkach (Szyfrowanie, Ochrona CVE, Kod).',
  },
];
