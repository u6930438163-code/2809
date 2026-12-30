import { Cpu, Play } from 'lucide-react';
import type { Ars360Report } from '../lib/types';
import { StatusBadge } from './StatusBadge';

interface Ars360PanelProps {
  report: Ars360Report | null;
  running: boolean;
  onRunArs360: () => void;
}

export function Ars360Panel({ report, running, onRunArs360 }: Ars360PanelProps) {
  return (
    <div className="space-y-6">
      <section className="bg-[#121824] border border-slate-800 rounded-lg p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              ARS-360 · Silnik Kobayashi Maru V4
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              8-etapowa diagnostyka przyczynowa, analiza barier, plan naprawczy DP i detekcja cykli Ouroboros
            </p>
          </div>
          <button
            type="button"
            onClick={onRunArs360}
            disabled={running}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-sky-600 hover:bg-sky-500 text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {running ? 'Analizowanie...' : 'Uruchom analizę ARS-360'}
          </button>
        </div>

        {!report ? (
          <div className="py-8 text-sm text-slate-400">
            Kliknij „Uruchom analizę ARS-360”, aby wykonać pomiary przed/po i obliczyć minimalny graf naprawczy.
          </div>
        ) : (
          <div className="mt-6 space-y-6">
            {/* Before / After Measurements */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-md bg-[#0B0F17] border border-slate-800">
                <div className="text-xs font-mono text-slate-400">Pomiar RAM (Przed / Po)</div>
                <div className="mt-1.5 text-base font-mono text-slate-100 tabular-nums">
                  {report.beforeMetrics.ramUsedMb} MB → {report.afterMetrics.ramUsedMb} MB
                </div>
                <div className="mt-1 text-xs text-slate-400">
                  Całość: {report.beforeMetrics.ramTotalMb} MB ({report.afterMetrics.measurementMethod})
                </div>
              </div>

              <div className="p-4 rounded-md bg-[#0B0F17] border border-slate-800">
                <div className="text-xs font-mono text-slate-400">Ouroboros Cycle Check</div>
                <div className="mt-1.5 flex items-center gap-2">
                  <span className="text-base font-mono text-slate-100">
                    {report.ouroboros.stable ? 'BRAK CYKLI' : 'WYKRYTO CYKLE'}
                  </span>
                  <StatusBadge status={report.ouroboros.stable ? 'PASS' : 'FAIL'} />
                </div>
                <div className="mt-1 text-xs text-slate-400">
                  Minimalny koszt DP: {report.dynamicProgramming.totalMinCost} jednostek
                </div>
              </div>

              <div className="p-4 rounded-md bg-[#0B0F17] border border-slate-800">
                <div className="text-xs font-mono text-slate-400">EvaluationSphere Verdict</div>
                <div className="mt-1.5 flex items-center gap-2">
                  <StatusBadge status={report.evaluationSphere.verdict} />
                </div>
                <div className="mt-1 text-xs text-slate-400">
                  Rollback automatyczny: {report.evaluationSphere.rollbackExecuted ? 'TAK' : 'NIE'}
                </div>
              </div>
            </div>

            {/* 8 Stages Breakdown */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="p-4 rounded-md bg-[#0B0F17] border border-slate-800 space-y-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
                  <Cpu className="w-4 h-4 text-sky-400" />
                  1. Step Zero Elimination & 2. Sphere / Antisphere
                </div>
                <div className="text-xs font-mono text-slate-400">
                  Kandydaci: {report.stepZeroElimination.totalCandidates} · Odrzucono (zero-impact):{' '}
                  {report.stepZeroElimination.prunedCount} ({report.stepZeroElimination.prunedIds.join(', ') || 'brak'})
                </div>
                <div className="pt-2 space-y-1 text-xs text-emerald-300 font-mono">
                  {report.sphereAntisphere.nominalInvariants.map((inv) => (
                    <div key={inv}>[NOMINAL] {inv}</div>
                  ))}
                </div>
                <div className="pt-2 space-y-1 text-xs text-amber-300 font-mono">
                  {report.sphereAntisphere.antisphereFaults.map((f) => (
                    <div key={f.id}>
                      [{f.severity.toUpperCase()}] {f.component}: {f.description}
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-4 rounded-md bg-[#0B0F17] border border-slate-800 space-y-3">
                <div className="text-sm font-semibold text-slate-200">
                  3. Exact Antichain & 4. Shared-Barrier Hypergraph
                </div>
                <div className="text-xs font-mono text-slate-300">
                  Pierwotne przyczyny (Exact Antichain):{' '}
                  <span className="text-sky-300">
                    {report.exactAntichain.minimalRootCauses.join(', ') || 'brak'}
                  </span>
                </div>
                <div className="space-y-1.5 text-xs font-mono">
                  {report.sharedBarrierHypergraph.map((edge) => (
                    <div key={edge.barrier} className="p-2 rounded bg-[#121824] border border-slate-800">
                      <span className="text-amber-300">{edge.barrier}</span> →{' '}
                      <span className="text-slate-300">{edge.nodeIds.join(', ')}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* 5. Implicit Repair DAG & 6. Dynamic Programming */}
            <div className="p-4 rounded-md bg-[#0B0F17] border border-slate-800 space-y-3">
              <div className="text-sm font-semibold text-slate-200">
                5. Implicit Repair DAG · 6. Dynamic Programming · 8. EvaluationSphere
              </div>
              <p className="text-xs text-slate-400">{report.evaluationSphere.notes}</p>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs font-mono">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2 pr-4">Krok DAG</th>
                      <th className="py-2 pr-4">Zależności</th>
                      <th className="py-2 pr-4 text-right">Koszt</th>
                      <th className="py-2">Plan Rollbacku</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {report.implicitRepairDag.map((step) => {
                      const selected = report.dynamicProgramming.selectedStepIds.includes(step.id);
                      return (
                        <tr key={step.id} className={selected ? 'bg-sky-950/20' : ''}>
                          <td className="py-2.5 pr-4 text-slate-200">
                            {selected ? '[DP] ' : ''}
                            {step.action}
                          </td>
                          <td className="py-2.5 pr-4 text-slate-400">
                            {step.dependsOnSteps.join(', ') || 'root'}
                          </td>
                          <td className="py-2.5 pr-4 text-right text-slate-200 tabular-nums">
                            {step.cost}
                          </td>
                          <td className="py-2.5 text-slate-400">{step.rollbackAction}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
