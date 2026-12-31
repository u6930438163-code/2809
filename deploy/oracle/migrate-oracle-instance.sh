#!/usr/bin/env bash
set -euo pipefail

# SYSTEM 2810 — Idempotentny instalator i migrator na instancję Oracle Cloud Infrastructure (OCI)
# Obsługuje: Debian 12/13, Ubuntu 22.04/24.04 (apt) oraz Oracle Linux 9 (dnf)
# Architektury: aarch64 (VM.Standard.A1.Flex Always Free) oraz x86_64 (VM.Standard.E2.1.Micro)

APP_DIR="${BASTILLA_APP_DIR:-/opt/bastilla/current}"
DATA_DIR="${BASTILLA_DATA_DIR:-/var/lib/bastilla}"
ENV_DIR="/etc/bastilla"
ENV_FILE="${ENV_DIR}/env"
TARBALL_PATH="${1:-/tmp/bastilla-system2810.tar.gz}"
STATE_EXPORT_PATH="${2:-/tmp/bastilla-state-export.json}"
REPO_URL="${GITHUB_REPO_URL:-https://github.com/u6930438163-code/2809.git}"
REPO_BRANCH="${GITHUB_BRANCH:-main}"

if [ "$(id -u)" -ne 0 ]; then
  echo "Uruchom ten skrypt jako root lub przez sudo: sudo bash $0" >&2
  exit 1
fi

ARCH="$(uname -m)"
echo "[ORACLE-2810] Architektura: ${ARCH} · Host: $(hostname)"

# 1. Swap 2 GB dla małych VM Always Free (E2.1.Micro ma 1 GB RAM)
TOTAL_MEM_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 1024)"
if [ "${TOTAL_MEM_MB}" -lt 2048 ] && [ ! -f /swapfile ]; then
  echo "[ORACLE-2810] Tworzenie pliku swap 2GB (wykryto ${TOTAL_MEM_MB} MB RAM)..."
  fallocate -l 2G /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# 2. Pakiety bazowe + Node.js 22 LTS
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y curl wget git ca-certificates gnupg sqlite3 nginx build-essential python3 jq
  if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed -E 's/^v([0-9]+).*/\1/')" -lt 22 ]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
  fi
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y curl wget git ca-certificates sqlite nginx gcc-c++ make python3 jq
  if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed -E 's/^v([0-9]+).*/\1/')" -lt 22 ]; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | bash -
    dnf install -y nodejs
  fi
else
  echo "[ORACLE-2810] Nieobsługiwany menedżer pakietów (wymagany apt-get lub dnf)." >&2
  exit 1
fi

# 3. Konto systemowe i katalogi trwałe
if ! id -u bastilla-agent >/dev/null 2>&1; then
  useradd --system --create-home --shell /bin/bash bastilla-agent
fi
mkdir -p "${APP_DIR}" "${DATA_DIR}" "${ENV_DIR}"
chmod 750 "${DATA_DIR}" "${ENV_DIR}"

# 4. Rozpakowanie przesłanej paczki lub pobranie repozytorium 2809/main
if [ -f "${TARBALL_PATH}" ]; then
  echo "[ORACLE-2810] Rozpakowywanie archiwum ${TARBALL_PATH} -> ${APP_DIR}..."
  tar -xzf "${TARBALL_PATH}" -C "${APP_DIR}"
  rm -rf "${APP_DIR}/private" "${APP_DIR}/server/bastillaMitek.ts"
elif [ ! -d "${APP_DIR}/.git" ]; then
  echo "[ORACLE-2810] Klonowanie ${REPO_URL} (${REPO_BRANCH})..."
  git clone --branch "${REPO_BRANCH}" "${REPO_URL}" "${APP_DIR}"
fi

chown -R bastilla-agent:bastilla-agent "${APP_DIR}" "${DATA_DIR}"

# 5. Zbudowanie projektu
echo "[ORACLE-2810] Instalacja zależności i budowa aplikacji (Node $(node -v))..."
su -s /bin/bash bastilla-agent -c "cd '${APP_DIR}' && npm ci --no-audit --no-fund && npm run build"

# 6. Domyślna konfiguracja /etc/bastilla/env (jeśli brak)
if [ ! -f "${ENV_FILE}" ]; then
  cat > "${ENV_FILE}" <<EOF
NODE_ENV=production
PORT=3000
BASTILLA_BIND_HOST=127.0.0.1
BASTILLA_DATA_DIR=${DATA_DIR}
GITHUB_REPO=u6930438163-code/2809
GITHUB_BRANCH=main
GITHUB_AUTO_SYNC=true
EOF
  chmod 600 "${ENV_FILE}"
  chown root:bastilla-agent "${ENV_FILE}"
  echo "[ORACLE-2810] Utworzono ${ENV_FILE} — uzupełnij GEMINI_API_KEY oraz tokeny."
fi

# 7. Jednostka systemd
cat > /etc/systemd/system/bastilla-backend.service <<EOF
[Unit]
Description=SYSTEM 2810 Bastilla Mitek Backend (Oracle Cloud)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=bastilla-agent
Group=bastilla-agent
WorkingDirectory=${APP_DIR}
EnvironmentFile=-${ENV_FILE}
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=BASTILLA_BIND_HOST=127.0.0.1
Environment=BASTILLA_DATA_DIR=${DATA_DIR}
ExecStart=/usr/bin/npx --yes tsx server.ts
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=full
ReadWritePaths=${DATA_DIR} ${APP_DIR} /tmp

[Install]
WantedBy=multi-user.target
EOF

# 8. Nginx Reverse Proxy na porcie 80 -> 127.0.0.1:3000
NGINX_SITE_CONF="/etc/nginx/conf.d/bastilla-oracle.conf"
if [ -d /etc/nginx/sites-available ]; then
  NGINX_SITE_CONF="/etc/nginx/sites-available/bastilla-oracle.conf"
fi
cat > "${NGINX_SITE_CONF}" <<'EOF'
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    client_max_body_size 8m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 180s;
    }
}
EOF
if [ -d /etc/nginx/sites-enabled ]; then
  rm -f /etc/nginx/sites-enabled/default
  ln -sf "${NGINX_SITE_CONF}" /etc/nginx/sites-enabled/bastilla-oracle.conf
fi

# 9. Firewall na poziomie OS Oracle (VCN Security List to za mało — obrazy OCI mają domyślny REJECT w iptables/firewalld)
if command -v firewall-cmd >/dev/null 2>&1 && systemctl is-active --quiet firewalld; then
  firewall-cmd --permanent --add-service=http || true
  firewall-cmd --permanent --add-service=https || true
  firewall-cmd --reload || true
fi
if command -v iptables >/dev/null 2>&1; then
  iptables -C INPUT -p tcp -m state --state NEW -m tcp --dport 80 -j ACCEPT 2>/dev/null || \
    iptables -I INPUT 6 -p tcp -m state --state NEW -m tcp --dport 80 -j ACCEPT || true
  iptables -C INPUT -p tcp -m state --state NEW -m tcp --dport 443 -j ACCEPT 2>/dev/null || \
    iptables -I INPUT 6 -p tcp -m state --state NEW -m tcp --dport 443 -j ACCEPT || true
  if command -v netfilter-persistent >/dev/null 2>&1; then
    netfilter-persistent save || true
  fi
fi

# 10. Start usług + weryfikacja HTTP + opcjonalny import zrzutu stanu SQLite
systemctl daemon-reload
systemctl enable bastilla-backend nginx
systemctl restart bastilla-backend nginx

sleep 2
HEALTH_CODE="$(curl -s -o /tmp/bastilla-health.json -w '%{http_code}' http://127.0.0.1:3000/api/health || echo 000)"
echo "[ORACLE-2810] Lokalny healthcheck http://127.0.0.1:3000/api/health -> HTTP ${HEALTH_CODE}"

if [ -f "${STATE_EXPORT_PATH}" ] && [ "${HEALTH_CODE}" = "200" ]; then
  if grep -q '^OPERATOR_TOKEN=' "${ENV_FILE}"; then
    OP_TOKEN="$(grep '^OPERATOR_TOKEN=' "${ENV_FILE}" | head -n1 | cut -d= -f2- | tr -d '"')"
    if [ -n "${OP_TOKEN}" ]; then
      curl -fsS -X POST http://127.0.0.1:3000/api/migration/import \
        -H "Authorization: Bearer ${OP_TOKEN}" \
        -H "Content-Type: application/json" \
        --data-binary @"${STATE_EXPORT_PATH}" >/dev/null && \
        echo "[ORACLE-2810] Zaimportowano stan z ${STATE_EXPORT_PATH}" || true
    fi
  fi
fi

echo "[ORACLE-2810] Gotowe. Pamiętaj otworzyć porty 80/443 (Ingress Rules) w konsoli OCI VCN lub użyć Cloudflare Tunnel (ORIGIN_2809_URL)."
