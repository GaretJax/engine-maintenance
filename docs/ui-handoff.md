# Web UI handoff

A static browser app now lives in [`web/`](../web/README.md). It takes a different route from the service boundary proposed below: `export-web` precomputes the forecasters' risk arrays once, and a TypeScript port of the replay (tested bit-exact against the CLI) re-simulates the shop floor in the browser, with no server. The guidance below still describes the rules the app follows and remains the reference for a Python-service design; [artifact schemas](artifacts.md) describe the CLI outputs.

## Views and controls

1. **Explore one configuration.** Select a shop scenario, price assumptions, applicable resource parameters, and a forecast. Show separate failures, total/categorized costs, active cycles, bay utilization, and unfinished/waiting work. Use the selected replication's job log for a bay timeline. A job-only timeline cannot show every failure or grounding event; label it accordingly.
2. **Compare resource parameters.** Hold shop scenario and prices fixed. Compare total bays, effective regular split, and applicable thresholds. If more than one forecaster is shown, facet or label the forecasters rather than averaging them into a single curve. Compare means and paired per-draw differences, not just the best draw.
3. **Find a configuration.** Hold shop scenario, prices, and forecaster fixed. Show the within-scenario Pareto frontier and optionally choose the lowest mean-cost *tested* configuration under a user-specified mean-failure limit and/or bay cap. If none qualifies, say so. The current CLI filter is only an illustration using the baseline's bay and mean-failure counts. This search never optimizes the choice of shop model or forecaster. Display the [exploratory limitation](maintenance-sweep-results.md#comparison-within-each-fixed-scenario) beside candidates, not just in help text.

| Schedule + ordinary dispatch | Shared bays | Reserve for failures | Reserve for failures or high risk |
| --- | --- | --- | --- |
| Batch, threshold | `batch_shared` | `batch_reserved_failures` | `batch_reserved_risk` |
| Rolling, threshold | `rolling_shared` | `rolling_reserved_failures` | `rolling_reserved_risk` |
| Rolling, optimized | `optimized_shared` | `optimized_reserved_failures` | `optimized_reserved_risk` |

Do not offer batch-optimized; the library rejects it. Always offer total bays. Show regular/reserved split only in reserved policies, `regular_risk` only with threshold dispatch, `urgent_risk` only with high-risk grounding, and the preventive spending cap only with optimized dispatch. Show the effective **whole** regular bay count: TOML percentages are integers, but report percentages are derived from the rounded split. If the API takes an integer `regular_slots` directly, map to a representable `regular_percent` and verify the effective count, or add a first-class count to the library; do not silently round to a different split. Existing no-forecast benchmarks can be shown separately. Hindsight is a lower cost bound for rolling/shared without grounding; never render it as a policy, selected job list, or failure count.

## What to read from the snapshot first

- Forecast scorecards: start with `validation_model_comparison.csv`, `validation_risk_metrics_30.csv`, `validation_risk_reliability_30.csv`. Use `train_cycles.parquet` for engine history plots and join eligible inspection markers by `(subset, engine_id, cycle)`. Don't confuse point RUL columns (`*_rul`) with probability columns (`*_risk`). Don't show actual future readings/RUL as information available to a dispatch at the selected time.
- Default detail: use `maintenance-example/maintenance_scenario.json`, then summarize `maintenance_summary.csv` and drill into `maintenance_runs.csv` plus the Parquet job log. Join on `(policy, model, replication)`; join jobs to engine history using `(subset, engine_id)` **in the training input**. Refer to the saved scenario for units and all price and duration assumptions.
- Settings comparison: start with `maintenance-sweep/maintenance_sweep_summary.csv` and the scenario JSON, then optionally load the per-run rows for spread. The snapshot sweep has **only** `reference_forest_risk`, **only** its recorded prices, and no job log. The default replay has all six forecasters but only the current scenario settings. Do not imply full coverage by combining these into a fabricated cube. The saved `on_frontier` flag applies only at the exported price vector and within its policy.

## What to precompute and what to simulate

| Layer | Suggested responsibility |
| --- | --- |
| Offline or once per server process | Load the frozen estimators, score each validation engine at every reachable operating age for each supported risk horizon, and keep the risk arrays and deterministically ordered starting fleet in memory or in a versioned cache. Persist paired duration draws and count-based grid summaries for the six forecasters; pre-run optimized presets once if useful. This extended cache is not shipped. |
| Browser | Filter, join light exports or API responses, chart, calculate per-run costs from raw counts, and recompute a small frontier at current prices. Load details only on demand. No scikit-learn, Joblib, or independent reimplementation of the replay. |
| Python service | Reuse the existing library for a single uncached configuration or asynchronous grid requests. Changes in bay count, split, applicable thresholds, durations, or replay length can change the queue; replay them instead of interpolating between cached rows. Cache by snapshot/artifact version, fleet and order, horizon, clock, policy, model, effective bay split, active thresholds, duration settings, seed/draws, and any dispatch-driving prices/spend cap. Use one stable config identifier of your own rather than the sweep's local `config_id`. |

**Reprice vs. replay.** For a fixed trajectory of decisions, total cost is `service × occupied_bay_cycles + setup × starts + downtime × down_aircraft_cycles + failure × failures + idle × idle_bay_cycles`. Keep these five raw counters per draw. The ordinary replay export has them; the sweep export lacks some, so don't reconstruct missing counts by dividing old costs (some rates can be zero). For threshold and reference policies all rates only affect scoring. For optimized dispatch, changing `service`, `failure`, or `preventive_budget_per_dispatch` can change starts and requires a compatible cache hit or replay. Changing only `downtime`, `idle`, or `setup` can reprice existing decisions. Any changed prices can change the best resource configuration; don't reuse the old frontier flag for a new price vector.

## Python starting point

This uses the committed assets with no archive or new training. Run from the repository root after `uv sync --locked`. These are library calls, not an HTTP contract.

```python
from dataclasses import replace
from pathlib import Path

from engine_maintenance.maintenance import POLICIES, simulate_maintenance
from engine_maintenance.maintenance_replay import (
    draw_maintenance_durations,
    load_validation_replay,
)
from engine_maintenance.settings import read_settings

settings_path = Path("settings.toml").resolve()
settings = read_settings(settings_path)
maintenance = settings.maintenance
assert maintenance is not None
config = replace(maintenance.config, slots=7, regular_percent=60, urgent_risk=0.95)
horizon = maintenance.risk_horizon or settings.risk_horizon
seed = settings.seed if maintenance.seed is None else maintenance.seed
replay = load_validation_replay(
    (settings_path.parent / Path(settings.data_dir).expanduser()).resolve(),
    settings,
    cycles=config.cycles,
    horizon=horizon,
)
policy = next(p for p in POLICIES if p.name == "rolling_reserved_risk")
risks = replay.risks["reference_forest_risk"]
draws = draw_maintenance_durations(
    config, len(replay.engines), maintenance.replications, seed
)
for replication, durations in draws:
    run = simulate_maintenance(replay.engines, risks, durations, config, policy)
    print(replication, run.failures, run.cost_breakdown(config.costs))
```

`load_validation_replay` constructs the causal risk arrays from the saved models and validation histories, and verifies cycle-zero probabilities against the calibration export. Array positions are `[elapsed_cycle, engine_index]`; missing entries at and beyond untreated failure are not for inference. Pass one aligned risk array and one matched base duration per engine to `simulate_maintenance`. The function returns jobs and counters, not a complete state/dispatch-reason trace. To show queue evolution, add explicit event instrumentation in the library. The single-scenario call avoids running all models/policies and the hindsight LP for each API request. For model-agnostic grids, extend the sweep to accept a chosen model key or wrap per-case library calls; the implemented sweep hard-codes `reference_forest_risk`.

## Local performance observations

On a local warm benchmark using the reference forest, 132 engines, 100 replay cycles, 10 draws/configuration and examples at 5, 10 and 15 bays, simulator-only times were 21–25 ms for batch, 31–38 ms for rolling threshold, and 33–584 ms for optimized. Loading and scoring all six profiles took about 0.75 s separately. The full 776-point CLI sweep took about 42 s locally. These are not service latency guarantees; work depends on the queue and the number of MILP invocations. Start with single custom cases on demand and cached grids, not a synchronous full grid on every slider change. Since expected job costs are currently identical within dispatch, an exact top-risk positive-gain prefix could replace many MILP calls after testing equivalence; the existing solver has not been replaced.
