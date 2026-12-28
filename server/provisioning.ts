import fs from 'node:fs';
import path from 'node:path';

export interface ProvisioningArtifact {
  id: string;
  filename: string;
  title: string;
  description: string;
  content: string;
}

function readDeployFile(relPath: string, fallback: string): string {
  try {
    const full = path.resolve(process.cwd(), 'deploy', relPath);
    return fs.readFileSync(full, 'utf8');
  } catch {
    return fallback;
  }
}

export function getProvisioningArtifacts(): ProvisioningArtifact[] {
  return [
    {
      id: 'install-script',
      filename: 'install.sh',
      title: 'Instalator statku ebon_hawk_28 (Debian 13 Trixie)',
      description:
        'Tworzy katalogi /opt/bastilla/*, /var/lib/bastilla, konto bastilla-agent oraz instaluje Debian 13, Node.js LTS, Python 3, Docker, Nginx, PostgreSQL, SQLite, XFCE i noVNC.',
      content: readDeployFile('install.sh', '# Brak deploy/install.sh'),
    },
    {
      id: 'setup-credentials-script',
      filename: 'setup-ebon-hawk-28-credentials.sh',
      title: 'Generator poświadczeń SSH + MCP na ebon_hawk_28',
      description:
        'Uruchamiany na zewnętrznej maszynie Debian 13 ebon_hawk_28: tworzy parę kluczy Ed25519, konfiguruje authorized_keys + sshd i drukuje zmienne EBON_HAWK_28_* do panelu Google AI Studio Secrets.',
      content: readDeployFile(
        'setup-ebon-hawk-28-credentials.sh',
        '# Brak deploy/setup-ebon-hawk-28-credentials.sh'
      ),
    },
    {
      id: 'deploy-script',
      filename: 'deploy.sh',
      title: 'Synchronizacja GitHub (u6930438163-code/2809) i Deploy',
      description:
        'Pobiera gałąź main, skanuje sekrety, uruchamia testy jednostkowe i lint, robi snapshot SQLite i przełącza wydanie z automatycznym rollbackiem.',
      content: readDeployFile('deploy.sh', '# Brak deploy/deploy.sh'),
    },
    {
      id: 'rollback-script',
      filename: 'rollback.sh',
      title: 'Skrypt awaryjnego rollbacku wydania',
      description:
        'Przywraca poprzednie zweryfikowane wydanie z /opt/bastilla/releases i restartuje usługi systemd.',
      content: readDeployFile('rollback.sh', '# Brak deploy/rollback.sh'),
    },
    {
      id: 'cloud-init',
      filename: 'cloud-init.yaml',
      title: 'Cloud-Init — Debian 13 Trixie (ebon-hawk-28)',
      description:
        'Konfiguracja początkowa VM amd64: hostname ebon-hawk-28, konto bastilla-agent, hardening OpenSSH, trwały journald i katalogi SYSTEM 2810.',
      content: readDeployFile('cloud-init.yaml', '# Brak deploy/cloud-init.yaml'),
    },
    {
      id: 'systemd-units',
      filename: 'bastilla-units.conf',
      title: 'Usługi systemd 24/7 (systemd + XFCE/noVNC)',
      description:
        'Definicje bastilla-backend, bastilla-agent, bastilla-mcp, bastilla-scheduler, bastilla-monitor, bastilla-vnc i bastilla-novnc na ebon_hawk_28.',
      content: readDeployFile('systemd/bastilla-units.conf', '# Brak deploy/systemd/bastilla-units.conf'),
    },
    {
      id: 'docker-compose',
      filename: 'docker-compose.yml',
      title: 'Docker Compose (App + Reverse Proxy + opcjonalny local-llm)',
      description:
        'Niezależny stos kontenerowy umożliwiający uruchomienie aplikacji oraz opcjonalnego lokalnego runtime GPT-OSS poza AI Studio i Cloudflare.',
      content: readDeployFile('docker-compose.yml', '# Brak deploy/docker-compose.yml'),
    },
    {
      id: 'nginx-proxy',
      filename: 'nginx-bastilla.conf',
      title: 'Prywatny Reverse Proxy HTTPS + WebSocket + noVNC',
      description:
        'Konfiguracja Nginx z TLS, obsługą /ws/terminal, /novnc/ oraz opcjonalną listą dozwolonych adresów VPN (Tailscale / WireGuard).',
      content: readDeployFile('nginx-bastilla.conf', '# Brak deploy/nginx-bastilla.conf'),
    },
    {
      id: 'readme-migration',
      filename: 'README_MIGRATION.md',
      title: 'Dokumentacja migracji i lista sekretów (ebon_hawk_28)',
      description:
        'Pełna instrukcja przeniesienia SYSTEM 2810 na ebon_hawk_28 wraz z listą wymaganych sekretów i procedurą eksportu danych.',
      content: readDeployFile('README_MIGRATION.md', '# Brak deploy/README_MIGRATION.md'),
    },
  ];
}
