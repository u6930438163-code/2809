import { Bot, ChevronDown, ChevronRight, Database, Send, Server, Terminal, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SubagentDispatchMode } from '../../server/ebonHawkSubagentDispatcher';
import type { SubagentStatusSnapshot } from '../../server/subagentBridge';
import type { ChatMessage, Priorytet0Verification } from '../lib/types';
import { StatusBadge } from './StatusBadge';

interface AgentChatPanelProps {
  messages: ChatMessage[];
  verification: Priorytet0Verification | null;
  subagentStatus?: SubagentStatusSnapshot | null;
  sending: boolean;
  onSendMessage: (text: string) => void;
  onChangeDispatchMode?: (mode: SubagentDispatchMode) => void;
  onClearHistory: () => void;
}

const QUICK_PROMPTS = [
  'Bastilla Mitek: wylistuj pliki projektu i uruchom testy jednostkowe.',
  'Zweryfikuj parametry aktualnego środowiska i zapisz status w pamięci agenta.',
  'Uruchom diagnostykę ARS-360 Kobayashi Maru V4 i wskaż główną przyczynę blokad.',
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
  sending,
  onSendMessage,
  onChangeDispatchMode,
  onClearHistory,
}: AgentChatPanelProps) {
  const [draft, setDraft] = useState('');
  const [expandedDetails, setExpandedDetails] = useState<Record<string, boolean>>({});
  const [showSubagentMemory, setShowSubagentMemory] = useState(false);
  const feedEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  const toggleDetail = (id: string) => {
    setExpandedDetails((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const submitDraft = () => {
    if (!draft.trim() || sending) return;
    onSendMessage(draft.trim());
    setDraft('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitDraft();
  };

  return (
    <div className="flex flex-col h-[calc(100vh-9.5rem)] bg-[#0d1118] border border-slate-800 overflow-hidden">
      {/* Chat Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-800 bg-[#0a0e16]">
        <div>
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-cyan-400 shrink-0" />
            <h2 className="font-display text-base font-bold text-slate-100">
              Subagent Bastilla Mitek (PROJECT_LEAD) — Mostek Poleceń
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-0.5 font-mono">
            Silnik wykonawczy:{' '}
            <span className="text-cyan-300">
              {subagentStatus?.actualModelId || verification?.ACTUAL_MODEL_ID || 'oczekiwanie'}
            </span>{' '}
            · Dostawca: {subagentStatus?.actualProvider || verification?.ACTUAL_PROVIDER || '...'} ·{' '}
            Narzędzia: {subagentStatus?.toolsCount ?? 13} MCP/SQLite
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
              Pamięć ({subagentStatus?.memoryCount ?? 0}) · Zadania ({subagentStatus?.tasksCount ?? 0})
            </span>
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

      {/* Subagent ebon_hawk_28 Command Dispatch Strip */}
      <div className="border-b border-slate-800/90 bg-[#080d16] px-5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Server className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="text-slate-400">PRZETWARZANIE POLECEŃ AI STUDIO:</span>
          <span
            className={
              subagentStatus?.commandDispatch?.shipSubagentConnected
                ? 'text-emerald-400 font-semibold'
                : subagentStatus?.commandDispatch?.activeRoute === 'BLOCKED_SHIP_REQUIRED'
                ? 'text-rose-400 font-semibold'
                : 'text-amber-300 font-semibold'
            }
          >
            {subagentStatus?.commandDispatch?.activeRoute || 'LOCAL_SANDBOX_FALLBACK'}
          </span>
          <span className="hidden lg:inline text-slate-500 truncate max-w-md">
            ({subagentStatus?.commandDispatch?.targetHost || 'ebon_hawk_28'})
          </span>
        </div>

        {onChangeDispatchMode && (
          <div className="flex items-center gap-1 shrink-0" role="group" aria-label="Kierowanie poleceń subagenta">
            {(
              [
                { id: 'auto_ship_first', label: 'Priorytet ebon_hawk_28' },
                { id: 'ship_strict', label: 'Tylko ebon_hawk_28' },
                { id: 'local_only', label: 'Lokalny AI Studio' },
              ] as const
            ).map((opt) => {
              const active = (subagentStatus?.commandDispatch?.mode || 'auto_ship_first') === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeDispatchMode(opt.id)}
                  className={`px-2 py-0.5 border cursor-pointer transition-colors ${
                    active
                      ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200 font-semibold'
                      : 'border-slate-800 bg-[#0d1118] text-slate-400 hover:text-white hover:border-slate-600'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {showSubagentMemory && (
        <div className="border-b border-cyan-900/60 bg-[#080d16] px-5 py-3 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono max-h-48 overflow-y-auto">
          <div>
            <div className="text-cyan-400 font-semibold mb-1.5">Pamięć trwała subagenta (SQLite)</div>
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
            <div className="text-cyan-400 font-semibold mb-1.5">Kolejka poleceń subagenta (task_queue)</div>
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
      <div className="flex flex-wrap items-center gap-2 px-5 py-2.5 border-b border-slate-800/80 bg-[#0B0F17]/60">
        <span className="text-xs text-slate-400 mr-1">Polecenia subagenta:</span>
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={sending}
            onClick={() => onSendMessage(q)}
            className="text-xs px-2.5 py-1 bg-[#0b1018] hover:bg-slate-800 text-slate-300 border border-slate-700/70 transition-colors text-left truncate max-w-xs cursor-pointer"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5">
        {messages.length === 0 && !sending ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-lg mx-auto space-y-2">
            <p className="text-sm font-medium text-slate-200">
              Rozpocznij rozmowę z Bastillą Mitek
            </p>
            <p className="text-xs text-slate-400 leading-relaxed">
              Możesz porozmawiać zupełnie swobodnie na dowolny temat albo wydać konkretne polecenie
              inżynieryjne — wtedy agent automatycznie uruchomi narzędzia MCP (host_inspect,
              exec_diagnostic_command, ars360_diagnose).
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
                      ? 'Mateusz Mitek (Operator)'
                      : `${msg.provider || 'AI'} · ${msg.modelId || 'unknown'}`}
                  </span>
                  <span className="tabular-nums">
                    {new Date(msg.timestamp).toLocaleTimeString('pl-PL')}
                    {msg.latencyMs ? ` · ${msg.latencyMs} ms` : ''}
                    {msg.fallbackUsed ? ' · Fallback aktywny' : ''}
                  </span>
                </div>

                <FormattedMessage content={msg.content} />

                {/* Mandatory Execution Details Disclosure under every AI reply */}
                {msg.role === 'assistant' && (
                  <div className="mt-3 pt-2.5 border-t border-slate-800/70">
                    <button
                      type="button"
                      aria-expanded={Boolean(expandedDetails[msg.id])}
                      onClick={() => toggleDetail(msg.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-mono text-sky-400 hover:text-sky-300 transition-colors"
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
                          Żądany agent: {msg.requestedAgent || 'Bastilla Mitek — GPT-OSS 20B'} · Rzeczywisty model:{' '}
                          {msg.modelId} ({msg.provider})
                        </div>
                        {msg.fallbackReason && (
                          <div className="text-amber-300">Powód fallbacku: {msg.fallbackReason}</div>
                        )}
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
                            Model odpowiedział bez wywołania dodatkowych narzędzi powłoki w tej turze.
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

        {sending && (
          <div className="flex flex-col items-start" role="status" aria-live="polite">
            <div className="max-w-md rounded-lg px-4 py-3 border border-cyan-900/60 bg-[#0B0F17] text-xs font-mono text-cyan-300 flex items-center gap-2.5">
              <span className="inline-block w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
              <span>Bastilla Mitek myśli...</span>
            </div>
          </div>
        )}
        <div ref={feedEndRef} />
      </div>

      {/* Input Bar */}
      <form onSubmit={handleSubmit} className="p-4 border-t border-slate-800 bg-[#0F1520] flex items-end gap-3">
        <label htmlFor="agent-chat-input" className="sr-only">
          Wiadomość lub polecenie dla Bastilli Mitek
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
          placeholder="Napisz swobodnie do Bastilli Mitek lub wydaj polecenie (Enter wysyła, Shift+Enter nowa linia)..."
          className="flex-1 px-3.5 py-2.5 text-sm rounded-md bg-[#0B0F17] border border-slate-700 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500 resize-none min-h-[42px] max-h-32 leading-snug"
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-md bg-sky-600 hover:bg-sky-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <Send className="w-3.5 h-3.5" />
          {sending ? 'Przetwarzanie...' : 'Wyślij'}
        </button>
      </form>
    </div>
  );
}
