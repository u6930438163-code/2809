# Cloudflare 2809 — działający edge i konfiguracja bez aktywowania billingu

## Stan potwierdzony 27.12.2026

- Konto Cloudflare `<CLOUDFLARE_ACCOUNT_ID>`, subdomena `bastilla-u6930438163`, dedykowany Worker `ship-2809-edge` (wdrożenie `20e3146faf054011ad7d27a96835f1fc`).
- [Rzeczywisty health](https://ship-2809-edge.bastilla-u6930438163.workers.dev/api/cf/health) odpowiedział HTTP 200: `kv=true`, `d1=true`, `durableObject=true`, `r2=false`, `queue=false`, `aiGatewayConfigured=false`. Zdalne Preview URLs wyłączone; redakcja query-string w telemetrii Cloudflare rzeczywiście włączona.
- D1 `ship-2809-db` = `8137cb2d-8e5e-4aff-a784-b7d60a9b59ff`: zastosowano istniejącą migrację `0001_init.sql` i potwierdzono 5 tabel (`ship_memory`, `ship_messages`, `system_events`, `mcp_audit_log`, `async_jobs`). KV `ship-2809-kv` = `f7b1d6a01c22419bacfc8e9839beb705`; Durable Object namespace `fc7ca6e0d4a04874864bdaee9bea4907`. Nie skopiowano prywatnych danych ani starych baz.
- Protected `/api/cf/diagnostics`, `/mcp`, `/ws`, `/api/mcp/tools` i `/api/mcp/status` w realnym HTTP odmówiły dostępu (503, brak odpowiednich sekretów). To zamierzone, bezpieczne zachowanie, nie oznaka działającej inferencji. Worker jest bramą API, nie maszyną Linux/vLLM.
- Nie aktywowano płatnych subskrypcji (D1, KV i SQLite Durable Objects są dostępne z limitami w [Workers Free](https://developers.cloudflare.com/workers/platform/pricing/)). Nie włączono R2, Queues, Workers AI, Containers ani płatnego billingu. Brak uprawnień do odczytu subskrypcji konta, więc bez gwarancji kosztów po przekroczeniu limitów. Cron nie jest automatycznie aktywowany, aby nie generować zbędnego użycia. GUI i jego wygląd pozostają na istniejącym hoście; nie publikujemy automatycznie 31 MB zasobów UI ze zrzutami użytkownika. Kod i testy pozostają w repozytorium.

## AI Studio (Secrets na hoście Node 2809)

Wartości niebędące sekretami:

```dotenv
CLOUDFLARE_ACCOUNT_ID=<CLOUDFLARE_ACCOUNT_ID>
CLOUDFLARE_WORKER_NAME=ship-2809-edge
CLOUDFLARE_WORKER_URL=https://ship-2809-edge.bastilla-u6930438163.workers.dev
CLOUDFLARE_KV_NAMESPACE_ID=f7b1d6a01c22419bacfc8e9839beb705
CLOUDFLARE_D1_DATABASE_ID=8137cb2d-8e5e-4aff-a784-b7d60a9b59ff
MCP_SERVER_URL=https://ship-2809-edge.bastilla-u6930438163.workers.dev/mcp
MCP_ENABLED=true
MCP_CLIENT_MODE=local-api
MCP_SI_ASK_ENABLED=true
PRIMARY_PROVIDER=vllm
FALLBACK_PROVIDER=none
AUTO_FALLBACK=false
OPENAI_ENABLED=false
OPENAI_REQUIRED=false
VLLM_ENABLED=true
```

Właściwe sekrety (nie wklejać do czatu ani repozytorium):

- `MCP_AUTH_TOKEN` — istniejący token lokalnego API 2809; min. 32 losowe znaki.
- `BACKEND_AUTH_TOKEN` — osobny token backendu; min. 32 losowe znaki.
- Opcjonalne, zalecane dla rozdzielenia zaufania: `CF_EDGE_MCP_TOKEN` i `CF_EDGE_BACKEND_TOKEN` — różne losowe tokeny przypisane wyłącznie do dedykowanego Workera. Jeżeli ich nie ustawisz, zachowana zostaje kompatybilność z istniejącymi tokenami hosta. Lokalny klient pozostaje przy lokalnym tokenie.
- `CLOUDFLARE_API_TOKEN` — [utwórz na swoim koncie](https://dash.cloudflare.com/profile/api-tokens), ogranicz do tego konta i potrzebnych uprawnień (Workers Scripts Edit do deploy, D1 Edit do migracji, Workers KV Storage Read do odczytu metadanych; nie potrzeba ogólnego admina). Ten token służy wyłącznie zarządzaniu Cloudflare, nie ChatGPT ani publicznemu API.
- `GEMINI_API_KEY`, `GEMINI_MODEL`, `VLLM_BASE_URL`, `VLLM_MODEL` i opcjonalnie `VLLM_API_KEY` — zachowaj istniejące konfiguracje modeli; nie wymaga `OPENAI_API_KEY`.

## Worker Cloudflare → Settings → Variables and Secrets

Ustaw `MCP_AUTH_TOKEN` równy `CF_EDGE_MCP_TOKEN` z AI Studio (albo zgodny z istniejącym tokenem hosta, jeśli celowo wybierasz kompatybilność). Ustaw `BACKEND_AUTH_TOKEN` równy `CF_EDGE_BACKEND_TOKEN` z AI Studio lub zachowanemu tokenowi backendu. Token nie może być krótszy niż 32 znaki. `MCP_ALLOW_WRITES=false` jest bezpiecznym domyślnym ustawieniem; zapis edge wymaga jawnego `MCP_ALLOW_WRITES=true` i odrębnego `MCP_WRITE_TOKEN`. Restowy gateway do Node jest odczytowy niezależnie od roli.

Aby ChatGPT mógł współpracować z rzeczywistym SI przez publiczny gateway, konieczne jest wskazanie działającej usługi Node 2809, a nie samego edytora AI Studio:

- `ORIGIN_2809_URL` — rzeczywisty origin HTTPS zweryfikowanego hosta (bez `/mcp`, ścieżki, loginu czy sekretu); niezgadywany.
- `ORIGIN_2809_ALLOWED_HOST` — dokładna nazwa hosta z tego adresu (bez https:// i ścieżki).
- `ORIGIN_2809_TOKEN` — istniejący `MCP_AUTH_TOKEN` **hosta Node**. Worker nie przekazuje klienckiego tokenu do originu.
- Jeśli origin za istniejącym Cloudflare Access: `CF_ORIGIN_ACCESS_CLIENT_ID` i `CF_ORIGIN_ACCESS_CLIENT_SECRET`, oba razem. Dodatkowa ochrona samego Workera za Access: `CF_ACCESS_CLIENT_ID` i `CF_ACCESS_CLIENT_SECRET` (oba razem; nie wklejaj do schematu API).

Origin musi akceptować zaufany HTTPS zgodnie z `MCP_ALLOWED_ORIGINS` / `MCP_TLS_PROXY_IPS`; nie wystawiaj vLLM ani terminala do Internetu. Zmienny IP można rozwiązać przez autoryzowany Cloudflare Tunnel po podaniu rzeczywistej domeny/hosta; nie założono fikcyjnego tunelu. Nie włączamy Access/WAF na innych domenach, płatnych funkcji ani reguł obejmujących całe konto. Na tym koncie odczyt stref zwrócił 0 stref DNS, a odczyt aplikacji Access HTTP 403 (brak potwierdzenia konfiguracji), więc nie zmieniono konfiguracji WAF/Access na poziomie konta. WAF strefowy wymaga właściwej strefy i planu; Cloudflare zapewnia platformowe zabezpieczenia DDoS, a kod dodaje autoryzację bearer, fail-closed limiter w DO, kontrolę Origin, HTTPS/SSRF, ograniczenia payload i odpowiedzi, brak przekierowań, no-store, oddzielną rolę zapisu i autoryzację WS. Częściowa konfiguracja Access jest odrzucana.

## ChatGPT przez bezpośrednie API

[OpenAPI](2809-actions.openapi.yaml) wskazuje rzeczywisty publiczny Worker. Konektor/akcja ChatGPT musi zostać skonfigurowana na uprawnionym koncie z edge bearer. Worker przekazuje tylko ograniczone ścieżki `/api/mcp/tools`, `/api/mcp/call`, `/api/mcp/status`, `/api/models`, `/api/providers/status` do operatora origin; `si_ask` działa dopiero gdy rzeczywisty host i modele odpowiadają. Brak originu oznacza 503, bez fikcyjnej odpowiedzi. Samo `/mcp` Workera to osobny katalog narzędzi pamięci edge, nie identyczny z Node. Wewnętrzny czat w AI Studio używa lokalnego registry/API i nie wymaga publicznego linku MCP.

## Automatyzacja i testy

GitHub Actions używa powyższych rzeczywistych bindingów i przypiętych wersji narzędzi; jeśli chcesz automatyczny deploy przy push, dodaj `CLOUDFLARE_API_TOKEN` także w [GitHub Actions secrets](https://github.com/u6930438163-code/2809/settings/secrets/actions). Nie umieszczaj tokenu w pliku ani w nazwie zmiennej. Workflow odczytuje sekret z env, nie wstawia go do treści polecenia. Nie usuwaj istniejących sekretów.

Lokalne testy: 225/225 (w tym testy Worker), TypeScript i build przeszły. Rzeczywisty edge health i trzy bindingi potwierdzono, ale autoryzowane wywołanie z hosta i inferencja nadal wymagają ustawienia rzeczywistych sekretów. Zakres zmian nie obejmuje danych innych projektów, VM ani konta billingowego.

Walidacja konfiguracji: Wrangler 4.177.0 `deploy --dry-run` zakończył się kodem 0; wykrył wszystkie trzy bindingi i nie opublikował żadnego zasobu.

## Prywatny podgląd AI Studio bez Publish (opcjonalny most wychodzący)

Link edytora `aistudio.google.com/.../apps/...` nie jest originem API i nie należy go wpisywać do `ORIGIN_2809_URL`. Nowy odrębny tryb wysyła żądania HTTPS z aktywnego serwera Node do istniejącego Workera; nie wystawia portów, nie wymaga tunelu ani Google Cloud billing. Gdy preview się zatrzyma, relay pokaże offline. Nie ma gwarancji pracy 24/7.

1. Zsynchronizuj `main` do AI Studio; zachowaj dotychczasowe sekrety i ustaw `RELAY_ENABLED=true` oraz istniejący `CLOUDFLARE_API_TOKEN` z uprawnieniami Workers Scripts Edit na tym koncie. `MCP_ENABLED=true` i `MCP_SI_ASK_ENABLED=true` pozostają włączone.
2. Zapisz odrębny losowy `RELAY_AGENT_TOKEN` (min. 32 znaki) w trwałych AI Studio Secrets (lub środowisku usługi). Loader zachowuje istniejący token, ale nie generuje go po restarcie, bo nie pasowałby do Workera. `RELAY_ENABLED=true` włącza relay; nigdy nie wysyłaj wartości tokenu w czacie ani do Git.
3. W terminalu AI Studio uruchom `npm run cf:relay:setup`. Skrypt uzupełnia tylko brakujące sekrety i sprawdza uwierzytelnienie agenta bez pobierania zadań. Jeżeli zgłosi `TOKEN_MISMATCH`, najpierw upewnij się, że `RELAY_AGENT_TOKEN` jest zapisany jako trwały sekret w AI Studio, następnie świadomie uruchom `npm run cf:relay:setup -- --repair-agent`. Tryb naprawy aktualizuje tylko sekret RELAY_AGENT_TOKEN na istniejącym Workerze, wyłącznie po potwierdzonym 401, i weryfikuje uwierzytelnienie. Nie nadpisuje sekretów ChatGPT, MCP, backendu ani zapisu. Zrestartuj preview i sprawdź agentOnline=true; sam test uwierzytelnienia nie jest dowodem działania modelu.
4. Użyj schematu [2809-preview-actions.openapi.yaml](2809-preview-actions.openapi.yaml) w uprawnionym kliencie ChatGPT z istniejącym edge MCP bearer. `POST /api/relay/ask` przyjmuje wyłącznie tekstowe pytanie i opcjonalny kontekst; zwraca `202 queued` i identyfikator, następnie `POST /api/relay/result` odczytuje ten sam wynik. `GET /api/relay/status` podaje czas ostatniego uwierzytelnionego połączenia, nie potwierdza dostępności modeli. Bez faktycznej odpowiedzi hosta nie ma wyniku. Nie używaj endpointu agentowego jako klienta ChatGPT.

Dane pytania są usuwane po odebraniu przez hosta, odpowiedź po 10 min, identyfikatory deduplikacji po 24 h. Nie ma automatycznego ponownego wykonania utraconego zadania. Maksymalnie 4 nowe pytania/minutę, 128 identyfikatorów w oknie retencji; poll co 15 s wyłącznie podczas aktywnego preview (ok. 5760 żądań/dobę przy nieprzerwanej pracy). Nie przesyłaj danych, których nie chcesz udostępniać Cloudflare. Relay ogranicza się do istniejącego tekstowego `si_ask` (bez terminala, zapisu, sterowania fizycznego ani wykonywania poleceń); zwykły lokalny MCP i tryb publicznego originu pozostają bez zmian. Nie oznacza automatycznej rejestracji GPT Actions w ChatGPT.

Opcjonalny prywatny konektor ChatGPT może użyć oddzielnego sekretu Workera `RELAY_CHATGPT_TOKEN` (min. 32 losowe znaki, różny od wszystkich pozostałych tokenów). Jest ważny wyłącznie dla `/api/relay/status`, `/api/relay/ask` oraz `/api/relay/result`; nie autoryzuje `/mcp`, `/ws`, agent/poll, agent/complete ani dostępu do plików. Nie wpisuj go do repozytorium. Dotychczasowy klient MCP nadal działa bez tej zmiennej.
