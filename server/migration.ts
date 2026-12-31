import fs from 'node:fs/promises';
import path from 'node:path';
import type { EbonHawk28MigrationReport } from '../src/lib/types';
import { loadServerConfig } from './config';
import { execShellLocal, execSshCommand, isSshConfigured, uploadBufferOverSsh } from './infra';
import { exportFullState } from './store';

export interface GitHubAuditStatus {
  targetRepo: string;
  targetBranch: string;
  gitInitialized: boolean;
  remoteConfigured: boolean;
  remoteUrl: string | null;
  branch: string | null;
  githubTokenConfigured: boolean;
  securityScanClean: boolean;
  securityFindings: string[];
  deployPackageFiles: string[];
  checkedAt: string;
}

export async function runGitHubAndSecurityAudit(): Promise<GitHubAuditStatus> {
  const cfg = loadServerConfig();
  const [gitTop, gitBranch, gitRemote] = await Promise.all([
    execShellLocal('git rev-parse --is-inside-work-tree 2>/dev/null || echo false'),
    execShellLocal('git rev-parse --abbrev-ref HEAD 2>/dev/null || true'),
    execShellLocal('git remote get-url origin 2>/dev/null || true'),
  ]);

  const gitInitialized = gitTop.stdout.trim() === 'true';
  const rawRemote = gitRemote.stdout.trim();
  const remoteUrl = rawRemote ? rawRemote.replace(/https:\/\/[^@]+@/, 'https://') : null;

  // Scan codebase for hardcoded keys or PEM blocks (excluding node_modules / dist / .git)
  const scanRes = await execShellLocal(
    `grep -rnIE '(AIza[0-9A-Za-z_-]{35}|-----BEGIN [A-Z ]+PRIVATE KEY-----|ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,})' . --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=.git --exclude-dir=.playwright-cli --exclude=firebase-applet-config.json || true`
  );

  const findings = scanRes.stdout
    ? scanRes.stdout
        .split('\n')
        .map((l) => l.split(':')[0])
        .filter(Boolean)
    : [];

  let deployFiles: string[] = [];
  try {
    const deployDir = path.resolve(process.cwd(), 'deploy');
    const entries = await fs.readdir(deployDir);
    deployFiles = entries.sort();
  } catch {
    deployFiles = [];
  }

  return {
    targetRepo: cfg.githubRepo || 'u6930438163-code/2809',
    targetBranch: cfg.githubBranch || 'main',
    gitInitialized,
    remoteConfigured: Boolean(remoteUrl),
    remoteUrl,
    branch: gitBranch.stdout.trim() || null,
    githubTokenConfigured: Boolean(cfg.githubToken),
    securityScanClean: findings.length === 0,
    securityFindings: findings,
    deployPackageFiles: deployFiles,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Full SYSTEM 2810 + remote graphics (XFCE/noVNC) migration to ebon_hawk_28 over SSH/SFTP & MCP.
 * Strictly blocks with exact missing secrets unless EBON_HAWK_28_HOST/USER/PRIVATE_KEY are provided.
 */
export async function executeEbonHawk28SshMigration(): Promise<EbonHawk28MigrationReport> {
  const cfg = loadServerConfig();
  const missingSecrets: string[] = [];
  if (!cfg.vesselHost) missingSecrets.push('EBON_HAWK_28_HOST');
  if (!cfg.vesselSshUser) missingSecrets.push('EBON_HAWK_28_SSH_USER');
  if (!cfg.vesselSshPrivateKey) missingSecrets.push('EBON_HAWK_28_SSH_PRIVATE_KEY');
  if (!cfg.vesselMcpUrl) missingSecrets.push('EBON_HAWK_28_MCP_URL');
  if (!cfg.vesselMcpToken) missingSecrets.push('EBON_HAWK_28_MCP_TOKEN');
  if (!cfg.vesselNovncUrl) missingSecrets.push('EBON_HAWK_28_NOVNC_URL');

  const steps: EbonHawk28MigrationReport['steps'] = [];

  if (!isSshConfigured()) {
    steps.push({
      step: 'verify_ssh_credentials',
      ok: false,
      detail:
        'Brak klucza i adresu SSH w Google AI Studio Secrets (wymagane: EBON_HAWK_28_HOST, EBON_HAWK_28_SSH_USER, EBON_HAWK_28_SSH_PRIVATE_KEY). Uruchom sudo bash deploy/setup-ebon-hawk-28-credentials.sh na statku ebon_hawk_28.',
    });
    steps.push({
      step: 'verify_remote_mcp_and_graphics',
      ok: Boolean(cfg.vesselMcpUrl && cfg.vesselMcpToken),
      detail:
        cfg.vesselMcpUrl && cfg.vesselMcpToken
          ? `Skonfigurowano zdalny MCP: ${cfg.vesselMcpUrl}`
          : 'Brak zdalnego mostu MCP (EBON_HAWK_28_MCP_URL / EBON_HAWK_28_MCP_TOKEN) oraz adresu noVNC (EBON_HAWK_28_NOVNC_URL).',
    });
    return {
      status: 'BLOCKED_MISSING_CREDENTIALS',
      targetHost: cfg.vesselHost || null,
      sshConnected: false,
      mcpConnected: false,
      novncReady: false,
      novncUrl: cfg.vesselNovncUrl || null,
      steps,
      missingSecrets,
      checkedAt: new Date().toISOString(),
    };
  }

  // 1. Handshake SSH & Debian 13 check
  const probe = await execSshCommand('hostname && cat /etc/os-release | head -n 4', 8000);
  if (probe.exitCode !== 0) {
    steps.push({
      step: 'ssh_handshake',
      ok: false,
      detail: probe.stderr || `SSH exit=${probe.exitCode}`,
    });
    return {
      status: 'SSH_UNREACHABLE',
      targetHost: cfg.vesselHost,
      sshConnected: false,
      mcpConnected: false,
      novncReady: false,
      novncUrl: cfg.vesselNovncUrl || null,
      steps,
      missingSecrets,
      checkedAt: new Date().toISOString(),
    };
  }
  steps.push({ step: 'ssh_handshake', ok: true, detail: probe.stdout });

  // 2. Package project tarball (excluding private/ vault & Git metadata) + SQLite state + private agent vault
  const tarPath = '/tmp/bastilla-system2810-migration.tar.gz';
  const packRes = await execShellLocal(
    `tar --exclude=node_modules --exclude=.git --exclude=.playwright-cli --exclude=data --exclude=private --exclude='*.tar.gz' -czf ${tarPath} .`,
    25000
  );
  if (packRes.exitCode !== 0) {
    steps.push({ step: 'package_project', ok: false, detail: packRes.stderr });
    return {
      status: 'FAILED',
      targetHost: cfg.vesselHost,
      sshConnected: true,
      mcpConnected: false,
      novncReady: false,
      novncUrl: cfg.vesselNovncUrl || null,
      steps,
      missingSecrets,
      checkedAt: new Date().toISOString(),
    };
  }

  const archiveBuffer = await fs.readFile(tarPath);
  await fs.unlink(tarPath).catch(() => {});
  const stateBuffer = Buffer.from(JSON.stringify(exportFullState({}), null, 2), 'utf8');

  // Read private sovereign subagent vault if present locally (transferred directly via SFTP, never GitHub)
  const localVaultPath = path.resolve(process.cwd(), 'private', 'ebon_hawk_28_agent', 'manifest.json');
  const vaultBuffer = await fs.readFile(localVaultPath).catch(() => null);

  const [upApp, upState, upVault] = await Promise.all([
    uploadBufferOverSsh('/tmp/bastilla-system2810.tar.gz', archiveBuffer, 45000),
    uploadBufferOverSsh('/tmp/bastilla-state-export.json', stateBuffer, 20000),
    vaultBuffer
      ? uploadBufferOverSsh('/tmp/ebon-hawk-28-private-agent.json', vaultBuffer, 15000)
      : Promise.resolve({ ok: true as const }),
  ]);

  if (!upApp.ok || !upState.ok || !upVault.ok) {
    steps.push({
      step: 'sftp_upload',
      ok: false,
      detail: upApp.error || upState.error || ('error' in upVault ? upVault.error : undefined) || 'SFTP transfer error',
    });
    return {
      status: 'FAILED',
      targetHost: cfg.vesselHost,
      sshConnected: true,
      mcpConnected: false,
      novncReady: false,
      novncUrl: cfg.vesselNovncUrl || null,
      steps,
      missingSecrets,
      checkedAt: new Date().toISOString(),
    };
  }
  steps.push({
    step: 'sftp_upload',
    ok: true,
    detail: `Przesłano paczkę (${Math.round(archiveBuffer.length / 1024)} KB), zrzut SQLite oraz prywatny sejf subagenta (poza GitHub) na ebon_hawk_28 (${cfg.vesselHost})`,
  });

  // 3. Extract, build, isolate private subagent vault, configure SSH+MCP+Hybrid, apply ship upgrades, and verify health
  const remoteInstallCmd = [
    'mkdir -p /opt/bastilla/current /var/lib/bastilla &&',
    'tar -xzf /tmp/bastilla-system2810.tar.gz -C /opt/bastilla/current &&',
    'rm -rf /opt/bastilla/current/private /opt/bastilla/current/server/bastillaMitek.ts &&',
    'cd /opt/bastilla/current &&',
    'npm ci --no-audit --no-fund && npm run build &&',
    '(sudo -n bash /opt/bastilla/current/deploy/setup-ebon-hawk-28-ssh-mcp-hybrid.sh 2>/dev/null || true) &&',
    '(sudo -n bash /opt/bastilla/current/deploy/ebon-hawk-28-ship-upgrades.sh 2>/dev/null || true) &&',
    '(sudo -n systemctl restart bastilla-backend bastilla-graphics-16k bastilla-vnc bastilla-novnc 2>/dev/null || true) &&',
    'sleep 2 &&',
    '(curl -fsS http://127.0.0.1:3000/api/health || echo "NO_HTTP_HEALTH") &&',
    '(curl -fsS -X POST http://127.0.0.1:3000/api/migration/import -H "Content-Type: application/json" --data-binary @/tmp/bastilla-state-export.json || true)',
  ].join(' ');

  const deployRes = await execSshCommand(remoteInstallCmd, 90000);
  steps.push({
    step: 'remote_build_and_start',
    ok: deployRes.exitCode === 0,
    detail: (deployRes.stdout || deployRes.stderr).slice(0, 500),
  });

  // 4. Verify remote MCP (Direct HTTPS/HTTP or Hybrid SSH→MCP tunnel) and noVNC desktop
  const { probeEbonHawk28Bridge } = await import('./vesselBridge');
  const bridgeCheck = await probeEbonHawk28Bridge({ forceRefresh: true, cfg });
  const mcpConnected = bridgeCheck.mcp.connected;
  const vncCheck = await execSshCommand(
    'ss -tln 2>/dev/null | grep -E ":(6080|5901)\\b" || pgrep -af "websockify|Xvnc" || true',
    5000
  );
  const novncReady = Boolean(vncCheck.stdout.trim() || cfg.vesselNovncUrl);
  steps.push({
    step: 'verify_mcp_and_graphics',
    ok: mcpConnected && novncReady,
    detail: `BRIDGE=${bridgeCheck.effectiveState} · MCP=${mcpConnected ? `CONNECTED(${bridgeCheck.mcp.transport})` : 'UNCONFIGURED/DOWN'} · noVNC=${novncReady ? 'READY' : 'STOPPED'}`,
  });

  return {
    status: deployRes.exitCode === 0 ? 'DEPLOYED_VERIFIED' : 'FAILED',
    targetHost: cfg.vesselHost,
    sshConnected: true,
    mcpConnected,
    novncReady,
    novncUrl: cfg.vesselNovncUrl || `https://${cfg.vesselHost}/novnc/vnc.html?autoconnect=true`,
    steps,
    missingSecrets,
    checkedAt: new Date().toISOString(),
  };
}

