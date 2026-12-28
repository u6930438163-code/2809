#!/usr/bin/env bash
set -euo pipefail

# Bastilla OS / SYSTEM 2810 — Credential & Bridge Provisioner for ebon_hawk_28 (Debian 13 Trixie)
# Run directly on the external ebon_hawk_28 Debian 13 machine (as root / sudo).
# Generates fresh cryptographic SSH ed25519 keys + MCP bearer token locally on the host
# and prints the exact variable names for Google AI Studio Secrets (never uploaded automatically).

if [ "$(id -u)" -ne 0 ]; then
  echo "BLAD: Uruchom jako root: sudo bash deploy/setup-ebon-hawk-28-credentials.sh" >&2
  exit 1
fi

SSH_USER="bastilla-agent"
KEY_DIR="/etc/bastilla/ssh"
PRIV_KEY="${KEY_DIR}/ebon_hawk_28_ed25519"
PUB_KEY="${PRIV_KEY}.pub"
ENV_FILE="/etc/bastilla/env"

echo "[1/5] Weryfikacja uzytkownika ${SSH_USER} i katalogow na ebon_hawk_28..."
if ! id "${SSH_USER}" >/dev/null 2>&1; then
  useradd -m -s /bin/bash -G systemd-journal "${SSH_USER}"
fi
mkdir -p "/home/${SSH_USER}/.ssh" "${KEY_DIR}" /etc/bastilla
chmod 700 "/home/${SSH_USER}/.ssh" "${KEY_DIR}"

echo "[2/5] Generowanie dedykowanego klucza SSH Ed25519 dla mostu AI Studio <-> ebon_hawk_28..."
if [ ! -f "${PRIV_KEY}" ]; then
  ssh-keygen -t ed25519 -N "" -C "bastilla-system2810@ebon-hawk-28" -f "${PRIV_KEY}"
fi
grep -qxFf "${PUB_KEY}" "/home/${SSH_USER}/.ssh/authorized_keys" 2>/dev/null || \
  cat "${PUB_KEY}" >> "/home/${SSH_USER}/.ssh/authorized_keys"
chown -R "${SSH_USER}:${SSH_USER}" "/home/${SSH_USER}/.ssh"
chmod 600 "/home/${SSH_USER}/.ssh/authorized_keys" "${PRIV_KEY}"

echo "[3/5] Konfiguracja OpenSSH daemon..."
if command -v systemctl >/dev/null 2>&1; then
  systemctl enable --now ssh || systemctl enable --now sshd || true
fi

echo "[4/5] Generowanie losowego tokenu MCP (EBON_HAWK_28_MCP_TOKEN)..."
MCP_TOKEN="$(openssl rand -hex 32)"
HOST_GUESS="$(hostname -I 2>/dev/null | awk '{print $1}')"
if [ -z "${HOST_GUESS}" ]; then
  HOST_GUESS="<WPISZ_PUBLICZNY_IP_LUB_DOMENE_TAILSCALE>"
fi

touch "${ENV_FILE}"
chmod 640 "${ENV_FILE}"
chown root:"${SSH_USER}" "${ENV_FILE}"

echo "[5/5] GOTOWE. Skopiuj poniższe zmienne do Google AI Studio -> Settings -> Secrets:"
echo "========================================================================"
echo "EBON_HAWK_28_HOST=${HOST_GUESS}"
echo "EBON_HAWK_28_SSH_USER=${SSH_USER}"
echo "EBON_HAWK_28_SSH_PORT=22"
echo "EBON_HAWK_28_MCP_URL=http://${HOST_GUESS}:3000/api/mcp"
echo "EBON_HAWK_28_MCP_TOKEN=${MCP_TOKEN}"
echo "EBON_HAWK_28_NOVNC_URL=https://${HOST_GUESS}/novnc/vnc.html?autoconnect=true"
echo "EBON_HAWK_28_SSH_PRIVATE_KEY (wklej cala zawartosc ponizej):"
echo "------------------------------------------------------------------------"
cat "${PRIV_KEY}"
echo "========================================================================"
