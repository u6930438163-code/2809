# Mitek_1 Linux SI (v3.0)

Czysta, modularna wersja systemu **Mitek_1** oparta na rzeczywistym środowisku Linux, Node.js, Express, WebSocket oraz React + Tailwind CSS.

## Moduły

- **Czat SI** — prywatne kanały **Nikola Mitek**, **Shadow Mitek** oraz kanał wspólny **Wszyscy** z trybami `Subagent`, `Terminal Linux` i `Rozmowa SI`.
- **Subagenci** — uruchamianie realnych zadań systemowych, diagnostyki, podglądu plików, statusu GitHub/Cloudflare oraz wspólnego audytu.
- **Terminal Linux** — rzeczywiste polecenia Linux wykonywane bezpiecznie (`execFile`, `shell: false`) wyłącznie w katalogu projektu.
- **Pliki i System** — rzeczywiste metryki hosta (CPU, RAM, dysk, uptime, Node.js) oraz przeglądarka i edytor plików repozytorium.
- **GitHub i Cloudflare** — odczyt statusu i historii commitów `Mitek_1 (main)`, bezpieczna wysyłka nowej wersji repozytorium z zachowaniem historii oraz realny test HTTP Cloudflare Worker.

## Konfiguracja sekretów (`Settings → Secrets`)

- `SHADOW_ADMIN_TOKEN` — token logowania operatora (jeśli nieustawiony, przy pierwszym uruchomieniu wyświetla się formularz konfiguracji hasła).
- `GEMINI_API_KEY` — klucz API do trybu **Rozmowa SI** (`@google/genai`). Bez niego tryby `Subagent`, `Terminal Linux`, `Pliki` i audyt nadal działają od razu.
- `GITHUB_TOKEN` — synchronizacja i wysyłka zmian do repozytorium GitHub `u6930438163-code/Mitek_1` (`main`).
- `CLOUDFLARE_API_TOKEN` / `MITEK_API_TOKEN` — opcjonalny token do wdrożeń i API Cloudflare Workers.

## Polecenia

```bash
npm run dev      # uruchomienie lokalne (port 3000)
npm run check    # tsc --noEmit && npm test && npm run build
npm test         # testy jednostkowe backendu i klienta Cloudflare
npm run build    # produkcyjny build Vite (dist/)
```
