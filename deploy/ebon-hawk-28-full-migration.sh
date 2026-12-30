#!/usr/bin/env bash
# ==============================================================================
# SYSTEM 2810 — Unified All-in-One Migration & Hybrid SSH+MCP Setup for ebon_hawk_28
# Run directly on your external ebon_hawk_28 Debian 13 Trixie machine (as root):
#   sudo bash deploy/ebon-hawk-28-full-migration.sh
#
# Performs in one atomic run:
#   1) Migrates & builds the entire SYSTEM 2810 project in /opt/bastilla/current
#   2) Migrates Bastilla Mitek into /opt/ebon_hawk_28/private/bastilla_mitek (0700)
#      STRICTLY OUTSIDE the Git repository & GitHub Auto-Sync
#   3) Configures SSH Ed25519 + AllowTcpForwarding + MCP + Hybrid SSH->MCP tunnel
#   4) Applies all ebon_hawk_28 hardware upgrades (cgroups v2, 16K 120Hz, BBR, vLLM)
#   5) Starts systemd services and prints the exact Secrets to paste into AI Studio
# ==============================================================================
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Uruchom jako root na statku ebon_hawk_28: sudo bash deploy/ebon-hawk-28-full-migration.sh" >&2
  exit 1
fi

REPO_URL="${BASTILLA_REPO_URL:-https://github.com/u6930438163-code/2809.git}"
BRANCH="${BASTILLA_BRANCH:-main}"
APP_DIR="/opt/bastilla/current"
VAULT_DIR="/opt/ebon_hawk_28/private/bastilla_mitek"
DATA_DIR="/var/lib/bastilla"
ENV_FILE="/etc/bastilla/env"
LEGACY_ENV_FILE="/etc/bastilla/bastilla.env"

echo "=== [1/6] Synchronizacja projektu SYSTEM 2810 na statek ebon_hawk_28 ==="
mkdir -p /opt/bastilla "${DATA_DIR}" /etc/bastilla /var/log/bastilla
if [[ -d "${APP_DIR}/.git" ]]; then
  git -C "${APP_DIR}" fetch origin "${BRANCH}" || true
  git -C "${APP_DIR}" checkout "${BRANCH}" || true
  git -C "${APP_DIR}" pull --ff-only origin "${BRANCH}" || true
elif [[ -f "$(pwd)/package.json" && "$(pwd)" != "${APP_DIR}" ]]; then
  mkdir -p "${APP_DIR}"
  tar --exclude=node_modules --exclude=.git --exclude=private --exclude=.playwright-cli --exclude='*.tar.gz' -cf - -C "$(pwd)" . | tar -xf - -C "${APP_DIR}"
elif [[ ! -d "${APP_DIR}" || ! -f "${APP_DIR}/package.json" ]]; then
  git clone --branch "${BRANCH}" "${REPO_URL}" "${APP_DIR}"
fi

# Guarantee Bastilla Mitek is completely absent from any synced Git tree on ebon_hawk_28
if [[ -d "${APP_DIR}/.git" ]]; then
  git -C "${APP_DIR}" rm --cached -f --ignore-unmatch server/bastillaMitek.ts >/dev/null 2>&1 || true
fi
rm -f "${APP_DIR}/server/bastillaMitek.ts"
rm -rf "${APP_DIR}/private"

echo "=== [2/6] Budowanie wersji produkcyjnej SYSTEM 2810 ==="
cd "${APP_DIR}"
npm ci --no-audit --no-fund
npm run build

echo "=== [3/6] Konfiguracja SSH Ed25519, MCP oraz Hybrydy SSH+MCP ==="
bash "${APP_DIR}/deploy/setup-ebon-hawk-28-ssh-mcp-hybrid.sh"

# Ensure canonical /etc/bastilla/env has all runtime keys & symlink bastilla.env -> env
touch "${ENV_FILE}"
chmod 640 "${ENV_FILE}"
if ! grep -q '^NODE_ENV=' "${ENV_FILE}"; then
  echo "NODE_ENV=production" >> "${ENV_FILE}"
fi
if ! grep -q '^PORT=' "${ENV_FILE}"; then
  echo "PORT=3000" >> "${ENV_FILE}"
fi
if ! grep -q '^BASTILLA_DB_PATH=' "${ENV_FILE}"; then
  echo "BASTILLA_DB_PATH=${DATA_DIR}/system2810.sqlite" >> "${ENV_FILE}"
fi
if ! grep -q '^OPERATOR_TOKEN=' "${ENV_FILE}"; then
  echo "OPERATOR_TOKEN=$(openssl rand -hex 32)" >> "${ENV_FILE}"
fi
if ! grep -q '^EBON_HAWK_28_PRIVATE_AGENT_DIR=' "${ENV_FILE}"; then
  echo "EBON_HAWK_28_PRIVATE_AGENT_DIR=${VAULT_DIR}" >> "${ENV_FILE}"
fi
if [[ ! -L "${LEGACY_ENV_FILE}" ]]; then
  if [[ -f "${LEGACY_ENV_FILE}" ]]; then
    grep -vFf <(cut -d= -f1 "${ENV_FILE}" | sed 's/^/^/;s/$/=/') "${LEGACY_ENV_FILE}" >> "${ENV_FILE}" 2>/dev/null || true
    rm -f "${LEGACY_ENV_FILE}"
  fi
  ln -sf "${ENV_FILE}" "${LEGACY_ENV_FILE}"
fi

echo "=== [4/6] Suwerenna migracja Bastilla Mitek poza GitHub (${VAULT_DIR}) ==="
bash "${APP_DIR}/deploy/ebon-hawk-28-sovereign-agent.sh"

echo "=== [5/6] Aktywacja dynamicznej alokacji zasobów, grafiki 16K 120Hz i usług systemd ==="
bash "${APP_DIR}/deploy/ebon-hawk-28-ship-upgrades.sh"

cat >/etc/systemd/system/bastilla-backend.service <<EOF
[Unit]
Description=Bastilla OS SYSTEM 2810 Backend (ebon_hawk_28)
After=network-online.target bastilla-resource-governor.service
Wants=network-online.target

[Service]
Type=simple
Slice=bastilla.slice
WorkingDirectory=${APP_DIR}
EnvironmentFile=-${ENV_FILE}
EnvironmentFile=-${LEGACY_ENV_FILE}
ExecStart=/usr/bin/env npm run start
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

chown -R bastilla-agent:bastilla-agent /opt/bastilla "${DATA_DIR}" /var/log/bastilla 2>/dev/null || true
chown root:bastilla-agent "${ENV_FILE}" 2>/dev/null || true
chmod 640 "${ENV_FILE}"
systemctl daemon-reload
systemctl enable --now bastilla-backend.service
systemctl restart bastilla-backend.service
sleep 3

echo "=== [6/6] Weryfikacja na żywo SSH + MCP + Hybryda + Suwerenna Bastilla Mitek ==="
curl -fsS http://127.0.0.1:3000/api/health
echo ""

MCP_TOKEN_VAL="$(grep -E '^MCP_WRITE_TOKEN=' "${ENV_FILE}" | tail -n 1 | cut -d= -f2-)"
OPERATOR_TOKEN_VAL="$(grep -E '^OPERATOR_TOKEN=' "${ENV_FILE}" | tail -n 1 | cut -d= -f2-)"
HOST_GUESS="$(hostname -I 2>/dev/null | awk '{print $1}')"
HOST_GUESS="${HOST_GUESS:-<WPISZ_PUBLICZNY_IP_LUB_DOMENE_EBON_HAWK_28>}"

curl -fsS -X POST http://127.0.0.1:3000/api/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer ${MCP_TOKEN_VAL}" \
  -d '{"jsonrpc":"2.0","id":2810,"method":"initialize","params":{}}' >/dev/null && \
  echo "[OK] Zdalny MCP JSON-RPC 2.0 na ebon_hawk_28 aktywny!"

echo ""
echo "========================================================================"
echo "MIGRACJA I KONFIGURACJA HYBRYDY ZAKOŃCZONE NA STATKU EBON_HAWK_28."
echo "Wklej poniższe zmienne do Google AI Studio -> Settings -> Secrets:"
echo "========================================================================"
echo "OPERATOR_TOKEN=${OPERATOR_TOKEN_VAL}"
echo "EBON_HAWK_28_HOST=${HOST_GUESS}"
echo "EBON_HAWK_28_SSH_USER=bastilla-agent"
echo "EBON_HAWK_28_SSH_PORT=22"
echo "EBON_HAWK_28_BRIDGE_MODE=hybrid"
echo "EBON_HAWK_28_MCP_REMOTE_PORT=3000"
echo "EBON_HAWK_28_MCP_URL=http://${HOST_GUESS}:3000/api/mcp"
echo "EBON_HAWK_28_MCP_TOKEN=${MCP_TOKEN_VAL}"
echo "EBON_HAWK_28_AGENT_URL=http://${HOST_GUESS}:3000/api/subagent/dispatch/command"
echo "EBON_HAWK_28_NOVNC_URL=https://${HOST_GUESS}/novnc/vnc.html?autoconnect=true"
echo "EBON_HAWK_28_SSH_PRIVATE_KEY:"
cat /etc/bastilla/ssh/ebon_hawk_28_ed25519
echo "========================================================================"
