# Audyt repozytorium 2809

Punktem odniesienia jest commit 7ff66b5. Przegląd objął kod wejściowy Express i WebSocket, przekaźnik, CI, Dockerfile oraz zależności JavaScript. Nie badano działającej infrastruktury, konfiguracji kont Cloudflare ani pakietów systemowych obrazu kontenera.

## Wyniki i poprawki

- **Blokada uruchomienia.** TypeScript zgłosił 40 błędów w server.ts. Brakowało trzech modułów oraz części metod i typów. Przywrócono obsługę zgodną z istniejącym protokołem z 8e0da9e. Zachowano inicjalizację klucza po odczycie środowiska, limit WebSocket i raportowanie stanu przekaźnika. MCP używa dostępnego MitekLlmService. Oddzielny silnik geminiChatEngine nie występuje w repozytorium.
- **Kontrola dostępu.** Usunięto wyjątki od wymogu tunelu i niedokończone trasy /api/chat, /api/chat/history, /api/telemetry i /api/factory-reset. Nie udostępnia się bezpośredniego resetu. Pozostaje /api/vpn/packet. Tryby llm_control i mission_control, raporty AI Debiana i callback zmian plików UI wymagają brakujących implementacji przed ponownym włączeniem.
- **Zaufanie do proxy.** HTTP i WebSocket domyślnie korzystają z adresu bezpośredniego połączenia. Za reverse proxy należy ustawić TRUST_PROXY na listę adresów lub CIDR faktycznych serwerów proxy obsługiwanych przez Express. Proxy musi nadpisywać nagłówki przekazywane przez klienta. Bez tej konfiguracji użytkownicy proxy mogą współdzielić limit IP. HSTS zależy od req.secure.
- **Przekaźnik.** Przywrócono wyłącznie określone polecenia diagnostyczne /2809, rozpoznawanie możliwości agenta i weryfikację źródła odpowiedzi. Po włączeniu przekaźnika uprawniony klient może odczytać parametry hosta. Dostęp do tokenów należy ograniczyć do zaufanych operatorów.

## CVE i zakres weryfikacji

npm audit --json dla package-lock.json zgłosił 0 podatności we wszystkich kategoriach, przy 377 zależnościach w metadanych. Wszystkie 376 odczytanych wpisów pakietów z bun.lock miało zgodną nazwę i wersję w blokadzie npm. Nie wykonywano instalacji Bun. Brak zgłoszeń w bazie npm nie wyklucza innych podatności. Ustalenia lokalne nie mają przypisanych identyfikatorów CVE.

CI wykonuje npm audit z progiem high. Obraz wykonawczy działa jako node, ale zawiera zależności deweloperskie i daje temu użytkownikowi prawo zapisu całego /app. Zalecane jest rozdzielenie katalogów zapisu od kodu po sprawdzeniu wymagań edytora, a także niezależny skan obrazu przed wdrożeniem.

Weryfikacja lokalna wykorzystuje Node 24.22.3 i npm 11.19.1. Po npm ci --ignore-scripts --no-audit uruchom npm run check z możliwością nasłuchu na 127.0.0.1. CI używa Node 22.

Wynik testów to 240 zaliczonych, 0 pominiętych i 0 błędów. Kompilacja Vite oraz kontrola typów powiodły się.
