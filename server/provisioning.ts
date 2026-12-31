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
      id: 'bastilla-1-create-vm',
      filename: 'bastilla_1/create-bastilla-1-vm.sh',
      title: 'Tworzenie VM bastilla_1 (Ebon Hawk Class · KVM Debian 13 + Migracja SYSTEM 2810)',
      description:
        'Skrypt KVM/libvirt tworzący niezależną VM Debian 13 Trixie (bastilla_1), konfigurujący cloud-init z uprawnieniami administratora dla bastilla-agent, przenoszący projekt i uruchamiający usługi autonomiczne 24/7 (z jawną blokadą przy braku /dev/kvm).',
      content: readDeployFile(
        'bastilla_1/create-bastilla-1-vm.sh',
        '# Brak deploy/bastilla_1/create-bastilla-1-vm.sh'
      ),
    },
    {
      id: 'bastilla-1-cloud-init',
      filename: 'bastilla_1/cloud-init.yaml',
      title: 'Cloud-Init — Debian 13 Trixie (bastilla_1 Sovereign Fleet Commander)',
      description:
        'Konfiguracja początkowa VM bastilla_1: hostname bastilla-1, użytkownik bastilla-agent (sudoers admin), SSH Ed25519 + AllowTcpForwarding, izolowany sejf /opt/bastilla_1/private/bastilla_mitek oraz noVNC.',
      content: readDeployFile(
        'bastilla_1/cloud-init.yaml',
        '# Brak deploy/bastilla_1/cloud-init.yaml'
      ),
    },
    {
      id: 'ebon-hawk-28-full-migration',
      filename: 'ebon-hawk-28-full-migration.sh',
      title: 'Pełna migracja projektu + Bastilla Mitek + SSH/MCP/Hybryda (1 komenda)',
      description:
        'Kompleksowy skrypt na ebon_hawk_28: przenosi projekt do /opt/bastilla/current, izoluje Bastilla Mitek w /opt/ebon_hawk_28/private/bastilla_mitek (0700, zero GitHub), konfiguruje SSH + MCP + Hybrydę oraz ulepszenia 16K 120Hz i drukuje gotowe Secrets.',
      content: readDeployFile(
        'ebon-hawk-28-full-migration.sh',
        '# Brak deploy/ebon-hawk-28-full-migration.sh'
      ),
    },
    {
      id: 'ebon-hawk-28-ssh-mcp-hybrid',
      filename: 'setup-ebon-hawk-28-ssh-mcp-hybrid.sh',
      title: 'Konfiguracja SSH + MCP + Hybryda (ebon_hawk_28)',
      description:
        'Konfiguruje na statku ebon_hawk_28 klucz SSH Ed25519, tunel AllowTcpForwarding dla Hybrydy SSH→MCP, trwały token MCP_WRITE_TOKEN w /etc/bastilla/env i drukuje gotowe zmienne do AI Studio Secrets.',
      content: readDeployFile(
        'setup-ebon-hawk-28-ssh-mcp-hybrid.sh',
        '# Brak deploy/setup-ebon-hawk-28-ssh-mcp-hybrid.sh'
      ),
    },
    {
      id: 'ebon-hawk-28-sovereign-agent',
      filename: 'ebon-hawk-28-sovereign-agent.sh',
      title: 'Suwerenna migracja subagenta na ebon_hawk_28 (poza GitHub)',
      description:
        'Instaluje prywatny sejf subagenta w /opt/ebon_hawk_28/private/bastilla_mitek (0700) całkowicie poza repozytorium Git i synchronizacją GitHub, z lokalnym szyfrowanym backupem.',
      content: readDeployFile(
        'ebon-hawk-28-sovereign-agent.sh',
        '# Brak deploy/ebon-hawk-28-sovereign-agent.sh'
      ),
    },
    {
      id: 'ebon-hawk-28-ship-upgrades',
      filename: 'ebon-hawk-28-ship-upgrades.sh',
      title: 'Pełne ulepszenie projektu na statku ebon_hawk_28 (All-in-One)',
      description:
        'Uruchamia cały pakiet optymalizacji na ebon_hawk_28: izolację prywatnego subagenta, dynamiczny governor CPU/GPU/RAM (30s), grafikę 16K 120Hz, strojenie jądra BBR/NVMe/SQLite i vLLM MAX.',
      content: readDeployFile(
        'ebon-hawk-28-ship-upgrades.sh',
        '# Brak deploy/ebon-hawk-28-ship-upgrades.sh'
      ),
    },
    {
      id: 'migrate-host-ebon-hawk-28',
      filename: 'migrate-host-to-ebon-hawk-28.sh',
      title: 'Migracja hostingu na ebon_hawk_28 (Full Cutover)',
      description:
        'Przenosi hosting SYSTEM 2810 bezpośrednio na zasoby VM ebon_hawk_28 (Debian 13): klonuje repozytorium, buduje aplikację, aktywuje dynamiczną alokację CPU/GPU/RAM oraz potok grafiki 16K 120Hz.',
      content: readDeployFile(
        'migrate-host-to-ebon-hawk-28.sh',
        '# Brak deploy/migrate-host-to-ebon-hawk-28.sh'
      ),
    },
    {
      id: 'ebon-hawk-28-dynamic-resources',
      filename: 'ebon-hawk-28-dynamic-resources.sh',
      title: 'Dynamiczna alokacja zasobów CPU/GPU/RAM (bastilla.slice)',
      description:
        'Konfiguruje cgroups v2 (bastilla.slice) oraz timer systemd (co 30s) na ebon_hawk_28: dynamicznie przydziela CPU, RAM, IO i pamięć GPU pomiędzy vLLM, grafikę 16K i backend z zachowaniem rezerwy bezpieczeństwa OS.',
      content: readDeployFile(
        'ebon-hawk-28-dynamic-resources.sh',
        '# Brak deploy/ebon-hawk-28-dynamic-resources.sh'
      ),
    },
    {
      id: 'ebon-hawk-28-graphics-16k',
      filename: 'graphics/ebon-hawk-28-16k-120hz.sh',
      title: 'Grafika 16K (15360x8640) 120FPS / 120Hz (ebon_hawk_28)',
      description:
        'Konfiguruje sprzętowy potok graficzny i streaming 15360x8640 @ 120Hz/120FPS (NVENC AV1/HEVC + Xorg/Vulkan/Sunshine/noVNC) z automatycznym bezpiecznym zejściem do 8K/4K/1080p gdy VRAM GPU jest mniejszy.',
      content: readDeployFile(
        'graphics/ebon-hawk-28-16k-120hz.sh',
        '# Brak deploy/graphics/ebon-hawk-28-16k-120hz.sh'
      ),
    },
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
    {
      id: 'vllm-setup-script',
      filename: 'vllm/setup-ebon-hawk-28-vllm.sh',
      title: 'Instalator vLLM GPU+CPU MAX (ebon_hawk_28)',
      description:
        'Jednopoleceniowy instalator serwera vLLM (model abliterated/uncensored) na ebon_hawk_28: generuje klucz API, uruchamia Docker/systemd na wszystkich GPU i rdzeniach CPU oraz wykonuje test /v1/models i /v1/chat/completions.',
      content: readDeployFile('vllm/setup-ebon-hawk-28-vllm.sh', '# Brak deploy/vllm/setup-ebon-hawk-28-vllm.sh'),
    },
    {
      id: 'vllm-entrypoint',
      filename: 'vllm/entrypoint-vllm-max.sh',
      title: 'Launcher vLLM Auto-Quantization (BF16/FP8/AWQ) + Max GPU/CPU',
      description:
        'Wykrywa wszystkie GPU NVIDIA i wszystkie rdzenie CPU, dobiera najlepszą kwantyzację (BF16 lossless -> FP8 -> AWQ/GPTQ Marlin), ustawia Tensor Parallelism, 95% VRAM i swap KV-cache w RAM.',
      content: readDeployFile('vllm/entrypoint-vllm-max.sh', '# Brak deploy/vllm/entrypoint-vllm-max.sh'),
    },
    {
      id: 'vllm-dockerfile',
      filename: 'vllm/Dockerfile.ebon-hawk-28',
      title: 'Dockerfile vLLM ebon_hawk_28 (vllm-openai:v0.10.2)',
      description:
        'Obraz kontenerowy vLLM OpenAI-compatible dla modelu abliterated z wbudowanym launcherem maksymalizującym zasoby GPU i CPU.',
      content: readDeployFile('vllm/Dockerfile.ebon-hawk-28', '# Brak deploy/vllm/Dockerfile.ebon-hawk-28'),
    },
    {
      id: 'vllm-compose',
      filename: 'vllm/docker-compose.ebon-hawk-28.yml',
      title: 'Docker Compose vLLM (All GPUs + 32GB SHM + memlock)',
      description:
        'Stos Docker Compose dla ebon_hawk_28 z pełną rezerwacją GPU NVIDIA, wspólną pamięcią IPC/SHM, trwałym cache Hugging Face i healthcheckiem /v1/models.',
      content: readDeployFile('vllm/docker-compose.ebon-hawk-28.yml', '# Brak deploy/vllm/docker-compose.ebon-hawk-28.yml'),
    },
    {
      id: 'vllm-systemd',
      filename: 'vllm/vllm-ebon-hawk-28.service',
      title: 'Usługa systemd vLLM (ebon_hawk_28 · Nice=-10)',
      description:
        'Jednostka systemd Debian 13 Trixie utrzymująca serwer vLLM 24/7 z priorytetem CPU, nieograniczonym memlock i ładowaniem sekretów z /etc/bastilla/vllm.env.',
      content: readDeployFile('vllm/vllm-ebon-hawk-28.service', '# Brak deploy/vllm/vllm-ebon-hawk-28.service'),
    },
    {
      id: 'cloudflare-system-2810-setup',
      filename: 'cloudflare/setup-cloudflare-hosting.sh',
      title: 'Wdrożenie Cloudflare Worker system-2810 (Free Tier)',
      description:
        'Skrypt budujący aplikację i wdrażający Workera system-2810 wraz z Durable Object SQLite i synchronizacją sekretów bez aktywowania płatnych usług.',
      content: readDeployFile(
        'cloudflare/setup-cloudflare-hosting.sh',
        '# Brak deploy/cloudflare/setup-cloudflare-hosting.sh'
      ),
    },
    {
      id: 'cloudflare-tunnel-config',
      filename: 'cloudflare/cloudflared-config.yml',
      title: 'Konfiguracja Cloudflare Tunnel (ORIGIN_2809_URL fallback)',
      description:
        'Opcjonalna konfiguracja cloudflared łącząca Cloudflare Worker system-2810 z niezależnym hostem Node / vLLM / PDF / SSH bez otwierania portów.',
      content: readDeployFile(
        'cloudflare/cloudflared-config.yml',
        '# Brak deploy/cloudflare/cloudflared-config.yml'
      ),
    },
    {
      id: 'oracle-migrate-script',
      filename: 'oracle/migrate-oracle-instance.sh',
      title: 'Instalator Oracle Cloud Always Free (ARM64 Ampere A1 / AMD64 Micro)',
      description:
        'Idempotentny skrypt dla Debian/Ubuntu/Oracle Linux: tworzy swap na małych VM, instaluje Node 22 + Nginx + systemd, otwiera firewall OCI i uruchamia SYSTEM 2810.',
      content: readDeployFile(
        'oracle/migrate-oracle-instance.sh',
        '# Brak deploy/oracle/migrate-oracle-instance.sh'
      ),
    },
    {
      id: 'oracle-cloud-init',
      filename: 'oracle/cloud-init-oracle-debian13.yaml',
      title: 'Cloud-Init User-Data — Oracle Cloud (OCI Always Free)',
      description:
        'Szablon Cloud-Init do wklejenia przy tworzeniu instancji w konsoli OCI (konto bastilla-agent, Node 22, Nginx, firewall OCI, repozytorium 2809/main).',
      content: readDeployFile(
        'oracle/cloud-init-oracle-debian13.yaml',
        '# Brak deploy/oracle/cloud-init-oracle-debian13.yaml'
      ),
    },
    {
      id: 'oracle-readme',
      filename: 'oracle/README_ORACLE.md',
      title: 'Instrukcja migracji do Oracle Cloud Always Free (Krok po kroku)',
      description:
        'Przewodnik utworzenia darmowej instancji OCI Always Free, konfiguracji reguł VCN/iptables oraz uruchomienia migracji 1-kliknięciem lub ręcznie.',
      content: readDeployFile('oracle/README_ORACLE.md', '# Brak deploy/oracle/README_ORACLE.md'),
    },
  ];
}
