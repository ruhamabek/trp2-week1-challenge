# Known Gaps (Disclosed)

| Gap | Why it matters | What to do next |
|---|---|---|
| Earlier B runs (OpenRouter era, `b-*-06xxxx` batches) hit `429 free-models-per-day` on 4/5 tasks (0 tokens produced) | Those runs are excluded from the results table; documented in FAILURES.md as historical evidence | Resolved by switching to NVIDIA NIM; final B runs (`b-20261212T102508Z`) completed fully. |
| Earlier Best runs (`best-*-07xxxx` batches) also hit OpenRouter quota immediately (3k–5k tokens then stopped) | Those runs are excluded from the results table | Resolved by switching to NVIDIA NIM; final Best runs (`best-20261212T082025Z`, `best-20261212T090656Z`) completed fully on NVIDIA NIM. |
| A/pyinfra is an `AgentTimeoutError` run (3000s timeout, 37130.7s wall-clock, 419 output tokens) alongside a clean smoke A (57s) | Unreliable data point; infra stall likely | Re-run A/pyinfra and disclose both results; keep timeout artifact. |
| A runs show Gemini 429 quota errors in agent logs but Harbor still recorded usage/reward 0.0 | Pass/fail may reflect quota/rate-limit interruption, not pure model quality | Re-run A with stable quota; capture per-call error timeline. |
| B/nesquena has `cost_usd=null` despite 4,446,172 input / 27,501 output tokens | Aggregate cost incomplete/misaligned across configs | Recompute from provider pricing + usage fields; fix Harbor cost capture for this model path. |
| Per-LLM-call latency not available in Harbor `result.json`; Best has only trace `latencyMs` for decisions where recorded (2/5 per task) | Latency comparison is partial | Export per-call timestamps/latency from agent logs or extend trace schema. |
| N=5 held-out and all rewards 0.0 | No pass-rate signal; cannot claim savings/parity with confidence | Run larger/more stable matrix; report per-task spread and confidence limits. |
| Sensitive-path detection is regex/pattern-based (`auth/`, `payments/`, etc.) | Can miss semantically sensitive files outside patterns | Expand patterns + add content/ownership signals; test on real repos. |
| No cross-process rate-limit/key-pool coordination | Shared key exhaustion/429 can break whole matrix (observed) | Add shared rate limiter / key pool / quota preflight. |
| `/route-off` and live switchback not evidenced in held-out runs | Runtime control path unproven under Harbor | Capture a trace showing disable + pinned fallback. |
| Best trace `engineOutput` shows model name string but policy chooses by tier (`MODEL_TIERS`); traces do not include a standalone policy-decision field separate from engine text | Auditing requires reading code + trace together | Add explicit `policyDecision`/`finalTier` fields to trace schema. |
