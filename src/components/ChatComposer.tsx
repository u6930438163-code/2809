import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Cpu,
  FileText,
  Image as ImageIcon,
  Paperclip,
  Send,
  X,
} from 'lucide-react';
import { formatBytes, type CommandExecutionMode } from '../types';

export interface UploadProgressInfo {
  fileIndex: number;
  totalFiles: number;
  fileName: string;
  pct: number;
}

interface ChatComposerProps {
  isConnected?: boolean;
  isVpnConnected?: boolean;
  sending: boolean;
  quickPrompts: string[];
  commandMode?: CommandExecutionMode;
  onToggleCommandMode?: (mode: CommandExecutionMode) => void;
  onSend: (
    text: string,
    files?: File[],
    onUploadProgress?: (info: UploadProgressInfo) => void
  ) => Promise<void>;
}

interface QueuedAttachment {
  id: string;
  file: File;
  previewUrl?: string;
  extLabel: string;
}

const MAX_FILES = 10;
const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MiB
const MAX_TOTAL_BYTES = 150 * 1024 * 1024; // 150 MiB
const SAFE_PREVIEW_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function getExtensionLabel(name: string, mimeType: string): string {
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < name.length - 1) {
    const ext = name.slice(dotIdx + 1).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (ext.length >= 1 && ext.length <= 6) return ext;
  }
  if (mimeType.startsWith('image/')) return 'IMG';
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType.startsWith('audio/')) return 'AUDIO';
  if (mimeType.startsWith('video/')) return 'VIDEO';
  if (mimeType.startsWith('text/')) return 'TXT';
  return 'PLIK';
}

function makeQueueId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `q-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export const ChatComposer: React.FC<ChatComposerProps> = React.memo(
  ({
    isConnected = true,
    isVpnConnected = false,
    sending,
    quickPrompts,
    commandMode = 'auto',
    onToggleCommandMode,
    onSend,
  }) => {
    const [draft, setDraft] = useState('');
    const [queuedFiles, setQueuedFiles] = useState<QueuedAttachment[]>([]);
    const [sendError, setSendError] = useState('');
    const [isDraggingOver, setIsDraggingOver] = useState(false);
    const [uploadProgress, setUploadProgress] = useState<UploadProgressInfo | null>(null);

    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const resizeRafRef = useRef<number | null>(null);
    const queuedFilesRef = useRef<QueuedAttachment[]>([]);
    const dragDepthRef = useRef(0);
    const submittingRef = useRef(false);

    queuedFilesRef.current = queuedFiles;

    const adjustHeight = useCallback(() => {
      if (resizeRafRef.current !== null) {
        cancelAnimationFrame(resizeRafRef.current);
      }
      resizeRafRef.current = requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.style.height = 'auto';
        const nextHeight = Math.min(200, Math.max(44, el.scrollHeight));
        el.style.height = `${nextHeight}px`;
        resizeRafRef.current = null;
      });
    }, []);

    useEffect(() => {
      return () => {
        if (resizeRafRef.current !== null) {
          cancelAnimationFrame(resizeRafRef.current);
        }
        for (const item of queuedFilesRef.current) {
          if (item.previewUrl) {
            URL.revokeObjectURL(item.previewUrl);
          }
        }
      };
    }, []);

    const totalQueuedBytes = useMemo(
      () => queuedFiles.reduce((sum, item) => sum + item.file.size, 0),
      [queuedFiles]
    );

    const addFiles = useCallback((incoming: FileList | File[]) => {
      const filesArray = Array.from(incoming || []);
      if (filesArray.length === 0) return;

      const errors: string[] = [];
      setQueuedFiles((prev) => {
        const next = [...prev];
        let runningTotal = next.reduce((sum, item) => sum + item.file.size, 0);

        for (const file of filesArray) {
          if (next.length >= MAX_FILES) {
            errors.push(`Limit to maksymalnie ${MAX_FILES} załączników na wiadomość.`);
            break;
          }
          if (file.size <= 0) {
            errors.push(`Plik „${file.name}” jest pusty (0 B).`);
            continue;
          }
          if (file.size > MAX_FILE_BYTES) {
            errors.push(
              `Plik „${file.name}” przekracza limit ${formatBytes(MAX_FILE_BYTES)} na plik.`
            );
            continue;
          }
          if (runningTotal + file.size > MAX_TOTAL_BYTES) {
            errors.push(
              `Łączny rozmiar załączników przekracza limit ${formatBytes(MAX_TOTAL_BYTES)}.`
            );
            continue;
          }
          const isDuplicate = next.some(
            (existing) =>
              existing.file.name === file.name &&
              existing.file.size === file.size &&
              existing.file.lastModified === file.lastModified
          );
          if (isDuplicate) continue;

          const mimeLower = (file.type || '').toLowerCase();
          const previewUrl = SAFE_PREVIEW_IMAGE_TYPES.has(mimeLower)
            ? URL.createObjectURL(file)
            : undefined;

          next.push({
            id: makeQueueId(),
            file,
            previewUrl,
            extLabel: getExtensionLabel(file.name, mimeLower),
          });
          runningTotal += file.size;
        }
        return next;
      });

      if (errors.length > 0) {
        setSendError(errors[0]);
      } else {
        setSendError('');
      }
    }, []);

    const removeQueuedFile = useCallback((id: string) => {
      setQueuedFiles((prev) => {
        const target = prev.find((item) => item.id === id);
        if (target?.previewUrl) {
          URL.revokeObjectURL(target.previewUrl);
        }
        return prev.filter((item) => item.id !== id);
      });
      setSendError('');
    }, []);

    const moveQueuedFile = useCallback((index: number, delta: -1 | 1) => {
      setQueuedFiles((prev) => {
        const nextIndex = index + delta;
        if (nextIndex < 0 || nextIndex >= prev.length) return prev;
        const copy = [...prev];
        const [moved] = copy.splice(index, 1);
        copy.splice(nextIndex, 0, moved);
        return copy;
      });
    }, []);

    const clearQueuedFiles = useCallback(() => {
      setQueuedFiles((prev) => {
        for (const item of prev) {
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
        }
        return [];
      });
      setSendError('');
    }, []);

    const submitText = useCallback(
      async (rawText: string, clearDraft: boolean, includeQueuedFiles: boolean) => {
        const trimmed = rawText.trim();
        const stagedItems = includeQueuedFiles ? queuedFilesRef.current : [];
        if ((!trimmed && stagedItems.length === 0) || sending || submittingRef.current || !isConnected) return;

        submittingRef.current = true;
        setSendError('');
        const filesToUpload = stagedItems.map((item) => item.file);

        if (clearDraft) {
          setDraft('');
          if (textareaRef.current) {
            textareaRef.current.style.height = '44px';
          }
        }
        if (includeQueuedFiles && stagedItems.length > 0) {
          setQueuedFiles([]);
        }

        try {
          await onSend(
            trimmed,
            filesToUpload.length > 0 ? filesToUpload : undefined,
            filesToUpload.length > 0 ? (info) => setUploadProgress(info) : undefined
          );
          if (includeQueuedFiles) {
            for (const item of stagedItems) {
              if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
            }
          }
        } catch (err) {
          if (clearDraft) {
            setDraft(trimmed);
            adjustHeight();
          }
          if (includeQueuedFiles && stagedItems.length > 0) {
            setQueuedFiles(stagedItems);
          }
          setSendError(err instanceof Error ? err.message : 'Błąd transmisji w tunelu VPN E2E.');
        } finally {
          submittingRef.current = false;
          setUploadProgress(null);
          requestAnimationFrame(() => textareaRef.current?.focus());
        }
      },
      [adjustHeight, isConnected, onSend, sending]
    );

    const handleSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      void submitText(draft, true, true);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void submitText(draft, true, true);
      }
    };

    const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const pastedFiles = e.clipboardData?.files;
      if (pastedFiles && pastedFiles.length > 0) {
        addFiles(pastedFiles);
      }
    };

    const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      if (e.target.files && e.target.files.length > 0) {
        addFiles(e.target.files);
      }
      e.target.value = '';
    };

    const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
      if (!isConnected || sending) return;
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        dragDepthRef.current += 1;
        setIsDraggingOver(true);
      }
    };

    const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
      if (!isConnected || sending) return;
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) {
          setIsDraggingOver(false);
        }
      }
    };

    const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingOver(false);
      if (!isConnected || sending) return;
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        addFiles(e.dataTransfer.files);
      }
    };

    const charCount = draft.length;
    const canSubmit = isConnected && !sending && (draft.trim().length > 0 || queuedFiles.length > 0);

    return (
      <div
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`border-t px-3 sm:px-5 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 transition-colors ${
          isDraggingOver
            ? 'border-cyan-400 bg-cyan-950/25'
            : 'border-slate-800 bg-[#090d14]'
        }`}
      >
        <div className="max-w-5xl mx-auto space-y-2">
          {/* Quick prompts row + GPT-OSS 20B processor mode toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 min-w-0 flex-1 [scrollbar-width:none]">
              {quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={!isConnected || sending}
                  onClick={() => void submitText(prompt, false, false)}
                  className="px-2.5 py-1.5 text-xs font-mono border border-slate-800 bg-[#0d1118] text-slate-300 hover:text-cyan-300 hover:border-cyan-800 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {prompt}
                </button>
              ))}
            </div>

            {onToggleCommandMode && (
              <button
                type="button"
                aria-pressed={commandMode === 'gpt_oss_20b'}
                disabled={!isConnected || sending}
                onClick={() =>
                  onToggleCommandMode(commandMode === 'gpt_oss_20b' ? 'auto' : 'gpt_oss_20b')
                }
                title="Przełącz bezpośrednie przetwarzanie wszystkich poleceń przez model GPT-OSS 20B (39 narzędzi AI Studio + Vision/Media) albo użyj prefiksu /ai"
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono border transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap shrink-0 ${
                  commandMode === 'gpt_oss_20b'
                    ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200 font-semibold'
                    : 'border-slate-800 bg-[#0d1118] text-slate-300 hover:border-cyan-700 hover:text-cyan-200'
                }`}
              >
                <Cpu className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {commandMode === 'gpt_oss_20b'
                    ? 'Procesor: GPT-OSS 20B (SI)'
                    : 'Procesor: Auto + /ai'}
                </span>
              </button>
            )}
          </div>

          {isDraggingOver && (
            <div className="border border-dashed border-cyan-400 bg-cyan-950/30 px-3 py-2 text-xs font-mono text-cyan-200">
              Upuść pliki tutaj (DOCX, PDF, JPG, PNG, XLSX, TXT, audio, wideo — do {MAX_FILES} plików / 150 MiB)
            </div>
          )}

          {/* Queued attachments tray */}
          {queuedFiles.length > 0 && (
            <div
              data-testid="attachment-queue"
              className="border border-slate-800 bg-[#07090e] p-2 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                <span>
                  Załączniki:{' '}
                  <strong className="text-cyan-300">
                    {queuedFiles.length}/{MAX_FILES} plików
                  </strong>
                  {' · '}
                  <span className="text-slate-200">{formatBytes(totalQueuedBytes)}</span>
                  {' / 150 MiB'}
                </span>
                <button
                  type="button"
                  disabled={sending}
                  onClick={clearQueuedFiles}
                  className="text-slate-400 hover:text-rose-300 underline cursor-pointer disabled:opacity-40"
                >
                  Wyczyść pliki
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {queuedFiles.map((item, idx) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-2 border border-slate-700/90 bg-[#0d1118] px-2 py-1.5 max-w-full"
                  >
                    <span className="text-[10px] font-mono text-cyan-300 tabular-nums shrink-0">
                      #{idx + 1}
                    </span>

                    {item.previewUrl ? (
                      <img
                        src={item.previewUrl}
                        alt={item.file.name}
                        className="w-8 h-8 object-cover border border-slate-700 shrink-0 bg-[#05070b]"
                      />
                    ) : (
                      <div className="w-8 h-8 border border-slate-700 bg-[#07090e] flex flex-col items-center justify-center shrink-0 text-cyan-300">
                        {item.file.type.startsWith('image/') ? (
                          <ImageIcon className="w-3.5 h-3.5" />
                        ) : (
                          <FileText className="w-3.5 h-3.5" />
                        )}
                        <span className="text-[8px] font-mono leading-none mt-0.5">
                          {item.extLabel.slice(0, 4)}
                        </span>
                      </div>
                    )}

                    <div className="min-w-0 max-w-[155px] sm:max-w-[200px]">
                      <p
                        className="text-xs text-slate-100 truncate font-medium"
                        title={item.file.name}
                      >
                        {item.file.name}
                      </p>
                      <p className="text-[10px] font-mono text-slate-400 tabular-nums">
                        {item.extLabel} · {formatBytes(item.file.size)}
                      </p>
                    </div>

                    {queuedFiles.length > 1 && (
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={sending || idx === 0}
                          aria-label={`Przesuń załącznik ${item.file.name} w lewo`}
                          onClick={() => moveQueuedFile(idx, -1)}
                          className="p-0.5 text-slate-400 hover:text-cyan-300 disabled:opacity-30 cursor-pointer"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={sending || idx === queuedFiles.length - 1}
                          aria-label={`Przesuń załącznik ${item.file.name} w prawo`}
                          onClick={() => moveQueuedFile(idx, 1)}
                          className="p-0.5 text-slate-400 hover:text-cyan-300 disabled:opacity-30 cursor-pointer"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={sending}
                      aria-label={`Usuń załącznik ${item.file.name}`}
                      onClick={() => removeQueuedFile(item.id)}
                      className="p-1 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer disabled:opacity-40 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Encrypted chunk upload progress bar */}
          {uploadProgress && (
            <div
              role="status"
              aria-live="polite"
              className="border border-cyan-800/80 bg-cyan-950/25 px-3 py-2 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-cyan-200 tabular-nums">
                <span className="truncate">
                  Szyfrowanie VPN ({uploadProgress.fileIndex}/{uploadProgress.totalFiles}):{' '}
                  {uploadProgress.fileName}
                </span>
                <span className="shrink-0">{uploadProgress.pct}%</span>
              </div>
              <div className="w-full h-1 bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-cyan-400 transition-[width] duration-150"
                  style={{ width: `${Math.min(100, Math.max(0, uploadProgress.pct))}%` }}
                />
              </div>
            </div>
          )}

          {sendError && (
            <p className="text-xs text-rose-400 font-mono" role="alert">
              {sendError}
            </p>
          )}

          <form onSubmit={handleSubmit} className="flex items-end gap-2 sm:gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              disabled={!isConnected || sending}
              aria-label="Wybierz załączniki do wysłania"
              onChange={handleFileInputChange}
              className="sr-only"
            />

            <button
              type="button"
              disabled={!isConnected || sending || queuedFiles.length >= MAX_FILES}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Dodaj załączniki (DOCX, PDF, JPG i inne)"
              title="Dodaj załączniki (DOCX, PDF, JPG, PNG, XLSX, TXT, audio, wideo — do 10 plików / 150 MiB)"
              className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-2.5 sm:px-3 border text-xs font-mono transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0 ${
                queuedFiles.length > 0
                  ? 'border-cyan-500 bg-cyan-950/40 text-cyan-200'
                  : 'border-slate-700 bg-[#07090e] text-slate-300 hover:border-cyan-500 hover:text-cyan-200'
              }`}
            >
              <Paperclip className="w-4 h-4" />
              {queuedFiles.length > 0 && <span className="tabular-nums">{queuedFiles.length}</span>}
            </button>

            <div className="relative flex-1 min-w-0">
              <label htmlFor="vpn-chat-input" className="sr-only">
                Wiadomość VPN End-to-End
              </label>
              <textarea
                data-pending-files={queuedFiles.length > 0}
                ref={textareaRef}
                id="vpn-chat-input"
                rows={1}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  adjustHeight();
                }}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                disabled={false}
                readOnly={sending}
                placeholder={
                  queuedFiles.length > 0
                    ? 'Opis załączników…'
                    : commandMode === 'gpt_oss_20b'
                      ? 'Polecenie GPT-OSS 20B…'
                      : 'Wiadomość lub /ai…'
                }
                className="w-full min-h-[44px] max-h-[200px] resize-none bg-[#07090e] border border-slate-700 focus:border-cyan-500 focus:outline-none px-3 sm:px-4 py-2.5 text-sm leading-relaxed text-slate-100 placeholder:text-slate-500 disabled:opacity-50"
              />
            </div>

            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3.5 sm:px-5 py-2.5 text-sm font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              <span>
                {sending ? (
                  uploadProgress ? (
                    `Pliki ${uploadProgress.pct}%`
                  ) : (
                    'Wysyłanie…'
                  )
                ) : (
                  <>
                    <span className="sm:hidden">Wyślij</span>
                    <span className="hidden sm:inline">
                      {isVpnConnected ? 'Wyślij (VPN)' : 'Wyślij'}
                    </span>
                  </>
                )}
              </span>
            </button>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 tabular-nums">
            <span>
              Bez limitu znaków · Załączniki do {MAX_FILES} plików / 50 MiB (150 MiB razem) · Shift+Enter nowa linia
            </span>
            <span>
              {queuedFiles.length > 0
                ? `${queuedFiles.length} zał. (${formatBytes(totalQueuedBytes)})`
                : charCount > 0
                  ? `${charCount.toLocaleString('pl-PL')} znaków`
                  : 'Gotowy do pisania'}
            </span>
          </div>
        </div>
      </div>
    );
  }
);

ChatComposer.displayName = 'ChatComposer';

