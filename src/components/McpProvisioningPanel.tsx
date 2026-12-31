import { apiFetch } from '../lib/authClient';
import { Check, Cloud, Copy, Download, GitBranch, RefreshCw, Rocket, Send } from 'lucide-react';
import { useState } from 'react';
import type { GitHubAutoSyncStatus } from '../../server/githubAutoSync';
import type { GitHubAuditStatus } from '../../server/migration';
import type { ProvisioningArtifact } from '../../server/provisioning';
import type { EbonHawk28MigrationReport, OracleMigrationReport } from '../lib/types';
import { StatusBadge } from './StatusBadge';

interface McpProvisioningPanelProps {
  artifacts: ProvisioningArtifact[];
  githubAudit: GitHubAuditStatus | null;
  githubAutoSync: GitHubAutoSyncStatus | null;
  syncingGithub: boolean;
  onRunGitHubSync: () => void;
  onToggleGitHubAutoSync: (enabled: boolean) => void;
  onMcpTested: () => void;
  onExportMigrationState: () => void;
}

const MCP_METHODS = [
  { label: 'initialize', method: 'initialize', params: {} },
  { label: 'tools/list', method: 'tools/list', params: {} },
  { label: 'tools/call (host_inspect)', method: 'tools/call', params: { name: 'host_inspect', arguments: {} } },
  { label: 'tools/call (run_unit_tests)', method: 'tools/call', params: { name: 'run_unit_tests', arguments: {} } },
  { label: 'resources/list', method: 'resources/list', params: {} },
  {
    label: 'resources/read (cloud-init)',
    method: 'resources/read',
    params: { uri: 'bastilla://provisioning/cloud-init.yaml' },
  },
  { label: 'heartbeat', method: 'heartbeat', params: {} },
  { label: 'reconnect', method: 'reconnect', params: {} },
];

export function McpProvisioningPanel({
  artifacts,
  githubAudit,
  githubAutoSync,
  syncingGithub,
  onRunGitHubSync,
  onToggleGitHubAutoSync,
  onMcpTested,
  onExportMigrationState,
}: McpProvisioningPanelProps) {
  const [selectedArtifactId, setSelectedArtifactId] = useState<string>(
    artifacts[0]?.id || 'install-script'
  );
  const [mcpOutput, setMcpOutput] = useState<string>('Wybierz metodę JSON-RPC 2.0 powyżej, aby przetestować serwer MCP.');
  const [mcpBusy, setMcpBusy] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [migratingVessel, setMigratingVessel] = useState(false);
  const [migrationReport, setMigrationReport] = useState<EbonHawk28MigrationReport | null>(null);
  const [migratingOracle, setMigratingOracle] = useState(false);
  const [oracleReport, setOracleReport] = useState<OracleMigrationReport | null>(null);
  const [reverseTestBusy, setReverseTestBusy] = useState(false);
  const [reverseTestResult, setReverseTestResult] = useState<{
    ok: boolean;
    testBranch: string;
    remoteCommitSha: string | null;
    localPulledSha: string | null;
    contentMatched: boolean;
    latencyMs: number;
    error?: string;
  } | null>(null);

  const runReverseSyncTest = async () => {
    setReverseTestBusy(true);
    try {
      const resp = await apiFetch('/api/github/sync/reverse-test', { method: 'POST' });
      const data = (await resp.json()) as {
        ok: boolean;
        testBranch: string;
        remoteCommitSha: string | null;
        localPulledSha: string | null;
        contentMatched: boolean;
        latencyMs: number;
        error?: string;
      };
      setReverseTestResult(data);
    } catch (err: unknown) {
      setReverseTestResult({
        ok: false,
        testBranch: '---',
        remoteCommitSha: null,
        localPulledSha: null,
        contentMatched: false,
        latencyMs: 0,
        error: err instanceof Error ? err.message : 'Błąd testu dwukierunkowego',
      });
    } finally {
      setReverseTestBusy(false);
    }
  };

  const runVesselMigration = async () => {
    setMigratingVessel(true);
    try {
      const resp = await apiFetch('/api/migration/deploy-ebon-hawk-28', { method: 'POST' });
      const data = (await resp.json()) as EbonHawk28MigrationReport;
      setMigrationReport(data);
    } catch {
      setMigrationReport(null);
    } finally {
      setMigratingVessel(false);
    }
  };

  const runOracleMigration = async () => {
    setMigratingOracle(true);
    try {
      const resp = await apiFetch('/api/migration/deploy-oracle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'deploy' }),
      });
      const data = (await resp.json()) as OracleMigrationReport;
      setOracleReport(data);
    } catch {
      setOracleReport(null);
    } finally {
      setMigratingOracle(false);
    }
  };

  const runMcpMethod = async (method: string, params: Record<string, unknown>) => {
    setMcpBusy(true);
    try {
      const resp = await apiFetch('/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method,
          params,
        }),
      });
      const json = await resp.json();
      setMcpOutput(JSON.stringify(json, null, 2));
      if (!resp.ok || json.error) return;
      if (method === 'reconnect' || method === 'heartbeat') {
        const relay = json.result?.relay;
        const code = relay?.lastErrorCode;
        const hints: Record<string,string> = {
          RELAY_AGENT_TOKEN_MISSING: 'W AI Studio Secrets ustaw RELAY_AGENT_TOKEN zgodny z Workerem i zrestartuj podgląd.',
          RELAY_AGENT_TOKEN_TOO_SHORT: 'Token agenta musi mieć co najmniej 32 znaki.',
          RELAY_TOKEN_SCOPE_COLLISION: 'Użyj osobnego tokenu agenta, różnego od innych sekretów.',
          RELAY_CLIENT_TOKEN_TOO_SHORT: 'Sprawdź długość tokenu klienta MCP.',
          RELAY_DISABLED: 'Most jest wyłączony. Sprawdź RELAY_ENABLED.',
          RELAY_HTTP_401: 'Worker odrzucił token agenta. Sprawdź zgodność sekretów po obu stronach.',
          RELAY_HTTP_503: 'Sprawdź dostępność i konfigurację Workera.',
        };
        const hint = relay?.online ? 'Most 2809 online' : 'Most 2809 offline. ' + (hints[code] || code || 'Brak potwierdzenia połączenia.');
        setMcpOutput(hint + '\n' + JSON.stringify(json, null, 2));
        if (!relay?.online) return;
      }
      onMcpTested();
    } catch (err: unknown) {
      setMcpOutput(err instanceof Error ? err.message : 'Błąd połączenia MCP');
    } finally {
      setMcpBusy(false);
    }
  };

  const activeArtifact =
    artifacts.find((a) => a.id === selectedArtifactId) || artifacts[0];

  const handleCopy = async (id: string, content: string) => {
    await navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleDownload = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* GitHub Sync, Security Audit & State Export */}
      <section className="bg-[#121824] border border-slate-800 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Synchronizacja GitHub i Eksport Stanu Migracji
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              Docelowe repozytorium: {githubAutoSync?.repository || githubAudit?.targetRepo || 'u6930438163-code/2809'} (gałąź{' '}
              {githubAutoSync?.branch || githubAudit?.targetBranch || 'main'}) · eksport SQLite + localStorage
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={syncingGithub}
              onClick={onRunGitHubSync}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-cyan-700 hover:bg-cyan-600 text-white whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingGithub ? 'animate-spin' : ''}`} />
              {syncingGithub ? 'Synchronizacja...' : 'Synchronizuj GitHub teraz'}
            </button>
            <button
              type="button"
              disabled={syncingGithub}
              onClick={() => onToggleGitHubAutoSync(!(githubAutoSync?.enabled ?? true))}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer ${
                githubAutoSync?.enabled
                  ? 'border-emerald-700 bg-emerald-950/60 text-emerald-200 hover:bg-emerald-900/60'
                  : 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
            >
              {githubAutoSync?.enabled ? 'Auto-sync: WŁĄCZONY' : 'Auto-sync: WYŁĄCZONY'}
            </button>
            <button
              type="button"
              disabled={reverseTestBusy || syncingGithub}
              onClick={() => void runReverseSyncTest()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
            >
              <GitBranch className="w-3.5 h-3.5 text-sky-400" />
              {reverseTestBusy ? 'Testowanie...' : 'Test dwukierunkowy (Pull/Push)'}
            </button>
            <button
              type="button"
              disabled={migratingOracle}
              onClick={() => void runOracleMigration()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-amber-700 hover:bg-amber-600 text-white max-w-full whitespace-normal text-left sm:whitespace-nowrap disabled:opacity-50 cursor-pointer"
            >
              <Cloud className="w-3.5 h-3.5 shrink-0" />
              <span>{migratingOracle ? 'Sprawdzanie Oracle...' : 'Migruj do Oracle Cloud (Always Free)'}</span>
            </button>
            <button
              type="button"
              disabled={migratingVessel}
              onClick={() => void runVesselMigration()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-emerald-700 hover:bg-emerald-600 text-white max-w-full whitespace-normal text-left sm:whitespace-nowrap disabled:opacity-50 cursor-pointer"
            >
              <Rocket className="w-3.5 h-3.5 shrink-0" />
              <span>{migratingVessel ? 'Migrowanie...' : 'Migruj projekt na ebon_hawk_28 (SSH + MCP + noVNC)'}</span>
            </button>
            <button
              type="button"
              onClick={onExportMigrationState}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-sky-600 hover:bg-sky-500 text-white max-w-full whitespace-normal text-left sm:whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Eksportuj stan migracji (JSON)</span>
            </button>
          </div>
        </div>

        {oracleReport && (
          <div className="p-4 rounded-md bg-[#0B0F17] border border-amber-800/60 space-y-2.5 text-xs font-mono">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-200 font-semibold">
                Migracja Oracle Cloud Always Free ({oracleReport.targetHost || 'brak ORACLE_HOST'})
              </span>
              <StatusBadge status={oracleReport.status} />
            </div>
            <div className="space-y-1.5">
              {oracleReport.steps.map((s) => (
                <div key={s.step} className="flex items-start gap-2">
                  <span className={s.ok ? 'text-emerald-400' : 'text-amber-400'}>
                    {s.ok ? '[OK]' : '[BLOCKED]'}
                  </span>
                  <div>
                    <span className="text-slate-300">{s.step}: </span>
                    <span className="text-slate-400">{s.detail}</span>
                  </div>
                </div>
              ))}
            </div>
            {oracleReport.missingSecrets.length > 0 && (
              <div className="text-amber-300 pt-1 border-t border-slate-800/80">
                Brakujące sekrety (Google AI Studio Secrets): {oracleReport.missingSecrets.join(', ')}
              </div>
            )}
            <div className="text-slate-400 pt-1 border-t border-slate-800/80">
              Darmowe kształty OCI (0 PLN): {oracleReport.freeTierRecommendations.map((r) => `${r.shape} — ${r.specs}`).join(' | ')}
            </div>
          </div>
        )}

        {migrationReport && (
          <div className="p-4 rounded-md bg-[#0B0F17] border border-slate-800 space-y-2.5 text-xs font-mono">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-200 font-semibold">
                Wynik migracji na ebon_hawk_28 ({migrationReport.targetHost || 'brak hosta'})
              </span>
              <StatusBadge status={migrationReport.status} />
            </div>
            <div className="space-y-1.5">
              {migrationReport.steps.map((s) => (
                <div key={s.step} className="flex items-start gap-2">
                  <span className={s.ok ? 'text-emerald-400' : 'text-amber-400'}>
                    {s.ok ? '[OK]' : '[BLOCKED]'}
                  </span>
                  <div>
                    <span className="text-slate-300">{s.step}: </span>
                    <span className="text-slate-400">{s.detail}</span>
                  </div>
                </div>
              ))}
            </div>
            {migrationReport.missingSecrets.length > 0 && (
              <div className="text-amber-300 pt-1 border-t border-slate-800/80">
                Brakujące sekrety (Google AI Studio Secrets): {migrationReport.missingSecrets.join(', ')}
              </div>
            )}
          </div>
        )}

        {githubAudit && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono">
            <div className="p-3.5 rounded-md bg-[#0B0F17] border border-slate-800 space-y-1.5">
              <div className="flex items-center gap-1.5 text-slate-400">
                <GitBranch className="w-3.5 h-3.5 text-sky-400" />
                <span>Repozytorium lokalne (.git)</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-200">
                  {githubAudit.gitInitialized ? `Gałąź: ${githubAudit.branch}` : 'Nie zainicjalizowano .git'}
                </span>
                <StatusBadge status={githubAudit.gitInitialized ? 'PASS' : 'BLOCKED'} />
              </div>
            </div>

            <div className="p-3.5 rounded-md bg-[#0B0F17] border border-slate-800 space-y-1.5">
              <div className="text-slate-400">Audyt sekretów w kodzie</div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-200">
                  {githubAudit.securityScanClean
                    ? 'Brak ujawnionych kluczy'
                    : `Znaleziono: ${githubAudit.securityFindings.length}`}
                </span>
                <StatusBadge status={githubAudit.securityScanClean ? 'PASS' : 'FAIL'} />
              </div>
            </div>

            <div className="p-3.5 rounded-md bg-[#0B0F17] border border-slate-800 space-y-1.5">
              <div className="text-slate-400">Pakiet /deploy/</div>
              <div className="text-slate-200">
                {githubAudit.deployPackageFiles.length} plików gotowych do przeniesienia na ebon_hawk_28
              </div>
            </div>
          </div>
        )}

        {githubAutoSync && (
          <div className="p-4 rounded-md bg-[#0B0F17] border border-slate-800 space-y-3 text-xs font-mono">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-200 font-semibold">
                  Dwukierunkowa synchronizacja automatyczna GitHub
                </span>
                <span className="text-slate-400">
                  {githubAutoSync.repository}:{githubAutoSync.branch} · co{' '}
                  {Math.round(githubAutoSync.intervalMs / 1000)}s
                </span>
              </div>
              <StatusBadge
                status={githubAutoSync.lastStatus || (githubAutoSync.enabled ? 'ACTIVE' : 'SKIPPED_DISABLED')}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px]">
              <div className="p-2 rounded bg-[#121824] border border-slate-800/80">
                <div className="text-slate-500">GITHUB_TOKEN</div>
                <div className={githubAutoSync.tokenConfigured ? 'text-emerald-300' : 'text-amber-300'}>
                  {githubAutoSync.tokenConfigured ? 'SKONFIGUROWANY' : 'BRAK TOKENA'}
                </div>
              </div>
              <div className="p-2 rounded bg-[#121824] border border-slate-800/80">
                <div className="text-slate-500">HEAD / Origin</div>
                <div className="text-slate-200">
                  {githubAutoSync.headSha ? githubAutoSync.headSha.slice(0, 8) : '---'} /{' '}
                  {githubAutoSync.remoteSha ? githubAutoSync.remoteSha.slice(0, 8) : '---'}{' '}
                  <span className={githubAutoSync.shaVerified ? 'text-emerald-300' : 'text-amber-300'}>
                    {githubAutoSync.shaVerified ? '(SHA OK)' : '(rozbieżność)'}
                  </span>
                </div>
              </div>
              <div className="p-2 rounded bg-[#121824] border border-slate-800/80">
                <div className="text-slate-500">Ostatni cykl (Pull / Push)</div>
                <div className="text-slate-200">
                  {githubAutoSync.lastPulledCommits} / {githubAutoSync.lastPushedCommits}
                </div>
              </div>
              <div className="p-2 rounded bg-[#121824] border border-slate-800/80">
                <div className="text-slate-500">Wykonane cykle</div>
                <div className="text-slate-200">{githubAutoSync.ticksCompleted}</div>
              </div>
            </div>

            {githubAutoSync.conflicts.length > 0 && (
              <div className="p-2.5 rounded bg-amber-950/40 border border-amber-800/70 space-y-1 text-[11px] text-amber-200">
                <div className="font-semibold">
                  Wykryto rozbieżność scalania ({githubAutoSync.conflicts.length} plików) — zachowano obie wersje:
                </div>
                {githubAutoSync.conflicts.map((c) => (
                  <div key={`${c.filePath}-${c.localSha}`} className="text-amber-300/90">
                    {c.filePath}: lokalna ({c.localSnapshotPath}) · zdalna ({c.remoteSnapshotPath})
                  </div>
                ))}
              </div>
            )}

            {reverseTestResult && (
              <div
                className={`p-2.5 rounded border text-[11px] ${
                  reverseTestResult.ok
                    ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-200'
                    : 'bg-rose-950/30 border-rose-800/60 text-rose-200'
                }`}
              >
                {reverseTestResult.ok
                  ? `Test dwukierunkowy OK (${reverseTestResult.testBranch} · remote=${reverseTestResult.remoteCommitSha?.slice(0, 8)} == local=${reverseTestResult.localPulledSha?.slice(0, 8)} · ${reverseTestResult.latencyMs}ms)`
                  : `Test dwukierunkowy nieudany: ${reverseTestResult.error || 'rozbieżność SHA lub treści'}`}
              </div>
            )}

            {githubAutoSync.lastDetail && (
              <div className="text-slate-300 leading-relaxed">{githubAutoSync.lastDetail}</div>
            )}

            {githubAutoSync.recentLog.length > 0 && (
              <div className="pt-2 border-t border-slate-800/80 space-y-1 max-h-28 overflow-y-auto text-[11px] text-slate-400">
                {githubAutoSync.recentLog.slice(0, 5).map((entry, idx) => (
                  <div key={idx}>{entry}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* MCP JSON-RPC 2.0 Live Tester */}
      <section className="bg-[#121824] border border-slate-800 rounded-lg p-6 space-y-4">
        <div className="pb-4 border-b border-slate-800">
          <h2 className="text-lg font-semibold text-slate-100">
            Protokół MCP JSON-RPC 2.0 (bastilla-agent)
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Test na żywo: initialize, tools/list, tools/call, resources/list, resources/read, heartbeat i reconnect
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {MCP_METHODS.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={mcpBusy}
              onClick={() => void runMcpMethod(item.method, item.params)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors whitespace-nowrap"
            >
              <Send className="w-3 h-3 text-sky-400" />
              {item.label}
            </button>
          ))}
        </div>

        <pre className="p-4 rounded-md bg-[#0B0F17] border border-slate-800 text-xs font-mono text-slate-300 overflow-x-auto max-h-80 overflow-y-auto">
          {mcpOutput}
        </pre>
      </section>

      {/* Debian 13 Trixie Provisioning Artifacts */}
      <section className="bg-[#121824] border border-slate-800 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">
              Pakiet migracyjny Debian 13 Trixie (ebon_hawk_28)
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              Kompletny zestaw: install.sh, deploy.sh, rollback.sh, cloud-init.yaml, docker-compose.yml, nginx i systemd
            </p>
          </div>
          {activeArtifact && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy(activeArtifact.id, activeArtifact.content)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              >
                {copiedId === activeArtifact.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedId === activeArtifact.id ? 'Skopiowano' : 'Kopiuj'}
              </button>
              <button
                type="button"
                onClick={() => handleDownload(activeArtifact.filename, activeArtifact.content)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded bg-sky-600 hover:bg-sky-500 text-white"
              >
                <Download className="w-3.5 h-3.5" />
                Pobierz {activeArtifact.filename}
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {artifacts.map((art) => (
            <button
              key={art.id}
              type="button"
              onClick={() => setSelectedArtifactId(art.id)}
              className={`px-3 py-1.5 text-xs font-mono rounded transition-colors whitespace-nowrap ${
                selectedArtifactId === art.id
                  ? 'bg-sky-600 text-white'
                  : 'bg-[#0B0F17] text-slate-300 border border-slate-800 hover:border-slate-700'
              }`}
            >
              {art.filename}
            </button>
          ))}
        </div>

        {activeArtifact && (
          <div className="space-y-2">
            <p className="text-xs text-slate-400">{activeArtifact.description}</p>
            <pre className="p-4 rounded-md bg-[#0B0F17] border border-slate-800 text-xs font-mono text-slate-200 overflow-x-auto max-h-[420px] overflow-y-auto">
              {activeArtifact.content}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
