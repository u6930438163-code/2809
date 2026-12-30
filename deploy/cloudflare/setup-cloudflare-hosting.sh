#!/usr/bin/env bash
set -euo pipefail

# SYSTEM 2810 — Cloudflare Worker (`system-2810`) Free-Tier Setup & Secrets Provisioner
# Uses existing local Node fallback (`npm run build && wrangler deploy`) without activating paid services.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

cd "$PROJECT_ROOT"

echo "=== SYSTEM 2810 · Wdrożenie Cloudflare Worker system-2810 (Free Tier) ==="

if [[ -z "${CLOUDFLARE_API_TOKEN:-}" || -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]]; then
  echo "BŁĄD: Wymagane zmienne środowiskowe CLOUDFLARE_API_TOKEN oraz CLOUDFLARE_ACCOUNT_ID."
  echo "Nie zapisuj sekretów w repozytorium. Ustaw je w AI Studio Secrets / GitHub Repository Secrets."
  exit 2
fi

npm run build

echo "Sprawdzanie paczki system-2810 (dry-run)..."
npx --yes wrangler@4 deploy --dry-run --outdir /tmp/system-2810-verify

echo "Wdrażanie Workera system-2810 (bez aktywacji płatnych usług)..."
npx --yes wrangler@4 deploy --keep-vars

sync_secret() {
  local key="$1"
  local val="${!key:-}"
  if [[ -n "$val" ]]; then
    printf '%s' "$val" | npx --yes wrangler@4 secret put "$key" --name system-2810 >/dev/null
    echo "  ✓ Zsynchronizowano sekret: $key"
  else
    echo "  - Pominięto (nieustawiony lokalnie): $key"
  fi
}

echo "Opcjonalna synchronizacja sekretów runtime do system-2810..."
for secret_name in \
  OPERATOR_TOKEN \
  MCP_AUTH_TOKEN \
  MCP_WRITE_TOKEN \
  RELAY_AGENT_TOKEN \
  RELAY_CHATGPT_TOKEN \
  ORIGIN_2809_URL \
  ORIGIN_2809_ALLOWED_HOST \
  ORIGIN_2809_TOKEN \
  VLLM_BASE_URL \
  VLLM_API_KEY \
  GPT_OSS_BASE_URL \
  GPT_OSS_API_KEY \
  GEMINI_API_KEY; do
  sync_secret "$secret_name"
done

echo "Gotowe. Nowy endpoint MCP: https://system-2810.<twoja-subdomena>.workers.dev/mcp"
