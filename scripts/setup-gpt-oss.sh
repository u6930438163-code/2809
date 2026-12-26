#!/usr/bin/env bash
# Start the genuine GPT-OSS 20B model via Ship 2809's OpenAI-compatible vLLM server (not into the Git repo).
set -euo pipefail
export VLLM_BASE_URL="${VLLM_BASE_URL:-http://127.0.0.1:8100}"
export VLLM_MODEL="${VLLM_MODEL:-openai/gpt-oss-20b}"
export HF_HUB_DISABLE_TELEMETRY=1

VLLM_PORT="$(node -e "const u = new URL(process.env.VLLM_BASE_URL); console.log(u.port || '8100');")"

if ! command -v vllm >/dev/null 2>&1; then
  printf '%s\n' 'vLLM is not installed in this environment. On a Linux GPU host (>= 16-24 GB VRAM), install vllm (pip install "vllm>=0.10.2") first.' >&2
  exit 1
fi

if command -v nvidia-smi >/dev/null 2>&1 && ! nvidia-smi >/dev/null 2>&1; then
  printf '%s\n' 'No NVIDIA GPU detected by nvidia-smi. GPT-OSS 20B via vLLM requires a CUDA/ROCm GPU host.' >&2
  exit 1
fi

printf '%s\n' "Starting vLLM (${VLLM_MODEL}) on ${VLLM_BASE_URL}..."
exec vllm serve "${VLLM_MODEL}" \
  --host 127.0.0.1 \
  --port "${VLLM_PORT}" \
  --max-model-len 32768 \
  --async-scheduling
