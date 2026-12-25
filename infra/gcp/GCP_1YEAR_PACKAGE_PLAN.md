# Plan migracji Bastilla_OS (Statek 2809) do Google Cloud i rekomendacja pakietu 1-rocznego

> **Ważna informacja:** Asystent nie może zawierać płatnych umów, aktywować rozliczeń ani kupować zobowiązań 1-rocznych w Twoim imieniu. Zakup pakietu (Billing / Committed Use Discounts) wymaga ręcznego zatwierdzenia w konsoli Google Cloud Billing.

## 1. Co przygotowano automatycznie w projekcie
- `Dockerfile` — kontener produkcyjny (`node:22-bookworm-slim`, użytkownik nieuprzywilejowany `node`, port `8080`, obsługa `dist/` oraz `node:sqlite`).
- `.dockerignore` — zabezpieczenie przed wysłaniem `.env`, `data/` i lokalnych sekretów do obrazu.
- `cloudbuild.yaml` — potok Google Cloud Build → Artifact Registry → **Cloud Run** (`europe-west2`, 2 vCPU, 2 GiB RAM, `min-instances=1`, `--session-affinity`, sekret `GEMINI_API_KEY` z Secret Manager).
- `infra/gcp/migrate-bastilla-gcp.sh` — skrypt `gcloud` (domyślnie `--dry-run`, bezpieczny bez generowania kosztów): włącza API, tworzy Artifact Registry, wersjonowany bucket Cloud Storage na kopie zapasowe `data/` (SQLite WAL + D1 + KV + Vault) i wdraża usługę na Cloud Run.

## 2. Rzeczywiste opcje pakietu 1-rocznego w Google Cloud
1. **Rekomendowany rdzeń Bastilla_OS (Cloud Run + Cloud Storage + Secret Manager)**
   - Usługa: **Cloud Run** (region `europe-west2`, `min-instances=1` dla ciągłości tunelu VPN E2E i sesji).
   - Rabat 1-roczny: **Compute Flexible Committed Use Discount (1 rok)** — obejmuje wspólnie **Cloud Run, GKE i Compute Engine** (typowo ok. **17%** zniżki względem stawek on-demand przy stałym wykorzystaniu).
   - Pamięć trwała: **Cloud Storage** (kopie `data/`), opcjonalnie **Cloud SQL** lub **Firestore** jako zewnętrzna baza trwała (ponieważ dysk kontenera Cloud Run jest ulotny przy restartach).

2. **Opcjonalny klaster GPU klasy H200 (Compute Engine `a3-ultragpu-8g` / A3 Ultra)**
   - Pełny węzeł **A3 Ultra** to **8× NVIDIA H200 (141 GB HBM3e)**, 224 vCPU i ~2952 GB RAM.
   - Orientacyjny koszt **on-demand**: ok. **$10.60–$12.87 / GPU-godz.** (ponad **$84.80/godz.** za pełny węzeł 8-GPU, w skali roku bez rabatów setki tysięcy USD), a przydział wymaga wcześniejszej rezerwacji pojemności oraz osobnego **1-year resource-based CUD**.
   - Dla aplikacji Bastilla_OS korzystającej z **Gemini API** w chmurze, lokalne GPU H200 nie jest wymagane — Cloud Run + API Gemini pokrywa pełną funkcjonalność przy ułamku kosztu.

## 3. Jak dokończyć migrację i zakup ręcznie
1. Użyj przycisku **Publish** w AI Studio (najprostsze wdrożenie aplikacji na Cloud Run) **lub** uruchom:
   ```bash
   PROJECT_ID="twoj-projekt-gcp" ./infra/gcp/migrate-bastilla-gcp.sh
   # Po sprawdzeniu podgladu DRY-RUN:
   PROJECT_ID="twoj-projekt-gcp" ./infra/gcp/migrate-bastilla-gcp.sh --execute
   ```
2. W **Google Cloud Console → Security → Secret Manager** dodaj sekret `GEMINI_API_KEY` (oraz opcjonalne tokeny Cloudflare/GitHub).
3. W **Google Cloud Console → Billing → Commitments → Purchase commitment** wybierz ręcznie **1-year Compute Flexible CUD** (dopasowany do docelowego budżetu godzinowego) i potwierdź płatność na swoim koncie rozliczeniowym.
