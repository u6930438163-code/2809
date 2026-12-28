# Przeniesienie hostingu System 2809 na własny serwer Statek 2809 (>4 GB RAM)

## Dlaczego migracja nie wykonała się automatycznie w sandboxie AI Studio
- Aktualny kontener podglądu ma sztywne ograniczenie **4.0 GiB RAM** (4 vCPU) i nie posiada zainstalowanych narzędzi `ssh`, `scp`, `rsync`, `docker`, `cloudflared`, `systemctl`, `vllm` ani `nvidia-smi`.
- Nie skonfigurowano jeszcze zdalnego hosta docelowego (`ORIGIN_2809_URL`, `ORIGIN_2809_ALLOWED_HOST`, `CLOUDFLARE_TUNNEL_TOKEN` są puste), a lokalny `vllm` (`openai/gpt-oss-20b` na `http://127.0.0.1:8100`) jest `OFFLINE`.
- Nie można zdalnie zmienić hostingu samego podglądu Google AI Studio bez dostępu do docelowej maszyny Statek 2809.

## Co zostało przygotowane w repozytorium
- `Dockerfile` — uzupełniony o katalogi `migrations/` i `scripts/` dla pełnej zgodności środowiska uruchomieniowego (`localCfWorkerHost`, `cloudflareBridge`).
- `docker-compose.ship2809.yml` — kompletny stack Docker dla hosta Statek 2809 z konfigurowalnym limitem pamięci (`SHIP_2809_MEM_LIMIT=16g`, `NODE_HEAP_MB=8192`), trwałym wolumenem `./data:/app/data`, bindowaniem na loopback `127.0.0.1:3000` oraz opcjonalnymi profilami `tunnel` (Cloudflare Tunnel) i `gpu` (vLLM `openai/gpt-oss-20b`).
- `scripts/deploy-ship-2809-host.sh` — bezpieczny skrypt instalacji natywnej (`systemd`) dla Debian 12 / Ubuntu 22.04+ (domyślnie `--dry-run`, aktywacja przez `--execute`), automatycznie dobierający `--max-old-space-size` do ~70% RAM hosta.

## Kroki uruchomienia na serwerze Statek 2809

### 1. Skopiuj trwałe dane i sekrety (bez wklejania wartości do czatu)
Z dotychczasowego środowiska przenieś bezpiecznie (np. zaszyfrowanym archiwum):
- cały katalog `data/` — zwłaszcza `bastilla-knowledge.sqlite*`, `bastilla-mitek.sqlite*`, `ship2809-state.json`, `attachments/`, `backups/`, `cf-local/` oraz **`data/.vault-key`** (wymagany do odszyfrowania stanu sejfu);
- wartości zmiennych z `.env` (uprawnienia `0600`): `GEMINI_API_KEY`, `MCP_AUTH_TOKEN`, `BACKEND_AUTH_TOKEN`, `SHIP_2809_VAULT_KEY`, `SHIP_2809_VAULT_EPOCH`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_WORKER_NAME`, `CLOUDFLARE_WORKER_URL`, opcjonalnie `CLOUDFLARE_TUNNEL_TOKEN` (ustaw `TUNNEL_TOKEN` zgodnie z panelem Cloudflare Zero Trust) oraz `VLLM_BASE_URL` / `VLLM_MODEL`.

### 2. Uruchom projekt (wybierz jedną opcję)

**Opcja A — Docker Compose (zalecana):**
```bash
SHIP_2809_MEM_LIMIT=16g NODE_HEAP_MB=8192 \
  docker compose -f docker-compose.ship2809.yml up -d --build
```
Z tunelem Cloudflare (bez otwierania portów na firewallu):
```bash
docker compose -f docker-compose.ship2809.yml --profile tunnel up -d --build
```
Z lokalnym GPU NVIDIA pod `openai/gpt-oss-20b`:
```bash
docker compose -f docker-compose.ship2809.yml --profile tunnel --profile gpu up -d --build
```

**Opcja B — natywnie przez `systemd` (Node.js 22+, z dynamiczną alokacją cgroup v2 `MemoryHigh=75%` / `MemoryMax=90%`):**
```bash
sudo bash scripts/deploy-ship-2809-host.sh --ship-id 2810              # podgląd DRY-RUN dla Statek 2810
sudo bash scripts/deploy-ship-2809-host.sh --ship-id 2810 --execute    # instalacja i start
# opcjonalnie: --with-tunnel --with-vllm --heap-mb 12288
```

> **Migracja modelu:** Model chmurowy `gemini-3.5-flash-lite` działa przez API Google (`@google/genai`) — nie można przenieść jego wag na serwer; na Statek 2810 przenosi się jedynie klucz `GEMINI_API_KEY` w pliku `.env`. Na zasoby własne (GPU NVIDIA ≥ 16–24 GB VRAM) można uruchomić otwarty model `openai/gpt-oss-20b` przez `vLLM` (`--with-vllm` lub profil Compose `--profile gpu` z `VLLM_BASE_URL=http://vllm:8100`).

### 3. Przełącz bramę Cloudflare `ship-2809-edge` na nowy origin Statek 2809 / 2810
Gdy serwer odpowiada przez HTTPS (np. przez Cloudflare Tunnel pod `https://statek-2810.twoja-domena.pl`):
1. W ustawieniach Workera `ship-2809-edge` ustaw:
   - `ORIGIN_2809_URL` = rzeczywisty adres HTTPS originu (bez ścieżki)
   - `ORIGIN_2809_ALLOWED_HOST` = sama nazwa hosta
   - `ORIGIN_2809_TOKEN` = `MCP_AUTH_TOKEN` z serwera Statek 2810
2. Na nowym serwerze możesz wyłączyć tymczasowy most podglądu (`RELAY_ENABLED=false`), bo origin działa już w trybie 24/7.
3. Sprawdź stan: `GET https://ship-2809-edge.bastilla-u6930438163.workers.dev/api/mcp/status` oraz `GET /api/providers/status` (z tokenem `MCP_AUTH_TOKEN`).
