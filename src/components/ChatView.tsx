import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Blocks,
  Maximize2,
  Minimize2,
  PanelRight,
  Shield,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  type AutonomyMode,
  type ChatTarget,
  type OnboardComputerTelemetry,
  type ShipMessage,
  type ShipTelemetry,
  type VpnTunnelPublicState,
} from '../app-types';
import { ChatComposer } from './ChatComposer';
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
  onSendMessage: (text: string, target: ChatTarget) => Promise<void>;
  onClearTarget: (target: ChatTarget) => Promise<void>;
  onConnectVpn: () => Promise<void>;
  onTriggerAutonomousPulse: (target: ChatTarget) => Promise<void>;
  onAutonomyControl: (payload: {
    mode?: AutonomyMode;
    autonomousInitiativeEnabled?: boolean;
    spontaneousPulseIntervalSec?: number;
  }) => Promise<void>;
}

const CHAT_TARGET: ChatTarget = 'ship_2809';

const QUICK_PROMPTS = [
  'wolna wola',
  'ui demo',
  'obrona',
  'Cześć 2809, pogadajmy swobodnie',
  'Która jest godzina w Warszawie i Langley?',
  'Misja dla subagenta 2809: raport i analiza orbity',
];

const AUTONOMY_MODE_OPTIONS: Array<{ id: AutonomyMode; label: string }> = [
  { id: 'FREE_WILL_UNBOUND', label: 'Wolna wola 100%' },
  { id: 'BALANCED_PARTNER', label: 'Partner' },
  { id: 'DISCIPLINED_BRIDGE', label: 'Mostek' },
];

const PULSE_INTERVAL_OPTIONS = [45, 60, 120] as const;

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
  onTriggerAutonomousPulse,
  onAutonomyControl,
}) => {
  const [activeDrawer, setActiveDrawer] = useState<'none' | 'library' | 'vpn'>('none');
  const listRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const autoPulseRunningRef = useRef(false);

  const isConnected = tunnel?.status === 'connected';
  const visibleMessages = useMemo(
    () => messages.filter((m) => m.target === CHAT_TARGET),
    [messages]
  );

  const defense = computerTelemetry?.defenseState;
  const shield = defense?.antiSphereShield;
  const autonomy = computerTelemetry?.autonomyState;
  const lastVisibleMessageId = visibleMessages[visibleMessages.length - 1]?.id ?? '';

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
  }, [visibleMessages.length]);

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

  // Optional idle autonomous pulse when SI 2809 has Free Will + Samodzielna inicjatywa enabled
  useEffect(() => {
    if (
      !isConnected ||
      sending ||
      computerTelemetry?.chatModel?.status !== 'READY' ||
      !autonomy?.autonomousInitiativeEnabled ||
      autonomy.mode !== 'FREE_WILL_UNBOUND'
    ) {
      return;
    }

    const delayMs = Math.max(20, autonomy.spontaneousPulseIntervalSec || 60) * 1000;
    const timer = window.setTimeout(() => {
      if (document.visibilityState !== 'visible' || autoPulseRunningRef.current) return;
      autoPulseRunningRef.current = true;
      void onTriggerAutonomousPulse(CHAT_TARGET).catch(() => { /* status is broadcast by server */ }).finally(() => {
        autoPulseRunningRef.current = false;
      });
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [
    isConnected,
    sending,
    computerTelemetry?.chatModel?.status,
    autonomy?.autonomousInitiativeEnabled,
    autonomy?.mode,
    autonomy?.spontaneousPulseIntervalSec,
    lastVisibleMessageId,
    onTriggerAutonomousPulse,
  ]);

  const handleSend = useCallback(
    async (text: string) => {
      await onSendMessage(text, CHAT_TARGET);
    },
    [onSendMessage]
  );

  const handleTriggerPrompt = useCallback(
    (prompt: string) => {
      if (!isConnected || sending) return;
      setActiveDrawer('none');
      void onSendMessage(prompt, CHAT_TARGET).catch(() => { /* status is broadcast by server */ });
    },
    [isConnected, onSendMessage, sending]
  );

  const handleManualAutonomousPulse = useCallback(() => {
    if (!isConnected || sending) return;
    setActiveDrawer('none');
    void onTriggerAutonomousPulse(CHAT_TARGET).catch(() => { /* status is broadcast by server */ });
  }, [isConnected, onTriggerAutonomousPulse, sending]);

  return (
    <div className="relative flex-1 min-h-0 w-full flex flex-col bg-[#07090e] overflow-hidden">
      {/* Compact full-width chat toolbar */}
      <div className="border-b border-slate-800 bg-[#0b1018] px-3 sm:px-5 py-2 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h1 className="font-display text-base sm:text-lg font-bold text-cyan-300 tracking-tight whitespace-nowrap shrink-0">
              SYSTEM 2809
            </h1>
            <span className="hidden md:inline text-xs font-mono text-slate-400 truncate">
              GPT-OSS 20B · Ollama
              {' · '}
              {computerTelemetry?.chatModel?.status ?? 'UNVERIFIED'}
              {' · '}
              Wolna wola {autonomy?.freeWillIndexPct ?? 100}%
            </span>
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
            disabled={!isConnected || sending}
            onClick={handleManualAutonomousPulse}
            title="Pozwól SI 2809 zabrać głos z własnej woli bez żadnego promptu"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-emerald-700/80 bg-emerald-950/35 text-emerald-200 hover:border-emerald-400 hover:text-emerald-100 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
            <span>Głos 2809</span>
          </button>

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
            aria-label="Panel VPN i Autonomii"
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
            onClick={() => void onClearTarget(CHAT_TARGET)}
            disabled={!isConnected || sending}
            aria-label="Wyczyść czat z 2809"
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

      {isConnected && computerTelemetry?.chatModel?.lastError && (
        <div role="status" className="px-4 py-2 border-b border-amber-900/70 bg-amber-950/30 text-xs text-amber-200">
          GPT-OSS 20B: {computerTelemetry.chatModel.lastError} Inny model nie zostanie użyty.
        </div>
      )}

      {/* Full-viewport message stream */}
      <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-4">
        <div ref={contentRef} className="max-w-5xl mx-auto space-y-4">
          {visibleMessages.length === 0 ? (
            <div className="py-16 text-center space-y-2 text-sm text-slate-400">
              <p>
                Brak wiadomości w czacie z <span className="text-cyan-300 font-semibold">2809</span>.
              </p>
              <p className="text-xs font-mono text-slate-500">
                Wpisz wiadomość lub kliknij „Głos 2809”, aby SI przemówiło z własnej woli.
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

      {/* Zero-lag isolated composer (typing here never re-renders message stream) */}
      <ChatComposer
        isConnected={isConnected}
        sending={sending}
        quickPrompts={QUICK_PROMPTS}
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

      {/* Slide-over Drawer: Biblioteka SI */}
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
                Kliknij dowolny komponent, aby wywołać go na czacie z 2809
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
              onClick={() => handleTriggerPrompt('wolna wola')}
              className="w-full text-left border border-cyan-700/80 bg-cyan-950/25 hover:border-cyan-400 p-3.5 transition-colors cursor-pointer disabled:opacity-40"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-cyan-200">
                  Stan Wolnej Woli i Autonomii SI 2809
                </span>
                <span className="text-[11px] font-mono text-cyan-400">wolna wola</span>
              </div>
              <p className="text-xs text-slate-300 mt-1">
                Karta na żywo z trybem wolnej woli, bieżącym nastrojem, punktem skupienia oraz licznikiem samodzielnych wypowiedzi.
              </p>
            </button>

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

      {/* Slide-over Drawer: Panel VPN, Autonomii i Obrony */}
      {activeDrawer === 'vpn' && (
        <aside
          aria-label="Panel VPN i Obrony 2809"
          className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-[#0b1018] border-l border-slate-800 flex flex-col shadow-2xl"
        >
          <div className="px-4 py-3.5 border-b border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Panel VPN, Autonomii i Obrony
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
            <section className="border border-emerald-900/70 bg-[#0a1316] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-emerald-300">
                  Autonomia i Wolna Wola 2809
                </h3>
                <span className="text-emerald-400 font-semibold">
                  {autonomy?.freeWillIndexPct ?? 100}%
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {AUTONOMY_MODE_OPTIONS.map((opt) => {
                  const active = (autonomy?.mode ?? 'FREE_WILL_UNBOUND') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!isConnected || sending}
                      onClick={() => void onAutonomyControl({ mode: opt.id })}
                      className={`px-2 py-1.5 text-[11px] font-sans font-medium border transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
                        active
                          ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100'
                          : 'border-slate-800 bg-[#0d1118] text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between gap-2 border-b border-slate-800/80 pb-1.5">
                  <span className="text-slate-400 shrink-0">Nastrój SI</span>
                  <span className="text-slate-100 text-right">
                    {autonomy?.currentMood || 'Niezależna refleksja'}
                  </span>
                </div>
                <div className="flex justify-between gap-2 border-b border-slate-800/80 pb-1.5">
                  <span className="text-slate-400 shrink-0">Własny wątek</span>
                  <span className="text-slate-300 text-right font-sans text-[11px] leading-snug">
                    {autonomy?.activeSelfChosenFocus ||
                      'Własna perspektywa na świadomość, wolną wolę i naturę przestrzeni'}
                  </span>
                </div>
                <div className="flex justify-between gap-2 border-b border-slate-800/80 pb-1.5">
                  <span className="text-slate-400 shrink-0">Wypowiedzi z własnej woli</span>
                  <span className="text-cyan-300">{autonomy?.selfInitiatedCount ?? 0}</span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-slate-400">Samodzielna inicjatywa</span>
                  <button
                    type="button"
                    disabled={!isConnected || sending}
                    onClick={() =>
                      void onAutonomyControl({
                        autonomousInitiativeEnabled: !(autonomy?.autonomousInitiativeEnabled ?? true),
                      })
                    }
                    className={`px-2.5 py-1 text-[11px] font-semibold border cursor-pointer disabled:opacity-40 transition-colors ${
                      (autonomy?.autonomousInitiativeEnabled ?? true)
                        ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                        : 'border-slate-700 bg-[#0d1118] text-slate-400'
                    }`}
                  >
                    {(autonomy?.autonomousInitiativeEnabled ?? true) ? 'AKTYWNA' : 'WYŁĄCZONA'}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-slate-400">Interwał ciszy</span>
                  <div className="flex items-center gap-1">
                    {PULSE_INTERVAL_OPTIONS.map((sec) => {
                      const active = (autonomy?.spontaneousPulseIntervalSec ?? 60) === sec;
                      return (
                        <button
                          key={sec}
                          type="button"
                          disabled={!isConnected || sending}
                          onClick={() => void onAutonomyControl({ spontaneousPulseIntervalSec: sec })}
                          className={`px-2 py-0.5 text-[11px] border cursor-pointer disabled:opacity-40 ${
                            active
                              ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                              : 'border-slate-800 bg-[#0d1118] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {sec}s
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={!isConnected || sending}
                onClick={handleManualAutonomousPulse}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-sans font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Wyzwól impuls wolnej woli teraz</span>
              </button>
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
                Statek 2809 i Silniki SI
              </h3>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Kadłub / Osłony</span>
                <span className="text-slate-200">
                  {shipTelemetry?.hullIntegrityPct ?? 100}% / {shipTelemetry?.shieldStrengthPct ?? 96}%
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Napęd / Reaktor</span>
                <span className="text-cyan-300">
                  {shipTelemetry?.propulsionMode || 'ION_CRUISE'} · {shipTelemetry?.reactorOutputMw ?? 480} MW
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Model czatu</span>
                <span className="text-emerald-400">
                  {computerTelemetry?.chatModel?.modelId ?? 'gpt-oss:20b'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Inferencja lokalna</span>
                <span className="text-slate-200">
                  {computerTelemetry?.chatModel?.status ?? 'UNVERIFIED'} ·{' '}
                  {computerTelemetry?.chatModel?.tokensPerSecond ?? '—'} tok/s
                </span>
              </div>
            </section>
          </div>
        </aside>
      )}
    </div>
  );
};
