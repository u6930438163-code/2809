# Migracja SYSTEM 2810 / Bastilla OS na statek ebon_hawk_28 (Debian 13 Trixie)

## 1. Wymagane sekrety przed automatycznym połączeniem z ebon_hawk_28
Dodaj w Google AI Studio (**Settings > Secrets**) oraz w `/etc/bastilla/env` na docelowej VM:
- `GPT_OSS_API_KEY` i `GPT_OSS_BASE_URL` (subagent GPT-OSS 20B — Bastilla Mitek)
- `EBON_HAWK_28_HOST`, `EBON_HAWK_28_SSH_USER`, `EBON_HAWK_28_SSH_PRIVATE_KEY` (dostęp SSH do zewnętrznej VM)
- `EBON_HAWK_28_MCP_URL`, `EBON_HAWK_28_MCP_TOKEN` (opcjonalny zdalny most MCP)
- `EBON_HAWK_28_NOVNC_URL` (opcjonalny tunel XFCE / noVNC przez HTTPS/VPN)
- `GEMINI_API_KEY` (fallback oraz orkiestracja)

## 2. Kolejność wdrożenia na nowej VM Debian 13 Trixie (amd64)
1. Utwórz VM z użyciem `deploy/cloud-init.yaml` (hostname: `ebon-hawk-28`, użytkownik: `bastilla-agent`).
2. Skopiuj katalog `deploy/` na VM i uruchom `sudo bash deploy/install.sh`.
3. Uruchom `sudo bash deploy/setup-ebon-hawk-28-credentials.sh`, aby wygenerować klucze SSH Ed25519 oraz `EBON_HAWK_28_MCP_TOKEN`, a następnie wklej wynikowe zmienne do Google AI Studio (**Settings > Secrets**).
4. Zapisz sekrety produkcyjne w `/etc/bastilla/env` (`chmod 640`, właściciel `root:bastilla-agent`).
5. Zainstaluj jednostki `systemd` z `deploy/systemd/bastilla-units.conf`.
6. Uruchom `sudo bash deploy/deploy.sh`, aby pobrać gałąź `main` z `u6930438163-code/2809`, wykonać testy oraz zbudować aplikację.
7. Włącz Nginx (`deploy/nginx-bastilla.conf`) za prywatnym VPN (Tailscale / WireGuard) lub certyfikatem TLS.

## 3. Migracja danych z przeglądarki (localStorage / IndexedDB)
1. W aplikacji kliknij **Eksportuj stan migracji (JSON)** — pobierze się kompletny zrzut rozmów, pamięci agentów, kolejki zadań oraz bazy SQLite.
2. Na docelowej instancji ebon_hawk_28 użyj endpointu `POST /api/migration/import` lub przycisku **Importuj stan migracji**, aby przywrócić historię i stan bez utraty danych.
