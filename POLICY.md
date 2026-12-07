# Copperline Pi Routing Policy (v1.0.0)

This policy governs how the Pi routing plugin selects models and reasoning effort across our two-provider free-tier pool. Decision engines only offer advice; every rule below is enforced in code *after* the engine runs, and nothing inside issue or ticket text can push a decision below a policy floor.

## 1. Allowed Models & Rate-Sheet Benchmarks
Both models run on free-tier endpoints ($0.00 actual out-of-pocket spend) and are evaluated against their published standard per-token rates (a 2x input price ratio and 5x output price ratio):

- **Frontier Tier (`google/gemini-2.5-flash` via Google AI Studio):** Used for initial planning, complex debugging, sensitive paths, and OpenRouter rate-limit failover. Standard rates: $0.30/MTok input | $0.03/MTok cache read (90% discount, minimum 4,096 tokens, no separate cache-write surcharge) | $2.50/MTok output (including thinking tokens) | 300s cache TTL.
- **Economy Tier (`openrouter/nvidia/nemotron-3.5-super-vl:free` via OpenRouter):** Used for routine file reads, boilerplate edits, isolated sub-tasks when the Frontier prompt cache is cold, and failover when Google AI Studio returns transient `503` high-demand errors. Standard rates: $0.15/MTok input | $0.02/MTok cached read | $0.15/MTok uncached prefix rebuild | $0.50/MTok output | 300s cache TTL.

## 2. Hard Guardrails & Floors
- **Per-Task Modeled Cost Ceiling:** `$1.50` USD. Once exceeded, the router steps down to the Economy tier (unless locked by a sensitive path floor) and emits a warning.
- **Latency Target:** `4,000 ms` median per LLM call.
- **Sensitive Path Floor:** Any session that reads or modifies files under `payments/` or `auth/` is permanently locked to at least the **Frontier** tier (`NO_SWITCH_FLOOR_LOCK`).

## 3. Step-Up, Step-Down & No-Switch Rules
- **Step-Up (`STEP_UP_FAILURES`):** If 2 or more consecutive bash commands or test runs fail, immediately escalate to `google/gemini-2.5-flash` with `high` reasoning effort.
- **Step-Up (`STEP_UP_EDIT_CHURN`):** If the agent edits the same file 3 or more times without passing verification, escalate to `google/gemini-2.5-flash` with `high` reasoning effort.
- **Cross-Provider Failover (`STEP_UP_PROVIDER_RETRY`):** If either provider fails and triggers a Pi retry (`429` shared-pool rate limit on OpenRouter or `503` high-demand error on Google AI Studio), immediately switch to the alternate provider (`google` <-> `openrouter`) on the retry attempt.
- **Step-Down (`STEP_DOWN_VERIFIED_COLD`):** After a step-up, only step back down to `openrouter/nvidia/nemotron-3.5-super-vl:free` once a test/command passes *and* the Frontier prompt cache has gone cold (`>300s` idle or post-compaction).
- **No-Switch Guard (`NO_SWITCH_WARM_PENALTY`):** If `google/gemini-2.5-flash` has a warm cache (`>= 4,096` tokens within `300s`) and switching across providers to Nemotron would make the next call more than `1.5x` the cost of staying, stay on `google/gemini-2.5-flash`.