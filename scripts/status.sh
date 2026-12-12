#!/usr/bin/env bash
# Quick status check for all Config A / B / Best runs.
# Usage: ./scripts/status.sh

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "============================================================"
echo " CONFIG STATUS"
echo "============================================================"

for config in A B Best; do
  dir="${REPO_ROOT}/runs/${config}"
  [[ -d "$dir" ]] || continue

  # Find the latest batch dir
  latest=$(ls -td "${dir}"/*/  2>/dev/null | head -1)
  [[ -z "$latest" ]] && continue

  batch_result="${latest}result.json"
  echo ""
  echo "── Config ${config}  (${latest##*/runs/${config}/})"

  if [[ -f "$batch_result" ]]; then
    python3 - "$batch_result" <<'PY'
import sys, json
d = json.load(open(sys.argv[1]))
s = d.get("stats", {})
fin = d.get("finished_at")
print(f"   Batch finished: {'yes' if fin else 'NO (still running)'}")
print(f"   completed={s.get('n_completed_trials',0)}  running={s.get('n_running_trials',0)}  pending={s.get('n_pending_trials',0)}  errored={s.get('n_errored_trials',0)}  / {d.get('n_total_trials',0)} total")
PY
  fi

  # Per-task results
  python3 - "$latest" <<'PY'
import sys, json, glob, os
base = sys.argv[1]
results = sorted(glob.glob(os.path.join(base, "*/result.json")))
if not results:
    print("   (no task results yet)")
    sys.exit()
for r in results:
    d = json.load(open(r))
    name = (d.get("task_name") or os.path.basename(os.path.dirname(r))).split("/")[-1]
    rw   = (d.get("verifier_result") or {}).get("rewards", {}).get("reward")
    exc  = (d.get("exception_info") or {}).get("exception_type")
    ar   = d.get("agent_result") or {}
    tokens_in = ar.get("n_input_tokens")
    status = "✅ pass" if rw == 1.0 else ("❌ exc: " + str(exc) if exc else f"🔲 reward={rw}")
    tok_str = f"  [{tokens_in:,} in-tok]" if tokens_in else ""
    print(f"   {status:<28} {name}{tok_str}")
PY
done

# Live container check
echo ""
echo "── Live Docker containers"
running=$(docker ps --format "{{.Names}}" 2>/dev/null | grep -v "^pg-\|^test\|^minikube\|^thirsty" || true)
if [[ -z "$running" ]]; then
  echo "   none"
else
  echo "$running" | while read -r name; do
    # count Pi turns from inside container
    turns=$(docker exec "$name" python3 -c "
import json, sys
turns=0
try:
  for line in open('/logs/agent/pi.txt'):
    try:
      d=json.loads(line)
      if d.get('type')=='turn_end': turns+=1
    except: pass
except: pass
print(turns)
" 2>/dev/null || echo "?")
    echo "   $name  (turns so far: $turns)"
  done
fi

echo ""
echo "============================================================"
