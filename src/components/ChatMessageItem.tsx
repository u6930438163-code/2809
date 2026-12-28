import React, { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  Cpu,
  Download,
  FileDown,
  FileText,
  Loader2,
  Maximize2,
  ZoomIn,
} from 'lucide-react';
import { formatBytes, formatTime, type ChatAttachmentMeta, type ShipMessage } from '../types';
import {
  parseInteractiveMessage,
  sanitizeMarkdownUrl,
} from '../utils/interactiveBlockParser';
import type { FetchedMediaAsset } from '../vpnClient';
import { InteractiveWidgetRenderer } from './InteractiveWidgets';

interface ChatMessageItemProps {
  msg: ShipMessage;
  onTriggerPrompt: (prompt: string) => void;
  disabled: boolean;
  onFetchMedia?: (mediaId: string) => Promise<FetchedMediaAsset>;
  onOpenImageLightbox?: (
    images: ChatAttachmentMeta[],
    index: number,
    openInFullscreen?: boolean
  ) => void;
}

const SAFE_RENDERABLE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

function isRenderableChatImage(att: ChatAttachmentMeta): boolean {
  const mime = (att.mimeType || '').toLowerCase();
  if (SAFE_RENDERABLE_IMAGE_MIMES.has(mime)) return true;
  return att.category === 'image' && Boolean(att.previewDataUrl || att.mediaId);
}

function formatImageFormatLabel(mimeType: string): string {
  const mime = (mimeType || '').toLowerCase();
  if (mime === 'image/png') return 'PNG';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'JPEG';
  if (mime === 'image/webp') return 'WEBP';
  return 'IMG';
}

interface ChatImageCardProps {
  att: ChatAttachmentMeta;
  orderNumber: number;
  showOrderBadge: boolean;
  onFetchMedia?: (mediaId: string) => Promise<FetchedMediaAsset>;
  onOpen: (fullscreen: boolean) => void;
}

const ChatImageCard: React.FC<ChatImageCardProps> = ({
  att,
  orderNumber,
  showOrderBadge,
  onFetchMedia,
  onOpen,
}) => {
  const [asset, setAsset] = useState<FetchedMediaAsset | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    if (!att.mediaId || !onFetchMedia) return;
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    void onFetchMedia(att.mediaId)
      .then((fetched) => {
        if (!cancelled) setAsset(fetched);
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(
            err instanceof Error ? err.message : 'Nie udało się wczytać obrazu przez VPN E2E.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [att.mediaId, onFetchMedia]);

  const imgSrc = asset?.blobUrl || att.previewDataUrl || '';
  const width = asset?.width || att.width;
  const height = asset?.height || att.height;
  const mimeLabel = formatImageFormatLabel(asset?.mimeType || att.mimeType);
  const sizeBytes = asset?.sizeBytes || att.sizeBytes;

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      let url = asset?.blobUrl;
      let fileName = asset?.fileName || att.name || 'obraz.png';
      if (!url && att.mediaId && onFetchMedia) {
        const fetched = await onFetchMedia(att.mediaId);
        setAsset(fetched);
        url = fetched.blobUrl;
        fileName = fetched.fileName || fileName;
      } else if (!url && att.previewDataUrl) {
        url = att.previewDataUrl;
      }
      if (!url) return;
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setDownloading(false);
    }
  };

  return (
    <figure
      data-testid="chat-image-card"
      data-media-id={att.mediaId || att.id}
      className="border border-slate-700/90 bg-[#060910] overflow-hidden max-w-full w-full sm:max-w-[560px]"
    >
      <div className="relative bg-[#04060a] border-b border-slate-800/90 flex items-center justify-center min-h-[140px]">
        {imgSrc ? (
          <button
            type="button"
            onClick={() => onOpen(false)}
            aria-label={`Powiększ obraz ${att.name}`}
            className="block w-full cursor-zoom-in focus:outline-none focus:ring-1 focus:ring-cyan-400"
          >
            <img
              src={imgSrc}
              alt={att.caption || att.name}
              loading="lazy"
              className="w-full max-h-[340px] object-contain mx-auto block"
            />
          </button>
        ) : loading ? (
          <div className="py-10 px-4 flex items-center gap-2 text-xs font-mono text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
            <span>Odszyfrowywanie obrazu VPN E2E…</span>
          </div>
        ) : (
          <div className="py-8 px-4 text-xs font-mono text-rose-300">
            {loadError || 'Brak podglądu obrazu.'}
          </div>
        )}

        {showOrderBadge && (
          <span className="absolute top-2 left-2 px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-[#060910]/90 border border-cyan-600/80 text-cyan-200 tabular-nums">
            #{orderNumber}
          </span>
        )}

        <span className="absolute top-2 right-2 px-1.5 py-0.5 text-[10px] font-mono bg-[#060910]/90 border border-slate-700 text-slate-200">
          {mimeLabel}
        </span>
      </div>

      <figcaption className="p-2.5 space-y-2">
        {att.caption && (
          <p className="text-xs text-slate-100 leading-snug break-words m-0">
            {att.caption}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div
              className="text-[11px] font-medium text-slate-200 truncate max-w-[230px] sm:max-w-[280px]"
              title={att.name}
            >
              {att.name}
            </div>
            <div className="text-[10px] font-mono text-slate-400 tabular-nums">
              {width && height ? `${width}×${height} px · ` : ''}
              {formatBytes(sizeBytes)} · SHA {att.sha256Short}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpen(false)}
              data-testid="image-zoom-btn"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono border border-slate-700 bg-[#0c111a] text-slate-200 hover:border-cyan-500 hover:text-cyan-200 cursor-pointer"
            >
              <ZoomIn className="w-3 h-3" />
              <span>Powiększ</span>
            </button>

            <button
              type="button"
              onClick={() => onOpen(true)}
              data-testid="image-fullscreen-btn"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono border border-slate-700 bg-[#0c111a] text-slate-200 hover:border-cyan-500 hover:text-cyan-200 cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
              <span>Pełny ekran</span>
            </button>

            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownload()}
              data-testid="image-download-btn"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono border border-cyan-700/80 bg-cyan-950/35 text-cyan-200 hover:border-cyan-400 hover:text-white disabled:opacity-50 cursor-pointer"
            >
              {downloading ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Download className="w-3 h-3" />
              )}
              <span>Pobierz</span>
            </button>
          </div>
        </div>
      </figcaption>
    </figure>
  );
};

const MARKDOWN_COMPONENTS = {
  a: ({ href, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => {
    const safeHref = sanitizeMarkdownUrl(href || '');
    if (!safeHref) {
      return <span className="text-slate-400 underline">{children}</span>;
    }
    return (
      <a
        {...rest}
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="text-cyan-300 underline hover:text-cyan-200"
      >
        {children}
      </a>
    );
  },
  img: ({ src, alt }: React.ImgHTMLAttributes<HTMLImageElement>) => {
    const raw = (src || '').trim();
    // Vault media IDs (med_...) are already rendered as rich verified ChatImageCard previews above.
    if (/^med_[a-f0-9]{24}$/.test(raw)) {
      return null;
    }
    // Block unauthorized external/file/javascript image URLs in markdown (fail-closed).
    return (
      <span className="inline-block text-xs font-mono text-slate-400 border border-slate-800 bg-[#07090e] px-2 py-0.5">
        {alt ? `[Obraz: ${alt}]` : '[Zablokowany odnośnik obrazu]'}
      </span>
    );
  },
};

export const ChatMessageItem: React.FC<ChatMessageItemProps> = React.memo(
  ({ msg, onTriggerPrompt, disabled, onFetchMedia, onOpenImageLightbox }) => {
    const isUser = msg.role === 'user';
    const senderLabel = isUser
      ? 'Ty'
      : msg.senderName || 'GPT-OSS 20B (vLLM ONLY)';

    const [exportingPdf, setExportingPdf] = useState(false);
    const [exportedPdf, setExportedPdf] = useState(false);

    const segments = useMemo(() => {
      if (isUser) return null;
      return parseInteractiveMessage(msg.content);
    }, [isUser, msg.content]);

    const traces = !isUser && Array.isArray(msg.toolTraces) ? msg.toolTraces.slice(0, 20) : [];
    const sortedAttachments = useMemo(() => {
      if (!msg.attachments || msg.attachments.length === 0) return [];
      return [...msg.attachments].sort(
        (a, b) => (a.orderIndex ?? Number.MAX_SAFE_INTEGER) - (b.orderIndex ?? Number.MAX_SAFE_INTEGER)
      );
    }, [msg.attachments]);

    const imageAttachments = useMemo(
      () => sortedAttachments.filter(isRenderableChatImage),
      [sortedAttachments]
    );
    const fileAttachments = useMemo(
      () => sortedAttachments.filter((att) => !isRenderableChatImage(att)),
      [sortedAttachments]
    );

    const hasWidgets = Boolean(segments?.some((s) => s.kind === 'widget') || traces.length);
    const hasDedicatedPdfWidget = Boolean(
      segments?.some((s) => s.kind === 'widget' && s.widget.type === 'pdf_project')
    );

    const handleExportMessagePdf = async () => {
      if (exportingPdf) return;
      setExportingPdf(true);
      try {
        const {
          buildPdfDataFromMarkdownMessage,
          downloadPdfBytes,
          generateBastillaPdfDocument,
        } = await import('../utils/pdfGenerator2809');
        const reportData = buildPdfDataFromMarkdownMessage({
          content: msg.content,
          author: senderLabel,
          timestamp: new Date(msg.ts).toISOString(),
        });
        const compiled = await generateBastillaPdfDocument(reportData);
        downloadPdfBytes(compiled.bytes, compiled.filename);
        setExportedPdf(true);
        window.setTimeout(() => setExportedPdf(false), 2400);
      } finally {
        setExportingPdf(false);
      }
    };

    return (
      <article
        className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} [content-visibility:auto] [contain-intrinsic-size:auto_120px]`}
      >
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mb-1 font-mono tabular-nums">
          <span
            className={
              isUser
                ? 'text-cyan-300 font-medium'
                : 'text-sky-300 font-semibold'
            }
          >
            {senderLabel}
          </span>
          {msg.engine && !isUser && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-slate-500">{msg.engine}</span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span>{formatTime(msg.ts)}</span>
          <span aria-hidden="true">·</span>
          <span>seq #{msg.vpnSeq}</span>
          {!isUser && !hasDedicatedPdfWidget && msg.content.trim().length > 0 && (
            <button
              type="button"
              onClick={() => void handleExportMessagePdf()}
              disabled={exportingPdf}
              aria-label="Eksportuj odpowiedź do PDF"
              title="Eksportuj odpowiedź do PDF A4 (UTF-8 PL)"
              data-testid="message-export-pdf-btn"
              className="ml-1 inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-mono border border-slate-800 bg-[#070b13] text-slate-400 hover:border-cyan-600 hover:text-cyan-300 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {exportingPdf ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : exportedPdf ? (
                <Check className="w-3 h-3 text-emerald-400" />
              ) : (
                <FileDown className="w-3 h-3" />
              )}
              <span>{exportedPdf ? 'PDF OK' : 'PDF'}</span>
            </button>
          )}
        </div>

        <div
          className={`${
            hasWidgets ? 'w-full' : 'max-w-full sm:max-w-[90%]'
          } border px-3.5 sm:px-4 py-3 text-sm leading-relaxed break-words overflow-x-auto ${
            isUser
              ? 'border-cyan-800/70 bg-cyan-950/35 text-slate-100'
              : 'border-slate-800 bg-[#090d14] text-slate-200'
          }`}
        >
          {imageAttachments.length > 0 && (
            <div
              data-testid="message-image-gallery"
              className="flex flex-col gap-2.5 mb-3"
            >
              {imageAttachments.map((att, imgIdx) => (
                <ChatImageCard
                  key={att.mediaId || att.id}
                  att={att}
                  orderNumber={(att.orderIndex ?? imgIdx) + 1}
                  showOrderBadge={sortedAttachments.length > 1}
                  onFetchMedia={onFetchMedia}
                  onOpen={(fullscreen) =>
                    onOpenImageLightbox?.(imageAttachments, imgIdx, fullscreen)
                  }
                />
              ))}
            </div>
          )}

          {fileAttachments.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-2.5">
              {fileAttachments.map((att, fileIdx) => (
                <div
                  key={att.id}
                  className="flex items-center gap-2 border border-slate-700 bg-[#07090e] px-2.5 py-1.5 text-xs max-w-full"
                >
                  {sortedAttachments.length > 1 && (
                    <span className="text-[10px] font-mono text-cyan-300 tabular-nums shrink-0">
                      #{(att.orderIndex ?? fileIdx) + 1}
                    </span>
                  )}
                  <FileText className="w-4 h-4 text-cyan-300 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium text-slate-100 truncate max-w-[200px]" title={att.name}>
                      {att.name}
                    </div>
                    <div className="font-mono text-[10px] text-slate-400">
                      {formatBytes(att.sizeBytes)} · SHA {att.sha256Short}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {!isUser && msg.toolTraces && msg.toolTraces.length > 0 && (
            <div
              data-testid="message-tool-traces"
              className="mb-2.5 border border-slate-800 bg-[#05080f] px-2.5 py-2 space-y-1.5 text-[11px] font-mono"
            >
              <div className="flex items-center gap-1.5 text-cyan-300 font-semibold">
                <Cpu className="w-3.5 h-3.5 shrink-0" />
                <span>Wykonane narzędzia AI Studio ({msg.toolTraces.length}):</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {msg.toolTraces.map((trace, idx) => (
                  <span
                    key={`${msg.id}-tr-${trace.name}-${idx}`}
                    title={trace.summary}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 border ${
                      trace.ok
                        ? 'border-emerald-800/80 bg-emerald-950/30 text-emerald-300'
                        : 'border-rose-800/80 bg-rose-950/30 text-rose-300'
                    }`}
                  >
                    <span>{trace.name}</span>
                    <span className="text-slate-400 tabular-nums">{trace.durationMs}ms</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {isUser ? (
            <div className="whitespace-pre-wrap break-words">{msg.content}</div>
          ) : (
            <div className="space-y-2 max-w-none [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-1.5 [&_li]:my-0.5 [&_h1]:font-display [&_h1]:text-lg [&_h1]:font-semibold [&_h1]:text-white [&_h1]:mt-3 [&_h2]:font-display [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-white [&_h2]:mt-2.5 [&_h3]:font-display [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:text-cyan-200 [&_h3]:mt-2 [&_code]:text-cyan-300 [&_code]:font-mono [&_pre]:bg-[#05070b] [&_pre]:p-3 [&_pre]:border [&_pre]:border-slate-800 [&_pre]:overflow-x-auto [&_strong]:text-white [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-slate-800 [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:bg-[#07090e] [&_td]:border [&_td]:border-slate-800 [&_td]:px-2.5 [&_td]:py-1.5">
              {segments?.map((seg, idx) =>
                seg.kind === 'widget' ? (
                  <InteractiveWidgetRenderer
                    key={`${msg.id}-w-${idx}`}
                    widget={seg.widget}
                    onTriggerPrompt={onTriggerPrompt}
                    disabled={disabled}
                  />
                ) : (
                  <ReactMarkdown
                    key={`${msg.id}-m-${idx}`}
                    remarkPlugins={[remarkGfm]}
                    urlTransform={sanitizeMarkdownUrl}
                    components={MARKDOWN_COMPONENTS}
                  >
                    {seg.content}
                  </ReactMarkdown>
                )
              )}
            </div>
          )}
          {traces.length > 0 && (
            <details open={traces.some(t=>t.terminal) ? true : undefined} className="mt-3 border border-slate-700 bg-[#07090e] text-xs">
              <summary className="cursor-pointer select-none px-3 py-2 text-cyan-300 font-mono">Narzędzia serwera · {traces.filter(t=>t.ok).length}/{traces.length} OK</summary>
              <div className="divide-y divide-slate-800">
                {traces.map((t,i)=>(<details key={i} open={t.terminal ? true : undefined} className="px-3 py-2">
                  <summary className="cursor-pointer break-all"><span className={t.ok?'text-emerald-300':'text-amber-300'}>{t.ok?'OK':'NIEPOWODZENIE'}</span> · {t.name} · {t.durationMs} ms</summary>
                  <p className="text-slate-400 mt-1">{t.summary}</p>
                  {t.terminal && <div className="mt-2 space-y-1">
                    <p className="text-slate-400">Host Linux · konto: {t.terminal.account ?? 'niepotwierdzone'} · UID: {t.terminal.uid ?? '—'} · kod wyjścia: {t.terminal.exitCode ?? '—'}</p>
                    {t.terminal.note && <p className="text-amber-300">{t.terminal.note}</p>}
                    <pre className="overflow-x-auto whitespace-pre-wrap break-all border border-slate-800 bg-[#05070b] p-2 text-cyan-200 font-mono">$ {t.terminal.command}{'\n'}{t.terminal.stdout}{t.terminal.stderr && ('\n'+t.terminal.stderr)}</pre>
                  </div>}
                </details>))}
              </div>
            </details>
          )}
        </div>
      </article>
    );
  },
  (prev, next) =>
    prev.msg.id === next.msg.id &&
    prev.msg.content === next.msg.content &&
    prev.msg.senderName === next.msg.senderName &&
    prev.msg.engine === next.msg.engine &&
    prev.msg.toolTraces === next.msg.toolTraces &&
    prev.msg.attachments === next.msg.attachments &&
    prev.disabled === next.disabled &&
    prev.onTriggerPrompt === next.onTriggerPrompt &&
    prev.onFetchMedia === next.onFetchMedia &&
    prev.onOpenImageLightbox === next.onOpenImageLightbox
);

ChatMessageItem.displayName = 'ChatMessageItem';
