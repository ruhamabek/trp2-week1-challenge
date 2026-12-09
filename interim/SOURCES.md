# Interim Sources & Mechanism Citations

Every scenario in `interim/world/scenarios/` models a concrete model-routing failure grounded in our codebase, observed Harbor/Pi runs, provider API behavior, and Sim Hours component mechanics. Each mechanism is cited below by alias.

## Source Aliases

- **`[HARBOR-PELITA]`** — Live Harbor Docker run [`runs/tuning-smoke/smoke-pelita/ASPP__pelita-863__Zopb6BB/agent/pi.txt`](../runs/tuning-smoke/smoke-pelita/ASPP__pelita-863__Zopb6BB/agent/pi.txt) and its trace [`router-traces/sess-1796729230242-1281.jsonl`](../runs/tuning-smoke/smoke-pelita/ASPP__pelita-863__Zopb6BB/agent/router-traces/sess-1796729230242-1281.jsonl): directly observed Turn 2–3 switching onto `openrouter/nvidia/nemotron-3.5-lightning:free` with an unsigned `toolCall`, followed on Turn 4 by a switchback to `google/gemini-2.5-flash` that failed with HTTP `400 INVALID_ARGUMENT: Function call is missing a thought_signature` (`stopReason: "error"`).
- **`[PLUGIN-POLICY]`** — Copperline router policy configuration and guardrail engine in [`policy.json`](../policy.json), [`POLICY.md`](../POLICY.md), [`src/policy.ts`](../src/policy.ts), and [`src/router-plugin.ts`](../src/router-plugin.ts): implements `SENSITIVE_PATH_FLOOR` (`payments/`, `auth/`), `STEP_UP_PROVIDER_RETRY`, `NO_SWITCH_THOUGHT_SIG_GUARD`, and `loadPolicy()`.
- **`[LOCAL-TRACES]`** — Local Pi routing trace [`traces/sess-1796658184140.jsonl`](../traces/sess-1796658184140.jsonl) and unit test suite [`tests/router.test.mjs`](../tests/router.test.mjs) (`7/7` passing): verified `usage.cacheRead` vs `usage.cachedInputTokens` normalization, prompt-cache hit accounting (`2,059 / 2,365`), and `NO_SWITCH_THOUGHT_SIG_GUARD` behavior.
- **`[PRICE-SHEET]`** — Provider rate-sheet & prompt-cache parameters in [`POLICY.md`](../POLICY.md) & [`src/cost-estimator.ts`](../src/cost-estimator.ts):
  - **Prompt Caching Prices A** (`google/gemini-2.5-flash` via Google AI Studio): `$0.30/MTok` input, `$0.03/MTok` cached read (minimum `4,096` tokens, `300s` TTL), `$2.50/MTok` output.
  - **Prompt Caching Prices B** (`openrouter/nvidia/nemotron-3.5-lightning:free` via OpenRouter): `$0.05/MTok` input, `$0.01/MTok` cached read (`300s` TTL), `$0.16/MTok` output, subject to shared free-tier per-key RPM rate limits.
- **`[GEMINI-THOUGHT-SIG]`** — Google Gemini API function-calling contract (`INVALID_ARGUMENT: Function call is missing a thought_signature` when replaying assistant `toolCall` parts generated without Gemini thinking signatures), directly reproduced in **`[HARBOR-PELITA]`**.
- **`[OPENROUTER-RL]`** — OpenRouter shared-key free-tier rate-limit semantics and Copperline's failover/harness execution in [`harbor_agent.py`](../harbor_agent.py) and [`scripts/run-harbor.sh`](../scripts/run-harbor.sh), where independent per-process workers share one `OPENROUTER_API_KEY` without a cross-process coordinator.
- **`[SIMHOURS-MODELS]`** — Sim Hours component contracts (`software/model-router@1.0.0`, `software/llm-provider@1.0.0`, `software/task-runner@1.0.0`, `software/usage-meter@1.0.0`, `software/deploy-controller@1.0.0`, and `builtin/worker@1`, `builtin/external_api@1`, `builtin/queue@1`, `builtin/service@1`).

---

## Scenario-by-Scenario Citations

| Scenario ID | Scenario Title | Fault Mechanism & Target | Origin | Cited Sources |
| :--- | :--- | :--- | :--- | :--- |
| `copperline-2612-policy-field` | Silent Tier-1 Downgrade from Stale Policy Schema Reader | `renamed-field-read-as-default` on `pi-dispatcher` (`floor` → `min_tier`) | Inside plugin / policy reader | `[PLUGIN-POLICY]`, `[PRICE-SHEET]`, `[SIMHOURS-MODELS]` |
| `copperline-2612-rate-limit-floor` | Shared-Key 429 Throttling Across Parallel Pi Workers | `rate-limit-per-process` on `pi-dispatcher` (`4 × 20 rpm > 25 rpm` shared key) | Plugin concurrency limiter + Provider pool | `[OPENROUTER-RL]`, `[PLUGIN-POLICY]`, `[SIMHOURS-MODELS]` |
| `copperline-2612-usage-fields` | Google 400 Rejection on Cross-Provider Tool Switchback | `poison-message` on `pi-dispatcher` (`400 INVALID_ARGUMENT: Function call is missing a thought_signature`) | Pi / Provider interaction (directly observed in Harbor) | `[HARBOR-PELITA]`, `[GEMINI-THOUGHT-SIG]`, `[LOCAL-TRACES]`, `[SIMHOURS-MODELS]` |
