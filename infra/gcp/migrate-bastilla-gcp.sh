#!/usr/bin/env bash
set -euo pipefail

# Bezpieczny skrypt migracji Bastilla_OS / Statku 2809 do Google Cloud.
# Domyslnie uruchamia sie w trybie --dry-run (nie tworzy zasobow i nie generuje kosztow).
# Uzycie:
#   PROJECT_ID="twoj-projekt-gcp" ./infra/gcp/migrate-bastilla-gcp.sh
#   PROJECT_ID="twoj-projekt-gcp" ./infra/gcp/migrate-bastilla-gcp.sh --execute

PROJECT_ID="${PROJECT_ID:-}"
REGION="${REGION:-europe-west2}"
REPO_NAME="${REPO_NAME:-bastilla-os}"
SERVICE_NAME="${SERVICE_NAME:-bastilla-os-2809}"
BACKUP_BUCKET="${BACKUP_BUCKET:-${PROJECT_ID}-bastilla-2809-backup}"
EXECUTE=0

if [[ "${1:-}" == "--execute" ]]; then
  EXECUTE=1
fi

if [[ -z "$PROJECT_ID" ]]; then
  echo "Blad: ustaw zmienna PROJECT_ID, np.: PROJECT_ID=moj-projekt-gcp $0"
  exit 1
fi

run_cmd() {
  if [[ "$EXECUTE" -eq 1 ]]; then
    "$@"
  else
    echo "[DRY-RUN] $*"
  fi
}

echo "=== Migracja Bastilla_OS (Statek 2809) -> Google Cloud ==="
echo "Projekt: $PROJECT_ID | Region: $REGION | Tryb: $([[ $EXECUTE -eq 1 ]] && echo 'EXECUTE' || echo 'DRY-RUN')"

# 1. Wlaczenie wymaganych API Google Cloud
run_cmd gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  storage.googleapis.com \
  --project="$PROJECT_ID"

# 2. Repozytorium obrazow Artifact Registry
run_cmd gcloud artifacts repositories create "$REPO_NAME" \
  --repository-format=docker \
  --location="$REGION" \
  --description="Obrazy Docker Bastilla_OS / Statek 2809" \
  --project="$PROJECT_ID"

# 3. Bucket Cloud Storage na kopie zapasowe baz SQLite / KV / Vault (wersjonowany)
run_cmd gcloud storage buckets create "gs://${BACKUP_BUCKET}" \
  --location="$REGION" \
  --uniform-bucket-level-access \
  --project="$PROJECT_ID"
run_cmd gcloud storage buckets update "gs://${BACKUP_BUCKET}" --versioning

# 4. Archiwizacja lokalnego folderu data/ (jesli istnieje) i wyslanie do GCS
if [[ -d "data" ]]; then
  ARCHIVE="/tmp/bastilla-2809-data-$(date +%Y%m%d-%H%M%S).tar.gz"
  run_cmd tar -czf "$ARCHIVE" data
  run_cmd gcloud storage cp "$ARCHIVE" "gs://${BACKUP_BUCKET}/snapshots/"
  echo "Kopia lokalnej bazy danych (SQLite WAL + D1 + KV + Vault) przygotowana: $ARCHIVE"
fi

# 5. Budowa i wdrozenie na Cloud Run (wymaga wczesniejszego utworzenia sekretu GEMINI_API_KEY w Secret Manager)
run_cmd gcloud builds submit \
  --config=cloudbuild.yaml \
  --substitutions="_REGION=${REGION},_REPO=${REPO_NAME},_SERVICE=${SERVICE_NAME}" \
  --project="$PROJECT_ID"

echo ""
echo "=== Wazny krok reczny: zakup pakietu 1-rocznego (CUD) ==="
echo "Ten skrypt NIE kupuje zobowiazan finansowych ani nie obciaza konta rozliczeniowego."
echo "Aby wlaczyc rabat 1-roczny (Committed Use Discount), przejdz recznie do:"
echo "  Google Cloud Console -> Billing -> Commitments -> Purchase commitment"
echo "  1) Cloud Run / GKE / Compute Engine: Compute Flexible CUD (1 rok, ~17% oszczednosci)."
echo "  2) Opcjonalne GPU H200 (A3 Ultra): wymaga rezerwacji pojemnosci i osobnej wyceny/CUD w wybranym regionie."
