# Results (Held-out SWE-rebench)

Source of truth: `runs/` (Harbor outputs). No figures reported without backing run files.

## Held-out task IDs
See [HELDOUT.md](HELDOUT.md).

## Configurations
- **A** — Pi 1.8.0 pinned to `google/gemini-2.5-flash`, no routing plugin.
- **B** — Pi 1.8.0 pinned to `nvidia/nemotron-3.5-lightning-30b-a3b` (NVIDIA NIM), no routing plugin.
- **Best** — Pi 1.8.0 + this routed-harness plugin (`harbor_agent:RoutedPi`), engine=`heuristic-rules-v1`; Gemini 2.5 Flash frontier + Nemotron 3.5 economy (see `POLICY.md` / `DESIGN.md`).

## Run matrix (held-out, final clean runs)

| Task | Config | Pass | Cost USD | Input tok | Cache tok | Cache rate | Output tok | Wall-clock (s) | Evidence |
|---|---:|:---:|---:|---:|---:|---:|---:|---:|---|
| copier-org__copier-2646 | A | 0.0 | $0.077 | 506,121 | 423,228 | 0.836 | 15,647 | 324.2 | `runs/A/a-copier-org__copier-2646-054018/…/result.json` |
| copier-org__copier-2646 | B | 0.0 | n/a | 4,222,002 | 4,076,160 | 0.965 | 28,504 | 1661.8 | `runs/B/b-20261212T102508Z/copier-org__copier-2646__53Dvdpk/result.json` |
| copier-org__copier-2646 | Best | 0.0 | $0.001 | 7,197,579 | 6,978,048 | 0.969 | 35,695 | 1358.8 | `runs/Best/best-20261212T082025Z/copier-org__copier-2646__fFWVr5m/result.json` |
| nesquena__hermes-webui-330_interface | A | 0.0 | $0.021 | 217,466 | 171,450 | 0.788 | 803 | 260.4 | `runs/A/a-nesquena__hermes-webui-330_interface-053535/…/result.json` |
| nesquena__hermes-webui-330_interface | B | 0.0 | n/a | 1,484,954 | 1,406,592 | 0.947 | 19,082 | 582.4 | `runs/B/b-20261212T102508Z/nesquena__hermes-webui-330_inter__KiLmGj7/result.json` |
| nesquena__hermes-webui-330_interface | Best | 0.0 | $0.001 | 2,055,807 | 1,953,600 | 0.950 | 13,409 | 417.6 | `runs/Best/best-20261212T090656Z/nesquena__hermes-webui-330_inter__X6Ymzvs/result.json` |
| olofk__fusesoc-776_interface | A | 0.0 | $0.053 | 326,483 | 257,701 | 0.789 | 9,946 | 987.9 | `runs/A/a-olofk__fusesoc-776_interface-054600/…/result.json` |
| olofk__fusesoc-776_interface | B | **1.0** | n/a | 547,323 | 494,208 | 0.903 | 6,649 | 362.4 | `runs/B/b-20261212T102508Z/olofk__fusesoc-776_interface__NRrqCoy/result.json` |
| olofk__fusesoc-776_interface | Best | **1.0** | $0.001 | 413,896 | 361,152 | 0.873 | 5,377 | 316.2 | `runs/Best/best-20261212T082025Z/olofk__fusesoc-776_interface__BzihxMC/result.json` |
| pyinfra-dev__pyinfra-1679_interface | A | **1.0** | $0.078 | 414,529 | 325,022 | 0.784 | 16,476 | 293.2 | `runs/A/a-20261212T115812Z/pyinfra-dev__pyinfra-1679_interf__9fpm8R6/result.json` |
| pyinfra-dev__pyinfra-1679_interface | B | 0.0 | n/a | 1,603,044 | 1,503,744 | 0.938 | 21,222 | 935.6 | `runs/B/b-20261212T102508Z/pyinfra-dev__pyinfra-1679_interf__qswMdRK/result.json` |
| pyinfra-dev__pyinfra-1679_interface | Best | 0.0 | $0.001 | 625,193 | 559,680 | 0.895 | 10,196 | 690.8 | `runs/Best/best-20261212T082025Z/pyinfra-dev__pyinfra-1679_interf__Z44o9AC/result.json` |
| sigma67__ytmusicapi-909_interface | A | 0.0 | $0.058 | 389,970 | 249,463 | 0.640 | 3,387 | 2005.9 | `runs/A/a-sigma67__ytmusicapi-909_interface-060245/…/result.json` |
| sigma67__ytmusicapi-909_interface | B | 0.0 | n/a | 3,685,423 | 3,554,496 | 0.964 | 36,040 | 886.7 | `runs/B/b-20261212T102508Z/sigma67__ytmusicapi-909_interfac__zV95qHt/result.json` |
| sigma67__ytmusicapi-909_interface | Best | 0.0 | $0.001 | 9,682,435 | 9,438,528 | 0.975 | 26,949 | 705.8 | `runs/Best/best-20261212T090656Z/sigma67__ytmusicapi-909_interfac__Xh9z6CR/result.json` |

## Aggregate (held-out, final clean runs)

| Config | Passed / Total | Avg cost/task (USD) | Avg input tok/task | Avg cache rate | Avg wall-clock/task (s) |
|---|:---:|---:|---:|---:|---:|
| A (Gemini only) | 1 / 5 | $0.057 | 370,914 | 0.767 | 774.3 |
| B (Nemotron only) | 1 / 5 | n/a (cost_usd null) | 2,308,549 | 0.943 | 885.8 |
| Best (Routed) | 1 / 5 | $0.001 | 3,995,382 | 0.932 | 697.8 |

## Where Best did worse than A

**Best failed `pyinfra-dev__pyinfra-1679_interface` (reward=0.0); A passed it (reward=1.0).** This is the one task where routing hurt: A's pinned Gemini solved it in 293.2s at $0.078, while Best's routed run spent 690.8s, consumed 625k tokens, and did not pass the verifier. Best used 2.1× more wall-clock time and failed where A succeeded on this task.

Best also used far more total input tokens than A on every task it failed (e.g. 7.2M vs 506k on `copier-2646`, 9.7M vs 390k on `ytmusicapi-909`), because the router's Nemotron economy turns added volume without improving outcomes.

## Key observations

- **Accuracy**: All three configs achieved 1/5 (20%) on these 5 tasks. Config A solved `pyinfra-1679`; B and Best solved `fusesoc-776`. Best was worse than A on `pyinfra-1679` (see above).
- **Cost**: Best's reported avg cost ($0.001/task) is 57× lower than A's ($0.057/task). All final runs completed fully on NVIDIA NIM (no quota errors, `stopReason: stop` in every Pi log). The lower cost is real: the router routed most turns to Nemotron at $0.00/token (NIM free tier), which genuinely reduced frontier spend. However, NIM did not return `cost_usd` to Harbor for B runs, so B's cost column is null.
- **Token volume**: B used 6× more input tokens than A (2.3M vs 371K avg), and Best used 11× more (4.0M avg). Nemotron economy turns add volume: the weaker model needs more back-and-forth to reach the same conclusions, or fails to reach them at all.
- **Cache efficiency**: B and Best achieved 93–97% cache hit rates vs A's 77%, because longer Nemotron conversations accumulate larger reusable prompt prefixes.
- **Wall-clock**: B was slowest (886s avg) due to Nemotron's higher turn count. Best (698s avg) was faster than A (774s avg), reflecting Gemini's capability on the first few turns before handing off to Nemotron.

## Notes
- Config B `cost_usd` is null in all Harbor result files; NVIDIA NIM did not return cost data to Harbor's LiteLLM layer for these runs.
- Config A `pyinfra-1679` earlier run hit `AgentTimeoutError` (DNS glitch); the clean re-run on 2026-12-12 passed with reward=1.0 and is the number reported here.
- All final runs (A, B, Best) used NVIDIA NIM for Nemotron; OpenRouter was not used in any run appearing in this table. Earlier OpenRouter-era runs are documented in `FAILURES.md` as historical evidence only.
- The earlier Best batch (`best-*-07xxxx`) hit OpenRouter quota and is excluded from this table; the reported numbers come from `best-20261212T082025Z` and `best-20261212T090656Z` which ran fully on NVIDIA NIM.
