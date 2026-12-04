# Pipeline and reproducibility

```text
Versioned NASA archive
  → prepare-data → train cycles, official test inputs, engine splits, inventory
     ├─ audit-data → fit-only diagnostics (optional)
     ├─ build-cohort → saved calibration and validation inspections
     │  └─ age-baseline → fit lifetimes, age lookup and development scores
     └─ evaluate-window → fit-only grouped CV, choose a fixed window
        └─ train-* → fitted estimators and optional validation reports
                      ↓ join to the same saved inspections
              score-inspections → aligned RUL forecasts
              calibrate-risk     → frozen failure probabilities for one horizon
              simulate-maintenance → multi-cycle replay and hindsight cost bound
              sweep-maintenance    → resource grid/frontier within each fixed policy
```

## Use the existing snapshot

From this repository (`implementation/` in the course workspace):

```sh
uv sync --locked
uv run --locked engine-maintenance --help
```

No download, fitting, or simulation is required to display the [saved results](artifacts.md). Use `--settings settings.toml` before the command to pin the scenario. Running from a subdirectory without `--settings` discovers the root TOML, unless you supply a closer override.

## Rebuild in a fresh data directory

Copy `settings.toml` beside the original as `rebuild.toml`. In the copy, set the top-level `data_dir` to a new path (for example `.cmapss-data-rebuild`), and change or remove both `output_dir` values so the simulation and sweep don't overwrite the snapshot. Optional Joblib and CSV outputs use conventional filenames and can overwrite a prior run. `prepare-data` downloads the archive when absent, or you can put a verified copy in the new directory. Use the locked environment, the same input archive and seed, and record any intentional setting change. This rebuild is meant to reproduce the experiment; byte-identical binaries across machines or BLAS implementations are not guaranteed.

```sh
# Bash convenience function. All paths are relative to rebuild.toml.
run() { uv run --locked engine-maintenance --settings rebuild.toml "$@"; }

run prepare-data --summary
run audit-data --lifetimes
run build-cohort
run age-baseline --summary

# Optional: recreate sensor-window selection and the saved checks.
run evaluate-window --window-range 1 40 --jobs 4
run evaluate-window --window 0 --validate
run evaluate-window --window 2 --validate
run evaluate-window --window 10

# Keep sensor_window = 2 for the canonical model set.
run train-reference-forest --validate
run train-ridge --validate
run train-tuned-forest --jobs 4 --validate
run train-boosted-trees --validation
run train-neural-net                     # optional width-only comparison
run train-neural-net --depth-comparison  # canonical neural model

run score-inspections
run calibrate-risk --horizon 30 --summary
run simulate-maintenance
run sweep-maintenance
```

`evaluate-window` selects and reports; it does not update TOML or persist a model. The shared `score-inspections` step independently scores all frozen forecast families, so the training commands' optional validation reports are not prerequisites. Audit and width-only outputs are also not consumed downstream. See the [command reference](commands.md) for requirements and optional outputs, and the [settings guide](settings.md#what-to-rerun-when-a-setting-changes) for invalidation rules.

## Data and evaluation boundaries

- **Raw data:** NASA C-MAPSS FD001–FD004, simulated turbofan degradation, not operational maintenance records. Prepare sorts and validates key/sequence/measurements; labels training by `last_cycle − cycle` with no RUL cap; and stores official test inputs separately. Subset and engine ID identify a training engine; IDs can repeat across subsets or train/test. FD004 has 249 train and 248 test engines in these files. Subsets denote operating conditions and fault modes, not aircraft complexity.
- **Fit:** 425 of the 709 complete trajectories. Preprocessing, grouped CV, and final estimator fits are exclusively fit-only. Three CV folds are made separately per subset with paired pre-failure inspections (387 across the fit folds). Hyperparameters are selected independently within subsets; there is no validation-selected hybrid forecast.
- **Calibration:** 142 assigned engines, 129 inspected before failure. One logistic mapping per frozen forecast uses only these inspections. Calibration can be repeated at a different horizon without retraining a RUL model. This snapshot includes only the 30-cycle calibration (15 calibration events).
- **Validation:** 142 assigned engines, 132 eligible inspections (FD001 17, FD002 49, FD003 19, FD004 47; 19 events at 30 cycles). Report frozen point accuracy and calibrated risk on these same rows. The replay uses these engines and initial ages; later probabilities come from causal prefixes. Known future failure times are for event accounting and the separate hindsight bound, never inputs to dispatch.
- **Official test:** 707 truncated trajectories. `prepare-data` writes `test_cycles.parquet` without labels and checks that the ZIP has the label entries, but no model selection, calibration, validation, simulation, or sweep uses them. Truncated histories do not support a full rolling replay. No fresh independent replay fleet is retained in this pipeline.
- **Exploratory resource search:** For each fixed shop policy, the grid reuses the validation roster and starting ages. Paired duration draws quantify sensitivity to job times conditional on this roster, not transfer to another fleet. Selecting and reporting on this roster can overfit it. Zero observed failures does not establish zero future risk.

## Snapshot checkpoints

MAE and RMSE below are in cycles across 132 validation inspections. Brier score is at the 30-cycle horizon (lower is better). Metrics are not used to retune models; the UI should keep all six available.

| Forecast | MAE | RMSE | Signed bias | Brier |
| --- | ---: | ---: | ---: | ---: |
| Age only | 48.22 | 60.69 | +9.87 | 0.0992 |
| Ridge | 31.31 | 43.29 | +0.84 | 0.0348 |
| Reference forest | 29.87 | 42.89 | −3.83 | 0.0269 |
| Tuned forest | 29.62 | 42.72 | −3.47 | 0.0259 |
| Boosted trees | 30.97 | 44.26 | −4.99 | 0.0321 |
| Matched-depth neural net | 31.32 | 43.84 | −4.31 | 0.0283 |
| Constant calibration prevalence | — | — | — | 0.1240 |

The replay snapshot has 57 policy/model combinations (nine forecast policies × six forecasters plus three no-forecast references), 570 paired runs, and ten separate hindsight bounds. The exploratory sweep uses only the reference forest: 776 configurations, 7,760 paired runs, and 100 within-policy frontier rows. See the [exploratory report](maintenance-sweep-results.md) for the applied example filter and observed changes.
