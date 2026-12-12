# Copperline Pi Routing Policy (v1.0.1)

This policy governs how the Pi routing plugin selects models and reasoning effort across our two-provider free-tier pool. Decision engines only offer advice; every rule below is enforced in code *after* the engine runs, and nothing inside issue or ticket text can push a decision below a policy floor.

## 1. Allowed Models & Rate-Sheet Benchmarks
Both models run on free-tier endpoints ($0.00 actual out-of-pocket spend) and are benchmarked against their published standard per-token rates (a 6x input price ratio and 15.6x output price ratio):

- **Frontier Tier (`google/gemini-2.5-flash` via Google AI Studio):** Used for initial planning, complex debugging, sensitive paths, and OpenRouter rate-limit failover. Standard rates: $0.30/MTok input | $0.03/MTok cache read (90% discount, minimum 4,096 tokens, no separate cache-write surcharge) | $2.50/MTok output (including thinking tokens) | 300s cache TTL.
- **Economy Tier (`nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` via NVIDIA NIM):** Used for routine file reads, boilerplate edits, isolated sub-tasks when the Frontier prompt cache is cold, and failover when Google AI Studio returns transient `503` high-demand errors (unless locked by a sensitive path floor). Benchmarked at standard Nemotron 3.5 Lightning reference rates: $0.05/MTok input | $0.01/MTok cached read | $0.05/MTok uncached prefix rebuild | $0.16/MTok output | 300s cache TTL.

## 2. Hard Guardrails & Floors
- **Per-Task Modeled Cost Ceiling (`COST_CEILING_CAP`):** `$1.50` USD. Once exceeded, the router steps down to the Economy tier at `low` effort (unless locked by a sensitive path floor) and records `COST_CEILING_CAP`.
- **Latency Target:** `4,000 ms` median per LLM call.
- **Sensitive Path Floor (`SENSITIVE_PATH_FLOOR` / `NO_SWITCH_FLOOR_LOCK`):** Any session or sub-task whose prompt, tool arguments, or file paths reference `payments/` or `auth/` is permanently locked to at least the **Frontier** tier (`SENSITIVE_PATH_FLOOR` on promotion, `NO_SWITCH_FLOOR_LOCK` when already on Frontier). Nothing in the task text or cost ceiling can push this below Frontier.
- **Manual Override (`ROUTING_DISABLED_PINNED`):** Running `/route-off` disables dynamic routing immediately and pins the session to `google/gemini-2.5-flash` at `medium` effort.

## 3. Step-Up, Step-Down & No-Switch Rules
- **Step-Up (`STEP_UP_FAILURES`):** If 2 or more consecutive bash commands fail, immediately escalate to `google/gemini-2.5-flash` with `high` reasoning effort.
- **Step-Up (`STEP_UP_EDIT_CHURN`):** If the agent edits or writes the same file 3 or more times without passing verification, escalate to `google/gemini-2.5-flash` with `high` reasoning effort.
- **Cross-Provider Failover (`STEP_UP_PROVIDER_RETRY`):** If either provider fails and triggers a Pi retry (`429` rate limit on NVIDIA NIM or `503` high-demand error on Google AI Studio), switch to the alternate provider (`google` <-> `nvidia`) on the retry attempt—unless `sensitivePathTouched` locks the session to Frontier (`NO_SWITCH_FLOOR_LOCK`) or `NO_SWITCH_THOUGHT_SIG_GUARD` blocks returning to Google.
- **Step-Down (`STEP_DOWN_VERIFIED_COLD`):** When running on Frontier without a sensitive-path lock, step down to `nvidia/nvidia/nemotron-3.5-lightning-30b-a3b` at `low` effort once a bash verification command has passed (`recentVerificationPassed`) *and* the Frontier prompt cache has gone cold (`>300s` idle or post-compaction).
- **No-Switch Guard (`NO_SWITCH_WARM_PENALTY`):** When accepting engine advice to switch models, if the current model has a warm cache (within `300s` TTL, at or above `minCacheableTokens`, and not compacted) and switching would make the next call more than `1.5x` the estimated cost of staying, keep the current model.
- **Thought-Signature Switchback Guard (`NO_SWITCH_THOUGHT_SIG_GUARD`):** Once the session executes an unsigned non-Google tool call (which lacks Gemini `thought_signature` metadata), never switch back to `google/gemini-2.5-flash` for the remainder of the session (including step-ups and provider retries) to prevent Google `400 INVALID_ARGUMENT` rejections; escalate reasoning effort on the current provider instead.
