import os from 'node:os';
import {
  computeSymbolicCombinatorics,
  describeQuettaScale,
  getBuiltInAdapter,
  OuroborosEngine,
  queryDigitalPrinciplesReasoner,
  type BuiltInAdapterId,
  type EvaluationSphereReport,
  type OptimizationTrialReport,
  type OuroborosCycleResult,
  type PrinciplesReasoningResult,
  type TrialGateConfig,
} from '../src/core/ars360-self-optimization.ts';
import { bastillaMitekEngine } from './bastillaMitek.ts';

const LEDGER_MEMORY_KEY = 'ars360:selfopt:snapshot_v1';

export interface Ars360SelfOptTelemetrySnapshot {
  source: 'local_host_runtime';
  provenance: 'MEASURED';
  cpuCores: number;
  loadAvg1m: number;
  memUsedPct: number;
  processRssMb: number;
  nodeVersion: string;
  sampledAt: string;
}

export interface Ars360SelfOptStatus {
  engineVersion: 'ARS-360-SELF-OPT-MAX-1.0';
  layer1Mode: 'PRINCIPLES_ONLY';
  layer1ObservationsUsed: 0;
  sphere: EvaluationSphereReport;
  recentTrials: OptimizationTrialReport[];
  telemetryLayer2: Ars360SelfOptTelemetrySnapshot;
  pythonDownloadUrl: '/assets/aistudio/ARS-360-Self-Optimization-MAX.py';
  combinatorics100: ReturnType<typeof computeSymbolicCombinatorics>;
}

class Ars360SelfOptimizationService {
  private readonly engine = new OuroborosEngine();

  private collectTelemetry(): Ars360SelfOptTelemetrySnapshot {
    const total = os.totalmem();
    const free = os.freemem();
    const usedPct = total > 0 ? Number((((total - free) / total) * 100).toFixed(2)) : 0;
    return {
      source: 'local_host_runtime',
      provenance: 'MEASURED',
      cpuCores: os.cpus().length,
      loadAvg1m: Number((os.loadavg()[0] ?? 0).toFixed(2)),
      memUsedPct: usedPct,
      processRssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2)),
      nodeVersion: process.version,
      sampledAt: new Date().toISOString(),
    };
  }

  private persistSnapshot(): void {
    try {
      const report = this.engine.sphere.report();
      bastillaMitekEngine.setMemory(
        LEDGER_MEMORY_KEY,
        JSON.stringify({
          scopeName: report.scopeName,
          scopeVersion: report.scopeVersion,
          closed: report.closed,
          globalScore: report.globalScore,
          counts: report.counts,
          ledgerEntriesCount: report.ledgerEntriesCount,
          ledgerVerified: report.ledgerVerified,
          updatedAt: new Date().toISOString(),
        }),
        ['ars360', 'self-optimization', 'evidence-ledger']
      );
    } catch {
      // Persistence is best-effort so unit tests without writable DB stay resilient.
    }
  }

  getStatus(): Ars360SelfOptStatus {
    return {
      engineVersion: 'ARS-360-SELF-OPT-MAX-1.0',
      layer1Mode: 'PRINCIPLES_ONLY',
      layer1ObservationsUsed: 0,
      sphere: this.engine.sphere.report(),
      recentTrials: [...this.engine.recentTrials],
      telemetryLayer2: this.collectTelemetry(),
      pythonDownloadUrl: '/assets/aistudio/ARS-360-Self-Optimization-MAX.py',
      combinatorics100: computeSymbolicCombinatorics(100),
    };
  }

  runBenchmark(
    adapterId: BuiltInAdapterId = 'relational_join_0d',
    config: TrialGateConfig = {},
    autoExpandHorizon?: string
  ): OuroborosCycleResult {
    const adapter = getBuiltInAdapter(adapterId);
    const result = this.engine.runCycle(adapter, config, autoExpandHorizon);
    this.persistSnapshot();
    return result;
  }

  runAllAdapters(config: TrialGateConfig = {}): OuroborosCycleResult[] {
    const ids: BuiltInAdapterId[] = [
      'relational_join_0d',
      'deterministic_lru_cache',
      'symbolic_descriptor_adaptive',
      'adaptive_batch_pipeline',
    ];
    const results = ids.map((id) => this.engine.runCycle(getBuiltInAdapter(id), config));
    this.persistSnapshot();
    return results;
  }

  expandScope(horizonLabel: string): EvaluationSphereReport {
    this.engine.expandHorizon(horizonLabel);
    this.persistSnapshot();
    return this.engine.sphere.report();
  }

  rollbackScope(reason = 'Operator rollback'): EvaluationSphereReport {
    this.engine.sphere.rollbackScope(reason);
    this.persistSnapshot();
    return this.engine.sphere.report();
  }

  queryReasoner(facts: string[]): PrinciplesReasoningResult {
    return queryDigitalPrinciplesReasoner(facts);
  }
}

export const ars360SelfOptService = new Ars360SelfOptimizationService();

export function tryArs360SelfOptCommand(trimmed: string): string | null {
  const lower = trimmed.toLowerCase();
  const isStatus =
    /^\/?(?:ars[\s-]*360\s+(?:opt|selfopt|samooptymalizacja|ouroboros)(?:\s+status)?|samooptymalizacja(?:\s+status)?)$/i.test(
      trimmed
    );
  const isBenchmarkAll =
    /^\/?(?:ars[\s-]*360\s+(?:opt|selfopt|ouroboros)\s+(?:all|benchmark|bench|test)|samooptymalizacja\s+(?:test|benchmark|uruchom))$/i.test(
      trimmed
    );
  const isExpand = /^\/?(?:ars[\s-]*360\s+(?:opt|selfopt|ouroboros)\s+expand(?:\s+(.+))?)$/i.exec(trimmed);
  const isRollback = /^\/?(?:ars[\s-]*360\s+(?:opt|selfopt|ouroboros)\s+rollback)$/i.test(trimmed);
  const isReason = /^\/?(?:ars[\s-]*360\s+(?:opt|selfopt)\s+reason(?:\s+(.+))?)$/i.exec(trimmed);
  const isScale = /^\/?(?:ars[\s-]*360\s+(?:opt|selfopt)\s+scale\s+(\d+))$/i.exec(trimmed);

  if (!isStatus && !isBenchmarkAll && !isExpand && !isRollback && !isReason && !isScale) {
    return null;
  }

  if (isScale) {
    const n = Math.min(1000, Math.max(0, Number(isScale[1])));
    const desc = describeQuettaScale(n);
    return [
      `### ARS-360 MAX · Skala Quettabajtowa U(${n}) = ${desc.decimalFormula}`,
      `- **Następnik (ekspansja otwarta):** U(${desc.successorIndex}) = 10^${3 * desc.successorIndex} B`,
      `- **Oficjalny prefiks BIPM:** ${desc.bipmOfficial ? `TAK (${desc.decimalPrefix} / ${desc.decimalSymbol})` : 'NIE (poza Quetta 10^30 B — zakres otwarty)'}`,
      `- **Wariant binarny IEC:** ${desc.binaryFormula} (${desc.binarySymbol})`,
      `- **Uwaga:** ${desc.note}`,
    ].join('\n');
  }

  if (isReason) {
    const rawFacts = (isReason[1] ?? 'equality_join nested_scan repeated_queries deterministic_function')
      .split(/[\s,]+/)
      .filter(Boolean);
    const res = ars360SelfOptService.queryReasoner(rawFacts);
    const hypLines = res.hypotheses
      .map(
        (h) =>
          `- **${h.hypothesisId}** (\`${h.sourceRule}\`): ${h.title} · zysk: ${h.expectedGain} · ryzyko Antysfery: ${h.counterexampleRisk}`
      )
      .join('\n');
    return [
      `### ARS-360 MAX · Warstwa 1 Digital Reasoner (\`${res.mode}\`, obserwacje = \`${res.observationsUsed}\`)`,
      `- **Fakty wejściowe:** \`${res.inputFacts.join(', ') || '(brak)'}\``,
      `- **Odpalone reguły:** \`${res.rulesFired}\` · **Pochodzenie:** \`${res.provenance}\``,
      hypLines || '- Brak nowych hipotez optymalizacyjnych dla podanych faktów.',
      `- *${res.note}*`,
    ].join('\n');
  }

  if (isExpand) {
    try {
      const label = (isExpand[1] || 'Nowy horyzont operacyjny i telemetria').trim();
      const rep = ars360SelfOptService.expandScope(label);
      return [
        `### ARS-360 MAX · Ekspansja Zakresu -> v${rep.scopeVersion} (\`${rep.scopeName}\`)`,
        `- **Status zamknięcia:** ${rep.closed ? 'ZAMKNIĘTY (100%)' : 'OTWARTY (nowe kryteria do weryfikacji)'}`,
        `- **Wynik globalny:** \`${rep.globalScore?.exact ?? 'brak'}\` (${rep.globalScore?.percent ?? 0}%)`,
        `- **Liczba wpisów SHA-chain:** \`${rep.ledgerEntriesCount}\` (zweryfikowany: \`${rep.ledgerVerified}\`)`,
      ].join('\n');
    } catch (err) {
      return `### ARS-360 MAX · Ekspansja zablokowana (Fail-Closed)\n- ${err instanceof Error ? err.message : String(err)}\n- Uruchom najpierw \`ars360 opt benchmark\`, aby zamknąć 100% kryteriów bieżącego zakresu.`;
    }
  }

  if (isRollback) {
    try {
      const rep = ars360SelfOptService.rollbackScope('Polecenie operatora z kanału chan_gpt_oss');
      return `### ARS-360 MAX · Rollback Zakresu wykonany\n- Przywrócono **v${rep.scopeVersion}** (\`${rep.scopeName}\`), wynik globalny: \`${rep.globalScore?.exact ?? 'n/a'}\` (${rep.globalScore?.percent ?? 0}%).`;
    } catch (err) {
      return `### ARS-360 MAX · Brak starszego snapshotu zakresu\n- ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  if (isBenchmarkAll) {
    const runs = ars360SelfOptService.runAllAdapters({ trials: 5, workloadSize: 900, minImprovementPct: 10 });
    const status = ars360SelfOptService.getStatus();
    const rows = runs.map((r) => [
      r.trialLayer2.adapterId,
      `${r.trialLayer2.baselineMedianMs} ms -> ${r.trialLayer2.candidateMedianMs} ms`,
      `${r.trialLayer2.speedup}× (+${r.trialLayer2.improvementPct}%)`,
      r.trialLayer2.rollbackReady ? 'VERIFIED' : 'FAIL',
      `${r.action} (${r.trialLayer2.generalizationClass})`,
    ]);
    const uiWidget = JSON.stringify(
      {
        type: 'table',
        title: 'ARS-360 Self-Optimization MAX — Pomiar 4 Adapterów (MEASURED)',
        columns: ['Adapter', 'Mediana (Przed -> Po)', 'Przyspieszenie', 'Rollback Probe', 'Decyzja'],
        rows,
      },
      null,
      2
    );
    return [
      `### ARS-360 Self-Optimization MAX · Pętla Ouroboros zakończona`,
      `- **Zakres:** v${status.sphere.scopeVersion} (\`${status.sphere.scopeName}\`) · **Zamknięty:** \`${status.sphere.closed}\` · **Globalnie:** \`${status.sphere.globalScore?.exact ?? 'n/a'}\` (${status.sphere.globalScore?.percent ?? 0}%)`,
      `- **Warstwa 1 (PRINCIPLES_ONLY):** \`observationsUsed = 0\` · **Ledger:** \`${status.sphere.ledgerEntriesCount}\` wpisów (integralność: \`${status.sphere.ledgerVerified}\`)`,
      `- **Pobierz samodzielny silnik Python MAX:** \`${status.pythonDownloadUrl}\``,
      '',
      '```2809-ui',
      uiWidget,
      '```',
      '',
      'Polecenia: `ars360 opt status`, `ars360 opt benchmark`, `ars360 opt expand <nazwa>`, `ars360 opt rollback`, `ars360 opt reason <fakty>`, `ars360 opt scale 11`.',
    ].join('\n');
  }

  // Default: status
  const status = ars360SelfOptService.getStatus();
  const tri = status.sphere.triangle;
  const anti = status.sphere.antitriangle;
  return [
    `### ARS-360 Self-Optimization MAX · Status Silnika (${lower.includes('ouroboros') ? 'Ouroboros' : 'Dual Triangle'})`,
    `- **Zakres:** v${status.sphere.scopeVersion} · \`${status.sphere.scopeName}\` · **Zamknięty:** \`${status.sphere.closed}\``,
    `- **Trójkąt T=(C,P,K):** C=\`${tri.capabilities?.exact ?? 'null'}\` (${tri.capabilities?.percent ?? '—'}%), P=\`${tri.performance?.exact ?? 'null'}\` (${tri.performance?.percent ?? '—'}%), K=\`${tri.correctness?.exact ?? 'null'}\` (${tri.correctness?.percent ?? '—'}%)`,
    `- **Antytrójkąt A=(1-C,1-P,1-K):** C=\`${anti.capabilities?.exact ?? 'null'}\`, P=\`${anti.performance?.exact ?? 'null'}\`, K=\`${anti.correctness?.exact ?? 'null'}\``,
    `- **Liczniki 4-wartościowe:** PASS=${status.sphere.counts.PASS}, FAIL=${status.sphere.counts.FAIL}, UNKNOWN=${status.sphere.counts.UNKNOWN}, CONFLICT=${status.sphere.counts.CONFLICT}`,
    `- **Kombinatoryka 0D (100 narzędzi):** \`${status.combinatorics100.unorderedPairs}\` par · \`${status.combinatorics100.nonemptySubsetsCompact}\` niepustych podzbiorów`,
    `- **Telemetria hosta (Warstwa 2 · MEASURED):** CPU=${status.telemetryLayer2.cpuCores} rdzeni · RAM=${status.telemetryLayer2.memUsedPct}% · RSS=${status.telemetryLayer2.processRssMb} MB`,
    `- **Uruchom pełny test 4 adapterów:** wpisz \`ars360 opt benchmark\``,
  ].join('\n');
}
