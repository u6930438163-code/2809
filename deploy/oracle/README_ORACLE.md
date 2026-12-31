# Migracja SYSTEM 2810 do Oracle Cloud Infrastructure (OCI Always Free)

Ten katalog zawiera kompletny, gotowy do użycia pakiet wdrożeniowy dla darmowej warstwy **Oracle Cloud Always Free** (0 PLN/USD miesięcznie):

- **`VM.Standard.A1.Flex` (Ampere ARM64)**: do **4 OCPU, 24 GB RAM, 200 GB dysku** (zalecane)
- **`VM.Standard.E2.1.Micro` (AMD64)**: 1/8 OCPU, 1 GB RAM (instalator automatycznie tworzy 2 GB swap przed kompilacją `npm run build`)

## Dlaczego automatyczna migracja nie ruszy bez poświadczeń?
Z kontenera AI Studio nie można założyć konta w Oracle Cloud (wymaga weryfikacji tożsamości i karty na `cloud.oracle.com`), ani połączyć się przez SSH bez publicznego IP i klucza prywatnego instancji. Dopiero po wpisaniu poświadczeń do **Google AI Studio Secrets** panel i narzędzie MCP `oracle_migrate` mogą wykonać pełny transfer paczki, bazy SQLite i uruchomienie usług.

---

## Krok 1 — Utworzenie darmowej instancji w Oracle Cloud
1. Zaloguj się w konsoli OCI (`cloud.oracle.com`) i utwórz instancję **Compute -> Instances -> Create instance**.
2. Wybierz obraz **Ubuntu 24.04 Minimal** lub **Debian** oraz kształt **Always Free Eligible** (`VM.Standard.A1.Flex` ARM64 lub `VM.Standard.E2.1.Micro` AMD64).
3. W sekcji **Add SSH keys** pobierz klucz prywatny `.key` (lub wklej własny klucz publiczny Ed25519).
4. *(Opcjonalnie, automatyzuje cały start)* Rozwiń **Show advanced options -> Management -> User data -> Paste cloud-init script** i wklej zawartość pliku `deploy/oracle/cloud-init-oracle-debian13.yaml`.
5. W **Networking -> Virtual Cloud Network -> Subnet -> Security List -> Ingress Rules** dodaj reguły przychodzące TCP dla portów `80` i `443` (lub zamiast otwierać porty wystaw usługę przez **Cloudflare Tunnel** -> `deploy/cloudflare/cloudflared-config.yml`).

---

## Krok 2 — Poświadczenia do Google AI Studio Secrets (automatyczna migracja 1 kliknięciem)
Dodaj poniższe sekrety w panelu **Settings -> Secrets** w AI Studio (zostają wyłącznie na serwerze, nigdy w repozytorium GitHub):

- `ORACLE_HOST` — publiczny adres IP lub domena Twojej instancji Oracle (np. `130.61.x.x`)
- `ORACLE_SSH_USER` — użytkownik SSH (dla Ubuntu w OCI domyślnie `ubuntu`, dla Oracle Linux `opc`, dla Debian `debian`)
- `ORACLE_SSH_PRIVATE_KEY` — zawartość prywatnego klucza SSH (`-----BEGIN OPENSSH PRIVATE KEY----- ...`)
- `ORACLE_SSH_PORT` — opcjonalnie port SSH (domyślnie `22`)

Po zapisaniu sekretów kliknij w aplikacji **Migracja i MCP -> Migruj do Oracle Cloud (Always Free)** albo napisz na czacie: **„Zmigruj mnie do Oracle”**.

---

## Krok 3 — Alternatywnie: ręczne uruchomienie na instancji Oracle + przeniesienie danych
1. W aplikacji kliknij **Eksportuj stan migracji (JSON)**, aby pobrać zrzut rozmów, pamięci Bastilla Mitek i kolejki zadań.
2. Zaloguj się przez SSH na swoją instancję Oracle i wykonaj jedną komendę:
   ```bash
   git clone --branch main https://github.com/u6930438163-code/2809.git /tmp/2809-src && \
     sudo bash /tmp/2809-src/deploy/oracle/migrate-oracle-instance.sh
   ```
3. Uzupełnij `/etc/bastilla/env` swoim `GEMINI_API_KEY` i tokenami (`OPERATOR_TOKEN`, `RELAY_AGENT_TOKEN`, `MCP_AUTH_TOKEN`), a następnie wykonaj:
   ```bash
   sudo systemctl restart bastilla-backend
   curl -fsS http://127.0.0.1:3000/api/health
   ```
4. Otwórz panel w przeglądarce i wczytaj pobrany plik JSON z historią czatu i pamięcią agenta.
