import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Blocks,
  Maximize2,
  Minimize2,
  PanelRight,
  Shield,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  type ChatModelTelemetry,
  type ChatTarget,
  type OnboardComputerTelemetry,
  type ShipMessage,
  type ShipTelemetry,
  type VpnTunnelPublicState,
} from '../types';
import { ChatComposer, type UploadProgressInfo } from './ChatComposer';
import { ChatMessageItem } from './ChatMessageItem';
import { AI_INTERACTIVE_LIBRARY_CATALOG } from './InteractiveWidgets';

interface ChatViewProps {
  messages: ShipMessage[];
  tunnel: VpnTunnelPublicState | null;
  shipTelemetry: ShipTelemetry | null;
  computerTelemetry: OnboardComputerTelemetry | null;
  sending: boolean;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onSendMessage: (
    text: string,
    target: ChatTarget,
    files?: File[],
    onUploadProgress?: (info: UploadProgressInfo) => void
  ) => Promise<void>;
  onClearTarget: (target: ChatTarget) => Promise<void>;
  onConnectVpn: () => Promise<void>;
}

const CHANNELS: Array<{ id: ChatTarget; label: string; shortLabel: string }> = [
  { id: 'ship_2809', label: 'Alex_1 · Dowództwo (vLLM GPU+CPU)', shortLabel: 'Alex_1' },
];

const QUICK_PROMPTS_BY_CHANNEL: Record<ChatTarget, string[]> = {
  ship_2809: [
    'alex1 status',
    'alex1 vllm',
    'debian 13',
    'alex1 jump BIN-13-TRIXIE',
    'alex1 dowodzenie',
    'diag',
    'obrona',
    'vllm status',
  ],
  chan_8ball: [
    'null-node',
    'ars 360',
    'uda-0',
    'diag',
    'obrona',
    'Sprawdź równowagę oktantów S² i weryfikację Merkle',
  ],
  onboard_computer: ['diag'],
  bridge: ['diag'],
  chan_aethelgard: ['diag'],
  chan_kaelen: ['diag'],
  chan_lyra: ['diag'],
  chan_global_omega: ['diag'],
};

function getModelBadge(model?: ChatModelTelemetry): {
  label: string;
  toneClass: string;
} {
  const status = model?.status ?? 'UNVERIFIED';
  const providerLabel = model?.provider==='gemini' ? `${model.modelId} · Gemini` : 'GPT-OSS 20B · vLLM';
  switch (status) {
    case 'READY':
      return { label: `${providerLabel} READY`, toneClass: 'text-emerald-400' };
    case 'GENERATING':
      return { label: `${providerLabel} GENERATING`, toneClass: 'text-cyan-300' };
    case 'MISSING_MODEL':
      return { label: `${providerLabel} BRAK MODELU`, toneClass: 'text-amber-300' };
    case 'OFFLINE':
      return { label: `${providerLabel} OFFLINE`, toneClass: 'text-rose-400' };
    case 'ERROR':
      return { label: `${providerLabel} BŁĄD`, toneClass: 'text-rose-400' };
    default:
      return { label: `${providerLabel} SPRAWDZANIE`, toneClass: 'text-slate-400' };
  }
}

export const ChatView: React.FC<ChatViewProps> = ({
  messages,
  tunnel,
  shipTelemetry,
  computerTelemetry,
  sending,
  isFullscreen,
  onToggleFullscreen,
  onSendMessage,
  onClearTarget,
  onConnectVpn,
}) => {
  const [activeChannel, setActiveChannel] = useState<ChatTarget>('ship_2809');
  const [activeDrawer, setActiveDrawer] = useState<'none' | 'library' | 'vpn'>('none');
  const [promptError, setPromptError] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const isConnected = tunnel?.status === 'connected';
  const visibleMessages = useMemo(
    () => messages.filter((m) => m.target === activeChannel),
    [messages, activeChannel]
  );

  const defense = computerTelemetry?.defenseState;
  const shield = defense?.antiSphereShield;
  const chatModel = computerTelemetry?.chatModel;
  const alex1 = computerTelemetry?.alex1State;
  const modelBadge = getModelBadge(chatModel);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, [visibleMessages.length, activeChannel]);

  useEffect(() => {
    const el = listRef.current;
    const inner = contentRef.current;
    if (!el || !inner || typeof ResizeObserver === 'undefined') return;
    let isPinnedToBottom = true;

    const handleScroll = () => {
      isPinnedToBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    };
    el.addEventListener('scroll', handleScroll, { passive: true });

    const observer = new ResizeObserver(() => {
      if (isPinnedToBottom) {
        requestAnimationFrame(() => {
          el.scrollTop = el.scrollHeight;
        });
      }
    });
    observer.observe(inner);

    return () => {
      el.removeEventListener('scroll', handleScroll);
      observer.disconnect();
    };
  }, []);

  const handleSend = useCallback(
    async (
      text: string,
      files?: File[],
      onUploadProgress?: (info: UploadProgressInfo) => void
    ) => {
      setPromptError('');
      await onSendMessage(text, activeChannel, files, onUploadProgress);
    },
    [activeChannel, onSendMessage]
  );

  const handleTriggerPrompt = useCallback(
    (prompt: string) => {
      if (!isConnected || sending) return;
      setActiveDrawer('none');
      setPromptError('');
      void onSendMessage(prompt, activeChannel).catch((err) => {
        setPromptError(
          err instanceof Error ? err.message : 'Błąd transmisji w tunelu VPN E2E.'
        );
      });
    },
    [activeChannel, isConnected, onSendMessage, sending]
  );

  const activeChannelMeta = CHANNELS.find((c) => c.id === activeChannel) ?? CHANNELS[0];

  return (
    <div className="relative flex-1 min-h-0 w-full flex flex-col bg-[#07090e] overflow-hidden">
      {/* Compact full-width chat toolbar with channel switcher */}
      <div className="border-b border-slate-800 bg-[#0b1018] px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="font-display text-base sm:text-lg font-bold text-cyan-300 tracking-tight whitespace-nowrap shrink-0">
              SYSTEM 2809
            </h1>

            <div className="flex items-center border border-slate-800 bg-[#07090e]" role="tablist" aria-label="Kanał komunikacji">
              {CHANNELS.map((ch) => {
                const selected = activeChannel === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => {
                      setActiveChannel(ch.id);
                      setPromptError('');
                    }}
                    className={`px-2.5 py-1 text-xs font-mono transition-colors cursor-pointer whitespace-nowrap ${
                      selected
                        ? ch.id === 'chan_8ball'
                          ? 'bg-emerald-500/20 text-emerald-300 font-semibold border-r border-slate-800 last:border-r-0'
                          : 'bg-cyan-500/20 text-cyan-200 font-semibold border-r border-slate-800 last:border-r-0'
                        : 'text-slate-400 hover:text-slate-200 border-r border-slate-800 last:border-r-0'
                    }`}
                  >
                    <span className="hidden sm:inline">{ch.label}</span>
                    <span className="sm:hidden">{ch.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            <span
              className={`hidden md:inline text-xs font-mono truncate ${modelBadge.toneClass}`}
              title={chatModel?.lastError || `${chatModel?.modelId || 'openai/gpt-oss-20b'} · ${chatModel?.provider || 'vllm-local'}`}
            >
              {modelBadge.label}
            </span>

            {alex1 && (
              <span
                className="hidden lg:inline-flex items-center gap-1.5 text-[11px] font-mono whitespace-nowrap shrink-0"
                title={`Klient Debian 13 (Trixie) ↔ ${alex1.shipName} · ${alex1.vllmCluster.modelProfileId} (${alex1.vllmCluster.computeMode})`}
              >
                <span
                  className={
                    alex1.clientSession.connected
                      ? 'px-1.5 py-0.5 border border-emerald-700/80 bg-emerald-950/60 text-emerald-300'
                      : 'px-1.5 py-0.5 border border-amber-700/80 bg-amber-950/50 text-amber-300'
                  }
                >
                  {alex1.clientSession.connected ? '● Debian 13 ↔ Alex_1' : '○ Debian 13 OFF'}
                </span>
                <span
                  className={
                    alex1.autonomy.enabled
                      ? 'px-1.5 py-0.5 border border-cyan-700/80 bg-cyan-950/60 text-cyan-300 font-semibold'
                      : 'px-1.5 py-0.5 border border-slate-700 bg-slate-900 text-slate-400'
                  }
                >
                  {alex1.autonomy.enabled ? `AUTO #${alex1.autonomy.cyclesCompleted}` : 'AUTO OFF'}
                </span>
              </span>
            )}
          </div>

          {shield && (
            <span
              className="hidden xl:inline-flex items-center gap-1.5 text-xs font-mono text-emerald-400 whitespace-nowrap shrink-0"
              title="Tarcza Antysferyczna i Maskowanie PHANTOM_ZERO_TRACE"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>
                Tarcza {shield.phaseInversionPct}% · {shield.cloakMode} · Honeypoty:{' '}
                {defense?.armedTrapsCount ?? 0}
              </span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveDrawer((d) => (d === 'library' ? 'none' : 'library'))}
            aria-expanded={activeDrawer === 'library'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeDrawer === 'library'
                ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 bg-[#0d1118] text-slate-200 hover:border-cyan-700 hover:text-cyan-200'
            }`}
          >
            <Blocks className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Biblioteka SI</span>
            <span className="sm:hidden">SI</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveDrawer((d) => (d === 'vpn' ? 'none' : 'vpn'))}
            aria-expanded={activeDrawer === 'vpn'}
            aria-label="Panel VPN i Modelu GPT-OSS 20B"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeDrawer === 'vpn'
                ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 bg-[#0d1118] text-slate-200 hover:border-slate-500'
            }`}
          >
            <PanelRight className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Panel VPN</span>
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? 'Wyjdź z pełnego ekranu' : 'Tryb pełnoekranowy czatu'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              isFullscreen
                ? 'border-cyan-500 bg-cyan-500 text-slate-950 font-semibold'
                : 'border-slate-700 bg-[#0d1118] text-slate-200 hover:border-slate-500'
            }`}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span className="hidden md:inline">{isFullscreen ? 'Wyjdź' : 'Pełny ekran'}</span>
          </button>

          <button
            type="button"
            onClick={() => void onClearTarget(activeChannel)}
            disabled={!isConnected || sending}
            aria-label={`Wyczyść kanał ${activeChannelMeta.label}`}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-800 bg-[#0d1118] text-slate-400 hover:text-slate-100 hover:border-slate-700 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Wyczyść</span>
          </button>
        </div>
      </div>

      {/* Fail-closed offline banner */}
      {!isConnected && (
        <div className="px-4 py-3 bg-rose-950/35 border-b border-rose-900/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-start gap-2.5 text-xs text-rose-200">
            <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-rose-100">
                Połączenie zablokowane — brak aktywnego tunelu VPN End-to-End
              </p>
              <p className="text-rose-300/90 mt-0.5">
                Polityka bezpieczeństwa blokuje wszelkie kanały poza VPN. Zestaw tunel ECDH-P256 + AES-256-GCM, aby wznowić czat.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onConnectVpn()}
            className="px-3.5 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Połącz VPN E2E
          </button>
        </div>
      )}

      {promptError && (
        <div className="px-4 py-2.5 bg-rose-950/35 border-b border-rose-900/70 flex items-center justify-between gap-3 text-xs font-mono text-rose-300 shrink-0" role="alert">
          <span className="break-words">{promptError}</span>
          <button
            type="button"
            onClick={() => setPromptError('')}
            aria-label="Zamknij komunikat błędu"
            className="p-1 text-rose-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Full-viewport message stream */}
      <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-4">
        <div ref={contentRef} className="max-w-5xl mx-auto space-y-4">
          {visibleMessages.length === 0 ? (
            <div className="py-16 text-center space-y-2 text-sm text-slate-400">
              <p>
                Brak wiadomości w kanale{' '}
                <span className="text-cyan-300 font-semibold">{activeChannelMeta.label}</span>.
              </p>
              <p className="text-xs font-mono text-slate-500">
                Wpisz polecenie deterministyczne (np. <code className="text-slate-300">diag</code>,{' '}
                <code className="text-slate-300">null-node</code>,{' '}
                <code className="text-slate-300">github status</code>) lub porozmawiaj z{' '}
                <span className="text-cyan-300">{chatModel?.modelId || 'openai/gpt-oss-20b'}</span> ({chatModel?.provider || 'vllm-local'}).
              </p>
            </div>
          ) : (
            visibleMessages.map((msg) => (
              <ChatMessageItem
                key={msg.id}
                msg={msg}
                onTriggerPrompt={handleTriggerPrompt}
                disabled={!isConnected || sending}
              />
            ))
          )}
        </div>
      </div>

      {/* Zero-lag isolated composer with encrypted chunked attachment forwarding */}
      <ChatComposer
        isConnected={isConnected}
        sending={sending}
        quickPrompts={QUICK_PROMPTS_BY_CHANNEL[activeChannel]}
        onSend={handleSend}
      />

      {/* Slide-over drawer backdrop */}
      {activeDrawer !== 'none' && (
        <div
          className="fixed inset-0 z-40 bg-black/55"
          aria-hidden="true"
          onClick={() => setActiveDrawer('none')}
        />
      )}

      {/* Slide-over Drawer: Biblioteka Elementów SI */}
      {activeDrawer === 'library' && (
        <aside
          aria-label="Biblioteka Elementów Interaktywnych SI"
          className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-[#0b1018] border-l border-slate-800 flex flex-col shadow-2xl"
        >
          <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Biblioteka Elementów SI
              </h2>
              <p className="text-xs text-slate-400">
                Kliknij dowolny komponent, aby wywołać go w kanale {activeChannelMeta.label}
              </p>
            </div>
            <button
              type="button"
              aria-label="Zamknij Bibliotekę SI"
              onClick={() => setActiveDrawer('none')}
              className="p-1.5 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
            <button
              type="button"
              disabled={!isConnected || sending}
              onClick={() => handleTriggerPrompt('obrona')}
              className="w-full text-left border border-emerald-800/80 bg-emerald-950/25 hover:border-emerald-500 p-3.5 transition-colors cursor-pointer disabled:opacity-40"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-emerald-300">
                  Honeypoty i Tarcza Antysferyczna (na żywo)
                </span>
                <span className="text-[11px] font-mono text-emerald-400">obrona</span>
              </div>
              <p className="text-xs text-slate-300 mt-1">
                Interaktywne metryki maskowania 4π sr, przekrój 0.0000 m² oraz tabela wszystkich aktywnych pułapek serwera i Statku 2809.
              </p>
            </button>

            <button
              type="button"
              disabled={!isConnected || sending}
              onClick={() => handleTriggerPrompt('null-node')}
              className="w-full text-left border border-cyan-700/80 bg-cyan-950/25 hover:border-cyan-400 p-3.5 transition-colors cursor-pointer disabled:opacity-40"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-cyan-200">
                  Audyt Sferyczny Null-Node v2 (Merkle + HMAC)
                </span>
                <span className="text-[11px] font-mono text-cyan-400">null-node</span>
              </div>
              <p className="text-xs text-slate-300 mt-1">
                Natychmiastowy test oktantów S², zbieżności 2/(3π), odporności SO(3) oraz integralności Merkle/HMAC.
              </p>
            </button>

            {AI_INTERACTIVE_LIBRARY_CATALOG.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={!isConnected || sending}
                onClick={() => handleTriggerPrompt(item.prompt)}
                className="w-full text-left border border-slate-800 bg-[#0d1118] hover:border-cyan-600 p-3.5 transition-colors cursor-pointer disabled:opacity-40"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-100">{item.title}</span>
                  <span className="text-[11px] font-mono text-cyan-400">{item.id}</span>
                </div>
                <p className="text-xs text-slate-400 mt-1">{item.desc}</p>
              </button>
            ))}
          </div>
        </aside>
      )}

      {/* Slide-over Drawer: Panel VPN, Modelu GPT-OSS 20B i Obrony */}
      {activeDrawer === 'vpn' && (
        <aside
          aria-label="Panel VPN i Modelu GPT-OSS 20B"
          className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-[#0b1018] border-l border-slate-800 flex flex-col shadow-2xl"
        >
          <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Panel VPN, GPT-OSS 20B i Obrony
              </h2>
              <p className="text-xs text-slate-400 font-mono">
                {isConnected ? '● Tunel VPN E2E aktywny' : '■ Tunel rozłączony'}
              </p>
            </div>
            <button
              type="button"
              aria-label="Zamknij Panel VPN"
              onClick={() => setActiveDrawer('none')}
              className="p-1.5 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs font-mono tabular-nums">
            <section className="border border-cyan-900/70 bg-[#081018] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-cyan-300">
                  {chatModel?.routing ? 'Model rozmowy · Gemini / vLLM' : 'Jedyny Model · vLLM Statku 2809'}
                </h3>
                <span className={`font-semibold ${modelBadge.toneClass}`}>
                  {chatModel?.status ?? 'UNVERIFIED'}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Model ID</span>
                <span className="text-slate-100">{chatModel?.modelId ?? 'openai/gpt-oss-20b'}</span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Szybkość / Opóźnienie</span>
                <span className="text-slate-200">
                  {chatModel?.tokensPerSecond != null ? `${chatModel.tokensPerSecond} tok/s` : '—'} ·{' '}
                  {chatModel?.lastLatencyMs != null ? `${chatModel.lastLatencyMs} ms` : '—'}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Kontekst / Wywołania</span>
                <span className="text-slate-200">
                  {chatModel?.contextWindowTokens===0?'—':(chatModel?.contextWindowTokens ?? 32768).toLocaleString('pl-PL')} tok · {chatModel?.totalCalls ?? 0}
                </span>
              </div>
              {chatModel?.lastError && (
                <p className="text-[11px] font-sans text-rose-300 leading-snug m-0">
                  {chatModel.lastError}
                </p>
              )}
            </section>

            <section className="border border-slate-800 bg-[#0d1118] p-4 space-y-2.5">
              <h3 className="font-display text-sm font-semibold text-cyan-300">
                Tarcza Antysferyczna i Maskowanie
              </h3>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Tryb maskowania</span>
                <span className="text-emerald-400 font-semibold">
                  {shield?.cloakMode || 'PHANTOM_ZERO_TRACE'}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Inwersja fazowa</span>
                <span className="text-slate-100">
                  {shield?.phaseInversionPct ?? 100}% ({shield?.steradiansMasked || '4π sr'})
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Przekrój sferyczny</span>
                <span className="text-cyan-300">
                  {(shield?.radarCrossSectionSqM ?? 0).toFixed(4)} m² ({shield?.stealthAttenuationDb ?? -99.4} dBsm)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Honeypoty uzbrojone</span>
                <span className="text-amber-300">
                  {defense?.armedTrapsCount ?? 0} · Złapane: {defense?.totalTrappedCount ?? 0}
                </span>
              </div>
            </section>

            <section className="border border-slate-800 bg-[#0d1118] p-4 space-y-2.5">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Kanał VPN End-to-End
              </h3>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Szyfrowanie</span>
                <span className="text-slate-200">ECDH-P256 · AES-256-GCM</span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Adresacja</span>
                <span className="text-slate-200">
                  {tunnel?.clientVpnIp || '10.28.9.10'} ↔ 10.28.9.1
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Pakiety RX / TX</span>
                <span className="text-slate-200">
                  {tunnel?.rxPackets ?? 0} / {tunnel?.txPackets ?? 0}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Blokady poza VPN</span>
                <span className="text-amber-400">{tunnel?.blockedAttempts ?? 0} (HTTP 403)</span>
              </div>
            </section>

            <section className="border border-slate-800 bg-[#0d1118] p-4 space-y-2.5">
              <h3 className="font-display text-sm font-semibold text-slate-100">
                Statek 2809
              </h3>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Kadłub / Osłony</span>
                <span className="text-slate-200">
                  {shipTelemetry?.hullIntegrityPct ?? 100}% / {shipTelemetry?.shieldStrengthPct ?? 96}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Napęd / Reaktor</span>
                <span className="text-cyan-300">
                  {shipTelemetry?.propulsionMode || 'ION_CRUISE'} · {shipTelemetry?.reactorOutputMw ?? 480} MW
                </span>
              </div>
            </section>
          </div>
        </aside>
      )}
    </div>
  );
};
