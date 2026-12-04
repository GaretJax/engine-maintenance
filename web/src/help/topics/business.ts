import type { HelpRegistry } from "../types";

/** Business tabs: pipeline overview, scenario studio, parameter landscape, optimizer, my scenarios. */
export const BUSINESS_TOPICS: HelpRegistry = {
  // ── Pipeline overview ─────────────────────────────────────────────────────
  "pipeline.page": {
    title: "Pipeline overview",
    area: "Pipeline overview",
    summary:
      "The path from raw sensor data to shop-floor cost for the working scenario. Five **offline** stages were run once by the Python CLI and frozen into the export; three **live** stages are re-simulated in your browser on every change.",
    source: ["Offline: the CLI snapshot exported by `engine-maintenance export-web`. Live: the in-browser replay."],
    read: ["Click a stage card to open its detail panel. The numbers on the live cards follow the scenario panel."],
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
  "pipeline.decisions": {
    reading: ["dejonge2020"],
    title: "Dispatch decisions",
    area: "Pipeline overview",
    summary: "Which engine occupied which bay, and when, in the first duration draw: the output of the dispatch rule applied to the calibrated risks.",
    read: [
      "Each bar is one job, coloured by why it started: preventive (risk threshold or optimizer), grounded at high risk, or corrective after a failure. Reserved bays are listed below regular ones.",
      "The card value is the mean number of jobs per run over all draws.",
    ],
    related: ["studio.shopfloor", "sidebar.shopfloor"],
    tab: "studio",
  },
  "pipeline.cost": {
    title: "Cost",
    area: "Pipeline overview",
    summary: "Where the engines end up and what the run costs, by driver.",
    method: [
      "The Sankey follows all 132 engines in the first draw, from how they entered the shop (preventive start, grounded, failed) to where they ended (returned to service, in a bay, waiting, still operating).",
      "The waterfall adds the mean maintenance, downtime, failure and idle-bay costs (over all draws) to the total.",
    ],
    caveats: ["Prices are illustrative and dimensionless."],
    related: ["studio.costs", "sidebar.financial"],
    tab: "optimizer",
  },

  // ── Scenario studio ───────────────────────────────────────────────────────
  "studio.page": {
    title: "Scenario studio",
    area: "Scenario studio",
    summary:
      "One configuration, fully simulated: KPIs against a chosen baseline, cost drivers, and the shop floor bay by bay. Every change in the scenario panel re-runs the replay in about a millisecond per draw.",
    source: ["Simulated live in your browser on the frozen validation fleet, with paired duration draws."],
    related: ["concept.replay", "studio.baseline", "concept.paired-draws"],
  },
  "studio.baseline": {
    title: "Baseline",
    area: "Scenario studio",
    summary: "What the KPI deltas (▲▼) compare against. Every baseline shares your shop-floor model, assumptions and prices.",
    method: [
      "**Snapshot parameters**: your forecaster with the CLI's default bays and thresholds.",
      "**Age-only forecast**: your parameters, naive forecaster.",
      "**No-forecast benchmarks**: run to failure, all oldest, random slots (rolling / shared).",
      "**Hindsight bound**: the lowest cost possible with perfect foresight (cost only).",
      "**My saved scenarios**: any saved scenario with the same shop-floor model and prices.",
    ],
    read: ["Deltas are paired means over the same duration draws. Green = better, red = worse."],
    caveats: ["Disabled entries explain why: a different view of reality, or a bound that does not apply."],
    related: ["concept.lens", "concept.references", "concept.hindsight", "concept.paired-draws"],
  },
  "studio.kpi.cost": {
    title: "Total cost (mean)",
    area: "Scenario studio",
    summary: "Mean total cost per replay over the paired duration draws, under your price set.",
    method: ["Service × occupied bay-cycles + setup × starts + downtime × down aircraft-cycles + failure × failures + idle × idle bay-cycles."],
    read: ["Lower is better. With the hindsight baseline, the delta is the gap to the bound and is always ≥ 0."],
    related: ["studio.costs", "sidebar.financial"],
  },
  "studio.kpi.failures": {
    title: "Failures",
    area: "Scenario studio",
    summary: "Mean number of engines that failed in service during the replay, with the worst single draw below.",
    read: [
      "Each failure costs the failure price, takes a longer corrective job (+5 cycles) and keeps the aircraft down while it waits for a bay.",
    ],
    caveats: ["Zero observed failures does not establish zero future risk; it is one validation fleet over a finite replay."],
    related: ["concept.overfitting"],
  },
  "studio.kpi.downtime": {
    title: "Downtime",
    area: "Scenario studio",
    summary: "Share of aircraft-cycles spent out of service: failed and waiting, grounded and waiting, or in a bay.",
    method: ["Downtime % = 100 × down aircraft-cycles / (engines × replay cycles). The subtitle gives the absolute count."],
    read: ["Lower is better. It is the complement of active aircraft-cycles."],
    related: ["studio.kpi.active"],
  },
  "studio.kpi.active": {
    title: "Active aircraft-cycles",
    area: "Scenario studio",
    summary: "Share of aircraft-cycles the fleet was available to fly: 100 − downtime %.",
    read: ["Higher is better. Planned maintenance lowers it a little; failures and queues lower it a lot."],
    related: ["studio.kpi.downtime"],
  },
  "studio.kpi.utilization": {
    reading: ["littles-law"],
    title: "Bay utilization",
    area: "Scenario studio",
    summary: "Share of bay-cycles with a job in progress, over all bays including reserved ones.",
    read: [
      "Neither high nor low is good by itself: high utilization with queues means too few bays; low utilization means paying idle cost for spare capacity, which reserved bays deliberately hold.",
    ],
    related: ["studio.costs"],
  },
  "studio.kpi.preventive": {
    title: "Preventive jobs",
    area: "Scenario studio",
    summary: "Mean number of planned jobs started before failure, including engines grounded at high risk.",
    read: ["More preventive work means fewer failures but more service cost and planned downtime; the right amount depends on prices and forecast quality."],
    related: ["studio.kpi.corrective", "sidebar.parameters"],
  },
  "studio.kpi.corrective": {
    title: "Corrective jobs",
    area: "Scenario studio",
    summary: "Mean number of jobs started after a failure. Each lasts 5 cycles longer than planned work.",
    read: ["It can be lower than failures when failed engines are still waiting for a bay at the end."],
    related: ["studio.kpi.failures"],
  },
  "studio.kpi.waiting": {
    reading: ["littles-law"],
    title: "Waiting at end",
    area: "Scenario studio",
    summary: "Mean number of engines still waiting for a bay when the replay stops: failed or grounded, not yet started.",
    read: [
      "A non-zero value signals a queue: the shop is short of capacity for this workload. Subtitle: mean groundings over the run, and jobs still in a bay at the end.",
    ],
    caveats: ["The replay is finite: unfinished work at the horizon is not priced beyond the last cycle."],
    related: ["studio.shopfloor"],
  },
  "studio.costs": {
    title: "Cost breakdown",
    area: "Scenario studio",
    summary: "Mean cost per run split into maintenance (service + setup), downtime, failures and idle bays, next to the baseline.",
    read: [
      "Shows which driver moves when you change a parameter: more bays trade idle cost for less waiting; a lower threshold trades service cost for fewer failures.",
      "With the hindsight baseline a line marks the bound.",
    ],
    related: ["sidebar.financial", "concept.hindsight"],
  },
  "studio.paired": {
    reading: ["variance-reduction"],
    title: "Paired comparison per draw",
    area: "Scenario studio",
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
      "Pick the draw with the buttons; play or drag the slider to move the playhead. Click a job to jump to it.",
      "The board shows each bay's engine and progress, the queues of failed and grounded engines, and the highest-risk operating engines at that cycle.",
    ],
    read: [
      "Colours: blue preventive, purple grounded at high risk, red corrective; triangles mark failures. Faded jobs finish after the replay ends.",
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
      "With the shop-floor model and prices fixed, map how bays, one other parameter and the forecaster change the outcome. This is the overview for comparing shop-floor parameters.",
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
      "Finds the lowest mean-cost shop-floor parameters for your fixed shop-floor model, prices and forecaster, by simulating every point of a grid. It never chooses the shop model or the forecaster.",
    source: ["Simulated in parallel web workers in your browser; the same engine as the CLI `sweep-maintenance`, which it reproduces exactly."],
    caveats: [
      "Exploratory, not validated: selection and reporting use the same fleet, so the best configuration is optimistically biased.",
    ],
    related: ["concept.overfitting", "landscape.page"],
  },
  "optimizer.space": {
    title: "Search space",
    area: "Optimizer",
    summary: "Ranges for each parameter your shop-floor model uses, as from / to / step, or lists.",
    method: [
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
      "The strip below the KPIs gives the paired cost difference, its range across draws, and how many draws it wins.",
      "**Open in studio** loads it; **Apply & save** also stores it in My scenarios.",
    ],
    caveats: [
      "If the winner sits on the edge of the grid, widen the search before treating it as an optimum.",
      "Winner's curse: expect it to look somewhat worse on new aircraft.",
    ],
    related: ["concept.overfitting", "concept.paired-draws"],
  },
  "optimizer.frontier": {
    reading: ["pareto"],
    title: "Cost vs failures",
    area: "Optimizer",
    summary: "Every tested configuration by mean failures and mean cost; point size grows with total bays.",
    method: [
      "The Pareto frontier keeps configurations that no other beats on all three of total bays, mean failures and mean cost at once.",
    ],
    read: ["Grey points break a constraint. ◆ is your current configuration, the pin the selected best."],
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
    summary: "The 25 cheapest feasible configurations. Click a row to apply it to the scenario.",
    read: ["Many near-equal rows mean a flat landscape: the choice matters little at these prices. Prefer a configuration whose neighbours are also good."],
    related: ["concept.overfitting"],
  },

  // ── My scenarios ──────────────────────────────────────────────────────────
  "library.page": {
    title: "My scenarios",
    area: "My scenarios",
    summary: "Named scenarios saved in this browser's local storage. They survive reloads but stay on this device; export them to move or share.",
    read: ["Scenarios are grouped by shop-floor model and prices; comparisons happen only inside a group."],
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
    summary: "Saved scenarios that share one shop-floor model, assumptions and price set, simulated live and compared on the same draws.",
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
