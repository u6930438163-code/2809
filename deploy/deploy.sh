#!/usr/bin/env bash
set -euo pipefail

# Bastilla OS / SYSTEM 2810 — Zero-downtime GitHub Sync & Deploy (u6930438163-code/2809 -> ebon_hawk_28)
REPO_URL="${REPO_URL:-https://github.com/u6930438163-code/2809.git}"
BRANCH="${BRANCH:-main}"
BASE_DIR="/opt/bastilla"
RELEASES_DIR="$BASE_DIR/releases"
CURRENT_LINK="$BASE_DIR/current"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET_DIR="$RELEASES_DIR/$STAMP"

echo "[1/7] Pobieranie kodu z $REPO_URL ($BRANCH)..."
mkdir -p "$RELEASES_DIR"
git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$TARGET_DIR"

echo "[2/7] Audyt bezpieczeństwa sekretów przed wdrożeniem..."
if grep -rnIE '(AIza[0-9A-Za-z_-]{35}|-----BEGIN [A-Z ]+PRIVATE KEY-----|sk-[A-Za-z0-9]{20,})' "$TARGET_DIR" --exclude-dir=node_modules --exclude-dir=.git; then
  echo "BŁĄD BEZPIECZEŃSTWA: Wykryto potencjalny sekret w repozytorium!" >&2
  rm -rf "$TARGET_DIR"
  exit 1
fi

echo "[3/7] Instalacja zależności i testy jednostkowe..."
cd "$TARGET_DIR"
npm ci
npx --yes tsx --test src/lib/ars360.test.ts server/store.test.ts
npm run lint
npm run build

echo "[4/7] Snapshot bazy danych przed przełączeniem..."
if [ -f /var/lib/bastilla/state.db ]; then
  sqlite3 /var/lib/bastilla/state.db ".backup '/var/lib/bastilla/backups/state-pre-$STAMP.db'"
fi

echo "[5/7] Przełączanie symlinku current -> $TARGET_DIR..."
PREV_TARGET="$(readlink -f "$CURRENT_LINK" || true)"
ln -sfn "$TARGET_DIR" "$CURRENT_LINK"
chown -h bastilla-agent:bastilla-agent "$CURRENT_LINK"

echo "[6/7] Restart usług systemd..."
systemctl restart bastilla-backend.service bastilla-agent.service bastilla-mcp.service bastilla-scheduler.service bastilla-monitor.service

echo "[7/7] Weryfikacja zdrowia po wdrożeniu..."
sleep 3
if ! curl -fsS http://127.0.0.1:3000/api/health >/dev/null; then
  echo "OSTRZEŻENIE: Healthcheck nie powiódł się — uruchamianie automatycznego rollbacku!" >&2
  if [ -n "$PREV_TARGET" ] && [ -d "$PREV_TARGET" ]; then
    ln -sfn "$PREV_TARGET" "$CURRENT_LINK"
    systemctl restart bastilla-backend.service
  fi
  exit 1
fi

echo "Wdrożenie $STAMP zakończone sukcesem."
