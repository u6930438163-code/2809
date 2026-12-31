import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import type { OracleMigrationReport } from '../src/lib/types';
import { loadServerConfig, sanitizeOutput } from './config';
import {
  execShellLocal,
  execSshCommand,
  uploadBufferOverSsh,
  type SshTargetOverride,
} from './infra';
import { isPublicIPv4 } from './networkDiagnostics';
import { exportFullState } from './store';

const ORACLE_ARTIFACTS = [
  'deploy/oracle/migrate-oracle-instance.sh',
  'deploy/oracle/cloud-init-oracle-debian13.yaml',
  'deploy/oracle/README_ORACLE.md',
] as const;

export function validateOracleHostTarget(rawHost: string): { ok: boolean; reason?: string } {
  const host = String(rawHost || '').trim();
  if (!host) {
    return { ok: false, reason: 'Brak adresu hosta ORACLE_HOST.' };
  }
  if (host.length > 253 || /[\s/@?#:[\]]/.test(host)) {
    return { ok: false, reason: 'Nieprawidłowy format adresu ORACLE_HOST.' };
  }

  const lower = host.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal'
  ) {
    return { ok: false, reason: 'Odrzucono adres lokalny lub wewnętrzny dla ORACLE_HOST.' };
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    if (!isPublicIPv4(host)) {
      return {
        ok: false,
        reason: `Adres IPv4 ${host} należy do puli prywatnej, lokalnej lub metadanych chmury i został zablokowany.`,
      };
    }
    return { ok: true };
  }
  if (ipVersion === 6) {
    return { ok: false, reason: 'Wymagany publiczny adres IPv4 lub publiczna nazwa DNS instancji OCI.' };
  }

  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i.test(host)) {
    return { ok: false, reason: 'Nieprawidłowa nazwa domenowa ORACLE_HOST.' };
  }
  return { ok: true };
}

async function inspectOracleArtifacts(): Promise<
  Array<{ path: string; present: boolean; syntaxOk: boolean }>
> {
  const results: Array<{ path: string; present: boolean; syntaxOk: boolean }> = [];
  for (const rel of ORACLE_ARTIFACTS) {
    const full = path.resolve(process.cwd(), rel);
    try {
      await fs.access(full);
      if (rel.endsWith('.sh')) {
        const syntax = await execShellLocal(`bash -n "${full}"`, 4000);
        results.push({ path: rel, present: true, syntaxOk: syntax.exitCode === 0 });
      } else {
        results.push({ path: rel, present: true, syntaxOk: true });
      }
    } catch {
      results.push({ path: rel, present: false, syntaxOk: false });
    }
  }
  return results;
}

export async function executeOracleCloudMigration(
  mode: 'status' | 'deploy' = 'deploy'
): Promise<OracleMigrationReport> {
  const cfg = loadServerConfig();
  const checkedAt = new Date().toISOString();

  const state = exportFullState({});
  const stateJson = JSON.stringify(state, null, 2);
  const stateSnapshotSummary = {
    chatMessagesCount: state.chatMessages.length,
    agentMemoryCount: state.agentMemory.length,
    taskQueueCount: state.taskQueue.length,
    approxJsonKb: Math.max(1, Math.round(Buffer.byteLength(stateJson, 'utf8') / 1024)),
  };

  const readyArtifacts = await inspectOracleArtifacts();
  const allArtifactsValid = readyArtifacts.every((a) => a.present && a.syntaxOk);

  const freeTierRecommendations: OracleMigrationReport['freeTierRecommendations'] = [
    {
      shape: 'VM.Standard.A1.Flex (Ampere ARM64 — Always Free)',
      specs: 'do 4 OCPU · 24 GB RAM · 200 GB Block Volume · Debian/Ubuntu 24.04',
      cost: '0 PLN / 0 USD (Always Free)',
    },
    {
      shape: 'VM.Standard.E2.1.Micro (AMD64 — Always Free)',
      specs: '1/8 OCPU · 1 GB RAM (+ 2 GB swap z instalatora) · do 200 GB Block Volume',
      cost: '0 PLN / 0 USD (Always Free)',
    },
  ];

  const missingSecrets: string[] = [];
  if (!cfg.oracleHost) missingSecrets.push('ORACLE_HOST');
  if (!cfg.oracleSshUser) missingSecrets.push('ORACLE_SSH_USER');
  if (!cfg.oracleSshPrivateKey) missingSecrets.push('ORACLE_SSH_PRIVATE_KEY');

  const steps: OracleMigrationReport['steps'] = [
    {
      step: 'verify_oracle_artifacts',
      ok: allArtifactsValid,
      detail: allArtifactsValid
        ? `Zweryfikowano ${readyArtifacts.length} pliki pakietu /deploy/oracle/ (bash -n OK).`
        : 'Brak lub błąd składni w jednym z plików pakietu /deploy/oracle/.',
    },
    {
      step: 'snapshot_sqlite_state',
      ok: true,
      detail: `Gotowy zrzut stanu SYSTEM 2810: ${stateSnapshotSummary.chatMessagesCount} wiadomości, ${stateSnapshotSummary.agentMemoryCount} wpisów pamięci, ${stateSnapshotSummary.taskQueueCount} zadań (~${stateSnapshotSummary.approxJsonKb} KB JSON).`,
    },
  ];

  if (missingSecrets.length > 0) {
    steps.push({
      step: 'verify_oracle_credentials',
      ok: false,
      detail:
        'Brak poświadczeń SSH docelowej instancji Oracle Cloud w Google AI Studio Secrets. Dodaj ORACLE_HOST, ORACLE_SSH_USER (np. ubuntu/opc/debian) i ORACLE_SSH_PRIVATE_KEY lub uruchom ręcznie deploy/oracle/migrate-oracle-instance.sh na utworzonej maszynie OCI.',
    });
    return {
      status: 'BLOCKED_MISSING_ORACLE_CREDENTIALS',
      targetHost: cfg.oracleHost || null,
      sshUser: cfg.oracleSshUser || null,
      sshConnected: false,
      ociMetadataVerified: false,
      architecture: null,
      osName: null,
      healthVerified: false,
      publicUrl: null,
      missingSecrets,
      readyArtifacts,
      stateSnapshotSummary,
      freeTierRecommendations,
      steps,
      checkedAt,
    };
  }

  const hostValidation = validateOracleHostTarget(cfg.oracleHost);
  if (!hostValidation.ok) {
    steps.push({
      step: 'validate_oracle_host',
      ok: false,
      detail: hostValidation.reason || 'Nieprawidłowy adres ORACLE_HOST.',
    });
    return {
      status: 'BLOCKED_INVALID_TARGET_HOST',
      targetHost: cfg.oracleHost,
      sshUser: cfg.oracleSshUser,
      sshConnected: false,
      ociMetadataVerified: false,
      architecture: null,
      osName: null,
      healthVerified: false,
      publicUrl: null,
      missingSecrets: [],
      readyArtifacts,
      stateSnapshotSummary,
      freeTierRecommendations,
      steps,
      checkedAt,
    };
  }

  const sshTarget: SshTargetOverride = {
    host: cfg.oracleHost,
    port: cfg.oracleSshPort,
    user: cfg.oracleSshUser,
    privateKey: cfg.oracleSshPrivateKey,
    hostSha256Pin: cfg.oracleSshHostSha256 || undefined,
  };

  // Probe SSH + architecture + OS + OCI instance metadata (169.254.169.254 on the remote VM itself)
  const probe = await execSshCommand(
    [
      'uname -m',
      'grep -E "^PRETTY_NAME=" /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d \'"\' || true',
      'curl -fsS -m 2 -H "Authorization: Bearer Oracle" http://169.254.169.254/opc/v2/instance/shape 2>/dev/null || echo NON_OCI',
    ].join(' && echo "|||" && '),
    10000,
    sshTarget
  );

  if (probe.exitCode !== 0) {
    steps.push({
      step: 'oracle_ssh_handshake',
      ok: false,
      detail: sanitizeOutput(probe.stderr || `SSH exit=${probe.exitCode}`, cfg),
    });
    return {
      status: 'SSH_UNREACHABLE',
      targetHost: cfg.oracleHost,
      sshUser: cfg.oracleSshUser,
      sshConnected: false,
      ociMetadataVerified: false,
      architecture: null,
      osName: null,
      healthVerified: false,
      publicUrl: null,
      missingSecrets: [],
      readyArtifacts,
      stateSnapshotSummary,
      freeTierRecommendations,
      steps,
      checkedAt,
    };
  }

  const [archRaw, osRaw, ociShapeRaw] = probe.stdout.split('|||').map((s) => s.trim());
  const ociMetadataVerified = Boolean(ociShapeRaw && ociShapeRaw !== 'NON_OCI');
  steps.push({
    step: 'oracle_ssh_handshake',
    ok: true,
    detail: `Połączono przez SSH z ${cfg.oracleHost} (arch=${archRaw || 'unknown'}, os=${osRaw || 'Linux'}, ociShape=${ociShapeRaw || 'unknown'}).`,
  });

  if (mode === 'status') {
    const healthProbe = await execSshCommand(
      'curl -fsS -m 3 http://127.0.0.1:3000/api/health 2>/dev/null || echo DOWN',
      5000,
      sshTarget
    );
    const healthOk = healthProbe.stdout.includes('"ok":true');
    return {
      status: healthOk ? 'DEPLOYED_VERIFIED' : 'FAILED',
      targetHost: cfg.oracleHost,
      sshUser: cfg.oracleSshUser,
      sshConnected: true,
      ociMetadataVerified,
      architecture: archRaw || null,
      osName: osRaw || null,
      healthVerified: healthOk,
      publicUrl: `http://${cfg.oracleHost}`,
      missingSecrets: [],
      readyArtifacts,
      stateSnapshotSummary,
      freeTierRecommendations,
      steps,
      checkedAt,
    };
  }

  // Package codebase (excluding .git, node_modules, local data, private/ vault)
  const tarPath = '/tmp/bastilla-oracle-migration.tar.gz';
  const packRes = await execShellLocal(
    `tar --exclude=node_modules --exclude=.git --exclude=.playwright-cli --exclude=data --exclude=private --exclude='*.tar.gz' -czf ${tarPath} .`,
    30000
  );
  if (packRes.exitCode !== 0) {
    steps.push({
      step: 'package_project',
      ok: false,
      detail: sanitizeOutput(packRes.stderr || 'tar failed', cfg),
    });
    return {
      status: 'FAILED',
      targetHost: cfg.oracleHost,
      sshUser: cfg.oracleSshUser,
      sshConnected: true,
      ociMetadataVerified,
      architecture: archRaw || null,
      osName: osRaw || null,
      healthVerified: false,
      publicUrl: null,
      missingSecrets: [],
      readyArtifacts,
      stateSnapshotSummary,
      freeTierRecommendations,
      steps,
      checkedAt,
    };
  }

  const archiveBuffer = await fs.readFile(tarPath);
  await fs.unlink(tarPath).catch(() => {});
  const scriptBuffer = await fs.readFile(
    path.resolve(process.cwd(), 'deploy/oracle/migrate-oracle-instance.sh')
  );
  const stateBuffer = Buffer.from(stateJson, 'utf8');

  const [upApp, upState, upScript] = await Promise.all([
    uploadBufferOverSsh('/tmp/bastilla-system2810.tar.gz', archiveBuffer, 60000, sshTarget),
    uploadBufferOverSsh('/tmp/bastilla-state-export.json', stateBuffer, 25000, sshTarget),
    uploadBufferOverSsh('/tmp/migrate-oracle-instance.sh', scriptBuffer, 15000, sshTarget),
  ]);

  if (!upApp.ok || !upState.ok || !upScript.ok) {
    steps.push({
      step: 'sftp_upload',
      ok: false,
      detail: sanitizeOutput(
        upApp.error || upState.error || upScript.error || 'SFTP transfer failed',
        cfg
      ),
    });
    return {
      status: 'FAILED',
      targetHost: cfg.oracleHost,
      sshUser: cfg.oracleSshUser,
      sshConnected: true,
      ociMetadataVerified,
      architecture: archRaw || null,
      osName: osRaw || null,
      healthVerified: false,
      publicUrl: null,
      missingSecrets: [],
      readyArtifacts,
      stateSnapshotSummary,
      freeTierRecommendations,
      steps,
      checkedAt,
    };
  }

  steps.push({
    step: 'sftp_upload',
    ok: true,
    detail: `Przesłano paczkę (${Math.round(archiveBuffer.length / 1024)} KB) oraz zrzut stanu (${stateSnapshotSummary.approxJsonKb} KB) na ${cfg.oracleHost}.`,
  });

  const deployRes = await execSshCommand(
    'sudo -n bash /tmp/migrate-oracle-instance.sh /tmp/bastilla-system2810.tar.gz /tmp/bastilla-state-export.json',
    120000,
    sshTarget
  );

  const healthVerified =
    deployRes.exitCode === 0 && deployRes.stdout.includes('HTTP 200');
  steps.push({
    step: 'oracle_remote_install',
    ok: healthVerified,
    detail: sanitizeOutput((deployRes.stdout || deployRes.stderr).slice(0, 600), cfg),
  });

  return {
    status: healthVerified ? 'DEPLOYED_VERIFIED' : 'FAILED',
    targetHost: cfg.oracleHost,
    sshUser: cfg.oracleSshUser,
    sshConnected: true,
    ociMetadataVerified,
    architecture: archRaw || null,
    osName: osRaw || null,
    healthVerified,
    publicUrl: `http://${cfg.oracleHost}`,
    missingSecrets: [],
    readyArtifacts,
    stateSnapshotSummary,
    freeTierRecommendations,
    steps,
    checkedAt,
  };
}
