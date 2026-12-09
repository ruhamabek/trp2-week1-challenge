# Interim Admission Check Results

## World v2 Validation & Saved Draft (Sim Hours MCP)
* **World:** `software/copperline-routed-pi-2612@1.0.3` (`domain: software`, [world.yaml](world/world.yaml))
  * Mixed world v2 (`16` components): `runners`, `router`, `provider`, `meter`, `ci-pipeline` (`software/*@1.0.0`) + `ci-runner`, `policy-service`, `task-queue`, `task-dlq`, `pi-dispatcher`, `llm-upstream`, `telemetry-log`, `telemetry-sink`, `telemetry-table`, `telemetry-dashboard`, `runbook-kb` (`builtin/*@1`).
  * `world_validate`: `issues: []`, `storable: true`.
  * `world_hash: sha256:bc5d8ef6d460c0456b7675f96dad24fe72530dc20fd06d283152e84589fd8e9e` (`world_save_draft` saved).

## Scenarios (`software/copperline-routed-pi-2612@1.0.3`)
All 3 scenarios compiled cleanly with `0` warnings and saved to Sim Hours (`scenario_save_draft`). Re-run **Check** on the Sim Hours Project page to complete Admission on `v1.0.3`/`v1.0.4` drafts:

| Scenario ID | Title | Fault Mechanism & Fix | Saved Hash | Status |
| :--- | :--- | :--- | :--- | :--- |
| `copperline-2612-policy-field` (`v1.0.3`) | Silent Tier-1 Downgrade from Stale Policy Schema Reader | `renamed-field-read-as-default` on `pi-dispatcher`; `worker.set_reader(version=2)` → `reader_schema_current` | `sha256:e1e9c2dbd13b2d95a1ca4f5f5a70219eb45888cfb4deb1ab62fe82574e484586` | Saved (`0` warnings; pending UI Admission re-check) |
| `copperline-2612-rate-limit-floor` (`v1.0.4`) | Shared-Key 429 Throttling Across Parallel Pi Workers | `rate-limit-per-process` on `pi-dispatcher`; `worker.set_limiter(scope=shared)` → `callers_within_rate_limit` | `sha256:1577679ef9bfe54089230c477be96fd469da152fb996630035259fb8551057a2` | Saved (`0` warnings; pending UI Admission re-check) |
| `copperline-2612-usage-fields` (`v1.0.3`) | Google 400 Rejection on Cross-Provider Tool Switchback | `poison-message` (`400 INVALID_ARGUMENT: Function call is missing a thought_signature`); `worker.rollback` + `store.redrive` → `store_no_dead`, `deliveries_complete` | `sha256:1147a06c8b2dcf58d414607a53b1084b56f77d1b46c9c3c10d315192d9c7da65` | Saved (`0` warnings; pending UI Admission re-check) |

Local mirror zip: [copperline-routed-pi-package.zip](copperline-routed-pi-package.zip).
