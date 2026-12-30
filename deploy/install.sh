#!/usr/bin/env bash
set -euo pipefail

# Bastilla OS / SYSTEM 2810 — Full Host Bootstrap for Debian 13 Trixie (ebon_hawk_28 / ebon-hawk-28)
# Preserves existing disks/data; creates isolated persistent directories under /opt/bastilla & /var/lib/bastilla.

if [ "$(id -u)" -ne 0 ]; then
  echo "BŁĄD: Uruchom install.sh jako root (sudo)." >&2
  exit 1
fi

echo "[1/8] Weryfikacja systemu Debian 13 Trixie..."
. /etc/os-release || true
if [ "${VERSION_ID:-}" != "13" ] && [ "${VERSION_CODENAME:-}" != "trixie" ]; then
  echo "OSTRZEŻENIE: Wykryto ${PRETTY_NAME:-unknown} zamiast Debian 13 Trixie."
fi

echo "[2/8] Tworzenie dedykowanego konta bastilla-agent..."
if ! id bastilla-agent >/dev/null 2>&1; then
  useradd -m -s /bin/bash -G systemd-journal bastilla-agent
fi

echo "[3/8] Tworzenie trwałych katalogów SYSTEM 2810..."
mkdir -p \
  /opt/bastilla/frontend \
  /opt/bastilla/backend \
  /opt/bastilla/agents \
  /opt/bastilla/mcp \
  /opt/bastilla/ars360 \
  /opt/bastilla/releases \
  /var/lib/bastilla/backups \
  /var/log/bastilla \
  /etc/bastilla

echo "[4/8] Instalacja pakietów systemowych i narzędzi..."
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
  bash zsh python3 python3-venv python3-pip \
  git gh curl wget jq htop btop tmux iproute2 net-tools \
  sqlite3 postgresql nginx docker.io build-essential pkg-config \
  xfce4 xfce4-goodies xterm chromium novnc websockify tigervnc-standalone-server \
  unattended-upgrades systemd-timesyncd openssh-server ca-certificates

echo "[5/8] Instalacja Node.js LTS (22.x) jeśli brak lub starszy..."
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v\([0-9]*\).*/\1/')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

echo "[6/8] Konfiguracja Python venv (FastAPI / Uvicorn / MCP)..."
python3 -m venv /opt/bastilla/mcp/venv
/opt/bastilla/mcp/venv/bin/pip install --upgrade pip
/opt/bastilla/mcp/venv/bin/pip install fastapi uvicorn httpx pydantic

echo "[7/8] Konfiguracja uprawnień i hosta..."
hostnamectl set-hostname ebon-hawk-28 || true
chown -R bastilla-agent:bastilla-agent /opt/bastilla /var/lib/bastilla /var/log/bastilla
chmod 750 /etc/bastilla
chown root:bastilla-agent /etc/bastilla

echo "[8/8] Włączanie podstawowych usług systemowych..."
systemctl enable --now systemd-timesyncd unattended-upgrades nginx docker

echo "Gotowe. Wypełnij /etc/bastilla/env i uruchom deploy.sh."
