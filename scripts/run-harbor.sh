#!/usr/bin/env bash
set -euo pipefail

# Run configuration A, B, or Best through Harbor on a list of SWE-rebench task IDs.
# Usage:
#   ./scripts/run-harbor.sh <A|B|Best> <task-id-file> [harbor-dataset]
# Example:
#   ./scripts/run-harbor.sh Best HELDOUT.md swe-rebench/swe-rebench-leaderboard

CONFIG="${1:?Usage: $0 <A|B|Best> <task-id-file> [dataset]}"
TASK_FILE="${2:?Usage: $0 <A|B|Best> <task-id-file> [dataset]}"
DATASET="${3:-swe-rebench/swe-rebench-leaderboard}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PYTHONPATH="${REPO_ROOT}:${PYTHONPATH:-}"
export LITELLM_LOCAL_MODEL_COST_MAP=True

if [[ -f "${REPO_ROOT}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${REPO_ROOT}/.env"
  set +a
fi

if [[ ! -f "${TASK_FILE}" ]]; then
  echo "Task ID file not found: ${TASK_FILE}" >&2
  exit 1
fi

mapfile -t TASK_ARGS < <(
  grep -vE '^\s*(#|$)' "${TASK_FILE}" \
    | sed -E 's/^[[:space:]]*[-*][[:space:]]*//; s/`//g; s/[[:space:]]+//g' \
    | awk 'NF { pat = ($0 ~ /\// ? $0 : "*/" $0); printf "--include-task-name\n%s\n", pat }'
)

if [[ "${#TASK_ARGS[@]}" -eq 0 ]]; then
  echo "No task IDs parsed from ${TASK_FILE}" >&2
  exit 1
fi

case "${CONFIG}" in
  A)
    AGENT_SPEC="pi"
    MODEL_NAME="google/gemini-2.5-flash"
    EXTRA_ARGS=()
    ;;
  B)
    AGENT_SPEC="pi"
    MODEL_NAME="nvidia/nvidia/nemotron-3.5-lightning-30b-a3b"
    EXTRA_ARGS=()
    ;;
  Best)
    AGENT_SPEC="harbor_agent:RoutedPi"
    MODEL_NAME="google/gemini-2.5-flash"
    EXTRA_ARGS=(--ae "ROUTER_ENGINE=${ROUTER_ENGINE:-heuristic}")
    ;;
  *)
    echo "Unknown configuration '${CONFIG}'. Expected A, B, or Best." >&2
    exit 1
    ;;
esac

if [[ -n "${GEMINI_API_KEY:-}" ]]; then
  EXTRA_ARGS+=(--ae "GEMINI_API_KEY=${GEMINI_API_KEY}")
fi
if [[ -n "${NVIDIA_API_KEY:-}" ]]; then
  EXTRA_ARGS+=(--ae "NVIDIA_API_KEY=${NVIDIA_API_KEY}")
fi
if [[ -n "${OPENROUTER_API_KEY:-}" ]]; then
  EXTRA_ARGS+=(--ae "OPENROUTER_API_KEY=${OPENROUTER_API_KEY}")
fi

mkdir -p "${REPO_ROOT}/runs/${CONFIG}"

exec harbor run \
  --dataset "${DATASET}" \
  --agent "${AGENT_SPEC}" \
  --ak version=1.8.0 \
  --model "${MODEL_NAME}" \
  --n-concurrent 1 \
  --jobs-dir "${REPO_ROOT}/runs/${CONFIG}" \
  --job-name "${CONFIG,,}-$(date -u +%Y%m%dT%H%M%SZ)" \
  "${EXTRA_ARGS[@]}" \
  "${TASK_ARGS[@]}"
