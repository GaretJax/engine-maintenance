# Design decisions and fixed parameters

This document distinguishes **fit-only selections**, **fixed recipes** for controlled comparisons, and **illustrative maintenance assumptions**. The last category is not evidence about a real shop. The exact numerical defaults are in [settings](settings.md). The observed results come from the [committed snapshot](artifacts.md).

## Sampling and causal features

| Choice | Value and reason |
| --- | --- |
| Engine-level split | Within each subset, set aside `round(20% × N)` engines each for calibration and validation, using a seeded permutation; the remainder fit. Whole-engine separation prevents highly correlated cycles from crossing partitions, and every subset is represented. The seed 15774 is for reproducibility, not selected performance. |
| Inspection ages | One seeded, uniform draw in inclusive cycles 40–215 for each calibration/validation engine (and separate draws for fit CV). This models an illustrative mix of service ages, not an observed arrival distribution. Drop visits at or after failure rather than redraw; replay starts from aircraft still operating. |
| Audit | Check rounded `setting_1` regimes and unusual readings using 1.5-IQR fences per sensor and regime on fit only. Zero-IQR pairs are not assessed. Report without deleting outliers. The 10-cycle audit plot mean is display-only. |
| Age baseline | Uncapped mean RUL of surviving same-subset fit engines at the same cycle. Report support and empirical inclusive-horizon risk separately. Use zero RUL for unsupported ages in aligned scoring, rather than drop a row other models can score; mark support zero and leave empirical probability missing. |
| Sensor preprocessing | Normalize each of the 21 sensors within `(subset, rounded setting_1)` to account for operating regimes. Fit means and population standard deviations on fitting histories only; scales ≤`1e-8` yield zero normalized signal, and unknown regimes are rejected. Keep all three raw settings and raw cycle. |
| Trailing window | Two cycles, including the current measurement; younger engines use the available prefix. At window 2 there are 46 features: age + 3 raw settings + 21 current normalized sensors + 21 trailing means. Same elapsed window across sensor models isolates model family effects. Rolling features are always computed before row sampling and never include future readings. |
| Training rows and weights | Every third cycle plus the failure endpoint to reduce redundant rows while retaining the zero-RUL endpoint. Normalize inverse per-engine row counts to mean weight 1 so long-lived engines don't dominate total loss. |
| Model selection | Three deterministic whole-engine CV folds per subset in the fit partition, with the same held-out inspections for each candidate. Tune within subset by MAE pooled over **individual inspections**, not the average of fold means. Refit on all fit engines for that subset. Compare the resulting models on the same held-out validation records without retuning or picking a subset hybrid. |

The reference forest compared windows 1–40 with the same folds and visits; the smallest pooled CV MAE occurred at **2** (387 inspections, MAE 32.88, RMSE 48.98; ties favor a shorter window). After fixing it, the current-readings-only check on validation gave MAE 30.75 and RMSE 44.28, versus 29.87 and 42.89 for window 2. This is a modest experiment-specific benefit, not proof that two cycles is universally preferable. The candidate search score is not an independent assessment.

## Forecast recipes and their selection

| Family | Controls and why they were used |
| --- | --- |
| Ridge | Fit-row `StandardScaler`, L2 penalty `alpha=10`, nonnegative final RUL. A fixed linear, regularized comparison; `alpha` was not tuned. The feature scaler is fit on sampled fit rows; the ridge fit uses engine weights. |
| Reference forest | scikit-learn random forest: 48 trees, depth 12, minimum 8 sampled rows/leaf, feature fraction 0.65, bootstrap sample fraction 0.8. A modest fixed ensemble with controls on tree size and diversity. Used to select the window and as the matched reference in the tree-depth grid; these fixed fractions/count were not optimized. |
| Tuned forest | Same 48 trees, fractions and features; cross depth `{6, 12, 18, unbounded}` with minimum leaf rows `{1, 3, 8, 24}`. This spans shallow/conservative through flexible trees, includes the reference `(12, 8)` and the alternative `(18, 3)`. In an exact MAE tie prefer the reference, then shallower depth, then larger minimum leaf. Winners FD001–FD004: **(12,3), (12,8), (12,3), (6,3)**. Leaf sizes count sampled cycle rows, not engines. |
| Boosted trees | Histogram gradient boosting, squared-error loss. Cross maximum leaves `{7, 15, 31}` with minimum leaf rows `{3, 8, 20}` to test per-tree capacity independently of leaf support. Fixed 100 iterations, learning rate 0.06, no explicit depth cap or early stopping, and clip negative RUL to zero. Tie preference: reference `(15,20)`, then fewer leaves, then larger minimum leaf. Winners FD001–FD004: **(31,3), (15,20), (15,20), (7,20)**. No tuning of the boosting rate or iteration limit. |
| Neural net | Small ReLU/Adam MLPs; width-only candidates `(12,)`, `(24,)`, `(48,)` and a separate matched-depth run. Standardize sampled features without weights and target with engine weights, train with engine weights, then undo target scaling and clip at zero. Train up to 500 epochs; `tol=0.0005`, `n_iter_no_change=15` on training loss, no validation-based stopping. 500 replaced a 240-epoch cap that clipped some fits; with 500 the committed traces stop by epoch 294. The cap is a convergence safeguard, not a model selection parameter. |

The neural depth comparison matches trainable parameter counts (including biases) so any difference isn't just giving depth a larger model:

| One hidden layer | Parameters | Two hidden layers | Parameters |
| --- | ---: | --- | ---: |
| `(12,)` | 577 | `(10, 9)` | 579 |
| `(24,)` | 1,153 | `(20, 10)` | 1,161 |
| `(48,)` | 2,305 | `(38, 13)` | 2,307 |

Exact ties prefer the 24-unit reference; remaining grid order is `(12,)`, `(48,)`, `(20,10)`, `(10,9)`, `(38,13)`. The matched-depth winners are **(48,), (10,9), (12,), (20,10)** for FD001–FD004. Depth did not win in every subset. The matched-depth artifact is the canonical neural forecast for this pipeline; the width-only artifact is retained for comparison, not exposed as a seventh forecaster. Epoch traces diagnose optimization on training data; their loss is in standardized target units and is not a generalization metric.

## Calibration and forecast comparison

- A point RUL forecast and a failure probability are different outputs. The event is actual RUL ≤ **30 cycles** in the snapshot, an illustrative near-term failure window, unrelated to the 100-cycle replay length. Fit one logistic curve per forecast on the 129 calibration visits, using the calibration mean and scale of predicted RUL and `LogisticRegression(C=10, solver="lbfgs")`. The regularization constant is fixed, not tuned. Pool subsets because per-subset event counts are too sparse for stable separate curves. Applying a single-inspection calibration at every replay cycle is an assumption; the probabilities are not per-cycle hazards.
- Compare MAE, RMSE, signed bias (prediction − actual) in cycles, and Brier score against the constant calibration event rate. Reliability bins are [0,10,25,50,75,100]% edges with empty bins omitted; 95% Wilson intervals describe observed bin rates, not confidence in each engine's prediction. Small differences need not indicate robust model superiority.
- A decreasing calibration maps a point-RUL threshold to a model- and horizon-specific risk threshold. A separate point-alarm policy would duplicate a matched threshold in the shared replay, so it is not included. The same numerical risk threshold need not imply the same RUL cutoff across models.

## Maintenance replay and scenario knobs

The replay clock is in **cycles**, not days; one engine stands for one aircraft. Each run starts from saved validation inspections. An operating engine advances through its causal readings until it fails or is taken out of service. While grounded, failed, or in service it does not accumulate operating age. Once its one job completes it returns protected for the remainder. This deliberately excludes repeat repairs, parts logistics, and shifts; increasing the horizon sufficiently makes much of the example fleet finish, so it is not a steady-state model.

| Choice | Shipped value and reason |
| --- | --- |
| Replay clock | 100 cycles to compare finite-horizon failures, downtime, and utilization without interpreting late cycles as a steady state. Chosen example, not fitted. Events at cycle 100 are counted; no work starts there. |
| Batch review | 5 cycles; preventive/grounded batch work also uses 5 as its base duration. This couples review timing and batch service length in the current model; vary one independently only after separating the knobs in code. Rolling has no such review delay. |
| Capacity | 10 bays with 70% regular in reserved cases (7 regular, 3 reserved). Illustrative baseline, **not** purchased or staffed capacity. Changing the percent changes capacity only when the effective integer split changes. |
| Service duration | Uniform integer 3–7 base cycles for rolling preventive/grounded and all corrective jobs. Use the same draw for a given engine and replication across competing configurations. Add 5 cycles for corrective work as a simple extra burden; grounding is not a failure. Add rounded-up 2/7 padding after overhead as a turnaround allowance, not a calendar. This gives rolling preventive durations 4–9 (mean 6.8), corrective 11–16 (mean 13.4), and batch preventive 7. |
| Risk rules | Current thresholds 10% ordinary and 50% urgent; inclusive. The lower threshold admits planned work; the higher one triggers grounding in the relevant scenario. Chosen as a baseline, not validated operating targets. |
| Prices and budget | Service 1, downtime 2, failure 10, idle 0.25, setup 0, estimated ordinary preventive spend cap 60 per optimized dispatch. Simple dimensionless comparisons, not aviation quotes. Idle cost is not a capital or staffing price for adding a bay. No hard capacity investment recommendation. |
| Replications | Seed 15774 and 10 matched service-duration draws per configuration. Pairing reduces noise in within-fleet comparisons; it does not create 10 independent fleets. |

### Dispatch order and applicable controls

Batch starts at cycle 0 and each review; rolling and optimized may start on any pre-endpoint cycle. Optimized and batch are not combined. The three reservation rules (shared, reserve for failures, reserve for failures or grounded high-risk engines) apply separately to batch threshold, rolling threshold, and rolling optimized, for nine policies. They are fixed scenario assumptions, **not** choices in the resource sweep.

At each cycle the simulator handles completions, then observed failures. Before the endpoint, high-risk scenarios can ground engines immediately, even between batch reviews. On dispatch cycles grounded jobs go first, by risk at grounding, then time grounded, then stable engine order; they use reserved bays first and can spill into regular. Ordinary preventive jobs use only available regular bays, by risk (or optimized selection). Failed jobs use remaining reserved then remaining regular bays, earlier failures first. Shared bays are all regular. Jobs are nonpreemptive. Count `active_cycles_pct = 100 × (1 − down_aircraft_cycles / aircraft_cycles)` and `bay_utilization_pct = 100 × occupied_bay_cycles / bay_cycles`. Both denominators use full fleet or bay capacity, including reserved bays. A bay-cycle is occupied or idle, never both.

The no-forecast references run rolling/shared: **All oldest** prioritizes operating age; **Run to failure** serves only failed jobs; **Random slots** is a seeded lottery without replacement for each dispatch and uses a separate random stream. These are benchmarks, not forecast choices. Age-only forecasts differ from All oldest (calibration and thresholds change priorities and admissions).

### Three different optimization tasks

1. **Causal dispatch:** choose binary ordinary preventive starts at this cycle. Expected savings for an engine of risk `p` is `p × (failure + service × mean_corrective_duration) − service × mean_preventive_duration`. Optimize positive savings subject to free regular/shared bays and the estimated spending cap. In high-risk policies, grounded jobs take capacity before the solver; failed jobs are processed afterward and do not count against the preventive cap. Setup, downtime, and idle remain in realized accounting but not this dispatch objective. No future sensors, realized job duration, future failure time, technician-hours, or future starts enter the optimization. The implemented solver is SciPy `milp`. With identical estimated workloads the answer is the highest-risk positive-gain subset that fits (a potential service speedup, not a separate implemented optimizer).
2. **Hindsight cost bound:** a separate time-indexed LP using actual future failure times and paired realized durations, at most one job per engine, and shared nonpreemptive bay occupancy over cycles. Fractional starts relax integrality; the objective is a lower bound for rolling shared-bay cost without grounding, not a feasible schedule. Do not compare its failures/availability or use it as a general lower bound for batch or grounding scenarios.
3. **Resource sweep:** simulate a discrete grid independently for each fixed shop policy on the *same validation fleet*. Deduplicate percentages by integer regular bays and skip empty pools for reserved candidates; build a within-policy Pareto frontier minimizing total bays, mean failures, and mean cost. The shipped grid covers 5, 7, 10, 12, and 15 bays with example splits and thresholds (see [settings](settings.md)); it is not exhaustive. The terminal's candidate filter uses no more bays or mean failures than the baseline. Neither the grid nor the filter selects a winning policy or independently validates a configuration. See the [exploratory results](maintenance-sweep-results.md).
