# Settings

The shipped [scenario](../settings.toml) is an example, not a set of observed maintenance parameters. Click shares one validated settings object. Use `engine-maintenance --settings PATH COMMAND` or set `CMAPSS_SETTINGS`. Without either, Click walks from the working directory upward and reads the nearest `settings.toml`; it does not merge files. Relative `data_dir` and explicitly configured output paths are relative to **that file**, not the working directory. Absolute paths and `~` are supported. If no settings file exists, the CLI uses defaults with `data_dir = ".cmapss-data"` relative to the working directory. The repository ships only the root `settings.toml`; `.cmapss-data/` has no settings file of its own.

## Top-level keys

These keys are optional. Defaults are from [`Settings`](../src/engine_maintenance/settings.py).

| Key | Built-in default | Meaning |
| --- | --- | --- |
| `data_dir` | `"."` (with a settings file; see fallback above) | Archive, prepared data, trained model files, and reports; repository settings use `".cmapss-data"`. |
| `source_url` | `https://zenodo.org/records/15346912/files/CMAPSSData.zip?download=1` | HTTP(S) source used only when the archive is missing. |
| `expected_sha256` | `74bef434a34db25c7bf72e668ea4cd52afe5f2cf8e44367c55a82bfd91a5a34f` | 64 hex digits; verifies both cached and newly downloaded archives. A mirror of the same bytes should use the same checksum. |
| `seed` | `15774` | Nonnegative integer; affects split assignment, inspection draws, model/CV randomness, and the default replay-duration seed. Also used for plot jitter and sample previews. |
| `inspection_min`, `inspection_max` | `40`, `215` | Inclusive positive integer ages in cycles, used for development visits and fit-only CV visits. Must be ordered. |
| `risk_horizon` | `30` | Positive integer; event means RUL at most this many cycles. CLI horizon overrides in `age-baseline` and `calibrate-risk` are scoped to that invocation. |
| `sensor_window` | `2` | Nonnegative integer; zero keeps only current readings. Diagnostic window search and the two fixed training recipes can explore other values; tuned forest, boosted trees and neural runs require `2` today. |

Integer inspection, sensor-window, and horizon fields are below `2^63`. Unknown keys and wrong value types are errors rather than silently ignored overrides.

## `[maintenance]`

Required by `simulate-maintenance` and `sweep-maintenance`. `Required` means it must be present **when this table is supplied**. Definitions are in [`maintenance_settings.py`](../src/engine_maintenance/maintenance_settings.py).

| Key | Requirement / fallback | Shipped | Meaning |
| --- | --- | --- | --- |
| `cycles` | Required | `100` | Replay length in cycles; endpoint handles events, not new starts. |
| `review_interval` | Required | `5` | Batch starts at cycle 0 and every `X` cycles; also the base duration for batch preventive and grounded work. It does not set a rolling review interval. |
| `slots` | Required | `10` | Total number of bays. |
| `regular_percent` | Required | `70` | Integer 0–100; reserved policies use `floor(slots × regular_percent / 100)` regular bays; shared policies use all bays. |
| `min_duration`, `max_duration` | Required | `3`, `7` | Inclusive uniform base duration range; positive integers in order. |
| `failure_overhead` | Required | `5` | Nonnegative extra cycles for any corrective job, before padding. |
| `weekend_days` | `0` | `2` | Integer 0–7; adds `ceil(base_with_overhead × weekend_days / 7)` cycles, not a date/calendar model. |
| `regular_risk` | `0.0` | `0.10` | Minimum probability for ordinary preventive starts in threshold-based policies (inclusive). Optimized dispatch ignores it. |
| `urgent_risk` | Required | `0.50` | Inclusive grounding threshold, used only by high-risk reservation scenarios. Always satisfy `0 ≤ regular_risk ≤ urgent_risk ≤ 1`, even if one field is unused. |
| `preventive_budget_per_dispatch` | Unlimited if omitted | `60.0` | Nonnegative finite cap on estimated service spending for ordinary preventive optimized starts in a single dispatch. Does not block grounded/failed jobs. |
| `risk_horizon` | Top-level `risk_horizon` | `30` | Must have matching saved calibration JSON and validation risks Parquet. |
| `seed` | Top-level `seed` | `15774` | Nonnegative integer for base duration draws and a separate dispatch-lottery stream; does not refit any forecast. |
| `replications` | `1` | `10` | Positive integer count of paired duration draws on the same roster. |
| `output_dir` | `data_dir` | `".cmapss-data/maintenance-example"` | Location of ordinary replay reports. Exact filenames are reused on reruns. |

All clock and bay counts above are whole numbers. Supply boolean, numeric, and string values in their appropriate TOML types (e.g., `slots = 10`, not `"10"`).

## `[maintenance.costs]`

All rates are finite, nonnegative, and in illustrative cost units; not currency quotes. The first four keys are required. `setup` defaults to zero.

| Key | Shipped | Charged per | Affects current optimized dispatch? |
| --- | ---: | --- | --- |
| `service` (`A`) | 1.00 | Occupied bay-cycle | Yes; changes preventive and corrective estimates and what fits the spending cap. |
| `downtime` (`B`) | 2.00 | Down aircraft-cycle: waiting failed/grounded or in service | No; scored only. |
| `failure` (`C`) | 10.00 | Observed failure (including an event at endpoint) | Yes; changes the value of avoiding a failure. |
| `idle` (`D`) | 0.25 | Unoccupied regular or reserved bay-cycle | No; scored only. |
| `setup` | 0.00 | Job start (any reason) | No; scored only. |

## `[maintenance.search]`

Required only by `sweep-maintenance`. Arrays must be nonempty, and are sorted and deduplicated. Search ignores inapplicable knobs, excludes threshold pairs with `regular_risk > urgent_risk`, and skips candidate reserved splits emptying either pool. Percentages yielding the same effective split are tested once. The current configuration is included even if outside the grid.

| Key | Shipped | Meaning |
| --- | --- | --- |
| `bays` | `[5, 7, 10, 12, 15]` | Positive integer total bay counts. |
| `regular_percents` | `[60, 70, 80, 90]` | Integer percentage candidates, 0–100. |
| `regular_risks` | `[0.10, 0.25, 0.40, 0.55]` | Ordinary preventive thresholds in [0, 1]. |
| `urgent_risks` | `[0.50, 0.65, 0.80, 0.95]` | Grounding thresholds in [0, 1]. |
| `output_dir` | `".cmapss-data/maintenance-sweep"` | Optional; default is `maintenance-sweep/` underneath `data_dir`. |

## What to rerun when a setting changes

- **New archive or top-level seed:** prepare again, then rebuild the cohort, fit/selection, scoring, calibration, and maintenance outputs. Use a fresh output directory to avoid mixing runs.
- **Inspection age bounds:** prepared cycles and splits are unchanged. Rebuild the cohort and age scores; rerun fit-only selection if you intend the new inspection distribution to define selection. Fixed model recipes can be reused if you explicitly freeze them. Rescore/recalibrate/replay for the new cohort.
- **Sensor window or fitted model:** rebuild compatible models and rescore/recalibrate before replay. The canonical tuned recipes are hard-coded to two cycles; editing only TOML is not a supported alternate full pipeline.
- **Risk horizon:** recalibrate at the new horizon and replay; no RUL training needed. Update the age-only empirical files separately if you want them to use the same horizon.
- **Shop-floor settings, clock, durations, or seed for maintenance:** replay with the new assumptions. None changes the frozen RUL models. Changing the risk horizon additionally requires the matching calibration files.
- **Prices:** `simulate-maintenance` still runs a replay and recomputes the hindsight bound. A web consumer may reprice stored count totals for threshold-based or reference dispatch. For optimized dispatch, service/failure rates and the preventive spending cap can change starts; downtime, idle, and setup rates alone do not. See [UI handoff](ui-handoff.md).
