# Claims (Calibrated)

Each claim states confidence and the evidence file(s) behind it. No claim exceeds what the held-out runs support.

| Claim | Confidence | Evidence | Notes / limits |
|---|---|---|---|
| Policy is separated from engine and enforced after advice (floors/cost/warm-penalty). | High (code+tests+held-out traces) | `policy.json`, `src/policy.ts`, `src/router-plugin.ts`, `tests/router.test.mjs` (7/7 pass), `runs/Best/*/*/agent/router-traces/sess-*.jsonl` | Traces show `ENGINE_ADVICE_ACCEPTED`, `STEP_DOWN_VERIFIED_COLD`, `STEP_UP_PROVIDER_RETRY` firing; no policy/schema errors observed in held-out `runs/`. |
| Two swappable non-LLM engines exist behind one interface. | High (code+tests) | `src/engines/heuristic-engine.ts`, `src/engines/feature-scorer-engine.ts`, `src/types.ts`, `tests/router.test.mjs` | `ROUTER_ENGINE=scorer|heuristic`; held-out Best used `heuristic-rules-v1` per traces. |
| Every turn decision logs stay/switch estimate before acting and records reported usage after. | High (code+held-out traces) | `src/router-plugin.ts`, `src/cost-estimator.ts`, `runs/Best/*/*/agent/router-traces/sess-*.jsonl` | Each Best task produced 5 decision records with `costEstimate` and `reportedUsage` (where provider usage available). |
| Sensitive paths (`payments/`, `auth/`) cannot be downgraded below frontier by task text. | High (tests) | `policy.json`, `src/policy.ts`, `tests/router.test.mjs` | Pattern-based unit test; no held-out task exercised a sensitive-path downgrade. |
| Routing can be disabled (`/route-off`) returning to pinned default. | Medium (code only) | `src/router-plugin.ts` | Implemented; not exercised in held-out Harbor runs. |
| Routing saved reported cost vs pinned A on these held-out runs. | Low (confounded) | `RESULTS.md`, `runs/A/*/*/result.json`, `runs/Best/*/*/result.json` | Best median reported cost $0.002196 vs A $0.053231, but all Best runs hit OpenRouter 429 daily limit and stopped early (0 passes). Savings are confounded by early termination, not evidence of equivalent work. |
| Routing preserves pass rate vs pinned A on held-out tasks. | Not supported | `RESULTS.md` | A/B/Best all 0/5 pass on held-out tasks; Best runs were cut short by OpenRouter 429 quota, so this is not a fair pass-rate comparison. |
| Router reacted to provider retry/rate-limit signals during held-out Best runs. | High (traces) | `runs/Best/*/*/agent/router-traces/*.jsonl`, `runs/Best/*/*/agent/pi.txt` | All 5 Best traces show Gemini start → step-down to Nemotron → `STEP_UP_PROVIDER_RETRY` after 429 → ended on OpenRouter 429 daily limit. |
