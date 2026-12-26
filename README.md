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

## Silnik rozmowy GPT-OSS 20B przez vLLM Statku 2809

Jedynym modelem konwersacji czatu jest `openai/gpt-oss-20b` uruchamiany przez lokalny serwer OpenAI-compatible **vLLM** (`VLLM_BASE_URL=http://127.0.0.1:8000`, `VLLM_MODEL=openai/gpt-oss-20b`). Wymaga serwera Linux z GPU CUDA/ROCm (`>= 16–24 GB VRAM`). Na hoście GPU uruchom `npm run model:setup` (lub `vllm serve openai/gpt-oss-20b --host 127.0.0.1 --port 8000 --max-model-len 32768 --async-scheduling`), a następnie zweryfikuj endpoint przez `npm run model:smoke`.

