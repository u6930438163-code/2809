#!/usr/bin/env bash
# ==============================================================================
# SYSTEM 2810 — Full Hosting Cutover to ebon_hawk_28 (Debian 13 Trixie)
# Migrates Bastilla OS hosting onto ebon_hawk_28 hardware with:
#   1) Dynamic CPU/GPU/RAM cgroups v2 governor (bastilla.slice)
#   2) 16K 120Hz / 120FPS GPU graphics & streaming pipeline
#   3) Dedicated vLLM GPU+CPU MAX engine
#   4) Production SYSTEM 2810 backend + health verification
# ==============================================================================
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Uruchom jako root na maszynie ebon_hawk_28: sudo bash deploy/migrate-host-to-ebon-hawk-28.sh" >&2
  exit 1
fi

REPO_URL="${BASTILLA_REPO_URL:-https://github.com/u6930438163-code/2809.git}"
BRANCH="${BASTILLA_BRANCH:-main}"
APP_DIR="/opt/bastilla/current"

echo "=== [1/6] Synchronizacja kodu SYSTEM 2810 na ebon_hawk_28 (${APP_DIR}) ==="
mkdir -p /opt/bastilla /var/lib/bastilla /etc/bastilla
if [[ -d "${APP_DIR}/.git" ]]; then
  git -C "${APP_DIR}" fetch origin "${BRANCH}"
  git -C "${APP_DIR}" checkout "${BRANCH}"
  git -C "${APP_DIR}" pull --ff-only origin "${BRANCH}"
else
  git clone --branch "${BRANCH}" "${REPO_URL}" "${APP_DIR}"
fi

echo "=== [2/6] Budowanie wersji produkcyjnej SYSTEM 2810 ==="
cd "${APP_DIR}"
npm ci --no-audit --no-fund
npm run build

echo "=== [3/6] Aktywacja dynamicznej alokacji zasobów CPU / GPU / RAM ==="
bash "${APP_DIR}/deploy/ebon-hawk-28-dynamic-resources.sh"

echo "=== [4/6] Konfiguracja grafiki 16K 120Hz / 120FPS (auto-negocjacja GPU) ==="
bash "${APP_DIR}/deploy/graphics/ebon-hawk-28-16k-120hz.sh"

echo "=== [5/6] Usługa produkcyjna bastilla-backend.service na ebon_hawk_28 ==="
ENV_FILE="/etc/bastilla/env"
LEGACY_ENV_FILE="/etc/bastilla/bastilla.env"
touch "${ENV_FILE}"
if [[ -f "${LEGACY_ENV_FILE}" && ! -L "${LEGACY_ENV_FILE}" ]]; then
  cat "${LEGACY_ENV_FILE}" >> "${ENV_FILE}"
  rm -f "${LEGACY_ENV_FILE}"
fi
if ! grep -q '^NODE_ENV=' "${ENV_FILE}"; then echo "NODE_ENV=production" >> "${ENV_FILE}"; fi
if ! grep -q '^PORT=' "${ENV_FILE}"; then echo "PORT=3000" >> "${ENV_FILE}"; fi
if ! grep -q '^BASTILLA_DB_PATH=' "${ENV_FILE}"; then echo "BASTILLA_DB_PATH=/var/lib/bastilla/system2810.sqlite" >> "${ENV_FILE}"; fi
if ! grep -q '^OPERATOR_TOKEN=' "${ENV_FILE}"; then echo "OPERATOR_TOKEN=$(openssl rand -hex 32)" >> "${ENV_FILE}"; fi
chmod 640 "${ENV_FILE}"
ln -sf "${ENV_FILE}" "${LEGACY_ENV_FILE}"

# Przenieś prywatnego subagenta całkowicie poza repozytorium GitHub
bash "${APP_DIR}/deploy/ebon-hawk-28-sovereign-agent.sh"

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

systemctl daemon-reload
systemctl enable --now bastilla-backend.service

echo "=== [6/6] Weryfikacja zdrowia hostingu na ebon_hawk_28 ==="
sleep 3
curl -fsS http://127.0.0.1:3000/api/health
echo ""
cat /etc/bastilla/resource-state.json 2>/dev/null || true
cat /etc/bastilla/graphics-state.json 2>/dev/null || true
echo "[OK] Hosting SYSTEM 2810 przeniesiony i uruchomiony na zasobach ebon_hawk_28."
