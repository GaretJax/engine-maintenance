# Data artifact catalog

All paths below are relative to the shipped [`.cmapss-data/`](../.cmapss-data/) directory. Counts describe this checkout's snapshot, not hard requirements for future runs. There are **49 tracked generated files** here. The shipped [settings file](../settings.toml) is at the repository root. `CMAPSSData.zip` is described for reproducibility but is not tracked. The original unprocessed course-workspace `data/` directory is separate; it is not a runtime dependency of this repository.

## Attribution and keys

Prepared histories and derived data are based on the NASA Ames Prognostics Center of Excellence C-MAPSS dataset, attributed in the Parquet metadata to A. Saxena and K. Goebel (2008). See NASA's [C-MAPSS catalog entry](https://data.nasa.gov/dataset/cmapss-jet-engine-simulated-data) and the versioned [PCoE Turbofan Engine Degradation Simulation release](https://doi.org/10.5281/zenodo.15346912), which lists [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The local ZIP matched the release's 12,425,978-byte size and MD5 `79a22f36e80606c69d0e9e4da5bb2b7a`; the code pins and verifies SHA-256 `74bef434a34db25c7bf72e668ea4cd52afe5f2cf8e44367c55a82bfd91a5a34f`. The prepared tables add names/subsets, and training adds labels and partitions. They do not contain real-aircraft data.

An engine key is `(subset, engine_id)` **within one input split**; an observation key also includes `cycle`. Keep train and official test separate. The prepared cycle fields are `subset`, `engine_id`, `cycle`, `setting_1`–`setting_3`, and `sensor_01`–`sensor_21`; training adds `rul` and `partition`. Use `rul` for actual remaining life **in cycles** and reserve `*_rul` for a model estimate. CSV counts in aggregate files may be fractional means. Fields ending in `_pct` are 0–100, while risks, rates, and `bay_utilization` (without `_pct`) are 0–1. `All` in a scorecard's `subset` field is a pooled row, not another subset. Do not average it with its component rows.

## Source, preparation, inspection, and age baseline

| File | Rows / format | What it contains |
| --- | ---: | --- |
| `CMAPSSData.zip` | ZIP, ignored | External source archive, optionally cached by `prepare-data`; includes raw train/test text, test RUL entries (not used), and supplied documentation. Not part of the checked-in snapshot. |
| `train_cycles.parquet` | 160,359 | Run-to-failure observations on 709 engines. Chronological within engine; `rul = last_cycle − cycle`; partition `fit`, `calibration`, or `validation`. |
| `test_cycles.parquet` | 104,897 | Official truncated histories for 707 engines; input measurements only, no RUL or development split. Not used downstream. |
| `engine_splits.csv` | 709 | One row per training engine: `subset`, `engine_id`, `partition`, `cycles_to_failure` (last observed cycle). |
| `subset_inventory.csv` | 4 | Subset-level `operating_conditions`, `fault_modes`, `train_engines`, `train_cycles`, `test_engines`, `test_cycles`. |
| `engine_lifetimes.png` | 1050 × 600 PNG | Fit-only scatter of lifetimes, median per subset. `audit-data --lifetimes` produced it. No individual sensor plots are currently shipped. |
| `inspection_draws.csv` | 284 | `subset`, `engine_id`, `partition`, `cycles_to_failure`, `inspection_cycle`, `in_cohort` for every planned calibration/validation visit, including 23 excluded draws. |
| `inspection_cohort.parquet` | 261 | Eligible visits only: `subset`, `engine_id`, `partition`, `cycle`, actual `rul`. 129 calibration, 132 validation. |
| `age_baseline_reference.parquet` | 425 | Fit-engine lifetimes by `(subset, engine_id)`; columns match engine split keys plus `cycles_to_failure`, without `partition`. |
| `age_baseline_curve.parquet` | 1,755 | Lookup at `(subset, cycle)`: `average_useful_cycles`, `age_rul_std`, `age_rul_n`, `age_failure_n`, `age_failure_prob`, `risk_horizon`. Support runs from cycle 1 to the last fitted lifetime for each subset. |
| `age_baseline.parquet` | 261 | Cohort columns plus `age_rul` and the curve's spread, support, event count, empirical probability, and horizon fields. Unsupported ages use zero point RUL and missing probability; standard deviation is missing with fewer than two supporting engines. |

The empirical `age_failure_prob` in the age files is **not** the logistic `age_risk` used in maintenance. The standard deviation describes remaining-life variability, not uncertainty in an individual prediction.

## Feature window and fitted model experiments

Common scorecard fields are `inspections`, `mae`, `rmse`, `bias` (predicted minus actual RUL), `subset`, and `window`. Window and validation cards add `stage`. Tuning `*_cv_metrics.csv` tables add hyperparameter columns, `rank` within subset, `reference_mae`, and `mae_delta_vs_reference` (negative favors the candidate). `*_cv_folds.csv` replace the overall rank with `fold`, and use each paired fold's reference score. Blank `max_depth` means unbounded; blank `second_layer_units` means one hidden layer. Neural epoch logs use `subset`, `stage`, `fold`, hidden widths, `epoch`, `training_loss`, `epochs_run`, `epoch_limit`, `at_epoch_cap`; depth logs add second-layer width and parameter count. Blank `fold` means final refit, not missing training. Epoch loss is in standardized target units.

| File | Rows / format | What it contains |
| --- | ---: | --- |
| `sensor_window_0_metrics_with_validation.csv` | 10 | Current readings only: per-subset and pooled fit CV and validation. |
| `sensor_window_10_metrics.csv` | 5 | 10-cycle trailing window, per-subset and pooled fit CV only. |
| `sensor_window_2_metrics_with_validation.csv` | 10 | Selected 2-cycle window: per-subset and pooled CV and validation. |
| `sensor_windows_1_to_40_metrics.csv` | 200 | CV for each candidate 1–40, four subsets and `All` per window. |
| `reference_forests.joblib` | Joblib | One fitted fixed forest per subset with fit normalization, feature order, window and estimator. |
| `reference_forest_validation_metrics.csv` | 5 | Fixed reference forest metrics: four subsets and pooled validation. |
| `ridge_models.joblib` | Joblib | One fitted ridge per subset, with fit normalization, feature scaler and estimator. |
| `ridge_validation_metrics.csv` | 5 | Fixed ridge metrics: four subsets and pooled validation. |
| `tuned_forests.joblib` | Joblib | Final refit of the selected depth/leaf-size forest per subset with fit preprocessing. |
| `tuned_forest_cv_metrics.csv` | 64 | 16 depth/leaf-size candidates × four subsets. |
| `tuned_forest_cv_folds.csv` | 192 | Fold-level scores for the same candidates, with `max_depth`, `min_samples_leaf`. |
| `tuned_forest_validation_metrics.csv` | 5 | Frozen forest winners, four subsets and pooled validation. |
| `boosted_trees.joblib` | Joblib | Final fit of the selected histogram-boosting estimator per subset and its normalization. |
| `boosted_trees_cv_metrics.csv` | 36 | Nine leaf controls × four subsets, with `max_leaf_nodes`, `min_samples_leaf`. |
| `boosted_trees_cv_folds.csv` | 108 | Fold-level scores for the same boosted candidates. |
| `boosted_trees_validation_metrics.csv` | 5 | Frozen boosted winners, four subsets and pooled validation. |
| `neural_nets.joblib` | Joblib | Width-only winners per subset with fit normalization, feature/target scalers and estimator. Not the canonical downstream neural artifact. |
| `neural_net_cv_metrics.csv` | 12 | Three single-layer widths × four subsets, width in `hidden_units`. |
| `neural_net_cv_folds.csv` | 36 | Fold-level width-only comparison. |
| `neural_net_training_loss.csv` | 4,396 | Width-only training epochs per CV fit and final refit. |
| `neural_nets_depth.joblib` | Joblib | Width/depth winners and corresponding preprocessing per subset. **Canonical neural artifact** loaded by scoring and replay. |
| `neural_net_depth_cv_metrics.csv` | 24 | Six width/depth candidates × four subsets; records matched parameter counts. |
| `neural_net_depth_cv_folds.csv` | 72 | Fold-level width/depth comparison. |
| `neural_net_depth_training_loss.csv` | 8,925 | Matched-depth epoch traces for CV and refits, including the width controls. |

Joblib files map subset keys to fitted model objects; they are not portable browser models, and arbitrary Joblib deserialization can execute code. Use only trusted artifacts with `uv.lock`. Standalone neural validation scorecards are optional outputs and are **not** shipped; the shared validation model comparison includes the canonical neural model.

## Frozen forecasts and calibration

Model key mapping: `age_rul`, `ridge_rul`, `reference_forest_rul`, `tuned_forest_rul`, `boosted_rul`, `neural_rul` in point-forecast reports. In risk/replay reports replace `_rul` with `_risk`. The extra `prevalence_risk` is the constant calibration event-rate comparator; it is not a replay policy or a seventh RUL model.

| File | Rows / format | What it contains |
| --- | ---: | --- |
| `inspection_forecasts.parquet` | 261 | Cohort fields, the six aligned point forecasts, and `age_rul_n` (fit-survivor support). No per-operating-cycle probabilities. |
| `validation_model_comparison.csv` | 30 | `partition`, RUL `model`, `subset`, `inspections`, MAE, RMSE, bias; six forecasts × four subsets plus pooled rows. |
| `risk_calibration_30.json` | JSON | `horizon`, `inspections`, `events`, and `curves` keyed by RUL column with `center`, `scale`, `slope`, `intercept`. Probability is `logistic(intercept + slope × (prediction − center) / scale)`; prevalence is `events / inspections`. |
| `validation_risks_30.parquet` | 132 | Forecast rows for validation only, with `risk_horizon`, `failure_event` (`rul <= 30`), six model risks, and `prevalence_risk`. These are **cycle-zero / inspection** probabilities only. |
| `validation_risk_metrics_30.csv` | 35 | `risk_horizon`, `subset`, risk `model`, `inspections`, `events`, `mean_probability`, `observed_rate`, `brier`; seven methods × four subsets plus pooled rows. |
| `validation_risk_reliability_30.csv` | 30 | Pooled reliability: `risk_horizon`, `model`, `bin_lower`, `bin_upper`, `inspections`, `events`, `mean_probability`, `observed_rate`, `wilson_low`, `wilson_high`. Empty bins omitted; the last bin includes probability 1. |

## Ordinary replay snapshot: `maintenance-example/`

| File | Rows / format | What it contains |
| --- | ---: | --- |
| `maintenance-example/maintenance_scenario.json` | JSON | Base clock, capacity/regular split, durations, thresholds, estimated spending cap, cost rates, horizon, seed, replications, and engine count. One scenario settings record applies to all rows. |
| `maintenance-example/maintenance_summary.csv` | 57 | Mean of the per-run numeric fields by `(policy, model)`. Nine forecast-based policies × six risk models, plus three references with `model = no_forecast`. |
| `maintenance-example/maintenance_runs.csv` | 570 | One row per `(replication, policy, model)` across ten paired duration draws. Raw counters and derived metrics listed below. |
| `maintenance-example/maintenance_jobs.parquet` | 53,110 | One row per started job. Identifiers: `replication`, `model`, `policy`, `subset`, `engine_id`; job fields: zero-based `bay`, `bay_type` (`regular`/`reserved`), `reason` (`preventive`/`high-risk`/`failed`), zero-based `start`, exclusive `end`, which may exceed the replay endpoint. Does not record grounding/failure event times or work that never starts. |
| `maintenance-example/maintenance_hindsight_bound.csv` | 10 | `replication`, `cost_lower_bound`; one LP bound per paired draw, not a deployable schedule or a forecast row. |

Per-run accounting fields:

- `failures`, `preventive_jobs` (includes `high-risk` starts), `corrective_jobs`, `maintenance_completed`, `high_risk_triggers`, `waiting_failed_at_end`, `waiting_grounded_at_end`.
- `down_cycles` (aircraft-cycles), its three components `failed_wait_cycles`, `grounded_wait_cycles`, `service_cycles`, plus `idle_regular_cycles`, `idle_reserved_cycles`. Because one engine uses one bay in service, `service_cycles` doubles as occupied bay-cycles. In-service jobs at the endpoint are starts minus completions.
- `active_cycles_pct`, `bay_utilization`, and `bay_utilization_pct`. `maintenance_cost` includes both occupied-cycle and setup charges; the other terms are `downtime_cost`, `failure_cost`, `idle_bay_cost`, and their sum with maintenance cost, `total_cost`.

These raw counts suffice to reprice a **fixed** replay: starts = `preventive_jobs + corrective_jobs`, idle = `idle_regular_cycles + idle_reserved_cycles`. Repricing does not make the old schedule valid under new dispatch-driving prices.

## Exploratory resource sweep: `maintenance-sweep/`

| File | Rows / format | What it contains |
| --- | ---: | --- |
| `maintenance-sweep/maintenance_sweep_scenario.json` | JSON | Baseline config, grid arrays, fixed risk model (`reference_forest_risk`), horizon, engine count, replications, seed, within-policy frontier objectives, and exploratory warning. |
| `maintenance-sweep/maintenance_sweep_summary.csv` | 776 | One row per `config_id`: `policy`, `is_current`, total `slots`, `regular_slots`, effective `regular_percent`, applicable `regular_risk` and `urgent_risk` (blank when not applicable), means of `failures`, `active_cycles_pct`, `bay_utilization_pct`, `total_cost`, `in_service_at_end`, `waiting_at_end`, plus `max_failures` over the draws and `on_frontier`. |
| `maintenance-sweep/maintenance_sweep_frontier.csv` | 100 | The same columns, restricted to rows not dominated on mean cost, mean failures, and total bays **within policy**. Prices are those used to run the sweep. |
| `maintenance-sweep/maintenance_sweep_runs.csv` | 7,760 | `(config_id, replication)` with failures, the number still in service or waiting, the two percentages, and all four realized cost components and total. `waiting_at_end` combines grounded and failed waiting. This export lacks the full raw repricing counters and per-job detail. |

`config_id` links the sweep files from **one export**, not a persistent key across sweeps or a join key into the ordinary replay. Replication numbers alone are not proof of matching draws; check seed, duration range, roster and order. The snapshot does not include every possible configuration, dynamic event traces, or per-cycle probabilities. See the [UI handoff](ui-handoff.md) for how to generate those capabilities without retraining.
