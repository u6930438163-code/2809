import React, { useState } from 'react';
import {
  Bot,
  ChevronDown,
  ChevronUp,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  formatTime,
  type ChatModelTelemetry,
  type GptOssMissionRecord,
  type GptOssMissionStatus,
  type GptOssSubagentProviderMode,
  type GptOssSubagentTelemetry,
} from '../types';

export interface GptOssSubagentControlPayload {
  action:
    | 'probe'
    | 'dispatch_mission'
    | 'run_mission'
    | 'cancel_mission'
    | 'delete_mission'
    | 'rollback_change';
  title?: string;
  directive?: string;
  missionId?: string;
  changeId?: string;
  allowWrite?: boolean;
  providerMode?: GptOssSubagentProviderMode;
  maxRounds?: number;
  runAsync?: boolean;
}

interface GptOssSubagentPanelProps {
  subagent?: GptOssSubagentTelemetry;
  isConnected: boolean;
  busy: boolean;
  onControl: (payload: GptOssSubagentControlPayload) => Promise<{
    gptOssMission?: GptOssMissionRecord;
    gptOssRollbackResult?: { ok: boolean; changeId: string; path?: string; action?: 'restored' | 'deleted'; error?: string };
  } | void>;
}

const PROVIDER_STATUS_BADGE: Record<ChatModelTelemetry['status'], { label: string; cls: string }> = {
  READY: { label: '● READY', cls: 'bg-emerald-950/80 text-emerald-300 border-emerald-800/80' },
  GENERATING: { label: '● PRACUJE', cls: 'bg-cyan-950/80 text-cyan-300 border-cyan-800/80' },
  MISSING_MODEL: { label: '▲ BRAK MODELU', cls: 'bg-amber-950/80 text-amber-300 border-amber-800/80' },
  OFFLINE: { label: '■ OFFLINE', cls: 'bg-rose-950/80 text-rose-300 border-rose-800/80' },
  ERROR: { label: '▲ BŁĄD', cls: 'bg-rose-950/80 text-rose-300 border-rose-800/80' },
  UNVERIFIED: { label: '○ SPRAWDZANIE', cls: 'bg-slate-900 text-slate-300 border-slate-700' },
};

const MISSION_STATUS_BADGE: Record<GptOssMissionStatus, { label: string; cls: string }> = {
  QUEUED: { label: 'W KOLEJCE', cls: 'bg-slate-900 text-slate-300 border-slate-700' },
  RUNNING: { label: 'W TRAKCIE', cls: 'bg-cyan-950/80 text-cyan-300 border-cyan-700' },
  COMPLETED: { label: 'UKOŃCZONA', cls: 'bg-emerald-950/80 text-emerald-300 border-emerald-800' },
  FAILED: { label: 'BŁĄD', cls: 'bg-rose-950/80 text-rose-300 border-rose-800' },
  CANCELLED: { label: 'ANULOWANA', cls: 'bg-amber-950/80 text-amber-300 border-amber-800' },
};

const MISSION_PRESETS: Array<{ label: string; title: string; directive: string; allowWrite: boolean }> = [
  {
    label: 'Audyt TS + testy',
    title: 'Audyt TypeScript i testów projektu',
    directive:
      'Sprawdź strukturę projektu, uruchom project_run_check (typecheck oraz test) i przygotuj zwięzły raport z wykrytymi błędami lub potwierdzeniem czystego stanu.',
    allowWrite: false,
  },
  {
    label: 'Przegląd architektury',
    title: 'Przegląd modułów server/ i src/',
    directive:
      'Wylistuj główne pliki w server/ i src/, odczytaj package.json oraz README.md i wypisz 3 najważniejsze obszary do poprawy wraz z konkretnymi ścieżkami plików.',
    allowWrite: false,
  },
  {
    label: 'Naprawa z weryfikacją',
    title: 'Diagnostyka i poprawka z rollbackiem',
    directive:
      'Zidentyfikuj wskazany problem w kodzie, wprowadź minimalną poprawkę przez workspace_patch_file, zweryfikuj przez typecheck i test oraz podaj identyfikator snapshotu changeId.',
    allowWrite: true,
  },
];

export const GptOssSubagentPanel: React.FC<GptOssSubagentPanelProps> = ({
  subagent,
  isConnected,
  busy,
  onControl,
}) => {
  const [title, setTitle] = useState('');
  const [directive, setDirective] = useState('');
  const [providerMode, setProviderMode] = useState<GptOssSubagentProviderMode>('auto');
  const [allowWrite, setAllowWrite] = useState(true);
  const [maxRounds, setMaxRounds] = useState(6);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const statusMeta = PROVIDER_STATUS_BADGE[subagent?.providerStatus ?? 'UNVERIFIED'];
  const missions = subagent?.missions ?? [];
  const counts = subagent?.counts ?? { QUEUED: 0, RUNNING: 0, COMPLETED: 0, FAILED: 0, CANCELLED: 0 };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanDirective = directive.trim();
    if (!cleanDirective || !isConnected || busy) return;
    setFeedback(null);
    try {
      const res = await onControl({
        action: 'dispatch_mission',
        title: title.trim() || undefined,
        directive: cleanDirective,
        allowWrite,
        providerMode,
        maxRounds,
        runAsync: true,
      });
      if (res && res.gptOssMission) {
        setExpandedId(res.gptOssMission.id);
        setFeedback({
          tone: 'ok',
          text: `Misja ${res.gptOssMission.id} została wysłana do subagenta GPT-OSS 20B.`,
        });
      } else {
        setFeedback({ tone: 'ok', text: 'Misja została wysłana do subagenta GPT-OSS 20B.' });
      }
      setTitle('');
      setDirective('');
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Nie udało się uruchomić misji subagenta GPT-OSS 20B.',
      });
    }
  };

  const handleAction = async (payload: GptOssSubagentControlPayload, successMsg: string) => {
    setFeedback(null);
    try {
      const res = await onControl(payload);
      if (payload.action === 'rollback_change' && res && res.gptOssRollbackResult) {
        const rb = res.gptOssRollbackResult;
        setFeedback({
          tone: rb.ok ? 'ok' : 'err',
          text: rb.ok
            ? `Cofnięto zmianę ${rb.changeId} (${rb.path ?? ''} · ${rb.action ?? 'restored'}).`
            : rb.error || `Nie udało się cofnąć ${rb.changeId}.`,
        });
        return;
      }
      setFeedback({ tone: 'ok', text: successMsg });
    } catch (err) {
      setFeedback({
        tone: 'err',
        text: err instanceof Error ? err.message : 'Błąd sterowania subagentem GPT-OSS 20B.',
      });
    }
  };

  return (
    <div className="border border-slate-800 bg-[#0d1118] p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Bot className="w-5 h-5 text-cyan-400" />
            <h3 className="font-display text-base font-semibold text-slate-100">
              Subagent Misji · GPT-OSS 20B
            </h3>
          </div>
          <p className="text-xs text-slate-400">
            Autonomiczny wykonawca misji na modelu{' '}
            <code className="font-mono text-cyan-300">{subagent?.modelId || 'openai/gpt-oss-20b'}</code> (lokalny vLLM /
            Ollama) z pamięcią SQLite WAL, narzędziami repozytorium i automatycznym rollbackiem zmian.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`px-2.5 py-1 text-xs font-mono font-semibold border ${statusMeta.cls}`}>
            {statusMeta.label}
          </span>
          <span className="px-2.5 py-1 text-xs font-mono border border-slate-700 bg-[#07090e] text-slate-300">
            vLLM: {subagent?.vllmStatus ?? 'UNVERIFIED'} · Ollama: {subagent?.ollamaStatus ?? 'UNVERIFIED'}
          </span>
          <button
            type="button"
            disabled={!isConnected || busy}
            onClick={() => void handleAction({ action: 'probe' }, 'Sprawdzono dostępność lokalnego GPT-OSS 20B (vLLM / Ollama).')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono border border-cyan-800 text-cyan-300 hover:border-cyan-500 disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Sprawdź silnik
          </button>
        </div>
      </div>

      {subagent?.lastError && (
        <div className="border border-amber-900/80 bg-amber-950/20 px-3.5 py-2.5 text-xs font-mono text-amber-200 break-words">
          Diagnostyka GPT-OSS 20B: {subagent.lastError}
        </div>
      )}

      {/* Mission dispatch form */}
      <form onSubmit={(e) => void handleDispatch(e)} className="border border-slate-800 bg-[#07090e] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-mono font-semibold text-cyan-300">NOWA MISJA DLA SUBAGENTA GPT-OSS 20B</span>
          <div className="flex flex-wrap gap-1.5">
            {MISSION_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setTitle(preset.title);
                  setDirective(preset.directive);
                  setAllowWrite(preset.allowWrite);
                }}
                className="px-2 py-1 text-[11px] font-mono border border-slate-700 text-slate-300 hover:border-cyan-600 hover:text-cyan-200 cursor-pointer"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={140}
          placeholder="Krótki tytuł misji (opcjonalnie)"
          className="w-full px-3 py-2 text-xs font-mono bg-[#0d1118] border border-slate-800 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
        />

        <textarea
          rows={3}
          value={directive}
          onChange={(e) => setDirective(e.target.value)}
          maxLength={4000}
          required
          placeholder="Opisz misję dla subagenta GPT-OSS 20B, np.: Przejrzyj server/shipComputer.ts, znajdź problem i zweryfikuj przez typecheck i npm test..."
          className="w-full px-3 py-2 text-xs font-mono bg-[#0d1118] border border-slate-800 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 resize-y"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={allowWrite}
                onChange={(e) => setAllowWrite(e.target.checked)}
                className="accent-cyan-500"
              />
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                Pełny zapis/patch + rollback + build
              </span>
            </label>

            <label className="inline-flex items-center gap-1.5">
              <span className="text-slate-400">Dostawca:</span>
              <select
                value={providerMode}
                onChange={(e) => setProviderMode(e.target.value as GptOssSubagentProviderMode)}
                className="px-2 py-1 bg-[#0d1118] border border-slate-700 text-slate-200 text-xs font-mono"
              >
                <option value="auto">Auto (vLLM → Ollama)</option>
                <option value="vllm">Tylko vLLM (:8100)</option>
                <option value="ollama">Tylko Ollama (:11434)</option>
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5">
              <span className="text-slate-400">Rundy:</span>
              <select
                value={maxRounds}
                onChange={(e) => setMaxRounds(Number(e.target.value))}
                className="px-2 py-1 bg-[#0d1118] border border-slate-700 text-slate-200 text-xs font-mono"
              >
                <option value={4}>4</option>
                <option value={6}>6</option>
                <option value={10}>10</option>
              </select>
            </label>
          </div>

          <button
            type="submit"
            disabled={!isConnected || busy || !directive.trim()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Wyślij misję do GPT-OSS 20B
          </button>
        </div>
      </form>

      {feedback && (
        <div
          className={`px-3.5 py-2 text-xs font-mono border ${
            feedback.tone === 'ok'
              ? 'border-emerald-800/80 bg-emerald-950/30 text-emerald-300'
              : 'border-rose-800/80 bg-rose-950/30 text-rose-300'
          }`}
          role="status"
        >
          {feedback.text}
        </div>
      )}

      {/* Mission counters */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs font-mono tabular-nums">
        <div className="border border-slate-800 bg-[#07090e] px-3 py-2">
          <div className="text-slate-400 text-[10px]">W KOLEJCE</div>
          <div className="text-sm font-semibold text-slate-100">{counts.QUEUED}</div>
        </div>
        <div className="border border-slate-800 bg-[#07090e] px-3 py-2">
          <div className="text-cyan-400 text-[10px]">W TRAKCIE</div>
          <div className="text-sm font-semibold text-cyan-300">{counts.RUNNING}</div>
        </div>
        <div className="border border-slate-800 bg-[#07090e] px-3 py-2">
          <div className="text-emerald-400 text-[10px]">UKOŃCZONE</div>
          <div className="text-sm font-semibold text-emerald-300">{counts.COMPLETED}</div>
        </div>
        <div className="border border-slate-800 bg-[#07090e] px-3 py-2">
          <div className="text-rose-400 text-[10px]">BŁĘDY</div>
          <div className="text-sm font-semibold text-rose-300">{counts.FAILED}</div>
        </div>
        <div className="border border-slate-800 bg-[#07090e] px-3 py-2">
          <div className="text-amber-400 text-[10px]">ANULOWANE</div>
          <div className="text-sm font-semibold text-amber-300">{counts.CANCELLED}</div>
        </div>
      </div>

      {/* Mission list */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-xs font-mono text-slate-400">
          <span>HISTORIA I KOLEJKA MISJI ({missions.length})</span>
          <span className="inline-flex items-center gap-1 text-slate-500">
            <Wrench className="w-3 h-3" />
            {subagent?.tools.length ?? 7} narzędzi projektu · komenda czatu: <code className="text-slate-300">gpt-oss misja: ...</code>
          </span>
        </div>

        {missions.length === 0 ? (
          <div className="border border-slate-800/80 bg-[#07090e] p-4 text-xs font-mono text-slate-400">
            Brak zapisanych misji. Wyślij pierwszą misję powyżej albo wpisz na czacie{' '}
            <code className="text-cyan-300">gpt-oss misja: ...</code>.
          </div>
        ) : (
          <div className="space-y-2">
            {missions.map((mission) => {
              const badge = MISSION_STATUS_BADGE[mission.status];
              const isExpanded = expandedId === mission.id;
              return (
                <div key={mission.id} className="border border-slate-800 bg-[#07090e]">
                  <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : mission.id)}
                      className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                    >
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <span className={`px-2 py-0.5 text-[10px] font-mono font-semibold border shrink-0 ${badge.cls}`}>
                        {badge.label}
                      </span>
                      <span className="font-mono text-xs text-cyan-300 shrink-0">{mission.id}</span>
                      <span className="text-xs text-slate-100 font-medium truncate">{mission.title}</span>
                    </button>

                    <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 shrink-0">
                      <span>{mission.allowWrite ? 'R/W' : 'RO'}</span>
                      <span>·</span>
                      <span>{mission.steps.length} kroków</span>
                      <span>·</span>
                      <span>{formatTime(mission.updatedAt)}</span>

                      {(mission.status === 'QUEUED' || mission.status === 'RUNNING') && (
                        <button
                          type="button"
                          disabled={!isConnected || busy}
                          title="Anuluj misję"
                          onClick={() =>
                            void handleAction(
                              { action: 'cancel_mission', missionId: mission.id },
                              `Anulowano misję ${mission.id}.`
                            )
                          }
                          className="p-1 border border-amber-800 text-amber-300 hover:border-amber-500 disabled:opacity-40 cursor-pointer"
                        >
                          <Square className="w-3 h-3" />
                        </button>
                      )}

                      {mission.status !== 'RUNNING' && (
                        <button
                          type="button"
                          disabled={!isConnected || busy}
                          title="Uruchom ponownie"
                          onClick={() =>
                            void handleAction(
                              { action: 'run_mission', missionId: mission.id, runAsync: true },
                              `Ponownie uruchomiono misję ${mission.id}.`
                            )
                          }
                          className="p-1 border border-cyan-800 text-cyan-300 hover:border-cyan-500 disabled:opacity-40 cursor-pointer"
                        >
                          <Play className="w-3 h-3" />
                        </button>
                      )}

                      {mission.status !== 'RUNNING' && (
                        <button
                          type="button"
                          disabled={!isConnected || busy}
                          title="Usuń misję z historii"
                          onClick={() =>
                            void handleAction(
                              { action: 'delete_mission', missionId: mission.id },
                              `Usunięto misję ${mission.id}.`
                            )
                          }
                          className="p-1 border border-slate-700 text-slate-400 hover:border-rose-600 hover:text-rose-300 disabled:opacity-40 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-slate-800/90 px-4 py-3 space-y-3 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] font-mono text-slate-400">
                        <div>
                          Model: <span className="text-slate-200">{mission.modelId}</span> ({mission.provider ?? mission.providerMode})
                        </div>
                        <div>
                          Rundy: <span className="text-slate-200">{mission.roundsUsed}/{mission.maxRounds}</span>
                        </div>
                        <div>
                          Czas:{' '}
                          <span className="text-slate-200">
                            {mission.latencyMs !== null ? `${mission.latencyMs} ms` : '—'}
                            {mission.tokensPerSecond !== null ? ` · ${mission.tokensPerSecond} tok/s` : ''}
                          </span>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="text-[11px] font-mono text-slate-400">DYREKTYWA MISJI</div>
                        <div className="border border-slate-800 bg-[#0d1118] p-2.5 text-slate-200 whitespace-pre-wrap break-words">
                          {mission.directive}
                        </div>
                      </div>

                      {mission.error && (
                        <div className="border border-rose-900/80 bg-rose-950/30 p-2.5 text-rose-200 font-mono text-[11px] break-words">
                          {mission.error}
                        </div>
                      )}

                      {mission.result && (
                        <div className="space-y-1">
                          <div className="text-[11px] font-mono text-emerald-400">RAPORT KOŃCOWY GPT-OSS 20B</div>
                          <div className="border border-slate-800 bg-[#0d1118] p-3 text-slate-100 whitespace-pre-wrap break-words leading-relaxed max-h-96 overflow-y-auto">
                            {mission.result}
                          </div>
                        </div>
                      )}

                      {mission.changeIds.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-mono text-amber-300">SNAPSHOTY ZMIAN PLIKÓW (ROLLBACK)</div>
                          <div className="flex flex-wrap gap-2">
                            {mission.changeIds.map((chg) => (
                              <button
                                key={chg}
                                type="button"
                                disabled={!isConnected || busy}
                                onClick={() =>
                                  void handleAction(
                                    { action: 'rollback_change', changeId: chg },
                                    `Wysłano polecenie cofnięcia snapshotu ${chg}.`
                                  )
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono border border-amber-800 text-amber-300 hover:border-amber-500 disabled:opacity-40 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Cofnij {chg}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {mission.steps.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[11px] font-mono text-slate-400">
                            DZIENNIK NARZĘDZI ({mission.steps.length})
                          </div>
                          <div className="overflow-x-auto border border-slate-800">
                            <table className="w-full text-left text-[11px] font-mono">
                              <thead className="bg-[#0d1118] text-slate-400 border-b border-slate-800">
                                <tr>
                                  <th className="px-2.5 py-1.5">R</th>
                                  <th className="px-2.5 py-1.5">Narzędzie</th>
                                  <th className="px-2.5 py-1.5">Cel</th>
                                  <th className="px-2.5 py-1.5">Status</th>
                                  <th className="px-2.5 py-1.5">Podsumowanie</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-800/70">
                                {mission.steps.map((step) => (
                                  <tr key={step.id}>
                                    <td className="px-2.5 py-1.5 text-slate-400">{step.round}</td>
                                    <td className="px-2.5 py-1.5 text-cyan-300">{step.tool}</td>
                                    <td className="px-2.5 py-1.5 text-slate-300 max-w-[180px] truncate" title={step.target}>
                                      {step.target}
                                    </td>
                                    <td className={`px-2.5 py-1.5 ${step.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                                      {step.ok ? 'OK' : 'BŁĄD'} ({step.durationMs}ms)
                                    </td>
                                    <td className="px-2.5 py-1.5 text-slate-300">{step.summary}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
