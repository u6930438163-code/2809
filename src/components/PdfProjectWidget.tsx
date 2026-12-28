import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FileText,
  Loader2,
  Square,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  sanitizeMarkdownUrl,
  type PdfProjectWidgetData,
} from '../utils/interactiveBlockParser';
import {
  downloadPdfBytes,
  formatPolishNoun,
  formatPolishPages,
  generateBastillaPdfDocument,
  parseMarkdownToPdfBlocks,
  type PdfReportData,
} from '../utils/pdfGenerator2809';

interface PdfProjectWidgetProps {
  data: PdfProjectWidgetData;
}

export const PdfProjectWidget: React.FC<PdfProjectWidgetProps> = ({ data }) => {
  const [isCompiling, setIsCompiling] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [downloadMeta, setDownloadMeta] = useState<{
    pageCount: number;
    sizeBytes: number;
    usedUnicodeFonts: boolean;
    filename: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const stats = useMemo(() => {
    const parsedMd = data.markdownContent ? parseMarkdownToPdfBlocks(data.markdownContent) : null;
    const sectionsCount = data.sections.length + (parsedMd ? parsedMd.sections.length : 0);
    const tablesCount = (data.tables?.length ?? 0) + (parsedMd ? parsedMd.tables.length : 0);
    const checklistCount =
      (data.checklist?.items.length ?? 0) + (parsedMd ? parsedMd.checklistItems.length : 0);
    const codeBlocksCount = (data.codeBlocks?.length ?? 0) + (parsedMd ? parsedMd.codeBlocks.length : 0);
    return { sectionsCount, tablesCount, checklistCount, codeBlocksCount };
  }, [data]);

  const effectivePageCount = downloadMeta?.pageCount ?? data.pageCount;

  const handleDownload = async () => {
    if (isCompiling) return;
    setIsCompiling(true);
    setErrorMsg(null);
    try {
      const reportData: PdfReportData = {
        title: data.title,
        subtitle: data.subtitle,
        filename: data.filename,
        author: data.author,
        category: data.category,
        version: data.version,
        timestamp: data.timestamp,
        summary: data.summary,
        tags: data.tags,
        metrics: data.metrics,
        sections: data.sections,
        tables: data.tables,
        checklist: data.checklist,
        codeBlocks: data.codeBlocks,
        markdownContent: data.markdownContent,
        pageBreakPerSection: data.pageBreakPerSection,
      };
      const result = await generateBastillaPdfDocument(reportData);
      downloadPdfBytes(result.bytes, result.filename);
      setDownloadMeta({
        pageCount: result.pageCount,
        sizeBytes: result.sizeBytes,
        usedUnicodeFonts: result.usedUnicodeFonts,
        filename: result.filename,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Nie udało się skompilować pliku PDF.');
    } finally {
      setIsCompiling(false);
    }
  };

  return (
    <section
      data-testid="pdf-project-widget"
      aria-label={`Dokument PDF: ${data.title}`}
      className="border border-cyan-800/70 bg-[#070b13] my-2.5 overflow-hidden"
    >
      {/* Header bar */}
      <div className="px-3.5 sm:px-4 py-3 border-b border-slate-800 bg-[#0b111d] flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div className="w-9 h-9 border border-cyan-500/40 bg-cyan-950/50 flex items-center justify-center shrink-0 mt-0.5">
            <FileText className="w-4.5 h-4.5 text-cyan-300" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-cyan-300/90 uppercase tracking-wider">
              <span>{data.category || 'Dokument PDF A4'}</span>
              {data.version && <span className="text-slate-400">· {data.version}</span>}
              <span className="text-emerald-400">· UTF-8 PL</span>
            </div>
            <h4 className="font-display text-sm sm:text-base font-semibold text-white mt-0.5 break-words">
              {data.title}
            </h4>
            {data.subtitle && (
              <p className="text-xs text-slate-400 mt-0.5 leading-snug">{data.subtitle}</p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowPreview((prev) => !prev)}
            aria-expanded={showPreview}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-mono border border-slate-700 bg-[#0d1422] text-slate-200 hover:border-cyan-500 hover:text-cyan-200 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{showPreview ? 'Ukryj podgląd' : 'Podgląd'}</span>
            {showPreview ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={isCompiling}
            data-testid="pdf-download-button"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isCompiling ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Kompilowanie PDF…</span>
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5" />
                <span>Pobierz PDF</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Metadata strip & summary */}
      <div className="px-3.5 sm:px-4 py-3 space-y-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-slate-400 tabular-nums">
          <span className="text-slate-200">{data.filename}</span>
          {effectivePageCount && effectivePageCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-cyan-300 font-semibold">{formatPolishPages(effectivePageCount)}</span>
            </>
          )}
          {stats.sectionsCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{formatPolishNoun(stats.sectionsCount, 'sekcja', 'sekcje', 'sekcji')}</span>
            </>
          )}
          {stats.tablesCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{formatPolishNoun(stats.tablesCount, 'tabela', 'tabele', 'tabel')}</span>
            </>
          )}
          {stats.codeBlocksCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{formatPolishNoun(stats.codeBlocksCount, 'blok kodu', 'bloki kodu', 'bloków kodu')}</span>
            </>
          )}
        </div>

        {data.summary && (
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed border-l-2 border-cyan-500/70 pl-3">
            {data.summary}
          </p>
        )}

        {downloadMeta && (
          <div
            role="status"
            data-testid="pdf-download-status"
            className="flex items-center gap-2 text-xs font-mono text-emerald-300 bg-emerald-950/30 border border-emerald-800/70 px-3 py-2"
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>
              Skompilowano i pobrano {downloadMeta.filename} ({formatPolishPages(downloadMeta.pageCount)},{' '}
              {(downloadMeta.sizeBytes / 1024).toFixed(1)} KB
              {downloadMeta.usedUnicodeFonts ? ', fonty UTF-8 PL' : ''}).
            </span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="flex items-center gap-2 text-xs font-mono text-rose-300 bg-rose-950/30 border border-rose-800/70 px-3 py-2"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>Błąd generowania PDF: {errorMsg}</span>
          </div>
        )}
      </div>

      {/* Structured CSP-safe document preview */}
      {showPreview && (
        <div
          data-testid="pdf-structure-preview"
          className="border-t border-slate-800 bg-[#05080f] px-3.5 sm:px-4 py-4 space-y-4 max-h-[540px] overflow-y-auto"
        >
          {data.metrics && data.metrics.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {data.metrics.map((m, idx) => (
                <div key={`${m.label}-${idx}`} className="border border-slate-800 bg-[#0b1019] p-2.5">
                  <div className="text-[11px] text-slate-400">{m.label}</div>
                  <div className="text-sm font-mono font-semibold text-cyan-300 mt-0.5">{m.value}</div>
                  {m.note && <div className="text-[11px] font-mono text-slate-500 mt-0.5">{m.note}</div>}
                </div>
              ))}
            </div>
          )}

          {data.sections.map((sec, idx) => (
            <div key={`${sec.heading}-${idx}`} className="space-y-1.5 border-b border-slate-800/60 pb-3 last:border-b-0">
              <h5 className="font-display text-sm font-semibold text-white">{sec.heading}</h5>
              {sec.body && (
                <div className="text-xs sm:text-sm text-slate-300 leading-relaxed whitespace-pre-line">
                  {sec.body}
                </div>
              )}
              {sec.bullets && sec.bullets.length > 0 && (
                <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm text-slate-300">
                  {sec.bullets.map((b, bi) => (
                    <li key={bi}>{b}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}

          {data.markdownContent && data.markdownContent.trim() && (
            <div className="space-y-2 text-xs sm:text-sm text-slate-200 leading-relaxed border-t border-slate-800/60 pt-3 [&_h1]:font-display [&_h1]:text-base [&_h1]:font-semibold [&_h1]:text-white [&_h2]:font-display [&_h2]:text-sm [&_h2]:font-semibold [&_h2]:text-cyan-200 [&_h3]:text-xs [&_h3]:font-semibold [&_h3]:text-slate-100 [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-slate-800 [&_th]:px-2 [&_th]:py-1 [&_th]:bg-[#0b1019] [&_td]:border [&_td]:border-slate-800 [&_td]:px-2 [&_td]:py-1 [&_pre]:bg-[#090d16] [&_pre]:p-2.5 [&_pre]:border [&_pre]:border-slate-800 [&_pre]:overflow-x-auto">
              <ReactMarkdown remarkPlugins={[remarkGfm]} urlTransform={sanitizeMarkdownUrl}>
                {data.markdownContent.replace(/^---pagebreak---$/gim, '\n---\n')}
              </ReactMarkdown>
            </div>
          )}

          {data.tables &&
            data.tables.map((tbl, ti) => (
              <div key={`${tbl.title || 'tbl'}-${ti}`} className="space-y-1.5">
                {tbl.title && <div className="text-xs font-mono font-semibold text-cyan-300">{tbl.title}</div>}
                <div className="overflow-x-auto border border-slate-800">
                  <table className="w-full text-left text-xs font-mono">
                    <thead className="bg-[#0b1019] text-slate-300 border-b border-slate-800">
                      <tr>
                        {tbl.columns.map((col, ci) => (
                          <th key={ci} className="px-2.5 py-1.5 whitespace-nowrap">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {tbl.rows.map((row, ri) => (
                        <tr key={ri}>
                          {row.map((cell, ci) => (
                            <td key={ci} className="px-2.5 py-1.5 text-slate-200">
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}

          {data.checklist && data.checklist.items.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-mono font-semibold text-cyan-300">
                {data.checklist.title || 'Harmonogram i kamienie milowe'}
              </div>
              <div className="space-y-1">
                {data.checklist.items.map((item, ii) => (
                  <div key={ii} className="flex items-start gap-2 text-xs text-slate-300">
                    {item.done ? (
                      <CheckSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <Square className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <span className="font-medium text-slate-100">{item.label}</span>
                      {item.detail && <span className="text-slate-400"> — {item.detail}</span>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.codeBlocks &&
            data.codeBlocks.map((cb, bi) => (
              <div key={`${cb.title || 'code'}-${bi}`} className="border border-slate-800 bg-[#090d16]">
                <div className="px-2.5 py-1.5 border-b border-slate-800 text-[11px] font-mono text-cyan-300">
                  {cb.title || cb.language || 'Kod'}
                </div>
                <pre className="p-2.5 text-xs font-mono text-slate-200 overflow-x-auto m-0">
                  <code>{cb.code}</code>
                </pre>
              </div>
            ))}
        </div>
      )}
    </section>
  );
};

export default PdfProjectWidget;
