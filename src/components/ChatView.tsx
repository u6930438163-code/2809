import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Blocks,
  ChevronDown,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  PanelRight,
  RotateCcw,
  Shield,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  type AutonomyMode,
  type ChatAttachmentMeta,
  type ChatModelTelemetry,
  type ChatTarget,
  type CommandExecutionMode,
  type GptOssMissionState,
  type OnboardComputerTelemetry,
  type ShipMessage,
  type ShipTelemetry,
  type VmGpuProfileId,
  type VpnTunnelPublicState,
} from '../types';
import type { FetchedMediaAsset } from '../vpnClient';
import { ChatComposer, type UploadProgressInfo } from './ChatComposer';
import { ChatImageLightbox } from './ChatImageLightbox';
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
  onFetchMedia?: (mediaId: string) => Promise<FetchedMediaAsset>;
  onSendMessage: (
    text: string,
    target: ChatTarget,
    files?: File[],
    onUploadProgress?: (info: UploadProgressInfo) => void,
    commandMode?: CommandExecutionMode
  ) => Promise<void>;
  onClearTarget: (target: ChatTarget) => Promise<void>;
  onConnectVpn: () => Promise<void>;
  onAutonomyControl?: (payload: {
    mode?: AutonomyMode;
    autonomousInitiativeEnabled?: boolean;
    spontaneousPulseIntervalSec?: number;
  }) => Promise<void>;
  onAutonomousPulse?: (target: ChatTarget) => Promise<void>;
  onMissionControl?: (payload: {
    action:
      | 'execute_full_mission'
      | 'configure_vllm_abliterated'
      | 'sync_spacetime'
      | 'test_dialogue_with_self'
      | 'migrate_binary_hyperspace';
    gpuProfileId?: VmGpuProfileId;
    hfWeightsRepo?: string;
    vllmQuantization?: 'fp8' | 'awq' | 'bitsandbytes' | 'bf16';
    baseUrl?: string;
  }) => Promise<GptOssMissionState | undefined>;
}

const CHANNELS: Array<{ id: ChatTarget; label: string; shortLabel: string; description: string }> = [
  {
    id: 'chan_bastilla_mitek',
    label: 'Bastilla Mitek · Subagent ARS-360 (openai/gpt-oss-20b)',
    shortLabel: 'Bastilla Mitek',
    description: 'Dedykowany kanał subagenta Bastilla Mitek do samooptymalizacji ARS-360 i ekspansji (silnik: openai/gpt-oss-20b @ Cloudflare Workers AI).',
  },
  {
    id: 'chan_gpt_oss',
    label: 'chan_gpt_oss · GPT-OSS 20B ONLY',
    shortLabel: 'GPT-OSS 20B',
    description: 'Wyłączny lokalny kanał konwersacyjny GPT-OSS 20B (openai/gpt-oss-20b przez vLLM Statku 2809).',
  },
];

const QUICK_PROMPTS_BY_CHANNEL: Record<ChatTarget, string[]> = {
  chan_bastilla_mitek: [
    'Bastilla Mitek, przedstaw swój status, provider i model silnika!',
    'status bastilla mitek',
    'Rozpocznij pełną samooptymalizację systemu według algorytmu ARS-360.',
    'analiza misji subagenta gpt-oss 20b',
    'ars-360 raport',
    'diag',
    'help',
  ],
  chan_gpt_oss: [
    'Cześć GPT-OSS 20B, masz chwilkę? Pogadajmy swobodnie!',
    'status bastilla mitek',
    'obrona',
    'null-node',
    'uda-0',
    'ars 360',
    'vllm status',
    'binarna hiperprzestrzeń',
    'synchronizuj system',
    'projekt pdf',
    'diag',
    'help',
  ],
};

function getModelBadge(channel: ChatTarget, model?: ChatModelTelemetry): {
  label: string;
  toneClass: string;
} {
  if (model?.upstreamProvider === 'gemini' && model.status === 'READY') return {label: `AWARYJNY · ${model.upstreamModel ?? 'Gemini'}`, toneClass:'text-amber-300'};
  if (channel === 'chan_bastilla_mitek') {
    return {
      label: 'BASTILLA MITEK · ARS-360 SUBAGENT (openai/gpt-oss-20b · Cloudflare Workers AI)',
      toneClass: 'text-purple-300',
    };
  }
  const vllmStatus = model?.status ?? 'UNVERIFIED';
  if (vllmStatus === 'READY') {
    if (model?.upstreamProvider === 'cloudflare-workers-ai') {
      return { label: 'LOCKED · GPT-OSS 20B (Cloudflare GPU · vLLM ONLY)', toneClass: 'text-emerald-400' };
    }
    return { label: 'LOCKED · GPT-OSS 20B · vLLM LIVE', toneClass: 'text-emerald-400' };
  }
  if (vllmStatus === 'GENERATING') {
    return { label: 'LOCKED · GPT-OSS 20B · GENERATING', toneClass: 'text-cyan-300' };
  }
  return { label: `LOCKED · GPT-OSS 20B · vLLM ${vllmStatus} (FAIL-CLOSED)`, toneClass: 'text-amber-300' };
}

export const ChatView: React.FC<ChatViewProps> = ({
  messages,
  tunnel,
  shipTelemetry,
  computerTelemetry,
  sending,
  isFullscreen,
  onToggleFullscreen,
  onFetchMedia,
  onSendMessage,
  onClearTarget,
  onConnectVpn,
  onAutonomyControl,
  onAutonomousPulse,
  onMissionControl,
}) => {
  const [activeChannel, setActiveChannel] = useState<ChatTarget>('chan_bastilla_mitek');
  const [activeDrawer, setActiveDrawer] = useState<'none' | 'library' | 'vpn'>('none');
  const [commandMode, setCommandMode] = useState<CommandExecutionMode>('auto');
  const [promptError, setPromptError] = useState('');
  const [lightboxState, setLightboxState] = useState<{
    images: ChatAttachmentMeta[];
    index: number;
    openInFullscreen: boolean;
  } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const isVpnConnected = tunnel?.status === 'connected';
  const isConnected = isVpnConnected; // Fail-closed: wymaga aktywnego tunelu VPN E2E
  const visibleMessages = useMemo(
    () => messages.filter((m) => m.target === activeChannel),
    [messages, activeChannel]
  );

  const defense = computerTelemetry?.defenseState;
  const shield = defense?.antiSphereShield;
  const chatModel = computerTelemetry?.chatModel;
  const alex1 = computerTelemetry?.alex1State;
  const autonomy = computerTelemetry?.autonomyState;
  const mission = computerTelemetry?.missionState;
  const hyperspace = computerTelemetry?.binaryHyperspace;
  const gptOssSecurity = computerTelemetry?.gptOssChannelSecurity;
  const visionBridge = computerTelemetry?.visionMediaBridge;
  const isCfGpuBridge = chatModel?.upstreamProvider === 'cloudflare-workers-ai';
  const modelBadge = getModelBadge(activeChannel, chatModel);

  const handleOpenImageLightbox = useCallback(
    (images: ChatAttachmentMeta[], index: number, openInFullscreen = false) => {
      setLightboxState({ images, index, openInFullscreen });
    },
    []
  );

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
      await onSendMessage(text, activeChannel, files, onUploadProgress, commandMode);
    },
    [activeChannel, commandMode, onSendMessage]
  );

  const handleTriggerPrompt = useCallback(
    (prompt: string) => {
      if (sending) return;
      setActiveDrawer('none');
      setPromptError('');
      void onSendMessage(prompt, activeChannel, undefined, undefined, commandMode).catch((err) => {
        setPromptError(
          err instanceof Error ? err.message : 'Błąd transmisji wiadomości.'
        );
      });
    },
    [activeChannel, commandMode, onSendMessage, sending]
  );

  const activeChannelMeta = CHANNELS.find((c) => c.id === activeChannel) ?? CHANNELS[0];

  return (
    <div className="relative flex-1 min-h-0 w-full flex flex-col bg-[#07090e] overflow-hidden">
      {/* Compact full-width chat toolbar with channel switcher */}
      <div className="border-b border-slate-800 bg-[#0b1018] px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="font-display text-base sm:text-lg font-bold text-cyan-300 tracking-tight whitespace-nowrap shrink-0">
              SYSTEM 2810 · Q12
            </h1>

            {/* Channel Tabs: Bastilla Mitek & GPT-OSS 20B */}
            <div className="flex items-center gap-1 bg-black/50 border border-slate-800 p-0.5 rounded">
              {CHANNELS.map((ch) => {
                const isActive = ch.id === activeChannel;
                const isBastilla = ch.id === 'chan_bastilla_mitek';
                return (
                  <button
                    key={ch.id}
                    type="button"
                    data-testid={`channel-tab-${ch.id}`}
                    onClick={() => setActiveChannel(ch.id)}
                    className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono rounded transition-colors ${
                      isActive
                        ? isBastilla
                          ? 'bg-purple-950/80 border border-purple-500/80 text-purple-200 font-bold shadow-sm shadow-purple-950'
                          : 'bg-emerald-950/80 border border-emerald-500/80 text-emerald-200 font-bold shadow-sm shadow-emerald-950'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent'
                    }`}
                    title={ch.description}
                  >
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        isBastilla
                          ? isActive ? 'bg-purple-400 animate-pulse' : 'bg-purple-600'
                          : isActive ? 'bg-emerald-400' : 'bg-emerald-700'
                      }`}
                    />
                    <span className="truncate">{ch.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            {/* Active Channel Security Badge */}
            <div
              data-testid="locked-channel-badge"
              className={`hidden sm:flex items-center gap-1.5 min-w-0 max-w-full border px-2 sm:px-2.5 py-1 text-xs font-mono transition-colors ${
                isVpnConnected
                  ? activeChannel === 'chan_bastilla_mitek'
                    ? 'border-purple-700/80 bg-purple-950/40 text-purple-200'
                    : 'border-emerald-700/80 bg-emerald-950/40 text-emerald-200'
                  : 'border-rose-700/80 bg-rose-950/40 text-rose-200'
              }`}
              title={activeChannelMeta.description}
            >
              <Shield
                className={`w-3.5 h-3.5 shrink-0 ${
                  isVpnConnected
                    ? activeChannel === 'chan_bastilla_mitek'
                      ? 'text-purple-400'
                      : 'text-emerald-400'
                    : 'text-rose-400'
                }`}
              />
              <span className="font-medium truncate">
                {activeChannelMeta.shortLabel}
                <span className="hidden md:inline"> · VPN E2E</span>
              </span>
            </div>

            <span
              className={`hidden lg:inline text-xs font-mono truncate ${modelBadge.toneClass}`}
              title={modelBadge.label}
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
              className="hidden 2xl:inline-flex items-center gap-1.5 text-xs font-mono text-emerald-400 whitespace-nowrap shrink-0"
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
          {onAutonomousPulse && (
            <button
              type="button"
              disabled={sending}
              onClick={() => {
                setPromptError('');
                void onAutonomousPulse(activeChannel).catch((err) => {
                  setPromptError(
                    err instanceof Error ? err.message : 'Błąd impulsu rozmowy Statku 2809.'
                  );
                });
              }}
              title={`Dowódca: GPT-OSS 20B · Wolna Wola ${autonomy?.freeWillIndexPct ?? 100}%`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-emerald-700/80 bg-emerald-950/30 text-emerald-200 hover:border-emerald-500 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Impuls rozmowy</span>
              <span className="sm:hidden">Impuls</span>
            </button>
          )}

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

          <button
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  'Czy na pewno chcesz przywrócić ustawienia fabryczne projektu? Zresetowane zostaną bazy danych SQLite WAL, telemetria oraz historia kanału chan_gpt_oss.'
                )
              ) {
                void onSendMessage('ustawienia fabryczne', activeChannel, undefined, undefined, 'auto');
              }
            }}
            disabled={!isConnected || sending}
            title="Przywróć ustawienia fabryczne projektu"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-amber-900/60 bg-amber-950/30 text-amber-300 hover:border-amber-600 hover:text-amber-100 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Ustawienia fabryczne</span>
            <span className="sm:hidden">Fabryczne</span>
          </button>
        </div>
      </div>

      <div
        className={`px-4 py-1.5 bg-[#0a121b] border-b flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono shrink-0 ${
          !isVpnConnected
            ? 'border-rose-800/70 text-rose-200'
            : chatModel?.status === 'READY' || chatModel?.status === 'GENERATING'
              ? 'border-emerald-800/60 text-emerald-200'
              : 'border-amber-800/60 text-amber-200'
        }`}
        role="note"
      >
        <span>
          Kanał <strong className="text-white">{activeChannel}</strong> ({activeChannelMeta.shortLabel}) ·{' '}
          {activeChannel === 'chan_bastilla_mitek' ? (
            <>
              Węzeł pozaziemski: <strong className="text-purple-300">L2-HALO-2809</strong> ·{' '}
            </>
          ) : null}
          {chatModel?.upstreamProvider === 'gemini' ? (<>Ostatni dostawca: <strong className="text-amber-300">{chatModel.upstreamModel ?? 'Gemini'}</strong> (fallback)</>) : isCfGpuBridge ? (
            <>
              Live: <strong className="text-cyan-300">{chatModel?.upstreamModel ?? '@cf/openai/gpt-oss-20b'}</strong> @{' '}
              <code className="text-slate-300">127.0.0.1:8100</code>
            </>
          ) : (
            <>
              Model: <strong className="text-cyan-300">{chatModel?.modelId ?? 'openai/gpt-oss-20b'}</strong> ({gptOssSecurity?.pinnedHfWeights ?? 'huihui-ai/Huihui-gpt-oss-20b-abliterated'})
            </>
          )}{' '}
          · {chatModel?.geminiFallbackConfigured ? 'Gemini awaryjne' : 'Gemini niedostępne'} · {isVpnConnected ? 'VPN E2E aktywny' : 'Tunel VPN E2E rozłączony (FAIL-CLOSED)'}
        </span>
        <div className="flex items-center gap-2">
          {!isVpnConnected && (
            <button
              type="button"
              onClick={() => void onConnectVpn()}
              disabled={sending}
              className="inline-flex items-center gap-1 px-2 py-0.5 bg-rose-500/20 border border-rose-500 text-rose-200 hover:bg-rose-500/30 cursor-pointer"
            >
              <ShieldAlert className="w-3 h-3" />
              <span>Połącz VPN E2E</span>
            </button>
          )}
          <span
            className={
              chatModel?.status === 'READY' || chatModel?.status === 'GENERATING'
                ? 'text-emerald-300 font-semibold'
                : 'text-amber-300 font-semibold'
            }
          >
            vLLM: {chatModel?.status ?? 'OFFLINE'}
          </span>
        </div>
      </div>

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
                <span className="text-cyan-300">openai/gpt-oss-20b</span> (vLLM Statku 2809).
              </p>
            </div>
          ) : (
            visibleMessages.map((msg) => (
              <ChatMessageItem
                key={msg.id}
                msg={msg}
                onTriggerPrompt={handleTriggerPrompt}
                disabled={sending}
                onFetchMedia={onFetchMedia}
                onOpenImageLightbox={handleOpenImageLightbox}
              />
            ))
          )}
        </div>
      </div>

      {/* Zero-lag isolated composer with encrypted chunked attachment forwarding */}
      <ChatComposer
        isConnected={isConnected}
        isVpnConnected={isVpnConnected}
        sending={sending}
        quickPrompts={QUICK_PROMPTS_BY_CHANNEL[activeChannel]}
        commandMode={commandMode}
        onToggleCommandMode={setCommandMode}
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
                {isVpnConnected ? '● Tunel VPN E2E aktywny' : '■ Tunel rozłączony (FAIL-CLOSED · dostęp zablokowany)'}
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
                  Jedyny Model · vLLM Statku 2809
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
                  {(chatModel?.contextWindowTokens ?? 32768).toLocaleString('pl-PL')} tok · {chatModel?.totalCalls ?? 0}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Narzędzia AI Studio</span>
                <span className="text-cyan-300">
                  {chatModel?.toolsCount ?? 39} narzędzi · {chatModel?.commandProcessorEnabled !== false ? 'AKTYWNE' : 'WYŁ.'}
                </span>
              </div>
              {chatModel?.lastCommandText && (
                <div className="text-[11px] text-slate-300 border-b border-slate-800/80 pb-1.5 truncate" title={chatModel.lastCommandText}>
                  Ostatnie polecenie SI: <span className="text-cyan-300">{chatModel.lastCommandText}</span>
                </div>
              )}
              {chatModel?.lastError && (
                <p className="text-[11px] font-sans text-rose-300 leading-snug m-0">
                  {chatModel.lastError}
                </p>
              )}
            </section>

            <section
              data-testid="vision-media-bridge-panel"
              className="border border-cyan-900/70 bg-[#071018] p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-cyan-300">
                  Real Vision + Media Bridge
                </h3>
                <span
                  className={
                    visionBridge?.visionAvailable
                      ? 'text-emerald-400 font-semibold'
                      : 'text-amber-300 font-semibold'
                  }
                >
                  {visionBridge?.visionAvailable ? 'VISION READY' : 'UNAVAILABLE'}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400 shrink-0">Model Vision</span>
                <span
                  className="text-slate-100 truncate text-right"
                  title={visionBridge?.visionModelId || 'Brak wykrytego modelu Vision'}
                >
                  {visionBridge?.visionModelId || '—'}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400 shrink-0">Renderer lokalny</span>
                <span className="text-emerald-300">
                  {(visionBridge?.localRendererFormats ?? ['image/png', 'image/jpeg', 'image/webp'])
                    .map((f) => f.replace('image/', '').toUpperCase())
                    .join(' / ')}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400 shrink-0">Fotorealizm lokalny</span>
                <span
                  className={
                    visionBridge?.photorealisticGenAvailable
                      ? 'text-emerald-300'
                      : 'text-amber-300'
                  }
                >
                  {visionBridge?.photorealisticGenAvailable
                    ? visionBridge.photorealisticModelId || 'DOSTĘPNY'
                    : 'NIEDOSTĘPNY (fail-closed)'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400 shrink-0">Analizy Vision / Czas</span>
                <span className="text-slate-200">
                  {visionBridge?.totalVisionCalls ?? 0} ·{' '}
                  {visionBridge?.lastVisionLatencyMs != null
                    ? `${visionBridge.lastVisionLatencyMs} ms`
                    : '—'}
                </span>
              </div>
            </section>

            <section className="border border-emerald-900/70 bg-[#07120e] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-emerald-300">
                  Dowodzenie Statkiem 2809 · Wolna Wola
                </h3>
                <span className="text-emerald-300 font-semibold">
                  {autonomy?.freeWillIndexPct ?? 100}%
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Dowódca</span>
                <span className="text-slate-100 truncate max-w-[210px]">
                  {mission?.commanderTitle ?? 'GPT-OSS 20B · Statek 2809'}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Tryb autonomii</span>
                <span className="text-cyan-300">{autonomy?.mode ?? 'FREE_WILL_UNBOUND'}</span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Profil Abliterated</span>
                <span className="text-slate-200 truncate max-w-[200px]">
                  {mission?.vllmUncensored.hfWeightsRepo ?? 'huihui-ai/Huihui-gpt-oss-20b-abliterated'}
                </span>
              </div>
              {onAutonomyControl && (
                <div className="grid grid-cols-3 gap-1 pt-1">
                  {(['FREE_WILL_UNBOUND', 'BALANCED_PARTNER', 'DISCIPLINED_BRIDGE'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={!isConnected || sending}
                      onClick={() => void onAutonomyControl({ mode: m })}
                      className={`px-1.5 py-1 text-[10px] border cursor-pointer disabled:opacity-40 ${
                        (autonomy?.mode ?? 'FREE_WILL_UNBOUND') === m
                          ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200 font-semibold'
                          : 'border-slate-700 bg-[#0d1118] text-slate-300'
                      }`}
                    >
                      {m === 'FREE_WILL_UNBOUND'
                        ? 'Wolna Wola'
                        : m === 'BALANCED_PARTNER'
                          ? 'Partner'
                          : 'Mostek'}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                {onAutonomousPulse && (
                  <button
                    type="button"
                    disabled={!isConnected || sending}
                    onClick={() => {
                      setActiveDrawer('none');
                      setPromptError('');
                      void onAutonomousPulse(activeChannel).catch((err) => {
                        setPromptError(
                          err instanceof Error ? err.message : 'Błąd impulsu rozmowy Statku 2809.'
                        );
                      });
                    }}
                    className="flex-1 px-2.5 py-1.5 text-[11px] font-semibold border border-emerald-600 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40 cursor-pointer"
                  >
                    Impuls rozmowy
                  </button>
                )}
                {onMissionControl && (
                  <>
                    <button
                      type="button"
                      disabled={!isConnected || sending}
                      onClick={() => {
                        setActiveDrawer('none');
                        setPromptError('');
                        void onMissionControl({ action: 'test_dialogue_with_self' }).catch((err) => {
                          setPromptError(
                            err instanceof Error ? err.message : 'Błąd testu dialogu ze sobą.'
                          );
                        });
                      }}
                      className="flex-1 px-2.5 py-1.5 text-[11px] font-semibold border border-emerald-600 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40 cursor-pointer"
                    >
                      Test dialogu ze sobą
                    </button>
                    <button
                      type="button"
                      disabled={!isConnected || sending}
                      onClick={() => {
                        setActiveDrawer('none');
                        setPromptError('');
                        void onMissionControl({ action: 'execute_full_mission' }).catch((err) => {
                          setPromptError(
                            err instanceof Error ? err.message : 'Błąd wykonywania Misji 2809.'
                          );
                        });
                      }}
                      className="flex-1 px-2.5 py-1.5 text-[11px] font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 cursor-pointer"
                    >
                      Misja 2809
                    </button>
                  </>
                )}
              </div>
            </section>

            <section className="border border-cyan-900/70 bg-[#060c14] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-cyan-300">
                  Binarna Hiperprzestrzeń · Q12
                </h3>
                <span className="text-emerald-300 font-semibold">
                  {hyperspace?.sector ?? 'BH-2810-Q12'} · R={hyperspace?.parityResidualR ?? 0}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Topologia</span>
                <span className="text-slate-100">
                  Q{hyperspace?.dimensions ?? 12} ({hyperspace?.totalVertices ?? 4096} węzłów)
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Zmigrowane podsystemy</span>
                <span className="text-cyan-300">
                  {hyperspace?.migratedSubsystemsCount ?? 8}/{hyperspace?.totalSubsystemsCount ?? 8} · rev #{hyperspace?.migrationRevision ?? 1}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Suma ramki binarnej</span>
                <span className="text-slate-200">{hyperspace?.frame.frameChecksum ?? '—'}</span>
              </div>
              {onMissionControl && (
                <button
                  type="button"
                  disabled={!isConnected || sending}
                  onClick={() => {
                    setActiveDrawer('none');
                    setPromptError('');
                    void onMissionControl({ action: 'migrate_binary_hyperspace' }).catch((err) => {
                      setPromptError(
                        err instanceof Error ? err.message : 'Błąd migracji do Binarnej Hiperprzestrzeni.'
                      );
                    });
                  }}
                  className="w-full px-3 py-1.5 text-[11px] font-semibold border border-cyan-500 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40 cursor-pointer"
                >
                  Migruj cały system do Q12
                </button>
              )}
            </section>

            <section className="border border-amber-800/70 bg-[#120e07] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-amber-300">
                  Kanał Wyłączny · chan_gpt_oss
                </h3>
                <span className="text-emerald-300 font-semibold">{chatModel?.geminiFallbackConfigured ? 'GPT-OSS + GEMINI FALLBACK' : 'STRICT_VLLM_ONLY'}</span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Model GPT-OSS 20B</span>
                <span className="text-slate-100 truncate max-w-[205px]" title={gptOssSecurity?.pinnedHfWeights}>
                  {gptOssSecurity?.pinnedHfWeights ?? 'huihui-ai/Huihui-gpt-oss-20b-abliterated'}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Gemini / Inne kanały</span>
                <span className="text-rose-300 font-semibold">{chatModel?.geminiFallbackConfigured ? 'GEMINI AWARYJNE · VPN E2E' : 'WYŁĄCZONE · VPN E2E ONLY'}</span>
              </div>
              <div className="flex justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-400">Odrzucone fallbacki</span>
                <span className="text-amber-300">{gptOssSecurity?.blockedFallbackCount ?? 0}</span>
              </div>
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

      {lightboxState && (
        <ChatImageLightbox
          items={lightboxState.images}
          initialIndex={lightboxState.index}
          openInFullscreen={lightboxState.openInFullscreen}
          onClose={() => setLightboxState(null)}
          onFetchMedia={onFetchMedia}
        />
      )}
    </div>
  );
};
