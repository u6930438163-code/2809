#!/usr/bin/env bash
# Start the genuine GPT-OSS 20B (Uncensored / Abliterated open-weights) server via Ship 2809's OpenAI-compatible vLLM engine.
set -euo pipefail

export VLLM_BASE_URL="${VLLM_BASE_URL:-http://127.0.0.1:8100}"
export VLLM_MODEL="${VLLM_MODEL:-openai/gpt-oss-20b}"
export VLLM_HF_WEIGHTS="${VLLM_HF_WEIGHTS:-huihui-ai/Huihui-gpt-oss-20b-abliterated}"
export VLLM_QUANTIZATION="${VLLM_QUANTIZATION:-}"
export VLLM_MAX_MODEL_LEN="${VLLM_MAX_MODEL_LEN:-32768}"
export VLLM_GPU_MEMORY_UTILIZATION="${VLLM_GPU_MEMORY_UTILIZATION:-0.92}"
export HF_HUB_DISABLE_TELEMETRY=1

VLLM_PORT="$(node -e "const u = new URL(process.env.VLLM_BASE_URL); console.log(u.port || '8100');")"

if ! command -v vllm >/dev/null 2>&1; then
  printf '%s\n' 'vLLM is not installed in this environment. On a Linux GPU host (>= 16-24 GB VRAM), install vllm (pip install "vllm>=0.10.2") first.' >&2
  exit 1
fi

if command -v nvidia-smi >/dev/null 2>&1 && ! nvidia-smi >/dev/null 2>&1; then
  printf '%s\n' 'No NVIDIA GPU detected by nvidia-smi. GPT-OSS 20B (abliterated) via vLLM requires a CUDA/ROCm GPU host.' >&2
  exit 1
fi

EXTRA_ARGS=()
if [ -n "${VLLM_QUANTIZATION}" ]; then
  EXTRA_ARGS+=(--quantization "${VLLM_QUANTIZATION}")
fi
if [ -n "${VLLM_API_KEY:-}" ]; then
  EXTRA_ARGS+=(--api-key "${VLLM_API_KEY}")
fi

printf '%s\n' "Starting vLLM Uncensored/Abliterated (${VLLM_HF_WEIGHTS} -> served as ${VLLM_MODEL}) on ${VLLM_BASE_URL}..."
exec vllm serve "${VLLM_HF_WEIGHTS}" \
  --served-model-name "${VLLM_MODEL}" \
  --host 127.0.0.1 \
  --port "${VLLM_PORT}" \
  --max-model-len "${VLLM_MAX_MODEL_LEN}" \
  --gpu-memory-utilization "${VLLM_GPU_MEMORY_UTILIZATION}" \
  --enable-auto-tool-choice \
  --tool-call-parser harmony \
  --async-scheduling \
  "${EXTRA_ARGS[@]}"
