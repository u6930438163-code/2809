#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# SYSTEM 2810 / ebon_hawk_28 — Maximum GPU + CPU vLLM Launcher
# Auto-detects all GPUs, VRAM, Compute Capability, CPU cores & Host RAM.
# Selects the highest-fidelity quantization (BF16 lossless -> FP8 -> AWQ/GPTQ)
# and maximizes Tensor Parallelism, GPU VRAM (95%), and CPU KV-Cache Swap.
# ==============================================================================

VLLM_HF_WEIGHTS="${VLLM_HF_WEIGHTS:-huihui-ai/Huihui-gpt-oss-20b-abliterated}"
VLLM_MODEL="${VLLM_MODEL:-openai/gpt-oss-20b}"
VLLM_HOST="${VLLM_HOST:-0.0.0.0}"
VLLM_PORT="${VLLM_PORT:-8100}"
VLLM_QUANTIZATION="${VLLM_QUANTIZATION:-auto}"
VLLM_GPU_MEMORY_UTILIZATION="${VLLM_GPU_MEMORY_UTILIZATION:-0.95}"
VLLM_MAX_MODEL_LEN="${VLLM_MAX_MODEL_LEN:-32768}"
VLLM_MAX_NUM_BATCHED_TOKENS="${VLLM_MAX_NUM_BATCHED_TOKENS:-16384}"
VLLM_MAX_NUM_SEQS="${VLLM_MAX_NUM_SEQS:-128}"
VLLM_TOOL_PARSER="${VLLM_TOOL_PARSER:-harmony}"

CPU_CORES="$(nproc 2>/dev/null || echo 4)"
HOST_RAM_GB="$(awk '/MemTotal/ {printf "%d", $2/1024/1024}' /proc/meminfo 2>/dev/null || echo 8)"

# Maximize CPU thread utilization for tokenizer, scheduler, and CPU offload/swap
export OMP_NUM_THREADS="${OMP_NUM_THREADS:-$CPU_CORES}"
export MKL_NUM_THREADS="${MKL_NUM_THREADS:-$CPU_CORES}"
export OPENBLAS_NUM_THREADS="${OPENBLAS_NUM_THREADS:-$CPU_CORES}"
export TORCH_NUM_THREADS="${TORCH_NUM_THREADS:-$CPU_CORES}"
export RAYON_NUM_THREADS="${RAYON_NUM_THREADS:-$CPU_CORES}"
export TOKENIZERS_PARALLELISM="true"
export HF_HUB_DISABLE_TELEMETRY="1"
export DO_NOT_TRACK="1"
export PYTORCH_CUDA_ALLOC_CONF="expandable_segments:True"

GPU_COUNT=0
TOTAL_VRAM_MIB=0
MIN_CC_INT=0

if command -v nvidia-smi >/dev/null 2>&1; then
  GPU_COUNT="$(nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null | wc -l | tr -d ' ')"
  if [ "${GPU_COUNT:-0}" -gt 0 ]; then
    TOTAL_VRAM_MIB="$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits 2>/dev/null | awk '{sum+=$1} END {printf "%d", sum}')"
    MIN_CC_INT="$(nvidia-smi --query-gpu=compute_cap --format=csv,noheader 2>/dev/null | awk -F. '{v=$1*10+$2; if(min==0 || v<min) min=v} END {printf "%d", min}')"
  fi
fi

TOTAL_VRAM_GB=$(( TOTAL_VRAM_MIB / 1024 ))

# Allocate up to 25% of host RAM (clamped 4..64 GiB) as CPU KV-cache swap space
SWAP_GB=$(( HOST_RAM_GB / 4 ))
if [ "$SWAP_GB" -lt 4 ]; then SWAP_GB=4; fi
if [ "$SWAP_GB" -gt 64 ]; then SWAP_GB=64; fi

echo "=================================================================="
echo "[ebon_hawk_28 vLLM] Hardware Probe:"
echo "  Model weights : ${VLLM_HF_WEIGHTS} (served as: ${VLLM_MODEL})"
echo "  GPUs detected : ${GPU_COUNT} (Total VRAM: ${TOTAL_VRAM_GB} GiB, Min SM: ${MIN_CC_INT})"
echo "  CPU threads   : ${CPU_CORES} | Host RAM: ${HOST_RAM_GB} GiB | Swap: ${SWAP_GB} GiB"
echo "=================================================================="

ARGS=(
  "$VLLM_HF_WEIGHTS"
  --served-model-name "$VLLM_MODEL"
  --host "$VLLM_HOST"
  --port "$VLLM_PORT"
  --max-model-len "$VLLM_MAX_MODEL_LEN"
  --max-num-batched-tokens "$VLLM_MAX_NUM_BATCHED_TOKENS"
  --max-num-seqs "$VLLM_MAX_NUM_SEQS"
  --swap-space "$SWAP_GB"
  --enable-prefix-caching
  --enable-chunked-prefill
  --enable-auto-tool-choice
  --tool-call-parser "$VLLM_TOOL_PARSER"
  --trust-remote-code
)

if [ -n "${VLLM_API_KEY:-}" ]; then
  ARGS+=(--api-key "$VLLM_API_KEY")
fi

if [ "${GPU_COUNT:-0}" -gt 0 ]; then
  TP_SIZE="${VLLM_TENSOR_PARALLEL_SIZE:-$GPU_COUNT}"
  ARGS+=(
    --tensor-parallel-size "$TP_SIZE"
    --gpu-memory-utilization "$VLLM_GPU_MEMORY_UTILIZATION"
    --async-scheduling
  )

  # Automatic optimal quantization selection:
  # - Lossless BF16 when VRAM is abundant (>= 64 GiB for <=32B, or >= 160 GiB for 70B+)
  # - FP8 weights + FP8 KV cache on Ada/Hopper/Blackwell (SM >= 8.9) for near-lossless 2x speed
  # - BF16/AWQ-Marlin on Ampere (SM 8.0-8.6)
  EFFECTIVE_QUANT="$VLLM_QUANTIZATION"
  if [ "$EFFECTIVE_QUANT" = "auto" ]; then
    if echo "$VLLM_HF_WEIGHTS" | grep -qiE '(70b|72b|120b)'; then
      if [ "$TOTAL_VRAM_GB" -ge 160 ]; then
        EFFECTIVE_QUANT="bf16"
      elif [ "$MIN_CC_INT" -ge 89 ] && [ "$TOTAL_VRAM_GB" -ge 80 ]; then
        EFFECTIVE_QUANT="fp8"
      else
        EFFECTIVE_QUANT="awq_marlin"
      fi
    else
      if [ "$TOTAL_VRAM_GB" -ge 64 ]; then
        EFFECTIVE_QUANT="bf16"
      elif [ "$MIN_CC_INT" -ge 89 ]; then
        EFFECTIVE_QUANT="fp8"
      else
        EFFECTIVE_QUANT="bf16"
      fi
    fi
  fi

  echo "[ebon_hawk_28 vLLM] Selected Precision/Quantization: ${EFFECTIVE_QUANT} (TP=${TP_SIZE}, VRAM=${VLLM_GPU_MEMORY_UTILIZATION})"

  case "$EFFECTIVE_QUANT" in
    bf16|none)
      ARGS+=(--dtype bfloat16)
      ;;
    fp8)
      ARGS+=(--dtype bfloat16 --quantization fp8 --kv-cache-dtype fp8)
      ;;
    awq_marlin|awq)
      ARGS+=(--dtype half --quantization awq_marlin)
      ;;
    gptq_marlin|gptq)
      ARGS+=(--dtype half --quantization gptq_marlin)
      ;;
    bitsandbytes|bnb)
      ARGS+=(--quantization bitsandbytes --load-format bitsandbytes)
      ;;
    *)
      ARGS+=(--quantization "$EFFECTIVE_QUANT")
      ;;
  esac
else
  # Pure high-core CPU fallback mode (uses 50% of host RAM for KV cache)
  CPU_KV_GB=$(( HOST_RAM_GB / 2 ))
  if [ "$CPU_KV_GB" -lt 4 ]; then CPU_KV_GB=4; fi
  export VLLM_CPU_KVCACHE_SPACE="${VLLM_CPU_KVCACHE_SPACE:-$CPU_KV_GB}"
  echo "[ebon_hawk_28 vLLM] WARNING: No NVIDIA GPU detected — launching MAX-CPU mode (cores=${CPU_CORES}, KV=${VLLM_CPU_KVCACHE_SPACE} GiB)"
  ARGS+=(--device cpu --dtype bfloat16)
fi

exec vllm serve "${ARGS[@]}"
