# Oddzielne kanały Bastilla MAIN i 2810

- `main`: dotychczasowy kod web/MCP i synchronizacja istniejącego UI AI Studio. Prywatna Witryna MAIN jest wejściem do rozmowy, a jej źródło i deployment obsługuje Sites. Nie resetujemy ani nie usuwamy dotychczasowego drzewa.
- `bastilla-os-2810`: osobny tor rozwoju dystrybucji Debian 13, KDE Plasma, Bastilla Command Center, broker administracji, daemon, ISO/QCOW2/RAW i testy. Jego workflow buduje i testuje eksperymentalną dystrybucję niezależnie od MAIN. Nie wdraża się automatycznie na istniejący Worker. Przy przyszłej instalacji na rzeczywistym 2810 host ustaw `GITHUB_BRANCH=bastilla-os-2810` i pozostaw auto-sync wyłączony do weryfikacji.
- `system-2810`: starsza gałąź; zachowana bez zmian, ma osobną historię. Nie resetować i nie wymuszać połączenia historii.
- Prywatny frontend MAIN: https://si-2809-konektor-ylns6b.evergreenflour16.chatgpt.site
- Istniejący interfejs Worker 2810: https://system-2810.bastilla-u6930438163.workers.dev (nie jest to pełny Debian ani niezależna inferencja).
- Główny backend 2810: rzeczywisty Debian, dedykowany użytkownik, osobny token agentowy i heartbeat. Do momentu potwierdzenia jego obecności aktywny pozostaje dotychczasowy AI Studio; nie przełączamy routingu na podstawie konfiguracji ani etykiety.
- Dane i sekrety nie są automatycznie powielane między hostami. Migracja wymaga kopii, testu odczytu i świadomego przełączenia po weryfikacji.
