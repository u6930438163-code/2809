import { PlusToolsPanel } from './PlusToolsPanel';
import { PdfStudio } from './PdfStudio';
import { Bot, ChevronDown, ChevronRight, Database, Send, Shield, Terminal, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/authClient';
import { SpherePanel, type Snapshot } from './SpherePanel';
import { useEffect, useRef, useState } from 'react';
import type { SubagentStatusSnapshot } from '../../server/subagentBridge';
import type { ChatChannel, ChatMessage, Priorytet0Verification } from '../lib/types';
import { StatusBadge } from './StatusBadge';

interface AgentChatPanelProps {
  messages: ChatMessage[];
  verification: Priorytet0Verification | null;
  subagentStatus?: SubagentStatusSnapshot | null;
  channel: ChatChannel;
  onChannelChange: (channel: ChatChannel) => void;
  sending: boolean;
  expanding: boolean;
  note: string;
  onContinue: (msg: ChatMessage) => void;
  onStop: () => void;
  onSendMessage: (text: string, image?: File, channel?: ChatChannel) => void;
  onVerificationUpdated?: (v: Priorytet0Verification) => void;
  onClearHistory: () => void;
  onNavigateToMission?: () => void;
}

const QUICK_PROMPTS = [
  'Cześć Bastilla, jak się masz? Opowiedz krótko, na jakim silniku teraz działasz.',
  'Bastilla Mitek: wylistuj pliki projektu i uruchom testy jednostkowe.',
  'Uruchom diagnostykę ARS-360 Kobayashi Maru V4 i wskaż aktualny stan systemu.',
];
const ARS28_QUICK_PROMPTS = [
  'ARS28 status',
  'ARS28 verify {"tasks":[{"id":"linear","kind":"linear","input":{"a":3,"b":5,"c":2}}]}',
  'ARS28, zaproponuj bezpieczny plan dla mojego celu i poproś o brakujące dane.',
];

function formatInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={i} className="font-semibold text-slate-100">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={i}
          className="px-1 py-0.5 rounded bg-slate-800/80 text-sky-300 font-mono text-xs"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

function FormattedMessage({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5 text-sm leading-relaxed">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1" />;
        if (/^#{1,4}\s+/.test(trimmed)) {
          return (
            <p key={idx} className="font-semibold text-cyan-200 pt-1">
              {formatInlineMarkdown(trimmed.replace(/^#{1,4}\s+/, ''))}
            </p>
          );
        }
        if (trimmed.startsWith('* ') || trimmed.startsWith('- ')) {
          return (
            <div key={idx} className="flex gap-2 pl-2">
              <span className="text-slate-500 select-none">•</span>
              <span>{formatInlineMarkdown(trimmed.slice(2))}</span>
            </div>
          );
        }
        return <p key={idx}>{formatInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

export function AgentChatPanel({
  messages,
  verification,
  subagentStatus,
  channel,
  onChannelChange,
  sending,
  expanding,
  note,
  onContinue,
  onStop,
  onSendMessage,
  onVerificationUpdated,
  onClearHistory,
  onNavigateToMission,
}: AgentChatPanelProps) {
  const quickPrompts = channel === 'ars28' ? ARS28_QUICK_PROMPTS : QUICK_PROMPTS;
  const lastReply = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant' && m.provider && m.provider !== 'System Error');
  const [probe, setProbe] = useState('');
  const [checking, setChecking] = useState(false);

  async function checkEngine() {
    setChecking(true);
    try {
      const r = await apiFetch('/api/verify?refresh=1');
      if (!r.ok) throw Error();
      const v = (await r.json()) as Priorytet0Verification;
      onVerificationUpdated?.(v);
      const time = new Date().toLocaleTimeString('pl-PL');
      setProbe(
        v.API_CONNECTION_STATUS === 'CONNECTED'
          ? `${time} · ${v.ACTUAL_MODEL_ID} odpowiedział · ${v.REAL_RESPONSE_LATENCY}`
          : `${time} · Błąd silnika GPT-OSS 20B: ${v.primaryAgentError || v.API_CONNECTION_STATUS}`
      );
    } catch {
      setProbe('Nie udało się odczytać statusu silnika GPT-OSS 20B.');
    } finally {
      setChecking(false);
    }
  }

  const [draft, setDraft] = useState('');
  const [selectedImage,setSelectedImage]=useState<File|null>(null);
  const [imageError,setImageError]=useState('');
  const [expandedDetails, setExpandedDetails] = useState<Record<string, boolean>>({});
  const [showSphere, setShowSphere] = useState(false);
  const [background, setBackground] = useState<Snapshot | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const response = await apiFetch('/api/subagent/background', { signal: controller.signal });
        if (!response.ok) throw Error();
        const state = await response.json();
        if (!controller.signal.aborted) setBackground(state);
      } catch {
        if (!controller.signal.aborted) setBackground(null);
      }
    }
    void refresh();
    const timer = setInterval(refresh, 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);

  const [showSubagentMemory, setShowSubagentMemory] = useState(false);
  const feedContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const feed = feedContainerRef.current;
    if (feed && (messages.length > 0 || sending)) {
      feed.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' });
    }
  }, [messages.length, sending]);

  const toggleDetail = (id: string) => {
    setExpandedDetails((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const submitDraft = () => {
    if ((!draft.trim()&&!selectedImage) || sending) return;
    onSendMessage(draft.trim() || 'Opisz obraz i odczytaj widoczny tekst.',selectedImage??undefined,channel);
    setDraft('');
    setSelectedImage(null);
    setImageError('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitDraft();
  };

  const hasDrawerOpen = showSphere || showSubagentMemory;

  return (
    <div
      className={`flex flex-col bg-[#0d1118] border border-slate-800 overflow-hidden ${
        hasDrawerOpen
          ? 'min-h-[clamp(520px,calc(100dvh-11.2rem),900px)]'
          : 'min-h-[560px] sm:min-h-0 sm:h-[clamp(480px,calc(100dvh-13.5rem),900px)] lg:h-[clamp(500px,calc(100dvh-11.2rem),900px)]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-slate-800 bg-[#0a0e16] shrink-0">
        <div>
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-cyan-400 shrink-0" />
            <h2 className="font-display text-base font-bold text-slate-100">
              {channel === 'ars28' ? 'Bastilla Mitek — Kanał ARS28' : 'Bastilla Mitek — Czat (GPT-OSS 20B)'}
            </h2>
          </div>
          {channel === 'bastilla' ? (
            <p className="text-xs text-slate-400 mt-0.5 font-mono">
              GPT-OSS 20B ·{' '}
              <span className="text-cyan-300">
                {verification?.ACTUAL_MODEL_ID && verification.ACTUAL_MODEL_ID !== 'none'
                  ? verification.ACTUAL_MODEL_ID
                  : 'openai/gpt-oss-20b'}
              </span>{' '}
              · {verification?.ACTUAL_PROVIDER || 'GPT-OSS 20B (Bastilla Mitek)'}
              {verification?.REAL_RESPONSE_LATENCY && verification.REAL_RESPONSE_LATENCY !== 'unavailable'
                ? ` · ${verification.REAL_RESPONSE_LATENCY}`
                : ''}
              {' · '}
              <button
                type="button"
                className="text-sky-300 underline cursor-pointer"
                disabled={checking}
                onClick={checkEngine}
              >
                {checking ? 'Sprawdzam…' : 'Sprawdź GPT-OSS 20B'}
              </button>
              {probe && (
                <span className="block text-sky-200" role="status">
                  {probe}
                </span>
              )}
            </p>
          ) : (
            <p className="text-xs text-cyan-200 mt-0.5 font-mono">
              ARS28 · planowanie grafu i weryfikowane obliczenia · kontekst kanału odseparowany
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="chat-channel">Kanał czatu</label>
          <select
            id="chat-channel"
            value={channel}
            disabled={sending}
            onChange={(event) => {
              onChannelChange(event.target.value === 'ars28' ? 'ars28' : 'bastilla');
              setSelectedImage(null);
              setImageError('');
            }}
            className="px-2.5 py-1.5 text-xs font-mono text-slate-200 bg-[#0b1018] border border-slate-700 rounded max-w-full min-w-0"
          >
            <option value="bastilla">Bastilla · narzędzia operatora</option>
            <option value="ars28">ARS28 · osobny kanał</option>
          </select>
          {channel === 'bastilla' && (
            <>
              <button
                type="button"
                aria-expanded={showSubagentMemory}
                onClick={() => setShowSubagentMemory((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono text-cyan-200 bg-[#0b1018] hover:bg-slate-800 border border-cyan-800/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                <span>
                  Pamięć ({subagentStatus?.memoryCount ?? 0}) · Zadania ({subagentStatus?.tasksCount ?? 0})
                </span>
              </button>
              <button
                type="button"
                aria-expanded={showSphere}
                onClick={() => setShowSphere((v) => !v)}
                className="text-xs font-mono text-cyan-200 border border-cyan-800 px-2 py-1 rounded cursor-pointer"
              >
                Sfera 0D ·{' '}
                {background
                  ? background.paused
                    ? 'pauza'
                    : background.running
                    ? 'aktywna'
                    : 'wyłączona'
                  : 'bez danych'}
              </button>
              {onNavigateToMission && (
                <button
                  type="button"
                  onClick={onNavigateToMission}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold bg-cyan-950/60 hover:bg-cyan-900/80 text-cyan-200 border border-cyan-700/80 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  title="Przejdź do Centrum Dowodzenia Misją Subagenta"
                >
                  <Shield className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Misja Subagenta</span>
                </button>
              )}
              {verification && <StatusBadge status={verification.AGENT_CONNECTION_STATUS} />}
            </>
          )}
          <button
            type="button"
            onClick={onClearHistory}
            aria-label={`Wyczyść historię kanału ${channel === 'ars28' ? 'ARS28' : 'Bastilla'}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-300 hover:text-white bg-[#0b1018] hover:bg-slate-800 border border-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Wyczyść kanał
          </button>
        </div>
      </div>

      {channel === 'bastilla' && verification && verification.API_CONNECTION_STATUS !== 'CONNECTED' && (
        <div
          role="alert"
          className="border-b border-amber-900/60 bg-amber-950/20 px-5 py-2 text-xs font-mono text-amber-200 shrink-0"
        >
          Silnik GPT-OSS 20B wymaga skonfigurowanego VLLM_BASE_URL (+ VLLM_API_KEY) lub CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN po stronie serwera.
          {verification.primaryAgentError ? ` Szczegóły: ${verification.primaryAgentError}` : ''}
        </div>
      )}

      {channel === 'ars28' && (
        <div role="note" className="border-b border-amber-900/60 bg-amber-950/20 px-5 py-2 text-xs text-amber-200 shrink-0">
          Dowolny tekst możesz opisać w tym kanale; dostępne są wyłącznie ograniczone narzędzia ARS28. Brak terminala, powłoki i działań na hoście. Naturalny język może wymagać modelu Gemini; polecenia `ARS28 status`, `ARS28 verify &#123;...&#125;` i `ARS28 &#123;...&#125;` są liczone lokalnie.
        </div>
      )}

      {showSphere &&
        (background?.points ? (
          <SpherePanel state={background} update={setBackground} />
        ) : (
          <p className="p-3 text-amber-300 shrink-0 border-b border-slate-800">Brak aktualnego odczytu 0D.</p>
        ))}

      {showSubagentMemory && (
        <div className="border-b border-cyan-900/60 bg-[#080d16] px-5 py-3 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono max-h-56 overflow-y-auto shrink-0">
          <div>
            {background && (
              <div className="mb-2 text-slate-300">
                Administracja · {background.cycles} cykli ·{' '}
                {background.lastRun ? new Date(background.lastRun).toLocaleTimeString('pl-PL') : '—'}
                <br />
                SQLite {background.database} · GitHub {background.sync} · Most MCP {background.relay}
              </div>
            )}
            <div className="text-cyan-400 font-semibold mb-1.5">Pamięć trwała Bastilla Mitek (SQLite)</div>
            {(subagentStatus?.recentMemory ?? []).length === 0 ? (
              <div className="text-slate-500">Brak wpisów w pamięci SQLite.</div>
            ) : (
              <ul className="space-y-1 text-slate-300">
                {(subagentStatus?.recentMemory ?? []).map((m) => (
                  <li key={m.key} className="truncate">
                    <span className="text-cyan-300">{m.key}:</span> {m.value}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <div className="text-cyan-400 font-semibold mb-1.5">Kolejka zadań (task_queue)</div>
            {(subagentStatus?.recentTasks ?? []).length === 0 ? (
              <div className="text-slate-500">Brak wykonanych zadań w kolejce.</div>
            ) : (
              <ul className="space-y-1 text-slate-300">
                {(subagentStatus?.recentTasks ?? []).map((t) => (
                  <li key={t.id} className="truncate">
                    <span className={t.status === 'completed' ? 'text-emerald-400' : 'text-amber-300'}>
                      [{t.status}]
                    </span>{' '}
                    {t.name} ({t.command})
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Quick Prompts */}
      <div className="flex flex-wrap items-center gap-2 px-4 sm:px-5 py-2 border-b border-slate-800/80 bg-[#0B0F17]/60 shrink-0">
        <span className="text-xs text-slate-400 mr-1">Szybki start:</span>
        {channel === 'bastilla' && (
          <>
            <PdfStudio />
            <PlusToolsPanel lastReply={lastReply?.content} onUseText={setDraft} />
          </>
        )}
        {quickPrompts.map((q) => (
          <button
            key={q}
            type="button"
            disabled={sending}
            onClick={() => onSendMessage(q, undefined, channel)}
            className="text-xs px-2.5 py-1 bg-[#0b1018] hover:bg-slate-800 text-slate-300 border border-slate-700/70 transition-colors text-left truncate max-w-full sm:max-w-xs cursor-pointer"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Messages Feed */}
      <div
        ref={feedContainerRef}
        className={`flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 ${
          hasDrawerOpen ? 'min-h-[280px] max-h-[60dvh]' : 'min-h-[240px] max-h-[55dvh] sm:min-h-[200px] sm:max-h-none'
        }`}
      >
        {messages.length === 0 && !sending ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-lg mx-auto space-y-2">
            <p className="text-sm font-medium text-slate-200">
              {channel === 'ars28' ? 'Osobny kanał ARS28' : 'Czat z Bastillą Mitek (GPT-OSS 20B)'}
            </p>
            <p className="text-xs text-slate-400 leading-relaxed">
              {channel === 'ars28'
                ? 'Możesz wpisać polecenie zwykłym językiem. Model może pomóc przełożyć je na jawny, sprawdzalny plan ARS28; dostępne są tylko obliczenia i operacje na abstrakcyjnym grafie.'
                : 'Możesz porozmawiać swobodnie albo wydać polecenie w SYSTEM 2810 — narzędzia operatora i Studio PDF działają bezpośrednio w tej rozmowie.'}
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-3xl w-full rounded-lg p-4 border ${
                  msg.role === 'user'
                    ? 'bg-sky-950/30 border-sky-800/60 text-slate-100'
                    : 'bg-[#0B0F17] border-slate-800 text-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-800/70 text-xs text-slate-400 font-mono">
                  <span>
                    {msg.role === 'user'
                      ? 'Ty (Operator)'
                      : `Bastilla Mitek · ${msg.modelId || 'openai/gpt-oss-20b'}`}
                  </span>
                  <span className="tabular-nums">
                    {new Date(msg.timestamp).toLocaleTimeString('pl-PL')}
                    {msg.latencyMs ? ` · ${msg.latencyMs} ms` : ''}
                  </span>
                </div>

                <FormattedMessage content={msg.content} />
                {channel === 'bastilla' && msg.role === 'assistant' && msg.content && <PdfStudio text={msg.content} />}
                {channel === 'bastilla' &&
                  lastReply?.id === msg.id &&
                  msg.id.startsWith('a-') &&
                  msg.modelId !== 'bez modelu' &&
                  !sending && (
                    <button
                      type="button"
                      onClick={() => onContinue(msg)}
                      className="mt-3 text-xs text-cyan-300 underline cursor-pointer"
                    >
                      Kontynuuj odpowiedź
                    </button>
                  )}

                {/* Execution Details Disclosure under every AI reply */}
                {msg.role === 'assistant' && (
                  <div className="mt-3 pt-2.5 border-t border-slate-800/70">
                    <button
                      type="button"
                      aria-expanded={Boolean(expandedDetails[msg.id])}
                      onClick={() => toggleDetail(msg.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-mono text-sky-400 hover:text-sky-300 transition-colors cursor-pointer"
                    >
                      {expandedDetails[msg.id] ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                      Execution Details ({msg.executionDetails?.length ?? 0} operacji)
                    </button>

                    {expandedDetails[msg.id] && (
                      <div className="mt-2.5 space-y-2 rounded bg-[#121824] border border-slate-800 p-3 text-xs font-mono">
                        <div className="text-slate-400">
                          Agent: {msg.requestedAgent || 'Bastilla Mitek · openai/gpt-oss-20b'} ·
                          Silnik: {msg.modelId || 'openai/gpt-oss-20b'} (
                          {msg.provider || 'GPT-OSS 20B (Bastilla Mitek)'})
                        </div>
                        {msg.executionDetails && msg.executionDetails.length > 0 ? (
                          msg.executionDetails.map((d, idx) => (
                            <div
                              key={`${msg.id}-exec-${idx}`}
                              className="p-2.5 rounded bg-[#0B0F17] border border-slate-800/80 space-y-1"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-slate-300">
                                <span className="inline-flex items-center gap-1.5 text-sky-300">
                                  <Terminal className="w-3 h-3" />
                                  {d.tool}: {d.command}
                                </span>
                                <span className="text-slate-400 tabular-nums">
                                  host={d.hostId} · exit={d.exitCode} · {d.durationMs} ms
                                </span>
                              </div>
                              <pre className="text-[11px] text-slate-400 whitespace-pre-wrap break-all max-h-40 overflow-y-auto">
                                {d.output}
                              </pre>
                            </div>
                          ))
                        ) : (
                          <div className="text-slate-500">
                            {channel === 'ars28'
                              ? 'Odpowiedź bez wywołania narzędzia ARS28.'
                              : 'Bastilla Mitek odpowiedziała bezpośrednio na silniku GPT-OSS 20B bez dodatkowych narzędzi powłoki.'}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))
        )}

        {note && (
          <p role="status" className="text-xs text-amber-300">
            {note}
          </p>
        )}
        {sending && (
          <div className="flex flex-col items-start" role="status" aria-live="polite">
            <div className="max-w-md rounded-lg px-4 py-3 border border-cyan-900/60 bg-[#0B0F17] text-xs font-mono text-cyan-300 flex items-center gap-2.5">
              <span className="inline-block w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
              <span>
                {expanding ? 'Bastilla Mitek dopisuje kolejną część…' : 'Bastilla Mitek myśli...'}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Vision: the selected image is sent only with the explicit chat submission. */}
      {(selectedImage||imageError)&&<div className="px-4 pt-2 text-xs text-cyan-300 flex items-center gap-2 shrink-0">
        {selectedImage&&<><span>Vision: obraz gotowy do wysłania ({Math.ceil(selectedImage.size/1024)} KiB)</span><button type="button" className="underline" onClick={()=>setSelectedImage(null)}>Usuń</button></>}
        {imageError&&<span role="alert" className="text-rose-300">{imageError}</span>}
      </div>}
      {/* Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="p-3 sm:p-4 border-t border-slate-800 bg-[#0F1520] flex items-end gap-2 sm:gap-3 shrink-0"
      >
        <label className={`text-xs px-2 py-2.5 rounded border border-slate-700 text-cyan-300 shrink-0 ${channel === 'ars28' ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`} title={channel === 'ars28' ? 'Kanał ARS28 obsługuje wyłącznie tekst' : 'Załącz obraz do analizy Gemini 3.5 Flash Lite'}>
          Vision<input type="file" className="sr-only" aria-label="Załącz obraz do czatu" accept="image/png,image/jpeg,image/webp" disabled={sending || channel === 'ars28'} onChange={event=>{
            const file=event.target.files?.[0];event.target.value='';
            if(!file)return;
            if(file.size>2*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type)){
              setSelectedImage(null);setImageError('Wybierz PNG, JPEG lub WebP do 2 MiB.');return;
            }
            setSelectedImage(file);setImageError('');
          }}/>
        </label>
        <label htmlFor="agent-chat-input"  className="sr-only">
          Wiadomość do Bastilli Mitek
        </label>
        <textarea
          id="agent-chat-input"
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submitDraft();
            }
          }}
          placeholder={channel === 'ars28' ? 'Wpisz dowolne polecenie lub zadanie dla kanału ARS28...' : 'Napisz do Bastilli Mitek (GPT-OSS 20B · Enter wysyła, Shift+Enter nowa linia)...'}
          className="flex-1 px-3.5 py-2.5 text-sm rounded-md bg-[#0B0F17] border border-slate-700 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500 resize-none min-h-[42px] max-h-32 leading-snug"
        />
        {expanding ? (
          <button
            type="button"
            onClick={onStop}
            className="rounded border border-amber-600 p-2 text-sm text-amber-200 cursor-pointer"
          >
            Zatrzymaj
          </button>
        ) : (
          <button
            type="submit"
            disabled={sending || (!draft.trim()&&!selectedImage)}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-md bg-sky-600 hover:bg-sky-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            {sending ? 'Przetwarzanie...' : 'Wyślij'}
          </button>
        )}
      </form>
    </div>
  );
}
