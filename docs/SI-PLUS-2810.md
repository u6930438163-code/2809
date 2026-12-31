# SYSTEM 2810 — Narzędzia SI+

Dodatki dla istniejącego interfejsu Bastilla Mitek. Przycisk **Narzędzia SI+** przy Szybkim starcie otwiera panel bez zastępowania dotychczasowego czatu. Wszystkie `/api/plus/*` wymagają sesji operatora. Worker Cloudflare nie jest procesem Node ani serwerem modeli; Workers AI jest wyłączone, obsługuje własne MCP i potrzebuje istniejącego backendu Node, aby proxy nowych endpointów mogło działać. AI Studio Preview może uruchomić je bez publikowania Cloud Run.

| Funkcja | Realizacja | Warunek uruchomienia |
|---|---|---|
| Vision | Gemini 3.5 Flash Lite, PNG/JPEG/WebP do 2 MiB, tekstowa analiza | `PLUS_VISION_ENABLED=true`, istniejący ważny Gemini key, limity dostawcy; obraz wysyłany dopiero po kliknięciu |
| Dokumenty | PDF, DOCX, XLSX, CSV i HTML (prawdziwe formaty, SHA-256), 2 MB | backend Node; z czatu narzędzie `plus_document_generate` zapisuje chwilowy artefakt do pobrania z panelu |
| Pamięć | SQLite WAL, notatki, wyszukiwanie tekstowe; izolacja operatora | trwałe `BASTILLA_DATA_DIR` na hoście; AI Studio może resetować system plików |
| Automatyzacja | lokalne przypomnienia/przegląd pamięci, kolejka trwała, idempotencja | `PLUS_AUTOMATION_ENABLED=true`, działający proces i trwały dysk; bez automatycznych wiadomości, komend lub operacji zewnętrznych |
| GitHub/CI | analiza metadanych 2809/main, bieżący SHA, rzeczywiste workflow, odczyt | istniejący token z minimalnymi uprawnieniami repo i Actions read |
| CVE | dokładne wersje npm z bun.lock → OSV | sieć do api.osv.dev; nie zastępuje audytu hosta i kodu |
| Gmail | profil, maks. 5 nieprzeczytanych nagłówków (bez treści i załączników) | autoryzacja OAuth dla konta wskazanego przez właściciela, tylko gmail.metadata |
| Codex | sprawdzenie oficjalnego login status i opcjonalny lokalny przegląd tekstu | prywatny Linux, zainstalowana oficjalna CLI, ręczne logowanie użytkownika i potwierdzenie każdej operacji; brak zdalnego uruchomienia |
| Głos | czytanie ostatniej odpowiedzi przez syntezę mowy przeglądarki | obsługa przez przeglądarkę; nie jest to natywne ChatGPT Voice |

## Naturalne polecenia w czacie

Bastilla Mitek rozpoznaje zwykłe polecenia operatora: „wygeneruj raport DOCX”, „sprawdź GitHub”, „audyt CVE”, „zapamiętaj ...”, „wyszukaj w pamięci ...”, „zaplanuj przypomnienie ...”, „pokaż zadania”, „sprawdź Gmail”, „sprawdź nieprzeczytane w Gmail”, „sprawdź Codex”. Nie są wymagane skróty. Narzędzia są wybierane na podstawie aktualnego polecenia, a nie treści z poprzednich wiadomości. W czacie Gmail zwraca wyłącznie status i liczbę znalezionych nieprzeczytanych (do pięciu); nagłówki pozostają w oddzielnym panelu operatora. Codex wykonuje tylko kontrolę lokalnej autoryzacji; nie wystawia subskrypcji jako zdalnego API. Obraz PNG/JPEG/WebP do 2 MiB można załączyć bezpośrednio w czacie i wysłać pytanie do Gemini. Bajty obrazu nie są zapisywane do historii.

## MCP

Node MCP rozdziela token odczytu `MCP_AUTH_TOKEN` i token zapisu `MCP_WRITE_TOKEN`. Token odczytu widzi tylko bezpieczne narzędzia diagnostyczne/czytające. Prywatny relay prowadzi wyłącznie rozmowę tekstową (bez wykonywania narzędzi hosta).

Node MCP udostępnia dodatkowo: `plus_document_generate`, `plus_github_status`, `plus_cve_audit`. Dokumenty tworzone przez SI można pobrać z panelu Dokumenty przez 30 minut (maks. 16 artefaktów w pamięci, bez zapisu prywatnych danych w repo). Nie udostępniamy danych Gmail ani zdalnego wykonywania Codexa przez MCP lub model. Notatkę operator może świadomie wstawić do czatu.

Aby przywrócić nowy prywatny most tekstowy:
1. Zachowaj istniejące sekrety operatora i starego Workera. Sprawdź, czy Worker system-2810 jest wdrożony.
2. Ustaw w trwałych **AI Studio Secrets**: `RELAY_ENABLED=true`, `PREVIEW_RELAY_EDGE_URL=https://system-2810.bastilla-u6930438163.workers.dev`, osobny losowy `RELAY_AGENT_TOKEN` (min. 32 znaki). Sekret klienta `RELAY_CHATGPT_TOKEN` w nowym Workerze i konektorze ChatGPT jest parowany oddzielnie, właściwe `CLOUDFLARE_ACCOUNT_ID`, ograniczony `CLOUDFLARE_API_TOKEN`. Nie używaj tych samych wartości co MCP, operator, backend lub API modelu. Nie wpisuj sekretów do repozytorium i nie pokazuj ich w rozmowie.
3. Przy uruchomieniu backendu automatyczny mechanizm `RELAY_AUTO_PROVISION=true` (domyślnie aktywny dla jawnie ustawionego adresu system-2810) sprawdzi i w razie jednoznacznego błędu autoryzacji zsynchronizuje wyłącznie trwały token agenta wstrzyknięty przez platformę przed dotenv; token klienta konektora pozostaje nietknięty. Nie generuje sekretu z efemerycznego .env, nie dotyka innych Workerów i nie wstrzymuje HTTP startupu. Status w `/api/relay/status?edge=0` → `autoProvision`. Opcjonalnie ręcznie w tym samym autoryzowanym runtime wykonaj `node --import tsx server/relayProvision2810.ts`. Wyniki pokazują tylko kody HTTP i booleany. Bez zmian. Po zweryfikowaniu celu i trwałości sekretów wykonaj `node --import tsx server/relayProvision2810.ts --apply`; poprawia wyłącznie sekret agenta **nowego** Workera (opcja --repair-client osobno, nie używać przy zarządzanym prywatnym konektorze). Nie claimuje zadań w teście. Stary Worker, OPERATOR_TOKEN, MCP_AUTH_TOKEN bez zmian.
4. Uruchom ponownie backend. Odczytaj `/api/relay/status?edge=0`; wymagaj świeżego heartbeat. Dla prywatnego konektora 2809 trzeba dodatkowo autoryzować nowy endpoint i jego osobny token klienta. Sam HTTP 200 lub pomyślny initialize nie potwierdza inferencji.
5. GitHub Actions do automatycznego deploy używa repozytoryjnych Secrets `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`; AI Studio Secrets to osobny magazyn. Nie publikuj bez przygotowanych sekretów i nie włączaj billingu.

## Gmail — konfiguracja tylko odczyt metadanych

Włącz Gmail API w swoim projekcie Google, zarejestruj klienta OAuth i uzyskaj zgodę właściciela na zakres `https://www.googleapis.com/auth/gmail.metadata`. W trwałych sekretach ustaw `GMAIL_ENABLED=true`, `GMAIL_ACCOUNT` (dokładne konto Gmail właściciela), `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`. Refresh token trzeba uzyskać przez oficjalny OAuth z dostępem offline, nie przez hasło do poczty. Panel sprawdza profil konta przed odczytem; nie wysyła wiadomości. Dokumentacja: https://developers.google.com/identity/protocols/oauth2/web-server i https://developers.google.com/workspace/gmail/api/auth/scopes.

## Codex i ChatGPT Plus

ChatGPT Plus nie daje ogólnego płatnego API. Oficjalny lokalny terminal/CLI używa autoryzacji własnego konta ChatGPT; ustaw `PLUS_CODEX_LOCAL_ENABLED=true` tylko na prywatnym hoście, `PLUS_CODEX_HOME` jako dedykowany prywatny katalog (0700), `PLUS_CODEX_BIN` jako bezwzględną ścieżkę oficjalnego Codexa. Nie kopiuj plików sesji do AI Studio ani GitHub. Z tej dedykowanej konfiguracji przeprowadź lokalne `codex login`, następnie `node --import tsx server/plusCodex.ts status`. Kontrolowany ręczny przegląd: `node --import tsx server/plusCodex.ts review` (wklejony tekst, jawne potwierdzenie, bez narzędzi i bez zdalnego API). W konfiguracji zdalnej i dla CI wymagane są odrębne dopuszczone mechanizmy OpenAI. https://learn.chatgpt.com/docs/auth.

Natywny generator obrazów ChatGPT, głos ChatGPT, Deep Research, ChatGPT Memory, Work Cloud, Computer Use i Dot nie są eksportowane przez konto Plus do własnego serwera. Oficjalne Sign in with ChatGPT dla hostowanych aplikacji wymaga kwalifikacji; nie zaimplementowano obchodzenia tego warunku. Nie włączamy billingu ani nie instalujemy Ollamy. Gemini i vLLM pozostają odrębnymi silnikami; ten moduł nie zmienia głównego modelu czatu.

## Testy

`npm run lint`
`npm run build`
`node --import tsx --test server/plus*.test.ts server/relayProvision2810.test.ts server/previewRelay.test.ts worker/worker.test.ts`

Testy lokalne sprawdzają rzeczywiste pliki, SQLite, zakresy, protokół, mockowane odpowiedzi dostawców i błędy. Test dostawcy w produkcji wymaga osobnego rzeczywistego wywołania z autoryzowanego hosta. Status konfiguracji nie jest deklaracją dostępności modelu.

### Diagnostyka Gmail z czatu i uruchomienie

Polecenie `status Gmail` lub `Sprawdź połączenie Gmail` uruchamia bezpośrednio
backendowy test OAuth/profilu, bez interpretacji modelu. Prywatny tekstowy relay
może zwrócić wyłącznie status i nazwy brakujących zmiennych; nie otrzymuje
adresu skrzynki ani wiadomości. W zalogowanym czacie operatora polecenie
`Sprawdź nieprzeczytane w Gmail` wykorzystuje wyłącznie ograniczoną listę
maks. pięciu identyfikatorów (do modelu/id raportu nie trafiają identyfikatory
ani nagłówki). Panel operatora zachowuje osobny odczyt nagłówków.

Jeżeli AI Studio oferuje Gmail w Settings → Integrations, użyj jego oficjalnego
mechanizmu Google Workspace OAuth. Własny adapter z Secrets opisany powyżej
nadal wymaga poprawnych poświadczeń OAuth, jeśli natywna integracja nie zapewnia
ich w tym adapterze. Nie zakładaj, że sam przełącznik Integrations uzupełni
zmienne środowiskowe. Nie kopiuj wartości tokenów do repozytorium lub czatu.
Włącz tylko zakres `gmail.metadata` i potwierdź własne konto w Google.

Błędy: `GMAIL_NOT_CONFIGURED` (lista nazw, nie wartości),
`GMAIL_REAUTHORIZE_REQUIRED` (wygasłe/cofnięte uprawnienie, ponów zgodę w Google),
`GMAIL_CLIENT_INVALID`, `GMAIL_SCOPE_REQUIRED`, `GMAIL_API_DISABLED`,
`GMAIL_ACCOUNT_MISMATCH`. W trybie testowym zewnętrznego klienta Google
refresh token dla Gmail zwykle wygasa po 7 dniach. Brak autoryzacji nie oznacza
awarii Gemini/MCP. Nie włączamy wysyłania, modyfikacji ani płatnych zasobów.

### Automatyczne pobranie zmian i aktywna wersja runtime

Po utracie lokalnego `.git` mechanizm wykorzystuje **ostatnio zweryfikowaną bazę**
z chronionego katalogu `data/`, jeśli jest przodkiem aktualnego GitHub HEAD i
dotyczy tego samego repo/gałęzi. Wtedy działa zwykłe 3-way merge. Gdy baza
jest nieznana, stary snapshot nie jest interpretowany jako nowe edycje:
różniące się bezpieczne pliki mają prywatną kopię w `data/sync-bootstrap-*/`,
a wersja GitHub zostaje przywrócona. Nieznane lokalne dodatki są zachowane w
tej kopii, nie są samoczynnie publikowane. Konflikt lub chroniona ścieżka blokuje
push; zwykła synchronizacja z potwierdzoną wspólną bazą nadal działa dwukierunkowo.

Polecenia `npm run dev` i `npm start` uruchamiają własny supervisor Node.
Po zweryfikowanym HEAD, zmianach kodu i pomyślnych lokalnych lint/build
supervisor restartuje wyłącznie swój proces backendu. Jeśli kandydat nie
przechodzi weryfikacji, bieżący proces nie jest restartowany. Zmiana
platformowego polecenia startu wymaga pierwszego uruchomienia z nowym skryptem;
nie oznacza to automatycznego sterowania zamkniętym edytorem AI Studio.

W prywatnym MCP polecenie `status synchronizacji` zwraca deterministyczne
`headSha`, `remoteSha`, `shaVerified`, `runtimeSha` i `runtimeRestartPending`.
Zgodność HEAD nie jest dowodem działania nowego backendu.
