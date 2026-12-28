import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Binary,
  BookOpen,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  FileText,
  GitBranch,
  Infinity as InfinityIcon,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  countablePage,
  integerIndex,
  pair,
  unpair,
  type CountableFamily,
} from '../utils/ars360-countable';
import {
  discoverSphericalRelations,
  SphericalDiscoverySession,
} from '../utils/ars360-discovery';
import { discoverDualSphere } from '../utils/ars360-dual-sphere';
import {
  candidateCount,
  encodeXorParity,
  recoverAffineFile,
  recoverFromCatalog,
  recoverXorErasures,
} from '../utils/ars360-data-recovery';
import {
  analyzeDigitalFacts,
  createVirtualDescriptor,
  queryDigitalPrinciples,
  querySphericalIndex,
  readVirtualSlice,
  reconstructOrderedFragments,
  serializeVirtualDescriptor,
  type PrincipleTopic,
} from '../utils/ars360-digital-reasoner';
import {
  ARS360_INTEGRATED_PDF_FILENAME,
  ARS360_INTEGRATED_PDF_URL,
  ARS360_SOURCE_MONOGRAPH_URL,
  buildArs360IntegratedPdfReport,
} from '../utils/ars360-project-pdf';
import {
  downloadPdfBytes,
  generateBastillaPdfDocument,
} from '../utils/pdfGenerator2809';
import { PdfProjectWidget } from './PdfProjectWidget';
import { Ars360SelfOptPanel } from './Ars360SelfOptPanel';

type LabTabId = 'selfopt' | 'infinity' | 'logic' | 'recovery' | 'reasoner' | 'pdf';

const LAB_TABS: ReadonlyArray<{
  id: LabTabId;
  label: string;
  code: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'selfopt', label: 'Samooptymalizacja & Ekspansja', code: '00 · MAX', icon: ShieldCheck },
  { id: 'infinity', label: 'Nieskończoność Przeliczalna', code: '01 · ℵ₀', icon: InfinityIcon },
  { id: 'logic', label: 'Discovery & Dual Sphere', code: '02 · S²', icon: GitBranch },
  { id: 'recovery', label: 'Data Recovery & Indeks', code: '03 · XOR', icon: Binary },
  { id: 'reasoner', label: 'Digital Reasoner & 1 QB', code: '04 · Q', icon: Cpu },
  { id: 'pdf', label: 'Raport PDF & Granice', code: '05 · PDF', icon: FileText },
];

const DEMO_CATALOG_FILES = [
  { id: 'archive.zip', firstByte: 0x50, sizeLabel: '169 B', bytes: Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]) },
  { id: 'notes.txt', firstByte: 0x54, sizeLabel: '748 B', bytes: Uint8Array.from([0x54, 0x65, 0x73, 0x74, 0x20, 0x32, 0x38, 0x30]) },
  { id: 'payload.bin', firstByte: 0x42, sizeLabel: '4096 B', bytes: Uint8Array.from([0x42, 0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70]) },
  { id: 'sample.json', firstByte: 0x7b, sizeLabel: '421 B', bytes: Uint8Array.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x31, 0x7d, 0x0a]) },
  { id: 'sample.pdf', firstByte: 0x25, sizeLabel: '1375 B', bytes: Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]) },
  { id: 'sample.png', firstByte: 0x89, sizeLabel: '143 B', bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
];

const XOR_INITIAL_BLOCK = [0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0];

const REASONER_PRESETS: ReadonlyArray<{ label: string; json: string }> = [
  {
    label: '1 QB @ 1 GB/s',
    json: JSON.stringify({ bytes: '1000000000000000000000000000000', bytes_per_second: '1000000000' }, null, 2),
  },
  {
    label: '1 TB Sparse + 16K',
    json: JSON.stringify(
      {
        bytes: '1000000000000',
        data_extent_bytes: '3149824',
        bytes_per_second: '1000000000',
        width: 1920,
        height: 1080,
        target_width: 15360,
        target_height: 8640,
        bits_per_pixel: 24,
      },
      null,
      2
    ),
  },
  {
    label: 'Konflikt: 1 B / 9 bitów',
    json: JSON.stringify({ bytes: '1', bits: '9' }, null, 2),
  },
  {
    label: 'Zero danych (HOLD)',
    json: '{}',
  },
];

const BENCHMARK_ROWS = [
  {
    module: 'Countable Infinity',
    experiment: 'Skala 10^(3n) B poza QB (n=9..13) + 10 000 par Cantora',
    metric: 'aleph_0 · 0 luk',
    verified: '11/11 PASS',
    limit: 'Symboliczna całość, nie fizyczny dysk 10³³ B',
  },
  {
    module: 'Discovery / Null-Node',
    experiment: '256 ślepych prób ukrywania danych (4 zmienne) + kontrapozycja',
    metric: '0 błędów T/F',
    verified: '12/12 PASS',
    limit: 'Logika zdań (1–6 zmiennych), brak nowych faktów o świecie',
  },
  {
    module: 'Dual Sphere',
    experiment: 'Synteza L↔R dla wszystkich 16 funkcji boolowskich 2 zmiennych',
    metric: '16/16 funkcji',
    verified: '10/10 PASS',
    limit: 'Skończona lista wzorców + kanoniczna DNF',
  },
  {
    module: 'Data Recovery',
    experiment: '6 formatów (ZIP..PNG), 1000 prób XOR (128 B), generator 1 MiB',
    metric: '15/15 SHA-256',
    verified: '6/6 PASS',
    limit: 'Izolowany 1 B daje 256^(N-1) kandydatów bez bazy/reguły',
  },
  {
    module: 'Virtual 1 QB',
    experiment: 'Deskryptor JSON 0 B → 151 B, 1 B (0x42) → 152 B (1000 kopii)',
    metric: '0.0282 ms med.',
    verified: 'PASS',
    limit: 'Kopia opisu powtarzanego bajtu, nie fizycznego 10³⁰ B',
  },
  {
    module: 'Fast Copy 1 TB Sparse',
    experiment: 'Plik 10¹² B (3.15 MB alokacji, ext4, SEEK_DATA/SEEK_HOLE)',
    metric: '13.39 ms copy',
    verified: 'PASS (3 bloki)',
    limit: 'Bez fsync; dla gęstych 128 MiB kopia standardowa była szybsza',
  },
  {
    module: 'Adaptive Archive 1 GB',
    experiment: '1 GB losowy: DEFLATE (27.53 s) vs Adaptive STORE (2.06 s)',
    metric: '13.36× szybciej',
    verified: '239/239 STORE',
    limit: 'Unikanie bezcelowej pracy CPU, nie wyższy stopień kompresji',
  },
  {
    module: 'Media Scale 8K / 16K',
    experiment: 'FFmpeg 7.1.6 resampling: 8K Lanczos 0.96 s, 16K 3.06 s, FFV1 2 kl.',
    metric: '32.99 dB PSNR',
    verified: '7/7 PASS',
    limit: 'Interpolacja pikseli, nie odzyskanie natywnego detalu',
  },
];

function toHexByte(v: number): string {
  return v.toString(16).toUpperCase().padStart(2, '0');
}

export const Ars360LabView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<LabTabId>('selfopt');
  const [pdfCompiling, setPdfCompiling] = useState(false);
  const [pdfStatus, setPdfStatus] = useState<string | null>(null);

  // --- Tab 1: Countable Infinity ---
  const [family, setFamily] = useState<CountableFamily>('decimal-bytes');
  const [startIndex, setStartIndex] = useState<string>('9');
  const [pageCount, setPageCount] = useState<number>(5);
  const [stepValue, setStepValue] = useState<string>('12');
  const [pairX, setPairX] = useState<string>('2');
  const [pairY, setPairY] = useState<string>('3');
  const [unpairN, setUnpairN] = useState<string>('17');
  const [intInput, setIntInput] = useState<string>('-12');

  const countableState = useMemo(() => {
    try {
      const input: Record<string, unknown> = {
        family,
        index: startIndex.trim() || '0',
        count: pageCount,
      };
      if (family === 'multiples') {
        input.step = stepValue.trim() || '1';
      }
      return { data: countablePage(input), error: null as string | null };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : 'Nieprawidłowe parametry.',
      };
    }
  }, [family, startIndex, pageCount, stepValue]);

  const cantorRoundtrip = useMemo(() => {
    try {
      const idx = pair(pairX.trim() || '0', pairY.trim() || '0');
      const back = unpair(idx);
      return { index: idx, back, error: null as string | null };
    } catch (err) {
      return { index: null, back: null, error: err instanceof Error ? err.message : 'Błąd pary.' };
    }
  }, [pairX, pairY]);

  const unpairResult = useMemo(() => {
    try {
      const coords = unpair(unpairN.trim() || '0');
      const check = pair(coords.x, coords.y);
      return { coords, check, error: null as string | null };
    } catch (err) {
      return { coords: null, check: null, error: err instanceof Error ? err.message : 'Błąd indeksu.' };
    }
  }, [unpairN]);

  const intIndexResult = useMemo(() => {
    try {
      return { index: integerIndex(intInput.trim() || '0'), error: null as string | null };
    } catch (err) {
      return { index: null, error: err instanceof Error ? err.message : 'Błąd całkowitej.' };
    }
  }, [intInput]);

  // --- Tab 2: Discovery & Dual Sphere ---
  const [dualVars, setDualVars] = useState<string>('P, Q');
  const [dualLeft, setDualLeft] = useState<string>('P ⇒ Q');
  const [dualRight, setDualRight] = useState<string>('');
  const [dualClausesText, setDualClausesText] = useState<string>('');

  const dualResult = useMemo(() => {
    try {
      const variables = dualVars
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      const clauses = dualClausesText
        .split(';')
        .map((c) => c.trim())
        .filter(Boolean)
        .map((c) =>
          c
            .split(/\s+OR\s+|\s*,\s*/i)
            .map((l) => l.trim())
            .filter(Boolean)
        );
      const payload: Record<string, unknown> = {};
      if (variables.length > 0) payload.variables = variables;
      if (clauses.length > 0) payload.clauses = clauses;
      if (dualLeft.trim()) payload.left = dualLeft.trim();
      if (dualRight.trim()) payload.right = dualRight.trim();
      return { data: discoverDualSphere(payload), error: null as string | null };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : 'Błąd analizy Dual Sphere.',
      };
    }
  }, [dualVars, dualLeft, dualRight, dualClausesText]);

  // Discovery incremental session state
  const [sessionClauses, setSessionClauses] = useState<string[][]>([['!P', 'Q']]);
  const [sessionNotice, setSessionNotice] = useState<string>(
    'Sesja aktywna z przesłanką początkową (!P ∨ Q). Obserwuj P lub !Q, aby sprawdzić aktualizację i atomowe odrzucenie sprzeczności.'
  );

  const discoverySnapshot = useMemo(() => {
    return discoverSphericalRelations({ variables: ['P', 'Q'], clauses: sessionClauses });
  }, [sessionClauses]);

  const handleObserveClause = (clause: string[], label: string) => {
    try {
      const session = new SphericalDiscoverySession({
        variables: ['P', 'Q'],
        clauses: sessionClauses,
      });
      const res = session.observe(clause);
      if (res.accepted) {
        setSessionClauses(session.snapshot().clauses);
        setSessionNotice(
          `Zaakceptowano obserwację ${label}. Pozostało modeli: ${res.result.admissibleWorlds}/${res.result.totalWorlds}.`
        );
      } else {
        setSessionNotice(
          `ODRZUCENIE ATOMOWE (CONFLICT): obserwacja ${label} jest sprzeczna z obecną wiedzą. Stan sesji pozostał nienaruszony.`
        );
      }
    } catch (err) {
      setSessionNotice(err instanceof Error ? err.message : 'Błąd sesji Discovery.');
    }
  };

  // --- Tab 3: Data Recovery & Spherical Index ---
  const [selectedAnchorByte, setSelectedAnchorByte] = useState<number>(0x50);
  const [includeCollision, setIncludeCollision] = useState<boolean>(false);

  const catalogRecovery = useMemo(() => {
    const entries = includeCollision
      ? [
          ...DEMO_CATALOG_FILES,
          {
            id: 'collision_0x50.bin',
            firstByte: 0x50,
            sizeLabel: '169 B',
            bytes: Uint8Array.from([0x50, 0xff, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0x11]),
          },
        ]
      : DEMO_CATALOG_FILES;
    return recoverFromCatalog(selectedAnchorByte, 0, entries);
  }, [selectedAnchorByte, includeCollision]);

  const [xorStates, setXorStates] = useState<Array<'ok' | 'erased' | 'corrupted'>>([
    'ok',
    'ok',
    'erased',
    'ok',
    'ok',
    'ok',
    'ok',
    'ok',
  ]);

  const xorEvaluation = useMemo(() => {
    const original = Uint8Array.from(XOR_INITIAL_BLOCK);
    const parity = encodeXorParity(original, original.length);
    const damaged: Array<number | null> = XOR_INITIAL_BLOCK.map((b, i) => {
      if (xorStates[i] === 'erased') return null;
      if (xorStates[i] === 'corrupted') return b ^ 0xff;
      return b;
    });
    const recovery = recoverXorErasures(damaged, parity, original.length);
    return { original, parity: parity[0], damaged, recovery };
  }, [xorStates]);

  const [affineAnchor, setAffineAnchor] = useState<number>(42);
  const [affineOffset, setAffineOffset] = useState<number>(3);
  const [affineLength, setAffineLength] = useState<number>(16);
  const [affineStep, setAffineStep] = useState<number>(7);
  const [ambigLength, setAmbigLength] = useState<number>(16);

  const affinePreview = useMemo(() => {
    try {
      const clampedOffset = Math.min(Math.max(0, affineOffset), Math.max(0, affineLength - 1));
      const recovered = recoverAffineFile(affineAnchor, clampedOffset, affineLength, affineStep);
      return {
        bytes: Array.from(recovered.slice(0, 24)),
        total: recovered.length,
        error: null as string | null,
      };
    } catch (err) {
      return { bytes: [], total: 0, error: err instanceof Error ? err.message : 'Błąd generatora.' };
    }
  }, [affineAnchor, affineOffset, affineLength, affineStep]);

  const ambiguityCandidates = useMemo(() => {
    try {
      const count = candidateCount(ambigLength, 1);
      const text = count.toString();
      return { exact: text, digits: text.length, error: null as string | null };
    } catch (err) {
      return { exact: null, digits: 0, error: err instanceof Error ? err.message : 'Błąd zakresu.' };
    }
  }, [ambigLength]);

  const [indexSeqInput, setIndexSeqInput] = useState<string>('A C B D E F');
  const [indexAnchorInput, setIndexAnchorInput] = useState<string>('D');

  const sphericalIndexState = useMemo(() => {
    try {
      const seq = indexSeqInput
        .trim()
        .split(/[\s,]+/)
        .filter(Boolean);
      if (seq.length === 0) return { data: null, error: 'Podaj co najmniej jeden element.' };
      const anchor = indexAnchorInput.trim() || seq[0];
      return { data: querySphericalIndex(seq, anchor), error: null as string | null };
    } catch (err) {
      return { data: null, error: err instanceof Error ? err.message : 'Błąd indeksu.' };
    }
  }, [indexSeqInput, indexAnchorInput]);

  const stitchedFragments = useMemo(() => {
    return reconstructOrderedFragments([
      ['A', 'C', 'B'],
      ['B', 'D', 'E'],
      ['E', 'F', 'G'],
    ]);
  }, []);

  // --- Tab 4: Digital Reasoner & Virtual 1 QB ---
  const [reasonerJson, setReasonerJson] = useState<string>(REASONER_PRESETS[0].json);
  const [principlesTopic, setPrinciplesTopic] = useState<'all' | PrincipleTopic>('all');
  const [virtualSeedMode, setVirtualSeedMode] = useState<'empty' | 'one'>('one');
  const [virtualOffset, setVirtualOffset] = useState<string>('999999999999999999999999999984');

  const reasonerOutput = useMemo(() => {
    try {
      const parsed = JSON.parse(reasonerJson);
      return { data: analyzeDigitalFacts(parsed), error: null as string | null };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : 'Błąd parsowania JSON lub reguł.',
      };
    }
  }, [reasonerJson]);

  const principlesOutput = useMemo(
    () => queryDigitalPrinciples(principlesTopic),
    [principlesTopic]
  );

  const virtualQbState = useMemo(() => {
    const seed = virtualSeedMode === 'empty' ? new Uint8Array(0) : Uint8Array.of(0x42);
    const descriptor = createVirtualDescriptor(seed, 10n ** 30n);
    const serialized = serializeVirtualDescriptor(descriptor);
    let sliceHex = '';
    let sliceError: string | null = null;
    try {
      const off = BigInt(virtualOffset.trim() || '0');
      const slice = readVirtualSlice(descriptor, off, 16);
      sliceHex = Array.from(slice).map(toHexByte).join(' ');
    } catch (err) {
      sliceError = err instanceof Error ? err.message : 'Błędny offset.';
    }
    return {
      descriptor,
      serialized,
      descriptorBytes: new TextEncoder().encode(serialized).length,
      sliceHex,
      sliceError,
    };
  }, [virtualSeedMode, virtualOffset]);

  // --- Tab 5: Integrated PDF Report ---
  const integratedPdfData = useMemo(() => {
    const report = buildArs360IntegratedPdfReport();
    return {
      type: 'pdf_project' as const,
      ...report,
      filename: ARS360_INTEGRATED_PDF_FILENAME,
    };
  }, []);

  const handleQuickDownloadIntegratedPdf = async () => {
    if (pdfCompiling) return;
    setPdfCompiling(true);
    setPdfStatus(null);
    try {
      const report = buildArs360IntegratedPdfReport();
      const compiled = await generateBastillaPdfDocument(report);
      downloadPdfBytes(compiled.bytes, ARS360_INTEGRATED_PDF_FILENAME);
      setPdfStatus(
        `Wygenerowano i pobrano ${ARS360_INTEGRATED_PDF_FILENAME} (${compiled.pageCount} str. A4, ${(
          compiled.bytes.length / 1024
        ).toFixed(1)} KB, UTF-8 PL).`
      );
    } catch (err) {
      setPdfStatus(err instanceof Error ? err.message : 'Błąd kompilacji PDF.');
    } finally {
      setPdfCompiling(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Control Bar — Scientific Precision Instrument */}
      <section className="border border-slate-800 bg-[#0d1118] p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono uppercase tracking-[0.14em] text-cyan-400">
              <span>ARS-360 / PROJEKT 2809</span>
              <span className="text-slate-600">/</span>
              <span className="text-slate-400">WYDANIE BADAWCZE · JEDNA KOTWICA. CAŁA STRUKTURA.</span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-semibold text-white tracking-tight">
              Laboratorium Badawcze ARS-360
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 max-w-3xl leading-relaxed">
              Zintegrowane silniki deterministyczne z monografii badawczej (Countable Infinity, Null-Node Discovery,
              Dual Sphere, Data Recovery, Indeks Sferyczny, Digital Reasoner i Wirtualny 1 QB) — obliczenia na żywo
              bez zależności od API i z jawnymi granicami potwierdzenia.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleQuickDownloadIntegratedPdf}
              disabled={pdfCompiling}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {pdfCompiling ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>Pobierz PDF (Projekt ARS-360 PL)</span>
            </button>
            <a
              href={ARS360_INTEGRATED_PDF_URL}
              download={ARS360_INTEGRATED_PDF_FILENAME}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-500/60 hover:text-cyan-300 transition-colors"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Plik statyczny PDF</span>
            </a>
            <a
              href={ARS360_SOURCE_MONOGRAPH_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-mono border border-slate-800 bg-[#07090e] text-slate-400 hover:border-slate-600 hover:text-slate-200 transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Monografia źródłowa (134 str.)</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>

        {pdfStatus && (
          <div className="mt-4 border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 text-xs font-mono text-cyan-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0" />
            <span>{pdfStatus}</span>
          </div>
        )}

        {/* Monospace Telemetry Ribbon (Zero pills, crisp 1px grid) */}
        <div className="mt-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 border-t border-l border-slate-800 bg-[#07090e]">
          {[
            { label: 'SKALA POZA QB', value: '10^33 B+', sub: 'Uₙ = 10^(3n) B · ℵ₀' },
            { label: 'TESTY MODUŁÓW', value: '47 / 47', sub: 'node:test TS lokalnie' },
            { label: 'DUAL SPHERE', value: '16 / 16', sub: 'Funkcje boolowskie 2 zm.' },
            { label: 'DATA RECOVERY', value: '15 / 15', sub: 'SHA-256 · 1000× XOR' },
            { label: 'WIRTUALNY 1 QB', value: '152 B', sub: 'Deskryptor f(i)=0x42' },
            { label: 'ADAPTIVE 1 GB', value: '13.36×', sub: '239/239 STORE vs DEFLATE' },
          ].map((kpi) => (
            <div key={kpi.label} className="p-3 border-r border-b border-slate-800">
              <div className="text-[10px] font-mono uppercase tracking-[0.12em] text-slate-400">
                {kpi.label}
              </div>
              <div className="mt-1 font-mono text-base font-semibold text-white tabular-nums">
                {kpi.value}
              </div>
              <div className="text-[11px] font-mono text-slate-500 truncate">{kpi.sub}</div>
            </div>
          ))}
        </div>

        {/* Module Navigation Tabs */}
        <div
          role="tablist"
          aria-label="Moduły Laboratorium ARS-360"
          className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 border border-slate-800 bg-[#07090e]"
        >
          {LAB_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 text-left border-b lg:border-b-0 lg:border-r last:border-r-0 border-slate-800 transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-cyan-500/15 text-cyan-200 border-b-cyan-400 lg:border-b-0'
                    : 'text-slate-400 hover:bg-slate-900/70 hover:text-slate-200'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-cyan-400' : 'text-slate-500'}`} />
                <div className="min-w-0">
                  <div className="text-[10px] font-mono tracking-wider text-slate-500">{tab.code}</div>
                  <div className="text-xs font-medium truncate">{tab.label}</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* ===================================================================== */}
      {/* TAB 0: ARS-360 SELF-OPTIMIZATION MAX (OUROBOROS & EXPANSION)          */}
      {/* ===================================================================== */}
      {activeTab === 'selfopt' && <Ars360SelfOptPanel />}

      {/* ===================================================================== */}
      {/* TAB 1: COUNTABLE INFINITY                                             */}
      {/* ===================================================================== */}
      {activeTab === 'infinity' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Interactive Family & Scale Explorer */}
          <section className="lg:col-span-7 border border-slate-800 bg-[#0d1118] flex flex-col">
            <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  Ostatni element nie istnieje · Countable Infinity
                </h2>
                <p className="text-xs font-mono text-slate-400">
                  U = (S, N₀, f, f⁻¹, ℵ₀) · symboliczna reprezentacja całej przeliczalnej rodziny bez materializacji
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setFamily('decimal-bytes');
                    setStartIndex('9');
                    setPageCount(5);
                  }}
                  className="px-2.5 py-1 text-[11px] font-mono border border-slate-700 bg-[#07090e] text-cyan-300 hover:border-cyan-500 cursor-pointer"
                >
                  Poza QB (n=9..13)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFamily('binary-bytes');
                    setStartIndex('9');
                    setPageCount(5);
                  }}
                  className="px-2.5 py-1 text-[11px] font-mono border border-slate-700 bg-[#07090e] text-slate-300 hover:border-cyan-500 cursor-pointer"
                >
                  Poza QiB (2^90..2^130)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFamily('decimal-bytes');
                    setStartIndex('100000000000000000000000');
                    setPageCount(3);
                  }}
                  className="px-2.5 py-1 text-[11px] font-mono border border-slate-700 bg-[#07090e] text-slate-300 hover:border-cyan-500 cursor-pointer"
                >
                  Symboliczny 10^(3·10²³)
                </button>
              </div>
            </div>

            {/* Parameter Controls */}
            <div className="p-4 border-b border-slate-800 bg-[#07090e] grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label htmlFor="ars-inf-family" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Rodzina przeliczalna
                </label>
                <select
                  id="ars-inf-family"
                  value={family}
                  onChange={(e) => setFamily(e.target.value as CountableFamily)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white focus:border-cyan-500 focus:outline-none"
                >
                  <option value="decimal-bytes">decimal-bytes (10^3n B)</option>
                  <option value="binary-bytes">binary-bytes (2^10n B)</option>
                  <option value="pairs">pairs (N₀ × N₀)</option>
                  <option value="integers">integers (Z zygzak)</option>
                  <option value="naturals">naturals (N₀)</option>
                  <option value="multiples">multiples (d·n)</option>
                </select>
              </div>
              <div>
                <label htmlFor="ars-inf-index" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Indeks początkowy (BigInt)
                </label>
                <input
                  id="ars-inf-index"
                  type="text"
                  value={startIndex}
                  onChange={(e) => setStartIndex(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white tabular-nums focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="ars-inf-count" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Elementy na stronę (1–100)
                </label>
                <input
                  id="ars-inf-count"
                  type="number"
                  min={1}
                  max={100}
                  value={pageCount}
                  onChange={(e) => setPageCount(Math.max(1, Math.min(100, Number(e.target.value) || 1)))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white tabular-nums focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="ars-inf-step" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Krok d (dla multiples)
                </label>
                <input
                  id="ars-inf-step"
                  type="text"
                  value={stepValue}
                  disabled={family !== 'multiples'}
                  onChange={(e) => setStepValue(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white tabular-nums disabled:opacity-40 focus:border-cyan-500 focus:outline-none"
                />
              </div>
            </div>

            {countableState.error ? (
              <div className="p-4 text-xs font-mono text-rose-300 bg-rose-500/10 border-b border-rose-500/30">
                {countableState.error}
              </div>
            ) : countableState.data ? (
              <div className="p-4 space-y-4">
                {/* Symbolic Universe Descriptor */}
                <div className="border border-slate-800 bg-[#07090e] p-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
                  <div>
                    <span className="text-slate-500">Cały zbiór: </span>
                    <span className="text-cyan-300">{countableState.data.universe.set}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Reprezentacja: </span>
                    <span className="text-white">{countableState.data.universe.representation}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Reguła f(n): </span>
                    <span className="text-slate-200">{countableState.data.universe.indexRule}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">Odwrotność f⁻¹: </span>
                    <span className="text-slate-200">{countableState.data.universe.inverseRule}</span>
                  </div>
                  <div>
                    <span className="text-slate-500">materialized / hasLastElement: </span>
                    <span className="text-emerald-400">
                      {String(countableState.data.universe.materialized)} /{' '}
                      {String(countableState.data.universe.hasLastElement)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Liczność: </span>
                    <span className="text-cyan-300">{countableState.data.universe.cardinality} (ℵ₀)</span>
                  </div>
                </div>

                {/* Live Result Table */}
                <div className="overflow-x-auto border border-slate-800">
                  <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                    <thead>
                      <tr className="bg-[#07090e] border-b border-slate-800 text-[10px] uppercase text-slate-400">
                        <th className="px-3 py-2">Indeks n</th>
                        <th className="px-3 py-2">Wyrażenie / Wartość</th>
                        <th className="px-3 py-2">Symbol katalogu</th>
                        <th className="px-3 py-2">Rozwinięcie dokładne</th>
                      </tr>
                    </thead>
                    <tbody>
                      {countableState.data.items.map((item) => {
                        const isBytes = 'expression' in item;
                        const displayVal =
                          typeof item.value === 'object' && item.value !== null
                            ? `(${item.value.x}, ${item.value.y})`
                            : item.value ?? 'SYMBOLIC (bez alokacji)';
                        return (
                          <tr
                            key={item.index}
                            className="border-b border-slate-800/80 last:border-b-0 hover:bg-slate-900/50"
                          >
                            <td className="px-3 py-2 text-cyan-300">{item.index}</td>
                            <td className="px-3 py-2 text-white font-semibold">
                              {isBytes ? item.expression : displayVal}
                            </td>
                            <td className="px-3 py-2 text-slate-300">
                              {isBytes ? (item.symbol ?? 'Brak oficjalnej nazwy') : '—'}
                            </td>
                            <td className="px-3 py-2 text-slate-400 max-w-[260px] truncate" title={String(displayVal)}>
                              {displayVal}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                  <span className="text-slate-400">{countableState.data.limitation}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={countableState.data.previousIndex === null}
                      onClick={() => {
                        if (countableState.data?.previousIndex !== null) {
                          setStartIndex(countableState.data.previousIndex);
                        }
                      }}
                      className="px-3 py-1.5 border border-slate-700 bg-[#07090e] text-slate-200 disabled:opacity-40 hover:border-cyan-500 cursor-pointer"
                    >
                      Poprzednia strona
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (countableState.data) {
                          setStartIndex(countableState.data.nextIndex);
                        }
                      }}
                      className="px-3 py-1.5 border border-cyan-500/50 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                    >
                      Następna ({countableState.data.nextIndex}…)
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </section>

          {/* Right: 6x6 Cantor Staircase Matrix & BigInt Bijection Tester */}
          <section className="lg:col-span-5 border border-slate-800 bg-[#0d1118] flex flex-col">
            <div className="p-4 border-b border-slate-800">
              <h2 className="font-display text-base font-semibold text-white">
                Schodki Cantora · Bijekcja N₀ × N₀ ↔ N₀
              </h2>
              <p className="text-xs font-mono text-slate-400">
                R(x,y) = (x+y)(x+y+1)/2 + x · dokładny pierwiastek Newtona na BigInt
              </p>
            </div>

            <div className="p-4 space-y-5">
              {/* 6x6 Diagonal Matrix */}
              <div>
                <div className="text-[11px] font-mono text-slate-400 mb-2">
                  Siatka pierwszych przekątnych (kliknij kratkę, aby podstawić parę x, y):
                </div>
                <div className="grid grid-cols-7 gap-1 font-mono text-xs tabular-nums">
                  <div className="p-1.5 text-center text-slate-500 text-[10px]">y\x</div>
                  {[0, 1, 2, 3, 4, 5].map((x) => (
                    <div key={`hdr-${x}`} className="p-1.5 text-center text-slate-400 font-semibold">
                      {x}
                    </div>
                  ))}
                  {[0, 1, 2, 3, 4, 5].map((y) => (
                    <React.Fragment key={`row-${y}`}>
                      <div className="p-1.5 text-center text-slate-400 font-semibold">{y}</div>
                      {[0, 1, 2, 3, 4, 5].map((x) => {
                        const diag = x + y;
                        const idx = pair(String(x), String(y));
                        const isSelected = pairX === String(x) && pairY === String(y);
                        const shade =
                          diag % 3 === 0
                            ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
                            : diag % 3 === 1
                              ? 'bg-slate-800/70 border-slate-700 text-slate-200'
                              : 'bg-[#07090e] border-slate-800 text-slate-300';
                        return (
                          <button
                            key={`cell-${x}-${y}`}
                            type="button"
                            aria-label={`Para (${x}, ${y}) indeks ${idx}`}
                            onClick={() => {
                              setPairX(String(x));
                              setPairY(String(y));
                              setUnpairN(idx);
                            }}
                            className={`p-1.5 text-center border transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-cyan-400 text-slate-950 border-cyan-300 font-bold'
                                : `${shade} hover:border-cyan-400`
                            }`}
                          >
                            {idx}
                          </button>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </div>
              </div>

              {/* BigInt Pair/Unpair Roundtrip Workbench */}
              <div className="border border-slate-800 bg-[#07090e] p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-cyan-400">
                    Test odwracalności BigInt
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const bigX = '9'.repeat(24);
                      const bigY = '8'.repeat(24);
                      setPairX(bigX);
                      setPairY(bigY);
                      setUnpairN(pair(bigX, bigY));
                    }}
                    className="px-2 py-1 text-[10px] font-mono border border-slate-700 text-slate-300 hover:border-cyan-500 cursor-pointer"
                  >
                    Wstaw 24-cyfrowe BigInt
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="ars-pair-x" className="block text-[10px] font-mono text-slate-400 mb-1">
                      Współrzędna x
                    </label>
                    <input
                      id="ars-pair-x"
                      type="text"
                      value={pairX}
                      onChange={(e) => setPairX(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="ars-pair-y" className="block text-[10px] font-mono text-slate-400 mb-1">
                      Współrzędna y
                    </label>
                    <input
                      id="ars-pair-y"
                      type="text"
                      value={pairY}
                      onChange={(e) => setPairY(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white tabular-nums"
                    />
                  </div>
                </div>

                {cantorRoundtrip.error ? (
                  <div className="text-xs font-mono text-rose-300">{cantorRoundtrip.error}</div>
                ) : (
                  <div className="text-xs font-mono text-slate-200 break-all">
                    <span className="text-slate-500">R(x, y) = </span>
                    <span className="text-cyan-300 font-semibold">{cantorRoundtrip.index}</span>
                    <div className="text-[11px] text-emerald-400 mt-1">
                      unpair(R(x,y)) = ({cantorRoundtrip.back?.x}, {cantorRoundtrip.back?.y}) · ZGODNE
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="ars-unpair-n" className="block text-[10px] font-mono text-slate-400 mb-1">
                      Odwróć indeks n → (x, y)
                    </label>
                    <input
                      id="ars-unpair-n"
                      type="text"
                      value={unpairN}
                      onChange={(e) => setUnpairN(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white tabular-nums"
                    />
                    <div className="mt-1 text-[11px] font-mono text-slate-300 break-all">
                      {unpairResult.error
                        ? unpairResult.error
                        : `(${unpairResult.coords?.x}, ${unpairResult.coords?.y})`}
                    </div>
                  </div>
                  <div>
                    <label htmlFor="ars-int-z" className="block text-[10px] font-mono text-slate-400 mb-1">
                      Zygzak całkowitych Z → N₀
                    </label>
                    <input
                      id="ars-int-z"
                      type="text"
                      value={intInput}
                      onChange={(e) => setIntInput(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white tabular-nums"
                    />
                    <div className="mt-1 text-[11px] font-mono text-slate-300">
                      {intIndexResult.error ? intIndexResult.error : `indeks w N₀: ${intIndexResult.index}`}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: DISCOVERY & DUAL SPHERE                                        */}
      {/* ===================================================================== */}
      {activeTab === 'logic' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Dual Sphere Analyzer & SVG Hemisphere Diagram */}
          <section className="lg:col-span-7 border border-slate-800 bg-[#0d1118] flex flex-col">
            <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  Dual Sphere · Lewa i Prawa Strona Równoważności
                </h2>
                <p className="text-xs font-mono text-slate-400">
                  Synteza brakującej strony po sygnaturze prawdy na wszystkich 2ⁿ modelach (TT / TF / FT / FF)
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setDualVars('P, Q');
                    setDualLeft('P ⇒ Q');
                    setDualRight('');
                    setDualClausesText('');
                  }}
                  className="px-2.5 py-1 text-[11px] font-mono border border-slate-700 bg-[#07090e] text-cyan-300 hover:border-cyan-500 cursor-pointer"
                >
                  Kontrapozycja (P ⇒ Q)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDualVars('P, Q');
                    setDualLeft('P => Q');
                    setDualRight('Q => P');
                    setDualClausesText('');
                  }}
                  className="px-2.5 py-1 text-[11px] font-mono border border-slate-700 bg-[#07090e] text-slate-300 hover:border-cyan-500 cursor-pointer"
                >
                  Kontrprzykład (P⇒Q vs Q⇒P)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDualVars('P, Q');
                    setDualLeft('P');
                    setDualRight('Q');
                    setDualClausesText('!P OR Q; !Q OR P');
                  }}
                  className="px-2.5 py-1 text-[11px] font-mono border border-slate-700 bg-[#07090e] text-slate-300 hover:border-cyan-500 cursor-pointer"
                >
                  Warunkowa (P⇔Q)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDualVars('P, Q');
                    setDualLeft('P');
                    setDualRight('Q');
                    setDualClausesText('P; !P');
                  }}
                  className="px-2.5 py-1 text-[11px] font-mono border border-slate-700 bg-[#07090e] text-rose-300 hover:border-rose-500 cursor-pointer"
                >
                  Sprzeczność (P; !P)
                </button>
              </div>
            </div>

            <div className="p-4 border-b border-slate-800 bg-[#07090e] grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="ars-dual-left" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Lewa strona (L) — puste = synteza z prawej
                </label>
                <input
                  id="ars-dual-left"
                  type="text"
                  value={dualLeft}
                  onChange={(e) => setDualLeft(e.target.value)}
                  placeholder="np. P => Q"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white"
                />
              </div>
              <div>
                <label htmlFor="ars-dual-right" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Prawa strona (R) — puste = automatyczna synteza
                </label>
                <input
                  id="ars-dual-right"
                  type="text"
                  value={dualRight}
                  onChange={(e) => setDualRight(e.target.value)}
                  placeholder="pozostaw puste, aby silnik znalazł R"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white"
                />
              </div>
              <div>
                <label htmlFor="ars-dual-vars" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Zmienne (1–6, po przecinku)
                </label>
                <input
                  id="ars-dual-vars"
                  type="text"
                  value={dualVars}
                  onChange={(e) => setDualVars(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white"
                />
              </div>
              <div>
                <label htmlFor="ars-dual-clauses" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Klauzule CNF (oddzielone ;)
                </label>
                <input
                  id="ars-dual-clauses"
                  type="text"
                  value={dualClausesText}
                  onChange={(e) => setDualClausesText(e.target.value)}
                  placeholder="np. !P OR Q; !Q OR P"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0d1118] border border-slate-700 text-white"
                />
              </div>
            </div>

            {dualResult.error ? (
              <div className="p-4 text-xs font-mono text-rose-300 bg-rose-500/10">{dualResult.error}</div>
            ) : dualResult.data ? (
              <div className="p-4 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                  {/* SVG Dual Sphere Diagram */}
                  <div className="md:col-span-5 border border-slate-800 bg-[#07090e] p-3 flex flex-col items-center">
                    <svg
                      viewBox="0 0 260 210"
                      className="w-full max-w-[260px] h-auto"
                      role="img"
                      aria-label="Schemat Dual Sphere z punktem 0D i sektorami TT, TF, FT, FF"
                    >
                      <circle cx="130" cy="105" r="82" fill="none" stroke="#1e293b" strokeWidth="1.5" />
                      <ellipse
                        cx="130"
                        cy="105"
                        rx="82"
                        ry="26"
                        fill="none"
                        stroke="#334155"
                        strokeDasharray="4 4"
                        strokeWidth="1"
                      />
                      <line x1="130" y1="23" x2="130" y2="187" stroke="#06b6d4" strokeOpacity="0.45" strokeWidth="1" />
                      <circle cx="130" cy="105" r="19" fill="#0d1118" stroke="#06b6d4" strokeWidth="1.5" />
                      <text x="130" y="109" textAnchor="middle" fill="#67e8f9" fontSize="11" fontFamily="monospace">
                        0D
                      </text>
                      <text x="40" y="20" fill="#94a3b8" fontSize="10" fontFamily="monospace">
                        L: {dualResult.data.left.slice(0, 14)}
                      </text>
                      <text x="142" y="20" fill="#67e8f9" fontSize="10" fontFamily="monospace">
                        R: {dualResult.data.right.slice(0, 14)}
                      </text>
                      {dualResult.data.fullSphere.worlds.slice(0, 16).map((w, idx) => {
                        const angle = (idx / Math.min(dualResult.data!.fullSphere.total, 16)) * Math.PI * 2 - Math.PI / 2;
                        const rx = 130 + Math.cos(angle) * 60;
                        const ry = 105 + Math.sin(angle) * 56;
                        const fill = !w.admissible
                          ? '#334155'
                          : w.match
                            ? w.left
                              ? '#06b6d4'
                              : '#10b981'
                            : '#f43f5e';
                        const bits = dualResult.data!.assumptions.variables
                          .map((v) => (w.values[v] ? '1' : '0'))
                          .join('');
                        return (
                          <g key={`world-${idx}`}>
                            <circle cx={rx} cy={ry} r="10" fill={fill} fillOpacity={w.admissible ? 0.25 : 0.15} stroke={fill} strokeWidth="1.3" />
                            <text x={rx} y={ry + 3} textAnchor="middle" fill="#e2e8f0" fontSize="8" fontFamily="monospace">
                              {bits}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                    <div className="mt-1 text-[10px] font-mono text-slate-400 text-center">
                      Cyjan = TT · Szmaragd = FF · Czerwony = Kontrprzykład (TF/FT)
                    </div>
                  </div>

                  {/* Verdict & Signatures */}
                  <div className="md:col-span-7 space-y-2.5 text-xs font-mono">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="border border-slate-800 bg-[#07090e] p-2.5">
                        <div className="text-[10px] text-slate-500">WERDYKT</div>
                        <div
                          className={`mt-0.5 text-sm font-semibold ${
                            dualResult.data.verdict === 'EQUIVALENT'
                              ? 'text-emerald-400'
                              : dualResult.data.verdict === 'CONFLICT'
                                ? 'text-rose-400'
                                : 'text-amber-300'
                          }`}
                        >
                          {dualResult.data.verdict}
                        </div>
                      </div>
                      <div className="border border-slate-800 bg-[#07090e] p-2.5">
                        <div className="text-[10px] text-slate-500">GLOBALNA RÓWNOWAŻNOŚĆ</div>
                        <div className="mt-0.5 text-sm font-semibold text-white">
                          {dualResult.data.globalEquivalent ? 'TAK (2ⁿ/2ⁿ)' : 'NIE'}
                        </div>
                      </div>
                    </div>

                    <div className="border border-slate-800 bg-[#07090e] p-2.5 space-y-1">
                      <div>
                        <span className="text-slate-500">L = </span>
                        <span className="text-white">{dualResult.data.left}</span>
                      </div>
                      <div>
                        <span className="text-slate-500">R = </span>
                        <span className="text-cyan-300">{dualResult.data.right}</span>
                        {dualResult.data.synthesizedSide && (
                          <span className="text-slate-500"> (zsyntetyzowano: {dualResult.data.synthesizedSide})</span>
                        )}
                      </div>
                      <div>
                        <span className="text-slate-500">Sygnatury: </span>
                        <span className="text-slate-200 tabular-nums">
                          {dualResult.data.signatures.left} / {dualResult.data.signatures.right}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 border border-slate-800 bg-[#07090e] text-center tabular-nums">
                      {(['TT', 'TF', 'FT', 'FF'] as const).map((sec) => (
                        <div key={sec} className="p-2 border-r last:border-r-0 border-slate-800">
                          <div className="text-[10px] text-slate-500">{sec}</div>
                          <div className="text-sm font-semibold text-white">
                            {dualResult.data!.fullSphere.admittedSectors[sec]}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="border border-slate-800 bg-[#07090e] p-2.5 text-[11px] text-slate-300">
                      <div>
                        <span className="text-slate-500">Kanoniczna DNF: </span>
                        <span className="text-cyan-200 break-all">{dualResult.data.canonicalEquivalent}</span>
                      </div>
                      {dualResult.data.counterexamples.length > 0 && (
                        <div className="mt-1 text-rose-300">
                          Kontrprzykład: {JSON.stringify(dualResult.data.counterexamples[0].values)}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </section>

          {/* Right: Interactive Discovery Session (Atomic Contradiction Rejection + Ouroboros) */}
          <section className="lg:col-span-5 border border-slate-800 bg-[#0d1118] flex flex-col">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  Sesja Discovery · Samouczenie Kₙ₊₁ = Kₙ ∪ V(R(Kₙ))
                </h2>
                <p className="text-xs font-mono text-slate-400">
                  Atomowe odrzucanie sprzeczności i pytanie Ouroboros q*
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSessionClauses([['!P', 'Q']]);
                  setSessionNotice('Zresetowano sesję do przesłanki (!P ∨ Q).');
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono border border-slate-700 bg-[#07090e] text-slate-300 hover:border-cyan-500 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            </div>

            <div className="p-4 space-y-4 text-xs font-mono">
              <div className="border border-slate-800 bg-[#07090e] p-3 space-y-2">
                <div className="text-[10px] uppercase text-slate-500">Aktywne klauzule w pamięci sesji</div>
                <div className="flex flex-wrap gap-1.5">
                  {sessionClauses.length === 0 ? (
                    <span className="text-slate-400">Brak klauzul (tryb ZERO_OPERATOR_DATA)</span>
                  ) : (
                    sessionClauses.map((c, idx) => (
                      <span key={`cl-${idx}`} className="px-2 py-0.5 border border-slate-700 bg-[#0d1118] text-cyan-200">
                        ({c.join(' ∨ ')})
                      </span>
                    ))
                  )}
                </div>
                <div className="pt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleObserveClause(['P'], 'P')}
                    className="px-2.5 py-1.5 border border-cyan-500/50 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                  >
                    + Obserwuj P
                  </button>
                  <button
                    type="button"
                    onClick={() => handleObserveClause(['!Q'], '!Q')}
                    className="px-2.5 py-1.5 border border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 cursor-pointer"
                  >
                    + Obserwuj !Q (test sprzeczności)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSessionClauses([]);
                      setSessionNotice('Tryb ZERO_OPERATOR_DATA: wszystkie 4 modele dopuszczalne, 0 faktów empirycznych.');
                    }}
                    className="px-2.5 py-1.5 border border-slate-700 bg-[#0d1118] text-slate-300 hover:border-slate-500 cursor-pointer"
                  >
                    Wyczyść do 0 danych
                  </button>
                </div>
              </div>

              <div className="border border-slate-800 bg-[#07090e] p-3 text-slate-200">
                {sessionNotice}
              </div>

              <div className="grid grid-cols-3 border border-slate-800 bg-[#07090e] text-center tabular-nums">
                <div className="p-2.5 border-r border-slate-800">
                  <div className="text-[10px] text-slate-500">MODELE</div>
                  <div className="text-sm font-semibold text-white">
                    {discoverySnapshot.admissibleWorlds} / {discoverySnapshot.totalWorlds}
                  </div>
                </div>
                <div className="p-2.5 border-r border-slate-800">
                  <div className="text-[10px] text-slate-500">STOP REASON</div>
                  <div className="text-xs font-semibold text-cyan-300 mt-0.5">{discoverySnapshot.stopReason}</div>
                </div>
                <div className="p-2.5">
                  <div className="text-[10px] text-slate-500">OUROBOROS q*</div>
                  <div className="text-sm font-semibold text-amber-300">
                    {discoverySnapshot.nextQuestion ? `${discoverySnapshot.nextQuestion.symbol}?` : 'FIXED'}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 max-h-56 overflow-y-auto border border-slate-800 bg-[#07090e] p-3">
                <div className="text-[10px] uppercase text-slate-500">Wybrane hipotezy (KNOWN / EXCLUDED / HOLD)</div>
                {discoverySnapshot.hypotheses.slice(0, 12).map((h) => (
                  <div key={h.expression} className="flex items-center justify-between gap-2 py-0.5 border-b border-slate-800/60 last:border-b-0">
                    <span className="text-slate-200">{h.expression}</span>
                    <span
                      className={
                        h.status === 'KNOWN'
                          ? 'text-emerald-400 font-semibold'
                          : h.status === 'EXCLUDED'
                            ? 'text-rose-400'
                            : 'text-amber-300'
                      }
                    >
                      {h.status} ({h.support}/{h.against})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: DATA RECOVERY & SPHERICAL INDEX                                */}
      {/* ===================================================================== */}
      {activeTab === 'recovery' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Catalog Anchor (Badanie A) + XOR Erasure (Badanie B) */}
            <section className="lg:col-span-6 border border-slate-800 bg-[#0d1118] p-4 space-y-4">
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  Badanie A · Kotwica Katalogowa S(b, 0) i Kolizja HOLD
                </h2>
                <p className="text-xs font-mono text-slate-400">
                  Jeden bajt jest indeksem istniejącego katalogu, nie kompresją dowolnego pliku.
                </p>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {DEMO_CATALOG_FILES.map((file) => (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() => setSelectedAnchorByte(file.firstByte)}
                    className={`px-2.5 py-1.5 text-xs font-mono border cursor-pointer tabular-nums ${
                      selectedAnchorByte === file.firstByte
                        ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200 font-semibold'
                        : 'border-slate-800 bg-[#07090e] text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    0x{toHexByte(file.firstByte)} · {file.id}
                  </button>
                ))}
              </div>

              <label className="flex items-center gap-2 text-xs font-mono text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeCollision}
                  onChange={(e) => setIncludeCollision(e.target.checked)}
                  className="accent-cyan-500"
                />
                <span>Dodaj kolizyjny plik z bajtem 0x50 (negatywna próba kontrolna → HOLD)</span>
              </label>

              <div className="border border-slate-800 bg-[#07090e] p-3 text-xs font-mono space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Status wyszukiwania (0x{toHexByte(selectedAnchorByte)}):</span>
                  <span
                    className={
                      catalogRecovery.status === 'RECOVERED'
                        ? 'text-emerald-400 font-semibold'
                        : 'text-amber-300 font-semibold'
                    }
                  >
                    {catalogRecovery.status}
                  </span>
                </div>
                <div className="text-slate-300">
                  Kandydaci ({catalogRecovery.candidates.length}): {catalogRecovery.candidates.join(', ')}
                </div>
                <div className="text-slate-400">
                  Odzyskane bajty:{' '}
                  {catalogRecovery.bytes
                    ? Array.from(catalogRecovery.bytes).map(toHexByte).join(' ')
                    : 'null (brak zgadywania przy niejednoznaczności)'}
                </div>
              </div>

              {/* Badanie B: Interactive XOR Block */}
              <div className="pt-4 border-t border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-white">
                      Badanie B · Rekonstrukcja XOR jednego braku w bloku
                    </h3>
                    <p className="text-[11px] font-mono text-slate-400">
                      Kliknij bajt, aby przełączyć stan: OK → ?? (utrata) → BŁĄD (korupcja). Parzystość XOR: 0x
                      {toHexByte(xorEvaluation.parity)}.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setXorStates(['ok', 'ok', 'erased', 'ok', 'ok', 'ok', 'ok', 'ok'])}
                    className="px-2 py-1 text-[11px] font-mono border border-slate-700 bg-[#07090e] text-slate-300 hover:border-cyan-500 cursor-pointer"
                  >
                    Reset XOR
                  </button>
                </div>

                <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 font-mono text-xs tabular-nums">
                  {XOR_INITIAL_BLOCK.map((orig, i) => {
                    const st = xorStates[i];
                    const nextState = st === 'ok' ? 'erased' : st === 'erased' ? 'corrupted' : 'ok';
                    return (
                      <button
                        key={`xor-${i}`}
                        type="button"
                        aria-label={`Bajt ${i} stan ${st}`}
                        onClick={() => {
                          setXorStates((prev) => prev.map((v, idx) => (idx === i ? nextState : v)));
                        }}
                        className={`p-2 border text-center cursor-pointer transition-colors ${
                          st === 'erased'
                            ? 'border-amber-400 bg-amber-500/15 text-amber-200 font-bold'
                            : st === 'corrupted'
                              ? 'border-rose-500 bg-rose-500/15 text-rose-200 font-bold'
                              : 'border-slate-700 bg-[#07090e] text-slate-200 hover:border-cyan-500'
                        }`}
                      >
                        <div className="text-[9px] text-slate-500">b[{i}]</div>
                        <div>{st === 'erased' ? '??' : st === 'corrupted' ? toHexByte(orig ^ 0xff) : toHexByte(orig)}</div>
                      </button>
                    );
                  })}
                </div>

                <div className="border border-slate-800 bg-[#07090e] p-3 text-xs font-mono flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-slate-400">Wynik XOR: </span>
                    <span
                      className={
                        xorEvaluation.recovery.status === 'RECOVERED'
                          ? 'text-emerald-400 font-semibold'
                          : xorEvaluation.recovery.status === 'HOLD'
                            ? 'text-amber-300 font-semibold'
                            : 'text-rose-400 font-semibold'
                      }
                    >
                      {xorEvaluation.recovery.status}
                    </span>
                  </div>
                  <div className="text-slate-300 tabular-nums">
                    {xorEvaluation.recovery.bytes
                      ? `Odtworzony blok: ${Array.from(xorEvaluation.recovery.bytes).map(toHexByte).join(' ')}`
                      : xorEvaluation.recovery.status === 'HOLD'
                        ? 'HOLD: ≥2 brakujące bajty — pojedynczy XOR nie wystarcza'
                        : 'CONFLICT: niespójna parzystość nietkniętego bloku'}
                  </div>
                </div>
              </div>
            </section>

            {/* Spherical Index ACBDEF + Affine Generator & 256^(N-1) Bound */}
            <section className="lg:col-span-6 border border-slate-800 bg-[#0d1118] p-4 space-y-4">
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  Indeks Sferyczny 360° (ACBDEF) & Składanie Fragmentów
                </h2>
                <p className="text-xs font-mono text-slate-400">
                  θᵢ = 360° · i / N · zachowuje niealfabetyczną kolejność wejściową i pełny obieg w przód/wstecz
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="sm:col-span-2">
                  <label htmlFor="ars-idx-seq" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                    Sekwencja wejściowa
                  </label>
                  <input
                    id="ars-idx-seq"
                    type="text"
                    value={indexSeqInput}
                    onChange={(e) => setIndexSeqInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#07090e] border border-slate-700 text-white"
                  />
                </div>
                <div>
                  <label htmlFor="ars-idx-anchor" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                    Kotwica
                  </label>
                  <input
                    id="ars-idx-anchor"
                    type="text"
                    value={indexAnchorInput}
                    onChange={(e) => setIndexAnchorInput(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#07090e] border border-slate-700 text-white"
                  />
                </div>
              </div>

              {sphericalIndexState.data && (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                  <div className="sm:col-span-5 border border-slate-800 bg-[#07090e] p-2 flex justify-center">
                    <svg
                      viewBox="0 0 200 200"
                      className="w-44 h-44"
                      role="img"
                      aria-label="Okrąg Indeksu Sferycznego 360 stopni"
                    >
                      <circle cx="100" cy="100" r="70" fill="none" stroke="#1e293b" strokeWidth="1.5" />
                      <circle cx="100" cy="100" r="18" fill="#0d1118" stroke="#06b6d4" strokeWidth="1.2" />
                      <text x="100" y="104" textAnchor="middle" fill="#67e8f9" fontSize="10" fontFamily="monospace">
                        0D
                      </text>
                      {sphericalIndexState.data.sequence.slice(0, 12).map((item, idx, arr) => {
                        const angleRad = (idx / arr.length) * Math.PI * 2 - Math.PI / 2;
                        const x = 100 + Math.cos(angleRad) * 70;
                        const y = 100 + Math.sin(angleRad) * 70;
                        const isAnchor = sphericalIndexState.data!.occurrences.some(
                          (occ) => occ.index === idx
                        );
                        return (
                          <g key={`ring-${idx}`}>
                            <line
                              x1="100"
                              y1="100"
                              x2={x}
                              y2={y}
                              stroke={isAnchor ? '#06b6d4' : '#334155'}
                              strokeWidth={isAnchor ? 1.5 : 0.8}
                              strokeDasharray={isAnchor ? undefined : '2 3'}
                            />
                            <circle
                              cx={x}
                              cy={y}
                              r="13"
                              fill={isAnchor ? '#06b6d4' : '#0d1118'}
                              stroke={isAnchor ? '#67e8f9' : '#475569'}
                              strokeWidth="1.4"
                            />
                            <text
                              x={x}
                              y={y + 3.5}
                              textAnchor="middle"
                              fill={isAnchor ? '#020617' : '#e2e8f0'}
                              fontSize="10"
                              fontWeight={isAnchor ? 'bold' : 'normal'}
                              fontFamily="monospace"
                            >
                              {item.slice(0, 3)}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                  <div className="sm:col-span-7 border border-slate-800 bg-[#07090e] p-3 text-xs font-mono space-y-1.5">
                    <div>
                      <span className="text-slate-500">Status: </span>
                      <span className={sphericalIndexState.data.found ? 'text-emerald-400' : 'text-rose-400'}>
                        {sphericalIndexState.data.found ? 'ZNALEZIONO' : 'BRAK W ZBIORZE'}
                      </span>
                    </div>
                    {sphericalIndexState.data.found && (
                      <>
                        <div>
                          <span className="text-slate-500">Pozycja / Kąt: </span>
                          <span className="text-cyan-300 tabular-nums">
                            {sphericalIndexState.data.occurrences
                              .map((occ) => `${occ.position}/${sphericalIndexState.data!.sequence.length}`)
                              .join(', ')}{' '}
                            ·{' '}
                            {sphericalIndexState.data.occurrences
                              .map((occ) => `${occ.angleDeg.toFixed(1)}°`)
                              .join(', ')}
                          </span>
                        </div>
                        <div className="text-slate-200">
                          <span className="text-slate-500">Wstecz: </span>
                          {sphericalIndexState.data.backward.join(' → ') || 'brak'}
                        </div>
                        <div className="text-slate-200">
                          <span className="text-slate-500">W przód: </span>
                          {sphericalIndexState.data.forward.join(' → ') || 'brak'}
                        </div>
                        <div className="text-slate-300">
                          <span className="text-slate-500">Obieg 360°: </span>
                          {sphericalIndexState.data.cyclicForward.join(' → ')}
                        </div>
                      </>
                    )}
                    <div className="pt-1.5 border-t border-slate-800 text-[11px] text-slate-400">
                      Składanie fragmentów (A→C→B + B→D→E + E→F→G):{' '}
                      <span className="text-cyan-200">{stitchedFragments.sequence?.join(' → ')}</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Badanie C & D: Affine Generator & Ambiguity Bound */}
              <div className="pt-4 border-t border-slate-800 space-y-3">
                <h3 className="font-display text-sm font-semibold text-white">
                  Badanie C i D · Generator Afiniczny f[i]=(s+i·d) mod 256 & Granica 256^(N−1)
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                  <div>
                    <label htmlFor="ars-aff-byte" className="block text-[10px] text-slate-400 mb-1">
                      Bajt b (0..255)
                    </label>
                    <input
                      id="ars-aff-byte"
                      type="number"
                      min={0}
                      max={255}
                      value={affineAnchor}
                      onChange={(e) => setAffineAnchor(Math.max(0, Math.min(255, Number(e.target.value) || 0)))}
                      className="w-full px-2 py-1 bg-[#07090e] border border-slate-700 text-white tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="ars-aff-step" className="block text-[10px] text-slate-400 mb-1">
                      Krok d (0..255)
                    </label>
                    <input
                      id="ars-aff-step"
                      type="number"
                      min={0}
                      max={255}
                      value={affineStep}
                      onChange={(e) => setAffineStep(Math.max(0, Math.min(255, Number(e.target.value) || 0)))}
                      className="w-full px-2 py-1 bg-[#07090e] border border-slate-700 text-white tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="ars-aff-off" className="block text-[10px] text-slate-400 mb-1">
                      Pozycja j
                    </label>
                    <input
                      id="ars-aff-off"
                      type="number"
                      min={0}
                      max={Math.max(0, affineLength - 1)}
                      value={affineOffset}
                      onChange={(e) => setAffineOffset(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-2 py-1 bg-[#07090e] border border-slate-700 text-white tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="ars-ambig-n" className="block text-[10px] text-slate-400 mb-1">
                      Długość N (granica)
                    </label>
                    <input
                      id="ars-ambig-n"
                      type="number"
                      min={1}
                      max={1024}
                      value={ambigLength}
                      onChange={(e) => {
                        const next = Math.max(1, Math.min(1024, Number(e.target.value) || 1));
                        setAmbigLength(next);
                        setAffineLength(Math.min(next, 64));
                      }}
                      className="w-full px-2 py-1 bg-[#07090e] border border-slate-700 text-white tabular-nums"
                    />
                  </div>
                </div>
                <div className="border border-slate-800 bg-[#07090e] p-3 text-xs font-mono space-y-1.5">
                  <div className="text-slate-300 break-all">
                    <span className="text-slate-500">Zrekonstruowany prefiks afiniczny: </span>
                    <span className="text-cyan-300">{affinePreview.bytes.map(toHexByte).join(' ')}</span>
                  </div>
                  <div className="text-amber-300 break-all">
                    <span className="text-slate-500">Bez reguły (1 bajt dla N={ambigLength} B): </span>
                    {ambiguityCandidates.exact && ambiguityCandidates.digits <= 48
                      ? `${ambiguityCandidates.exact} kandydatów`
                      : `256^${ambigLength - 1} (${ambiguityCandidates.digits} cyfr dziesiętnych)`}
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: DIGITAL REASONER & VIRTUAL 1 QB                                */}
      {/* ===================================================================== */}
      {activeTab === 'reasoner' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Digital Reasoner Workbench */}
            <section className="lg:col-span-7 border border-slate-800 bg-[#0d1118] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold text-white">
                    Digital Reasoner · Dokładne Ułamki BigInt i Forward Chaining
                  </h2>
                  <p className="text-xs font-mono text-slate-400">
                    13 reguł z pełnym pochodzeniem (rule, inputs, basis), detekcją sprzeczności i klauzulami HOLD
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {REASONER_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setReasonerJson(preset.json)}
                      className="px-2.5 py-1 text-[11px] font-mono border border-slate-700 bg-[#07090e] text-slate-300 hover:border-cyan-500 hover:text-cyan-200 cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="ars-reasoner-json" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Wejściowe fakty JSON (bez floatów binarnych — dokładne ułamki)
                </label>
                <textarea
                  id="ars-reasoner-json"
                  rows={5}
                  value={reasonerJson}
                  onChange={(e) => setReasonerJson(e.target.value)}
                  className="w-full p-2.5 text-xs font-mono bg-[#07090e] border border-slate-700 text-cyan-200 focus:border-cyan-500 focus:outline-none"
                />
              </div>

              {reasonerOutput.error ? (
                <div className="p-3 border border-rose-500/40 bg-rose-500/10 text-xs font-mono text-rose-300">
                  {reasonerOutput.error}
                </div>
              ) : reasonerOutput.data ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border border-slate-800 bg-[#07090e] px-3 py-2 text-xs font-mono">
                    <div>
                      <span className="text-slate-500">Werdykt: </span>
                      <span
                        className={
                          reasonerOutput.data.verdict === 'CONSISTENT'
                            ? 'text-emerald-400 font-semibold'
                            : 'text-rose-400 font-semibold'
                        }
                      >
                        {reasonerOutput.data.verdict}
                      </span>
                    </div>
                    <div className="text-slate-400">
                      Fakty: {Object.keys(reasonerOutput.data.facts).length} · Konflikty:{' '}
                      {reasonerOutput.data.conflicts.length}
                    </div>
                  </div>

                  {reasonerOutput.data.conflicts.length > 0 && (
                    <div className="border border-rose-500/40 bg-rose-500/10 p-3 text-xs font-mono text-rose-200 space-y-1">
                      {reasonerOutput.data.conflicts.map((c, idx) => (
                        <div key={`conf-${idx}`}>
                          CONFLICT [{c.rule}] dla <strong>{c.target}</strong>: podano {c.given_or_derived}, reguła
                          wylicza {c.rule_result}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="max-h-60 overflow-y-auto border border-slate-800">
                    <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                      <thead>
                        <tr className="bg-[#07090e] border-b border-slate-800 text-[10px] uppercase text-slate-400">
                          <th className="px-3 py-2">Własność</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">Wartość dokładna</th>
                          <th className="px-3 py-2">Reguła</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(reasonerOutput.data.facts).map(([key, prov]) => (
                          <tr key={key} className="border-b border-slate-800/70 last:border-b-0">
                            <td className="px-3 py-1.5 text-slate-200">{key}</td>
                            <td
                              className={`px-3 py-1.5 ${
                                prov.status === 'DERIVED' ? 'text-cyan-300' : 'text-slate-400'
                              }`}
                            >
                              {prov.status}
                            </td>
                            <td className="px-3 py-1.5 text-white break-all">{prov.value}</td>
                            <td className="px-3 py-1.5 text-slate-400">{prov.rule ?? 'wejście'}</td>
                          </tr>
                        ))}
                        {Object.keys(reasonerOutput.data.facts).length === 0 && (
                          <tr>
                            <td colSpan={4} className="px-3 py-3 text-slate-400">
                              Brak faktów wejściowych — wszystkie hipotezy empiryczne pozostają w stanie HOLD.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </section>

            {/* Right: PRINCIPLES_ONLY (0 observations) + Virtual 1 QB Descriptor */}
            <section className="lg:col-span-5 space-y-6">
              <div className="border border-slate-800 bg-[#0d1118] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-base font-semibold text-white">
                      Tryb PRINCIPLES_ONLY (observations_used = 0)
                    </h2>
                    <p className="text-[11px] font-mono text-slate-400">
                      Odpytywanie wyłącznie zasad świata cyfrowego bez otwierania plików i sieci
                    </p>
                  </div>
                  <select
                    aria-label="Temat zasad cyfrowych"
                    value={principlesTopic}
                    onChange={(e) => setPrinciplesTopic(e.target.value as 'all' | PrincipleTopic)}
                    className="px-2 py-1 text-xs font-mono bg-[#07090e] border border-slate-700 text-cyan-200"
                  >
                    <option value="all">Wszystkie tematy</option>
                    <option value="compression">compression</option>
                    <option value="copy">copy</option>
                    <option value="media">media</option>
                    <option value="virtual">virtual</option>
                    <option value="logic">logic</option>
                  </select>
                </div>

                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {Object.entries(principlesOutput.topics).map(([topicName, items]) =>
                    items.map((entry) => (
                      <div key={`${topicName}-${entry.rule}`} className="border border-slate-800 bg-[#07090e] p-2.5 text-xs">
                        <div className="flex items-center justify-between font-mono text-[11px]">
                          <span className="text-cyan-300 font-semibold">{entry.rule}</span>
                          <span className="text-slate-500 uppercase">{topicName}</span>
                        </div>
                        <div className="mt-1 font-mono text-white">{entry.statement}</div>
                        <div className="mt-0.5 text-slate-400">{entry.implication}</div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Virtual 1 QB Descriptor */}
              <div className="border border-slate-800 bg-[#0d1118] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-white">
                      Wirtualny 1 QB · Deskryptor {virtualQbState.descriptorBytes} B
                    </h3>
                    <p className="text-[11px] font-mono text-slate-400">
                      f(i) = b dla 0 ≤ i &lt; 10³⁰ B · odczyt dowolnego wycinka bez alokacji dysku
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setVirtualSeedMode('empty')}
                      className={`px-2 py-1 text-[11px] font-mono border cursor-pointer ${
                        virtualSeedMode === 'empty'
                          ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                          : 'border-slate-700 bg-[#07090e] text-slate-400'
                      }`}
                    >
                      0 B (151 B)
                    </button>
                    <button
                      type="button"
                      onClick={() => setVirtualSeedMode('one')}
                      className={`px-2 py-1 text-[11px] font-mono border cursor-pointer ${
                        virtualSeedMode === 'one'
                          ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                          : 'border-slate-700 bg-[#07090e] text-slate-400'
                      }`}
                    >
                      1 B 0x42 (152 B)
                    </button>
                  </div>
                </div>

                <pre className="p-2.5 bg-[#07090e] border border-slate-800 text-[11px] font-mono text-slate-300 overflow-x-auto">
                  {virtualQbState.serialized}
                </pre>

                <div>
                  <label htmlFor="ars-vqb-offset" className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                    Offset odczytu wycinka 16 B (BigInt 0 .. 10³⁰−1)
                  </label>
                  <input
                    id="ars-vqb-offset"
                    type="text"
                    value={virtualOffset}
                    onChange={(e) => setVirtualOffset(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#07090e] border border-slate-700 text-white tabular-nums"
                  />
                  <div className="mt-1.5 text-[11px] font-mono text-cyan-300 break-all">
                    {virtualQbState.sliceError ? (
                      <span className="text-rose-300">{virtualQbState.sliceError}</span>
                    ) : (
                      `HEX [16 B]: ${virtualQbState.sliceHex}`
                    )}
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Monograph Benchmarks Ledger */}
          <section className="border border-slate-800 bg-[#0d1118] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-white">
                Zestawienie rzeczywistych pomiarów i eksperymentów monografii ARS-360
              </h3>
              <span className="text-[11px] font-mono text-slate-400">
                Linux/ext4 · Node 24 · Python · FFmpeg 7.1.6 · jawne granice interpretacji
              </span>
            </div>
            <div className="overflow-x-auto border border-slate-800">
              <table className="w-full text-left border-collapse text-xs font-mono">
                <thead>
                  <tr className="bg-[#07090e] border-b border-slate-800 text-[10px] uppercase text-slate-400">
                    <th className="px-3 py-2">Moduł</th>
                    <th className="px-3 py-2">Eksperyment</th>
                    <th className="px-3 py-2">Wynik</th>
                    <th className="px-3 py-2">Weryfikacja</th>
                    <th className="px-3 py-2">Granica potwierdzenia</th>
                  </tr>
                </thead>
                <tbody>
                  {BENCHMARK_ROWS.map((row) => (
                    <tr key={row.module} className="border-b border-slate-800/70 last:border-b-0">
                      <td className="px-3 py-2 text-cyan-300 font-semibold whitespace-nowrap">{row.module}</td>
                      <td className="px-3 py-2 text-slate-200">{row.experiment}</td>
                      <td className="px-3 py-2 text-white tabular-nums whitespace-nowrap">{row.metric}</td>
                      <td className="px-3 py-2 text-emerald-400 whitespace-nowrap">{row.verified}</td>
                      <td className="px-3 py-2 text-slate-400">{row.limit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: PDF DELIVERABLE & EPISTEMIC LIMITS                             */}
      {/* ===================================================================== */}
      {activeTab === 'pdf' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8">
              <PdfProjectWidget
                data={{ ...integratedPdfData, sections: integratedPdfData.sections ?? [] }}
              />
            </div>

            <aside className="lg:col-span-4 border border-slate-800 bg-[#0d1118] p-4 space-y-4">
              <div className="flex items-center gap-2 text-cyan-300">
                <ShieldCheck className="w-4 h-4" />
                <h2 className="font-display text-sm font-semibold text-white">
                  Co udowodniono, a czego nie
                </h2>
              </div>

              <div className="space-y-2.5 text-xs text-slate-300 leading-relaxed">
                <div className="border border-slate-800 bg-[#07090e] p-3">
                  <div className="font-mono text-[11px] text-emerald-400 mb-1">UDOWODNIONO LOKALNIE</div>
                  <ul className="space-y-1 list-disc list-inside text-slate-300">
                    <li>Brak ostatniego wyrazu w skali Uₙ = 10^(3n) B i Vₙ = 2^(10n) B (ℵ₀).</li>
                    <li>Dokładną enumerację 2ⁿ modeli (Discovery) i syntezę L↔R (Dual Sphere).</li>
                    <li>Odzyskiwanie bajtów z jawną bazą, parzystością XOR lub regułą afiniczną.</li>
                    <li>Wnioskowanie z reguł cyfrowych bez obserwacji (PRINCIPLES_ONLY).</li>
                  </ul>
                </div>

                <div className="border border-slate-800 bg-[#07090e] p-3">
                  <div className="font-mono text-[11px] text-amber-300 mb-1 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>GRANICE POTWIERDZENIA</span>
                  </div>
                  <ul className="space-y-1 list-disc list-inside text-slate-400">
                    <li>1 izolowany bajt bez bazy/reguły ma 256^(N−1) kandydatów.</li>
                    <li>Deskryptor 152 B opisuje wzorzec powtarzany, nie fizyczny dysk 1 QB.</li>
                    <li>Skalowanie 8K/16K interpoluje piksele — nie odzyskuje utraconego detalu.</li>
                    <li>Zbiór liczb rzeczywistych R pozostaje nieprzeliczalny.</li>
                  </ul>
                </div>

                <div className="border border-slate-800 bg-[#07090e] p-3 font-mono text-[11px] space-y-1.5">
                  <div className="text-slate-400 uppercase">Komendy czatu (bez API):</div>
                  <div className="text-cyan-300">ars odkryj</div>
                  <div className="text-cyan-300">ars dual &#123;"left":"P =&gt; Q"&#125;</div>
                  <div className="text-cyan-300">ars infinity &#123;"family":"decimal-bytes","index":"9","count":5&#125;</div>
                  <div className="text-cyan-300">ars zasady all</div>
                  <div className="text-cyan-300">ars indeks ACBDEF D</div>
                  <div className="text-cyan-300">ars projekt pdf</div>
                </div>
              </div>
            </aside>
          </div>
        </div>
      )}
    </div>
  );
};
