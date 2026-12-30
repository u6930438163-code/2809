#!/usr/bin/env bash
set -euo pipefail

# Bastilla OS / SYSTEM 2810 — Unified SSH + MCP + Hybrid (SSH→MCP Tunnel & Dual-Active) Setup on ebon_hawk_28
# Run directly on ebon_hawk_28 (Debian 13 Trixie) as root / sudo:
#   sudo bash deploy/setup-ebon-hawk-28-ssh-mcp-hybrid.sh

if [ "$(id -u)" -ne 0 ]; then
  echo "BLAD: Uruchom jako root: sudo bash deploy/setup-ebon-hawk-28-ssh-mcp-hybrid.sh" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "=== [1/3] Konfiguracja klucza SSH Ed25519, tunelu AllowTcpForwarding i tokenu MCP ==="
bash "${SCRIPT_DIR}/setup-ebon-hawk-28-credentials.sh"

echo "=== [2/3] Weryfikacja reguł zapory (UFW) i stanu usług ==="
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow 22/tcp comment "ebon_hawk_28 SSH + Hybrid SSH->MCP tunnel" >/dev/null 2>&1 || true
  echo "  [OK] UFW zezwala na port 22/tcp (SSH + szyfrowany tunel Hybrydy SSH->MCP)."
fi

echo "=== [3/3] Weryfikacja lokalnego połączenia SSH i pętli zwrotnej Hybrydy ==="
PRIV_KEY="/etc/bastilla/ssh/ebon_hawk_28_ed25519"
if ssh -i "${PRIV_KEY}" -o BatchMode=yes -o StrictHostKeyChecking=no -o ConnectTimeout=5 \
  bastilla-agent@127.0.0.1 "hostname && echo SSH_HYBRID_OK" 2>/dev/null; then
  echo "  [OK] Autoryzacja SSH Ed25519 na ebon_hawk_28 zweryfikowana."
else
  echo "  [INFO] Upewnij się, że usługa sshd działa na porcie 22."
fi

echo ""
echo "HYBRYDA SSH + MCP GOTOWA NA EBON_HAWK_28:"
echo " - Tryb minimalny (tylko port 22): dodaj EBON_HAWK_28_HOST, EBON_HAWK_28_SSH_USER, EBON_HAWK_28_SSH_PRIVATE_KEY i EBON_HAWK_28_MCP_TOKEN."
echo " - Tryb Dual-Active (SSH + bezpośredni HTTPS/HTTP MCP): dodaj dodatkowo EBON_HAWK_28_MCP_URL."
echo "Po dodaniu sekretów w Google AI Studio -> Settings -> Secrets kliknij 'Odśwież stan' — wszystkie ostrzeżenia znikną automatycznie."
