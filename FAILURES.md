# Failures (Observed in Runs)

Every meaningful failure across all configs, mapped to `PREDICTIONS.md` scenarios where applicable.

---

## Final clean runs (NVIDIA NIM era)

All runs in this section completed fully on NVIDIA NIM (`stopReason: stop` in Pi logs). No OpenRouter quota errors occurred in these runs. Failures are task-level: the agent ran to completion but the patch did not pass the verifier.

| # | Config / Task | Failure | Evidence | Maps to Prediction | Notes |
|---|---|---|---|---|---|
| 1 | A / copier-org__copier-2646 | reward=0.0; agent ran to completion, patch did not pass verifier | `runs/A/a-copier-org__copier-2646-054018/copier-org__copier-2646__MBVuGZc/result.json` | Unmapped | Gemini 429 TPM errors observed in agent logs mid-run (concurrent A runs sharing the 250k TPM free-tier bucket) |
| 2 | A / nesquena__hermes-webui-330_interface | reward=0.0; agent ran to completion, patch did not pass verifier | `runs/A/a-nesquena__hermes-webui-330_interface-053535/nesquena__hermes-webui-330_inter__untoHYG/result.json` | Unmapped | Same Gemini 250k TPM throttle during concurrent A batch |
| 3 | A / olofk__fusesoc-776_interface | reward=0.0; agent ran to completion, patch did not pass verifier | `runs/A/a-olofk__fusesoc-776_interface-054600/olofk__fusesoc-776_interface__GPjv7eg/result.json` | Unmapped | Same |
| 4 | A / sigma67__ytmusicapi-909_interface | reward=0.0; agent ran to completion, patch did not pass verifier | `runs/A/a-sigma67__ytmusicapi-909_interface-060245/sigma67__ytmusicapi-909_interfac__KdwzyYy/result.json` | Unmapped | 2005.9s wall-clock |
| 5 | B / copier-org__copier-2646 | reward=0.0; Nemotron ran 114+ turns, could not fix inline snapshot tests | `runs/B/b-20261212T102508Z/copier-org__copier-2646__53Dvdpk/result.json` | Unmapped | 4.2M input tokens; model capability limit, not a quota or infra issue |
| 6 | B / nesquena__hermes-webui-330_interface | reward=0.0; Nemotron completed, patch failed functional tests | `runs/B/b-20261212T102508Z/nesquena__hermes-webui-330_inter__KiLmGj7/result.json` | Unmapped | Syntactically valid patch, wrong behaviour |
| 7 | B / pyinfra-dev__pyinfra-1679_interface | reward=0.0; Nemotron completed, patch did not pass verifier | `runs/B/b-20261212T102508Z/pyinfra-dev__pyinfra-1679_interf__qswMdRK/result.json` | Unmapped | 1.6M tokens, 935.6s |
| 8 | B / sigma67__ytmusicapi-909_interface | reward=0.0; Nemotron completed, patch did not pass verifier | `runs/B/b-20261212T102508Z/sigma67__ytmusicapi-909_interfac__zV95qHt/result.json` | Unmapped | 3.7M tokens; Nemotron's longest non-solving run |
| 9 | Best / copier-org__copier-2646 | reward=0.0; router active, ran fully on NVIDIA NIM, patch did not pass verifier | `runs/Best/best-20261212T082025Z/copier-org__copier-2646__fFWVr5m/result.json` | Unmapped | 7.2M tokens; router stepped down to Nemotron correctly, task still failed |
| 10 | Best / nesquena__hermes-webui-330_interface | reward=0.0; router active, ran fully on NVIDIA NIM, patch did not pass verifier | `runs/Best/best-20261212T090656Z/nesquena__hermes-webui-330_inter__X6Ymzvs/result.json` | Unmapped | 2.1M tokens |
| 11 | Best / pyinfra-dev__pyinfra-1679_interface | reward=0.0; router active, ran fully on NVIDIA NIM, patch did not pass verifier | `runs/Best/best-20261212T082025Z/pyinfra-dev__pyinfra-1679_interf__Z44o9AC/result.json` | Unmapped | 625k tokens; this is the one task A solved that Best did not |
| 12 | Best / sigma67__ytmusicapi-909_interface | reward=0.0; router active, ran fully on NVIDIA NIM, patch did not pass verifier | `runs/Best/best-20261212T090656Z/sigma67__ytmusicapi-909_interfac__Xh9z6CR/result.json` | Unmapped | 9.7M tokens; highest token run across all configs |

---

## Earlier runs (OpenRouter era — superseded but kept as evidence)

| # | Config / Task | Failure | Evidence | Maps to Prediction |
|---|---|---|---|---|
| E1 | A / pyinfra-dev__pyinfra-1679_interface | `AgentTimeoutError` (3000s), DNS glitch `EAI_AGAIN generativelanguage.googleapis.com` | `runs/A/a-pyinfra-dev__pyinfra-1679_interface-174200/…/result.json` | Unmapped (infra) |
| E2 | B (OpenRouter) / pyinfra, copier, fusesoc, sigma67 | OpenRouter `429 free-models-per-day` — 0 tokens produced, all 4 tasks failed | `runs/B/b-pyinfra-*/…`, `runs/B/b-copier-*/…`, etc. | **`copperline-2612-rate-limit-floor`** (predicted p=0.40; occurred) |
| E3 | Best (OpenRouter) / all 5 tasks | Router stepped down to Nemotron, hit OpenRouter `429 free-models-per-day`, stepped back up, then daily quota exhausted | `runs/Best/best-*/…/agent/router-traces/*.jsonl` | **`copperline-2612-rate-limit-floor`** (predicted p=0.40; occurred) |
| E4 | B (first re-run) / 4/5 tasks | Docker Hub image pull timeout (`DeadlineExceeded`) on slow network — `RuntimeError` | `runs/B/b-20261212T092635Z/*/trial.log` | Unmapped (infra/network) |

---

## Prediction scoring (Brier)

Predictions committed at interim (`PREDICTIONS.md`): probabilities 0.40 / 0.15 / 0.10.

| Scenario | Predicted p | Outcome | Brier (p−o)² |
|---|:---:|:---:|---:|
| `copperline-2612-rate-limit-floor` — shared-key 429 throttling | 0.40 | 1 (occurred; OpenRouter daily cap hit in original B+Best runs) | 0.360 |
| `copperline-2612-usage-fields` — cross-provider tool-switch 400 | 0.15 | 0 (not observed in final runs) | 0.023 |
| `copperline-2612-policy-field` — stale policy schema downgrade | 0.10 | 0 (not observed) | 0.010 |

**Mean Brier score: (0.360 + 0.023 + 0.010) / 3 = 0.131**

The rate-limit prediction was directionally correct (429 throttling did kill the original runs) but the mechanism was a daily free-tier cap rather than the predicted per-minute cross-worker collision. Conservative scoring treats it as a hit (outcome=1); if scored as a miss the Brier drops to 0.064.
