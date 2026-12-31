import { splitSvlUi } from '../lib/svlUi';
import { SvlCommandUi } from './SvlCommandUi';
import { PlusToolsPanel } from './PlusToolsPanel';
import { PdfStudio } from './PdfStudio';
import { Bot, ChevronDown, ChevronRight, Copy, Database, Send, Terminal, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/authClient';
import { SpherePanel, type Snapshot } from './SpherePanel';
import { useEffect, useRef, useState } from 'react';
import type { SubagentStatusSnapshot } from '../../server/subagentBridge';
import type { ChatMessage, Priorytet0Verification } from '../lib/types';
import { StatusBadge } from './StatusBadge';
import { BastillaGlyph } from './CommandCenterShell';
import { Button as SdkButton } from '@openai/apps-sdk-ui/components/Button';
import { Badge as SdkBadge } from '@openai/apps-sdk-ui/components/Badge';
import { QUICK_CHAT_PROMPTS, FOLLOW_UP_PROMPTS, QUICK_DIAGNOSTICS, appendSuggestion, summarizeReceipts, receiptState, describeDiagnostic, adminPlanDraft, type DiagnosticId, type DiagnosticResult } from '../lib/chatInteraction';

interface AgentChatPanelProps {
  messages: ChatMessage[];
  verification: Priorytet0Verification | null;
  subagentStatus?: SubagentStatusSnapshot | null;
  sending: boolean;
  expanding: boolean;
  note: string;
  onContinue: (msg: ChatMessage) => void;
  onStop: () => void;
  onSendMessage: (text: string, image?: File) => void;
  onVerificationUpdated?: (v: Priorytet0Verification) => void;
  onClearHistory: () => void;
}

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
  sending,
  expanding,
  note,
  onContinue,
  onStop,
  onSendMessage,
  onVerificationUpdated,
  onClearHistory,
}: AgentChatPanelProps) {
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
          : `${time} · Błąd silnika: ${v.primaryAgentError || v.API_CONNECTION_STATUS}`
      );
    } catch {
      setProbe('Nie udało się odczytać statusu silnika.');
    } finally {
      setChecking(false);
    }
  }

  const [draft, setDraft] = useState('');
  const [selectedImage,setSelectedImage]=useState<File|null>(null);
  const [imageError,setImageError]=useState('');
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [copyStatus, setCopyStatus] = useState<{id:string; text:string} | null>(null);
  const [diagnostic, setDiagnostic] = useState<{id:DiagnosticId; state:'running' | DiagnosticResult['state']; text:string; time?:string} | null>(null);
  const diagnosticBusy = useRef(false);
  const diagnosticController = useRef<AbortController | null>(null);
  useEffect(() => () => diagnosticController.current?.abort(), []);
  function composeSuggestion(text:string) {
    setDraft(current => appendSuggestion(current,text));
    composerRef.current?.focus();
  }
  async function copyReply(id:string, text:string) {
    try {
      if (!navigator.clipboard?.writeText) throw Error();
      await navigator.clipboard.writeText(text);
      setCopyStatus({ id, text:'Skopiowano odpowiedź' });
    } catch { setCopyStatus({ id, text:'Kopiowanie niedostępne — zaznacz i skopiuj tekst ręcznie.' }); }
  }
  async function runDiagnostic(id:DiagnosticId) {
    if (diagnosticBusy.current) return;
    const def = QUICK_DIAGNOSTICS.find(d => d.id === id);
    if (!def) return;
    diagnosticBusy.current = true;
    const controller = new AbortController();
    diagnosticController.current = controller;
    setDiagnostic({id,state:'running',text:'Odczytuję status backendu…'});
    const timer=setTimeout(()=>controller.abort(),10_000);
    try {
      const response=await apiFetch(def.path,{method:'GET',signal:controller.signal});
      const result=response.ok ? describeDiagnostic(id,await response.json()) : {state:'warning' as const,text:`Odczyt backendu nie powiódł się (HTTP ${response.status}).`};
      setDiagnostic({id,...result,time:new Date().toLocaleTimeString('pl-PL')});
    } catch {
      setDiagnostic({id,state:'unknown',text:'Nie udało się odczytać statusu w ciągu 10 s lub połączenie zostało przerwane.',time:new Date().toLocaleTimeString('pl-PL')});
    } finally {clearTimeout(timer);diagnosticBusy.current=false;diagnosticController.current=null;}
  }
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
  const feedEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  const toggleDetail = (id: string) => {
    setExpandedDetails((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const submitDraft = () => {
    if ((!draft.trim()&&!selectedImage) || sending) return;
    onSendMessage(draft.trim() || 'Opisz obraz i odczytaj widoczny tekst.',selectedImage??undefined);
    setDraft('');
    setSelectedImage(null);
    setImageError('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitDraft();
  };

  return (
    <div className="bastilla-chat-panel flex flex-col h-[calc(100vh-9.5rem)] bg-[#0d1118] border border-slate-800 overflow-hidden">
      {/* Chat Header — Sole Direct Chat with Bastilla Mitek on Gemini 3.5 Flash-Lite */}
      <div className="bastilla-chat-header flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-800 bg-[#0a0e16]">
        <div>
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-cyan-400 shrink-0" />
            <h2 className="font-display text-base font-bold text-slate-100">
              Bastilla Mitek · Czat
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-0.5 font-mono">
            Ostatni pomiar silnika ·{' '}
            <span className="text-cyan-300">
              {verification?.ACTUAL_MODEL_ID && verification.ACTUAL_MODEL_ID !== 'none'
                ? verification.ACTUAL_MODEL_ID
                : 'brak potwierdzenia'}
            </span>{' '}
            · {verification?.ACTUAL_PROVIDER || 'dostawca niepotwierdzony'}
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
              {checking ? 'Sprawdzam…' : 'Sprawdź silnik'}
            </button>
            {probe && (
              <span className="block text-sky-200" role="status">
                {probe}
              </span>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={showSubagentMemory}
            onClick={() => setShowSubagentMemory((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-mono text-cyan-200 bg-[#0b1018] hover:bg-slate-800 border border-cyan-800/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Database className="w-3.5 h-3.5" />
            <span>
              Pamięć ({subagentStatus?.memoryCount ?? '—'}) · Zadania ({subagentStatus?.tasksCount ?? '—'})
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
          {verification && <StatusBadge status={verification.AGENT_CONNECTION_STATUS} />}
          <button
            type="button"
            onClick={onClearHistory}
            aria-label="Wyczyść historię czatu"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs text-slate-300 hover:text-white bg-[#0b1018] hover:bg-slate-800 border border-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Wyczyść historię
          </button>
        </div>
      </div>

      {verification && verification.API_CONNECTION_STATUS !== 'CONNECTED' && (
        <div
          role="alert"
          className="border-b border-amber-900/60 bg-amber-950/20 px-5 py-2 text-xs font-mono text-amber-200"
        >
          Brak potwierdzonego połączenia z silnikiem SI.
          {verification.primaryAgentError ? ` Szczegóły: ${verification.primaryAgentError}` : ''}
        </div>
      )}

      {showSphere &&
        (background?.points ? (
          <SpherePanel state={background} update={setBackground} />
        ) : (
          <p className="p-3 text-amber-300">Brak aktualnego odczytu 0D.</p>
        ))}

      {showSubagentMemory && (
        <div className="border-b border-cyan-900/60 bg-[#080d16] px-5 py-3 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono max-h-48 overflow-y-auto">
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
              <div className="text-slate-500">{subagentStatus?'Brak wpisów w pamięci SQLite.':'Brak odczytu pamięci SQLite.'}</div>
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
              <div className="text-slate-500">{subagentStatus?'Brak wykonanych zadań w kolejce.':'Brak odczytu kolejki zadań.'}</div>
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
      <div className="flex flex-wrap items-center gap-2 px-5 py-2.5 border-b border-slate-800/80 bg-[#0B0F17]/60">
        <span className="text-xs text-slate-400 mr-1">Szybki start:</span>
        <PdfStudio />
        <PlusToolsPanel lastReply={lastReply?.content} onUseText={setDraft} />
        {QUICK_CHAT_PROMPTS.map((q) => (
          <button
            key={q.label}
            title={q.text}
            type="button"
            disabled={sending}
            onClick={() => composeSuggestion(q.text)}
            className="text-xs px-2.5 py-1 bg-[#0b1018] hover:bg-slate-800 text-slate-300 border border-slate-700/70 transition-colors text-left truncate max-w-xs cursor-pointer"
          >
            {q.label}
          </button>
        ))}
      </div>

      <div className="bastilla-chat-actionbar flex flex-wrap items-center gap-2 px-5 py-2 border-b border-slate-800 text-xs">
        <span className="text-slate-400">Odczyty na żywo:</span>
        {QUICK_DIAGNOSTICS.map(d => <SdkButton key={d.id} type="button" color="secondary" variant="outline" pill={false} size="md" className="bastilla-sdk-action" onClick={()=>void runDiagnostic(d.id)} disabled={diagnostic?.state==='running'}>{d.label}</SdkButton>)}
        <span className="text-slate-400">Polecenia administracyjne wymagają potwierdzonych uprawnień i dostępnego hosta.</span>
        {diagnostic&&<div role="status" aria-live="polite" className={`basis-full font-mono ${diagnostic.state==='ok'?'text-emerald-300':diagnostic.state==='running'?'text-cyan-200':'text-amber-200'}`}>{QUICK_DIAGNOSTICS.find(d=>d.id===diagnostic.id)?.label} {diagnostic.time ? `· ${diagnostic.time} · ` : '· '}{diagnostic.text}</div>}
      </div>
      {/* Messages Feed */}
      <div className="bastilla-chat-messages flex-1 overflow-y-auto p-5 space-y-5" aria-label="Historia rozmowy">
        {messages.length === 0 && !sending ? (
          <div className="bastilla-chat-empty h-full flex flex-col items-center justify-center text-center max-w-lg mx-auto space-y-2">
            <BastillaGlyph className="bastilla-chat-mark w-16 h-16 text-cyan-300"/>
            <p className="font-mono text-[10px] tracking-widest text-cyan-300">SYSTEM 2810 · MOSTEK</p>
            <h3 className="text-xl font-display font-semibold text-slate-100">Witaj, Operatorze.</h3>
            <p className="text-sm text-slate-400 leading-relaxed">
              Napisz do Bastilli Mitek, zleć diagnostykę systemu lub skorzystaj z narzędzi SI+ i Studio PDF. Aktualny model i stan połączenia są raportowane przez backend.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`bastilla-chat-message max-w-3xl w-full rounded-lg p-4 border ${
                  msg.role === 'user'
                    ? 'bg-sky-950/30 border-sky-800/60 text-slate-100'
                    : 'bg-[#0B0F17] border-slate-800 text-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-800/70 text-xs text-slate-400 font-mono">
                  <span>
                    {msg.role === 'user'
                      ? 'Ty (Operator)'
                      : `Bastilla Mitek · ${msg.modelId || 'model niepodany'}${msg.provider ? ` · ${msg.provider}` : ''}`}
                  </span>
                  <span className="tabular-nums">
                    {new Date(msg.timestamp).toLocaleTimeString('pl-PL')}
                    {msg.latencyMs ? ` · ${msg.latencyMs} ms` : ''}
                  </span>
                </div>

                {msg.role==='assistant' ? splitSvlUi(msg.content).map((part,i)=>part.kind==='text'?<FormattedMessage key={i} content={part.text}/>:part.kind==='ui'?<SvlCommandUi key={i} title={part.title} components={part.components} onDraft={composeSuggestion}/>:<p key={i} role="status" className="text-amber-300 text-xs">Blok odrzucony: brak bezpiecznego schematu lub niezależnie potwierdzonych danych. Rzeczywiste raporty są w Operacjach serwera.</p>) : <FormattedMessage content={msg.content} />}
                {msg.role==='assistant'&& msg.fallbackUsed && <p className="mt-2 text-xs text-amber-300">Użyto dostawcy zapasowego{msg.fallbackReason ? `: ${msg.fallbackReason}` : '.'}</p>}
                {msg.role==='assistant'&& msg.content&&<div className="flex flex-wrap gap-2 items-center mt-3">
                  <SdkButton type="button" color="secondary" variant="outline" pill={false} size="md" className="bastilla-sdk-action" onClick={()=>void copyReply(msg.id,msg.content)}><Copy className="w-3.5 h-3.5" aria-hidden="true"/> Kopiuj</SdkButton>
                  {copyStatus?.id===msg.id&& <span role="status" className="text-xs text-slate-400">{copyStatus.text}</span>}
                </div>}
                {lastReply?.id===msg.id&& !sending&&<div className="flex flex-wrap items-center gap-2 mt-3"><span className="text-xs text-slate-400">Dopytaj (uzupełnij pole):</span>{FOLLOW_UP_PROMPTS.map(q=><SdkButton type="button" key={q.label} color="secondary" variant="outline" pill={false} size="md" className="bastilla-sdk-action" onClick={()=>composeSuggestion(q.text)}>{q.label}</SdkButton>)}</div>}
                {msg.role === 'assistant' && msg.content && <PdfStudio text={msg.content} />}
                {lastReply?.id === msg.id &&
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
                      Operacje serwera ({msg.executionDetails?.length ?? 0}) · {summarizeReceipts(msg.executionDetails).ok} OK · {summarizeReceipts(msg.executionDetails).blocked} zablok. · {summarizeReceipts(msg.executionDetails).error} błędów · {summarizeReceipts(msg.executionDetails).unknown} nieznanych
                    </button>

                    {expandedDetails[msg.id] && (
                      <div className="mt-2.5 space-y-2 rounded bg-[#121824] border border-slate-800 p-3 text-xs font-mono">
                        <div className="text-slate-400">
                          Agent: {msg.requestedAgent || 'niepodany'} ·
                          Silnik: {msg.modelId || 'niepodany'} (
                          {msg.provider || 'niepodany'})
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
                                  <SdkBadge color={({ok:'success',blocked:'warning',error:'danger',unknown:'secondary'} as const)[receiptState(d.exitCode)]} variant="outline">{d.tool==='plus_tool_proposal'&&d.exitCode===0?'PLAN (bez wykonania)':({ok:'OK',blocked:'Zablokowano',error:'Błąd',unknown:'Brak wyniku'})[receiptState(d.exitCode)]}</SdkBadge>
                                </span>
                                <span className="text-slate-400 tabular-nums">
                                  host={d.hostId} · exit={d.exitCode} · {d.durationMs} ms
                                </span>
                              </div>
                              <pre className="text-[11px] text-slate-400 whitespace-pre-wrap break-all max-h-40 overflow-y-auto">
                                {d.output}
                              </pre>
                              {adminPlanDraft(d) && (
                                <div className="space-y-2 border border-amber-900/70 rounded p-2 text-amber-200">
                                  <p>Admin Gate: przygotowano plan, nie wykonano mutacji. Właściciel musi nadać jednorazową zgodę w zaufanym terminalu root.</p>
                                  <button type="button" className="rounded border border-amber-700 px-3 py-2 disabled:opacity-50" disabled={sending || !!draft.trim()} onClick={()=>composeSuggestion(adminPlanDraft(d)!)}>Przygotuj polecenie po zatwierdzeniu</button>
                                  <p>Przycisk tylko wpisuje żądanie do pustego pola; nie zatwierdza i nie wysyła.</p>
                                </div>
                              )}
                            </div>
                          ))
                        ) : (
                          <div className="text-slate-500">
                            Brak zapisanych potwierdzeń użycia narzędzi w tej wiadomości.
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
        <div ref={feedEndRef} />
      </div>

      {/* Vision: the selected image is sent only with the explicit chat submission. */}
      {(selectedImage||imageError)&&<div className="px-4 pt-2 text-xs text-cyan-300 flex items-center gap-2">
        {selectedImage&&<><span>Vision: obraz gotowy do wysłania do Gemini ({Math.ceil(selectedImage.size/1024)} KiB)</span><button type="button" className="underline" onClick={()=>setSelectedImage(null)}>Usuń</button></>}
        {imageError&&<span role="alert" className="text-rose-300">{imageError}</span>}
      </div>}
      {/* Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="bastilla-chat-composer p-4 border-t border-slate-800 bg-[#0F1520] flex items-end gap-3"
      >
        <label className="text-xs px-2 py-2.5 rounded border border-slate-700 text-cyan-300 cursor-pointer shrink-0" title="Załącz obraz do analizy Gemini 3.5 Flash Lite">
          Vision<input type="file" className="sr-only" aria-label="Załącz obraz do czatu" accept="image/png,image/jpeg,image/webp" disabled={sending} onChange={event=>{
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
          ref={composerRef}
          rows={1}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submitDraft();
            }
          }}
          placeholder="Napisz do Bastilli Mitek… (Enter wysyła, Shift+Enter nowa linia)"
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
