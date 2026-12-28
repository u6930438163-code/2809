import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatBytes, type ChatAttachmentMeta } from '../types';
import type { FetchedMediaAsset } from '../vpnClient';

interface ChatImageLightboxProps {
  items: ChatAttachmentMeta[];
  initialIndex: number;
  openInFullscreen?: boolean;
  onClose: () => void;
  onFetchMedia?: (mediaId: string) => Promise<FetchedMediaAsset>;
}

function formatMimeBadge(mimeType: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower === 'image/png') return 'PNG';
  if (lower === 'image/jpeg' || lower === 'image/jpg') return 'JPEG';
  if (lower === 'image/webp') return 'WEBP';
  return 'IMG';
}

export const ChatImageLightbox: React.FC<ChatImageLightboxProps> = ({
  items,
  initialIndex,
  openInFullscreen = false,
  onClose,
  onFetchMedia,
}) => {
  const safeInitial = Math.max(0, Math.min(items.length - 1, initialIndex));
  const [activeIndex, setActiveIndex] = useState(safeInitial);
  const [zoomPct, setZoomPct] = useState(100);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [loadingFull, setLoadingFull] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [resolvedAssets, setResolvedAssets] = useState<Record<string, FetchedMediaAsset>>({});
  const containerRef = useRef<HTMLDivElement | null>(null);

  const current = items[activeIndex] ?? items[0];
  const currentAsset = current?.mediaId ? resolvedAssets[current.mediaId] : undefined;
  const displaySrc = currentAsset?.blobUrl || current?.previewDataUrl || '';

  useEffect(() => {
    setActiveIndex(Math.max(0, Math.min(items.length - 1, initialIndex)));
    setZoomPct(100);
  }, [initialIndex, items.length]);

  useEffect(() => {
    if (!current?.mediaId || !onFetchMedia) return;
    if (resolvedAssets[current.mediaId]) return;
    let cancelled = false;
    setLoadingFull(true);
    setLoadError('');
    void onFetchMedia(current.mediaId)
      .then((asset) => {
        if (cancelled) return;
        setResolvedAssets((prev) => ({ ...prev, [asset.mediaId]: asset }));
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(
          err instanceof Error ? err.message : 'Nie udało się pobrać obrazu z magazynu VPN E2E.'
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingFull(false);
      });
    return () => {
      cancelled = true;
    };
  }, [current?.mediaId, onFetchMedia, resolvedAssets]);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen();
      }
    } catch {
      // Fullscreen API may be restricted inside sandboxed iframes; modal still covers full viewport.
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!openInFullscreen) return;
    const el = containerRef.current;
    if (el && typeof el.requestFullscreen === 'function' && !document.fullscreenElement) {
      void el.requestFullscreen().catch(() => {
        // Graceful fallback to viewport-filling modal.
      });
    }
  }, [openInFullscreen]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.fullscreenElement) {
          void document.exitFullscreen().catch(() => undefined);
        } else {
          onClose();
        }
      } else if (e.key === 'ArrowLeft' && items.length > 1) {
        setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
        setZoomPct(100);
      } else if (e.key === 'ArrowRight' && items.length > 1) {
        setActiveIndex((prev) => (prev + 1) % items.length);
        setZoomPct(100);
      } else if (e.key === '+' || e.key === '=') {
        setZoomPct((z) => Math.min(300, z + 25));
      } else if (e.key === '-') {
        setZoomPct((z) => Math.max(50, z - 25));
      } else if (e.key === '0') {
        setZoomPct(100);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items.length, onClose]);

  const handleDownload = useCallback(async () => {
    if (!current) return;
    let url = currentAsset?.blobUrl;
    let fileName = currentAsset?.fileName || current.name || 'obraz.png';

    if (!url && current.mediaId && onFetchMedia) {
      setLoadingFull(true);
      try {
        const asset = await onFetchMedia(current.mediaId);
        setResolvedAssets((prev) => ({ ...prev, [asset.mediaId]: asset }));
        url = asset.blobUrl;
        fileName = asset.fileName || fileName;
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : 'Nie udało się pobrać pliku obrazu.'
        );
        return;
      } finally {
        setLoadingFull(false);
      }
    } else if (!url && current.previewDataUrl) {
      url = current.previewDataUrl;
    }

    if (!url) return;
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, [current, currentAsset, onFetchMedia]);

  if (!current) return null;

  const width = currentAsset?.width || current.width;
  const height = currentAsset?.height || current.height;
  const mimeLabel = formatMimeBadge(currentAsset?.mimeType || current.mimeType);
  const sizeLabel = formatBytes(currentAsset?.sizeBytes || current.sizeBytes);

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Podgląd obrazu: ${current.name}`}
      data-testid="chat-image-lightbox"
      className="fixed inset-0 z-[70] bg-black/95 flex flex-col text-slate-100 select-none"
    >
      {/* Top toolbar */}
      <div className="border-b border-slate-800 bg-[#080c14] px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="min-w-0 flex items-center gap-2.5">
          {items.length > 1 && (
            <span className="px-2 py-0.5 text-[11px] font-mono border border-cyan-700/80 bg-cyan-950/40 text-cyan-200 tabular-nums shrink-0">
              {activeIndex + 1} / {items.length}
            </span>
          )}
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-medium text-white truncate max-w-[200px] sm:max-w-[380px]">
              {current.name}
            </div>
            <div className="text-[11px] font-mono text-slate-400 tabular-nums truncate">
              {mimeLabel}
              {width && height ? ` · ${width}×${height} px` : ''} · {sizeLabel} · SHA {current.sha256Short}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setZoomPct((z) => Math.max(50, z - 25))}
            disabled={zoomPct <= 50}
            aria-label="Pomniejsz obraz"
            data-testid="lightbox-zoom-out"
            className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] px-2 border border-slate-700 bg-[#0d1118] text-slate-200 hover:border-cyan-500 hover:text-cyan-200 disabled:opacity-40 cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>

          <span
            data-testid="lightbox-zoom-value"
            className="px-2 py-1.5 text-xs font-mono text-cyan-300 tabular-nums min-w-[52px] text-center border border-slate-800 bg-[#07090e]"
          >
            {zoomPct}%
          </span>

          <button
            type="button"
            onClick={() => setZoomPct((z) => Math.min(300, z + 25))}
            disabled={zoomPct >= 300}
            aria-label="Powiększ obraz"
            data-testid="lightbox-zoom-in"
            className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] px-2 border border-slate-700 bg-[#0d1118] text-slate-200 hover:border-cyan-500 hover:text-cyan-200 disabled:opacity-40 cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setZoomPct(100)}
            aria-label="Resetuj powiększenie"
            className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] px-2 border border-slate-700 bg-[#0d1118] text-slate-300 hover:border-cyan-500 hover:text-white cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? 'Wyjdź z pełnego ekranu' : 'Pełny ekran'}
            data-testid="lightbox-fullscreen-btn"
            className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 text-xs font-mono border border-slate-700 bg-[#0d1118] text-slate-200 hover:border-cyan-500 hover:text-cyan-200 cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{isFullscreen ? 'Wyjdź' : 'Pełny ekran'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleDownload()}
            aria-label="Pobierz plik obrazu"
            data-testid="lightbox-download-btn"
            className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 text-xs font-mono font-semibold border border-cyan-500 bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Pobierz</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (document.fullscreenElement) {
                void document.exitFullscreen().catch(() => undefined);
              }
              onClose();
            }}
            aria-label="Zamknij podgląd obrazu"
            data-testid="lightbox-close-btn"
            className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] px-2 border border-slate-700 bg-[#0d1118] text-slate-200 hover:border-rose-500 hover:text-rose-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main viewport canvas */}
      <div className="relative flex-1 min-h-0 overflow-auto flex items-center justify-center p-3 sm:p-6">
        {items.length > 1 && (
          <button
            type="button"
            aria-label="Poprzedni obraz"
            onClick={() => {
              setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
              setZoomPct(100);
            }}
            className="fixed left-2 sm:left-4 top-1/2 -translate-y-1/2 z-10 p-2.5 border border-slate-700 bg-[#080c14]/90 text-slate-200 hover:border-cyan-400 hover:text-white cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {displaySrc ? (
          <img
            src={displaySrc}
            alt={current.caption || current.name}
            data-testid="lightbox-image"
            style={{
              width: zoomPct === 100 ? undefined : `${zoomPct}%`,
              maxWidth: zoomPct === 100 ? '100%' : 'none',
              maxHeight: zoomPct === 100 ? '100%' : 'none',
            }}
            className="object-contain border border-slate-800 bg-[#05070b] transition-all duration-150"
          />
        ) : (
          <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-cyan-400" />
            <span>Pobieranie obrazu z prywatnego magazynu VPN E2E…</span>
          </div>
        )}

        {items.length > 1 && (
          <button
            type="button"
            aria-label="Następny obraz"
            onClick={() => {
              setActiveIndex((prev) => (prev + 1) % items.length);
              setZoomPct(100);
            }}
            className="fixed right-2 sm:right-4 top-1/2 -translate-y-1/2 z-10 p-2.5 border border-slate-700 bg-[#080c14]/90 text-slate-200 hover:border-cyan-400 hover:text-white cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bottom caption & status bar */}
      <div className="border-t border-slate-800 bg-[#080c14] px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
        <div className="min-w-0 flex-1">
          {current.caption ? (
            <p className="text-slate-100 m-0 break-words">{current.caption}</p>
          ) : (
            <p className="text-slate-400 m-0 font-mono text-[11px]">
              {current.origin === 'assistant'
                ? 'Obraz wysłany przez SI (GPT-OSS 20B · Media Bridge)'
                : 'Załącznik graficzny przekazany szyfrowanym kanałem VPN E2E'}
            </p>
          )}
          {loadError && (
            <p className="text-rose-400 font-mono text-[11px] mt-1 mb-0">{loadError}</p>
          )}
        </div>
        {loadingFull && (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-cyan-300 shrink-0">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>Pełna rozdzielczość…</span>
          </span>
        )}
      </div>
    </div>
  );
};
