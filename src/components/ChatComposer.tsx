import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Lock, Send } from 'lucide-react';

interface ChatComposerProps {
  isConnected: boolean;
  sending: boolean;
  quickPrompts: string[];
  onSend: (text: string) => Promise<void>;
}

export const ChatComposer: React.FC<ChatComposerProps> = React.memo(
  ({ isConnected, sending, quickPrompts, onSend }) => {
    const [draft, setDraft] = useState('');
    const [sendError, setSendError] = useState('');
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const resizeRafRef = useRef<number | null>(null);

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
      };
    }, []);

    const submitText = useCallback(
      async (rawText: string, clearDraft: boolean) => {
        const trimmed = rawText.trim();
        if (!trimmed || sending || !isConnected) return;
        setSendError('');
        if (clearDraft) {
          setDraft('');
          if (textareaRef.current) {
            textareaRef.current.style.height = '44px';
          }
        }
        try {
          await onSend(trimmed);
        } catch (err) {
          if (clearDraft) {
            setDraft(trimmed);
            adjustHeight();
          }
          setSendError(err instanceof Error ? err.message : 'Błąd transmisji w tunelu VPN E2E.');
        } finally {
          requestAnimationFrame(() => textareaRef.current?.focus());
        }
      },
      [adjustHeight, isConnected, onSend, sending]
    );

    const handleSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      void submitText(draft, true);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void submitText(draft, true);
      }
    };

    const charCount = draft.length;

    return (
      <div className="border-t border-slate-800 bg-[#090d14] px-3 sm:px-5 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0">
        <div className="max-w-5xl mx-auto space-y-2">
          {/* Quick prompts row */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            {quickPrompts.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={!isConnected || sending}
                onClick={() => void submitText(prompt, false)}
                className="px-2.5 py-1.5 text-xs font-mono border border-slate-800 bg-[#0d1118] text-slate-300 hover:text-cyan-300 hover:border-cyan-800 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {prompt}
              </button>
            ))}
          </div>

          {sendError && (
            <p className="text-xs text-rose-400 font-mono" role="alert">
              {sendError}
            </p>
          )}

          <form onSubmit={handleSubmit} className="flex items-end gap-2 sm:gap-3">
            <div className="relative flex-1 min-w-0">
              <label htmlFor="vpn-chat-input" className="sr-only">
                Wiadomość VPN End-to-End
              </label>
              <textarea
                ref={textareaRef}
                id="vpn-chat-input"
                rows={1}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  adjustHeight();
                }}
                onKeyDown={handleKeyDown}
                disabled={!isConnected}
                readOnly={sending}
                placeholder={
                  isConnected
                    ? 'Napisz do 2809 bez limitu znaków…'
                    : 'Tunel VPN rozłączony — kliknij „Połącz VPN E2E”'
                }
                className="w-full min-h-[44px] max-h-[200px] resize-none bg-[#07090e] border border-slate-700 focus:border-cyan-500 focus:outline-none px-3.5 sm:px-4 py-2.5 text-sm leading-relaxed text-slate-100 placeholder:text-slate-500 disabled:opacity-50"
              />
            </div>

            <button
              type="submit"
              disabled={!isConnected || sending || !draft.trim()}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 sm:px-5 py-2.5 text-sm font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {isConnected ? <Send className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
              <span>{sending ? 'Wysyłanie…' : 'Wyślij VPN'}</span>
            </button>
          </form>

          <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums">
            <span>Bez limitu znaków · Shift+Enter nowa linia</span>
            <span>
              {charCount > 0 ? `${charCount.toLocaleString('pl-PL')} znaków` : 'Gotowy do pisania'}
            </span>
          </div>
        </div>
      </div>
    );
  }
);

ChatComposer.displayName = 'ChatComposer';
