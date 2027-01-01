import { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  Layers,
  ListTodo,
  RefreshCw,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { apiFetch } from '../lib/authClient';
import type { SubagentDispatchMode, SubagentDispatchStatus } from '../../server/ebonHawkSubagentDispatcher';
import type { SubagentStatusSnapshot } from '../../server/subagentBridge';
import type { VesselBridgeStatus } from '../../server/vesselBridge';
import type { Priorytet0Verification } from '../lib/types';
import { ZeroWeightAiLab } from './ZeroWeightAiLab';

interface SubagentMissionPanelProps {
  subagentStatus: SubagentStatusSnapshot | null;
  verification: Priorytet0Verification | null;
  vesselBridge?: VesselBridgeStatus | null;
  onRefresh: () => void;
  onNavigateTab?: (tab: string) => void;
}

interface MissionLogEntry {
  id: string;
  timestamp: string;
  directive: string;
  route: string;
  provider: string;
  modelId: string;
  latencyMs: number;
  output: string;
  error?: string;
}

const MISSION_DIRECTIVES = [
  {
    id: 'sovereignty-audit',
    title: 'Weryfikacja suwerenności sejfu',
    desc: 'Sprawdź izolację subagenta od GitHub i dostępność prywatnego manifestu.',
    command: 'Sprawdź suwerenność subagenta Bastilla Mitek, lokalizację prywatnego sejfu i potwierdź brak wycieku do GitHub.',
  },
  {
    id: 'mcp-memory-status',
    title: 'Audyt pamięci i mostu MCP',
    desc: 'Odczytaj stan pamięci operacyjnej SQLite oraz gotowość narzędzi MCP.',
    command: 'Wylistuj kluczowe wpisy w trwałej pamięci SQLite i potwierdź status mostu narzędzi MCP.',
  },
  {
    id: 'dependency-audit',
    title: 'Audyt zależności i repozytorium',
    desc: 'Wykonaj autonomiczny przegląd bezpieczeństwa i weryfikację gałęzi głównej.',
    command: 'Sprawdź stan gałęzi 2809:main na GitHub i wykonaj audyt zależności pod kątem advisories OSV.',
  },
  {
    id: 'ars28-diagnostics',
    title: 'Diagnostyka ARS28 i antysfery 0D',
    desc: 'Zweryfikuj parametry relacyjne ARS28 i odczyt stabilności sfery.',
    command: 'Pokaż parametry Bastilli i podsumuj aktualny stan sfery 0D oraz silnika ARS28.',
  },
];

export function SubagentMissionPanel({
  subagentStatus,
  verification,
  vesselBridge,
  onRefresh,
  onNavigateTab,
}: SubagentMissionPanelProps) {
  const [dispatchMode, setDispatchMode] = useState<SubagentDispatchMode>(
    subagentStatus?.commandDispatch?.mode ?? 'auto_ship_first'
  );
  const [updatingMode, setUpdatingMode] = useState(false);
  const [customCommand, setCustomCommand] = useState('');
  const [executing, setExecuting] = useState(false);
  const [logs, setLogs] = useState<MissionLogEntry[]>([]);
  const [memoryFilter, setMemoryFilter] = useState('');
  const [newMemoryKey, setNewMemoryKey] = useState('');
  const [newMemoryValue, setNewMemoryValue] = useState('');
  const [savingMemory, setSavingMemory] = useState(false);
  const [activeTab, setActiveTab] = useState<'console' | 'memory' | 'architecture' | 'bzw'>('console');

  const profile = subagentStatus?.profile;
  const sovereignty = subagentStatus?.sovereignty;
  const dispatch = subagentStatus?.commandDispatch;

  async function handleSetDispatchMode(mode: SubagentDispatchMode) {
    if (updatingMode || mode === dispatchMode) return;
    setUpdatingMode(true);
    try {
      const res = await apiFetch('/api/subagent/dispatch/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode }),
      });
      if (res.ok) {
        setDispatchMode(mode);
        onRefresh();
      }
    } catch {
      // Ignoruj błąd sieciowy
    } finally {
      setUpdatingMode(false);
    }
  }

  async function handleExecuteDirective(commandText: string) {
    if (!commandText.trim() || executing) return;
    setExecuting(true);
    const started = Date.now();
    try {
      const res = await apiFetch('/api/subagent/dispatch/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: commandText }),
      });
      const data = await res.json();
      const latency = Date.now() - started;

      const newEntry: MissionLogEntry = {
        id: `mlog-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('pl-PL'),
        directive: commandText,
        route: data.route || dispatch?.activeRoute || 'DIRECT_AGENT',
        provider: data.reply?.provider || data.provider || 'Bastilla Mitek Runtime',
        modelId: data.reply?.modelId || data.modelId || subagentStatus?.actualModelId || profile?.primaryModel || 'openai/gpt-oss-20b',
        latencyMs: data.reply?.latencyMs || latency,
        output: data.reply?.content || data.reply || (data.ok ? 'Dyrektywa wykonana pomyślnie.' : 'Brak odpowiedzi.'),
        error: data.error,
      };

      setLogs((prev) => [newEntry, ...prev]);
      setCustomCommand('');
      onRefresh();
    } catch (err: unknown) {
      const newEntry: MissionLogEntry = {
        id: `mlog-${Date.now()}`,
        timestamp: new Date().toLocaleTimeString('pl-PL'),
        directive: commandText,
        route: 'ERROR',
        provider: 'Dyspozytor Subagenta',
        modelId: 'none',
        latencyMs: Date.now() - started,
        output: '',
        error: err instanceof Error ? err.message : 'Błąd wykonania dyrektywy misji.',
      };
      setLogs((prev) => [newEntry, ...prev]);
    } finally {
      setExecuting(false);
    }
  }

  async function handleAddMemory() {
    if (!newMemoryKey.trim() || !newMemoryValue.trim() || savingMemory) return;
    setSavingMemory(true);
    try {
      const command = `Zapisz w pamięci trwałej: ${newMemoryKey.trim()} = ${newMemoryValue.trim()}`;
      await handleExecuteDirective(command);
      setNewMemoryKey('');
      setNewMemoryValue('');
    } finally {
      setSavingMemory(false);
    }
  }

  const filteredMemory = (subagentStatus?.recentMemory ?? []).filter(
    (m) =>
      !memoryFilter ||
      m.key.toLowerCase().includes(memoryFilter.toLowerCase()) ||
      m.value.toLowerCase().includes(memoryFilter.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* 1. Mission Header Hero Block */}
      <div className="border border-slate-800 bg-[#0b1018] p-5 sm:p-6 relative overflow-hidden">
        {/* Subtle decorative background glow */}
        <div className="absolute top-0 right-0 w-96 h-96 bg-cyan-500/5 rounded-full blur-3xl pointer-events-none -mr-20 -mt-20" />

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 relative z-10">
          <div className="flex items-start gap-4">
            <div className="relative shrink-0">
              <img
                src="/src/assets/images/subagent_mission_insignia_1798771694988.jpg"
                alt="Insignia Subagenta Bastilla Mitek"
                referrerPolicy="no-referrer"
                className="w-16 h-16 sm:w-20 sm:h-20 object-cover border border-cyan-500/40 bg-slate-900 shadow-lg"
              />
              <span className="absolute -bottom-1 -right-1 flex h-4 w-4">
                <span className="relative inline-flex rounded-full h-4 w-4 bg-emerald-500 border-2 border-[#0b1018]" />
              </span>
            </div>

            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 font-mono">
                <span>SUBAGENT BASTILLA MITEK</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="text-cyan-400 font-semibold">{profile?.agentRole ?? 'PROJECT_LEAD'}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="text-slate-300">{profile?.project ?? 'SYSTEM_2810'}</span>
              </div>

              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white font-display">
                Centrum Dowodzenia Misją Autonomiczną
              </h1>

              <p className="text-xs sm:text-sm text-slate-300 max-w-3xl leading-relaxed">
                Suwerenny węzeł agentowy działający poza publicznym repozytorium GitHub. Zarządza pamięcią SQLite,
                kolejką zadań, mostem MCP i procedurami weryfikacji na statku{' '}
                <span className="text-cyan-300 font-mono">{profile?.targetHost ?? 'ebon_hawk_28'}</span>.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0 self-start lg:self-center">
            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-slate-700 bg-[#0f1624] text-slate-200 hover:border-cyan-500 hover:text-white transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Odśwież telemetrię</span>
            </button>

            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('chat')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 transition-colors cursor-pointer"
              >
                <span>Otwórz Czat z Agentem</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Status Strip inside Hero */}
        <div className="mt-5 pt-4 border-t border-slate-800/80 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono">
          <div>
            <div className="text-slate-500 text-[11px]">STATUS POŁĄCZENIA</div>
            <div className="text-emerald-400 font-semibold mt-0.5 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{subagentStatus?.connected ? 'AKTYWNY · POŁĄCZONY' : 'STANDBY'}</span>
            </div>
          </div>
          <div>
            <div className="text-slate-500 text-[11px]">TRYB SUWERENNOŚCI</div>
            <div className="text-cyan-300 font-semibold mt-0.5 truncate" title={sovereignty?.mode}>
              {sovereignty?.mode ?? 'STANDBY'}
            </div>
          </div>
          <div>
            <div className="text-slate-500 text-[11px]">PAMIĘĆ TRWAŁA (SQLITE)</div>
            <div className="text-slate-200 font-semibold mt-0.5 tabular-nums">
              {subagentStatus?.memoryCount ?? 0} wpisów · {subagentStatus?.tasksCount ?? 0} zadań
            </div>
          </div>
          <div>
            <div className="text-slate-500 text-[11px]">SILNIK WNIOSKOWANIA</div>
            <div className="text-slate-200 font-semibold mt-0.5 truncate" title={subagentStatus?.actualModelId || profile?.primaryModel}>
              {(subagentStatus?.actualModelId && subagentStatus.actualModelId !== 'none'
                ? subagentStatus.actualModelId
                : profile?.primaryModel) ?? 'openai/gpt-oss-20b'}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Dispatcher Routing Controller & Active Policy */}
      <div className="border border-slate-800 bg-[#0b1018] p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Cpu className="w-4 h-4 text-cyan-400" />
              <span>Dyspozytor Wykonawczy i Polityka Routingowa</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Steruj routingiem poleceń pomiędzy suwerennym węzłem statku ebon_hawk_28 a lokalnym środowiskiem AI Studio.
            </p>
          </div>

          {/* Segmented Control for Mode */}
          <div className="inline-flex p-1 bg-[#06090f] border border-slate-800 self-start sm:self-auto shrink-0">
            <button
              type="button"
              disabled={updatingMode}
              onClick={() => handleSetDispatchMode('auto_ship_first')}
              className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                dispatchMode === 'auto_ship_first'
                  ? 'bg-cyan-600 text-slate-950 font-semibold shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Statek domyślnie (auto)
            </button>
            <button
              type="button"
              disabled={updatingMode}
              onClick={() => handleSetDispatchMode('ship_strict')}
              className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                dispatchMode === 'ship_strict'
                  ? 'bg-cyan-600 text-slate-950 font-semibold shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Tylko statek (strict)
            </button>
            <button
              type="button"
              disabled={updatingMode}
              onClick={() => handleSetDispatchMode('local_only')}
              className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                dispatchMode === 'local_only'
                  ? 'bg-cyan-600 text-slate-950 font-semibold shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Lokalna piaskownica
            </button>
          </div>
        </div>

        {/* Live Channel Matrix */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4 text-xs font-mono">
          <div className="p-3 bg-[#0f1624] border border-slate-800/80">
            <div className="text-slate-400 flex items-center justify-between">
              <span>Kanał 1 · Direct Agent</span>
              <span className={dispatch?.channels.directAgentConfigured ? 'text-emerald-400' : 'text-slate-500'}>
                {dispatch?.channels.directAgentConfigured ? 'GOTOWY' : 'NIEAKTYWNY'}
              </span>
            </div>
            <div className="text-slate-200 mt-1 truncate" title={dispatch?.channels.directAgentEndpoint ?? 'Brak'}>
              {dispatch?.channels.directAgentEndpoint ?? 'Brak skonfigurowanego adresu URL'}
            </div>
            <div className="text-slate-500 text-[11px] mt-1">Bezpośrednie API agenta ebon_hawk_28</div>
          </div>

          <div className="p-3 bg-[#0f1624] border border-slate-800/80">
            <div className="text-slate-400 flex items-center justify-between">
              <span>Kanał 2 · Tunel Hybrydowy SSH→MCP</span>
              <span className={vesselBridge?.allOperational ? 'text-emerald-400' : 'text-amber-400'}>
                {vesselBridge?.allOperational ? 'SPRAWNY' : 'STANDBY'}
              </span>
            </div>
            <div className="text-slate-200 mt-1">
              Port zdalny: <span className="tabular-nums font-semibold">{vesselBridge?.ssh?.port ?? 22}</span> · Tryb:{' '}
              {vesselBridge?.preferredMode ?? 'hybrid'}
            </div>
            <div className="text-slate-500 text-[11px] mt-1">Szyfrowany tunel SSH i protokół MCP 2025-06-18</div>
          </div>

          <div className="p-3 bg-[#0f1624] border border-slate-800/80">
            <div className="text-slate-400 flex items-center justify-between">
              <span>Kanał 3 · Ostatni Routing</span>
              <span className="text-cyan-300 font-semibold tabular-nums">
                {dispatch?.lastLatencyMs ? `${dispatch.lastLatencyMs} ms` : '—'}
              </span>
            </div>
            <div className="text-slate-200 mt-1 truncate" title={dispatch?.activeRoute}>
              {dispatch?.activeRoute ?? 'LOCAL_SANDBOX_FALLBACK'}
            </div>
            <div className="text-slate-500 text-[11px] mt-1">
              {dispatch?.lastDispatchedAt ? `Zgłoszono: ${new Date(dispatch.lastDispatchedAt).toLocaleTimeString('pl-PL')}` : 'Oczekiwanie na dyspozycję'}
            </div>
          </div>
        </div>
      </div>

      {/* 3. Navigation Tabs within Mission Control */}
      <div className="flex items-center gap-2 border-b border-slate-800 overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab('console')}
          className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
            activeTab === 'console'
              ? 'border-cyan-400 text-cyan-400'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          <div className="flex items-center gap-1.5">
            <Terminal className="w-3.5 h-3.5" />
            <span>Konsola Dyrektyw i Dziennik Misji</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('memory')}
          className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
            activeTab === 'memory'
              ? 'border-cyan-400 text-cyan-400'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          <div className="flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5" />
            <span>Pamięć Trwała SQLite ({subagentStatus?.memoryCount ?? 0})</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('architecture')}
          className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
            activeTab === 'architecture'
              ? 'border-cyan-400 text-cyan-400'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Suwerenność i Izolacja Sejfu</span>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('bzw')}
          className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'bzw'
              ? 'border-cyan-400 text-cyan-400'
              : 'border-transparent text-slate-400 hover:text-white'
          }`}
        >
          <div className="flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5" />
            <span>Silnik Bez Wag (BZW-AI)</span>
          </div>
        </button>
      </div>

      {/* TAB 1: Mission Directives & Execution Log */}
      {activeTab === 'console' && (
        <div className="space-y-6">
          {/* Quick Mission Directives Cards */}
          <div>
            <h3 className="text-xs font-semibold text-slate-400 font-mono uppercase tracking-wider mb-3">
              Standardowe Dyrektywy Operacyjne Misji
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {MISSION_DIRECTIVES.map((directive) => (
                <div
                  key={directive.id}
                  className="p-4 bg-[#0b1018] border border-slate-800 hover:border-cyan-500/60 transition-colors flex flex-col justify-between"
                >
                  <div>
                    <h4 className="text-sm font-semibold text-white">{directive.title}</h4>
                    <p className="text-xs text-slate-400 mt-1 leading-relaxed">{directive.desc}</p>
                  </div>
                  <button
                    type="button"
                    disabled={executing}
                    onClick={() => handleExecuteDirective(directive.command)}
                    className="mt-3 w-full py-1.5 px-3 text-xs font-medium border border-cyan-800/80 bg-cyan-950/20 text-cyan-300 hover:bg-cyan-900/40 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Wykonaj dyrektywę
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Custom Command Input */}
          <div className="p-4 bg-[#0b1018] border border-slate-800">
            <h3 className="text-xs font-semibold text-slate-400 font-mono uppercase tracking-wider mb-2">
              Własna Dyrektywa dla Subagenta
            </h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleExecuteDirective(customCommand);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={customCommand}
                onChange={(e) => setCustomCommand(e.target.value)}
                placeholder="Wpisz dyrektywę misji (np. 'Zbadaj strukturę projektu i sporządź raport operacyjny')..."
                className="flex-1 bg-[#06090f] border border-slate-700 px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 font-mono"
              />
              <button
                type="submit"
                disabled={executing || !customCommand.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-cyan-600 hover:bg-cyan-500 text-slate-950 disabled:opacity-50 transition-colors cursor-pointer shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{executing ? 'Wykonywanie...' : 'Wyślij dyrektywę'}</span>
              </button>
            </form>
          </div>

          {/* Execution Log */}
          <div className="p-4 bg-[#0b1018] border border-slate-800">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h3 className="text-xs font-semibold text-slate-400 font-mono uppercase tracking-wider flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-cyan-400" />
                <span>Dziennik Wykonania Dyrektyw Misji ({logs.length})</span>
              </h3>
              {logs.length > 0 && (
                <button
                  type="button"
                  onClick={() => setLogs([])}
                  className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer font-mono"
                >
                  Wyczyść dziennik
                </button>
              )}
            </div>

            {logs.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 font-mono">
                Brak zarejestrowanych dyrektyw w tej sesji. Wybierz jedną z predefiniowanych dyrektyw powyżej lub wpisz polecenie.
              </div>
            ) : (
              <div className="space-y-4 mt-4">
                {logs.map((log) => (
                  <div key={log.id} className="p-3 bg-[#06090f] border border-slate-800 font-mono text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400 text-[11px] pb-1.5 border-b border-slate-800/60">
                      <div className="flex items-center gap-2">
                        <span className="text-cyan-400 font-semibold">{log.timestamp}</span>
                        <span>·</span>
                        <span className="text-slate-300">Routing: {log.route}</span>
                        <span>·</span>
                        <span>Silnik: {log.modelId}</span>
                      </div>
                      <div className="text-emerald-400 tabular-nums">{log.latencyMs} ms</div>
                    </div>

                    <div className="text-slate-300">
                      <span className="text-slate-500 font-semibold">DYREKTYWA:</span> {log.directive}
                    </div>

                    {log.error ? (
                      <div className="text-rose-400 bg-rose-950/20 p-2 border border-rose-900/60">
                        Błąd wykonania: {log.error}
                      </div>
                    ) : (
                      <div className="text-slate-200 bg-[#080d16] p-2.5 border border-slate-800/80 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
                        {log.output}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SQLite Memory & Task Queue */}
      {activeTab === 'memory' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Persistent Memory Browser */}
          <div className="p-5 bg-[#0b1018] border border-slate-800 flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Database className="w-4 h-4 text-cyan-400" />
                  <span>Trwała Pamięć Operacyjna (SQLite)</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Klucze i wartości przechowywane lokalnie w pliku bazy danych na hoście.
                </p>
              </div>
              <span className="text-xs font-mono text-cyan-400 shrink-0 font-semibold tabular-nums">
                {subagentStatus?.memoryCount ?? 0} wpisów
              </span>
            </div>

            {/* Filter Search */}
            <div className="relative my-3">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={memoryFilter}
                onChange={(e) => setMemoryFilter(e.target.value)}
                placeholder="Filtruj pamięć według klucza lub wartości..."
                className="w-full bg-[#06090f] border border-slate-700 pl-8 pr-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 font-mono"
              />
            </div>

            {/* Memory List */}
            <div className="flex-1 max-h-80 overflow-y-auto border border-slate-800 bg-[#06090f] divide-y divide-slate-800/80">
              {filteredMemory.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500 font-mono">
                  Brak pasujących wpisów w pamięci SQLite.
                </div>
              ) : (
                filteredMemory.map((m) => (
                  <div key={m.key} className="p-2.5 font-mono text-xs hover:bg-slate-900/50">
                    <div className="text-cyan-300 font-semibold">{m.key}</div>
                    <div className="text-slate-300 mt-0.5 break-all text-[11px]">{m.value}</div>
                    {m.updatedAt && (
                      <div className="text-slate-500 text-[10px] mt-1">
                        Zaktualizowano: {new Date(m.updatedAt).toLocaleString('pl-PL')}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>

            {/* Add Memory Form */}
            <div className="mt-4 pt-3 border-t border-slate-800">
              <h4 className="text-xs font-semibold text-slate-300 font-mono mb-2">
                Dodaj wpis do pamięci operacyjnej
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-2 font-mono text-xs">
                <input
                  type="text"
                  value={newMemoryKey}
                  onChange={(e) => setNewMemoryKey(e.target.value)}
                  placeholder="Klucz (np. mission_target)"
                  className="bg-[#06090f] border border-slate-700 px-2.5 py-1.5 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                />
                <input
                  type="text"
                  value={newMemoryValue}
                  onChange={(e) => setNewMemoryValue(e.target.value)}
                  placeholder="Wartość"
                  className="bg-[#06090f] border border-slate-700 px-2.5 py-1.5 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </div>
              <button
                type="button"
                disabled={savingMemory || !newMemoryKey.trim() || !newMemoryValue.trim()}
                onClick={handleAddMemory}
                className="w-full py-1.5 text-xs font-semibold border border-cyan-800 bg-cyan-950/30 text-cyan-200 hover:bg-cyan-900/50 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
              >
                {savingMemory ? 'Zapisywanie...' : 'Zapisz w pamięci trwałej SQLite'}
              </button>
            </div>
          </div>

          {/* Task Queue Browser */}
          <div className="p-5 bg-[#0b1018] border border-slate-800 flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <ListTodo className="w-4 h-4 text-cyan-400" />
                  <span>Kolejka Zadań Tła (task_queue)</span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Autonomiczne zadania tła i procedury wykonane przez subagenta.
                </p>
              </div>
              <span className="text-xs font-mono text-cyan-400 shrink-0 font-semibold tabular-nums">
                {subagentStatus?.tasksCount ?? 0} zadań
              </span>
            </div>

            <div className="flex-1 mt-3 max-h-96 overflow-y-auto border border-slate-800 bg-[#06090f] divide-y divide-slate-800/80">
              {(subagentStatus?.recentTasks ?? []).length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 font-mono">
                  Brak wykonanych zadań w kolejce. Dyrektywy uruchamiane przez konsolę misji rejestrują się automatycznie.
                </div>
              ) : (
                (subagentStatus?.recentTasks ?? []).map((t) => (
                  <div key={t.id} className="p-3 font-mono text-xs hover:bg-slate-900/50">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">{t.name}</span>
                      <span
                        className={`text-[11px] font-semibold px-1.5 py-0.5 ${
                          t.status === 'completed'
                            ? 'text-emerald-400 bg-emerald-950/40 border border-emerald-900/60'
                            : 'text-amber-400 bg-amber-950/40 border border-amber-900/60'
                        }`}
                      >
                        {t.status.toUpperCase()}
                      </span>
                    </div>
                    <div className="text-slate-400 mt-1 text-[11px]">Polecenie: {t.command}</div>
                    <div className="text-slate-500 text-[10px] mt-1 flex items-center justify-between">
                      <span>ID: {t.id}</span>
                      {t.createdAt && <span>{new Date(t.createdAt).toLocaleString('pl-PL')}</span>}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Sovereignty Architecture & Private Vault */}
      {activeTab === 'architecture' && (
        <div className="space-y-6">
          {/* Banner with generated visual asset */}
          <div className="border border-slate-800 bg-[#0b1018] relative overflow-hidden">
            <img
              src="/src/assets/images/subagent_orbital_datacore_1798771695460.jpg"
              alt="Architektura suwerennego sejfu subagenta"
              referrerPolicy="no-referrer"
              className="w-full h-48 sm:h-64 object-cover opacity-60"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0b1018] via-[#0b1018]/60 to-transparent p-6 flex flex-col justify-end">
              <div className="flex items-center gap-2 text-xs font-mono text-cyan-400 font-semibold mb-1">
                <Shield className="w-4 h-4" />
                <span>ARCHITEKTURA IZOLACJI I SUWERENNOŚCI</span>
              </div>
              <h3 className="text-xl sm:text-2xl font-bold text-white font-display">
                Prywatny Sejf Danych poza GitHub
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 max-w-2xl mt-1 leading-relaxed">
                Subagent Bastilla Mitek posiada odrębną tożsamość, autonomiczne manifesty i pamięć operacyjną,
                które są programowo wykluczone z mechanizmu synchronizacji GitHub Auto-Sync.
              </p>
            </div>
          </div>

          {/* Detailed Verification Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 bg-[#0b1018] border border-slate-800 space-y-3">
              <h4 className="text-sm font-semibold text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Gwarancje Suwerenności</span>
              </h4>

              <div className="space-y-2 text-xs font-mono">
                <div className="flex items-center justify-between p-2 bg-[#06090f] border border-slate-800">
                  <span className="text-slate-400">Wykluczenie z Git/GitHub:</span>
                  <span className="text-emerald-400 font-semibold">
                    {sovereignty?.githubSyncExcluded ? 'AKTYWNE · 100% IZOLACJA' : 'NIE'}
                  </span>
                </div>
                <div className="flex items-center justify-between p-2 bg-[#06090f] border border-slate-800">
                  <span className="text-slate-400">Usunięty z publicznego repo:</span>
                  <span className="text-emerald-400 font-semibold">
                    {sovereignty?.removedFromGitRepo ? 'TAK (POZA GITHUB)' : 'WYMAGA AUDYTU'}
                  </span>
                </div>
                <div className="flex items-center justify-between p-2 bg-[#06090f] border border-slate-800">
                  <span className="text-slate-400">Lokalizacja sejfu (sejf prywatny):</span>
                  <span className="text-slate-200 truncate max-w-[200px]" title={sovereignty?.vaultPath}>
                    {sovereignty?.vaultPath ?? '/opt/ebon_hawk_28/private/bastilla_mitek'}
                  </span>
                </div>
                <div className="flex items-center justify-between p-2 bg-[#06090f] border border-slate-800">
                  <span className="text-slate-400">Stan obecności sejfu:</span>
                  <span className={sovereignty?.vaultPresent ? 'text-emerald-400 font-semibold' : 'text-amber-400'}>
                    {sovereignty?.vaultPresent ? 'OBECNY LOKALNIE' : 'SEJF NA STATKU'}
                  </span>
                </div>
              </div>
            </div>

            <div className="p-5 bg-[#0b1018] border border-slate-800 space-y-3">
              <h4 className="text-sm font-semibold text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-cyan-400" />
                <span>Katalog Narzędzi MCP Agenta ({subagentStatus?.toolsCount ?? 0})</span>
              </h4>
              <p className="text-xs text-slate-400 leading-relaxed">
                Narzędzia dostępne dla subagenta do autonomicznego wykonywania zadań w ramach protokołu MCP:
              </p>

              <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto p-2 bg-[#06090f] border border-slate-800 text-[11px] font-mono">
                {(subagentStatus?.tools ?? []).map((t) => (
                  <span key={t} className="px-2 py-0.5 bg-slate-800/80 text-cyan-300 border border-slate-700">
                    {t}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Zero-Weight AI Lab */}
      {activeTab === 'bzw' && <ZeroWeightAiLab />}
    </div>
  );
}
