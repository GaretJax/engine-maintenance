import type { HelpRegistry } from "../types";

/** Cross-cutting concepts and the scenario panel (steps ① – ④). */
export const SHARED_TOPICS: HelpRegistry = {
  // ── Concepts ──────────────────────────────────────────────────────────────
  "concept.lens": {
    reading: ["dejonge2020"],
    title: "Views of reality vs. variables",
    area: "Concepts",
    summary:
      "A **shop-floor model** (the service schedule, batch reviews or rolling, and the replay assumptions) together with a **price set** is a *view of reality*: how the shop's calendar works and what things cost. The **policy** (preventive dispatch and bay reservation), the **shop-floor parameters** (bays, split, thresholds, spend cap) and the **forecaster** are the *variables* you compare and optimize inside one view.",
    method: [
      "Every comparison in the app, including baselines, the landscape, the optimizer and saved-scenario groups, holds the schedule, the assumptions and the prices fixed.",
      "Dispatch and reservation can differ between compared configurations: the Dashboard offers the other policies of your schedule as baselines, the optimizer can search them, and saved scenarios with another policy share a group.",
      "Saved scenarios and baselines from a different view are listed but disabled, with the reason shown.",
    ],
    read: [
      "Lower cost under *Rolling* than under *Batch reviews* says nothing about which shop is better: the schedule describes how the shop is run, and the two calendars are not on a shared scale.",
      "Within one view, *Threshold · shared* against *Optimized · for high risk*, or 7 bays against 10, **is** a meaningful paired comparison on this fleet.",
    ],
    caveats: [
      "The CLI sweep reports each of its nine policies separately and does not rank them; the CLI snapshot tab keeps that layout.",
      "No-forecast benchmarks always run rolling on shared bays; under *Batch reviews* they are a reference from the other schedule.",
    ],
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
    reading: ["huangfu2018", "highs"],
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
    reading: ["dejonge2020", "littles-law"],
    title: "① Shop-floor model and policies",
    area: "Scenario panel",
    summary:
      "How the maintenance shop operates. **Step ①** holds the fixed part: **when** work may start (service schedule) and the replay assumptions. Together with the prices it is a view of reality that is never optimized or compared across. **Step ③** holds the policy you compare: **how** preventive work is chosen (preventive dispatch) and **who may use which bay** (bay reservation), next to the shop-floor parameters.",
    method: [
      "**Nine policies.** Service schedule × preventive dispatch gives three ways of working (*Batch reviews + Risk threshold*, *Rolling + Risk threshold*, *Rolling + Optimized*; batch with optimized dispatch does not exist), each with three bay reservations (*Shared*, *For failures*, *For high risk*).",
      "**Every cycle, in this order:** finished jobs release their bay and the aircraft returns to service; operating engines that reach their recorded end of life fail; under *For high risk*, operating engines whose forecast risk is at or above the **grounding threshold** are grounded (taken out of service before they fail); then, on dispatch cycles, bays are filled: grounded engines first, then preventive starts, then failed engines; finally every aircraft-cycle and bay-cycle is counted.",
      "**Dispatch cycles:** every cycle under *Rolling*; only every review interval (5 cycles) under *Batch reviews*. Between reviews nothing starts, even if bays are free.",
      "**Queue order:** grounded engines by highest risk at grounding; preventive candidates by highest current risk (threshold) or highest expected saving (optimized); failed engines by earliest failure.",
      "**Job lengths:** a drawn base of 3–7 cycles (the same draw for an engine in every configuration), +5 cycles after a failure, plus weekend padding (2 of every 7 days): rolling preventive and grounded jobs take 4–9 cycles, corrective jobs 11–16. Batch preventive jobs take one review interval plus padding (7 cycles).",
      "**One job per aircraft:** after maintenance an aircraft returns to service and is protected for the rest of the replay; grounded and failed engines cannot fail again while they wait.",
    ],
    read: [
      "Changing the schedule starts a different view: comparisons, baselines and saved-scenario groups follow it. Changing dispatch or reservation keeps the view, so the result can be compared with your previous policy.",
      "Open the help next to each control for what that choice does and when it helps: [[sidebar.schedule|Service schedule]], [[sidebar.dispatch|Preventive dispatch]], [[sidebar.reservation|Bay reservation]].",
      "Which parameters matter depends on the policy: the panel greys out the ones a policy ignores (for example the spend cap outside optimized dispatch, or the regular / reserved split under *Shared*).",
    ],
    caveats: [
      "These are stylized rules for comparison, not a model of a real MRO shop: no parts, staff, transport or inspection findings.",
      "Dispatch only sees forecasts up to the current cycle; actual failure times are used only to decide when an engine fails and for accounting.",
    ],
    related: ["concept.lens", "sidebar.assumptions", "sidebar.parameters", "concept.replay", "concept.references"],
    tab: "studio",
  },
  "sidebar.schedule": {
    title: "Service schedule",
    area: "Scenario panel",
    summary: "When work may start in the shop.",
    method: [
      "**Batch reviews**: the shop dispatches only at review cycles (every *Batch review / length* cycles, 5 by default). Preventive jobs then last one review interval (plus weekend padding); failed and grounded jobs keep their drawn length.",
      "**Rolling**: the shop dispatches on every cycle, so a free bay is refilled as soon as a job finishes.",
    ],
    read: [
      "Batch reviews leave bays idle between reviews and let failed engines wait up to a review interval, but give planned, uniform preventive jobs. Rolling uses bays more fully and reacts faster.",
    ],
    caveats: [
      "The schedule is part of the shop-floor model (step ①): it is held fixed in every comparison.",
      "*Optimized* dispatch needs rolling starts, so under *Batch reviews* only *Risk threshold* is offered; switching to Batch reviews also switches dispatch to the threshold rule.",
    ],
    related: ["sidebar.shopfloor", "sidebar.dispatch", "dashboard.capacity"],
  },
  "sidebar.dispatch": {
    reading: ["dejonge2020", "huangfu2018"],
    title: "Preventive dispatch",
    area: "Scenario panel",
    summary: "How the shop chooses which operating engines to service before they fail. Failed and grounded engines are handled separately and never compete with this choice.",
    method: [
      "**Risk threshold**: every operating engine whose calibrated 30-cycle failure probability is at or above the **preventive threshold** is a candidate; free regular bays are filled highest risk first. The spend cap is ignored.",
      "**Optimized**: for each operating engine, expected saving = probability × (failure price + service price × mean corrective job length) − service price × mean preventive job length. Engines with a positive saving are started, highest saving first, up to the free regular bays and the **spend cap** (estimated preventive spend per dispatch). The preventive threshold is ignored; the grounding threshold still applies under *For high risk*.",
    ],
    read: [
      "With snapshot prices a preventive job is worth starting when the probability exceeds about 6.8 / 23.4 ≈ 29%; the threshold rule instead starts anything above your threshold (10% by default) while bays are free.",
      "Optimized dispatch is the only policy where prices change decisions, not just the bill.",
    ],
    caveats: [
      "*Optimized* is short-sighted: it optimizes each dispatch on its own, using mean job lengths, and does not plan ahead for bays freeing up later.",
      "Its saving compares *service now* with *a failure within 30 cycles*. Under the rolling schedule the real alternative is *decide again next cycle*, which costs almost nothing while bays are free, so it tends to service engines earlier than needed.",
      "It counts only the service and failure prices: downtime, setup and idle prices are charged in the result but ignored when choosing. Counting a planned job's downtime would raise the break-even risk, but would not remove the short-sightedness.",
      "So it is not a cost optimum: a well-set risk threshold can cost less. Example with snapshot prices, 7 bays (4 regular), reference forest: threshold 92% costs 1,545, Optimized 1,890 (the same as a 30% threshold), with 1.1 failures in both.",
      "Hidden in the Simple view for these reasons.",
      "No MILP solver is needed: every engine has the same expected planned-job cost (actual job lengths vary but are unknown when deciding), so the spend cap is just a limit on the number of starts and the best choice is the highest-risk engines above the break-even risk, at most min(free regular bays, ⌊spend cap / planned-job cost⌋) of them. The Python CLI calls SciPy `milp` in that capped case and gets the same answer.",
    ],
    related: ["sidebar.shopfloor", "sidebar.parameters", "sidebar.financial", "concept.risk"],
  },
  "sidebar.reservation": {
    reading: ["littles-law"],
    title: "Bay reservation",
    area: "Scenario panel",
    summary: "Whether some bays are kept free of preventive work, and for whom.",
    method: [
      "**Shared**: all bays are regular. Preventive and failed engines compete for the same bays (preventive starts come first on each dispatch, failed engines take what is left). No grounding.",
      "**For failures**: the *regular bays* setting splits the shop; preventive work may only use regular bays, failed engines use reserved bays first and then any free regular bay. No grounding.",
      "**For high risk**: as *For failures*, and engines at or above the **grounding threshold** are taken out of service at once (grounded). Grounded engines are dispatched before anything else, into reserved bays first, then regular ones.",
    ],
    read: [
      "Reserving bays shortens the wait after a failure at the price of idle reserved capacity; grounding converts likely failures into planned jobs, but grounded aircraft count as down while they wait.",
      "Idle reserved bay-cycles are shown separately on the Dashboard's bay capacity chart.",
    ],
    caveats: ["Grounding needs reserved bays and a risk forecast, so it is only offered with *For high risk*."],
    related: ["sidebar.shopfloor", "sidebar.parameters", "dashboard.capacity", "dashboard.downtime"],
  },

  "sidebar.assumptions": {
    title: "Scenario assumptions",
    area: "Scenario panel",
    summary: "The clock, job durations and draws behind every replay. They belong to the shop-floor model, so changing them starts a new view of reality.",
    method: [
      "**Replay cycles** (100): finite horizon; events at the last cycle count, no work starts there. Limited to 303 by the exported risks.",
      "**Batch review / length** (5): the review interval, also the base length of batch preventive work.",
      "**Min / Max base duration** (3 / 7): each engine's base job length is a uniform integer in this range, drawn once per paired draw; it is used for rolling preventive, grounded and corrective jobs.",
      "**Failure overhead** (5): extra cycles for corrective work.",
      "**Weekend days / 7** (2): turnaround padding, ⌈duration × 2/7⌉. Rolling preventive jobs last 4–9 cycles (mean 6.8), corrective 11–16 (mean 13.4).",
      "**Paired draws** (10) and **Seed** (15774): how many duration draws every configuration is replayed on, and the seed that makes them reproducible.",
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
      "**Service**: per bay-cycle in service (a bay with a job in it). **Downtime**: per aircraft-cycle down (failed or grounded and waiting, or in a bay). **Failure**: per in-service failure. **Idle bay**: per empty bay-cycle. **Setup**: per job start.",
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
    title: "③ Policy & parameters",
    area: "Scenario panel",
    summary:
      "The variables you compare and optimize within a fixed shop-floor model: the policy (preventive dispatch and bay reservation) and the shop-floor parameters. Parameters the chosen policy does not use are greyed out.",
    method: [
      "**Preventive dispatch** and **Bay reservation**: see [[sidebar.dispatch|Preventive dispatch]] and [[sidebar.reservation|Bay reservation]]. Under *Batch reviews* only the risk threshold is available.",
      "**Total bays**: always used; the number of jobs that can run at once.",
      "**Regular bays (rest reserved)**: *For failures* and *For high risk* only. Preventive work may use regular bays only; failed and grounded engines take reserved bays first, then any free regular bay. The label shows regular / reserved.",
      "**Preventive threshold (risk ≥)**: *Risk threshold* dispatch only; an operating engine becomes a preventive candidate at this 30-cycle failure probability. It can never exceed the grounding threshold.",
      "**Grounding threshold (risk ≥)**: *For high risk* only; at this risk an operating engine is grounded at once and queued ahead of everything else.",
      "**Preventive spend cap / dispatch**: *Optimized* only; the estimated preventive spend (service price × mean preventive job length per start) allowed in one dispatch; tick *unlimited* to remove it.",
    ],
    read: ["Snapshot values: 10 bays, 7 regular / 3 reserved, 10% preventive, 50% grounding, cap 60."],
    caveats: [
      "These are baseline choices, not validated operating targets.",
      "Low preventive thresholds inherit a large backlog at cycle 0 because the replay has no warm-up; see [[caveats.warmup|Cold start]].",
    ],
    related: ["optimizer.page", "landscape.page", "caveats.warmup"],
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
  "project.page": {
    reading: ["gao2026", "aflcmc-cbm", "mitici2023", "saxena2008"],
    title: "Project & data set",
    area: "Project",
    summary:
      "The project behind this app in prose: the question, why it matters, the planned two-stage approach and how the app implements it, followed by a description of the NASA C-MAPSS data with its numbers.",
    source: ["The group's project proposal (15.774 AI for Operations, November 2026) for the question and approach; `tables/subset_inventory.json`, `engine_splits.json` and `replay.json` for every number on the data."],
    related: ["project.mapping", "project.dataset", "pipeline.page"],
    tab: "project",
  },
  "project.why": {
    reading: ["gao2026", "aflcmc-cbm"],
    title: "Why this project",
    area: "Project",
    summary:
      "Maintenance capacity is scarce: servicing too early wastes it, servicing too late risks failures and unavailable aircraft. Predictions of remaining life exist (for example in the Air Force's CBM+ program); the open question is how to act on them when the shop cannot service every engine that needs it.",
    related: ["project.approach", "concept.lens"],
  },
  "project.approach": {
    reading: ["mitici2023", "dejonge2020"],
    title: "Two stages and an evaluation",
    area: "Project",
    summary: "**Predict** remaining useful life and a failure probability, **decide** which engines to service under capacity and budget limits, then **evaluate** the decisions against simpler rules in simulated maintenance scenarios.",
    method: [
      "Prediction is offline: models are trained, calibrated and frozen by the Python CLI.",
      "Decision and evaluation are live: the browser replays the validation fleet under your shop-floor rules and prices, cycle by cycle, for every change.",
    ],
    related: ["pipeline.page", "concept.replay", "sidebar.dispatch"],
  },
  "project.mapping": {
    title: "Proposal → app",
    area: "Project",
    summary: "Each element of the proposal and where it lives in this app. *In the app* means implemented as planned, *Adapted* means implemented with a stated change, *Not in the app* means outside what this app covers.",
    caveats: ["Prices are dimensionless and the shop-floor rules are stylized: the app compares decisions under stated assumptions; it does not estimate savings at a real base."],
    related: ["project.approach", "caveats.page"],
  },
  "project.dataset": {
    reading: ["saxena2008", "nasa-pcoe", "ramasso2014", "arias2021"],
    title: "The C-MAPSS data set",
    area: "Project",
    summary:
      "Simulated run-to-failure histories of commercial turbofan engines from NASA: 709 training engines in four subsets, 160,359 engine-cycle records, each with 3 operational settings and 21 sensors.",
    method: [
      "FD001 and FD003 run at one operating condition, FD002 and FD004 at six; FD001 and FD002 have one fault mode (HPC degradation), FD003 and FD004 two (HPC and fan).",
      "The 707 official test engines are truncated before failure and are not used.",
    ],
    caveats: ["Simulated engines, not military aircraft; a cycle is not a flight hour or a sortie; no maintenance records or costs."],
    related: ["data.page", "project.lifetimes", "project.fleet"],
    tab: "data",
  },
  "project.lifetimes": {
    title: "Lifetimes by subset",
    area: "Project",
    summary: "How many cycles each training engine ran from its first record to failure, per subset: a box (quartiles and median) with one dot per engine.",
    read: ["Two fault modes (FD003, FD004) stretch the right tail: some engines run past 500 cycles. Wide spreads are why the age alone is a weak forecast."],
    related: ["project.dataset", "data.age-curve"],
  },
  "project.fleet": {
    reading: ["sklearn-cv", "cawley2010"],
    title: "From the data set to the replay fleet",
    area: "Project",
    summary: "Engines are split whole into fit, calibration and validation partitions; the validation engines still operating at one drawn inspection become the replay fleet, one engine per aircraft.",
    method: ["Failure counts \"if never serviced\" use each engine's recorded end of life, relative to its inspection."],
    related: ["data.validation-cohort", "concept.replay", "concept.overfitting"],
    tab: "data",
  },
};
