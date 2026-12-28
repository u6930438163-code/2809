import React, { useState } from 'react';
import { Bot, CheckCircle2, Cpu, FileText, Play, RefreshCw, ShieldAlert, ShieldCheck, Square, Terminal } from 'lucide-react';
import {
  formatTime,
  type Alex1ControlPayload,
  type Alex1HyperspaceState,
  type CommandExecutionMode,
  type DebianAutopilotPolicies,
  type DebianOsState,
  type RootCommandReport,
} from '../types';

export interface DebianControlPayload {
  action:
    | 'toggle_autopilot'
    | 'set_autopilot_policy'
    | 'set_cycle_interval'
    | 'run_autopilot_cycle'
    | 'service_action'
    | 'apt_upgrade'
    | 'run_shell';
  enabled?: boolean;
  policyKey?: keyof DebianAutopilotPolicies;
  policyValue?: boolean;
  cycleIntervalSec?: number;
  unit?: string;
  serviceCommand?: 'start' | 'stop' | 'restart';
  shellCommand?: string;
  commandMode?: CommandExecutionMode;
}

interface DebianOsPanelProps {
  debianOs?: DebianOsState;
  alex1State?: Alex1HyperspaceState;
  isConnected: boolean;
  busy: boolean;
  onDebianControl: (payload: DebianControlPayload) => Promise<void>;
  onAlex1Control?: (payload: Alex1ControlPayload) => Promise<void>;
}

const SHELL_PRESETS = [
  'bastilla status',
  '/root audyt aead + gpu --verify',
  '/root skanuj orbite i tarcze',
  'ls -la /root',
  'cat /root/README_2809.md',
  'hostnamectl',
  'uname -a',
  'dpkg -l',
  'systemctl status',
  'nvidia-smi',
  'free -h',
  'aa-status',
  'nft list ruleset',
  'bastilla autopilot',
] as const;

const POLICY_ITEMS: Array<{ key: keyof DebianAutopilotPolicies; label: string }> = [
  { key: 'autoHealServices', label: 'Auto-Naprawa systemd' },
  { key: 'autoOptimizeResources', label: 'Auto-Optymalizacja VM/GPU' },
  { key: 'autoCryptoAudit', label: 'Auto-Audyt AEAD' },
  { key: 'autoSecurityUpdates', label: 'Auto-Łatki APT / Tarcza' },
];

const INTERVAL_OPTIONS = [15, 30, 60] as const;

export const DebianOsPanel: React.FC<DebianOsPanelProps> = ({
  debianOs,
  alex1State,
  isConnected,
  busy,
  onDebianControl,
  onAlex1Control,
}) => {
  const [feedback, setFeedback] = useState('');
  const [errorFeedback, setErrorFeedback] = useState('');
  const [commandInput, setCommandInput] = useState('');
  const [aiMode, setAiMode] = useState(false);
  const [historyCursor, setHistoryCursor] = useState<number>(-1);
  const [inspectedReportId, setInspectedReportId] = useState<string | null>(null);

  const trigger = async (payload: DebianControlPayload, msg: string) => {
    setFeedback('');
    setErrorFeedback('');
    try {
      await onDebianControl(payload);
      if (payload.action === 'run_shell') {
        setInspectedReportId(null);
      }
      setFeedback(msg);
    } catch (err) {
      setErrorFeedback(
        err instanceof Error ? err.message : 'Błąd wykonania polecenia w konsoli /root.'
      );
    }
  };

  const runTypedCommand = async (raw: string) => {
    const cmd = raw.trim();
    if (!cmd || !isConnected || busy) return;
    setCommandInput('');
    setHistoryCursor(-1);
    setInspectedReportId(null);
    await trigger(
      {
        action: 'run_shell',
        shellCommand: cmd,
        ...(aiMode ? { commandMode: 'gpt_oss_20b' } : {}),
      },
      aiMode ? `Przetworzono przez GPT-OSS 20B w /root: ${cmd}` : `Przetworzono w /root: ${cmd}`
    );
  };

  const handleConsoleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const hist = debianOs?.rootHistory ?? [];
    if (hist.length === 0) return;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const nextIdx = Math.min(hist.length - 1, historyCursor + 1);
      setHistoryCursor(nextIdx);
      setCommandInput(hist[nextIdx]?.command || '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = historyCursor - 1;
      if (nextIdx < 0) {
        setHistoryCursor(-1);
        setCommandInput('');
      } else {
        setHistoryCursor(nextIdx);
        setCommandInput(hist[nextIdx]?.command || '');
      }
    }
  };

  const services = debianOs?.services ?? [];
  const activeCount = services.filter((s) => s.status === 'active').length;
  const autopilotEnabled = debianOs?.autopilot.enabled ?? true;
  const policies = debianOs?.autopilot.policies ?? {
    autoHealServices: true,
    autoOptimizeResources: true,
    autoCryptoAudit: true,
    autoSecurityUpdates: true,
  };

  return (
    <section className="border border-cyan-900/70 bg-[#0d1118] p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Bot className="w-5 h-5 text-cyan-400 shrink-0" />
            <h2 className="font-display text-base sm:text-lg font-semibold text-slate-100">
              {debianOs?.distroName || 'Debian GNU/Linux 13 (Trixie) · Alex_1 Binary Hyperspace OS'}
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            Host{' '}
            <span className="font-mono text-cyan-300">{debianOs?.hostname || 'alex1-debian13'}</span> · Jądro{' '}
            <span className="font-mono text-slate-200">{debianOs?.kernelVersion || '6.12.22-alex1-rt-amd64'}</span>{' '}
            · Klient Debian 13 połączony ze statkiem <span className="font-mono text-emerald-300">Alex_1</span> (
            <code className="font-mono text-cyan-300">alex1-hyperspace-bridge.service</code>,{' '}
            <code className="font-mono text-cyan-300">alex1-debian13-clientd.service</code>)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
          <span
            className={`px-2.5 py-1 border font-semibold ${
              autopilotEnabled
                ? 'border-emerald-600/80 bg-emerald-950/60 text-emerald-300'
                : 'border-amber-700/80 bg-amber-950/50 text-amber-300'
            }`}
          >
            ● AUTOPILOT SI: {autopilotEnabled ? 'AKTYWNY' : 'PAUZA'} · Cykl #{debianOs?.autopilot.cyclesCompleted ?? 1}
          </span>
          <span className="px-2.5 py-1 border border-slate-700 bg-[#07090e] text-cyan-300">
            Debian {debianOs?.releaseVersion || '13.0'} · Trixie
          </span>
        </div>
      </div>

      {/* Debian 13 Client <-> Alex_1 Bridge Bar */}
      {alex1State && (
        <div className="border border-cyan-800/70 bg-[#070c14] p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs font-mono">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2 py-0.5 border font-semibold ${
                  alex1State.clientSession.connected
                    ? 'border-emerald-600/80 bg-emerald-950/60 text-emerald-300'
                    : 'border-amber-700/80 bg-amber-950/50 text-amber-300'
                }`}
              >
                {alex1State.clientSession.connected ? '● KLIENT DEBIAN 13 ↔ ALEX_1 POŁĄCZONY' : '○ KLIENT DEBIAN 13 ROZŁĄCZONY'}
              </span>
              <span className="text-cyan-300">
                Sektor: {alex1State.currentSector.id} ({alex1State.currentSector.address64Hex})
              </span>
              <span className="text-slate-400">
                HB #{alex1State.clientSession.heartbeatSeq} · {alex1State.clientSession.protocol}
              </span>
            </div>
            <div className="text-[11px] text-slate-400">
              Usługi zsynchronizowane z Alex_1: <span className="text-emerald-300">{alex1State.clientSession.activeUnitsCount}/{alex1State.clientSession.syncedUnitsCount}</span> · Parzystość bramy Hamming(7,4):{' '}
              <span className={alex1State.gateVerification.parityVerified ? 'text-emerald-300' : 'text-rose-400'}>
                {alex1State.gateVerification.parityVerified ? `OK (syndrom=${alex1State.gateVerification.hammingSyndrome})` : 'BŁĄD'}
              </span>
            </div>
          </div>

          {onAlex1Control && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() =>
                  void onAlex1Control({
                    action: alex1State.clientSession.connected ? 'disconnect_client' : 'connect_client',
                  })
                }
                className={`px-3 py-1.5 text-[11px] font-semibold border cursor-pointer disabled:opacity-40 ${
                  alex1State.clientSession.connected
                    ? 'border-slate-700 bg-[#0b1018] text-slate-200 hover:border-rose-500 hover:text-rose-300'
                    : 'border-emerald-500 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                }`}
              >
                {alex1State.clientSession.connected ? 'Rozłącz klienta z Alex_1' : 'Połącz klienta z Alex_1'}
              </button>
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() => void onAlex1Control({ action: 'sync_debian13' })}
                className="px-3 py-1.5 text-[11px] font-semibold border border-cyan-700 text-cyan-200 hover:border-cyan-400 cursor-pointer disabled:opacity-40"
              >
                Synchronizuj Debian 13
              </button>
            </div>
          )}
        </div>
      )}

      {/* 4 KPI cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
        <div className="border border-slate-800 bg-[#07090e] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-slate-400">
            <span>System i Jądro</span>
            <span className="text-cyan-400">TRIXIE</span>
          </div>
          <div className="text-sm font-semibold text-slate-100">Debian 13.0 Trixie</div>
          <div className="text-[11px] text-slate-400">
            {debianOs?.initSystem || 'systemd 257'} · {debianOs?.architecture || 'x86_64'}
          </div>
          <div className="text-[11px] text-emerald-300 truncate" title={debianOs?.rootfsEncryption}>
            RootFS: LUKS2 + Dual-AEAD 512-bit
          </div>
        </div>

        <div className="border border-slate-800 bg-[#07090e] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-slate-400">
            <span>Autonomiczne działanie</span>
            <span className={autopilotEnabled ? 'text-emerald-400 font-semibold' : 'text-amber-400'}>
              {autopilotEnabled ? `co ${debianOs?.autopilot.cycleIntervalSec ?? 30}s` : 'PAUZA'}
            </span>
          </div>
          <div className="text-lg font-semibold text-slate-100">
            Cykl #{debianOs?.autopilot.cyclesCompleted ?? 1}
          </div>
          <div className="text-[11px] text-slate-400">
            Auto-napraw usług: <span className="text-emerald-300">{debianOs?.autopilot.autoHealedCount ?? 0}</span> · Ostatni:{' '}
            {formatTime(debianOs?.autopilot.lastCycleAt)}
          </div>
        </div>

        <div className="border border-slate-800 bg-[#07090e] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-slate-400">
            <span>Usługi systemd</span>
            <span className={activeCount === services.length ? 'text-emerald-400' : 'text-amber-400'}>
              {activeCount === services.length ? 'OPTIMAL' : 'DEGRADED'}
            </span>
          </div>
          <div className="text-lg font-semibold text-slate-100">
            {activeCount} / {services.length || 13}{' '}
            <span className="text-xs text-slate-400 font-normal">active</span>
          </div>
          <div className="text-[11px] text-slate-400">
            Integracja SI: <span className="text-cyan-300">NATIVE_KERNEL_AND_SYSTEMD</span>
          </div>
        </div>

        <div className="border border-slate-800 bg-[#07090e] p-4 space-y-1.5">
          <div className="flex items-center justify-between text-slate-400">
            <span>Hardening i APT</span>
            <span className="text-emerald-400 font-semibold">
              {debianOs?.securityStack.kernelHardeningScorePct ?? 100}%
            </span>
          </div>
          <div className="text-lg font-semibold text-slate-100">
            {debianOs?.pendingSecurityUpdates ?? 0}{' '}
            <span className="text-xs text-emerald-300 font-normal">zaległych CVE</span>
          </div>
          <div className="text-[11px] text-slate-400">
            AppArmor Enforce ({debianOs?.securityStack.apparmorProfilesLoaded ?? 29}) · {debianOs?.installedPackagesCount ?? 442} pak.
          </div>
        </div>
      </div>

      {/* Autopilot SI Controls */}
      <div className="border border-emerald-800/70 bg-[#070b11] p-4 space-y-3 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <Cpu className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Autonomiczne Działanie Bastilla_OS w Debianie 13 (Trixie) · Alex_1</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 font-mono text-[11px]">
              <span className="text-slate-400 mr-1">Interwał:</span>
              {INTERVAL_OPTIONS.map((sec) => {
                const active = (debianOs?.autopilot.cycleIntervalSec ?? 30) === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    disabled={!isConnected || busy}
                    onClick={() =>
                      void trigger(
                        { action: 'set_cycle_interval', cycleIntervalSec: sec },
                        `Ustawiono interwał autonomicznej pętli SI w Debianie 13 na ${sec}s.`
                      )
                    }
                    className={`px-2 py-1 border cursor-pointer disabled:opacity-40 ${
                      active
                        ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200 font-semibold'
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {sec}s
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={!isConnected || busy}
              onClick={() =>
                void trigger(
                  { action: 'toggle_autopilot', enabled: !autopilotEnabled },
                  autopilotEnabled
                    ? 'Wstrzymano automatyczną pętlę SI w Debianie 13.'
                    : 'Włączono automatyczne działanie Bastilla_OS w Debianie 13.'
                )
              }
              className={`px-3 py-1 font-mono text-[11px] font-semibold border cursor-pointer disabled:opacity-40 ${
                autopilotEnabled
                  ? 'border-emerald-500 bg-emerald-500/20 text-emerald-200'
                  : 'border-slate-700 bg-slate-900 text-slate-400'
              }`}
            >
              Autopilot SI: {autopilotEnabled ? 'WŁĄCZONY' : 'WYŁĄCZONY'}
            </button>
          </div>
        </div>

        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {POLICY_ITEMS.map((item) => {
              const on = policies[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  disabled={!isConnected || busy}
                  onClick={() =>
                    void trigger(
                      { action: 'set_autopilot_policy', policyKey: item.key, policyValue: !on },
                      `Polityka „${item.label}”: ${on ? 'WYŁĄCZONA' : 'AKTYWNA'}.`
                    )
                  }
                  className={`px-2.5 py-1.5 font-mono text-[11px] border cursor-pointer disabled:opacity-40 transition-colors ${
                    on
                      ? 'border-cyan-600/80 bg-cyan-950/50 text-cyan-200'
                      : 'border-slate-800 bg-slate-900 text-slate-500 hover:text-slate-300'
                  }`}
                >
                  {on ? '✓ ' : '○ '}
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!isConnected || busy}
              onClick={() =>
                void trigger(
                  { action: 'run_autopilot_cycle' },
                  'Wykonano natychmiastowy cykl autonomiczny Bastilla_OS w Debianie 13 (Alex_1).'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Wykonaj cykl autonomiczny teraz</span>
            </button>
            <button
              type="button"
              disabled={!isConnected || busy}
              onClick={() =>
                void trigger(
                  { action: 'apt_upgrade' },
                  'Wykonano apt upgrade (trixie-security) — 0 zaległych podatności CVE.'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium border border-cyan-700 text-cyan-200 hover:border-cyan-400 disabled:opacity-40 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Aktualizuj pakiety (apt upgrade)</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2-column Systemd Services + Interactive /root Subagent Console */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 text-xs">
        {/* Left: Systemd Units */}
        <div className="xl:col-span-6 border border-slate-800 bg-[#07090e] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold text-slate-200">
              Usługi <code className="text-cyan-300 font-mono">systemd</code> zintegrowane z Bastilla_OS
            </h3>
            <span className="text-[11px] font-mono text-slate-400">
              Auto-Heal ON
            </span>
          </div>

          <div className="overflow-x-auto border border-slate-800/90">
            <table className="w-full text-left text-[11px] font-mono tabular-nums">
              <thead className="bg-[#0b1018] text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="px-2.5 py-2 font-medium">Jednostka</th>
                  <th className="px-2.5 py-2 font-medium">Stan</th>
                  <th className="px-2.5 py-2 font-medium">PID / RAM</th>
                  <th className="px-2.5 py-2 font-medium text-right">Sterowanie</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {services.map((svc) => {
                  const isActive = svc.status === 'active';
                  return (
                    <tr key={svc.unit} className="hover:bg-slate-900/40">
                      <td className="px-2.5 py-2">
                        <div className="text-slate-100 font-medium">{svc.unit}</div>
                        <div className="text-[10px] text-slate-500 font-sans">{svc.description}</div>
                      </td>
                      <td className="px-2.5 py-2 whitespace-nowrap">
                        <span
                          className={
                            isActive ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'
                          }
                        >
                          {isActive ? '● active' : '○ stopped'}
                        </span>
                      </td>
                      <td className="px-2.5 py-2 text-slate-300 whitespace-nowrap">
                        {svc.pid} · {svc.memoryMb} MB
                      </td>
                      <td className="px-2.5 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={!isConnected || busy}
                            onClick={() =>
                              void trigger(
                                {
                                  action: 'service_action',
                                  unit: svc.unit,
                                  serviceCommand: isActive ? 'stop' : 'start',
                                },
                                isActive
                                  ? `Zatrzymano ${svc.unit} (Autopilot SI może ją automatycznie przywrócić).`
                                  : `Uruchomiono ${svc.unit}.`
                              )
                            }
                            aria-label={isActive ? `Zatrzymaj ${svc.unit}` : `Uruchom ${svc.unit}`}
                            className="px-2 py-1 border border-slate-700 bg-[#0b1018] text-slate-300 hover:border-cyan-500 hover:text-white disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
                          >
                            {isActive ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                            <span>{isActive ? 'Stop' : 'Start'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={!isConnected || busy}
                            onClick={() =>
                              void trigger(
                                { action: 'service_action', unit: svc.unit, serviceCommand: 'restart' },
                                `Zrestartowano usługę ${svc.unit}.`
                              )
                            }
                            aria-label={`Restartuj ${svc.unit}`}
                            className="px-2 py-1 border border-slate-700 bg-[#0b1018] text-cyan-300 hover:border-cyan-400 disabled:opacity-40 cursor-pointer"
                          >
                            Restart
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Interactive /root Bastilla_OS Console & Action Report */}
        <div className="xl:col-span-6 border border-cyan-900/60 bg-[#07090e] p-4 flex flex-col space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-slate-100">
              <Terminal className="w-4 h-4 text-cyan-400 shrink-0" />
              <span className="font-mono text-xs">
                root@{debianOs?.hostname || 'alex1-debian13'}:{debianOs?.cwd || '/root'}#
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
              <button
                type="button"
                aria-pressed={aiMode}
                disabled={!isConnected || busy}
                onClick={() => setAiMode((v) => !v)}
                className={`px-2 py-0.5 border cursor-pointer disabled:opacity-40 transition-colors ${
                  aiMode
                    ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200 font-semibold'
                    : 'border-slate-700 bg-[#0b1018] text-slate-300 hover:border-cyan-600'
                }`}
              >
                {aiMode ? 'Tryb GPT-OSS 20B: AKTYWNY' : 'Tryb GPT-OSS 20B'}
              </button>
              <span className="text-emerald-400">VPN E2E · /root Sandbox</span>
              <button
                type="button"
                disabled={!isConnected || busy}
                onClick={() => void runTypedCommand('clear')}
                className="px-2 py-0.5 border border-slate-800 bg-[#0b1018] text-slate-400 hover:text-slate-200 cursor-pointer disabled:opacity-40"
              >
                Wyczyść
              </button>
            </div>
          </div>

          {errorFeedback && (
            <div
              role="alert"
              className="border border-rose-800/80 bg-rose-950/35 px-3 py-2 text-xs font-mono text-rose-200 break-words"
            >
              {errorFeedback}
            </div>
          )}

          {/* Interactive Command Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runTypedCommand(commandInput);
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <label htmlFor="root-console-input" className="sr-only">
              Polecenie konsoli /root Bastilla_OS
            </label>
            <div className="flex-1 flex items-center border border-cyan-800/80 bg-[#04060a] px-2.5 py-1.5 focus-within:border-cyan-400">
              <span className="font-mono text-[11px] text-cyan-400 mr-2 shrink-0 select-none">
                {debianOs?.cwd || '/root'}#
              </span>
              <input
                id="root-console-input"
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                onKeyDown={handleConsoleKeyDown}
                disabled={!isConnected || busy}
                placeholder={
                  aiMode
                    ? 'Zadanie / polecenie dla GPT-OSS 20B (36 narzędzi AI Studio)…'
                    : 'Polecenie /root lub /ai <zadanie dla GPT-OSS 20B>…'
                }
                className="w-full bg-transparent font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none disabled:opacity-50"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <button
              type="submit"
              disabled={!isConnected || busy || !commandInput.trim()}
              className="px-3.5 py-1.5 bg-cyan-500 text-slate-950 font-mono text-xs font-semibold hover:bg-cyan-400 disabled:opacity-40 cursor-pointer shrink-0"
            >
              {aiMode ? 'Wykonaj SI' : 'Wykonaj'}
            </button>
          </form>

          {/* Quick Command Presets */}
          <div className="flex flex-wrap gap-1.5">
            {SHELL_PRESETS.map((cmd) => {
              const active = debianOs?.lastShellCommand === cmd;
              return (
                <button
                  key={cmd}
                  type="button"
                  disabled={!isConnected || busy}
                  onClick={() =>
                    void trigger({ action: 'run_shell', shellCommand: cmd }, `Przetworzono w /root: ${cmd}`)
                  }
                  className={`px-2 py-1 font-mono text-[11px] border cursor-pointer disabled:opacity-40 transition-colors ${
                    active
                      ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200 font-semibold'
                      : 'border-slate-800 bg-[#0b1018] text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {cmd}
                </button>
              );
            })}
          </div>

          {(() => {
            const historyList = debianOs?.rootHistory ?? [];
            const activeReport: RootCommandReport | null =
              (inspectedReportId
                ? historyList.find((r) => r.reportId === inspectedReportId)
                : null) ??
              debianOs?.lastRootReport ??
              null;

            return (
              <>
                {/* Terminal Output Window */}
                <div className="border border-slate-800/90 bg-[#04060a] p-3 font-mono text-[11px] leading-relaxed text-emerald-300 overflow-x-auto max-h-[210px] overflow-y-auto">
                  <div className="text-cyan-400 mb-1.5">
                    root@{debianOs?.hostname || 'alex1-debian13'}:{activeReport?.cwd || debianOs?.cwd || '/root'}#{' '}
                    {activeReport?.command || debianOs?.lastShellCommand || 'bastilla status'}
                  </div>
                  <pre className="whitespace-pre-wrap break-words text-slate-200">
                    {activeReport?.stdout || debianOs?.lastShellOutput || 'Oczekiwanie na strumień konsoli Debian 13…'}
                  </pre>
                </div>

                {/* Command-Specific Action Report Card */}
                {activeReport && (
                  <div
                    data-testid="root-action-report"
                    className="border border-emerald-900/70 bg-[#050910] p-3 space-y-2.5 text-[11px] font-mono"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                      <div className="flex items-center gap-1.5 text-slate-100 font-semibold">
                        {activeReport.exitCode === 0 ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        )}
                        <span>Raport działań Bastilla_OS Orbital Core</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                        <span className="px-1.5 py-0.5 border border-cyan-700/70 bg-cyan-950/50 text-cyan-300">
                          {activeReport.classification}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 border font-semibold ${
                            activeReport.exitCode === 0
                              ? 'border-emerald-700/80 bg-emerald-950/60 text-emerald-300'
                              : 'border-rose-700/80 bg-rose-950/60 text-rose-300'
                          }`}
                        >
                          EXIT {activeReport.exitCode}
                        </span>
                        <span className="text-slate-400">{activeReport.durationMs} ms</span>
                      </div>
                    </div>

                    <p className="font-sans text-xs text-slate-300">{activeReport.summary}</p>

                    <div className="space-y-1.5">
                      {activeReport.actions.map((act, idx) => (
                        <div
                          key={`${activeReport.reportId}-${act.step}-${idx}`}
                          className="border border-slate-800/80 bg-[#080d16] px-2.5 py-1.5 space-y-0.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-cyan-300 font-semibold">
                              {idx + 1}. {act.step}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-slate-400 truncate max-w-[180px]" title={act.target}>
                                {act.target}
                              </span>
                              <span
                                className={
                                  act.status === 'BLOCKED'
                                    ? 'text-rose-400 font-semibold'
                                    : act.status === 'VERIFIED'
                                      ? 'text-emerald-400 font-semibold'
                                      : 'text-cyan-400 font-semibold'
                                }
                              >
                                [{act.status}]
                              </span>
                            </div>
                          </div>
                          <div className="font-sans text-[11px] text-slate-300">{act.detail}</div>
                        </div>
                      ))}
                    </div>

                    {(activeReport.affectedSubsystems.length > 0 || activeReport.artifactsGenerated.length > 0) && (
                      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-800/80 text-[10px] text-slate-400">
                        <span>Podsystemy: {activeReport.affectedSubsystems.join(', ')}</span>
                        {activeReport.artifactsGenerated.length > 0 && (
                          <span className="inline-flex items-center gap-1 text-emerald-300">
                            <FileText className="w-3 h-3 shrink-0" />
                            Artefakt: {activeReport.artifactsGenerated.join(', ')}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Recent /root Execution History */}
                {historyList.length > 0 && (
                  <div className="border-t border-slate-800/80 pt-2 space-y-1">
                    <div className="text-[10px] font-mono text-slate-400 uppercase tracking-wider">
                      Historia poleceń /root (kliknij, aby wczytać raport):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {historyList.slice(0, 6).map((h) => {
                        const selected = activeReport?.reportId === h.reportId;
                        return (
                          <button
                            key={h.reportId}
                            type="button"
                            onClick={() => {
                              setInspectedReportId(h.reportId);
                              setCommandInput(h.command);
                            }}
                            className={`px-2 py-0.5 font-mono text-[10px] border cursor-pointer truncate max-w-[220px] ${
                              selected
                                ? 'border-emerald-500/80 bg-emerald-950/40 text-emerald-200'
                                : 'border-slate-800 bg-[#04060a] text-slate-400 hover:text-slate-200'
                            }`}
                            title={`${h.command} (${h.actions.length} działań, EXIT ${h.exitCode})`}
                          >
                            {h.command} · {h.actions.length} ak.
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </div>

      {/* Autonomous Decisions Log */}
      <div className="border-t border-slate-800/80 pt-3 space-y-2">
        {feedback && <p className="text-xs font-mono text-emerald-400">{feedback}</p>}
        <div className="text-[11px] font-mono text-slate-400 font-semibold">
          Dziennik autonomicznych decyzji Bastilla_OS w Debianie 13 (Trixie · Alex_1):
        </div>
        {debianOs && debianOs.autonomousLog.length > 0 && (
          <div className="space-y-1 text-[11px] font-mono text-slate-400">
            {debianOs.autonomousLog.slice(0, 5).map((ev) => (
              <div key={ev.id} className="flex flex-wrap items-baseline gap-2">
                <span className="text-slate-500 shrink-0">{formatTime(ev.ts)}</span>
                <span className="text-cyan-400 shrink-0">[Cykl #{ev.cycleNumber}]</span>
                <span
                  className={`uppercase shrink-0 font-semibold ${
                    ev.outcome === 'healed'
                      ? 'text-amber-300'
                      : ev.outcome === 'patched'
                        ? 'text-cyan-300'
                        : 'text-emerald-400'
                  }`}
                >
                  [{ev.subsystem}]
                </span>
                <span className="text-slate-300">{ev.decision}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
