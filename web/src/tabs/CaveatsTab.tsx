/** Every retained warning and method note, organized by where it bites. */
import type { ReactNode } from "react";
import { Card, Caveat, PageHeader } from "../components/ui";
import { useData } from "../data/DataContext";
import { fmt } from "../theme";
import { WarmupText } from "../components/WarmupNote";
import { CALIBRATION_CAVEATS } from "./ds/Calibration";
import { WINDOW_WARNING } from "./ds/common";
import { CV_WINNER_CAVEAT, DELTA_CAVEAT } from "./ds/HyperGrids";

interface Group {
  id: string;
  title: string;
  icon: string;
  items: ReactNode[];
}

function Item({ children, tag }: { children: ReactNode; tag?: "cli" | "warn" }) {
  return (
    <li className="flex gap-2 text-sm leading-relaxed text-slate-700">
      <span className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${tag === "warn" ? "bg-amber-500" : tag === "cli" ? "bg-red-500" : "bg-slate-400"}`} />
      <div className="min-w-0">{children}</div>
    </li>
  );
}

export function CaveatsTab() {
  const { bundle } = useData();
  const m = bundle.manifest;
  const s = m.scenario;
  const c = s.costs;

  const groups: Group[] = [
    {
      id: "data",
      title: "Data boundaries",
      icon: "◇",
      items: [
        <>
          NASA C-MAPSS FD001–FD004 are <b>simulated</b> turbofan degradation histories, not operational maintenance records. No real-aircraft data
          are used.
        </>,
        <>Subsets denote operating conditions (1 or 6) and fault modes (HPC, or HPC + fan) — not aircraft types or complexity.</>,
        <>
          Splits are by <b>whole engine</b> within each subset (seed 15774): 425 fit, 142 calibration, 142 validation. Highly correlated cycles of
          one engine never cross partitions. The seed is for reproducibility, not selected performance.
        </>,
        <>
          Inspection ages are one seeded uniform draw in cycles 40–215 per calibration/validation engine — an illustrative mix of service ages, not an
          observed arrival distribution. 23 of 284 draws fell at or after failure and were dropped (not redrawn): 129 calibration and 132 validation
          inspections remain.
        </>,
        <>
          The 707 official test trajectories are truncated and are not used for selection, calibration, validation, replay or sweep. No fresh,
          independent replay fleet exists in this pipeline.
        </>,
        <>
          Labels are uncapped: <code>rul = last_cycle − cycle</code>. Engine IDs repeat across subsets; an engine key is (subset, engine_id).
        </>,
        <>
          <code>All</code> rows in scorecards are pooled over individual inspections, never an average of the subset rows.
        </>,
      ],
    },
    {
      id: "selection",
      title: "Selection and overfitting",
      icon: "⚠",
      items: [
        <span key="w">
          <b>{WINDOW_WARNING.split(":")[0]}:</b>
          {WINDOW_WARNING.slice(WINDOW_WARNING.indexOf(":") + 1)}
        </span>,
        <>
          {CV_WINNER_CAVEAT} {DELTA_CAVEAT}
        </>,
        <>
          Hyperparameters were chosen within subset by grouped 3-fold CV on fit engines only; there is no validation-selected hybrid. Validation
          metrics were not used to retune any model. Winners on the edge of a grid (e.g. depth 6, 31 leaves) are not estimated optima.
        </>,
        <>
          <b>Sweep limitation (CLI text, verbatim):</b> {m.limitation}
        </>,
        <>
          Optimizer winner&apos;s curse: when one validation fleet is used both to search configurations and to report the best one, the reported
          cost is optimistic. More paired duration draws do not add independent fleets.
        </>,
        <>Zero observed failures in a replay does not establish zero future risk.</>,
        <>
          Paired draws reduce noise when comparing configurations on the same fleet; they quantify sensitivity to job durations conditional on this
          roster, not transfer to another fleet.
        </>,
        <>
          The sweep grid (5, 7, 10, 12, 15 bays; example splits and thresholds) is not exhaustive. A best point at the edge of the grid — such as a
          95% grounding threshold — is not an estimated optimum. Where capacity and threshold change together, the comparison does not isolate either
          effect.
        </>,
        <>The sweep&apos;s candidate filter (no more bays or mean failures than the baseline) is illustrative, not an operational failure limit.</>,
      ],
    },
    {
      id: "calibration",
      title: "Forecasts and calibration",
      icon: "∿",
      items: [
        <>
          Point RUL (<code>*_rul</code>, cycles) and failure probability (<code>*_risk</code>) are different outputs. The event is actual RUL ≤{" "}
          {m.risk_horizon} cycles — an illustrative near-term window unrelated to the {s.cycles}-cycle replay length.
        </>,
        ...CALIBRATION_CAVEATS.map((t) => <>{t}</>),
        <>
          One logistic curve per forecast, fit on the 129 calibration inspections (15 events) with <code>C=10</code> (fixed, not tuned). Subsets are
          pooled because per-subset event counts are too sparse.
        </>,
        <>
          Reliability bins use edges 0, 10, 25, 50, 75, 100%; empty bins are omitted. 95% Wilson intervals describe observed bin rates, not
          confidence in an individual engine&apos;s prediction.
        </>,
        <>The same numerical risk threshold implies a different RUL cutoff for each model.</>,
        <>
          The age-baseline&apos;s empirical <code>age_failure_prob</code> is not the logistic <code>age_risk</code> used for dispatch; its standard
          deviation describes remaining-life variability, not forecast uncertainty. Unsupported ages use a zero-RUL fallback.
        </>,
        <>
          Neural training-loss traces are in standardized target units on training data — an optimization diagnostic, not a generalization metric.
        </>,
        <>Boosted trees and the neural net export no feature importances; none are shown or approximated.</>,
      ],
    },
    {
      id: "dispatch",
      title: "Dispatch order rules",
      icon: "⇄",
      items: [
        <>
          Nine shop policies: batch threshold, rolling threshold and rolling optimized, each with shared bays, bays reserved for failures, or bays
          reserved for failures or grounded high-risk engines. Batch-optimized is not offered.
        </>,
        <>
          Each cycle: completions, then observed failures. In high-risk policies engines at or above the grounding threshold (
          {fmt.prob(s.urgent_risk)}) are grounded immediately, even between batch reviews.
        </>,
        <>
          On dispatch cycles grounded jobs go first (by risk at grounding, then time grounded, then engine order), using reserved bays first and
          spilling into regular. Ordinary preventive jobs use only free regular bays, by risk (threshold {fmt.prob(s.regular_risk)}) or optimized
          selection. Failed jobs use remaining reserved then regular bays, earliest failure first. Jobs are nonpreemptive.
        </>,
        <>
          Batch starts at cycle 0 and every {s.review_interval} cycles; rolling and optimized may start on any pre-endpoint cycle.
        </>,
        <>
          Optimized dispatch maximizes expected savings <code>p × (failure + service × mean corrective duration) − service × mean preventive duration</code>{" "}
          over free regular bays under an estimated spend cap of {s.preventive_budget_per_dispatch ?? "∞"} per dispatch. No future sensors, durations
          or failure times enter.
        </>,
        <>
          No-forecast references (all oldest, run to failure, random slots) run rolling/shared. They are benchmarks, not forecast choices; age-only
          forecasts differ from &ldquo;all oldest&rdquo;.
        </>,
      ],
    },
    {
      id: "replay",
      title: "Replay assumptions",
      icon: "↻",
      items: [
        <>
          The clock is in <b>cycles</b>, not days; one engine stands for one aircraft.
        </>,
        <>
          One job per engine: once serviced, an engine returns protected for the rest of the replay. Repeat repairs, parts logistics and shifts are
          excluded.
        </>,
        <>
          <b>Cold start (warm-up not modelled).</b> <WarmupText />
        </>,
        <>
          The replay is a finite {s.cycles}-cycle horizon, not a steady state. Events at cycle {s.cycles} are counted; no work starts there. A longer
          horizon makes much of the fleet finish.
        </>,
        <>
          Grounded, failed or in-service engines do not accumulate operating age. Later probabilities come from causal sensor prefixes; known future
          failure times are used only for event accounting and the separate hindsight bound.
        </>,
        <>
          Service durations: uniform integer {s.min_duration}–{s.max_duration} base cycles (paired across configurations), +{s.failure_overhead} for
          corrective work, then rounded-up {s.weekend_days}/7 padding. Batch preventive work uses the {s.review_interval}-cycle review interval as its
          base duration, coupling the two knobs.
        </>,
        <>
          Capacity {s.slots} bays ({s.regular_slots} regular when reserved) is an illustrative baseline, not purchased or staffed capacity. The{" "}
          {fmt.prob(s.regular_risk)} / {fmt.prob(s.urgent_risk)} thresholds are baselines, not validated operating targets.
        </>,
        <>
          <code>active_cycles_pct</code> and <code>bay_utilization_pct</code> use full fleet and full bay capacity (including reserved bays) as
          denominators.
        </>,
        <>The job log cannot show every failure or grounding event, nor work that never starts.</>,
      ],
    },
    {
      id: "prices",
      title: "Prices and the hindsight bound",
      icon: "$",
      items: [
        <>
          Prices are dimensionless and illustrative: service {c.service} per occupied bay-cycle, downtime {c.downtime} per down aircraft-cycle,
          failure {c.failure}, idle {c.idle} per idle bay-cycle, setup {c.setup}. They are not aviation quotes; idle cost is not a capital or
          staffing price for adding a bay. No capacity-investment recommendation follows.
        </>,
        <>
          For a fixed decision trajectory, cost can be repriced from raw counters. For optimized dispatch, changing service, failure or the spend cap
          can change decisions and requires a replay. Any price change can change the best configuration; the exported <code>on_frontier</code> flag
          applies only at the recorded prices.
        </>,
        <>
          The hindsight value is an LP relaxation using actual failure times and paired realized durations: a <b>cost lower bound</b> for rolling
          shared-bay dispatch without grounding. It is not a policy, a feasible schedule, or a failure count; do not compare its failures or
          availability, and do not use it as a bound for batch or grounding policies.
        </>,
      ],
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Caveats & method"
        help="caveats.page"
        lead="Every warning the command line and documentation retain, plus the method notes needed to read the other tabs correctly. Nothing here is hidden behind help text elsewhere."
      />

      <Card title="The principle behind every comparison in this app" help="concept.lens">
        <div className="grid gap-4 [&>*]:min-w-0 md:grid-cols-2">
          <div className="rounded-lg border border-red-200 bg-red-50/60 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-red-800">Lenses — never compared</div>
            <p className="mt-1 text-sm text-slate-700">
              A <b>shop-floor model</b> (the service schedule, batch reviews or rolling, plus fixed assumptions such as durations, the clock and the
              paired draws) and a <b>price vector</b> are alternative views of reality. Results under different lenses are not ranked against each
              other. The CLI snapshot keeps the CLI's own per-policy panels as exported.
            </p>
          </div>
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Variables — compared and optimized within a lens</div>
            <p className="mt-1 text-sm text-slate-700">
              Within one fixed lens, the <b>policy</b> (preventive dispatch and bay reservation), the <b>shop-floor parameters</b> (total bays, regular
              split, thresholds, spend cap) and the <b>forecaster</b> are the variables to compare and optimize — always on paired draws, and always with the selection warnings below in mind.
            </p>
          </div>
        </div>
      </Card>

      <nav className="flex flex-wrap gap-1.5 text-xs">
        {groups.map((g) => (
          <a key={g.id} href={`#caveats`} onClick={(e) => (e.preventDefault(), document.getElementById(`cav-${g.id}`)?.scrollIntoView({ behavior: "smooth" }))} className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-slate-700 hover:border-sky-400 hover:text-sky-800">
            {g.icon} {g.title}
          </a>
        ))}
        <a
          href="#caveats"
          onClick={(e) => (e.preventDefault(), document.getElementById("cav-browser")?.scrollIntoView({ behavior: "smooth" }))}
          className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-slate-700 hover:border-sky-400 hover:text-sky-800"
        >
          ▣ What runs in the browser
        </a>
      </nav>

      <Caveat title="Exploratory limitation (shown verbatim from the export):">{m.limitation}</Caveat>

      <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-2">
        {groups.map((g) => (
          <div key={g.id} id={`cav-${g.id}`} className="scroll-mt-16">
            <Card
              title={
                <span className="inline-flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-slate-100 text-xs text-slate-600">{g.icon}</span>
                  {g.title}
                </span>
              }
              help={`caveats.${g.id}`}
              className="h-full"
            >
              <ul className="space-y-2">
                {g.items.map((it, k) => (
                  <Item key={k} tag={g.id === "selection" ? "warn" : undefined}>
                    {it}
                  </Item>
                ))}
              </ul>
            </Card>
          </div>
        ))}
      </div>

      <div id="cav-browser" className="scroll-mt-16">
        <Card title="What runs in the browser — and how we know it matches" help="caveats.browser" subtitle="This is a static site: no Python service and no server-side computation.">
          <div className="grid gap-4 [&>*]:min-w-0 lg:grid-cols-3">
            <Step n={1} title="Precomputed once, offline">
              <code>engine-maintenance export-web</code> loads the frozen scikit-learn models and scores every replay engine at every reachable
              operating age for all six forecasters ({m.arrays.risks.shape.join(" × ")} probabilities and point forecasts), together with the
              fleet, sensor histories, report tables and the exact duration draws. Models are never retrained or run in the browser.
            </Step>
            <Step n={2} title="Simulated live, in TypeScript">
              The maintenance replay is an exact TypeScript port of the Python simulator, including NumPy&apos;s PCG64 generator and{" "}
              <code>integers</code>/<code>permutation</code> streams for paired durations and the random-slots lottery. Optimized dispatch makes the
              same starts as the CLI: every engine has the same expected planned-job cost, so the best choice is the highest-saving engines that
              fit, found by sorting (an exact branch-and-bound would cover unequal costs, which never occur). The hindsight LP is solved with the HiGHS solver compiled to WebAssembly, in a worker.
            </Step>
            <Step n={3} title="Equivalence is tested">
              An automated test reproduces all 570 runs of <code>maintenance_runs</code>, the replication-1 job log bay by bay, all 7,760 sweep runs
              and the hindsight bounds. The <b>CLI snapshot</b> tab re-checks the 570 runs in your browser on demand.
            </Step>
          </div>
          <p className="mt-3 text-[11px] text-slate-500">
            Snapshot exported {m.generated_at.slice(0, 10)} · seed {m.seed} · {m.replications} paired draws · {m.engine_count} replay engines ·{" "}
            {m.cycles_available} exported cycles per engine.
          </p>
        </Card>
      </div>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-600 text-xs font-semibold text-white">{n}</span>
        <span className="text-sm font-semibold text-slate-900">{title}</span>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-slate-700">{children}</p>
    </div>
  );
}
