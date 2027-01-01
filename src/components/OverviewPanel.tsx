import { Play, RefreshCw, ShieldAlert, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import type {
  AcceptanceReportItem,
  AcceptanceSuiteResult,
  InfrastructureProfile,
  Priorytet0Verification,
} from '../lib/types';
import { StatusBadge } from './StatusBadge';

interface OverviewPanelProps {
  verification: Priorytet0Verification | null;
  infra: InfrastructureProfile | null;
  acceptanceReport: AcceptanceReportItem[];
  acceptanceSuite: AcceptanceSuiteResult | null;
  loadingVerification: boolean;
  runningAcceptance: boolean;
  onRefreshVerification: () => void;
  onRunAcceptanceSuite: () => void;
}

export function OverviewPanel({
  verification,
  infra,
  acceptanceReport,
  acceptanceSuite,
  loadingVerification,
  runningAcceptance,
  onRefreshVerification,
  onRunAcceptanceSuite,
}: OverviewPanelProps) {
  const passCount = acceptanceReport.filter((r) => r.status === 'PASS').length;
  const blockedCount = acceptanceReport.filter((r) => r.status === 'BLOCKED').length;
  const failCount = acceptanceReport.filter((r) => r.status === 'FAIL').length;

  const missingSecrets = (verification?.secrets ?? []).filter((s) => !s.configured);

  return (
    <div className="space-y-8">
      {/* PRIORYTET 0 — Live Verification Gate */}
      <section aria-labelledby="priorytet0-heading" className="bg-[#121824] border border-slate-800 rounded-lg p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-800">
          <div>
            <h2 id="priorytet0-heading" className="text-lg font-semibold text-slate-100">
              Priorytet 0 — Bramka Weryfikacji API i Subagenta
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              Rzeczywista telemetria połączeń z backendu · brak symulowanych odpowiedzi
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshVerification}
            disabled={loadingVerification}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingVerification ? 'animate-spin' : ''}`} />
            {loadingVerification ? 'Weryfikowanie...' : 'Ponów test API'}
          </button>
        </div>

        {verification ? (
          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
            {[
              { label: 'API_CONNECTION_STATUS', value: verification.API_CONNECTION_STATUS, isBadge: true, wide: false },
              { label: 'AUTHENTICATION_STATUS', value: verification.AUTHENTICATION_STATUS, isBadge: true, wide: false },
              { label: 'AGENT_CONNECTION_STATUS', value: verification.AGENT_CONNECTION_STATUS, isBadge: true, wide: false },
              { label: 'EBON_HAWK_28_CONNECTION_STATUS', value: verification.EBON_HAWK_28_CONNECTION_STATUS, isBadge: true, wide: false },
              { label: 'ACTUAL_PROVIDER', value: verification.ACTUAL_PROVIDER, isBadge: false, wide: false },
              { label: 'ACTUAL_MODEL_ID', value: verification.ACTUAL_MODEL_ID, isBadge: false, wide: false },
              { label: 'REAL_RESPONSE_LATENCY', value: verification.REAL_RESPONSE_LATENCY, isBadge: false, wide: false },
              { label: 'EXECUTION_ENVIRONMENT', value: verification.EXECUTION_ENVIRONMENT, isBadge: false, wide: false },
              {
                label: `MCP_TOOLS_AVAILABLE (${verification.MCP_TOOLS_AVAILABLE.length})`,
                value: verification.MCP_TOOLS_AVAILABLE.join(', '),
                isBadge: false,
                wide: true,
              },
            ].map(({ label, value, isBadge, wide }) => (
              <div
                key={label}
                className={`flex flex-col justify-between gap-2 p-3.5 rounded-md bg-[#0B0F17] border border-slate-800/80 ${
                  wide ? 'md:col-span-2 xl:col-span-4' : ''
                }`}
              >
                <span className="text-xs font-mono text-slate-400">{label}</span>
                {isBadge ? (
                  <div>
                    <StatusBadge status={String(value)} />
                  </div>
                ) : (
                  <span className="text-xs font-mono text-slate-100 leading-relaxed break-words">
                    {value}
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="py-8 text-sm text-slate-400">Ładowanie weryfikacji backendu...</div>
        )}

        {missingSecrets.length > 0 && (
          <div className="mt-5 p-4 rounded-md bg-amber-950/20 border border-amber-900/60">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
              <div className="space-y-1.5">
                <p className="text-sm font-medium text-amber-200">
                  Wykryto brakujące poświadczenia w Google AI Studio Secrets ({missingSecrets.length})
                </p>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Czat z Bastillą Mitek działa wyłącznie na silniku GPT-OSS 20B
                  (openai/gpt-oss-20b przez vLLM lub @cf/openai/gpt-oss-20b przez Cloudflare Workers AI).
                  Poniższe opcjonalne poświadczenia dotyczą zewnętrznych integracji (np. zdalnego hosta ebon_hawk_28).
                </p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs font-mono text-amber-300">
                  {missingSecrets.map((s) => (
                    <span key={s.name}>{s.name}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* ETAP 1 — Real Infrastructure Profile */}
      <section aria-labelledby="infra-heading" className="bg-[#121824] border border-slate-800 rounded-lg p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h2 id="infra-heading" className="text-lg font-semibold text-slate-100">
              Etap 1 — Rzeczywista Klasyfikacja Infrastruktury
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              Aktywny węzeł: {infra?.hostname || '...'} · Typ: {infra?.environmentClass || '...'}
            </p>
          </div>
          {infra && <StatusBadge status={infra.environmentClass} />}
        </div>

        {infra ? (
          <div className="mt-5 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <tbody className="divide-y divide-slate-800/70 text-sm">
                {[
                  ['System operacyjny', `${infra.osName} (codename: ${infra.osCodename})`],
                  ['Jądro systemu', infra.kernel],
                  ['Mechanizm wirtualizacji', infra.virtualization],
                  ['CPU i architektura', `${infra.cpuCores} vCPU · ${infra.architecture} (${infra.cpuModel})`],
                  [
                    'Pamięć RAM (użycie / całość)',
                    `${infra.ramUsedMb} MB / ${infra.ramTotalMb} MB (${infra.ramFreeMb} MB wolne)`,
                  ],
                  ['GPU', infra.gpu],
                  [
                    'Dysk i trwałość danych',
                    `${infra.diskUsedGb} GB / ${infra.diskTotalGb} GB (${infra.diskUsePercent}%) · ${
                      infra.persistentStorage ? 'Trwały wolumen ext4' : 'Efemeryczny system plików kontenera'
                    }`,
                  ],
                  ['Uprawnienia i init', `${infra.privileges} · systemd: ${infra.systemdAvailable ? 'TAK' : 'NIE'}`],
                ].map(([key, val]) => (
                  <tr key={key} className="hover:bg-slate-800/30">
                    <th scope="row" className="py-2.5 pr-4 font-medium text-slate-400 w-64 whitespace-nowrap">
                      {key}
                    </th>
                    <td className="py-2.5 font-mono text-xs text-slate-200 tabular-nums">{val}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-6 text-sm text-slate-400">Odczytywanie parametrów hosta...</div>
        )}
      </section>

      {/* ETAP 9 & 10 — Acceptance Suite & Final Status Matrix */}
      <section aria-labelledby="acceptance-heading" className="bg-[#121824] border border-slate-800 rounded-lg p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-800">
          <div>
            <h2 id="acceptance-heading" className="text-lg font-semibold text-slate-100">
              Etap 9 i 10 — Test Akceptacyjny i Raport Końcowy
            </h2>
            <p className="text-sm text-slate-400 mt-1 tabular-nums">
              PASS: {passCount} · BLOCKED: {blockedCount} · FAIL: {failCount} · Razem: {acceptanceReport.length}
            </p>
          </div>
          <button
            type="button"
            onClick={onRunAcceptanceSuite}
            disabled={runningAcceptance}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md bg-sky-600 hover:bg-sky-500 text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {runningAcceptance ? 'Wykonywanie testów...' : 'Uruchom testy akceptacyjne'}
          </button>
        </div>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-xs font-mono text-slate-400">
                <th className="py-2.5 pr-4">Klucz weryfikacji</th>
                <th className="py-2.5 pr-4">Status</th>
                <th className="py-2.5">Dowód wykonania i uwagi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-sm">
              {acceptanceReport.map((item) => (
                <tr key={item.key} className="hover:bg-slate-800/30">
                  <td className="py-3 pr-4 font-mono text-xs text-slate-200 whitespace-nowrap">
                    {item.key}
                  </td>
                  <td className="py-3 pr-4 whitespace-nowrap">
                    <StatusBadge status={item.status} />
                  </td>
                  <td className="py-3 text-xs text-slate-300">
                    <div>{item.evidence}</div>
                    {item.blocker && (
                      <div className="mt-1 text-amber-300/90 font-mono">Bloker: {item.blocker}</div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {acceptanceSuite && (
          <div className="mt-6 pt-6 border-t border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h3 className="text-sm font-semibold text-slate-200">
                Wyniki poleceń Etapu 9 na hoście: {acceptanceSuite.hostTarget}
              </h3>
              <div className="flex items-center gap-4 text-xs font-mono">
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  {acceptanceSuite.filePersistenceTest.passed ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-400" />
                  )}
                  Test pliku: {acceptanceSuite.filePersistenceTest.passed ? 'PASS' : 'FAIL'}
                </span>
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  {acceptanceSuite.pythonTest.passed ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  )}
                  Test Python: {acceptanceSuite.pythonTest.output}
                </span>
              </div>
            </div>

            <div className="max-h-72 overflow-y-auto rounded-md border border-slate-800 bg-[#0B0F17] divide-y divide-slate-800/70">
              {acceptanceSuite.commands.map((cmd) => (
                <div key={cmd.command} className="p-3 text-xs font-mono">
                  <div className="flex items-center justify-between gap-2 text-slate-300">
                    <span className="text-sky-300">$ {cmd.command}</span>
                    <span className="text-slate-500 tabular-nums">
                      exit={cmd.exitCode} · {cmd.durationMs} ms
                    </span>
                  </div>
                  {(cmd.stdout || cmd.stderr) && (
                    <pre className="mt-1.5 text-[11px] text-slate-400 whitespace-pre-wrap break-all">
                      {cmd.stdout || cmd.stderr}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
