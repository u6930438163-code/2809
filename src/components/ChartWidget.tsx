import React, { useState } from 'react';
import { BarChart3 } from 'lucide-react';
import type { ChartWidgetData } from '../utils/interactive-block-parser';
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

export default ChartWidget;
