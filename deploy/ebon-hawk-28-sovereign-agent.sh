#!/usr/bin/env bash
# ==============================================================================
# SYSTEM 2810 — Sovereign Private Subagent Migration onto ebon_hawk_28
# Installs the private subagent vault STRICTLY OUTSIDE the GitHub repository:
#   - Vault:   /opt/ebon_hawk_28/private/bastilla_mitek  (chmod 0700)
#   - Storage: /var/lib/ebon_hawk_28/private_agent       (chmod 0700)
#   - Secrets: /etc/ebon_hawk_28/agent.env               (chmod 0600)
#   - Backups: /var/backups/ebon_hawk_28_private         (chmod 0700)
# Guaranteed zero Git tracking and zero GitHub synchronization.
# ==============================================================================
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Uruchom jako root na statku ebon_hawk_28: sudo bash deploy/ebon-hawk-28-sovereign-agent.sh" >&2
  exit 1
fi

VAULT_DIR="/opt/ebon_hawk_28/private/bastilla_mitek"
DATA_DIR="/var/lib/ebon_hawk_28/private_agent"
BACKUP_DIR="/var/backups/ebon_hawk_28_private"
ENV_FILE="/etc/ebon_hawk_28/agent.env"
APP_REPO_DIR="/opt/bastilla/current"

echo "=== [1/5] Tworzenie odizolowanego sejfu suwerennego (poza repozytorium Git) ==="
install -d -m 0700 /opt/ebon_hawk_28 /opt/ebon_hawk_28/private "${VAULT_DIR}" "${DATA_DIR}" "${BACKUP_DIR}" /etc/ebon_hawk_28

if [[ -f /tmp/ebon-hawk-28-private-agent.json ]]; then
  install -m 0600 /tmp/ebon-hawk-28-private-agent.json "${VAULT_DIR}/manifest.json"
  rm -f /tmp/ebon-hawk-28-private-agent.json
elif [[ ! -f "${VAULT_DIR}/manifest.json" ]]; then
  cat >"${VAULT_DIR}/manifest.json" <<'JSON'
{
  "agentName": "Bastilla Mitek",
  "agentRole": "PROJECT_LEAD",
  "primaryModel": "gpt-oss-20b",
  "fallbackModel": "gemini-3.5-flash-lite",
  "targetHost": "ebon_hawk_28",
  "targetSystem": "Debian 13 Trixie",
  "project": "SYSTEM_2810",
  "githubSyncExcluded": true,
  "sovereignInstallDir": "/opt/ebon_hawk_28/private/bastilla_mitek"
}
JSON
  chmod 0600 "${VAULT_DIR}/manifest.json"
fi

echo "=== [2/5] Konfiguracja prywatnych zmiennych środowiskowych na ebon_hawk_28 ==="
if [[ ! -f "${ENV_FILE}" ]]; then
  AGENT_TOKEN="$(openssl rand -hex 32)"
  cat >"${ENV_FILE}" <<ENV
EBON_HAWK_28_PRIVATE_AGENT_DIR=${VAULT_DIR}
EBON_HAWK_28_AGENT_TOKEN=${AGENT_TOKEN}
EBON_HAWK_28_AGENT_DB=${DATA_DIR}/memory.sqlite
VLLM_BASE_URL=http://127.0.0.1:8000/v1
VLLM_EXCLUSIVE_MODE=auto
ENV
  chmod 0600 "${ENV_FILE}"
fi

# Inject private vault path into /etc/bastilla/env & bastilla.env so backend loads it locally without Git tracking
for target_env in /etc/bastilla/env /etc/bastilla/bastilla.env; do
  if [[ -f "${target_env}" || -L "${target_env}" ]]; then
    if ! grep -q '^EBON_HAWK_28_PRIVATE_AGENT_DIR=' "${target_env}" 2>/dev/null; then
      echo "EBON_HAWK_28_PRIVATE_AGENT_DIR=${VAULT_DIR}" >> "${target_env}"
    fi
  fi
done

echo "=== [3/5] Weryfikacja wykluczenia z repozytorium GitHub (${APP_REPO_DIR}) ==="
if [[ -d "${APP_REPO_DIR}/.git" ]]; then
  git -C "${APP_REPO_DIR}" rm --cached -f --ignore-unmatch server/bastillaMitek.ts >/dev/null 2>&1 || true
  rm -rf "${APP_REPO_DIR}/private" 2>/dev/null || true
  echo "[OK] Repozytorium Git w ${APP_REPO_DIR} oczyszczone z plików prywatnego subagenta."
fi

echo "=== [4/5] Codzienna lokalna kopia zapasowa sejfu (bez GitHub) ==="
cat >/etc/systemd/system/ebon-hawk-28-vault-backup.service <<EOF
[Unit]
Description=Local-only private subagent vault backup on ebon_hawk_28

[Service]
Type=oneshot
ExecStart=/bin/sh -c 'tar -czf ${BACKUP_DIR}/vault-\$(date -u +%%Y%%m%%d-%%H%%M%%S).tar.gz -C /opt/ebon_hawk_28/private bastilla_mitek && ls -1t ${BACKUP_DIR}/vault-*.tar.gz | tail -n +15 | xargs -r rm -f'
EOF

cat >/etc/systemd/system/ebon-hawk-28-vault-backup.timer <<'EOF'
[Unit]
Description=Daily local-only backup of ebon_hawk_28 private subagent vault

[Timer]
OnCalendar=daily
Persistent=true

[Install]
WantedBy=timers.target
EOF

echo "=== [5/5] Przeładowanie systemd i raport suwerenności ==="
systemctl daemon-reload
systemctl enable --now ebon-hawk-28-vault-backup.timer || true
systemctl restart bastilla-backend.service 2>/dev/null || true

echo "[OK] Prywatny subagent zmigrowany do ${VAULT_DIR} (0700) — całkowicie poza synchronizacją GitHub."
