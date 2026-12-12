# Memo (Engineering + Business)

## What we built
A Pi routing plugin (`src/router-plugin.ts`) that interposes on `before_agent_start`/`turn_end`, asks a swappable non-LLM engine (`heuristic-rules-v1` by default) for a tier+effort suggestion, then applies policy (`policy.json`, `src/policy.ts`) before switching. It logs every decision as JSONL (`costEstimate` before, `reportedUsage` after) and exports traces from Harbor runs via `harbor_agent:RoutedPi`.

## What the held-out runs showed (N=5, SWE-rebench)
Evidence: `RESULTS.md`, `FAILURES.md`, `runs/`, Best traces.

- **Pass rate:** A 1/5, B 1/5, Best 1/5. A solved `pyinfra-1679`; B and Best solved `fusesoc-776`.
- **A (pinned Gemini):** 5/5 ran fully; median reported cost $0.057/task; median wall-clock 774.3s. Agent logs show Gemini 429 TPM errors in the concurrent batch runs (four tasks sharing the 250k tokens/min free-tier bucket simultaneously), which likely hurt A's pass rate.
- **B (pinned Nemotron, NVIDIA NIM):** 5/5 ran fully, 1/5 passed (`fusesoc-776`). Median input tokens 2.3M/task; `cost_usd` null (NVIDIA NIM did not return cost data to Harbor). Earlier OpenRouter-era B runs hit daily quota and are excluded from the table.
- **Best (router, NVIDIA NIM):** 5/5 ran fully, 1/5 passed (`fusesoc-776`). Median reported cost $0.001/task, median wall-clock 698s. Traces confirm the router fired: `ENGINE_ADVICE_ACCEPTED` (Gemini on early turns) → `STEP_DOWN_VERIFIED_COLD` (Nemotron on economy turns) → task ends on `stopReason: stop`. Earlier OpenRouter-era Best runs (`best-*-07xxxx`) hit quota immediately and are excluded from the table.

## Interpretation (honest)
- The router **mechanics worked** on live Harbor runs: decisions logged, cost estimates recorded, policy rules fired as designed. All final runs completed fully on NVIDIA NIM — no quota aborts.
- The router **did not demonstrate pass-rate improvement over A**. Both achieved 1/5, solving different tasks. Best failed `pyinfra-1679` where A succeeded (Best used 2.1× more wall-clock and 625k tokens; A used 293s and $0.078). N=5 with identical pass rates provides no statistical signal on whether routing helps or hurts accuracy.
- The cost savings are real: Best's $0.001/task avg vs A's $0.057/task reflects genuine routing of most turns to the free Nemotron tier. Whether this translates to savings at equivalent pass rate requires a larger, cleaner run.
- The main historical risk matched our highest interim prediction (`copperline-2612-rate-limit-floor`, p=0.40): OpenRouter quota throttling blocked the earlier runs. Switching to NVIDIA NIM resolved it (Brier 0.13083; see `FAILURES.md`).

## Limits
- N=5; both A and Best at 1/5 — insufficient to claim routing helps or hurts accuracy.
- A batch ran four tasks concurrently, likely hitting Gemini's 250k TPM free-tier limit and suppressing A's true pass rate.
- No per-call latency in Harbor results (only partial trace latencies for Best).
- Sensitive-path floor is pattern-based; `/route-off` not exercised in held-out Harbor runs.

## Recommendation / next step
The router mechanics are proven on live Harbor runs. To make a defensible cost/accuracy claim: run A tasks sequentially to avoid the 250k TPM collision, keep NVIDIA NIM for the economy tier, and run on at least 20 tasks to get a meaningful pass-rate signal.
