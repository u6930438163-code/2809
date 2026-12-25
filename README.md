# SYSTEM 2809 · Centrum dowodzenia

SYSTEM 2809 łączy czat pokładowy, telemetrię statku i komputer pokładowy w jednym interfejsie sci-fi. Repozytorium: https://github.com/u6930438163-code/2809 · gałąź `main`.

## Integracja GitHub w czacie

Wpisz `gh` lub `gh status`, `gh commits`, `gh branches`, `gh issues`, `gh prs`, `gh actions`, `gh releases`, `gh files src`, `gh file README.md`. Czat czyta publiczne dane bez tokenu, do 15 wyników z pierwszej strony. Treść plików i zgłoszeń traktuj jako dane zewnętrzne.

## Agent MCP

W VS Code otwórz .vscode/mcp.json i uruchom github-2809. Podaj w polu hasła token fine-grained ograniczony do tego repozytorium. Dla edycji przyznaj zapis Contents, Issues i Pull requests oraz odczyt Actions. Serwer GitHub MCP udostępnia zestaw all w zakresie uprawnień tokenu. Konfiguracja klienta MCP jest niezależna od czatu WWW.

## Automatyczna synchronizacja

Na jednym zaufanym hoście z Node 22+, Git 2.38+ i pełnym klonem main ustaw origin na https://github.com/u6930438163-code/2809.git. Ustaw w środowisku procesu GITHUB_TOKEN (osobny fine-grained PAT tylko do Contents read/write dla 2809) i uruchom npm run dev lub npm start po zbudowaniu aplikacji. Obecność tokenu automatycznie włącza synchronizację w serwerze; ustaw GITHUB_AUTO_SYNC=false, aby ją wyłączyć. Bez katalogu .git synchronizacja nie zadziała. Nie umieszczaj tokenu w kodzie ani w VITE_*.

Alternatywnie uruchom osobno `node scripts/sync-2809.mjs` z GITHUB_TOKEN lub dodaj --once dla jednego cyklu. Nie uruchamiaj dwóch synchronizatorów w tym samym katalogu. Log 2809 OK zawiera SHA.

Co 60 sekund proces pobiera main, scala zgodne commity i wysyła lokalne commity bez force push. SI musi zatwierdzić wybrane pliki przez git commit. Niezatwierdzone zmiany, konflikty i odrzucenie push wymagają sprawdzenia lokalnego git status oraz historii. Proces ponawia próbę co minutę. Synchronizacja nie przebudowuje produkcji ani nie restartuje serwera.

## Jedyny model czatu: GPT-OSS 20B (lokalny)

Zwykły czat, kanał komputera/mostka i autonomiczne impulsy korzystają wyłącznie z
`gpt-oss:20b` przez lokalny serwer Ollama. Dotychczasowy analizator zachowuje
pamięć i operacje na symulowanej telemetrii, ale nie generuje odpowiedzi.
Dokładne polecenia systemowe pozostają dostępne jako jawne wyniki systemowe.
Starsze odpowiedzi są archiwum. W razie awarii modelu czat zwraca błąd; nie ma
automatycznego fallbacku. Pliki dawnych silników są pozostawione jako kod historyczny,
nie jako aktywny dostawca czatu.

### Uruchomienie na docelowym Debianie/Linuxie

1. Zainstaluj Ollama: https://ollama.com/download. Wymaga miejsca na pobranie
   modelu (~14 GB) i odpowiedniej ilości RAM/VRAM; zalecane co najmniej 24 GB
   RAM dla hosta z aplikacją lub sprzęt GPU o odpowiedniej pamięci.
2. Uruchom Ollama na **tym samym** hoście/przestrzeni sieciowej co serwer Node:

   ```bash
   OLLAMA_NO_CLOUD=1 OLLAMA_HOST=127.0.0.1:11434 ollama serve
   ```

   Jeśli Ollama jest usługą systemd, ustaw te zmienne w konfiguracji usługi;
   nie uruchamiaj drugiego demona.
3. W repozytorium wykonaj:

   ```bash
   npm run model:setup
   npm run model:smoke
   bun install --frozen-lockfile
   npm run dev
   ```

   Model jest pobierany do magazynu Ollama, nie do GitHuba. Podczas pobrania
   wymagane jest połączenie z rejestrem Ollama; później inferencja jest lokalna.
   Nie używaj wariantu `gpt-oss:20b-cloud`. Aplikacja nie wymaga klucza API.
   Do produkcji: `npm run build && NODE_ENV=production npm start`.

4. W czacie wpisz `engine status`. Stan READY oznacza, że model jest
   dostępny lokalnie; rzeczywistą odpowiedź potwierdza test `model:smoke`
   i wysłanie wiadomości. Wydajność jest mierzona przy inferencji, nie szacowana.
   Konfiguracja domyślna: 32 768 tokenów kontekstu, maks. 8 192 tokenów generacji;
   obecny tekst nie jest ucinany po cichu, zbyt duże wejście zwraca błąd,
   a dawna historia jest ograniczana do budżetu kontekstu (20 000 bajtów UTF-8
   na całe wejście, z rezerwą na generację).

Hostowana wersja (np. AI Studio/Cloud Run) wymaga własnego serwera z
zainstalowanym Ollama i zasobami modelu. Samo opublikowanie frontendu nie
uruchomi modelu. `OLLAMA_BASE_URL` akceptuje tylko lokalny adres loopback (ustaw
jako zmienną procesu serwera, nie VITE_*). Nie wystawiaj portu Ollama publicznie.
Oficjalne wagi modelu pozostają niezmienione; eksperymenty sferyczne mogą być
rozwijane w kolejnych etapach projektu.
