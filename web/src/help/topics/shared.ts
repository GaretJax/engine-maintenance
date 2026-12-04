import type { HelpRegistry } from "../types";

/** Cross-cutting concepts and the scenario panel (steps ① – ④). */
export const SHARED_TOPICS: HelpRegistry = {
  // ── Concepts ──────────────────────────────────────────────────────────────
  "concept.lens": {
    reading: ["dejonge2020"],
    title: "Views of reality vs. variables",
    area: "Concepts",
    summary:
      "A **shop-floor model** (schedule, dispatch rule, bay reservation and the replay assumptions) together with a **price set** is a *view of reality*: a description of how the shop works and what things cost. Shop-floor parameters (bays, split, thresholds, spend cap) and the forecaster are the *variables* you compare and optimize inside one view.",
    method: [
      "Every comparison in the app, including baselines, the landscape, the optimizer and saved-scenario groups, holds the shop-floor model, the assumptions and the prices fixed.",
      "Saved scenarios and baselines from a different view are listed but disabled, with the reason shown.",
    ],
    read: [
      "Lower cost under *Rolling / high risk* than under *Batch / shared* says nothing about which shop is better: they describe different operations, and their costs are not on a shared scale.",
      "Within one view, a lower paired cost for 7 bays than for 10 bays **is** a meaningful comparison on this fleet.",
    ],
    caveats: ["The CLI sweep never ranks the nine shop scenarios against each other, and neither does this app."],
    related: ["concept.replay", "sidebar.shopfloor", "sidebar.financial", "sidebar.parameters"],
  },
  "concept.replay": {
    reading: ["saxena2008", "variance-reduction"],
    title: "The maintenance replay",
    area: "Concepts",
    summary:
      "A discrete-time simulation of the 132 validation engines. Each engine stands for one aircraft; the clock is in **cycles** (flights), not days. Engines start at their saved inspection age and fail at their recorded end of life unless serviced first.",
    source: [
      "Engines, start ages and failure cycles: `replay.json` (from `export-web`). Risks for every engine and cycle: `risks.f64`, scored causally by the frozen forecasters.",
      "Simulated live in your browser by a TypeScript port of `engine_maintenance.maintenance` that reproduces the CLI's 570 runs exactly.",
    ],
    method: [
      "Each cycle: finish jobs, record failures, ground high-risk engines (if the shop does), then dispatch: grounded jobs first, then ordinary preventive jobs into regular bays, then failed engines into what remains.",
      "Each engine gets at most one job; after it, the engine is protected for the rest of the replay. Jobs cannot be interrupted.",
      "Costs per run: service × occupied bay-cycles + setup × job starts + downtime × down aircraft-cycles + failure × failures + idle × idle bay-cycles.",
    ],
    read: ["Results are means over the paired duration draws, with the spread across draws shown where it matters."],
    caveats: [
      "It is not a steady-state model: no repeat repairs, parts logistics or shifts. A longer clock lets much of the fleet finish.",
      "C-MAPSS engines are simulated turbofans, not airline maintenance records.",
    ],
    related: ["concept.paired-draws", "concept.risk", "concept.overfitting", "sidebar.assumptions"],
    tab: "studio",
  },
  "concept.risk": {
    reading: ["niculescu2005", "sklearn-calibration", "brier1950", "wilson1927"],
    title: "Calibrated 30-cycle failure risk",
    area: "Concepts",
    summary:
      "The only forecast the shop floor sees: the probability that an engine fails within the next **30 cycles**, computed from each forecaster's remaining-useful-life (RUL) prediction.",
    source: ["`risk_calibration_30.json` from `calibrate-risk`; per-engine, per-cycle values in `risks.f64`."],
    method: [
      "Each frozen RUL model predicts remaining life from the causal sensor prefix (no future readings).",
      "A one-variable logistic regression, fitted on 129 calibration inspections (15 failures within 30 cycles), maps predicted RUL to probability. Subsets are pooled because events are sparse.",
    ],
    read: [
      "Thresholds and the optimized dispatch rank engines by this probability. The same 10% threshold means a different RUL cutoff for each model.",
    ],
    caveats: [
      "The calibration was fitted at one inspection per engine; applying it at every replay cycle is an assumption. The values are not per-cycle hazards.",
    ],
    related: ["sidebar.model", "concept.replay"],
    tab: "models",
  },
  "concept.paired-draws": {
    reading: ["variance-reduction", "oneill2014", "numpy-pcg64"],
    title: "Paired duration draws",
    area: "Concepts",
    summary:
      "Service time is random. Each replication draws one base duration per engine (seed 15774), and **every configuration in a comparison uses the same draws**, so differences come from the configuration, not from luck.",
    method: [
      "Base durations are uniform integers between the minimum and maximum (3–7 by default). Corrective jobs add the failure overhead (5); then a weekend padding of ⌈2/7⌉ of the duration is added.",
      "The draws reproduce NumPy's PCG64 generator exactly, so run *k* here equals run *k* in the CLI.",
    ],
    read: ["A paired difference (Δ) averages per-draw differences. “Draws cheaper than current: 9 / 10” is stronger evidence than a small mean Δ."],
    caveats: ["More draws reduce noise about job durations on **this** fleet; they do not add new fleets or new engines."],
    related: ["concept.overfitting", "sidebar.assumptions"],
  },
  "concept.overfitting": {
    reading: ["cawley2010", "smith2006", "sklearn-cv"],
    title: "Selection on one fleet (overfitting)",
    area: "Concepts",
    summary:
      "Every replay result comes from the same 132 validation engines and starting inspections that were used to pick the snapshot's settings. Searching many configurations on them and reporting the best one is optimistic.",
    read: [
      "Read landscapes for their shape, not for single best cells. Prefer configurations that are good across neighbouring settings and across draws.",
    ],
    caveats: [
      "Exploratory sensitivity analysis on one validation fleet. The same engines and initial inspections are used for selection and reporting; duration replications are not new fleets.",
      "Winner's curse: the lowest of many noisy means is biased low. Expect a chosen configuration to look worse on new aircraft.",
      "Zero observed failures does not establish zero future risk.",
      "A best value on the edge of the searched grid is not an optimum; widen the grid.",
    ],
    related: ["concept.paired-draws", "optimizer.page", "landscape.page"],
    tab: "caveats",
  },
  "concept.hindsight": {
    reading: ["huangfu2018", "highs", "scipy-milp"],
    title: "Hindsight cost lower bound",
    area: "Concepts",
    summary:
      "The lowest cost any schedule could reach **if the future were known**: actual failure times and realized job durations. A yardstick for how much room is left, not a policy.",
    source: ["Solved live in your browser with the HiGHS linear-programming solver (WebAssembly); matches `maintenance_hindsight_bound.csv`."],
    method: [
      "A time-indexed LP: at most one job per engine, shared non-preemptive bay occupancy over cycles, fractional starts allowed (the integer constraints are relaxed).",
    ],
    read: ["The gap between your cost and the bound is the most a better forecast or dispatch rule could save on this fleet."],
    caveats: [
      "Valid only for rolling dispatch with shared bays and no grounding. It has no failure count, schedule or availability; never compare those.",
    ],
    related: ["studio.baseline", "concept.replay"],
  },
  "concept.references": {
    reading: ["dejonge2020"],
    title: "No-forecast benchmarks",
    area: "Concepts",
    summary:
      "Three dispatch rules that use no forecast, run with rolling dispatch and shared bays at your bay count: **Run to failure** (only failed engines), **All oldest** (fill free bays by operating age) and **Random slots** (a seeded lottery for each dispatch).",
    read: [
      "They show what the forecast buys you. *Age only* is a forecaster (calibrated, thresholded) and differs from *All oldest*.",
    ],
    caveats: ["They are benchmarks for the dispatch rule, not alternative shop-floor models."],
    related: ["studio.baseline", "landscape.models"],
  },

  // ── Scenario panel ─────────────────────────────────────────────────────────
  "sidebar.working": {
    title: "Working scenario",
    area: "Scenario panel",
    summary:
      "The scenario every business tab simulates. Change it here; it is remembered in this browser. **Save as…** stores a named copy in [[library.page|My scenarios]].",
    read: ["“Modified” means the working scenario differs from the saved one it was loaded from. **Reset** returns to the CLI snapshot's settings."],
    related: ["library.page", "concept.lens"],
  },
  "sidebar.shopfloor": {
    reading: ["dejonge2020"],
    title: "① Shop-floor model",
    area: "Scenario panel",
    summary:
      "How the shop operates. Three choices give nine policies, plus the replay assumptions. Together with the prices, this is a fixed view of reality; it is never optimized.",
    method: [
      "**Batch reviews**: work starts only at review cycles (every 5). **Rolling**: work can start on any cycle.",
      "**Risk threshold**: start preventive jobs for engines at or above the preventive threshold, highest risk first. **Optimized**: choose the preventive starts with positive expected savings, within free bays and the spend cap (rolling only).",
      "**Bay reservation**: *Shared* (all bays regular), *Reserve for failures* (some bays only for failed engines), *Reserve for failures + high risk* (reserved bays also take engines grounded above the grounding threshold).",
    ],
    caveats: ["Batch with optimized dispatch is not offered; the library rejects it."],
    related: ["concept.lens", "sidebar.assumptions", "concept.replay"],
  },
  "sidebar.assumptions": {
    title: "Scenario assumptions",
    area: "Scenario panel",
    summary: "The clock, job durations and draws behind every replay. They belong to the shop-floor model, so changing them starts a new view of reality.",
    method: [
      "**Replay cycles** (100): finite horizon; events at the last cycle count, no work starts there. Limited to 303 by the exported risks.",
      "**Batch review / length** (5): the review interval, also the base length of batch preventive work.",
      "**Base duration** (3–7): uniform integer cycles for rolling preventive, grounded and corrective jobs.",
      "**Failure overhead** (5): extra cycles for corrective work.",
      "**Weekend days / 7** (2): turnaround padding, ⌈duration × 2/7⌉. Rolling preventive jobs last 4–9 cycles (mean 6.8), corrective 11–16 (mean 13.4).",
      "**Paired draws** (10) and **seed** (15774): the duration draws shared by every configuration.",
    ],
    caveats: ["These are illustrative choices, not fitted to a real shop."],
    related: ["concept.paired-draws", "concept.replay"],
  },
  "sidebar.financial": {
    title: "② Financial model",
    area: "Scenario panel",
    summary:
      "Dimensionless prices that turn simulated activity into cost. Presets show common emphases; any value can be edited. Like the shop-floor model, prices are a view of reality and are held fixed when comparing.",
    method: [
      "**Service** per occupied bay-cycle, **downtime** per aircraft-cycle out of service (failed, grounded or in a bay), **failure** per engine failure, **idle** per empty bay-cycle, **setup** per job start.",
      "Snapshot prices: service 1, downtime 2, failure 10, idle 0.25, setup 0.",
    ],
    read: [
      "Under threshold dispatch, prices only change the bill, not the decisions. Under optimized dispatch, **service** and **failure** prices (and the spend cap) also change which engines are started.",
    ],
    caveats: ["Not aviation quotes. Idle cost is not the price of buying or staffing a bay, so no capacity investment follows from these numbers."],
    related: ["concept.lens", "dashboard.costs"],
  },
  "sidebar.parameters": {
    reading: ["dejonge2020", "littles-law"],
    title: "③ Shop-floor parameters",
    area: "Scenario panel",
    summary:
      "The knobs you compare and optimize within a fixed shop-floor model. Parameters the chosen model does not use are greyed out.",
    method: [
      "**Total bays**: always used.",
      "**Regular / reserved split**: reserved policies only; ordinary preventive work uses regular bays, reserved bays wait for failed (and grounded) engines.",
      "**Preventive threshold**: threshold dispatch only; an engine becomes eligible for planned work at this 30-cycle risk.",
      "**Grounding threshold**: high-risk policies only; at this risk an engine is taken out of service immediately and queued first.",
      "**Spend cap**: optimized dispatch only; estimated preventive spend allowed per dispatch (∞ = unlimited).",
    ],
    read: ["Snapshot values: 10 bays, 7 regular / 3 reserved, 10% preventive, 50% grounding, cap 60."],
    caveats: ["These are baseline choices, not validated operating targets."],
    related: ["optimizer.page", "landscape.page"],
  },
  "sidebar.model": {
    reading: ["hoerl1970", "breiman2001", "friedman2001", "kingma2014", "esl"],
    title: "④ Forecast model",
    area: "Scenario panel",
    summary:
      "Which frozen forecaster drives dispatch. All six predict remaining useful life from sensor histories; each is calibrated into a 30-cycle failure probability.",
    method: [
      "**Age only**: mean remaining life of same-subset engines that survived to this age (no sensors).",
      "**Ridge**: regularized linear regression. **Reference forest** and **Tuned forest**: random forests (tuned by grouped CV per subset). **Boosted trees**: histogram gradient boosting. **Neural net**: small MLP, width/depth chosen by CV.",
    ],
    read: ["Compare forecasters at fixed shop settings in the [[landscape.models|Parameter landscape]]."],
    caveats: ["With 132 validation engines and 19 events, differences between the tree models are within noise."],
    related: ["concept.risk", "landscape.models"],
    tab: "models",
  },
};
