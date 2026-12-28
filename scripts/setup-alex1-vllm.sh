#!/usr/bin/env bash
# Start Ship Alex_1's Hybrid GPU + CPU OpenAI-compatible vLLM server (Debian 13 Trixie bridge).
set -euo pipefail

export VLLM_BASE_URL="${VLLM_BASE_URL:-http://127.0.0.1:8100}"
export ALEX1_VLLM_MODEL="${ALEX1_VLLM_MODEL:-${VLLM_MODEL:-openai/gpt-oss-20b}}"
export ALEX1_CPU_OFFLOAD_GB="${ALEX1_CPU_OFFLOAD_GB:-8}"
export ALEX1_SWAP_SPACE_GB="${ALEX1_SWAP_SPACE_GB:-16}"
export ALEX1_MAX_MODEL_LEN="${ALEX1_MAX_MODEL_LEN:-32768}"
export HF_HUB_DISABLE_TELEMETRY=1

VLLM_PORT="$(node -e "const u = new URL(process.env.VLLM_BASE_URL); console.log(u.port || '8100');")"

if ! command -v vllm >/dev/null 2>&1; then
  printf '%s\n' 'vLLM is not installed in this environment. Install vLLM (pip install "vllm>=0.10.2") on your Debian 13 host to run Alex_1 Hybrid GPU+CPU inference.' >&2
  exit 1
fi

HAS_GPU=0
if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi >/dev/null 2>&1; then
  HAS_GPU=1
fi

if [ "${HAS_GPU}" -eq 1 ]; then
  printf '%s\n' "Starting Alex_1 vLLM Hybrid GPU+CPU (${ALEX1_VLLM_MODEL}) on ${VLLM_BASE_URL} (cpu-offload=${ALEX1_CPU_OFFLOAD_GB}GB, swap=${ALEX1_SWAP_SPACE_GB}GB)..."
  exec vllm serve "${ALEX1_VLLM_MODEL}" \
    --host 127.0.0.1 \
    --port "${VLLM_PORT}" \
    --cpu-offload-gb "${ALEX1_CPU_OFFLOAD_GB}" \
    --swap-space "${ALEX1_SWAP_SPACE_GB}" \
    --max-model-len "${ALEX1_MAX_MODEL_LEN}" \
    --async-scheduling
else
  printf '%s\n' "No GPU detected — starting Alex_1 vLLM CPU mode (${ALEX1_VLLM_MODEL}) on ${VLLM_BASE_URL} (swap=${ALEX1_SWAP_SPACE_GB}GB)..."
  exec vllm serve "${ALEX1_VLLM_MODEL}" \
    --host 127.0.0.1 \
    --port "${VLLM_PORT}" \
    --swap-space "${ALEX1_SWAP_SPACE_GB}" \
    --max-model-len "${ALEX1_MAX_MODEL_LEN}" \
    --async-scheduling
fi
