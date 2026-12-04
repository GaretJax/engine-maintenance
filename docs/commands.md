# CLI command reference

Examples assume the repository root and use `uv run --locked engine-maintenance …`. Use `engine-maintenance --settings PATH COMMAND …` (before the command) or `CMAPSS_SETTINGS`. Every command accepts `--help`. Paths below are relative to `data_dir` unless stated otherwise. See the [catalog](artifacts.md) for file schemas, counts, and progress/status of optional outputs.

## Preparation, audit, and cohorts

| Command | Inputs | Outputs and options |
| --- | --- | --- |
| `prepare-data` | URL and SHA-256 from settings or a verified local `CMAPSSData.zip`; top-level seed | Caches the ZIP when missing; writes `train_cycles.parquet`, `test_cycles.parquet`, `engine_splits.csv`, `subset_inventory.csv`. `--summary` prints the inventory and table previews. A mismatched cached ZIP is rejected; it is not silently overwritten. |
| `audit-data` | Fit rows of `train_cycles.parquet`; regime counts in `subset_inventory.csv` | Terminal table of flat sensors and outlier rates by subset; no tables written. `--lifetimes` writes `engine_lifetimes.<ext>`; `--sensor SUBSET ENGINE_ID SENSOR_NUMBER` writes `<subset>_engine_<id>_sensor_<number:02d>.<ext>` for each selected fit engine/sensor. Sensor numbers 1–21; repeat the option or use quoted `'*'` for any position (duplicates removed). `--format png\|pdf\|svg` defaults to PNG. Audit does not discard data. |
| `build-cohort` | `engine_splits.csv`, `train_cycles.parquet`, top-level seed and inclusive age bounds | `inspection_draws.csv` includes exclusions; `inspection_cohort.parquet` includes eligible calibration and validation rows, labeled with true RUL. Prints drawn/selected/excluded counts. No command options other than help. |
| `age-baseline` | `engine_splits.csv`, `inspection_cohort.parquet` | `age_baseline_reference.parquet`, `age_baseline_curve.parquet`, `age_baseline.parquet`. `--horizon H` overrides the default for the empirical age-only probability; `--summary` previews all three files and reports RUL and risk statistics. Rewrites these same filenames even at a different horizon. |

```sh
uv run --locked engine-maintenance audit-data --lifetimes --sensor FD003 '*' 10
```

Selecting all fit engines and all sensors produces 8,925 sensor images with this split. Plot smoothing (10 cycles) is for visualization only, not the training window.

## Feature and model experiments

| Command | Inputs | Outputs and options |
| --- | --- | --- |
| `evaluate-window` | Fit rows of `train_cycles.parquet`; `inspection_cohort.parquet` only with `--validate` | `sensor_window_<w>_metrics.csv` or `sensor_windows_<min>_to_<max>_metrics.csv` (`_with_validation` before `.csv` if requested). `--window W` defaults to `sensor_window`; zero means current sensors only. Alternatively use `--window-range MIN MAX` (inclusive; mutually exclusive with `--window`) and `--jobs N` (default 1) to parallelize candidates. `--validate` refits and evaluates only the selected window on eligible validation inspections. No model file or settings update. |
| `train-reference-forest` | Fit rows of `train_cycles.parquet`; configured sensor window | `reference_forests.joblib`; `--summary` prints fit counts/features; `--validate` reads the cohort and also writes `reference_forest_validation_metrics.csv`. No grid search. |
| `train-ridge` | Same prepared fit data and window | `ridge_models.joblib`; `--summary` prints fit counts/features; `--validate` reads the cohort and also writes `ridge_validation_metrics.csv`. No grid search. |
| `train-tuned-forest` | Fit rows of `train_cycles.parquet`, fixed 2-cycle settings; seed/age bounds for CV | `tuned_forests.joblib`, `tuned_forest_cv_metrics.csv`, `tuned_forest_cv_folds.csv`. `--jobs N` (default 1) parallelizes subset/fold searches; `--summary` shows every candidate; `--validate` reads the cohort and also writes `tuned_forest_validation_metrics.csv`. |
| `train-boosted-trees` | Same fit-only inputs and fixed window | `boosted_trees.joblib`, `boosted_trees_cv_metrics.csv`, `boosted_trees_cv_folds.csv`. `--summary` shows all candidates; `--validation` (`--validate` alias) reads the cohort and also writes `boosted_trees_validation_metrics.csv`. |
| `train-neural-net` | Same fit-only inputs and fixed window | `neural_nets.joblib`, `neural_net_cv_metrics.csv`, `neural_net_cv_folds.csv`, `neural_net_training_loss.csv`. `--depth-comparison` instead writes `neural_nets_depth.joblib` and `neural_net_depth_{cv_metrics,cv_folds,training_loss}.csv` for the combined grid. **Use the depth run for the shared scoring pipeline.** `--summary` shows all candidates; `--validation` (`--validate` alias) reads the cohort and additionally writes `neural_net_validation_metrics.csv` or `neural_net_depth_validation_metrics.csv`. Neither neural validation file is in the committed snapshot. |

Training commands use only fit engines for model/preprocessing estimation, even when they subsequently report validation. The optional inspection reports are not inputs to calibration. [Design decisions](decisions.md) details the grids, scores, and how ties are resolved.

## Scoring, calibration, and maintenance

| Command | Inputs | Outputs and options |
| --- | --- | --- |
| `score-inspections` | `train_cycles.parquet`, `inspection_cohort.parquet`, `age_baseline_curve.parquet`, and canonical fitted artifacts: `ridge_models.joblib`, `reference_forests.joblib`, `tuned_forests.joblib`, `boosted_trees.joblib`, `neural_nets_depth.joblib` | `inspection_forecasts.parquet` (calibration and validation rows) and `validation_model_comparison.csv` (validation only). Models are frozen; no options except help. The sensor artifacts must match `sensor_window`; the depth neural estimators must match the current epoch cap. |
| `calibrate-risk` | `inspection_forecasts.parquet` | For horizon `H`: `risk_calibration_<H>.json`, `validation_risks_<H>.parquet`, `validation_risk_metrics_<H>.csv`, `validation_risk_reliability_<H>.csv`. `--horizon H` overrides the top-level default; `--summary` adds subset rows to terminal output. Calibration needs both events and non-events at that horizon. |
| `simulate-maintenance` | `[maintenance]`, `[maintenance.costs]`, `train_cycles.parquet`, `age_baseline_curve.parquet`, canonical fitted artifacts, `risk_calibration_<H>.json`, `validation_risks_<H>.parquet` | `maintenance_summary.csv`, `maintenance_runs.csv`, `maintenance_jobs.parquet`, `maintenance_scenario.json`, `maintenance_hindsight_bound.csv` in `maintenance.output_dir` (default: `data_dir`). Prints means by policy/model and a separate hindsight bound. No scenario CLI flags. |
| `sweep-maintenance` | Same replay inputs as `simulate-maintenance`, plus `[maintenance.search]`; it does **not** read `maintenance-example/` as input | `maintenance_sweep_summary.csv`, `maintenance_sweep_frontier.csv`, `maintenance_sweep_runs.csv`, `maintenance_sweep_scenario.json` in `maintenance.search.output_dir` (default: `maintenance-sweep/` under `data_dir`). Today the library/CLI sweep is reference-forest only. Shows current vs. candidate and mean cost savings per fixed policy, using no more total bays and no more mean failures as an illustrative eligibility filter. An exploratory warning goes to stderr. |
| `export-web` | Same replay inputs as `simulate-maintenance`, plus the shipped reports | Writes the browser bundle (`manifest.json`, `replay.json`, `models.json`, `risks.f64`, `rul.f32`, `histories.f32`, `tables/*.json`) to `--output` (default: `web/public/data` beside the settings file). Scores all six forecasters over the full reachable replay horizon. See [web/README.md](../web/README.md). |

Only the 30-cycle calibration is shipped. To replay at another horizon, run `calibrate-risk --horizon H` and use that same `H` in `maintenance.risk_horizon` (or its top-level fallback). `age-baseline --horizon H` computes a separate empirical probability; it does not recalibrate the six models. A new horizon needs no RUL retraining.
