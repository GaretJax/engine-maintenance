import type { HelpRegistry } from "../types";

/** Business tabs: pipeline overview, scenario studio, parameter landscape, optimizer, my scenarios. */
export const BUSINESS_TOPICS: HelpRegistry = {
  // ── Pipeline overview ─────────────────────────────────────────────────────
  "pipeline.page": {
    title: "Pipeline overview",
    area: "Pipeline overview",
    summary:
      "The path from raw sensor data to shop-floor cost for the working scenario, in five phases: **data preparation** and **modeling** were run once by the Python CLI and frozen into the export; **decision**, **analysis** and **results** are re-simulated in your browser on every change.",
    source: ["Offline: the CLI snapshot exported by `engine-maintenance export-web`. Live: the in-browser replay."],
    read: [
      "Arrows name what flows from one stage to the next; the label between phases is what crosses the boundary (features into the models, probabilities into the replay, events into the cost).",
      "Each stage shows a small live graphic and a ? that explains it; the links in each phase open the tab that explores it.",
    ],
    caveats: ["The data are simulated C-MAPSS engines and the prices are illustrative; read costs as relative, not as real money."],
    related: ["concept.replay", "concept.risk", "concept.lens"],
  },
  "pipeline.raw": {
    reading: ["saxena2008", "nasa-pcoe", "ramasso2014"],
    title: "Raw data: C-MAPSS",
    area: "Pipeline overview",
    summary:
      "NASA's C-MAPSS turbofan simulations, subsets FD001–FD004: 709 training engines run from unknown initial wear to failure, with 3 operating settings and 21 sensors recorded every cycle.",
    source: ["`subset_inventory` from `prepare-data`, which validates and labels the official ZIP."],
    read: [
      "Subsets differ in **operating conditions** (1 or 6 regimes) and **fault modes** (HPC only, or HPC + fan). They are not aircraft types.",
      "Only training files have known failure times, so every later split comes from them. The official test files are stored but not used.",
    ],
    caveats: ["Simulated degradation, not operational maintenance records."],
    related: ["pipeline.split"],
    tab: "data",
  },
  "pipeline.split": {
    reading: ["sklearn-cv", "cawley2010"],
    title: "Engine split",
    area: "Pipeline overview",
    summary:
      "Whole engines, not rows, are assigned to three roles within each subset: **fit** (425) trains the forecasters, **calibration** (142) maps forecasts to probabilities, **validation** (142) is the replay fleet.",
    source: ["`engine_splits` from `build-cohort`; seeded permutation, seed 15774."],
    method: [
      "About 20% of each subset's engines go to calibration and 20% to validation; the rest fit. Splitting by engine keeps an engine's correlated cycles in one role.",
      "Each calibration/validation engine gets one inspection age drawn uniformly in cycles 40–215; draws at or after failure are dropped, leaving 129 calibration and 132 validation inspections.",
    ],
    caveats: ["The validation engines were also used to choose the snapshot's settings, so they are not a clean test set."],
    related: ["concept.overfitting", "pipeline.raw"],
    tab: "data",
  },
  "pipeline.features": {
    reading: ["lei2018", "strobl2007", "sklearn-permutation"],
    title: "Features",
    area: "Pipeline overview",
    summary:
      "What the selected forecaster reads at each cycle. Sensor models use 46 causal features: age, 3 raw settings, 21 regime-normalized sensors and their 2-cycle trailing means. Age only uses the age alone.",
    method: [
      "Sensors are normalized within (subset, rounded operating regime) using fit-engine statistics only.",
      "The 2-cycle window was chosen by grouped CV on fit engines (windows 1–40 compared).",
      "Bars show the selected model's importances for one subset: impurity importance for forests, standardized coefficients for ridge.",
    ],
    caveats: [
      "Impurity importance favours features with many distinct values and splits credit among correlated sensors.",
      "Boosted trees and the neural net export no importances.",
    ],
    related: ["pipeline.model"],
    tab: "models",
  },
  "pipeline.model": {
    reading: ["heimes2008", "esl", "sklearn-ensemble", "sklearn-linear"],
    title: "Forecaster quality",
    area: "Pipeline overview",
    summary:
      "How well each frozen forecaster's calibrated 30-cycle risk predicted failures on the 132 validation inspections, measured by the **Brier score** (mean squared error of the probability; lower is better).",
    source: ["`validation_risk_metrics_30.csv` from `calibrate-risk`."],
    read: [
      "A constant guess at the calibration event rate scores 0.124. Age only scores 0.099; the sensor models 0.026–0.035.",
      "The highlighted bar is the forecaster in your scenario.",
    ],
    caveats: ["Only 19 failures within 30 cycles among 132 inspections: differences between the tree models are within noise. Metrics were not used to retune models."],
    related: ["sidebar.model", "concept.risk"],
    tab: "models",
  },
  "pipeline.calibration": {
    reading: ["niculescu2005", "sklearn-calibration", "brier1950"],
    title: "Calibration curves",
    area: "Pipeline overview",
    summary: "The logistic curves that turn each model's predicted remaining life into the probability of failing within 30 cycles.",
    source: ["`risk_calibration_30.json` from `calibrate-risk`."],
    method: [
      "Probability = logistic(intercept + slope × (RUL − center) / scale), fitted with `LogisticRegression(C=10)` on 129 calibration inspections with 15 events. Subsets are pooled.",
    ],
    read: [
      "Steeper curves separate risky and safe engines more sharply. Where a curve crosses 10% or 50% is the RUL at which that model triggers preventive work or grounding.",
    ],
    caveats: ["One inspection per engine was used for fitting; applying the curve at every replay cycle is an assumption."],
    related: ["concept.risk"],
    tab: "forecasts",
  },
  "pipeline.replay": {
    reading: ["saxena2008", "variance-reduction"],
    title: "Fleet replay",
    area: "Pipeline overview",
    summary: "The 132 validation engines simulated over the replay horizon, here shown as each engine's state per cycle in the first duration draw.",
    read: [
      "Rows are engines sorted by when they would fail untreated. Colours: operating, failed and waiting, grounded and waiting, in a bay, returned to service.",
    ],
    related: ["concept.replay", "studio.timeline"],
    tab: "studio",
  },
  "pipeline.results": {
    title: "Results vs a baseline",
    area: "Pipeline overview",
    summary: "The bottom line of the working scenario: total cost, fleet availability and failures, against a baseline that uses no forecast (or the age-only forecast) on the same aircraft and duration draws.",
    method: [
      "**Cost reduction** = 1 − scenario total cost / baseline total cost, means over the paired draws. **Fleet availability** is the share of aircraft-cycles in service; its change is in percentage points. **Failures** are means over draws, so they can be fractional.",
      "The baselines: *Run to failure* (only failed engines are serviced), *Oldest first* (free bays go to the oldest operating engines), *Random slots* (a seeded lottery) and *Age-only forecast* (your shop-floor rules, but with the naive forecast). The three benchmarks run rolling dispatch on shared bays with your number of bays.",
      "For every cost driver and operational measure, use the Dashboard with the same baseline: it adds tornado charts of what changed.",
    ],
    read: ["Run to failure answers *what does maintenance planning buy at all*; the age-only forecast answers *what do the sensors add*."],
    caveats: ["Exploratory: the same 132 engines were used to choose the models, so the gains are optimistic (winner's curse)."],
    related: ["dashboard.tornado", "concept.references", "dashboard.forecasters"],
    tab: "dashboard",
  },
  "pipeline.cost": {
    title: "Analysis: pricing the replay",
    area: "Pipeline overview",
    summary: "Every replayed cycle is priced with the financial model: maintenance (bay service and job setup), downtime, failures and idle bays. The links open the pages that compare and optimize.",
    method: [
      "Each cost driver is a quantity counted in the replay times its price: busy bay-cycles × service price, job starts × setup price, aircraft-cycles out of service × downtime price, in-service failures × failure price, empty bay-cycles × idle price. Totals are means over the paired duration draws.",
      "The cost by driver is on the Dashboard (Cost breakdown); where the engines end up is in the Scenario studio.",
    ],
    caveats: ["Prices are illustrative and dimensionless."],
    related: ["dashboard.costs", "sidebar.financial"],
    tab: "optimizer",
  },

  // ── Dashboard ─────────────────────────────────────────────────────────────
  "dashboard.page": {
    title: "Dashboard",
    area: "Dashboard",
    summary:
      "The working scenario's business results on one page: cost, failures, downtime, availability, bay utilization and maintenance activity, each against the baseline you pick.",
    source: ["Simulated live in your browser on the frozen validation fleet: every number is a mean over the paired service-duration draws."],
    read: [
      "Headline tiles first, then where downtime comes from, how the bays were used, what drives cost and what the shop did. The table at the bottom lists every KPI with its range across draws.",
      "Deltas (▲▼) are scenario minus baseline on identical draws: green is better, red is worse, grey has no better direction.",
    ],
    caveats: [
      "Exploratory: the replay fleet was also used to choose forecasters and settings, so results are optimistic (winner's curse).",
      "Baselines from another shop-floor model or price set are disabled: those are different views of reality, not alternatives.",
    ],
    related: ["studio.baseline", "concept.lens", "concept.paired-draws", "concept.overfitting"],
    tab: "studio",
  },
  "dashboard.forecasters": {
    reading: ["dejonge2020", "smith2006", "cawley2010"],
    title: "Forecasters and no-forecast benchmarks",
    area: "Dashboard",
    summary:
      "The final cost of every forecaster under your working scenario, next to three dispatch rules that use no forecast: **Run to failure** (only failed engines), **All oldest** (fill free bays by operating age) and **Random slots** (a seeded lottery).",
    source: ["Simulated live: 6 forecasters + 3 benchmarks, each over the same paired duration draws."],
    method: [
      "Forecasters keep your shop-floor model, policy, prices and parameters; only the risk forecast changes.",
      "Benchmarks run rolling dispatch on shared bays with your bay count, your prices and your replay assumptions.",
    ],
    read: [
      "The gap between a forecaster and the best benchmark is what forecasting buys on this shop floor. The gap between forecasters shows whether better validation scores translate into lower cost.",
      "Bars split cost into maintenance, downtime, failures and idle bays; benchmark bars are paler. With the hindsight baseline selected, a dashed line marks the cost bound.",
      "**Use** switches your working scenario to that forecaster.",
      "The **Relative to a baseline** tab picks one row (a forecaster or a no-forecast benchmark) as the baseline, which sits at 0, and shows every other row's mean total cost as a % change from it, most negative first: green rows are cheaper. It starts from the Dashboard baseline when that is the age-only forecast or a benchmark, else from the age-only forecast.",
    ],
    caveats: [
      "Exploratory: the same fleet was used to choose and to report, so the cheapest row is optimistic (winner's curse).",
      "Benchmarks are dispatch-rule references, not alternative shop-floor models; *Age only* is a forecaster and differs from *All oldest*.",
    ],
    related: ["concept.references", "concept.overfitting", "landscape.models", "studio.baseline"],
    tab: "landscape",
  },
  "dashboard.kpi.jobs": {
    title: "Maintenance jobs",
    area: "Dashboard",
    summary: "Mean number of jobs started during the replay: preventive (before failure, including grounded engines) plus corrective (after a failure).",
    read: [
      "Neither more nor fewer is good by itself. More preventive jobs buy fewer failures with service cost and planned downtime; corrective jobs are what is left.",
    ],
    related: ["dashboard.kpi.preventive", "dashboard.kpi.corrective", "dashboard.activity"],
  },
  "dashboard.downtime": {
    reading: ["littles-law"],
    title: "Where the downtime comes from",
    area: "Dashboard",
    summary: "Down aircraft-cycles split by reason: waiting for a bay after a failure, grounded at high risk and waiting for a bay, or in a bay being serviced.",
    method: ["Down aircraft-cycles = failed waiting + grounded waiting + in-bay cycles, summed over all aircraft and cycles, mean over draws."],
    read: [
      "Waiting cycles are the avoidable part: they shrink with more bays or earlier preventive work. In-bay cycles are the price of doing maintenance at all.",
      "A large *grounded* share means the grounding threshold sends engines to a queue faster than bays free up.",
    ],
    related: ["dashboard.kpi.downtime", "dashboard.capacity", "sidebar.parameters"],
  },
  "dashboard.capacity": {
    reading: ["littles-law"],
    title: "Bay capacity",
    area: "Dashboard",
    summary: "How the available bay-cycles (bays × replay cycles) were used: busy with an aircraft, idle regular bays, idle reserved bays.",
    method: ["Bay utilization = busy bay-cycles / (bays × cycles). Shares are of each run's own capacity, so scenarios with different bay counts compare fairly."],
    read: [
      "Idle reserved capacity is deliberate: those bays wait for failures. Idle regular capacity next to long waiting queues points to a dispatch rule that is too cautious, or to batch timing.",
    ],
    caveats: ["Idle bay-cycles are priced at the idle price; with a zero idle price spare capacity looks free."],
    related: ["dashboard.kpi.utilization", "dashboard.downtime", "sidebar.shopfloor"],
  },
  "dashboard.activity": {
    title: "Maintenance activity",
    area: "Dashboard",
    summary: "What the shop did and what was left at the end: preventive jobs (and how many of them were groundings), corrective jobs, jobs completed, and aircraft still in a bay or waiting when the replay stops.",
    read: [
      "Jobs started = completed + still in a bay at the end. Failures not yet in a bay appear as *failed, waiting at end*.",
      "Each aircraft gets at most one job in the replay: after maintenance it returns to service protected for the rest of the run.",
    ],
    caveats: ["Work in progress at the horizon is not priced beyond the last cycle."],
    related: ["dashboard.kpi.preventive", "dashboard.kpi.corrective", "dashboard.kpi.waiting", "concept.replay"],
  },
  "dashboard.table": {
    title: "All KPIs",
    area: "Dashboard",
    summary: "Every replay metric for the working scenario, its range across duration draws, the baseline and the paired difference.",
    read: [
      "A narrow range means the result barely depends on how long jobs take; a wide one means a few draws drive the mean.",
      "Colours on Δ follow each KPI's better direction; utilization, job counts and reserved idle time have none.",
    ],
    caveats: ["Ranges reflect job-duration draws on one fleet, not new fleets or new failures."],
    related: ["concept.paired-draws", "dashboard.paired"],
  },

  // ── Scenario studio ───────────────────────────────────────────────────────
  "studio.page": {
    title: "Scenario studio",
    area: "Scenario studio",
    summary:
      "One configuration on the shop floor: which aircraft is in which bay and when, fleet status over time and where every aircraft ended up. The KPIs for the same scenario are on the Dashboard.",
    source: ["Simulated live in your browser on the frozen validation fleet, with paired duration draws."],
    related: ["concept.replay", "studio.baseline", "concept.paired-draws"],
  },
  "studio.baseline": {
    title: "Baseline",
    area: "Scenario studio",
    summary: "What the KPI deltas (▲▼) compare against. Every baseline shares your service schedule, assumptions and prices.",
    method: [
      "**Snapshot parameters**: your policy and forecaster with the CLI's default bays and thresholds.",
      "**Age-only forecast**: your parameters, naive forecaster.",
      "**Other dispatch / reservation, same parameters**: each other policy of your schedule with your forecaster and parameters (a reserved policy without a valid split uses 70% regular bays).",
      "**No-forecast benchmarks**: run to failure, all oldest, random slots (rolling / shared).",
      "**Hindsight bound**: the lowest cost possible with perfect foresight (cost only).",
      "**My saved scenarios**: any saved scenario with the same schedule, assumptions and prices, whatever its policy.",
    ],
    read: ["Deltas are paired means over the same duration draws. Green = better, red = worse."],
    caveats: ["Disabled entries explain why: a different view of reality, or a bound that does not apply."],
    related: ["concept.lens", "concept.references", "concept.hindsight", "concept.paired-draws"],
  },
  "dashboard.kpi.cost": {
    title: "Total cost",
    area: "Dashboard",
    summary: "Mean total cost per replay over the paired duration draws, under your price set.",
    method: ["Service × occupied bay-cycles + setup × starts + downtime × down aircraft-cycles + failure × failures + idle × idle bay-cycles."],
    read: ["Lower is better. With the hindsight baseline, the delta is the gap to the bound and is always ≥ 0."],
    related: ["dashboard.costs", "sidebar.financial"],
  },
  "dashboard.kpi.failures": {
    title: "Failures",
    area: "Dashboard",
    summary: "Engines that failed in service during the replay, as a **mean over the paired duration draws**, with the range of whole-number counts per draw below.",
    method: [
      "The replay is run once per duration draw (10 by default). In each draw the count is a whole number; the KPI is their mean, so 1.3 means, for example, three draws with 2 failures and seven with 1.",
      "Counts differ between draws because job lengths differ: a bay that frees up a cycle later can be the difference between servicing an engine and seeing it fail.",
    ],
    read: [
      "Each failure costs the failure price, takes a longer corrective job (+5 cycles) and keeps the aircraft down while it waits for a bay.",
    ],
    caveats: ["Zero observed failures does not establish zero future risk; it is one validation fleet over a finite replay."],
    related: ["concept.overfitting"],
  },
  "dashboard.tornado": {
    title: "What changed vs the baseline",
    area: "Dashboard",
    summary: "Two tornado charts of the differences between the baseline and the working scenario, on the same paired draws: one bar per item, largest change at the top.",
    method: [
      "**Cost drivers** are in cost units (mean per run): bay service (busy bay-cycles × service price), job setup, downtime, failures and idle bays. They add up to the change in total cost shown above the chart.",
      "**Operations** are in % of the baseline value. An item that was zero in the baseline shows *new* and a pale bar capped at +200%; items that are zero in both are left out.",
      "Each axis label shows *baseline → scenario*. Green is an improvement, red a deterioration; grey items (busy bay-cycles, preventive jobs, groundings, idle reserved capacity) have no better direction on their own.",
    ],
    read: ["Read the cost chart first: it shows which part of the bill moved, then the operations chart shows why (more failures, longer waits, more or fewer jobs)."],
    caveats: ["Counts are means over draws; a change of 0.3 failures is a change in the average, not in any single run."],
    related: ["dashboard.costs", "dashboard.table", "studio.baseline", "optimizer.changes"],
  },
  "dashboard.kpi.downtime": {
    title: "Downtime",
    area: "Dashboard",
    summary: "Aircraft-cycles spent out of service: failed and waiting, grounded and waiting, or in a bay.",
    method: ["One aircraft out of service for one cycle is one aircraft-cycle. Downtime % = 100 × down aircraft-cycles / (aircraft × replay cycles)."],
    read: ["Lower is better. It is the complement of active aircraft-cycles."],
    related: ["dashboard.kpi.availability"],
  },
  "dashboard.kpi.availability": {
    title: "Fleet availability",
    area: "Dashboard",
    summary: "Share of aircraft-cycles the fleet was available to fly: 100 − downtime %. The subtitle converts it into the average number of aircraft flying.",
    read: ["Higher is better. Planned maintenance lowers it a little; failures and queues lower it a lot."],
    related: ["dashboard.kpi.downtime"],
  },
  "dashboard.kpi.utilization": {
    reading: ["littles-law"],
    title: "Bay utilization",
    area: "Dashboard",
    summary: "Share of bay-cycles with a job in progress, over all bays including reserved ones.",
    read: [
      "Neither high nor low is good by itself: high utilization with queues means too few bays; low utilization means paying idle cost for spare capacity, which reserved bays deliberately hold.",
    ],
    related: ["dashboard.costs"],
  },
  "dashboard.kpi.preventive": {
    title: "Preventive jobs",
    area: "Dashboard",
    summary: "Mean number of planned jobs started before failure, including engines grounded at high risk.",
    read: ["More preventive work means fewer failures but more service cost and planned downtime; the right amount depends on prices and forecast quality."],
    related: ["dashboard.kpi.corrective", "sidebar.parameters"],
  },
  "dashboard.kpi.corrective": {
    title: "Corrective jobs",
    area: "Dashboard",
    summary: "Mean number of jobs started after a failure. Each lasts 5 cycles longer than planned work.",
    read: ["It can be lower than failures when failed engines are still waiting for a bay at the end."],
    related: ["dashboard.kpi.failures"],
  },
  "dashboard.kpi.waiting": {
    reading: ["littles-law"],
    title: "Waiting at end",
    area: "Dashboard",
    summary: "Mean number of engines still waiting for a bay when the replay stops: failed or grounded, not yet started.",
    read: [
      "A non-zero value signals a queue: the shop is short of capacity for this workload. Subtitle: mean groundings over the run, and jobs still in a bay at the end.",
    ],
    caveats: ["The replay is finite: unfinished work at the horizon is not priced beyond the last cycle."],
    related: ["studio.shopfloor"],
  },
  "dashboard.costs": {
    title: "Cost breakdown",
    area: "Dashboard",
    summary: "Mean cost per run split into maintenance (service + setup), downtime, failures and idle bays, next to the baseline.",
    read: [
      "Shows which driver moves when you change a parameter: more bays trade idle cost for less waiting; a lower threshold trades service cost for fewer failures.",
      "With the hindsight baseline a line marks the bound.",
    ],
    related: ["sidebar.financial", "concept.hindsight"],
  },
  "dashboard.paired": {
    reading: ["variance-reduction"],
    title: "Paired comparison per draw",
    area: "Dashboard",
    summary: "Your scenario's cost and the baseline's cost in each duration draw, on identical engines and job durations.",
    read: ["Consistent gaps across draws are more convincing than a mean difference driven by one draw."],
    caveats: ["The spread shows sensitivity to job durations, not to new fleets."],
    related: ["concept.paired-draws"],
  },
  "studio.shopfloor": {
    reading: ["littles-law"],
    title: "Shop floor",
    area: "Scenario studio",
    summary: "The bays over time for one duration draw: a Gantt chart of jobs and a snapshot board at the playhead.",
    method: [
      "**Duration draw** buttons pick which of the paired draws is shown (job lengths differ between draws, so the schedule does too). **▶ Play** animates the playhead; the slider (t = cycle) moves it by hand. Click a job in the Gantt chart to jump to its start.",
      "The board shows each bay at the playhead (regular bays first, then reserved), with its engine and job progress, and three lists: **Failed, waiting for a bay**, **Grounded, waiting** and **Highest-risk operating (forecast)**, the engines dispatch would consider next.",
    ],
    read: [
      "Colours: blue preventive, purple grounded at high risk, red corrective; triangles mark failures. Faded jobs finish after the replay ends (\"In bay at end\"); the others end with the aircraft *Returned to service*.",
      "What is shown follows the [[sidebar.shopfloor|shop-floor model]]: under *Batch reviews* jobs start in steps at review cycles; under *Rolling* a freed bay is refilled at once.",
    ],
    related: ["sidebar.shopfloor", "concept.replay"],
  },
  "studio.states": {
    title: "Fleet status over time",
    area: "Scenario studio",
    summary: "How many aircraft are in each state at every cycle of the selected draw.",
    read: ["Growing red or orange bands mean queues of failed or grounded aircraft; the grey band is aircraft returned to service and protected for the rest of the run."],
    related: ["studio.timeline"],
  },
  "studio.outcomes": {
    title: "Where the aircraft ended up",
    area: "Scenario studio",
    summary: "A Sankey of all 132 aircraft in the selected draw: whether they were serviced before failing, failed, and how each path ended.",
    read: [
      "Left: how each aircraft entered the shop (preventive start, grounded, failed) or not. Right: its state at the end (returned to service, in a bay, waiting, still operating). Each aircraft has at most one job.",
    ],
    related: ["studio.states"],
  },
  "studio.timeline": {
    title: "Fleet timeline",
    area: "Scenario studio",
    summary: "Every aircraft × cycle: either its state or the selected forecaster's 30-cycle risk.",
    read: [
      "Rows are sorted by untreated failure time (hindsight, for display only). In *Forecast risk* mode, darker cells are riskier; an engine should be serviced before its row reaches the failure tick.",
    ],
    caveats: ["Sorting by failure time uses information dispatch never has."],
    related: ["concept.risk", "studio.states"],
    tab: "forecasts",
  },

  // ── Parameter landscape ───────────────────────────────────────────────────
  "landscape.page": {
    title: "Parameter landscape",
    area: "Parameter landscape",
    summary:
      "With the shop-floor model, policy and prices fixed, map how bays, one other parameter and the forecaster change the outcome. This is the overview for comparing shop-floor parameters; to compare policies, use a policy baseline on the Dashboard or tick several policies in the Optimizer.",
    source: ["Every cell is a full paired replay, run in parallel web workers in your browser."],
    read: ["Click any heatmap cell to load that configuration into the scenario."],
    caveats: ["Differences between neighbouring cells are often within draw-to-draw noise; read the shape of the landscape, not single cells."],
    related: ["concept.overfitting", "concept.lens", "optimizer.page"],
  },
  "landscape.models": {
    reading: ["dejonge2020"],
    title: "Forecasters at the current parameters",
    area: "Parameter landscape",
    summary:
      "All six forecasters under your exact shop-floor model, prices and parameters, plus the three no-forecast benchmarks. Only the forecast driving dispatch changes.",
    method: ["Δ vs selected is the paired mean difference to your scenario's forecaster over the same duration draws."],
    read: [
      "Pick the metric with the selector. Grey bars are benchmarks. Click a forecaster to select it.",
      "A forecaster that wins at these parameters may lose at others; check the heatmaps.",
    ],
    caveats: ["Rankings on 132 engines are uncertain; see the Forecast models tab for out-of-sample metrics."],
    related: ["sidebar.model", "concept.references"],
  },
  "landscape.sweep": {
    reading: ["smith2006", "cawley2010"],
    title: "Sweep settings",
    area: "Parameter landscape",
    summary: "The grid to simulate: forecasters × total bays × one other applicable parameter. Parameters not swept keep the scenario's values.",
    method: [
      "Only parameters your shop-floor model uses can be the second axis. Thresholds are kept consistent (preventive ≤ grounding).",
      "For reserved shops, the regular share is converted to whole bays; combinations with no regular or no reserved bay are skipped.",
    ],
    read: ["The estimate shows replays and expected time. Runs can be cancelled."],
    related: ["sidebar.parameters"],
  },
  "landscape.heatmaps": {
    title: "Heatmaps",
    area: "Parameter landscape",
    summary: "One panel per forecaster, bays on the x-axis and the swept parameter on the y-axis, coloured by the selected metric on a shared scale.",
    read: [
      "Lighter is better. ★ is the best cell in each panel, ◆ your current scenario. “Grid edge” warns that the best cell sits on the boundary of the searched range.",
      "The colour scale is clipped at the 85th percentile so a few very bad small shops do not wash out the rest; hover for exact values.",
    ],
    caveats: ["A best cell is the lowest of many noisy means on one fleet (winner's curse)."],
    related: ["concept.overfitting", "landscape.envelope"],
  },
  "landscape.envelope": {
    reading: ["pareto"],
    title: "Capacity envelope",
    area: "Parameter landscape",
    summary: "For each bay count, the best value of the metric over the swept parameter, one line per forecaster.",
    read: [
      "Where the line flattens, extra bays stop paying off under these prices. A gap between lines is the value of a better forecast at that capacity.",
    ],
    caveats: ["Each point picks its own best parameter value, so the line is optimistic in the same way as the best cell."],
    related: ["optimizer.capacity"],
  },

  // ── Optimizer ─────────────────────────────────────────────────────────────
  "optimizer.page": {
    reading: ["smith2006"],
    title: "Optimizer",
    area: "Optimizer",
    summary:
      "Finds the lowest mean-cost shop-floor parameters, and optionally the policy (preventive dispatch and bay reservation), for your fixed schedule, assumptions, prices and forecaster, by simulating every point of a grid. It never changes the schedule or the forecaster.",
    source: ["Simulated in parallel web workers in your browser; the same engine as the CLI `sweep-maintenance`, which it reproduces exactly."],
    caveats: [
      "Exploratory, not validated: selection and reporting use the same fleet, so the best configuration is optimistically biased.",
      "Searching more policies multiplies the number of configurations, and with it the winner's curse.",
    ],
    related: ["concept.overfitting", "landscape.page", "concept.lens"],
  },

  "optimizer.space": {
    title: "Search space",
    area: "Optimizer",
    summary: "The policies to search and ranges for each parameter they use, as from / to / step, or lists.",
    method: [
      "**Policies**: your current dispatch · reservation is always searched; tick others from the same schedule to compare them. Each policy is searched over the parameters it uses (for example the spend cap only for optimized dispatch).",
      "Configurations are deduplicated the way the CLI does: shares mapping to the same whole number of regular bays count once, and splits that leave a pool empty are skipped.",
      "“Refine around best” narrows the ranges around the current winner with finer steps.",
    ],
    read: ["Start coarse, then refine. The counter shows configurations × draws and an estimated run time."],
    related: ["sidebar.parameters"],
  },
  "optimizer.constraints": {
    title: "Constraints",
    area: "Optimizer",
    summary: "Conditions a configuration must meet to be eligible. The objective is the lowest mean total cost; ties go to fewer bays, then fewer failures (as in the CLI).",
    method: [
      "By default mean failures must not exceed your current configuration's, the CLI's illustrative filter.",
      "Optional caps: total bays, failures in the worst draw, minimum active-cycle %.",
    ],
    caveats: ["The failure cap is an illustration, not a proposed operational failure limit."],
    related: ["optimizer.best"],
  },
  "optimizer.best": {
    reading: ["smith2006", "cawley2010"],
    title: "Lowest mean-cost tested configuration",
    area: "Optimizer",
    summary: "The winner among tested configurations that satisfy the constraints, compared with your current configuration on the same draws.",
    read: [
      "The table gives each parameter as *selected → optimized*; the KPIs show the optimized value with its change from your selected configuration.",
      "The strip below the KPIs gives the paired cost difference, its range across draws, and how many draws it wins.",
      "**Open in studio** loads it; **Apply & save** also stores it in My scenarios.",
    ],
    caveats: [
      "If the winner sits on the edge of the grid, widen the search before treating it as an optimum.",
      "Winner's curse: expect it to look somewhat worse on new aircraft.",
    ],
    related: ["concept.overfitting", "concept.paired-draws"],
  },
  "optimizer.changes": {
    title: "Selected → optimized",
    area: "Optimizer",
    summary: "What would change if you replaced the parameters in the scenario panel (selected) with the lowest-cost tested configuration (optimized).",
    method: [
      "**Parameters**: each shop-floor parameter the policy uses, selected → optimized; changed values are highlighted, unchanged ones are grey.",
      "**Tornados**: the same comparison as on the Dashboard, with the selected configuration as the baseline: cost drivers in cost units and operations in % change, on the same paired draws.",
    ],
    read: ["A large saving that comes mostly from one driver (for example idle bays after removing bays) is only as good as that driver's price."],
    caveats: ["Both sides use the same shop-floor model, prices and forecaster; only the parameters differ."],
    related: ["optimizer.best", "dashboard.tornado", "sidebar.parameters"],
  },
  "optimizer.frontier": {
    reading: ["pareto"],
    title: "Cost vs failures",
    area: "Optimizer",
    summary: "Every tested configuration by mean failures and mean cost; point size grows with total bays.",
    method: [
      "The frontier is drawn on the two axes of the chart: among the configurations that meet your limits, it keeps those that no other matches on both mean failures and mean cost while beating it on one. The step line reads as *the lowest mean cost you can reach with at most this many failures*.",
      "**Best** is the cheapest configuration that meets your limits (ties: fewer bays, then fewer failures). It is always the lowest point of the frontier; the other frontier points trade a higher cost for fewer failures.",
      "Total bays are not part of this frontier; the *Cost of capacity* chart shows that trade-off.",
    ],
    read: ["Grey points break a constraint and never sit on the frontier. Light-blue points are feasible but beaten on both axes. ◆ is your current configuration, the large green dot the selected best."],
    caveats: ["The frontier is specific to these prices and this shop-floor model; recompute it when either changes."],
    related: ["optimizer.capacity"],
  },
  "optimizer.capacity": {
    reading: ["huangfu2018", "littles-law"],
    title: "Cost of capacity",
    area: "Optimizer",
    summary: "For each total bay count, the lowest feasible mean cost (solid) and lowest unconstrained cost (dashed), with failures at the feasible best below.",
    read: ["Shows how much each extra bay saves, and where adding bays stops reducing failures."],
    caveats: ["Idle cost is not the price of buying or staffing a bay; no capacity investment follows from this chart."],
    related: ["landscape.envelope"],
  },
  "optimizer.table": {
    title: "Best tested configurations",
    area: "Optimizer",
    summary: "The 25 cheapest feasible configurations, with their policy when more than one was searched. Click a row to apply it (policy and parameters) to the scenario; — marks a parameter that row's policy does not use.",
    read: ["Many near-equal rows mean a flat landscape: the choice matters little at these prices. Prefer a configuration whose neighbours are also good."],
    related: ["concept.overfitting"],
  },

  // ── My scenarios ──────────────────────────────────────────────────────────
  "library.page": {
    title: "My scenarios",
    area: "My scenarios",
    summary: "Named scenarios saved in this browser's local storage. They survive reloads but stay on this device; export them to move or share.",
    read: ["Scenarios are grouped by service schedule, assumptions and prices; comparisons happen only inside a group, where policies, parameters and forecasters may differ."],
    caveats: ["Clearing site data or a private window removes them. Export a backup if they matter."],
    related: ["concept.lens", "library.group"],
  },
  "library.working": {
    title: "Working scenario",
    area: "My scenarios",
    summary: "The scenario currently loaded in the business tabs. Save it as a new named scenario, or overwrite the one it was loaded from.",
    related: ["sidebar.working"],
  },
  "library.group": {
    title: "Scenario group",
    area: "My scenarios",
    summary: "Saved scenarios that share one service schedule, assumptions and price set, simulated live and compared on the same draws. Their policies (dispatch and reservation) may differ.",
    read: [
      "Bars compare mean cost and failures; Δ best is the gap to the cheapest in the group. **Baseline** makes a scenario the comparison point in the Scenario studio (only possible within the working scenario's group).",
    ],
    caveats: ["These numbers come from the 132 validation engines also used to tune the snapshot; small differences are not evidence of a better configuration."],
    related: ["concept.lens", "studio.baseline"],
  },
  "library.io": {
    title: "Import and export",
    area: "My scenarios",
    summary: "Move scenarios between browsers as a JSON file: Export all downloads every saved scenario; Import adds scenarios from a file or pasted JSON.",
    read: ["Imported scenarios are added with new ids, never overwriting existing ones. Entries with unknown forecasters or shop models are skipped."],
    related: ["library.page"],
  },
};
