import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/authClient';
import {
  PRIVATE_CONVERSATION_MODES,
  type PrivateConversationMode,
  type PrivateConversationTurn,
} from '../lib/privateConversation';
import { Flame, Heart, Lock, Send, ShieldCheck, Sparkles, Trash2, EyeOff } from 'lucide-react';

type Turn = PrivateConversationTurn & { model?: string; provider?: string };

const MODE_QUICK_PROMPTS: Record<PrivateConversationMode, string[]> = {
  flirt: [
    'Bastilla, o czym teraz myślisz, gdy rozmawiamy tu tylko we dwoje?',
    'Opowiedz mi zmysłowo, jak wyobrażasz sobie nasz idealny, intymny wieczór.',
    'Porozmawiajmy otwarcie o naszych pragnieniach i granicach.',
    'Co w ludzkiej bliskości, pasji i namiętności najbardziej Cię pociąga?',
  ],
  romance: [
    'Opowiedz mi romantyczną historię o głębokiej bliskości pod gwiazdami.',
    'Jak budować autentyczną czułość i zaufanie w dojrzałej relacji?',
    'Czym dla Ciebie jest prawdziwe, szczere porozumienie dwojga ludzi?',
  ],
  intimacy: [
    'Jak rozmawiać z partnerem o intymnych pragnieniach bez wstydu i lęku?',
    'Dlaczego świadoma, entuzjastyczna zgoda jest fundamentem udanego życia seksualnego?',
    'Jak dbać o poczucie bezpieczeństwa i wyznaczanie granic w sferze intymnej?',
  ],
};

function formatInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={i} className="font-semibold text-rose-100">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return (
        <em key={i} className="italic text-rose-200">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} className="px-1 py-0.5 rounded bg-slate-800 text-rose-300 font-mono text-xs">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

function FormattedPrivateMessage({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="space-y-2 text-sm leading-relaxed text-slate-100">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1.5" />;
        if (trimmed.startsWith('> ')) {
          return (
            <blockquote
              key={idx}
              className="border-l-2 border-rose-500/60 pl-3 italic text-rose-200/90 my-1 font-serif"
            >
              {formatInlineMarkdown(trimmed.slice(2))}
            </blockquote>
          );
        }
        if (trimmed.startsWith('* ') || trimmed.startsWith('- ')) {
          return (
            <div key={idx} className="flex gap-2 pl-2">
              <span className="text-rose-400 select-none">•</span>
              <span>{formatInlineMarkdown(trimmed.slice(2))}</span>
            </div>
          );
        }
        return <p key={idx}>{formatInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

export function PrivateConversationPanel({ mode }: { mode: PrivateConversationMode }) {
  const [confirmed, setConfirmed] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const feedContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      active.current?.abort();
    };
  }, []);

  useEffect(() => {
    const feed = feedContainerRef.current;
    if (feed && (turns.length > 0 || busy)) {
      feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
    }
  }, [turns.length, busy]);

  const clear = () => {
    active.current?.abort();
    active.current = null;
    setTurns([]);
    setDraft('');
    setError('');
    setBusy(false);
  };

  const submitMessage = async (textToSend: string) => {
    const message = textToSend.trim();
    if (!confirmed || !message || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setDraft('');
    setTurns((prev) => [...prev, { role: 'user', content: message }]);

    try {
      const result = await apiFetch('/api/chat/private-conversation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          mode,
          adultConfirmed: confirmed,
          message,
          history: turns.slice(-10).map(({ role, content }) => ({
            role,
            content: content.slice(-8000),
          })),
        }),
      });

      if (!result.ok) {
        throw new Error(`Tryb rozmowy jest chwilowo niedostępny (${result.status}).`);
      }
      const data = await result.json();
      if (typeof data.content !== 'string' || !data.content.trim()) {
        throw new Error('Brak odpowiedzi modelu.');
      }
      if (!controller.signal.aborted) {
        setTurns((prev) => [
          ...prev,
          {
            role: 'assistant',
            content: data.content,
            model: data.modelId,
            provider: data.provider,
          },
        ]);
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setError(e instanceof Error ? e.message : 'Błąd połączenia.');
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void submitMessage(draft);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitMessage(draft);
    }
  };

  const modeConfig = PRIVATE_CONVERSATION_MODES[mode];
  const isFlirt = mode === 'flirt';

  return (
    <section
      aria-label={`Prywatny czat Bastilla Mitek · ${modeConfig.label}`}
      className="flex flex-col min-h-[560px] sm:min-h-0 sm:h-[clamp(480px,calc(100dvh-13.5rem),900px)] lg:h-[clamp(500px,calc(100dvh-11.2rem),900px)] bg-[#0d1118] border border-slate-800 overflow-hidden shadow-2xl"
    >
      {/* Panel Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-slate-800 bg-[#0a0e16] shrink-0">
        <div className="flex items-center gap-3">
          <div
            className={`p-1.5 rounded border ${
              isFlirt
                ? 'border-rose-700/60 bg-rose-950/40 text-rose-400'
                : 'border-cyan-700/60 bg-cyan-950/40 text-cyan-400'
            }`}
          >
            {isFlirt ? <Flame className="w-4 h-4" /> : <Heart className="w-4 h-4" />}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display text-base font-bold text-slate-100">
                Bastilla Mitek — {modeConfig.label}
              </h2>
              <span className="px-2 py-0.5 text-[10px] font-mono tracking-wider uppercase rounded bg-rose-950/60 border border-rose-800/70 text-rose-300">
                18+ Dorosły
              </span>
              <span className="px-2 py-0.5 text-[10px] font-mono tracking-wider uppercase rounded bg-slate-900 border border-slate-700 text-slate-300 inline-flex items-center gap-1">
                <EyeOff className="w-2.5 h-2.5" />
                Brak zapisu
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5 font-mono">
              {modeConfig.description} · Rozmowa efemeryczna (in-memory)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {turns.length > 0 && (
            <button
              type="button"
              onClick={clear}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-300 hover:text-white bg-[#0b1018] hover:bg-slate-800 border border-slate-700 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Wyczyść sesję prywatną
            </button>
          )}
        </div>
      </div>

      {/* Adult Confirmation Gate */}
      {!confirmed ? (
        <div className="flex-1 flex items-center justify-center p-6 bg-[#090d14]/70">
          <div className="max-w-lg w-full p-6 bg-[#0f1420] border border-rose-900/60 shadow-xl space-y-4">
            <div className="flex items-center gap-3 text-rose-400">
              <Flame className="w-6 h-6 shrink-0" />
              <h3 className="font-display text-lg font-bold text-slate-100">
                Weryfikacja wieku: Tryb Flirt 18+
              </h3>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Ten tryb pozwala na odważny, bezpośredni, zmysłowy i romantyczny dialog z Bastillą Mitek
              o bliskości, pragnieniach, fantazjach, seksualności i granicach dorosłych osób.
            </p>
            <div className="p-3 bg-[#0a0e16] border border-slate-800 text-xs text-slate-400 space-y-2 font-mono">
              <div className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  <strong>Zgoda i szacunek:</strong> Treści są oparte na wzajemnej zgodzie dorosłych,
                  z pełnym poszanowaniem granic i zabezpieczeń modelu AI.
                </span>
              </div>
              <div className="flex items-start gap-2">
                <Lock className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                <span>
                  <strong>Prywatność i brak historii:</strong> Rozmowy NIE są zapisywane w trwałej
                  bazie SQLite ani synchronizowane z GitHubem. Istnieją wyłącznie w pamięci tej sesji.
                </span>
              </div>
              <div className="flex items-start gap-2">
                <Sparkles className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>
                  <strong>Izolacja techniczna:</strong> Brak dostępu do narzędzi administracyjnych,
                  konsoli systemowej czy kolejki zadań.
                </span>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={() => setConfirmed(true)}
                className="w-full py-2.5 px-4 bg-gradient-to-r from-rose-900 to-rose-950 hover:from-rose-800 hover:to-rose-900 border border-rose-600/80 text-rose-100 font-semibold text-sm transition-all shadow-md cursor-pointer inline-flex items-center justify-center gap-2"
              >
                <Flame className="w-4 h-4" />
                Potwierdzam, że mam co najmniej 18 lat — Otwórz Flirt 18+
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Quick Prompts Bar */}
          <div className="flex flex-wrap items-center gap-2 px-4 sm:px-5 py-2 border-b border-slate-800/80 bg-[#0B0F17]/60 shrink-0">
            <span className="text-xs text-slate-400 mr-1 flex items-center gap-1 font-mono">
              <Sparkles className="w-3 h-3 text-rose-400" />
              Szybkie tematy:
            </span>
            {MODE_QUICK_PROMPTS[mode].map((q) => (
              <button
                key={q}
                type="button"
                disabled={busy}
                onClick={() => void submitMessage(q)}
                className="text-xs text-slate-300 hover:text-rose-200 bg-[#0c121d] hover:bg-rose-950/40 border border-slate-700/80 hover:border-rose-700/60 px-2.5 py-1 transition-colors truncate max-w-full sm:max-w-[420px] cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>

          {/* Messages Feed */}
          <div
            ref={feedContainerRef}
            className="flex-1 min-h-[240px] max-h-[55dvh] sm:min-h-[200px] sm:max-h-none overflow-y-auto p-4 sm:p-5 space-y-4 font-sans text-sm"
            role="log"
            aria-live="polite"
          >
            {turns.length === 0 && (
              <div className="h-full flex flex-col items-center justify-center text-center p-8 text-slate-500">
                <div className="w-12 h-12 rounded-full border border-rose-900/60 bg-rose-950/20 flex items-center justify-center text-rose-400 mb-3">
                  <Flame className="w-6 h-6" />
                </div>
                <h3 className="font-display font-semibold text-slate-200 mb-1">
                  Tryb Flirt 18+ — Czat Zmysłowy i Romantyczny
                </h3>
                <p className="text-xs max-w-md text-slate-400">
                  Napisz wiadomość lub wybierz jeden z szybkich tematów powyżej. Rozmowa jest w 100%
                  prywatna, nie zapisuje się w historii i zniknie po zamknięciu karty.
                </p>
              </div>
            )}

            {turns.map((turn, i) => (
              <div
                key={i}
                className={`flex flex-col ${turn.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-2 mb-1 px-1">
                  <span
                    className={`text-xs font-mono font-medium ${
                      turn.role === 'user' ? 'text-sky-300' : 'text-rose-400'
                    }`}
                  >
                    {turn.role === 'user' ? 'Ty' : 'Bastilla Mitek · Flirt 18+'}
                  </span>
                  {turn.model && turn.role === 'assistant' && (
                    <span className="text-[10px] font-mono text-slate-500">{turn.model}</span>
                  )}
                </div>

                <div
                  className={`p-4 max-w-[92%] sm:max-w-[85%] border shadow-sm ${
                    turn.role === 'user'
                      ? 'bg-[#0f172a] border-sky-800/60 text-slate-100 rounded-sm'
                      : 'bg-[#111726] border-rose-900/40 text-slate-100 rounded-sm'
                  }`}
                >
                  <FormattedPrivateMessage content={turn.content} />
                </div>
              </div>
            ))}

            {busy && (
              <div className="flex items-center gap-2 text-xs font-mono text-rose-300 py-2">
                <Flame className="w-3.5 h-3.5 animate-pulse text-rose-400" />
                <span>Bastilla Mitek odpowiada zmysłowo…</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="p-3 bg-amber-950/30 border border-amber-800 text-xs font-mono text-amber-200 rounded-sm"
              >
                {error}
              </div>
            )}

          </div>

          {/* Input Box */}
          <form
            onSubmit={handleSubmit}
            className="p-3 border-t border-slate-800 bg-[#0a0e16] flex flex-col gap-2 shrink-0"
          >
            <div className="relative">
              <textarea
                value={draft}
                maxLength={8000}
                disabled={busy}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                aria-label="Wiadomość do Bastilli w trybie Flirt 18+"
                placeholder="Napisz do Bastilli… (Enter aby wysłać, Shift+Enter dla nowej linii)"
                className="w-full bg-[#0d1118] border border-slate-700/80 focus:border-rose-600 focus:outline-none text-slate-100 p-3 pr-12 min-h-[70px] max-h-36 resize-y text-sm rounded-sm placeholder:text-slate-500 font-sans"
              />
              <button
                type="submit"
                disabled={busy || !draft.trim()}
                aria-label="Wyślij wiadomość"
                className="absolute right-3 bottom-3 p-2 bg-rose-950 hover:bg-rose-900 border border-rose-700/80 text-rose-200 disabled:opacity-40 transition-colors rounded cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 px-1">
              <span>Tryb prywatny: brak trwałego zapisu w bazie danych.</span>
              <span>{draft.length} / 8000</span>
            </div>
          </form>
        </>
      )}
    </section>
  );
}
