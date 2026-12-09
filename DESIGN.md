# Routed Harness Design (`v1.0.1`)

## 1. Architecture: Policy Separated from Decision Engines
The plugin splits model recommendation from guardrail enforcement across a strict boundary:

* **Shared Interface ([src/types.ts](src/types.ts)):** `DecisionEngine` exposes `readonly name: string` and `advise(features: SessionFeatures): Promise<EngineAdvice>`, returning `{ suggestedTier, suggestedEffort, confidence, rationale }`.
* **Swappable Non-LLM Engines:**
  1. **`HeuristicEngine` ([src/engines/heuristic-engine.ts](src/engines/heuristic-engine.ts)):** Deterministic rules over `routingLevel`, `turnIndex`, `consecutiveFailures`, and `maxSameFileEdits`.
  2. **`FeatureScorerEngine` ([src/engines/feature-scorer-engine.ts](src/engines/feature-scorer-engine.ts)):** Logistic scorer over session features (`turnIndex`, failure count, edit churn, prefix size `> 25k`, and `routingLevel`) mapping probability `p(frontier)` to tier and effort.
* **Post-Engine Policy Enforcement ([src/policy.ts](src/policy.ts)):** `applyPolicy()` treats engine output strictly as advice and enforces `policy.json` floors in priority order: `ROUTING_DISABLED_PINNED`, `SENSITIVE_PATH_FLOOR` / `NO_SWITCH_FLOOR_LOCK` (`payments/`, `auth/`), `STEP_UP_FAILURES`, `STEP_UP_EDIT_CHURN`, `COST_CEILING_CAP`, `STEP_DOWN_VERIFIED_COLD`, and `NO_SWITCH_WARM_PENALTY`.

## 2. Two Levels of Routing & Context Received
1. **Per-LLM-Call Turn Routing (`routingLevel: "turn"`):** Fires on `before_agent_start` (initial turn) and `before_provider_request` (subsequent multi-tool turns and provider retries). Receives the full Pi conversation history, system prompt, and tool list untouched; switching models incurs the full prefix rebuild cost on the next call.
2. **Fresh-Context Sub-Task Routing (`routingLevel: "subtask"`):** Exposed via `delegate_subtask` ([src/subtask-runner.ts](src/subtask-runner.ts)), which spawns an isolated `pi --mode json -p --no-session --no-extensions` child process. The child receives **only** the written `goal`, `files`, and self-contained `spec` (typically ~500–2,000 tokens instead of a 20k+ warm parent transcript), never inherits parent history, and leaves the parent session's warm cache intact.

## 3. Switch-Cost Model
Before changing models, `estimateSwitchCost()` ([src/cost-estimator.ts](src/cost-estimator.ts)) prices two paths using current `prefixTokens`, `secondsSinceLastCall`, `compactedSinceLastCall`, `minCacheableTokens`, `cacheTtlSeconds` (`300s`), and rolling output token priors (`low=250`, `medium=600`, `high=1800`):
* **Stay cost:** Uses `cachedReadPerMTok` (`$0.03` Frontier / `$0.01` Economy) when `!compactedSinceLastCall && prefixTokens >= minCacheableTokens && secondsSinceLastCall <= cacheTtlSeconds`, otherwise `inputPerMTok`.
* **Switch cost:** Uses `cacheWritePerMTok` (`$0.30` / `$0.05`) on the target model since cross-provider caches are cold.
* **Guard:** `NO_SWITCH_WARM_PENALTY` blocks discretionary switches when `cacheWarm && switchCostUsd > stayCostUsd * 1.5`.

## 4. Switch Losses, Compaction, and Context Integrity
* **What a switch loses:** Changing models across providers (`google` <-> `openrouter`) invalidates the warm prompt prefix cache, drops the prior model's thinking/reasoning blocks in Pi's history replay, and requires re-serializing tool/message structures in the new provider's format.
* **Compaction handling:** Pi's `session_compact` hook sets `compactedSinceLastCall = true`, treating compaction as a full prefix cache reset so `estimateSwitchCost()` prices staying as an uncached read (`cacheWarm = false`) and permits cold step-downs (`STEP_DOWN_VERIFIED_COLD`).
* **Context integrity:** The plugin never rewrites prompts or message arrays in `before_provider_request`; context is assembled only inside `delegate_subtask` specs.

## 5. `pi.setModel()` Timing & Verification
* **Behavior:** Calling `await pi.setModel(model)` inside `before_provider_request` #1 updates the session model state **after** the already-constructed request #1 payload is sent, taking effect starting on **LLM call #2** (and immediately on `before_agent_start` for call #1 or when triggered on retry failover before the retry request builds).
* **How tested:** Verified empirically via [src/probe-switch.ts](src/probe-switch.ts), which logs `ctx.model` across consecutive `before_provider_request` hooks, and covered by lifecycle unit tests (`npm test`).
