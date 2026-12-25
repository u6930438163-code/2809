import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, ShieldCheck, ShieldAlert, Play, Code2 } from 'lucide-react';
import type {
  Ship2809ControlAdvisory,
  SphericalNullNodeBenchmarkReport,
} from '../core/spherical-null-node';

export interface NullNodeEvalParams {
  sampleCount?: number;
  chunkSamples?: number;
  injectDipoleAnomaly?: boolean;
  testTamper?: boolean;
  testForgery?: boolean;
  includeSourceCode?: boolean;
}

interface NullNodePanelProps {
  isConnected: boolean;
  busy: boolean;
  onEvaluateNullNode: (params: NullNodeEvalParams) => Promise<{
    report?: SphericalNullNodeBenchmarkReport;
    advisory?: Ship2809ControlAdvisory;
    sourceCode?: string;
  }>;
}

const SAMPLE_PRESETS = [2_000, 10_000, 50_000, 100_000] as const;

export const NullNodePanel: React.FC<NullNodePanelProps> = ({
  isConnected,
  busy,
  onEvaluateNullNode,
}) => {
  const [sampleCount, setSampleCount] = useState<number>(10_000);
  const [injectDipole, setInjectDipole] = useState<boolean>(false);
  const [testSecurity, setTestSecurity] = useState<boolean>(true);
  const [report, setReport] = useState<SphericalNullNodeBenchmarkReport | null>(null);
  const [advisory, setAdvisory] = useState<Ship2809ControlAdvisory | null>(null);
  const [sourceCode, setSourceCode] = useState<string>('');
  const [showSource, setShowSource] = useState<boolean>(false);
  const [running, setRunning] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);

  const runEval = async (override?: Partial<NullNodeEvalParams>) => {
    if (!isConnected || running) return;
    setErrorMsg('');
    setRunning(true);
    try {
      const res = await onEvaluateNullNode({
        sampleCount: override?.sampleCount ?? sampleCount,
        chunkSamples: 128,
        injectDipoleAnomaly: override?.injectDipoleAnomaly ?? injectDipole,
        testTamper: override?.testTamper ?? testSecurity,
        testForgery: override?.testForgery ?? testSecurity,
        includeSourceCode: override?.includeSourceCode ?? false,
      });
      if (res.report) setReport(res.report);
      if (res.advisory) setAdvisory(res.advisory);
      if (res.sourceCode) setSourceCode(res.sourceCode);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Błąd diagnostyki Null-Node v2.');
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    if (!isConnected) return;
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      setRunning(true);
      setErrorMsg('');
      onEvaluateNullNode({
        sampleCount: 10_000,
        chunkSamples: 128,
        injectDipoleAnomaly: false,
        testTamper: true,
        testForgery: true,
        includeSourceCode: false,
      })
        .then((res) => {
          if (!active) return;
          if (res.report) setReport(res.report);
          if (res.advisory) setAdvisory(res.advisory);
        })
        .catch((err) => {
          if (!active) return;
          setErrorMsg(err instanceof Error ? err.message : 'Błąd ładowania diagnostyki Null-Node v2.');
        })
        .finally(() => {
          if (active) setRunning(false);
        });
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timer);
      setRunning(false);
    };
  }, [isConnected, onEvaluateNullNode]);

  const handleToggleSource = async () => {
    if (!showSource && !sourceCode) {
      await runEval({ includeSourceCode: true });
    }
    setShowSource((prev) => !prev);
  };

  const handleCopy = async () => {
    if (!sourceCode) return;
    try {
      await navigator.clipboard.writeText(sourceCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setErrorMsg('Schowek niedostępny — użyj przycisku pobierania .ts.');
    }
  };

  const handleDownload = () => {
    if (!sourceCode) return;
    const blob = new Blob([sourceCode], { type: 'text/typescript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'spherical-null-node.ts';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const maxOctantRms = Math.max(
    0.0001,
    ...(report?.octantAnalysis.octants.map((o) => o.energyRms) ?? [1])
  );

  const allCryptoOk =
    report != null &&
    report.losslessRoundTrip.bitExactVerified &&
    report.losslessRoundTrip.tamperDetected &&
    report.merkleIntegrity.proofVerified &&
    report.hmacAuth.roundTripVerified &&
    report.hmacAuth.headerTamperRejected &&
    report.hmacAuth.forgeryRejected &&
    report.hmacAuth.checkpointSignedVerified;

  const isBusy = busy || running;

  return (
    <section
      className="border border-slate-800 bg-[#0d1118] flex flex-col"
      aria-label="Komputer Sferyczny Null-Node v2"
    >
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-slate-800 bg-[#0a0e16] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {allCryptoOk ? (
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <ShieldAlert className="w-4 h-4 text-cyan-400 shrink-0" />
          )}
          <div>
            <h3 className="font-display text-base font-semibold text-white">
              Komputer Null-Node v2 · Kryptografia, Oktanty S² i Integralność
            </h3>
            <p className="text-xs font-mono text-slate-400">
              NN28 v2 (HMAC-SHA256 RFC 2104) · Drzewo Merkle SHA-256 · Sumowanie Kahana-Babuški · SO(3)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!isConnected || isBusy}
            onClick={() => void handleToggleSource()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-500 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>{showSource ? 'Ukryj kod' : 'Kod źródłowy'}</span>
          </button>
          {sourceCode && (
            <>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-500 cursor-pointer whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Skopiowano' : 'Kopiuj'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-500 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>.ts</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Controls Bar */}
      <div className="p-4 border-b border-slate-800 bg-[#090d14] flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-mono text-slate-400 mr-1">Próbki Float64:</span>
          {SAMPLE_PRESETS.map((n) => (
            <button
              key={n}
              type="button"
              disabled={!isConnected || isBusy}
              onClick={() => {
                setSampleCount(n);
                void runEval({ sampleCount: n });
              }}
              className={`px-2.5 py-1 text-xs font-mono border cursor-pointer disabled:opacity-40 tabular-nums whitespace-nowrap ${
                sampleCount === n
                  ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300 font-semibold'
                  : 'border-slate-800 bg-[#07090e] text-slate-300 hover:border-slate-600'
              }`}
            >
              {n.toLocaleString('pl-PL')}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-slate-300">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={injectDipole}
              disabled={!isConnected || isBusy}
              onChange={(e) => setInjectDipole(e.target.checked)}
              className="accent-cyan-400"
            />
            <span>Symuluj dipol S²</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={testSecurity}
              disabled={!isConnected || isBusy}
              onChange={(e) => setTestSecurity(e.target.checked)}
              className="accent-emerald-400"
            />
            <span>Test 1-bit + fałszowanie HMAC</span>
          </label>
          <button
            type="button"
            disabled={!isConnected || isBusy}
            onClick={() => void runEval()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{isBusy ? 'Weryfikacja VPN E2E…' : 'Uruchom audyt Null-Node v2'}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="px-4 py-2.5 border-b border-rose-900/60 bg-rose-950/30 text-xs font-mono text-rose-300" role="alert">
          {errorMsg}
        </div>
      )}

      {/* Body */}
      <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: 8-Octant S² Energy Monitor + Merkle/HMAC Checks */}
        <div className="lg:col-span-6 space-y-4">
          <div className="border border-slate-800 bg-[#05080f] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
              <span className="text-slate-200 font-semibold">Monitor energii 8 oktantów S²</span>
              <span
                className={
                  report?.octantAnalysis.dipoleAnomalyDetected
                    ? 'text-amber-300 font-semibold'
                    : 'text-emerald-400'
                }
              >
                {report
                  ? `Kontrast: ${report.octantAnalysis.dipoleContrastRatio}× (${
                      report.octantAnalysis.dipoleAnomalyDetected ? 'ANOMALIA DIPOLOWA' : 'RÓWNOWAGA'
                    })`
                  : 'Oczekiwanie na dane…'}
              </span>
            </div>

            <div className="space-y-2">
              {(report?.octantAnalysis.octants ?? []).map((o) => {
                const pct = Math.max(4, Math.min(100, (o.energyRms / maxOctantRms) * 100));
                const hot = report?.octantAnalysis.dipoleAnomalyDetected && o.energyRms > maxOctantRms * 0.55;
                return (
                  <div key={o.index} className="grid grid-cols-12 items-center gap-2 text-[11px] font-mono tabular-nums">
                    <span className="col-span-3 text-slate-400 whitespace-nowrap">{o.label}</span>
                    <div className="col-span-6 h-2.5 bg-slate-900 border border-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${hot ? 'bg-amber-400' : 'bg-cyan-500'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className={`col-span-3 text-right ${hot ? 'text-amber-300' : 'text-slate-300'}`}>
                      {o.energyRms.toFixed(3)}
                    </span>
                  </div>
                );
              })}
              {!report && (
                <div className="text-xs font-mono text-slate-500 py-4 text-center">
                  Połącz tunel VPN E2E, aby zobaczyć rozkład energii w 8 oktantach S².
                </div>
              )}
            </div>
          </div>

          <div className="border border-slate-800 bg-[#05080f] p-3.5 space-y-2 text-xs font-mono tabular-nums">
            <div className="text-slate-200 font-semibold pb-1 border-b border-slate-800">
              Integralność kryptograficzna NN28 v2
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Korzeń Merkle (SHA-256)</span>
              <span className="text-cyan-300">{report ? `${report.merkleIntegrity.rootHex.slice(0, 18)}…` : '—'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Bloki / głębokość dowodu</span>
              <span className="text-slate-200">
                {report
                  ? `${report.merkleIntegrity.chunkCount} bloków · ${report.merkleIntegrity.proofDepth} kroków (O(log C))`
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Lokalizacja błędu 1-bit</span>
              <span className="text-emerald-400">
                {report
                  ? report.merkleIntegrity.tamperedChunkIndex !== null
                    ? `Wykryto w bloku #${report.merkleIntegrity.tamperedChunkIndex}`
                    : 'Test pominięty'
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Tag HMAC-SHA256</span>
              <span className="text-cyan-300">{report ? `${report.hmacAuth.tagShortHex}…` : '—'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Manipulacja nagłówka / fałsz</span>
              <span className={report?.hmacAuth.headerTamperRejected && report?.hmacAuth.forgeryRejected ? 'text-emerald-400' : 'text-slate-400'}>
                {report
                  ? `${report.hmacAuth.headerTamperRejected ? 'ODRZUCONA' : 'BŁĄD'} / ${report.hmacAuth.forgeryRejected ? 'ODRZUCONY' : 'BŁĄD'}`
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Podpisana migawka akumulatora</span>
              <span className={report?.hmacAuth.checkpointSignedVerified ? 'text-emerald-400' : 'text-slate-400'}>
                {report ? (report.hmacAuth.checkpointSignedVerified ? 'ZWERYFIKOWANA' : 'BŁĄD') : '—'}
              </span>
            </div>
          </div>
        </div>

        {/* Right: Metrics & Regulator */}
        <div className="lg:col-span-6 space-y-4">
          <div className="border border-slate-800 bg-[#05080f] p-3.5 space-y-2 text-xs font-mono tabular-nums">
            <div className="text-slate-200 font-semibold pb-1 border-b border-slate-800">
              Pomiary rzeczywiste i inwarianty matematyczne
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">
                Czas (<code className="text-slate-300">performance.now()</code>)
              </span>
              <span className="text-cyan-300 font-semibold">
                {report ? `${report.elapsedMs} ms (${report.throughputMbPerSec} MB/s)` : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Przepustowość</span>
              <span className="text-slate-200">
                {report ? `${report.throughputSamplesPerSec.toLocaleString('pl-PL')} próbek/s` : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Centroid antypodalny / asymetryczny</span>
              <span className="text-emerald-400">
                {report
                  ? `${report.equilibriumBalanced.centroidResidualNorm.toExponential(1)} / ${report.equilibriumAsymmetric.centroidResidualNorm.toFixed(4)}`
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">SO(3): |det(R)−1| / ‖RᵀR−I‖</span>
              <span className="text-emerald-400">
                {report
                  ? `${report.rotationalInvariance.determinantError.toExponential(1)} / ${report.rotationalInvariance.orthogonalityError.toExponential(1)}`
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">SO(3): komutacja / błąd normy</span>
              <span className="text-slate-200">
                {report
                  ? `${report.rotationalInvariance.commutationResidual.toExponential(1)} / ${report.rotationalInvariance.maxNormError.toExponential(1)}`
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Zbieżność do 2/(3π)</span>
              <span className="text-cyan-300">
                {report
                  ? `${report.twoOverThreePi.estimatedValue.toFixed(8)} (błąd ${report.twoOverThreePi.absoluteError.toExponential(1)})`
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Szum wspólny / asymetryczny</span>
              <span className="text-slate-200">
                {report
                  ? `${report.noiseAnalysis.commonModeCancelledResidual.toExponential(1)} / ${report.noiseAnalysis.uncanceledAsymmetricNoiseNorm.toFixed(4)}`
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Dualna topologia W–B–W / B–W–B</span>
              <span className="text-slate-200">
                {report
                  ? `inv ${report.dualTopology.wbwCross.involutionResidual.toExponential(1)} · W=${report.dualTopology.bwbDiamond.diamondJunctionW.toFixed(4)}`
                  : '—'}
              </span>
            </div>
          </div>

          <div className="border border-slate-800 bg-[#05080f] p-3.5 space-y-2 text-xs font-mono">
            <div className="flex items-center justify-between pb-1 border-b border-slate-800">
              <span className="text-slate-200 font-semibold">Regulator Statku 2809 (pętla zamknięta)</span>
              <span
                className={
                  advisory?.status === 'ALERT'
                    ? 'text-rose-400 font-semibold'
                    : advisory?.status === 'CAUTION'
                      ? 'text-amber-300 font-semibold'
                      : 'text-emerald-400 font-semibold'
                }
              >
                {advisory?.status ?? '—'}
              </span>
            </div>
            <div className="flex justify-between tabular-nums">
              <span className="text-slate-400">Korekta osłon / tłumienie</span>
              <span className="text-slate-200">
                {advisory
                  ? `${advisory.recommendedShieldTrimPct} p.p. · gain ${advisory.recommendedDampingGain}`
                  : '—'}
              </span>
            </div>
            {advisory?.notes.map((note, idx) => (
              <p key={idx} className="text-[11px] text-slate-400 leading-relaxed m-0">
                {note}
              </p>
            ))}
          </div>
        </div>
      </div>

      {/* Inline Source Code Drawer */}
      {showSource && (
        <div className="border-t border-slate-800 bg-[#05070b] p-4 font-mono text-xs max-h-[380px] overflow-auto text-slate-200">
          {sourceCode ? (
            <pre className="m-0 whitespace-pre overflow-x-auto">
              <code>{sourceCode}</code>
            </pre>
          ) : (
            <div className="text-slate-400">Ładowanie src/core/spherical-null-node.ts przez tunel VPN E2E…</div>
          )}
        </div>
      )}

      {/* Honest Scientific Verdict Matrix */}
      {report && (
        <div className="p-4 border-t border-slate-800 bg-[#090d14] grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
          <div className="space-y-1.5">
            <div className="font-mono font-semibold text-emerald-400">Potwierdzone matematycznie</div>
            {report.verdictMatrix
              .filter((v) => v.status === 'CONFIRMED')
              .map((v) => (
                <div key={v.property} className="text-slate-300 leading-snug">
                  <span className="text-slate-100 font-medium">{v.property}</span> — {v.note}
                </div>
              ))}
          </div>
          <div className="space-y-1.5">
            <div className="font-mono font-semibold text-rose-400">Niepotwierdzone fizycznie</div>
            {report.verdictMatrix
              .filter((v) => v.status === 'UNCONFIRMED')
              .map((v) => (
                <div key={v.property} className="text-slate-300 leading-snug">
                  <span className="text-slate-100 font-medium">{v.property}</span> — {v.note}
                </div>
              ))}
          </div>
          <div className="space-y-1.5">
            <div className="font-mono font-semibold text-cyan-400">Hipoteza badawcza</div>
            {report.verdictMatrix
              .filter((v) => v.status === 'HYPOTHESIS')
              .map((v) => (
                <div key={v.property} className="text-slate-300 leading-snug">
                  <span className="text-slate-100 font-medium">{v.property}</span> — {v.note}
                </div>
              ))}
          </div>
        </div>
      )}
    </section>
  );
};
