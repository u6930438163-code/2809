#!/usr/bin/env bash
# OpenAI-compatible vLLM server for Llama 3.1 8B Instruct (Abliterated / Uncensored).
# Bound strictly to loopback (127.0.0.1:8100). Never expose this port directly to the Internet.
# Requires a Linux host with >= 12-16 GB RAM (or NVIDIA GPU >= 8-12 GB VRAM) and vllm installed.
set -euo pipefail

export VLLM_BASE_URL="${VLLM_BASE_URL:-http://127.0.0.1:8100}"
export VLLM_MODEL="${VLLM_MODEL:-llama-3.1-8b-uncensored}"
export LLAMA_HF_WEIGHTS="${LLAMA_HF_WEIGHTS:-huihui-ai/Meta-Llama-3.1-8B-Instruct-abliterated}"
export LLAMA_QUANTIZATION="${LLAMA_QUANTIZATION:-}"
export LLAMA_MAX_MODEL_LEN="${LLAMA_MAX_MODEL_LEN:-16384}"
export LLAMA_GPU_MEMORY_UTILIZATION="${LLAMA_GPU_MEMORY_UTILIZATION:-0.90}"
export HF_HUB_DISABLE_TELEMETRY=1

VLLM_PORT="$(node -e "const u = new URL(process.env.VLLM_BASE_URL); console.log(u.port || '8100');")"
TOTAL_MEM_MB="$(awk '/MemTotal:/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)"

if ! command -v vllm >/dev/null 2>&1; then
  printf '%s\n' "vLLM is not installed in this environment (detected ${TOTAL_MEM_MB} MiB RAM). Run on a host with >= 12-16 GB RAM or NVIDIA GPU (>= 8-12 GB VRAM) after installing vllm (pip install 'vllm>=0.6.0')." >&2
  exit 1
fi

if ! command -v nvidia-smi >/dev/null 2>&1 || ! nvidia-smi >/dev/null 2>&1; then
  printf '%s\n' "No NVIDIA GPU detected (detected ${TOTAL_MEM_MB} MiB RAM). vLLM requires a CUDA/ROCm GPU host." >&2
  exit 1
fi

EXTRA_ARGS=()
if [ -n "${LLAMA_QUANTIZATION}" ]; then
  EXTRA_ARGS+=(--quantization "${LLAMA_QUANTIZATION}")
fi

printf '%s\n' "Starting vLLM (${LLAMA_HF_WEIGHTS} -> served as ${VLLM_MODEL}) on http://127.0.0.1:${VLLM_PORT}..."
exec vllm serve "${LLAMA_HF_WEIGHTS}" \
  --served-model-name "${VLLM_MODEL}" \
  --host 127.0.0.1 \
  --port "${VLLM_PORT}" \
  --max-model-len "${LLAMA_MAX_MODEL_LEN}" \
  --gpu-memory-utilization "${LLAMA_GPU_MEMORY_UTILIZATION}" \
  "${EXTRA_ARGS[@]}"
