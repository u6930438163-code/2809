#!/usr/bin/env bash
set -euo pipefail

# Bastilla OS / SYSTEM 2810 — Credential & Hybrid SSH+MCP Provisioner for ebon_hawk_28 (Debian 13 Trixie)
# Run directly on the external ebon_hawk_28 machine (as root / sudo).
# Configures SSH Ed25519 key auth + AllowTcpForwarding local (for Hybrid SSH→MCP tunneling),
# persists MCP_WRITE_TOKEN & EBON_HAWK_28_MCP_TOKEN into /etc/bastilla/env,
# and prints the exact ready-to-paste variables for Google AI Studio Secrets.

if [ "$(id -u)" -ne 0 ]; then
  echo "BLAD: Uruchom jako root: sudo bash deploy/setup-ebon-hawk-28-credentials.sh" >&2
  exit 1
fi

SSH_USER="bastilla-agent"
KEY_DIR="/etc/bastilla/ssh"
PRIV_KEY="${KEY_DIR}/ebon_hawk_28_ed25519"
PUB_KEY="${PRIV_KEY}.pub"
ENV_FILE="/etc/bastilla/env"
SSHD_DROPIN="/etc/ssh/sshd_config.d/90-ebon-hawk-28-hybrid.conf"

echo "[1/6] Weryfikacja użytkownika ${SSH_USER} i katalogów na ebon_hawk_28..."
if ! id "${SSH_USER}" >/dev/null 2>&1; then
  useradd -m -s /bin/bash -G systemd-journal "${SSH_USER}"
fi
mkdir -p "/home/${SSH_USER}/.ssh" "${KEY_DIR}" /etc/bastilla /etc/ssh/sshd_config.d
chmod 700 "/home/${SSH_USER}/.ssh" "${KEY_DIR}"

echo "[2/6] Generowanie dedykowanego klucza SSH Ed25519 dla mostu AI Studio <-> ebon_hawk_28..."
if [ ! -f "${PRIV_KEY}" ]; then
  ssh-keygen -t ed25519 -N "" -C "bastilla-system2810@ebon-hawk-28" -f "${PRIV_KEY}"
fi
grep -qxFf "${PUB_KEY}" "/home/${SSH_USER}/.ssh/authorized_keys" 2>/dev/null || \
  cat "${PUB_KEY}" >> "/home/${SSH_USER}/.ssh/authorized_keys"
chown -R "${SSH_USER}:${SSH_USER}" "/home/${SSH_USER}/.ssh"
chmod 600 "/home/${SSH_USER}/.ssh/authorized_keys" "${PRIV_KEY}"

echo "[3/6] Konfiguracja OpenSSH (klucz publiczny + AllowTcpForwarding local dla Hybrydy SSH→MCP)..."
cat > "${SSHD_DROPIN}" <<EOF
Match User ${SSH_USER}
  PubkeyAuthentication yes
  PasswordAuthentication no
  AllowTcpForwarding local
  PermitOpen 127.0.0.1:3000 127.0.0.1:8100 127.0.0.1:6080
  X11Forwarding no
EOF
chmod 644 "${SSHD_DROPIN}"
if command -v sshd >/dev/null 2>&1; then
  sshd -t
fi
if command -v systemctl >/dev/null 2>&1; then
  systemctl enable --now ssh || systemctl enable --now sshd || true
  systemctl reload ssh || systemctl reload sshd || true
fi

echo "[4/6] Zapis trwałego tokenu MCP_WRITE_TOKEN i trybu hybrid w ${ENV_FILE}..."
touch "${ENV_FILE}"
chmod 640 "${ENV_FILE}"
chown root:"${SSH_USER}" "${ENV_FILE}"

EXISTING_TOKEN="$(grep -E '^MCP_WRITE_TOKEN=' "${ENV_FILE}" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '"' || true)"
if [ -n "${EXISTING_TOKEN}" ] && [ "${#EXISTING_TOKEN}" -ge 32 ]; then
  MCP_TOKEN="${EXISTING_TOKEN}"
else
  MCP_TOKEN="$(openssl rand -hex 32)"
  grep -vE '^(MCP_WRITE_TOKEN|EBON_HAWK_28_MCP_TOKEN|EBON_HAWK_28_BRIDGE_MODE|EBON_HAWK_28_MCP_REMOTE_PORT)=' "${ENV_FILE}" > "${ENV_FILE}.tmp" || true
  {
    cat "${ENV_FILE}.tmp"
    echo "MCP_WRITE_TOKEN=${MCP_TOKEN}"
    echo "EBON_HAWK_28_MCP_TOKEN=${MCP_TOKEN}"
    echo "EBON_HAWK_28_BRIDGE_MODE=hybrid"
    echo "EBON_HAWK_28_MCP_REMOTE_PORT=3000"
  } > "${ENV_FILE}"
  rm -f "${ENV_FILE}.tmp"
  chmod 640 "${ENV_FILE}"
  chown root:"${SSH_USER}" "${ENV_FILE}"
fi

echo "[5/6] Restart usługi bastilla-backend (jeśli zainstalowana) i test lokalnego MCP..."
if command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files | grep -q '^bastilla-backend\.service'; then
  systemctl restart bastilla-backend.service || true
  sleep 2
fi

HOST_GUESS="$(hostname -I 2>/dev/null | awk '{print $1}')"
if [ -z "${HOST_GUESS}" ]; then
  HOST_GUESS="<WPISZ_PUBLICZNY_IP_LUB_DOMENE_TAILSCALE>"
fi

if curl -fsS -X POST http://127.0.0.1:3000/api/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ${MCP_TOKEN}" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' >/dev/null 2>&1; then
  echo "  [OK] Lokalny MCP JSON-RPC 2.0 (127.0.0.1:3000/api/mcp) odpowiedział pozytywnie."
else
  echo "  [INFO] Uruchom najpierw serwer SYSTEM 2810 (bash deploy/install.sh), aby aktywować port 3000."
fi

echo "[6/6] GOTOWE. Wklej poniższe zmienne w Google AI Studio -> Settings -> Secrets:"
echo "========================================================================"
echo "EBON_HAWK_28_HOST=${HOST_GUESS}"
echo "EBON_HAWK_28_SSH_USER=${SSH_USER}"
echo "EBON_HAWK_28_SSH_PORT=22"
echo "EBON_HAWK_28_BRIDGE_MODE=hybrid"
echo "EBON_HAWK_28_MCP_REMOTE_PORT=3000"
echo "EBON_HAWK_28_MCP_URL=http://${HOST_GUESS}:3000/api/mcp"
echo "EBON_HAWK_28_MCP_TOKEN=${MCP_TOKEN}"
echo "EBON_HAWK_28_NOVNC_URL=https://${HOST_GUESS}/novnc/vnc.html?autoconnect=true"
echo "EBON_HAWK_28_SSH_PRIVATE_KEY (wklej całą zawartość poniżej):"
echo "------------------------------------------------------------------------"
cat "${PRIV_KEY}"
echo "========================================================================"
