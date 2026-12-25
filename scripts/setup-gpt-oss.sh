#!/usr/bin/env bash
# Install the genuine 20B model on the app server (not into the Git repo).
set -euo pipefail
export OLLAMA_HOST=127.0.0.1:11434
export OLLAMA_NO_CLOUD=1
if ! command -v ollama >/dev/null 2>&1; then
  printf '%s\n' 'Install Ollama on this host from https://ollama.com/download first.' >&2
  exit 1
fi
if ! ollama list >/dev/null 2>&1; then
  printf '%s\n' 'Start the local Ollama daemon in a separate terminal:' \
    'OLLAMA_NO_CLOUD=1 OLLAMA_HOST=127.0.0.1:11434 ollama serve' >&2
  exit 1
fi
ollama pull gpt-oss:20b
ollama show gpt-oss:20b
printf '%s\n' 'GPT-OSS 20B installed. Run npm run model:smoke, then npm run dev.'
