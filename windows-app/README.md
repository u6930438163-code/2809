# Bastilla Mitek Desktop (SYSTEM 2810) — Aplikacja Windows

Natywna aplikacja desktopowa na Windows (Electron + TypeScript + React + Vite + `electron-builder`), która zamienia czat z **Bastillą Mitek** w centrum dowodzenia Twoim komputerem.

## Najważniejsze możliwości

- **Agentowa pętla wykonywania poleceń (Tool-Calling Loop)** — Bastilla nie tylko odpowiada, ale sama uruchamia potrzebne narzędzia Windows krok po kroku i podsumowuje rzeczywiste wyniki.
- **3 tryby połączenia AI** (klucze szyfrowane lokalnie przez **Windows DPAPI / `safeStorage`**):
  1. **Google Gemini API** (domyślny, np. `gemini-2.5-flash`) z natywnym function calling.
  2. **OpenAI-compatible / lokalny vLLM / Ollama / LM Studio** (dowolny Base URL + model).
  3. **Most SYSTEM 2810 Backend** (połączenie z serwerem `u6930438163-code/2809`).
- **Komendy bezpośrednie (działają nawet bez klucza API!)**:
  - `/ps <polecenie>` — PowerShell
  - `/cmd <polecenie>` — CMD
  - `/sysinfo` — pełna diagnostyka komputera (CPU, RAM, dyski, sieć, uptime)
  - `/ls [ścieżka]` — lista plików i folderów
  - `/read <ścieżka>` — podgląd pliku tekstowego
  - `/open <ścieżka_lub_url>` — otwarcie programu, folderu lub strony
  - `/procs [filtr]` — lista uruchomionych procesów
  - `/clear`, `/help`
- **12 natywnych narzędzi Windows**: `run_powershell`, `run_cmd`, `system_info`, `list_processes`, `list_directory`, `read_file`, `write_file`, `search_files`, `open_path_or_url`, `clipboard_read`, `clipboard_write`, `http_request`.
- **Kontrola bezpieczeństwa**:
  - **Tryb Bezpieczny (domyślny)**: narzędzia tylko-do-odczytu działają od razu, a operacje wykonawcze/zapisujące pokazują w czacie kartę **Zatwierdź / Odrzuć** z pełnym podglądem komendy.
  - **Tryb Autonomiczny**: Bastilla wykonuje polecenia krok po kroku automatycznie (z przyciskiem **Przerwij**), ale operacje wysoce destrukcyjne (`format`, `diskpart`, `Remove-Item -Recurse -Force C:\`, `rd /s /q C:\`, `shutdown /p`, zapis do `C:\Windows\`) **zawsze** wymagają jawnego potwierdzenia.
- **Integracja z Windows**: ikona w zasobniku (System Tray), minimalizacja do traya, globalny skrót **`Ctrl+Shift+B`**, trwała historia rozmów oraz eksport do Markdown.

---

## Jak pobrać gotowy plik `.exe` (GitHub Actions)

Workflow `.github/workflows/bastilla-windows-app.yml` buduje aplikację bezpośrednio na `windows-latest`:

1. Wejdź w zakładkę **Actions → Bastilla Mitek Desktop • Windows (.exe)** w repozytorium GitHub.
2. Otwórz najnowszy zielony przebieg (lub kliknij **Run workflow**).
3. Pobierz artefakt **`bastilla-mitek-windows-exe`** — w środku znajdziesz:
   - **`Bastilla-Desktop-2810-1.0.0-x64-nsis.exe`** — klasyczny instalator Windows (ze skrótem na Pulpicie i w Menu Start),
   - **`Bastilla-Desktop-2810-1.0.0-x64-Portable.exe`** — wersja przenośna bez instalacji.

> **Uwaga Windows SmartScreen:** Jeśli build nie jest podpisany komercyjnym certyfikatem Code Signing, Windows przy pierwszym uruchomieniu wyświetli niebieski komunikat ochrony. Kliknij **Więcej informacji → Uruchom mimo to**.

---

## Rozwój i lokalne uruchamianie (Windows / Linux)

```bash
cd windows-app
npm install
npm run typecheck
npm test
npm run build
```

Uruchomienie aplikacji desktopowej lokalnie (na Windows):

```bash
npm start
```

Zbudowanie lokalnych paczek `.exe` (na Windows):

```bash
npm run package:win
```
