# Copperline Routed Harness (Pi Routing Plugin)

A model routing plugin for the **Pi** coding agent (`@earendil-works/pi-coding-agent`) with separated policy and decision engines, warm-cache switch-cost pricing, fresh-context sub-task delegation, engineer transparency (`/route`, `/route-off`, end-of-task receipt), and per-decision JSONL tracing.

## Pinned Platform & Adapter
* **Pi version:** `@earendil-works/pi-coding-agent@1.8.0`
* **Harbor version:** `0.28.0`
* **Harbor agent adapter:** `harbor.agents.installed.pi.Pi` (`pi`), wrapped by [harbor_agent.py](harbor_agent.py) (`harbor_agent:RoutedPi`) for `Best` runs so the plugin package is installed inside each Docker task container and router traces are exported to Harbor's agent log directory.

## Install & Test
Install dependencies, compile/verify tests, and install this plugin into the pinned Pi `1.8.0` CLI in one command:

```bash
npm install && npm test && pi install .
```

Select the decision engine at runtime with `ROUTER_ENGINE=heuristic` (default, `HeuristicEngine`) or `ROUTER_ENGINE=scorer` (`FeatureScorerEngine`).

## Run Through Harbor (Docker)
Run any configuration (`A`, `B`, or `Best`) on a file of SWE-rebench task IDs (e.g., `HELDOUT.md`) in one command:

```bash
./scripts/run-harbor.sh Best HELDOUT.md
```

Equivalent direct `harbor run` invocation for `Best`:

```bash
PYTHONPATH=. harbor run --dataset swe-rebench/swe-rebench-leaderboard --agent harbor_agent:RoutedPi --ak version=1.8.0 --model google/gemini-2.5-flash --ae ROUTER_ENGINE=heuristic --jobs-dir runs/Best --include-task-name <task-id>
```

* **`A`:** `pi` pinned to `google/gemini-2.5-flash` (`default` effort)
* **`B`:** `pi` pinned to `openrouter/nvidia/nemotron-3.5-lightning:free`
* **`Best`:** `harbor_agent:RoutedPi` (`pi@1.8.0` + this plugin + `HeuristicEngine`)

## Repository Layout & Attribution
* [policy.json](policy.json) & [POLICY.md](POLICY.md) — Human-readable routing policy and machine-enforced rules (`v1.0.1`).
* [src/router-plugin.ts](src/router-plugin.ts) — Pi extension lifecycle hooks, `/route` and `/route-off` commands, `delegate_subtask` tool registration, receipt printer, and JSONL tracer (written from scratch).
* [src/policy.ts](src/policy.ts) — Policy loader, sensitive-path matcher, and post-engine guardrail enforcer (written from scratch).
* [src/cost-estimator.ts](src/cost-estimator.ts) — Pre-switch stay vs. switch cost estimator and pinned-A baseline estimator (written from scratch).
* [src/engines/heuristic-engine.ts](src/engines/heuristic-engine.ts) & [src/engines/feature-scorer-engine.ts](src/engines/feature-scorer-engine.ts) — Two swappable non-LLM `DecisionEngine` implementations (written from scratch).
* [src/subtask-runner.ts](src/subtask-runner.ts) — Isolated fresh-context child `pi` invocation (`--mode json -p --no-session --no-extensions`). The `getPiInvocation` binary resolution and JSONL `message_end` parsing pattern are adapted from `@earendil-works/pi-coding-agent`'s `examples/extensions/subagent/index.ts`; all routing/policy integration is ours.
* [src/probe-switch.ts](src/probe-switch.ts) — Minimal extension probe used to verify `pi.setModel()` call timing.
