import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/authClient';
import { PRIVATE_CONVERSATION_MODES, type PrivateConversationMode, type PrivateConversationTurn } from '../lib/privateConversation';

type Turn = PrivateConversationTurn & { model?: string; provider?: string };

export function PrivateConversationPanel({ mode }: { mode: PrivateConversationMode }) {
  const [confirmed, setConfirmed] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const clear = () => {
    active.current?.abort();
    active.current = null;
    setTurns([]);
    setDraft('');
    setError('');
    setBusy(false);
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const message = draft.trim();
    if (!confirmed || !message || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setDraft('');
    setTurns(prev => [...prev, { role: 'user', content: message }]);
    try {
      const result = await apiFetch('/api/chat/private-conversation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          mode, adultConfirmed: confirmed, message,
          history: turns.slice(-10).map(({ role, content }) => ({ role, content: content.slice(-8000) })),
        }),
      });
      if (!result.ok) throw new Error('Tryb rozmowy jest chwilowo niedostępny (' + result.status + ').');
      const data = await result.json();
      if (typeof data.content !== 'string' || !data.content.trim()) throw new Error('Brak odpowiedzi modelu.');
      if (!controller.signal.aborted) {
        setTurns(prev => [...prev, { role: 'assistant', content: data.content, model: data.modelId, provider: data.provider }]);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Błąd połączenia.');
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  };

  return <section className="flex flex-col min-h-[65vh] bg-[#0d1118] border border-slate-800 rounded-sm">
    <div className="p-4 bg-[#0a0e16] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-display font-bold text-slate-100">Bastilla Mitek · {PRIVATE_CONVERSATION_MODES[mode].label}</h2>
      <button type="button" className="px-3 py-1 border border-slate-700 text-slate-300" onClick={clear}>Wyczyść rozmowę</button>
    </div>
    <p className="p-4 text-xs text-slate-400 leading-relaxed">Rozmowa tekstowa, bez poleceń systemowych i bez zapisu w historii aplikacji. Treść jest przesyłana do Gemini; dostawca może ją przetwarzać według własnych zasad. Zmiana trybu lub wyjście z czatu czyści tę lokalną sesję.</p>
    {!confirmed ? <div className="p-4 text-slate-200">
      <label className="flex items-center gap-3"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> Potwierdzam, że mam co najmniej 18 lat.</label>
    </div> : <>
      <div className="flex-1 max-h-[58vh] overflow-y-auto p-4 space-y-3" aria-live="polite">
        {turns.map((turn, i) => <div key={i} className={turn.role === 'user' ? 'text-right' : 'text-left'}>
          <p className="text-xs text-cyan-300">{turn.role === 'user' ? 'Ty' : 'Bastilla Mitek'}{turn.model ? ' · ' + turn.model : ''}</p>
          <div className="inline-block max-w-[95%] text-left whitespace-pre-wrap break-words p-3 bg-[#111927] border border-slate-700 text-slate-100">{turn.content}</div>
        </div>)}
        {busy && <p className="text-xs text-cyan-300">Oczekiwanie na odpowiedź Gemini…</p>}
        {error && <p role="alert" className="text-amber-300 text-sm">{error}</p>}
      </div>
      <form className="p-3 border-t border-slate-800 flex flex-col gap-2" onSubmit={submit}>
        <textarea value={draft} maxLength={8000} disabled={busy} onChange={e => setDraft(e.target.value)}
          aria-label="Wiadomość prywatna" placeholder="Napisz wiadomość…" className="bg-[#090e18] border border-slate-700 text-slate-100 p-3 min-h-20" />
        <button type="submit" disabled={busy || !draft.trim()} className="self-end px-4 py-2 bg-cyan-950 border border-cyan-700 text-cyan-200 disabled:opacity-50">Wyślij</button>
      </form>
    </>}
  </section>;
}
