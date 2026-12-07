import type { HelpRegistry } from "../types";

/** Data-science tabs: data, forecast models, forecast explorer, CLI snapshot, caveats. */
export const SCIENCE_TOPICS: HelpRegistry = {
  // ── Data ──────────────────────────────────────────────────────────────────
  "data.page": {
    title: "Data tab",
    area: "Data",
    tab: "data",
    reading: ["saxena2008", "nasa-pcoe", "ramasso2014"],
    summary:
      "The raw material behind every other tab: NASA C-MAPSS run-to-failure histories, how whole engines were split into fit, calibration and validation partitions, the one saved inspection per engine where the replay starts, the age-only baseline, and the sensor histories of the 132 replay engines.",
    source: [
      "`tables/subset_inventory.json`, `engine_splits.json`, `inspection_draws.json` and `age_baseline_curve.json`, copied by `export-web` from the `prepare-data`, `build-cohort` and `age-baseline` outputs.",
      "Sensor histories: `histories.f32` (validation engines only), written by `export-web`.",
    ],
    read: [
      "Read top to bottom in pipeline order: inventory → engine split → inspection draws → age baseline → per-engine sensors.",
      "Partition colours are fixed across the tab: grey = fit, amber = calibration, blue = validation.",
    ],
    caveats: [
      "C-MAPSS is **simulated** turbofan degradation, not operational maintenance records. No real-aircraft data are used.",
      "The 707 official test trajectories are truncated and are not used for selection, calibration, validation, replay or sweep.",
    ],
    related: ["data.split-flow", "data.inspection-draws", "data.age-baseline", "concept.replay"],
  },
  "data.training-set": {
    title: "Training engines, cycles and subsets",
    area: "Data",
    tab: "data",
    reading: ["saxena2008", "nasa-pcoe", "heimes2008"],
    summary:
      "709 complete run-to-failure trajectories (160,359 cycle observations) across the four C-MAPSS subsets FD001–FD004. Every partition on this page is carved out of these engines.",
    source: ["`tables/subset_inventory.json` (from `prepare-data --summary`)."],
    method: [
      "`prepare-data` sorts and validates each history, then labels every cycle with `rul = last_cycle − cycle`. Labels are **not capped** (some engines run for over 500 cycles).",
      "An engine is identified by `(subset, engine_id)`: IDs repeat across subsets and between train and test.",
    ],
    read: [
      "Subsets differ in **operating conditions** (1 for FD001/FD003, 6 for FD002/FD004) and **fault modes** (HPC only, or HPC + fan). They are not aircraft types or complexity levels.",
      "FD002 and FD004 hold about 2.5× more engines than FD001 and FD003, so they dominate pooled metrics.",
    ],
    caveats: ["Simulated data. The 707 test trajectories are not counted here and are never used downstream."],
    related: ["data.inventory", "data.split-flow"],
  },
  "data.fit-engines": {
    title: "Fit partition",
    area: "Data",
    tab: "data",
    reading: ["sklearn-cv", "cawley2010"],
    summary:
      "425 engines (FD001 60, FD002 156, FD003 60, FD004 149) used for everything that learns: sensor normalization, cross-validation, hyperparameter choice, final model fits and the age baseline.",
    source: ["`tables/engine_splits.json` (partition = `fit`)."],
    method: [
      "Three deterministic whole-engine CV folds per subset, each held-out engine with one seeded inspection in cycles 40–215: **387** CV inspections in total (57 / 134 / 57 / 139).",
      "Training rows are every third cycle plus the failure endpoint, weighted so each engine contributes equally (inverse per-engine row count, normalized to mean 1).",
    ],
    read: ["Nothing outside this partition influences a fitted model or its hyperparameters."],
    caveats: [
      "CV scores that were used to pick a window or hyperparameters are optimistic. Judge generalization on validation, not on the CV numbers.",
    ],
    related: ["models.tuning", "models.window", "concept.overfitting"],
  },
  "data.calibration-cohort": {
    title: "Calibration inspections",
    area: "Data",
    tab: "data",
    reading: ["niculescu2005", "sklearn-calibration"],
    summary:
      "142 engines were assigned to calibration; **129** were still operating at their drawn inspection age. These 129 inspections, with **15** events (actual RUL ≤ 30), are the only data used to turn point forecasts into probabilities.",
    source: ["`tables/inspection_draws.json` (from `build-cohort`): `partition = calibration`, `in_cohort = true`."],
    method: [
      "One logistic curve per forecaster is fitted on these rows; no RUL model is trained or tuned on them.",
      "13 calibration draws fell at or after failure and were dropped, not redrawn.",
    ],
    read: ["The tile shows kept inspections / assigned engines."],
    caveats: [
      "15 events is a small sample. Subsets are pooled for calibration because per-subset event counts are too sparse for stable separate curves.",
    ],
    related: ["models.calibration", "concept.risk"],
  },
  "data.validation-cohort": {
    title: "Validation inspections = replay fleet",
    area: "Data",
    tab: "data",
    reading: ["cawley2010"],
    summary:
      "142 engines were assigned to validation; **132** were operating at their drawn inspection (FD001 17, FD002 49, FD003 19, FD004 47; 19 events at 30 cycles). They provide every scorecard and are the starting fleet of the maintenance replay.",
    source: ["`tables/inspection_draws.json` (`partition = validation`, `in_cohort = true`); the same engines and ages are in `replay.json`."],
    method: [
      "Frozen models score these inspections once; metrics are reported, never used to retune.",
      "The replay starts each engine at its inspection age and advances it through its own later readings.",
    ],
    read: ["The tile shows kept inspections / assigned engines. 10 validation draws were dropped."],
    caveats: [
      "There is no second independent fleet: the resource sweep reuses this roster for both searching and reporting, so its best results are optimistic.",
      "Per-subset validation metrics rest on 4–6 events each.",
    ],
    related: ["concept.replay", "concept.overfitting", "models.scorecard"],
  },
  "data.split-flow": {
    title: "Engine split and inspection cohort",
    area: "Data",
    tab: "data",
    reading: ["sklearn-cv"],
    summary:
      "How the 709 training engines flow into the three partitions and then into the saved inspection cohort. Band width is proportional to the number of engines.",
    source: ["`tables/engine_splits.json` and `tables/inspection_draws.json`, counted in the browser."],
    method: [
      "Within each subset, `round(20% × N)` engines each go to calibration and validation by a seeded permutation (seed 15774); the rest are fit. Whole engines are split, never cycles.",
      "Each calibration/validation engine gets one uniform inspection age in 40–215. Draws at or after failure are dropped.",
    ],
    read: [
      "Grey right-hand node = excluded draws (13 calibration + 10 validation = 23 of 284).",
      "Hover a band for its engine count.",
    ],
    caveats: ["The seed is for reproducibility; it was not chosen for performance."],
    related: ["data.split-bars", "data.inspection-draws"],
  },
  "data.split-bars": {
    title: "Engines per subset and partition",
    area: "Data",
    tab: "data",
    summary:
      "Stacked engine counts per subset (fit / calibration / validation) and, below, the inspections that survived the draw in each subset.",
    source: ["`tables/engine_splits.json`, `tables/inspection_draws.json`."],
    method: ["Counts only; the split is 20% / 20% / remainder within every subset, so each subset is represented in every partition."],
    read: [
      "Engines: FD001 60/20/20, FD002 156/52/52, FD003 60/20/20, FD004 149/50/50 (fit/calibration/validation).",
      "Table: kept calibration and validation inspections and excluded draws per subset. FD002 loses the most draws (10) to failures before the inspection age.",
    ],
    caveats: [
      "FD001 and FD003 have only 17 and 19 validation inspections. Per-subset metrics there swing with a single engine.",
    ],
    related: ["data.split-flow"],
  },
  "data.inventory": {
    title: "Subset inventory",
    area: "Data",
    tab: "data",
    reading: ["saxena2008", "ramasso2014"],
    summary: "One row per C-MAPSS subset: operating conditions, fault modes, and engine and cycle counts in the training and official test files.",
    source: ["`tables/subset_inventory.json` (from `prepare-data`)."],
    method: [
      "**Mean lifetime** is computed in the browser as train cycles / train engines. Each training engine has one row per cycle from 1 to failure, so this is the mean cycles to failure.",
    ],
    read: [
      "FD003 and FD004 engines live longer on average (about 247 and 246 cycles) than FD001 and FD002 (about 206 and 207).",
      "Click a column header to sort.",
    ],
    caveats: [
      "Test columns are listed for completeness only. `prepare-data` stores the test inputs without labels and no step downstream uses them.",
    ],
    related: ["data.training-set"],
  },
  "data.inspection-draws": {
    title: "Inspection ages",
    area: "Data",
    tab: "data",
    reading: ["lei2018"],
    summary:
      "Each calibration and validation engine received one seeded, uniform inspection age in cycles 40–215 (inclusive). That age is where its forecasts are scored and where the replay starts.",
    source: ["`tables/inspection_draws.json` (from `build-cohort`): 284 planned visits with `inspection_cycle` and `in_cohort`."],
    method: [
      "Draws at or after the engine's failure are dropped rather than redrawn, so the replay starts only from aircraft that are still operating.",
      "The actual RUL at the visit (`cycles_to_failure − inspection_cycle`) is the label for scoring.",
    ],
    read: ["The three charts below show lifetimes, each draw against its engine's lifetime, and the age histogram."],
    caveats: [
      "This models an illustrative mix of service ages, not an observed arrival distribution.",
      "Dropping late draws on short-lived engines means older inspections come mostly from longer-lived engines.",
    ],
    related: ["data.draw-scatter", "data.draw-histogram", "concept.replay"],
  },
  "data.lifetime-box": {
    title: "Lifetime distribution",
    area: "Data",
    tab: "data",
    summary: "Cycles to failure per engine, by subset and partition. It checks that the random split produced partitions with similar lifetimes.",
    source: ["`tables/engine_splits.json` (`cycles_to_failure` = last observed cycle)."],
    method: ["Five-number summary computed in the browser (linear-interpolated quartiles)."],
    read: [
      "Box = interquartile range, line = median, whiskers = **min to max** (not 1.5 × IQR; no outlier points).",
      "Lifetimes range from 128 to 543 cycles. FD003/FD004 have longer upper tails.",
      "Similar boxes across partitions are expected from a random engine split.",
    ],
    caveats: ["With 20 engines per calibration/validation box in FD001 and FD003, differences between boxes are mostly chance."],
    related: ["data.split-flow"],
  },
  "data.draw-scatter": {
    title: "Inspection draw vs. failure",
    area: "Data",
    tab: "data",
    summary: "Each point is one planned inspection: drawn inspection cycle (x) against the engine's lifetime (y).",
    source: ["`tables/inspection_draws.json`."],
    read: [
      "Dashed line: inspection = failure. Red diamonds on or below it were drawn at or after failure and excluded (23 of 284).",
      "For a kept point, its height above the line is the actual RUL at inspection, which is the label the models are scored against.",
      "Amber = calibration, blue = validation. Hover for engine, ages and RUL.",
    ],
    caveats: ["Lifetimes are hindsight. At the inspection only the history up to that cycle exists."],
    related: ["data.inspection-draws", "data.draw-histogram"],
  },
  "data.draw-histogram": {
    title: "Inspection-age histogram",
    area: "Data",
    tab: "data",
    summary: "How the 284 drawn inspection ages are spread, in 10-cycle bins, split into kept calibration, kept validation and excluded draws.",
    source: ["`tables/inspection_draws.json`, binned in the browser."],
    read: [
      "Bar height (all three stacks) should look roughly flat, since ages are drawn uniformly. With 284 draws, bins vary by chance.",
      "Red excluded draws cluster at high ages, where short-lived engines have already failed.",
      "The last bin (210–215) is only 6 cycles wide, so it holds fewer draws.",
    ],
    caveats: ["The uniform 40–215 range is an illustrative design choice, not a model of real shop arrivals."],
    related: ["data.inspection-draws"],
  },
  "data.age-baseline": {
    title: "Age-only baseline",
    area: "Data",
    tab: "data",
    reading: ["lei2018"],
    summary:
      "The simplest forecaster: predicted RUL at age *c* = the mean remaining life of the same-subset fit engines still running at cycle *c*. It uses no sensors and is the floor the sensor models must beat.",
    source: ["`tables/age_baseline_curve.json` (from `age-baseline`): `average_useful_cycles`, `age_rul_std`, `age_rul_n` per (subset, cycle)."],
    method: [
      "Uncapped mean of `lifetime − c` over surviving fit engines. At ages no fit engine reaches, aligned scoring uses a **zero-RUL** forecast (support 0, empirical probability missing) instead of dropping the row.",
      "Like every model, its probability (`age_risk`) comes from a logistic calibration fit on the 129 calibration inspections.",
    ],
    read: [
      "Validation MAE 48.22 cycles vs 29.6–31.3 for the sensor models; bias +9.87 (it over-predicts remaining life on average).",
    ],
    caveats: [
      "The empirical `age_failure_prob` in this table is **not** the logistic `age_risk` used for dispatch.",
      "No validation inspection needed the zero fallback. In the replay, two FD001 engines outlive every FD001 fit engine at age 313, after the 100-cycle replay window.",
    ],
    related: ["data.age-curve", "data.age-support", "models.model.age_rul"],
  },
  "data.age-curve": {
    title: "Average useful cycles remaining by age",
    area: "Data",
    tab: "data",
    summary: "The age-only lookup curve for each subset: mean remaining cycles among fit engines that survived to each age.",
    source: ["`tables/age_baseline_curve.json`."],
    read: [
      "Early on each curve falls about one cycle per cycle of age. Later it flattens and can even rise (FD003 after about age 250) because only long-lived engines are left: a survivor effect.",
      "The subset buttons choose which curve is highlighted and gets the shaded ±1 standard deviation band.",
      "Hover to compare all four subsets at one age, with support *n*.",
    ],
    caveats: [
      "The band is the spread of remaining life across surviving engines, not the uncertainty of one engine's forecast.",
      "Tails rest on very few engines and are noisy. Standard deviation is missing when fewer than two engines support an age.",
    ],
    related: ["data.age-support", "data.age-baseline"],
  },
  "data.age-support": {
    title: "Support (survivors)",
    area: "Data",
    tab: "data",
    summary: "How many fit engines of each subset are still running at each age. This is the sample behind each point of the age-only curve.",
    source: ["`tables/age_baseline_curve.json` (`age_rul_n`)."],
    read: [
      "Starts at the subset's fit count (60 / 156 / 60 / 149), stays flat until the shortest fit lifetime, then steps down as engines fail.",
      "Each line ends at the last fitted lifetime: cycle 312 (FD001), 377 (FD002), 524 (FD003), 542 (FD004).",
    ],
    caveats: [
      "Beyond the end of a line there is no support and the aligned age-only forecast is 0 cycles.",
      "Where only a handful of engines remain, the age-only forecast rests on one or two lifetimes.",
    ],
    related: ["data.age-curve"],
  },
  "data.engine-explorer": {
    title: "Sensor history explorer",
    area: "Data",
    tab: "data",
    reading: ["saxena2008", "ramasso2014"],
    summary:
      "The full sensor trajectory of one replay (validation) engine, one small chart per selected sensor, with the inspection and failure ages marked.",
    source: [
      "`histories.f32` from `export-web`: cycle, 3 settings, 21 raw sensors and 21 regime-normalized sensors for all 132 validation engines (29,746 rows, about 5 MB, loaded on first view).",
    ],
    read: [
      "Solid black line = saved inspection, where the replay starts. Dashed red = failure (hindsight). Grey span = readings after the inspection.",
      "In the replay those later readings arrive one cycle at a time: a forecast at elapsed cycle *t* sees only readings up to that cycle.",
      "Panels have their own y-scales; compare shapes, not levels.",
    ],
    caveats: [
      "Showing the whole trajectory is hindsight, useful for understanding, never information available to a dispatch at the inspection time.",
      "If an engine is serviced in a replay, these later readings no longer apply to it: one job returns it protected.",
    ],
    related: ["data.engine-picker", "data.normalization", "data.sensors", "forecasts.rul-trajectory"],
  },
  "data.engine-picker": {
    title: "Replay engine picker",
    area: "Data",
    tab: "data",
    summary: "Chooses one of the 132 replay engines. The choice is shared by the Data and Forecast explorer tabs and by clicks on the fleet heatmap.",
    source: ["`replay.json` (engine order, inspection age `start_age`, cycles to failure after inspection `failure_at`)."],
    read: [
      "**Replay order** is the CLI's engine order (sorted by subset, then engine id).",
      "**Failure soonest** sorts by actual remaining life at inspection, which is hindsight and only a browsing aid.",
      "Each option reads `subset #id · age A · fails +N`: inspected at age A, fails N cycles later. N > 100 means the engine survives the 100-cycle replay untreated.",
      "◀ ▶ step through the filtered, sorted list.",
    ],
    caveats: ["The `fails +N` value is known only in hindsight. Dispatch never sees it."],
    related: ["data.engine-explorer", "forecasts.page"],
  },
  "data.normalization": {
    title: "Normalized vs. raw readings",
    area: "Data",
    tab: "data",
    reading: ["ramasso2014"],
    summary: "Switch between raw sensor values and the regime-normalized values the models actually use.",
    source: ["`histories.f32`: raw columns and `*_norm` columns, normalized with the reference forest's saved fit-only statistics."],
    method: [
      "Within each `(subset, rounded setting_1)` operating regime: (reading − fit mean) / fit population standard deviation, computed on fit engines only.",
      "Scales ≤ 1e-8 (constant sensors) give a zero signal. Unknown regimes are rejected.",
    ],
    read: [
      "Raw FD002/FD004 readings jump between six flight conditions, which hides degradation. Normalized readings show the slow drift toward failure.",
      "A flat line at 0 means the sensor is constant within that regime and carries no information.",
    ],
    caveats: [
      "Models also see the 2-cycle trailing mean of each normalized sensor (window selected by CV), plus age and the three raw settings.",
      "The fit-only audit flags unusual readings (1.5-IQR fences per sensor and regime) but deletes nothing.",
    ],
    related: ["models.features", "data.sensors"],
  },
  "data.sensors": {
    title: "Sensor channels",
    area: "Data",
    tab: "data",
    reading: ["saxena2008", "nasa-pcoe"],
    summary:
      "Toggle which of the 21 C-MAPSS sensor channels are plotted. Hover a chip for its physical meaning (names from Saxena et al., 2008), e.g. s11 = Ps30 HPC static pressure.",
    source: ["`histories.f32`; sensor names are a fixed lookup in the app."],
    read: [
      "The default ten (s02, s03, s04, s07, s11, s12, s15, s17, s20, s21) are a display choice: channels that trend visibly toward failure in many engines. **reset** restores them.",
      "Every sensor model uses all 21 channels. The forests rely most on the 2-cycle means of s11 and s04 (see feature importances).",
    ],
    caveats: ["The sensors are outputs of a simulation model, not instrumented aircraft."],
    related: ["models.importances", "data.normalization"],
  },

  // ── Forecast models ───────────────────────────────────────────────────────
  "models.page": {
    title: "Forecast models tab",
    area: "Forecast models",
    tab: "models",
    reading: ["lei2018", "esl"],
    summary:
      "Six frozen forecasters predict remaining useful life (point RUL, cycles). Each is then calibrated into a probability of failure within 30 cycles. This tab shows how they were selected, how accurate they are on validation and how the calibration works.",
    source: [
      "Scorecards: `validation_model_comparison.json` (`score-inspections`) and `validation_risk_metrics.json` / `validation_risk_reliability.json` / `risk_calibration.json` (`calibrate-risk --horizon 30`).",
      "Selection: `sensor_window*_metrics*.json` (`evaluate-window`) and the `*_cv_metrics` / `*_cv_folds` / `*_training_loss` tables from the `train-*` commands. Parameters and importances: `models.json` (`export-web`).",
    ],
    read: [
      "`*_rul` = point forecast in cycles, scored by MAE, RMSE and signed bias. `*_risk` = calibrated probability, scored by Brier. Dispatch uses only `*_risk`.",
      "Each model keeps the same colour in every tab.",
    ],
    caveats: [
      "Validation metrics were not used to retune any model. Small differences need not indicate robust model superiority.",
    ],
    related: ["models.scorecard", "models.calibration", "concept.risk"],
  },
  "models.model.age_rul": {
    title: "Age only",
    area: "Forecast models",
    tab: "models",
    reading: ["lei2018"],
    summary: "Predicted RUL from engine age alone: the mean remaining life of surviving same-subset fit engines. No sensors, no parameters.",
    method: ["Lookup in the age-baseline curve; zero RUL at unsupported ages. Calibrated like every other model."],
    read: [
      "Validation: MAE 48.22, RMSE 60.69, bias +9.87 cycles, Brier 0.0992.",
      "Its calibration curve is shallow: 10% risk at predicted RUL ≈ 102, 50% at ≈ 36, and never above about 77% even at RUL 0. Under a 10% threshold it flags many engines early.",
    ],
    caveats: [
      "Not the same as the **All oldest** benchmark: calibration and thresholds change which engines are admitted and in what order.",
    ],
    related: ["data.age-baseline", "concept.references"],
  },
  "models.model.ridge_rul": {
    title: "Ridge regression",
    area: "Forecast models",
    tab: "models",
    reading: ["hoerl1970", "sklearn-linear"],
    summary: "A fixed, regularized linear model on the 46 window-2 features. It is the linear comparison for the tree and neural models.",
    method: [
      "`StandardScaler` fit on sampled fit rows, L2 penalty `alpha = 10` (not tuned), engine-weighted fit, negative predictions clipped to 0. One model per subset.",
    ],
    read: [
      "Validation: MAE 31.31, RMSE 43.29, bias +0.84 cycles (nearly unbiased), Brier 0.0348.",
      "4 of the 132 validation forecasts are clipped to 0 cycles.",
    ],
    caveats: ["Linear in the features, so it cannot capture the accelerating wear near failure as flexibly as trees."],
    related: ["models.importances", "models.params"],
  },
  "models.model.reference_forest_rul": {
    title: "Reference forest",
    area: "Forecast models",
    tab: "models",
    reading: ["breiman2001", "sklearn-ensemble"],
    summary:
      "A fixed scikit-learn random forest. It selected the sensor window, is the matched reference in the tree-depth grid, and is the **only** model used in the resource sweep.",
    method: [
      "48 trees, max depth 12, at least 8 sampled rows per leaf, feature fraction 0.65, bootstrap sample fraction 0.8. These were not optimized.",
    ],
    read: ["Validation: MAE 29.87, RMSE 42.89, bias −3.83 cycles (slightly conservative), Brier 0.0269."],
    caveats: ["Sweep results depend on this forecaster; they say nothing about the other five."],
    related: ["models.window", "models.tuned-forest-grid", "snapshot.sweep"],
  },
  "models.model.tuned_forest_rul": {
    title: "Tuned forest",
    area: "Forecast models",
    tab: "models",
    reading: ["breiman2001", "sklearn-ensemble", "cawley2010"],
    summary: "The reference forest recipe with depth and minimum leaf size chosen per subset by grouped CV.",
    method: [
      "Grid: depth {6, 12, 18, unbounded} × min leaf rows {1, 3, 8, 24}; 48 trees and the same fractions. Winners FD001–FD004: **(12, 3), (12, 8), (12, 3), (6, 3)**.",
    ],
    read: [
      "Validation: MAE 29.62, RMSE 42.72, bias −3.47 cycles, Brier 0.0259, the lowest on all three, but within 0.25 cycles MAE of the reference forest.",
    ],
    caveats: ["CV selected these winners; use separate validation to check generalization. Depth 6 for FD004 is on the grid edge, not an estimated optimum."],
    related: ["models.tuned-forest-grid"],
  },
  "models.model.boosted_rul": {
    title: "Boosted trees",
    area: "Forecast models",
    tab: "models",
    reading: ["friedman2001", "sklearn-ensemble"],
    summary: "Histogram gradient boosting with squared-error loss, leaf controls chosen per subset by grouped CV.",
    method: [
      "Grid: max leaf nodes {7, 15, 31} × min leaf rows {3, 8, 20}. Fixed 100 iterations, learning rate 0.06, no depth cap or early stopping; negative RUL clipped to 0. Winners: **(31, 3), (15, 20), (15, 20), (7, 20)**.",
    ],
    read: ["Validation: MAE 30.97, RMSE 44.26, bias −4.99 cycles (the most conservative), Brier 0.0321."],
    caveats: ["The learning rate and iteration count were not tuned. No feature importances are exported."],
    related: ["models.boosted-grid"],
  },
  "models.model.neural_rul": {
    title: "Neural net (matched depth)",
    area: "Forecast models",
    tab: "models",
    reading: ["kingma2014", "sklearn-mlp"],
    summary: "Small ReLU/Adam multilayer perceptrons. The matched-depth artifact is the canonical neural forecast used in scoring and replay.",
    method: [
      "Candidates (12,), (24,), (48,) and parameter-matched two-layer nets (10, 9), (20, 10), (38, 13). Winners: **(48,), (10, 9), (12,), (20, 10)**.",
      "Standardized inputs and target, engine weights, up to 500 epochs; final refits stopped after 74, 68, 133 and 85 epochs.",
    ],
    read: ["Validation: MAE 31.32, RMSE 43.84, bias −4.31 cycles, Brier 0.0283. 2 of 132 validation forecasts are clipped to 0."],
    caveats: ["The width-only run is kept for comparison, not exposed as a seventh forecaster. No feature importances are exported."],
    related: ["models.neural-candidates", "models.neural-loss"],
  },
  "models.validation": {
    title: "Validation protocol",
    area: "Forecast models",
    tab: "models",
    reading: ["cawley2010", "smith2006"],
    summary:
      "All six frozen forecasts are scored once on the same 132 validation inspections (19 events at 30 cycles). Nothing here fed back into model choice.",
    source: ["`validation_model_comparison.json` (`score-inspections`) and `validation_risk_metrics.json` (`calibrate-risk`)."],
    method: [
      "Every model was tuned on fit-engine CV, refit on all fit engines of the subset, and frozen before validation. There is no validation-selected subset hybrid.",
      "The **All** row is pooled over the 132 individual inspections, never an average of subset rows.",
    ],
    caveats: [
      "132 inspections and 19 events are a small test. Small differences need not indicate robust model superiority.",
      "RUL errors include any zero-RUL fallback forecasts.",
    ],
    related: ["models.scorecard", "models.subset-heatmap", "data.validation-cohort"],
  },
  "models.scorecard": {
    title: "Pooled validation scorecard",
    area: "Forecast models",
    tab: "models",
    reading: ["brier1950", "smith2006"],
    summary: "Four bar charts comparing the six forecasters on the 132 validation inspections: three point-RUL errors and the Brier score of the calibrated probability.",
    source: ["`All` rows of `validation_model_comparison.json` and `validation_risk_metrics.json`."],
    method: [
      "MAE = mean |predicted − actual RUL|. RMSE = √mean(error²), which punishes large misses. Bias = mean(predicted − actual).",
      "Brier = mean (p − y)², with y = 1 when actual RUL ≤ 30. Dashed line: Brier 0.1240 of always predicting the calibration event rate (15/129 ≈ 11.6%).",
    ],
    read: [
      "Lower MAE, RMSE and Brier are better. Negative bias = forecasts expect failure sooner than it happens (conservative).",
      "Tuned and reference forests lead on every metric. Ridge, boosted and neural are within about 1.7 cycles MAE. Age-only is far behind.",
    ],
    caveats: ["Small differences need not indicate robust model superiority. Metrics were not used to retune models."],
    related: ["models.metrics", "models.brier", "models.subset-heatmap"],
  },
  "models.metrics": {
    title: "Accuracy metrics",
    area: "Forecast models",
    tab: "models",
    reading: ["brier1950", "brier-wiki", "heimes2008"],
    summary: "Which metric the heatmap shows. Three score the point forecast (`*_rul`); Brier scores the probability (`*_risk`).",
    method: [
      "**MAE** (cycles): average absolute miss. The metric used for every CV selection in this project.",
      "**RMSE** (cycles): like MAE but squares errors, so a few very long-lived engines with large misses weigh heavily.",
      "**Bias** (cycles): mean of predicted − actual. Positive = optimistic about remaining life, negative = conservative.",
      "**Brier**: mean squared error of the 30-cycle probability against the 0/1 event. 0 is perfect; the constant event rate scores 0.1240 pooled.",
    ],
    read: ["Labels are uncapped, so engines with 200+ cycles left inflate RMSE for every model. Errors at short RUL matter most for maintenance."],
    related: ["models.subset-heatmap", "models.scorecard"],
  },
  "models.subset-heatmap": {
    title: "Model × subset heatmap",
    area: "Forecast models",
    tab: "models",
    reading: ["smith2006"],
    summary: "The chosen metric for each forecaster in each subset and pooled. It shows where each model is strong or weak.",
    source: ["`validation_model_comparison.json` (MAE/RMSE/bias) and `validation_risk_metrics.json` (Brier)."],
    read: [
      "MAE, RMSE, Brier: light → dark blue = better → worse, scaled over all cells shown.",
      "Bias: diverging scale centred on 0. Blue = under-predicts remaining life (conservative), red = over-predicts.",
      "Column labels show *n* inspections. Hover for events (Brier).",
      "FD003 and FD004 (two fault modes) are the two hardest subsets for every model, including age-only.",
    ],
    caveats: [
      "Subset columns rest on 17–49 inspections and 4–6 events, so a single engine can change a cell noticeably.",
      "The pooled column is computed over all 132 inspections, never an average of the subset columns.",
    ],
    related: ["models.metrics"],
  },
  "models.window": {
    title: "Sensor-window selection",
    area: "Forecast models",
    tab: "models",
    reading: ["sklearn-cv", "cawley2010"],
    summary:
      "How many recent cycles of sensor history to average into each feature. The reference forest compared trailing windows of 1–40 cycles with fit-only grouped CV and fixed **2**.",
    source: ["`sensor_windows_1_to_40_metrics.json`, `sensor_window_{0,2,10}_metrics*.json` (from `evaluate-window`)."],
    method: [
      "Same three folds per subset and the same 387 held-out inspections for every window. Score = MAE pooled over individual inspections. Ties favour the shorter window.",
      "The window includes the current reading. Younger engines use whatever prefix exists. Rolling features are computed before row sampling and never include future readings.",
    ],
    caveats: [
      "Selection warning: trying multiple windows can overfit the CV draws. The best CV error is optimistic; do not use validation to choose or retune the window.",
    ],
    related: ["models.window-curve", "models.window-compare", "concept.overfitting"],
  },
  "models.window-curve": {
    title: "CV error by trailing window",
    area: "Forecast models",
    tab: "models",
    reading: ["cawley2010"],
    summary: "Grouped-CV error of the reference forest for every window from 1 to 40 cycles, pooled (thick line) and per subset.",
    source: ["`tables/sensor_windows_1_to_40_metrics.json` (`evaluate-window --window-range 1 40`)."],
    read: [
      "Pooled MAE is lowest at window 2 (32.88 over 387 inspections). Runners-up: window 9 (33.27) and 4 (33.34), so the curve is fairly flat.",
      "Dots mark each curve's own minimum. Subset minima scatter (MAE: FD001 14, FD002 2, FD003 1, FD004 9) and were **not** used.",
      "With **RMSE** selected the pooled minimum is at window 6 (48.95 vs 48.98 at 2). Selection used MAE.",
    ],
    caveats: [
      "Selection warning: trying multiple windows can overfit the CV draws. The best CV error is optimistic; do not use validation to choose or retune the window.",
    ],
    related: ["models.window", "models.window-compare"],
  },
  "models.window-compare": {
    title: "Windows 0 / 2 / 10 compared",
    area: "Forecast models",
    tab: "models",
    reading: ["cawley2010"],
    summary: "Three saved checks: current readings only (0), the selected 2-cycle window and a 10-cycle window, with CV bars per subset and a validation table run after the window was fixed.",
    source: ["`sensor_window_0_metrics_with_validation.json`, `sensor_window_2_metrics_with_validation.json`, `sensor_window_10_metrics.json`."],
    read: [
      "Pooled CV MAE: 34.04 (w0), 32.88 (w2), 33.98 (w10).",
      "Validation (pooled): window 0 MAE 30.75 / RMSE 44.28 vs window 2 MAE 29.87 / RMSE 42.89.",
      "Not uniform: window 0 has lower validation MAE on FD001 and FD003. Window 10 was not run on validation.",
    ],
    caveats: [
      "A modest, experiment-specific benefit, not proof that two cycles is universally preferable. The validation check was not used to choose the window.",
    ],
    related: ["models.window-curve"],
  },
  "models.tuning": {
    title: "Hyperparameter tuning protocol",
    area: "Forecast models",
    tab: "models",
    reading: ["sklearn-cv", "cawley2010", "esl"],
    summary: "Tuned forest, boosted trees and the neural net each chose their settings separately in every subset, using fit engines only.",
    source: ["`*_cv_metrics.json` (one row per candidate × subset, with `rank`) and `*_cv_folds.json` (per fold), from `train-tuned-forest`, `train-boosted-trees` and `train-neural-net --depth-comparison`."],
    method: [
      "Three whole-engine CV folds per subset with the same held-out inspections for every candidate.",
      "Score = MAE pooled over individual held-out inspections, not the average of fold means. Rank 1 wins; exact ties prefer the reference.",
      "The winner is refit on all fit engines of that subset and frozen.",
    ],
    caveats: [
      "CV selected these winners; use separate validation to check generalization. Δ is candidate minus reference MAE (negative favors the candidate).",
      "Grids are small and fixed. A winner on the edge is not an estimated optimum.",
    ],
    related: ["models.tuned-forest-grid", "models.boosted-grid", "models.neural-candidates", "concept.overfitting"],
  },
  "models.grid-mode": {
    title: "Δ vs reference / CV MAE",
    area: "Forecast models",
    tab: "models",
    summary: "Switch the grid cells between the difference from the reference candidate and the raw pooled CV MAE.",
    method: [
      "**Δ** = candidate pooled CV MAE − reference pooled CV MAE in the same subset (cycles). The reference cell is 0 by definition.",
    ],
    read: [
      "Δ mode: blue = better than the reference, red = worse. One symmetric colour range is shared by all four subsets of the grid.",
      "CV MAE mode: light → dark blue = lower → higher error, scaled **within each subset panel**. Compare cells within a panel, not colours across panels.",
      "★ and a black border mark the rank-1 candidate. Hover for the three fold scores.",
    ],
    caveats: ["Δ is candidate minus reference MAE (negative favors the candidate)."],
    related: ["models.tuning"],
  },
  "models.tuned-forest-grid": {
    title: "Tuned forest grid",
    area: "Forecast models",
    tab: "models",
    reading: ["breiman2001", "cawley2010"],
    summary: "Grouped 3-fold CV MAE for 16 forest settings (max depth × minimum leaf rows) in each subset. The reference forest is depth 12, leaf 8.",
    source: ["`tuned_forest_cv_metrics.json` (64 rows) and `tuned_forest_cv_folds.json` (192 rows)."],
    method: ["48 trees and fixed fractions throughout; only depth {6, 12, 18, ∞} and min leaf rows {1, 3, 8, 24} vary."],
    read: [
      "Winners: FD001 (12, 3) Δ −1.48; FD002 (12, 8) = the reference; FD003 (12, 3) Δ −0.81; FD004 (6, 3) Δ −1.81 cycles.",
      "Gains of 1–2 cycles MAE are not consistent across folds: FD001's winner is worse than the reference in fold 1 (+0.81) and better in folds 2 and 3. Hover a cell to see the folds.",
    ],
    caveats: [
      "CV selected these winners; use separate validation to check generalization.",
      "Leaf sizes count sampled cycle rows, not engines. FD004's depth 6 is on the grid edge.",
    ],
    related: ["models.grid-mode", "models.model.tuned_forest_rul", "models.tuning"],
  },
  "models.boosted-grid": {
    title: "Boosted trees grid",
    area: "Forecast models",
    tab: "models",
    reading: ["friedman2001"],
    summary: "Grouped CV MAE for 9 boosting settings (max leaf nodes × minimum leaf rows) per subset. The reference is 15 leaves, min leaf 20.",
    source: ["`boosted_trees_cv_metrics.json` (36 rows) and `boosted_trees_cv_folds.json` (108 rows)."],
    method: ["Per-tree capacity varies independently of leaf support. 100 iterations and learning rate 0.06 are fixed for every cell."],
    read: [
      "Winners: FD001 (31, 3) Δ −0.40; FD002 and FD003 keep the reference (15, 20); FD004 (7, 20) Δ −0.56 cycles.",
      "Most differences are under one cycle of MAE, so the grid barely matters here.",
    ],
    caveats: [
      "CV selected these winners; use separate validation to check generalization. FD001's 31 leaves and FD004's 7 leaves are grid edges.",
    ],
    related: ["models.grid-mode", "models.model.boosted_rul", "models.tuning"],
  },
  "models.neural-candidates": {
    title: "Neural width/depth candidates",
    area: "Forecast models",
    tab: "models",
    reading: ["sklearn-mlp", "cawley2010"],
    summary: "CV MAE difference of six network shapes from the 24-unit one-layer reference, in each subset. Pairs are matched on trainable parameters, so depth is not just a bigger model.",
    source: ["`neural_net_depth_cv_metrics.json` and `neural_net_depth_cv_folds.json` (`train-neural-net --depth-comparison`)."],
    method: [
      "Matched pairs (parameters incl. biases): (12,) 577 vs (10, 9) 579; (24,) 1,153 vs (20, 10) 1,161; (48,) 2,305 vs (38, 13) 2,307.",
    ],
    read: [
      "Bar = Δ CV MAE (cycles); left of zero beats the reference. Blue = one hidden layer, orange = two; darker = more parameters.",
      "Winners: (48,), (10, 9), (12,), (20, 10). Depth won in FD002 and FD004 only.",
    ],
    caveats: [
      "CV selected these winners; use separate validation to check generalization.",
    ],
    related: ["models.model.neural_rul", "models.neural-loss"],
  },
  "models.neural-loss": {
    title: "Neural training loss",
    area: "Forecast models",
    tab: "models",
    reading: ["kingma2014", "sklearn-mlp"],
    summary: "Training loss per epoch for each candidate network in one subset and one CV fold, or for the final refit of the winner.",
    source: ["`neural_net_depth_training_loss.json` (8,925 epoch rows)."],
    method: [
      "Adam, up to 500 epochs; training stops when the training loss fails to improve by `tol = 0.0005` for 15 epochs. No validation-based early stopping.",
    ],
    read: [
      "Log y-axis. Curves should fall and flatten; the end label is the number of epochs run (\"cap\" would mean the 500 limit was hit, which never happens here).",
      "CV traces stop by epoch 294. The final refits stop after 68–133 epochs.",
    ],
    caveats: [
      "Loss is in standardized target units on the training data: a convergence diagnostic, not a generalization metric. A lower curve does not mean a better forecaster.",
    ],
    related: ["models.neural-candidates"],
  },
  "models.features": {
    title: "Model features",
    area: "Forecast models",
    tab: "models",
    reading: ["esl"],
    summary:
      "Every sensor model sees the same 46 causal features at an inspection: age (cycle), the 3 raw operating settings, the 21 current normalized sensors and their 21 two-cycle trailing means.",
    method: [
      "Sensors are normalized within `(subset, rounded setting_1)` regimes using fit-only means and standard deviations.",
      "Training rows: every third cycle plus the failure endpoint; engine weights so long-lived engines do not dominate.",
      "One model per subset; scoring a validation engine uses its own subset's model.",
    ],
    read: ["Using the same features for all families isolates model-family effects from feature effects."],
    caveats: ["No feature selection was done. Correlated sensors share credit in every importance measure."],
    related: ["data.normalization", "models.importances", "models.window"],
  },
  "models.importances": {
    title: "Feature importances",
    area: "Forecast models",
    tab: "models",
    reading: ["strobl2007", "sklearn-permutation"],
    summary: "The 12 most influential features per subset for the reference forest, the tuned forest or ridge, as stored with each frozen model.",
    source: ["`models.json` (`export-web`): forest `feature_importances_`, ridge `coef_` after its scaler."],
    method: [
      "Forests: mean impurity decrease, non-negative, sums to 1 per model.",
      "Ridge: coefficient on the standardized feature = change in predicted RUL (cycles) per one standard deviation of that feature, others held fixed.",
    ],
    read: [
      "Forests lean on age and the 2-cycle means of s11 (HPC static pressure) and s04 (LPT outlet temperature). In FD003/FD004 s11 outranks age.",
      "Ridge: red bars raise predicted RUL, blue lower it. Age has the largest negative coefficient (about −29 to −33 cycles per SD).",
    ],
    caveats: [
      "Impurity importance favours high-cardinality features and splits credit among correlated sensors. Ridge weights trade off between correlated features. Read both loosely, not causally.",
      "Boosted trees and the neural net export no importances, and no proxy is invented.",
    ],
    related: ["models.features", "data.sensors"],
  },
  "models.params": {
    title: "Frozen hyperparameters",
    area: "Forecast models",
    tab: "models",
    summary: "The settings stored with each fitted model, per subset, read from the frozen estimators rather than from configuration.",
    source: ["`models.json` (`export-web`, read from the Joblib artifacts)."],
    read: [
      "Forests: `n_estimators`, `max_depth` (None = unbounded), `min_samples_leaf`, `max_features`, `max_samples`.",
      "Boosted: `max_leaf_nodes`, `min_samples_leaf`, `learning_rate`. Neural: `hidden_layer_sizes` and `epochs_run` of the final refit.",
      "Ridge: `alpha = 10` in every subset. Age-only has no parameters.",
    ],
    caveats: ["Tuned values were chosen per subset by CV on fit engines. Fixed values (ridge alpha, forest fractions, boosting rate) were never tuned."],
    related: ["models.tuning"],
  },
  "models.calibration": {
    title: "Calibration: point RUL → probability",
    area: "Forecast models",
    tab: "models",
    reading: ["niculescu2005", "sklearn-calibration"],
    summary:
      "A decreasing logistic curve converts each model's predicted RUL into the probability that actual RUL ≤ 30 cycles. These probabilities, not the point forecasts, drive dispatch.",
    source: ["`tables/risk_calibration.json`, `validation_risk_metrics.json`, `validation_risk_reliability.json` (`calibrate-risk --horizon 30`)."],
    method: [
      "One curve per forecaster, fit on the 129 calibration inspections (15 events), subsets pooled. `LogisticRegression(C=10, solver=\"lbfgs\")` on the standardized forecast; C is fixed, not tuned.",
      "The 30-cycle horizon is an illustrative near-term window, unrelated to the 100-cycle replay length.",
    ],
    caveats: [
      "Applying a single-inspection calibration at every replay cycle is an assumption; the probabilities are not per-cycle hazards.",
      "Lower Brier is better. All probability curves were fit on calibration only.",
    ],
    related: ["concept.risk", "models.calibration-curves", "models.reliability", "models.brier"],
  },
  "models.calibration-curves": {
    title: "Calibration curves",
    area: "Forecast models",
    tab: "models",
    reading: ["niculescu2005", "sklearn-calibration"],
    summary: "The fitted mapping from predicted RUL (x) to 30-cycle failure probability (y) for each forecaster.",
    source: ["`tables/risk_calibration.json`: `center`, `scale`, `slope`, `intercept` per model; the curve is drawn in the browser."],
    method: ["p = logistic(intercept + slope × (RUL − center) / scale), with center and scale the calibration mean and SD of that model's predicted RUL."],
    read: [
      "Dashed horizontals: the snapshot thresholds (10% preventive, 50% grounding). Vertical: RUL = 30.",
      "Sensor-model curves are steep and cross 50% near predicted RUL 28–41. Age-only is shallow and tops out near 77% at RUL 0.",
      "A steep curve means the model's RUL separates events well on calibration data.",
    ],
    caveats: ["Fit on 15 events. The tails (very high or very low probabilities) are extrapolations with little data behind them."],
    related: ["models.risk-cutoffs", "models.reliability"],
  },
  "models.risk-cutoffs": {
    title: "Same risk ≠ same RUL cutoff",
    area: "Forecast models",
    tab: "models",
    reading: ["niculescu2005"],
    summary: "The predicted RUL at which each model's calibrated probability crosses the snapshot thresholds. A shared risk threshold implies a model-specific RUL cutoff.",
    source: ["Inverted from `tables/risk_calibration.json` in the browser; thresholds from the exported scenario."],
    method: ["RUL = center + (logit(p) − intercept) × scale / slope."],
    read: [
      "At 10%: about 47–50 cycles for the forests, boosted and neural; 69.5 for ridge; 102 for age-only, so age-only admits engines much earlier.",
      "At 50%: 28.5 (boosted) to 40.9 (ridge); age-only 36.2.",
    ],
    caveats: [
      "That is why a separate point-RUL alarm policy is not included: it would duplicate a matched risk threshold in the replay.",
    ],
    related: ["models.calibration-curves", "concept.risk"],
  },
  "models.reliability": {
    title: "Reliability diagrams",
    area: "Forecast models",
    tab: "models",
    reading: ["niculescu2005", "wilson1927", "wilson-wiki"],
    summary: "For each model, the 132 validation inspections are grouped by predicted probability. Each group's mean prediction is plotted against the share that actually failed within 30 cycles.",
    source: ["`tables/validation_risk_reliability.json` (`calibrate-risk`)."],
    method: [
      "Bin edges 0, 10, 25, 50, 75, 100%; empty bins omitted; the last bin includes 1.",
      "Whiskers: 95% Wilson score interval for the observed rate in the bin.",
    ],
    read: [
      "On the dashed diagonal = well calibrated. Above = more failures than predicted, below = fewer.",
      "Marker area grows with the number of inspections. Most inspections sit in the lowest bin (e.g. 107 of 132 for the reference forest).",
      "Sharp models put most inspections in the lowest and highest bins. Age-only never predicts above about 77%, so it has no top bin.",
    ],
    caveats: [
      "Wilson intervals describe observed bin rates, not confidence in each engine's prediction.",
      "For the sensor models the three middle bins hold only 2–8 inspections each, so their intervals are very wide.",
    ],
    related: ["models.brier", "models.calibration-curves"],
  },
  "models.brier": {
    title: "Brier score table",
    area: "Forecast models",
    tab: "models",
    reading: ["brier1950", "brier-wiki"],
    summary: "Probability quality at the 30-cycle horizon on validation, pooled and per subset, with a skill score against a constant forecast.",
    source: ["`tables/validation_risk_metrics.json` (`calibrate-risk`)."],
    method: [
      "Brier = mean (p − y)². Skill = 1 − Brier / Brier of the constant calibration event rate (0.1240 pooled).",
      "`prevalence_risk` always predicts 15/129 ≈ 11.6%, the calibration event rate. Validation's observed rate is 19/132 ≈ 14.4%.",
    ],
    read: [
      "Lower Brier and higher skill are better. Pooled: tuned forest 0.0259 (≈ 79% skill), reference forest 0.0269, neural 0.0283, boosted 0.0321, ridge 0.0348, age-only 0.0992.",
      "Mean prob. vs observed rate: all models predict slightly fewer events (11–14%) than occurred (14.4%).",
      "Per-subset cells: Brier · events / inspections. Row shading compares models.",
    ],
    caveats: [
      "Lower Brier is better. All probability curves were fit on calibration only.",
      "Small differences need not indicate robust model superiority. Per-subset event counts are 4–6.",
    ],
    related: ["models.reliability", "models.scorecard"],
  },

  // ── Forecast explorer ────────────────────────────────────────────────────
  "forecasts.page": {
    title: "Forecast explorer",
    area: "Forecast explorer",
    tab: "forecasts",
    summary:
      "What each frozen model said about each replay engine at every cycle, from the sensor readings available up to that cycle. Actual remaining life appears only as hindsight, to judge the forecasts.",
    source: [
      "`rul.f32` and `risks.f64` from `export-web`: point forecasts and calibrated probabilities, shape 6 models × 303 elapsed cycles × 132 engines. They are precomputed by the frozen Python models, not run in the browser.",
      "`tables/validation_risks.json` for the inspection-time scatter.",
    ],
    method: [
      "At elapsed cycle *t* each model sees the engine's history up to age `start_age + t`, including readings before the inspection for the trailing window. This is the same causal scoring the CLI replay uses.",
    ],
    caveats: [
      "These are **untreated** trajectories: what the forecasts would be if the engine kept operating. In a replay an engine leaves the matrix once grounded or serviced.",
    ],
    related: ["concept.replay", "concept.risk", "data.engine-picker"],
  },
  "forecasts.trajectories": {
    title: "One engine through the replay",
    area: "Forecast explorer",
    tab: "forecasts",
    summary: "Follow one validation engine from its saved inspection (elapsed cycle 0) until it fails untreated, with all six forecasters side by side.",
    source: ["`rul.f32`, `risks.f64`, `replay.json`."],
    read: [
      "Pick the engine above. The selection is shared with the Data tab's sensor explorer.",
      "Cycle 0 values equal the saved validation forecasts; the CLI checks this for the probabilities when it builds the replay.",
    ],
    caveats: ["The forecasts stop at failure because no readings exist after it."],
    related: ["forecasts.rul-trajectory", "forecasts.risk-trajectory", "forecasts.lead-table"],
  },
  "forecasts.rul-trajectory": {
    title: "Predicted RUL per cycle",
    area: "Forecast explorer",
    tab: "forecasts",
    summary: "Each model's point forecast of remaining cycles (`*_rul`), recomputed at every elapsed replay cycle for the selected engine.",
    source: ["`rul.f32` (`export-web`)."],
    read: [
      "Dashed black line = actual RUL, falling one cycle per cycle to 0 at failure (hindsight). A good forecaster tracks it, especially near failure.",
      "Lines above the black line are optimistic, lines below are conservative.",
      "Dotted grey = replay end (cycle 100). Dashed red = failure. Beyond cycle 100 the curve is shown for context only.",
      "Jagged sensor-model lines come from re-forecasting on noisy readings. The age-only line follows the age curve because it ignores sensors.",
    ],
    caveats: [
      "Actual RUL is never available to a dispatch decision.",
      "Forecasts are clipped at 0; a few ridge and neural values are exactly 0.",
    ],
    related: ["forecasts.risk-trajectory", "data.engine-explorer"],
  },
  "forecasts.risk-trajectory": {
    title: "Calibrated failure probability per cycle",
    area: "Forecast explorer",
    tab: "forecasts",
    reading: ["niculescu2005"],
    summary: "Each model's probability that the engine fails within 30 cycles (`*_risk`), recomputed at every cycle. These are the numbers the simulated dispatch reads.",
    source: ["`risks.f64` (`export-web`): the calibration curves applied to the per-cycle point forecasts."],
    read: [
      "Dashed horizontals: the snapshot's 10% preventive and 50% grounding thresholds.",
      "Red tint: the last 30 cycles before failure, where the event is actually true (hindsight). Ideally probabilities are low before the tint and high inside it.",
      "A curve crossing 10% well before the tint gives the shop time to act; crossing only inside the tint leaves little lead time.",
    ],
    caveats: [
      "Applying a single-inspection calibration at every replay cycle is an assumption; the probabilities are not per-cycle hazards.",
    ],
    related: ["models.calibration", "forecasts.lead-table", "concept.risk"],
  },
  "forecasts.lead-table": {
    title: "When would each model raise its hand?",
    area: "Forecast explorer",
    tab: "forecasts",
    summary: "For the selected engine: the forecast at inspection, and the first replay cycle at which each model's untreated probability reaches the preventive and grounding thresholds.",
    source: ["Computed in the browser from `rul.f32` and `risks.f64`."],
    read: [
      "\"cycle 37 (25 before failure)\" means the threshold is first reached 37 cycles after inspection, which is 25 cycles before the engine actually fails.",
      "More cycles before failure = earlier warning. \"never\" = the probability never reaches the threshold before failure.",
      "The search covers the whole untreated trajectory, including cycles after the 100-cycle replay end.",
    ],
    caveats: [
      "A threshold crossing is not a job start. Actual dispatch also depends on policy, capacity, the queue and review timing.",
      "Lead times use the hindsight failure cycle.",
    ],
    related: ["forecasts.risk-trajectory", "concept.replay"],
  },
  "forecasts.inspection-scatter": {
    title: "Predicted vs actual RUL at inspection",
    area: "Forecast explorer",
    tab: "forecasts",
    reading: ["heimes2008"],
    summary: "One panel per model. Each point is one validation engine at its saved inspection: actual RUL (x, hindsight) against the model's prediction (y).",
    source: ["`tables/validation_risks.json` (from `calibrate-risk`, built on the `score-inspections` forecasts)."],
    method: ["The MAE and bias in each panel title are recomputed in the browser over the 132 rows and match the validation scorecard."],
    read: [
      "Dashed y = x is perfect. Below it = expects failure sooner than it happened (conservative), above = later.",
      "Points fan out at long actual RUL: an engine with 250 cycles left looks much like one with 150. Accuracy at short RUL matters most for maintenance.",
      "Colours = subset. Hover a point for the engine and its error.",
    ],
    caveats: [
      "RUL errors include any zero-RUL fallback forecasts. In this snapshot the zeros counted in the titles (ridge 4, neural 2) are clipped predictions, not age-only fallbacks.",
    ],
    related: ["models.scorecard", "models.metrics"],
  },
  "forecasts.fleet-heatmap": {
    title: "Fleet heatmap",
    area: "Forecast explorer",
    tab: "forecasts",
    summary: "All 132 replay engines (rows) across elapsed cycles (columns) for one chosen model: risk, predicted RUL or RUL error. This is the untreated forecast matrix the simulator reads from.",
    source: ["`risks.f64` and `rul.f32` (`export-web`); failure ticks from `replay.json`."],
    read: [
      "Rows are sorted by actual failure time (hindsight, for display only); engines that fail soonest are at the top. Red tick = failure.",
      "**Risk**: white → dark blue = 0 → 100%. A good model turns dark just before each red tick.",
      "**Pred. RUL**: darker = sooner failure expected (scale capped at 250).",
      "**RUL error**: predicted − actual, clipped at ±120. Blue = expects failure too soon, red = too late.",
      "Dashed line = replay end (cycle 100). Click a row to load that engine above.",
    ],
    caveats: [
      "It is not a schedule. Whether an engine is serviced depends on the shop policy, capacity and queue, and a serviced engine leaves the matrix.",
      "The error view uses hindsight failure times and is a diagnostic only.",
    ],
    related: ["forecasts.risk-trajectory", "concept.replay"],
  },

  // ── CLI snapshot ─────────────────────────────────────────────────────────
  "snapshot.page": {
    title: "CLI snapshot",
    area: "CLI snapshot",
    tab: "snapshot",
    summary:
      "The committed outputs of the Python command line, shown as exported: the default replay (`simulate-maintenance`), its hindsight bound, and the exploratory resource sweep (`sweep-maintenance`). Nothing is recomputed except by the verification button.",
    source: [
      "`maintenance_summary.json` (57 rows), `maintenance_runs.json` (570), `maintenance_hindsight_bound.json` (10), `maintenance_sweep_summary.json` (776), plus the scenario JSON files.",
    ],
    read: [
      "Use this tab as the reference record. Other tabs simulate live in the browser with the same engine and match these numbers at the default settings.",
    ],
    caveats: [
      "Shop-floor policies are alternative views of reality. Compare forecasters and parameters only within one policy; never rank policies.",
    ],
    related: ["concept.lens", "concept.replay", "snapshot.verify"],
  },
  "snapshot.replay": {
    title: "Ordinary replay (default scenario)",
    area: "CLI snapshot",
    tab: "snapshot",
    reading: ["variance-reduction", "dejonge2020"],
    summary:
      "The 132 validation engines replayed for 100 cycles under each of nine shop policies with each of six forecasters (54 combinations), plus three no-forecast references, each on 10 paired duration draws: 570 runs.",
    source: ["`simulate-maintenance` → `maintenance_summary.json`, `maintenance_runs.json`, `maintenance_hindsight_bound.json`."],
    method: [
      "10 bays (7 regular in reserved policies), thresholds 10% / 50%, review every 5 cycles, base durations 3–7 (+5 corrective, +2/7 padding). Prices: service 1, downtime 2, failure 10, idle 0.25, setup 0.",
      "Paired draws: every combination sees the same job durations for a given engine and draw.",
    ],
    caveats: [
      "Prices and settings are illustrative, not aviation quotes or real shop capacity.",
      "Paired draws reduce noise within this fleet; they do not create 10 independent fleets.",
    ],
    related: ["concept.replay", "concept.paired-draws", "snapshot.policy-panel"],
  },
  "snapshot.metric": {
    title: "Replay metric",
    area: "CLI snapshot",
    tab: "snapshot",
    summary: "Which per-run outcome the nine policy panels and the rolling/shared lens show.",
    method: [
      "**Mean total cost** = maintenance (service per occupied bay-cycle + setup) + downtime + failure + idle-bay cost, in dimensionless units.",
      "**Mean failures**: engines that failed during the 100 cycles, including failures at cycle 100.",
      "**Active cycles %** = 100 × (1 − down aircraft-cycles / (132 × 100)). Down = waiting failed, grounded, or in service.",
      "**Bay utilization %** = 100 × occupied bay-cycles / (bays × 100), including reserved bays.",
    ],
    read: ["Lower cost and failures are better; higher active % is better. Utilization is context, not a target: busy bays can mean either useful prevention or waste."],
    caveats: ["Cost depends entirely on the illustrative price vector."],
    related: ["snapshot.policy-panel"],
  },
  "snapshot.policy-panel": {
    title: "Policy panel",
    area: "CLI snapshot",
    tab: "snapshot",
    reading: ["variance-reduction"],
    summary: "One panel per fixed shop policy: the six forecasters' mean outcome over the 10 paired draws under that policy's rules.",
    source: ["Bars: `maintenance_summary.json`. Dots: the individual draws in `maintenance_runs.json`."],
    read: [
      "Compare the bars **within** a panel: which forecaster does better under this shop model. Each panel has its own axis scale on purpose.",
      "Dots below each bar are the 10 draws. Tight dots = the ranking is stable across job-duration draws.",
      "Example (reference forest, total cost): Batch / failures 1,747.6, Rolling / high risk 2,211.1. These come from different shop assumptions and are **not** comparable.",
    ],
    caveats: [
      "Never rank policies against each other. Each one is a different assumption about how the shop works, not a choice to optimize.",
    ],
    related: ["concept.lens", "snapshot.metric", "snapshot.policy-detail"],
  },
  "snapshot.rolling-lens": {
    title: "Rolling / shared lens",
    area: "CLI snapshot",
    tab: "snapshot",
    reading: ["highs"],
    summary:
      "The one policy where the forecasters, the three no-forecast references and the hindsight cost bound can all be compared, because the references and the bound are defined for rolling dispatch with shared bays.",
    source: ["`maintenance_summary.json` (rolling_shared and the three reference policies), `maintenance_hindsight_bound.json`."],
    read: [
      "Mean total cost: forecasters 1,973.7 (boosted) to 2,123.3 (ridge) with 0 failures; age-only 3,870.1 with 12.1 failures.",
      "References: all oldest 3,802.8 (6 failures), run to failure 3,081.9 (63), random slots 5,792.9 (22).",
      "Dashed line (total cost only): mean hindsight lower bound ≈ 1,401. The gap to a forecaster is an upper limit on what any rolling / shared schedule without grounding could save, even with perfect foresight.",
    ],
    caveats: [
      "The hindsight value is a cost lower bound from an LP with known failure times, not a policy, schedule or failure count. It applies only to rolling, shared bays, no grounding.",
    ],
    related: ["concept.references", "concept.hindsight", "snapshot.hindsight"],
  },
  "snapshot.hindsight": {
    title: "Hindsight cost lower bound",
    area: "CLI snapshot",
    tab: "snapshot",
    reading: ["huangfu2018", "highs"],
    summary:
      "For each paired draw, a time-indexed linear program that knows every engine's actual failure time and job durations finds the lowest achievable cost for rolling shared-bay dispatch without grounding.",
    source: ["`maintenance_hindsight_bound.json` (`simulate-maintenance`): one `cost_lower_bound` per draw."],
    method: [
      "At most one job per engine; shared nonpreemptive bay occupancy over cycles; fractional starts allowed (integrality relaxed). The result is a lower bound, not a feasible schedule.",
    ],
    read: [
      "Per-draw bounds range from 1,361 to 1,449 (mean ≈ 1,401). The best forecaster under rolling / shared averages 1,973.7.",
    ],
    caveats: [
      "Do not compare its failures or availability, and do not use it as a bound for batch or grounding policies. It is never a policy or a job list.",
    ],
    related: ["concept.hindsight", "snapshot.rolling-lens"],
  },
  "snapshot.best-forecast": {
    title: "Best forecast here",
    area: "CLI snapshot",
    tab: "snapshot",
    summary: "The lowest mean total cost among the six forecasters under rolling / shared in the default scenario (boosted trees, 1,973.7). It is shown next to the hindsight bound for scale.",
    source: ["`maintenance_summary.json`, rolling_shared rows."],
    read: ["The gap to the bound (about 570 units) is an upper limit on what perfect foresight could save in this lens, not an achievable saving."],
    caveats: [
      "\"Best\" holds for this lens, these prices and this fleet only. Small cost differences between forecasters are within draw-to-draw variation.",
    ],
    related: ["snapshot.hindsight", "snapshot.rolling-lens"],
  },
  "snapshot.policy-detail": {
    title: "Policy detail table",
    area: "CLI snapshot",
    tab: "snapshot",
    summary: "All summary columns for one chosen policy: means over the 10 paired draws for each forecaster (and, for rolling / shared, the three references).",
    source: ["`maintenance_summary.json` (`simulate-maintenance`)."],
    read: [
      "Preventive jobs include high-risk (grounded) starts. High-risk triggers count groundings, which only happen in the high-risk policies.",
      "Cost columns add up to total cost: maintenance + downtime + failure + idle.",
      "Green/red shading compares forecasters within this policy only (cost and failures lower = greener; active % higher = greener).",
    ],
    caveats: ["Switching the policy changes the shop model. Do not compare rows across selections."],
    related: ["snapshot.metric", "concept.lens"],
  },
  "snapshot.sweep": {
    title: "Exploratory resource sweep",
    area: "CLI snapshot",
    tab: "snapshot",
    reading: ["pareto", "cawley2010"],
    summary:
      "For each fixed shop policy, the CLI simulated a grid of resource settings (5, 7, 10, 12, 15 bays; regular splits 60–90%; applicable thresholds) with the reference forest only: 776 configurations × 10 paired draws = 7,760 replays.",
    source: ["`sweep-maintenance` → `maintenance_sweep_summary.json`, `maintenance_sweep_scenario.json`."],
    method: [
      "Inapplicable knobs are ignored, percentages giving the same whole-bay split are tested once, and threshold pairs with regular > urgent are skipped. Grid size per policy therefore ranges from 5 (optimized / shared) to 255 (batch and rolling / high risk).",
      "Within each policy, a Pareto frontier minimizes total bays, mean failures and mean cost (100 frontier rows in all).",
    ],
    caveats: [
      "Exploratory sensitivity analysis on one validation fleet. The same engines and initial inspections are used for selection and reporting; duration replications are not new fleets. Zero observed failures here does not establish zero future risk. These results do not independently validate any configuration or rank the policies.",
    ],
    related: ["concept.overfitting", "snapshot.sweep-panel", "snapshot.frontier"],
  },
  "snapshot.sweep-panel": {
    title: "Sweep panel",
    area: "CLI snapshot",
    tab: "snapshot",
    reading: ["pareto"],
    summary: "All tested configurations of one fixed policy: mean failures (x) against mean total cost (y).",
    source: ["`maintenance_sweep_summary.json`."],
    read: [
      "Red-outlined diamond = current configuration (10 bays, 7 regular where reserved, 10% / 50%). Blue dots = within-policy frontier. Grey = dominated.",
      "Marker size grows with total bays. Hover for the bay split, thresholds, worst draw and end-of-replay backlog.",
      "The frontier is three-dimensional (bays, failures, cost), so a frontier point can look dominated in this 2-D view if it uses fewer bays.",
    ],
    caveats: [
      "Every panel has its own scales; do not compare across panels. The `on_frontier` flag holds only at the recorded prices and within its policy.",
    ],
    related: ["snapshot.sweep", "snapshot.frontier", "concept.lens"],
  },
  "snapshot.sweep-filter": {
    title: "Illustrative filter",
    area: "CLI snapshot",
    tab: "snapshot",
    reading: ["cawley2010"],
    summary:
      "For each policy separately: the lowest mean-cost grid configuration that uses no more total bays and has no more mean failures than that policy's current configuration. It reproduces the table in the sweep results document.",
    source: ["Computed in the browser from `maintenance_sweep_summary.json`, using the CLI's example filter."],
    read: [
      "In the three high-risk policies, 7 bays and a 95% grounding threshold had lower mean cost and no observed increase in failures. The other six kept 10 bays.",
      "Rows are not comparable with each other.",
    ],
    caveats: [
      "The filter is illustrative, not an operational failure limit.",
      "Capacity and threshold changed together, so the comparison does not isolate either effect. 95% is the edge of the grid, not an estimated optimum.",
      "Selecting and reporting on the same fleet makes these costs optimistic.",
    ],
    related: ["concept.overfitting", "snapshot.frontier"],
  },
  "snapshot.frontier": {
    title: "Frontier rows",
    area: "CLI snapshot",
    tab: "snapshot",
    reading: ["pareto"],
    summary: "The non-dominated configurations of one policy (no other tested configuration is at least as good on bays, mean failures and mean cost, and better on one), plus the current configuration (highlighted).",
    source: ["`maintenance_sweep_summary.json` rows with `on_frontier = true` or `is_current = true`."],
    read: [
      "Sorted by mean cost by default. Max = worst failure count over the 10 draws.",
      "A dash means the threshold does not apply to that policy.",
      "Moving along the frontier trades bays against failures and cost. Which trade-off is acceptable is a business judgement.",
    ],
    caveats: [
      "Valid only at the sweep's price vector and with the reference forest. A new price vector can change the frontier; do not reuse the flag.",
    ],
    related: ["snapshot.sweep-panel", "snapshot.sweep"],
  },
  "snapshot.verify": {
    title: "Browser vs CLI parity",
    area: "CLI snapshot",
    tab: "snapshot",
    reading: ["numpy-pcg64", "oneill2014"],
    summary:
      "A live check that the TypeScript simulator used throughout the app reproduces the Python CLI: all 57 policy/model combinations × 10 paired draws = 570 runs are re-simulated and compared with `maintenance_runs`.",
    source: ["Expected values: `tables/maintenance_runs.json`. Actual: the browser simulator with the exported default scenario, risk arrays and duration draws."],
    method: [
      "A run matches when failures are identical and total cost agrees within 1e-6.",
      "The repository's automated tests assert the same equivalence, plus the job log, the 7,760 sweep runs and the hindsight bounds.",
    ],
    read: ["Expected result: 570/570 identical. Any mismatch is listed with browser vs CLI values."],
    caveats: ["Parity shows the port is faithful to the Python model. It says nothing about whether the model matches a real shop."],
    related: ["snapshot.verify-run", "caveats.browser"],
  },
  "snapshot.verify-run": {
    title: "Run the verification",
    area: "CLI snapshot",
    tab: "snapshot",
    summary: "Starts the 570-run parity check in this browser tab.",
    method: [
      "Combinations run one after another on the main thread, yielding between them so the progress bar updates. Optimized dispatch and the seeded random-slots lottery are included.",
    ],
    read: [
      "Took about one second in a desktop headless Chromium test; slower devices take longer. The page may stutter while it runs.",
      "Green = every run matched. Red list = mismatches (first 50 shown).",
    ],
    related: ["snapshot.verify"],
  },

  // ── Caveats & method ─────────────────────────────────────────────────────
  "caveats.page": {
    title: "Caveats & method",
    area: "Caveats & method",
    tab: "caveats",
    summary:
      "Every warning the command line and the documentation retain, grouped by where it applies, plus the method notes needed to read the other tabs. Help text elsewhere repeats these warnings; it never replaces them.",
    source: ["`docs/decisions.md`, `docs/pipeline.md`, `docs/maintenance-sweep-results.md` and the CLI's `limitation` text (exported in `manifest.json`)."],
    read: [
      "Red-bordered principle: views of reality are never compared. Amber dots: selection and overfitting warnings.",
      "The chips jump to each group.",
    ],
    related: ["concept.lens", "concept.overfitting"],
  },
  "caveats.data": {
    title: "Data boundaries",
    area: "Caveats & method",
    tab: "caveats",
    reading: ["saxena2008", "nasa-pcoe"],
    summary: "What the data are and are not. These limits apply to every number in the app.",
    read: [
      "Simulated C-MAPSS histories, not maintenance records. Results describe this simulation, not a fleet.",
      "Whole-engine splits prevent leakage between correlated cycles. The illustrative inspection-age design (uniform 40–215) shapes every scorecard.",
      "No independent replay fleet exists: the official test set is truncated and unused.",
    ],
    caveats: ["Any transfer of these results to real aircraft would need real maintenance data and a new validation."],
    related: ["data.page", "data.inspection-draws", "data.validation-cohort"],
  },
  "caveats.selection": {
    title: "Selection and overfitting",
    area: "Caveats & method",
    tab: "caveats",
    reading: ["cawley2010", "smith2006"],
    summary:
      "Wherever something was chosen by looking at scores (sensor window, hyperparameters, sweep candidates), the chosen score is optimistic. These items say where that happened and how far to trust it.",
    read: [
      "Window and hyperparameters: chosen on fit-only CV, then checked once on validation. Validation was never used to choose.",
      "Sweep: chosen **and** reported on the same validation fleet. There is no clean holdout behind any recommended configuration.",
      "Paired duration draws vary job times, not engines, so more draws do not fix this.",
    ],
    caveats: [
      "Exploratory sensitivity analysis on one validation fleet. The same engines and initial inspections are used for selection and reporting; duration replications are not new fleets. Zero observed failures here does not establish zero future risk. These results do not independently validate any configuration or rank the policies.",
    ],
    related: ["concept.overfitting", "models.window", "models.tuning", "snapshot.sweep"],
  },
  "caveats.calibration": {
    title: "Forecasts and calibration",
    area: "Caveats & method",
    tab: "caveats",
    reading: ["niculescu2005", "brier1950"],
    summary: "Limits of the point forecasts and of the 30-cycle probabilities that drive dispatch.",
    read: [
      "Point RUL and probability are separate outputs with separate metrics (MAE/RMSE/bias vs Brier).",
      "One calibration from 129 inspections and 15 events is applied at every replay cycle and for every subset.",
      "Model differences on 132 validation inspections are small. Do not treat the scorecard order as robust.",
    ],
    caveats: [
      "Applying a single-inspection calibration at every replay cycle is an assumption; the probabilities are not per-cycle hazards.",
    ],
    related: ["models.calibration", "models.reliability", "concept.risk"],
  },
  "caveats.dispatch": {
    title: "Dispatch order rules",
    area: "Caveats & method",
    tab: "caveats",
    reading: ["dejonge2020"],
    summary: "The exact order in which the simulated shop handles events and fills bays each cycle. Small rule changes here can change every replay result.",
    read: [
      "Order per cycle: completions → observed failures → (high-risk policies) immediate grounding → on dispatch cycles: grounded jobs, then ordinary preventive, then failed jobs.",
      "Batch dispatches only at cycle 0 and every review; rolling and optimized can start work on any cycle before the end.",
      "Optimized dispatch starts the engines with the highest positive expected saving, up to the free regular bays and the spend cap. Every engine has the same expected planned-job cost, so this is a risk cutoff (planned-job cost / failure cost) with a cap on starts, computed by sorting. It sees only current probabilities, not future sensors, durations or failure times.",
    ],
    caveats: ["These rules are fixed scenario assumptions, not choices made by the resource sweep."],
    related: ["concept.replay", "concept.references"],
  },
  "caveats.replay": {
    title: "Replay assumptions",
    area: "Caveats & method",
    tab: "caveats",
    reading: ["variance-reduction", "dejonge2020"],
    summary: "What the 100-cycle maintenance replay leaves out or simplifies.",
    read: [
      "Cycles, not days. One engine stands for one aircraft. One job per engine, after which it returns protected.",
      "A finite horizon: costs and failures are totals over 100 cycles, not steady-state rates.",
      "Durations are paired across configurations, so differences reflect policy, not luck in job length.",
      "Batch preventive work uses the review interval as its duration, coupling the two settings.",
    ],
    caveats: [
      "Repeat repairs, parts logistics and shifts are excluded. Bay counts and thresholds are illustrative baselines, not purchased capacity or validated targets.",
    ],
    related: ["concept.replay", "concept.paired-draws"],
  },
  "caveats.prices": {
    title: "Prices and the hindsight bound",
    area: "Caveats & method",
    tab: "caveats",
    reading: ["huangfu2018"],
    summary: "How far cost numbers can be trusted, and the narrow meaning of the hindsight bound.",
    read: [
      "Prices are dimensionless comparisons. Change them and the cost ranking of configurations can change.",
      "Repricing: threshold and reference policies can be repriced from stored counters. Optimized dispatch must be replayed when service, failure or the spend cap change, because its decisions depend on them.",
      "Hindsight bound: an LP relaxation for rolling / shared without grounding, using actual failure times.",
    ],
    caveats: [
      "Idle cost is not a capital or staffing price for adding a bay. No capacity-investment recommendation follows from these results.",
    ],
    related: ["concept.hindsight", "snapshot.hindsight"],
  },
  "caveats.browser": {
    title: "What runs in the browser",
    area: "Caveats & method",
    tab: "caveats",
    reading: ["numpy-pcg64", "highs", "scipy-milp"],
    summary:
      "This is a static site. Forecasts are precomputed once in Python; the maintenance replay and the hindsight LP are recomputed live in the browser and tested against the CLI.",
    source: ["`engine-maintenance export-web`: risk and RUL arrays (6 × 303 × 132), fleet, sensor histories, report tables and duration draws."],
    method: [
      "Replay: a TypeScript port of the Python simulator, including NumPy's PCG64 streams for paired durations and the random-slots lottery.",
      "Optimized dispatch: the same starts as the CLI, found by sorting (the CLI calls SciPy `milp` when not all engines fit and gets the same answer). Hindsight LP: HiGHS compiled to WebAssembly, run in a worker.",
    ],
    read: ["The CLI snapshot tab re-checks all 570 default runs on demand."],
    caveats: ["Models are never retrained or run in the browser, so changing the risk horizon or sensor window is not possible here."],
    related: ["snapshot.verify"],
  },
  "caveats.warmup": {
    reading: ["variance-reduction"],
    title: "Cold start: no warm-up period",
    area: "Caveats",
    summary:
      "Every run starts at cycle 0 with the fleet at its inspection ages and no history of the policy, so engines the policy would already have serviced are all eligible at once. Early cycles clear that backlog; costs and KPIs include it.",
    method: [
      "The size of the backlog depends on the forecaster and the preventive threshold: with the reference forest, 30 engines are at or above 5% risk at cycle 0, 25 at 10%, 19 at 30%; with the age-only forecast, 68 at 5%. The Caveats tab and the Project page show the number for the working scenario.",
      "Low thresholds (low risk appetite) suffer most: the preventive queue is full from the first cycle, bays saturate, and waiting and downtime rise for reasons that would not persist once the policy had been running.",
    ],
    read: [
      "Treat differences between thresholds, especially low ones, as including a start-up cost that a running shop would not pay every period.",
    ],
    caveats: [
      "Not implemented. Possible remedies: a warm-up period whose costs and KPIs are discarded, excluding engines already above the threshold at cycle 0, or a steady-state starting mix of ages.",
      "The fleet is closed (one job per engine, no arrivals), so a warm-up inside the current replay also shrinks the population; a proper fix needs a longer replay or serviced engines that re-enter.",
      "The horizon has a matching end effect: jobs and failures just before the last cycle are cut off.",
    ],
    related: ["concept.replay", "sidebar.parameters", "caveats.page"],
    tab: "caveats",
  },
};
