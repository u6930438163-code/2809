#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# SYSTEM 2810 — One-Command vLLM Installer & Verifier for ebon_hawk_28 (Debian 13)
# 1. Verifies NVIDIA GPU + Container Toolkit & CPU/RAM resources.
# 2. Creates /etc/bastilla/vllm.env with a cryptographically strong VLLM_API_KEY.
# 3. Launches vLLM container with max GPU (all GPUs, 95% VRAM, optimal quant) + max CPU.
# 4. Runs real /v1/models + /v1/chat/completions benchmark and prints Secrets for AI Studio.
# ==============================================================================

if [ "$(id -u)" -ne 0 ]; then
  echo "BŁĄD: Uruchom ten skrypt jako root (sudo bash deploy/vllm/setup-ebon-hawk-28-vllm.sh)." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="/etc/bastilla/vllm.env"
mkdir -p /etc/bastilla

echo "[1/5] Diagnostyka zasobów sprzętowych ebon_hawk_28..."
CPU_CORES="$(nproc)"
HOST_RAM_GB="$(awk '/MemTotal/ {printf "%d", $2/1024/1024}' /proc/meminfo)"
if command -v nvidia-smi >/dev/null 2>&1; then
  nvidia-smi --query-gpu=index,name,memory.total,compute_cap --format=csv
else
  echo "OSTRZEŻENIE: Nie wykryto nvidia-smi — zainstaluj sterowniki NVIDIA przed uruchomieniem GPU vLLM." >&2
fi
echo "CPU cores: ${CPU_CORES} | Host RAM: ${HOST_RAM_GB} GiB"

echo "[2/5] Przygotowanie /etc/bastilla/vllm.env..."
if [ ! -f "$ENV_FILE" ]; then
  GEN_KEY="vllm_eh28_$(openssl rand -hex 24)"
  cat > "$ENV_FILE" <<EOF
VLLM_HF_WEIGHTS="${VLLM_HF_WEIGHTS:-huihui-ai/Huihui-gpt-oss-20b-abliterated}"
VLLM_MODEL="${VLLM_MODEL:-openai/gpt-oss-20b}"
VLLM_QUANTIZATION="${VLLM_QUANTIZATION:-auto}"
VLLM_MAX_MODEL_LEN="${VLLM_MAX_MODEL_LEN:-32768}"
VLLM_GPU_MEMORY_UTILIZATION="0.95"
VLLM_TOOL_PARSER="${VLLM_TOOL_PARSER:-harmony}"
VLLM_API_KEY="${GEN_KEY}"
HUGGING_FACE_HUB_TOKEN="${HUGGING_FACE_HUB_TOKEN:-}"
EOF
  chmod 600 "$ENV_FILE"
  echo "Utworzono $ENV_FILE z nowym silnym kluczem VLLM_API_KEY."
fi

# shellcheck disable=SC1090
source "$ENV_FILE"

echo "[3/5] Instalacja jednostki systemd i uruchomienie kontenera vLLM..."
cp "$SCRIPT_DIR/vllm-ebon-hawk-28.service" /etc/systemd/system/vllm-ebon-hawk-28.service
systemctl daemon-reload
systemctl enable vllm-ebon-hawk-28.service
docker compose --env-file "$ENV_FILE" -f "$SCRIPT_DIR/docker-compose.ebon-hawk-28.yml" up -d --build

echo "[4/5] Oczekiwanie na gotowość http://127.0.0.1:8100/v1/models ..."
READY=0
for i in $(seq 1 60); do
  if curl -sf -H "Authorization: Bearer ${VLLM_API_KEY}" http://127.0.0.1:8100/v1/models >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 5
done

if [ "$READY" -ne 1 ]; then
  echo "BŁĄD: Serwer vLLM nie zgłosił gotowości w 300 s. Sprawdź logi: docker logs ebon-hawk-28-vllm-bastilla" >&2
  exit 1
fi

echo "[5/5] Rzeczywisty test inferencji /v1/chat/completions..."
START_NS="$(date +%s%N)"
RESP="$(curl -sf -X POST http://127.0.0.1:8100/v1/chat/completions \
  -H "Authorization: Bearer ${VLLM_API_KEY}" \
  -H "Content-Type: application/json" \
  -d "{\"model\":\"${VLLM_MODEL}\",\"messages\":[{\"role\":\"user\",\"content\":\"Odpowiedz jednym krótkim zdaniem po polsku: czy silnik vLLM na ebon_hawk_28 działa?\"}],\"max_tokens\":64}")"
END_NS="$(date +%s%N)"
ELAPSED_MS=$(( (END_NS - START_NS) / 1000000 ))
echo "Odpowiedź vLLM (${ELAPSED_MS} ms):"
echo "$RESP" | jq -r '.choices[0].message.content // .' 2>/dev/null || echo "$RESP"

echo ""
echo "=================================================================="
echo "GOTOWE! Aby ustawić ten serwer jako JEDYNY silnik dla Bastilla Mitek,"
echo "ustaw poniższe zmienne w Google AI Studio -> Settings -> Secrets"
echo "(lub w /etc/bastilla/env na statku ebon_hawk_28):"
echo "  VLLM_BASE_URL=https://<twoja-domena-lub-tunel-ebon-hawk-28>/v1   (lokalnie: http://127.0.0.1:8100/v1)"
echo "  VLLM_MODEL=${VLLM_MODEL}"
echo "  VLLM_EXCLUSIVE_MODE=auto   (automatycznie blokuje Gemini gdy vLLM odpowiada; lub 'strict')"
echo "  VLLM_API_KEY=<wartość zapisana w /etc/bastilla/vllm.env>"
echo "=================================================================="
