#!/usr/bin/env bash
# System 2809 / Statek 2809 — pełne wdrożenie hostingu Node/Vite/SQLite/MCP na serwerze Linux (>4 GB RAM).
# Domyślnie uruchamia się w trybie DRY-RUN (nie modyfikuje systemu).
# Użycie na serwerze docelowym (Debian 12 / Ubuntu 22.04+):
#   sudo bash scripts/deploy-ship-2809-host.sh
#   sudo bash scripts/deploy-ship-2809-host.sh --execute
#   sudo bash scripts/deploy-ship-2809-host.sh --execute --with-tunnel --with-vllm
#
# Zero sekretów w skrypcie: wszystkie tokeny wczytywane są z /etc/system-2809/env (chmod 0600).

set -euo pipefail

EXECUTE=0
WITH_TUNNEL=0
WITH_VLLM=0
SHIP_ID="2809"
REPO_DIR=""
REPO_URL="https://github.com/u6930438163-code/2809.git"
REPO_BRANCH="main"
APP_USER=""
PORT="3000"
HOST="127.0.0.1"
HEAP_MB=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --execute) EXECUTE=1 ;;
    --with-tunnel) WITH_TUNNEL=1 ;;
    --with-vllm) WITH_VLLM=1 ;;
    --ship-id) SHIP_ID="$2"; shift ;;
    --repo-dir) REPO_DIR="$2"; shift ;;
    --branch) REPO_BRANCH="$2"; shift ;;
    --app-user) APP_USER="$2"; shift ;;
    --port) PORT="$2"; shift ;;
    --heap-mb) HEAP_MB="$2"; shift ;;
    -h|--help)
      sed -n '2,10p' "$0"
      exit 0
      ;;
    *)
      echo "[!] Nieznany parametr: $1" >&2
      exit 1
      ;;
  esac
  shift
done

if ! [[ "$SHIP_ID" =~ ^[a-zA-Z0-9_-]+$ ]]; then
  echo "[!] Nieprawidłowy --ship-id: ${SHIP_ID}" >&2
  exit 1
fi
REPO_DIR="${REPO_DIR:-/opt/system-${SHIP_ID}}"
APP_USER="${APP_USER:-ship${SHIP_ID}}"
SERVICE_NAME="system-${SHIP_ID}"
ENV_DIR="/etc/system-${SHIP_ID}"
ENV_FILE="${ENV_DIR}/env"

run_cmd() {
  if [[ "$EXECUTE" -eq 1 ]]; then
    "$@"
  else
    echo "[DRY-RUN] $*"
  fi
}

echo "=== Hosting System 2809 -> Statek ${SHIP_ID} ==="
echo "Tryb: $([[ $EXECUTE -eq 1 ]] && echo 'EXECUTE' || echo 'DRY-RUN') | Katalog: ${REPO_DIR} | Usługa: ${SERVICE_NAME}.service | Port: ${HOST}:${PORT}"

# 1. Diagnostyka zasobów hosta
TOTAL_MEM_MB="$(awk '/MemTotal:/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)"
CPU_CORES="$(nproc 2>/dev/null || echo 1)"
echo "Zasoby hosta: ${TOTAL_MEM_MB} MiB RAM | ${CPU_CORES} vCPU"

if [[ -z "$HEAP_MB" ]]; then
  if [[ "$TOTAL_MEM_MB" -gt 2048 ]]; then
    HEAP_MB="$(( TOTAL_MEM_MB * 70 / 100 ))"
    if [[ "$HEAP_MB" -gt 32768 ]]; then HEAP_MB=32768; fi
  else
    HEAP_MB=1024
  fi
fi

if [[ "$TOTAL_MEM_MB" -gt 0 && "$TOTAL_MEM_MB" -le 4200 ]]; then
  echo "[!] Uwaga: wykryto <= 4 GiB RAM (${TOTAL_MEM_MB} MiB). Ten host nie zwiększa RAM względem sandboxa AI Studio." >&2
fi

if [[ "$EXECUTE" -eq 1 && "${EUID:-$(id -u)}" -ne 0 ]]; then
  echo "[!] Tryb --execute wymaga uprawnień root (sudo)." >&2
  exit 1
fi

# 2. Sprawdzenie Node.js >= 22
if ! command -v node >/dev/null 2>&1; then
  echo "[!] Brak Node.js. Zainstaluj Node.js 22 LTS przed uruchomieniem --execute." >&2
  [[ "$EXECUTE" -eq 1 ]] && exit 1
else
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
  echo "Wykryto Node.js v$(node -v | tr -d 'v')"
  if [[ "$NODE_MAJOR" -lt 22 ]]; then
    echo "[!] Wymagany jest Node.js >= 22 (obsługa node:sqlite). Obecna wersja: ${NODE_MAJOR}." >&2
    [[ "$EXECUTE" -eq 1 ]] && exit 1
  fi
fi

# 3. Użytkownik systemowy i katalogi (bezpieczniejsze uprawnienia)
if [[ "$EXECUTE" -eq 1 ]]; then
  if ! id -u "$APP_USER" >/dev/null 2>&1; then
    useradd --system --create-home --home-dir "/var/lib/${APP_USER}" --shell /usr/sbin/nologin "$APP_USER"
  fi
else
  echo "[DRY-RUN] useradd --system ${APP_USER} (jeśli nie istnieje)"
fi
run_cmd install -d -m 0700 -o "$APP_USER" -g "$APP_USER" "${REPO_DIR}/data"
run_cmd install -d -m 0700 -o root -g root "$ENV_DIR"

# 4. Kod aplikacji i build produkcyjny
if [[ ! -d "${REPO_DIR}/.git" ]]; then
  run_cmd git clone --branch "$REPO_BRANCH" "$REPO_URL" "$REPO_DIR"
else
  run_cmd git -C "$REPO_DIR" fetch origin "$REPO_BRANCH"
  run_cmd git -C "$REPO_DIR" pull --ff-only origin "$REPO_BRANCH"
fi

if [[ "$EXECUTE" -eq 1 ]]; then
  chown -R "${APP_USER}:${APP_USER}" "$REPO_DIR"
  chmod 0700 "${REPO_DIR}/data"
  su -s /bin/bash "$APP_USER" -c "cd '${REPO_DIR}' && npm install --no-audit --no-fund && npm run build"
else
  echo "[DRY-RUN] (cd '${REPO_DIR}' && npm install --no-audit --no-fund && npm run build)"
fi

# 5. Szablon pliku środowiskowego ${ENV_FILE} (nigdy nie nadpisuje istniejących sekretów)
if [[ ! -f "$ENV_FILE" ]]; then
  if [[ "$EXECUTE" -eq 1 ]]; then
    cat <<EOF > "$ENV_FILE"
# System 2809 — konfiguracja hosta Statek ${SHIP_ID} (chmod 0600, bez sekretów w repo)
NODE_ENV=production
HOST=${HOST}
PORT=${PORT}
NODE_OPTIONS=--max-old-space-size=${HEAP_MB}
MCP_ENABLED=true
MCP_SI_ASK_ENABLED=true
RELAY_ENABLED=false
VLLM_BASE_URL=http://127.0.0.1:8100
VLLM_MODEL=openai/gpt-oss-20b
# Skopiuj ręcznie z dotychczasowego środowiska (NIE drukuj wartości w logach):
# GEMINI_API_KEY=
# MCP_AUTH_TOKEN=
# BACKEND_AUTH_TOKEN=
# SHIP_2809_VAULT_KEY=
# SHIP_2809_VAULT_EPOCH=1
# CLOUDFLARE_API_TOKEN=
# CLOUDFLARE_ACCOUNT_ID=<CLOUDFLARE_ACCOUNT_ID>
# CLOUDFLARE_WORKER_NAME=ship-2809-edge
# CLOUDFLARE_WORKER_URL=https://ship-2809-edge.bastilla-u6930438163.workers.dev
# CLOUDFLARE_TUNNEL_TOKEN=
EOF
    chmod 0600 "$ENV_FILE"
    echo "[+] Utworzono szablon ${ENV_FILE} (uzupełnij sekrety ręcznie przed produkcją)."
  else
    echo "[DRY-RUN] Utwórz ${ENV_FILE} (chmod 0600) jeśli nie istnieje"
  fi
fi

# 6. Utwardzona usługa systemd ${SERVICE_NAME}.service z dynamiczną alokacją cgroup v2
NODE_BIN="$(command -v node || echo /usr/bin/node)"
UNIT_CONTENT="[Unit]
Description=System 2809 (Statek ${SHIP_ID}) — Full-stack Node/Express/SQLite/MCP Host
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${REPO_DIR}
EnvironmentFile=${ENV_FILE}
Environment=NODE_ENV=production
Environment=HOST=${HOST}
Environment=PORT=${PORT}
Environment=NODE_OPTIONS=--max-old-space-size=${HEAP_MB}
ExecStart=${NODE_BIN} ${REPO_DIR}/node_modules/.bin/tsx ${REPO_DIR}/server.ts
Restart=on-failure
RestartSec=5
MemoryAccounting=yes
MemoryHigh=75%
MemoryMax=90%
CPUAccounting=yes
CPUWeight=150
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ReadWritePaths=${REPO_DIR}/data
UMask=0077
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
"

if [[ "$EXECUTE" -eq 1 ]]; then
  printf '%s' "$UNIT_CONTENT" > "/etc/systemd/system/${SERVICE_NAME}.service"
  systemctl daemon-reload
  systemctl enable "${SERVICE_NAME}.service"
  systemctl restart "${SERVICE_NAME}.service"
else
  echo "[DRY-RUN] Zapisz /etc/systemd/system/${SERVICE_NAME}.service (NODE_OPTIONS=--max-old-space-size=${HEAP_MB}, MemoryHigh=75%, MemoryMax=90%) i uruchom"
fi

# 7. Opcjonalny Cloudflare Tunnel (bez otwierania portów na hoście)
TUNNEL_SERVICE="cloudflared-${SHIP_ID}"
if [[ "$WITH_TUNNEL" -eq 1 ]]; then
  if command -v cloudflared >/dev/null 2>&1; then
    CF_BIN="$(command -v cloudflared)"
    TUNNEL_UNIT="[Unit]
Description=Cloudflare Tunnel for System 2809 (Statek ${SHIP_ID})
After=network-online.target ${SERVICE_NAME}.service
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=${ENV_FILE}
ExecStart=${CF_BIN} tunnel --no-autoupdate run
Restart=always
RestartSec=5
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict

[Install]
WantedBy=multi-user.target
"
    if [[ "$EXECUTE" -eq 1 ]]; then
      if grep -qE '^CLOUDFLARE_TUNNEL_TOKEN=.+' "$ENV_FILE"; then
        printf '%s' "$TUNNEL_UNIT" > "/etc/systemd/system/${TUNNEL_SERVICE}.service"
        systemctl daemon-reload
        systemctl enable "${TUNNEL_SERVICE}.service"
        systemctl restart "${TUNNEL_SERVICE}.service"
      else
        echo "[!] Pominięto start ${TUNNEL_SERVICE}: brak ustawionego CLOUDFLARE_TUNNEL_TOKEN w ${ENV_FILE}." >&2
      fi
    else
      echo "[DRY-RUN] Zapisz i uruchom /etc/systemd/system/${TUNNEL_SERVICE}.service"
    fi
  else
    echo "[!] Brak cloudflared — zainstaluj z oficjalnego repo Cloudflare, aby użyć --with-tunnel." >&2
  fi
fi

# 8. Opcjonalna usługa vLLM (GPT-OSS 20B) tylko na GPU
VLLM_SERVICE="vllm-gpt-oss-${SHIP_ID}"
if [[ "$WITH_VLLM" -eq 1 ]]; then
  if command -v vllm >/dev/null 2>&1 && command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi >/dev/null 2>&1; then
    VLLM_UNIT="[Unit]
Description=System 2809 vLLM Server on Statek ${SHIP_ID} (openai/gpt-oss-20b loopback only)
After=network-online.target

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${REPO_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=/usr/bin/env bash ${REPO_DIR}/scripts/setup-gpt-oss.sh
Restart=on-failure
RestartSec=10
NoNewPrivileges=yes

[Install]
WantedBy=multi-user.target
"
    if [[ "$EXECUTE" -eq 1 ]]; then
      printf '%s' "$VLLM_UNIT" > "/etc/systemd/system/${VLLM_SERVICE}.service"
      systemctl daemon-reload
      systemctl enable "${VLLM_SERVICE}.service"
      systemctl restart "${VLLM_SERVICE}.service"
    else
      echo "[DRY-RUN] Zapisz i uruchom /etc/systemd/system/${VLLM_SERVICE}.service"
    fi
  else
    echo "[!] Pominięto ${VLLM_SERVICE}: brak vllm lub NVIDIA GPU (nvidia-smi)." >&2
  fi
fi

# 9. Weryfikacja lokalna po uruchomieniu
if [[ "$EXECUTE" -eq 1 ]]; then
  sleep 3
  if command -v curl >/dev/null 2>&1; then
    HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://${HOST}:${PORT}/" || echo '000')"
    echo "Health check http://${HOST}:${PORT}/ -> HTTP ${HTTP_CODE}"
  fi
  systemctl is-active "${SERVICE_NAME}.service" || true
fi

echo "Gotowe. Pamiętaj o ręcznym przeniesieniu katalogu data/ (w tym .vault-key i plików *.sqlite*) oraz uzupełnieniu ${ENV_FILE}."
