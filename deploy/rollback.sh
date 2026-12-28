#!/usr/bin/env bash
set -euo pipefail

# Bastilla OS / SYSTEM 2810 — Automated Release & State Rollback
BASE_DIR="/opt/bastilla"
RELEASES_DIR="$BASE_DIR/releases"
CURRENT_LINK="$BASE_DIR/current"

CURRENT_TARGET="$(readlink -f "$CURRENT_LINK" || true)"
PREV_TARGET="$(ls -1dt "$RELEASES_DIR"/* 2>/dev/null | grep -v "^${CURRENT_TARGET}$" | head -n 1 || true)"

if [ -z "$PREV_TARGET" ] || [ ! -d "$PREV_TARGET" ]; then
  echo "BŁĄD: Brak poprzedniej wersji w $RELEASES_DIR do przywrócenia." >&2
  exit 1
fi

echo "Przywracanie wydania: $PREV_TARGET"
ln -sfn "$PREV_TARGET" "$CURRENT_LINK"

LATEST_DB_BACKUP="$(ls -1t /var/lib/bastilla/backups/state-*.db 2>/dev/null | head -n 1 || true)"
if [ -n "$LATEST_DB_BACKUP" ]; then
  echo "Dostępna kopia SQLite: $LATEST_DB_BACKUP (przywróć ręcznie jeśli wymagane przywrócenie danych)."
fi

systemctl restart bastilla-backend.service bastilla-agent.service bastilla-mcp.service bastilla-scheduler.service bastilla-monitor.service
sleep 2
curl -fsS http://127.0.0.1:3000/api/health
echo "Rollback zakończony."
