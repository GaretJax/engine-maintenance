/** Business dashboard: the working scenario's KPIs against a baseline, with downtime, bay capacity, activity and cost breakdowns. */
import { useMemo } from "react";
import { baselineOptions, describeParams, findPolicy, scenarioCase } from "../analysis/scenario";
import { EChart, type EChartsOption } from "../components/EChart";
import { ForecasterComparison } from "../components/ForecasterComparison";
import { useScenarioErrors } from "../components/Sidebar";
import { Badge, Card, Caveat, DataTable, Kpi, PageHeader, Spinner } from "../components/ui";
import { useData } from "../data/DataContext";
import { type CaseResult, runCase } from "../sim/run";
import { type Costs, type MetricKey, type RunMetrics, regularBays } from "../sim/types";
import { useSimple, useStore } from "../state/store";
import { JOB_COLORS, MODEL_COLORS, MODEL_SHORT, NEUTRAL, POLICY_LABELS, SERIES, STATE_COLORS, STATUS, TEXT, fmt } from "../theme";
import { BaselinePicker, useBaseline } from "../components/Baseline";
import { ChangeTornados } from "../charts/tornado";

type Summary = CaseResult["summary"];

const starts = (s: Pick<RunMetrics, "maintenance_completed" | "in_service_at_end">) => s.maintenance_completed + s.in_service_at_end;

/** Range of one metric over the paired duration draws. */
function range(runs: RunMetrics[], f: (r: RunMetrics) => number) {
  const v = runs.map(f);
  return { min: Math.min(...v), max: Math.max(...v) };
}

export function DashboardTab() {
  const { bundle } = useData();
  const { scenario, saved, setTab } = useStore();
  const errors = useScenarioErrors();
  const spec = useMemo(() => (errors.length ? null : scenarioCase(bundle, scenario)), [bundle, scenario, errors.length]);
  const simple = useSimple();
  // The hindsight bound (an LP cost floor) and the optimized dispatch rule are left out of the simple view.
  const options = useMemo(
    () => baselineOptions(bundle, scenario, saved).filter((o) => !(simple && (o.id === "hindsight" || o.id.startsWith("policy:optimized")))),
    [bundle, scenario, saved, simple],
  );
  const { chosen, result: baseResult, hindsight, hProgress } = useBaseline(options);
  const result = useMemo(() => (spec ? runCase(bundle.replay, spec.config, spec.policy, spec.modelIndex) : null), [bundle, spec]);

  if (!spec || !result) {
    return (
      <>
        <PageHeader title="Dashboard" />
        <Caveat tone="danger" title="Invalid scenario.">
          {errors.join(" ")}
        </Caveat>
      </>
    );
  }

  const s = result.summary;
  const runs = result.runs;
  // The hindsight bound is a cost bound only: no other metric is compared against it.
  const b = chosen.hindsight ? null : (baseResult?.summary ?? null);
  const hMean = hindsight && hindsight.length ? hindsight.reduce((x, y) => x + y, 0) / hindsight.length : null;
  const n = bundle.replay.engineCount;
  const cycles = scenario.assumptions.cycles;
  const slots = spec.config.slots;
  const policy = findPolicy(bundle, scenario.policy);
  const regular = regularBays(spec.config, policy);
  const d = (f: (x: Summary) => number) => (b ? f(s) - f(b) : null);
  const costDelta = chosen.hindsight ? (hMean !== null ? s.total_cost - hMean : null) : d((x) => x.total_cost);
  const rangeText = (f: (r: RunMetrics) => number, digits = 0, unit = "") => {
    const r = range(runs, f);
    return r.min === r.max ? `same in every draw` : `draws: ${fmt.num(r.min, digits)}–${fmt.num(r.max, digits)}${unit}`;
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Dashboard"
        help="dashboard.page"
        lead={`The working scenario at a glance: ${n} aircraft over ${cycles} cycles, mean of ${scenario.assumptions.replications} paired service-duration draws, compared with the baseline you pick.`}
        plain={`How your maintenance plan performs for ${n} aircraft over ${cycles} flights, compared with the option you pick on the right. Change the plan in the scenario panel.`}
      >
        <BaselinePicker options={options} />
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge>{POLICY_LABELS[scenario.policy]}</Badge>
        <Badge color={MODEL_COLORS[scenario.model]}>{MODEL_SHORT[scenario.model]}</Badge>
        <Badge>{describeParams(policy, scenario.params)}</Badge>
        <span className="text-slate-500">
          vs <b className="text-slate-700">{chosen.label}</b>
        </span>
        <button type="button" onClick={() => setTab("studio")} className="ml-auto text-xs font-medium text-sky-700 hover:text-sky-900">
          {simple ? "See the workshop in action in the Scenario studio →" : "Shop floor and timelines in the Scenario studio →"}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0 md:grid-cols-3 2xl:grid-cols-6">
        <Kpi
          help="dashboard.kpi.cost"
          label="Total cost"
          value={fmt.num(s.total_cost, 0)}
          unit="units"
          delta={costDelta}
          deltaFormat={(x) => fmt.signed(x, 0)}
          versus={chosen.hindsight ? "hindsight bound" : "baseline"}
          accent={SERIES[0]}
          sub={simple ? `${fmt.num(s.total_cost / n, 1)} per aircraft` : `${fmt.num(s.total_cost / n, 1)} per aircraft · ${rangeText((r) => r.total_cost)}`}
        />
        <Kpi
          help="dashboard.kpi.failures"
          label="Failures"
          value={fmt.num(s.failures, 1)}
          unit={simple ? "on average" : "mean per run"}
          delta={d((x) => x.failures)}
          deltaFormat={(x) => fmt.signed(x, 1)}
          accent={STATUS.critical}
          sub={simple ? "engines that broke down in service" : (() => {
            const r = range(runs, (x) => x.failures);
            return r.min === r.max ? `${r.min} in every draw` : `whole numbers per draw: ${r.min}–${r.max}`;
          })()}
        />
        <Kpi
          help="dashboard.kpi.downtime"
          label="Downtime"
          value={fmt.int(s.down_cycles)}
          unit={simple ? "aircraft-flights lost" : "aircraft-cycles"}
          delta={d((x) => x.down_cycles)}
          deltaFormat={(x) => fmt.signed(x, 0)}
          accent={STATUS.serious}
          sub={simple ? `${fmt.pct(s.downtime_pct)} of the fleet's time` : `${fmt.pct(s.downtime_pct)} of fleet time · ${rangeText((r) => r.down_cycles)}`}
        />
        <Kpi
          help="dashboard.kpi.availability"
          label="Fleet availability"
          value={fmt.pct(s.active_cycles_pct)}
          delta={d((x) => x.active_cycles_pct)}
          deltaFormat={(x) => `${fmt.signed(x, 1)} pp`}
          better="higher"
          accent={STATE_COLORS[0]}
          sub={`≈ ${fmt.num((n * s.active_cycles_pct) / 100, 1)} of ${n} aircraft flying on average`}
        />
        <Kpi
          help="dashboard.kpi.utilization"
          label="Bay utilization"
          value={fmt.pct(s.bay_utilization_pct)}
          delta={d((x) => x.bay_utilization_pct)}
          deltaFormat={(x) => `${fmt.signed(x, 1)} pp`}
          better="none"
          accent={SERIES[0]}
          sub={simple ? `share of the time the ${slots} bays are busy` : `${fmt.int(s.service_cycles)} of ${fmt.int(slots * cycles)} bay-cycles busy · ${slots} bays`}
        />
        <Kpi
          help="dashboard.kpi.jobs"
          label="Maintenance jobs"
          value={fmt.num(starts(s), 1)}
          delta={d((x) => starts(x))}
          deltaFormat={(x) => fmt.signed(x, 1)}
          better="none"
          accent={JOB_COLORS.preventive}
          sub={simple ? `${fmt.num(s.preventive_jobs, 1)} planned · ${fmt.num(s.corrective_jobs, 1)} after a breakdown` : `${fmt.num(s.preventive_jobs, 1)} preventive · ${fmt.num(s.corrective_jobs, 1)} after failure`}
        />
      </div>

      <p className="-mt-1 text-[11px] leading-snug text-slate-500">
        {simple
          ? "Job lengths vary, so each plan is replayed several times and the figures are averages; that is why counts can have decimals."
          : <>Counts are means over the {scenario.assumptions.replications} paired duration draws, so they can be fractional: each draw has a whole number of failures
        and jobs, and job lengths decide which engines fail before a bay frees up.</>}
      </p>


      {chosen.hindsight && hindsight === null && <Spinner label={`Solving hindsight LP with HiGHS (${hProgress}/${scenario.assumptions.replications} draws)…`} />}
      {chosen.hindsight && (
        <Caveat tone="info" title="Hindsight bound.">
          Only total cost is compared with it: the bound is a cost floor for rolling shared-bay dispatch without grounding, not a schedule, so it has no failures,
          downtime or utilization to compare.
        </Caveat>
      )}

      <Card
        help="dashboard.forecasters"
        title="Forecasters and no-forecast benchmarks: final cost"
        subtitle="All six forecasters and the three benchmark dispatch rules, run on your shop-floor model, policy, prices and parameters. Final cost by driver, or each one's change in total cost relative to a baseline forecaster or benchmark (which sits at 0); ▶ marks your forecaster."
        plain="Your plan run with each of the six forecast models, and three simple rules that use no forecast at all. Shorter bars cost less; ▶ marks the model you picked."
      >
        <ForecasterComparison
          hindsight={chosen.hindsight ? hMean : null}
          defaultRef={chosen.id === "age-model" ? "age_risk" : chosen.id.startsWith("ref:") ? chosen.id.slice(4) : null}
        />
      </Card>

      <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-2">
        <Card help="dashboard.downtime" title="Where the downtime comes from" subtitle="Aircraft-cycles out of service, mean per run, by reason." plain="Why aircraft were out of service: waiting after a breakdown, waiting for a free bay, or being serviced.">
          <DowntimeChart s={s} b={b} baseLabel={chosen.label} />
          <Breakdown
            rows={[
              { label: "Waiting after a failure", color: STATE_COLORS[1], v: s.failed_wait_cycles, bv: b?.failed_wait_cycles },
              { label: "Grounded, waiting for a bay", color: STATE_COLORS[2], v: s.grounded_wait_cycles, bv: b?.grounded_wait_cycles },
              { label: "In a maintenance bay", color: STATE_COLORS[3], v: s.service_cycles, bv: b?.service_cycles },
            ]}
            total={s.down_cycles}
            unit="aircraft-cycles"
          />
        </Card>
        <Card
          help="dashboard.capacity"
          title="Bay capacity"
          plain="How the workshop bays spent their time: busy, or empty."
          subtitle={`${slots} bays × ${cycles} cycles = ${fmt.int(slots * cycles)} bay-cycles${regular < slots ? ` · ${slots - regular} reserved for failures` : ""}.`}
        >
          <CapacityChart s={s} b={b} baseLabel={chosen.label} capacity={slots * cycles} baseCapacity={baseResult && b ? baseCapacity(b) : null} />
          <Breakdown
            rows={[
              { label: "Busy (aircraft in bay)", color: SERIES[0], v: s.service_cycles, bv: b?.service_cycles },
              { label: "Idle regular bays", color: NEUTRAL, v: s.idle_regular_cycles, bv: b?.idle_regular_cycles },
              ...(s.idle_reserved_cycles > 0 || (b?.idle_reserved_cycles ?? 0) > 0
                ? [{ label: "Idle reserved bays", color: "#e2e8f0", v: s.idle_reserved_cycles, bv: b?.idle_reserved_cycles }]
                : []),
            ]}
            total={slots * cycles}
            unit="bay-cycles"
          />
        </Card>
      </div>

      <div className={`grid gap-4 [&>*]:min-w-0 ${simple ? "" : "xl:grid-cols-[3fr_2fr]"}`}>
        <Card help="dashboard.costs" title="Cost breakdown" subtitle="Each driver is a quantity from the replay times its price from the financial model. Mean per run." plain="What the total cost is made of: each item is how much of it happened times its price.">
          <CostTable s={s} b={b} costs={scenario.costs} hindsight={chosen.hindsight ? hMean : null} />
        </Card>
        {!simple && (
        <Card help="dashboard.paired" title="Paired comparison per draw" subtitle="Total cost in each duration draw, same engines and job durations in both arms.">
          <PairedChart result={result} base={chosen.hindsight ? null : baseResult} hindsight={chosen.hindsight ? hindsight : null} baseLabel={chosen.label} />
          {baseResult && !chosen.hindsight && (
            <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
              {(["total_cost", "failures", "down_cycles"] as const).map((key) => {
                const pd = paired(result.runs, baseResult.runs, key);
                return (
                  <div key={key} className="rounded-md bg-slate-50 p-2">
                    <div className="text-[10px] text-slate-500">{{ total_cost: "Cost", failures: "Failures", down_cycles: "Down cycles" }[key]} Δ</div>
                    <div className="font-semibold tabular-nums">{fmt.signed(pd.mean, key === "failures" ? 2 : 1)}</div>
                    <div className="text-[10px] tabular-nums text-slate-500">
                      {fmt.signed(pd.min, 1)} … {fmt.signed(pd.max, 1)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
        )}
      </div>

      {b && !simple && (
        <Card
          help="dashboard.tornado"
          title={`What changed vs ${chosen.label}`}
          subtitle="Baseline → scenario on the same paired draws, largest change first. Green is better, red is worse, grey has no better direction."
        >
          <ChangeTornados from={b} to={s} costs={scenario.costs} empty="The baseline gives exactly the same results. Pick another baseline above." />
        </Card>
      )}

      {!simple && (
      <div className="grid gap-4 [&>*]:min-w-0 2xl:grid-cols-[2fr_3fr]">
        <Card help="dashboard.activity" title="Maintenance activity" subtitle="Jobs and queues, mean per run. Each aircraft gets at most one job in the replay.">
          <ActivityChart s={s} b={b} baseLabel={chosen.label} />
        </Card>
        <Card help="dashboard.table" title="All KPIs" subtitle="Mean over draws, with the range across draws. Δ is scenario minus baseline on the same paired draws.">
          <KpiTable runs={runs} s={s} b={b} />
        </Card>
      </div>
      )}

      <Caveat title="Exploratory.">
        {simple
          ? "These results come from simulated engines and made-up prices. They show how the options compare, not real costs."
          : bundle.manifest.limitation}
      </Caveat>
    </div>
  );
}

/** Capacity of a baseline is not stored in its summary; derive it from its own counters. */
function baseCapacity(b: Summary) {
  return b.service_cycles / Math.max(b.bay_utilization_pct / 100, 1e-9);
}

function Breakdown({ rows, total, unit }: { rows: { label: string; color: string; v: number; bv?: number }[]; total: number; unit: string }) {
  return (
    <table className="mt-2 w-full text-[12.5px] tabular-nums">
      <thead>
        <tr className="text-[11px] text-slate-500">
          <th className="py-1 text-left font-medium">Reason</th>
          <th className="py-1 text-right font-medium">{unit}</th>
          <th className="py-1 text-right font-medium">Share</th>
          {rows.some((r) => r.bv !== undefined) && <th className="py-1 text-right font-medium">Δ vs baseline</th>}
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {rows.map((r) => (
          <tr key={r.label}>
            <td className="py-1 text-left text-slate-700">
              <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-[-1px]" style={{ background: r.color }} />
              {r.label}
            </td>
            <td className="py-1 text-right font-medium text-slate-900">{fmt.num(r.v, 0)}</td>
            <td className="py-1 text-right text-slate-600">{total > 0 ? fmt.pct((100 * r.v) / total, 0) : "—"}</td>
            {r.bv !== undefined && <td className="py-1 text-right text-slate-600">{fmt.signed(r.v - r.bv, 0)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function stackedBars(cats: string[], parts: { name: string; color: string; values: number[] }[], axis: string, max?: number): EChartsOption {
  return {
    grid: { left: 112, right: 24, top: 28, bottom: 34 },
    legend: { top: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 11 } },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v) => fmt.num(Number(v), 0) },
    xAxis: { type: "value", name: axis, nameLocation: "middle", nameGap: 22, max, axisLabel: { fontSize: 10 } },
    yAxis: { type: "category", data: cats, inverse: true, axisLabel: { width: 104, overflow: "truncate", fontSize: 11 } },
    series: parts.map((p) => ({
      name: p.name,
      type: "bar" as const,
      stack: "s",
      barWidth: 22,
      itemStyle: { color: p.color, borderColor: "#fff", borderWidth: 1 },
      data: p.values,
    })),
  } as EChartsOption;
}

function DowntimeChart({ s, b, baseLabel }: { s: Summary; b: Summary | null; baseLabel: string }) {
  const option = useMemo(() => {
    const rows = [s, ...(b ? [b] : [])];
    return stackedBars(
      ["This scenario", ...(b ? [baseLabel] : [])],
      [
        { name: "Failed, waiting", color: STATE_COLORS[1], values: rows.map((r) => r.failed_wait_cycles) },
        { name: "Grounded, waiting", color: STATE_COLORS[2], values: rows.map((r) => r.grounded_wait_cycles) },
        { name: "In bay", color: STATE_COLORS[3], values: rows.map((r) => r.service_cycles) },
      ],
      "Aircraft-cycles down",
    );
  }, [s, b, baseLabel]);
  return <EChart option={option} height={b ? 150 : 110} />;
}

function CapacityChart({ s, b, baseLabel, capacity, baseCapacity }: { s: Summary; b: Summary | null; baseLabel: string; capacity: number; baseCapacity: number | null }) {
  const option = useMemo(() => {
    // Shares of each run's own capacity, so scenarios with different bay counts compare fairly.
    const rows = [
      { r: s, cap: capacity },
      ...(b && baseCapacity ? [{ r: b, cap: baseCapacity }] : []),
    ];
    const pct = (v: number, cap: number) => (100 * v) / cap;
    const opt = stackedBars(
      ["This scenario", ...(b && baseCapacity ? [baseLabel] : [])],
      [
        { name: "Busy", color: SERIES[0], values: rows.map(({ r, cap }) => pct(r.service_cycles, cap)) },
        { name: "Idle regular", color: NEUTRAL, values: rows.map(({ r, cap }) => pct(r.idle_regular_cycles, cap)) },
        { name: "Idle reserved", color: "#e2e8f0", values: rows.map(({ r, cap }) => pct(r.idle_reserved_cycles, cap)) },
      ],
      "Share of bay-cycles (%)",
      100,
    );
    opt.tooltip = { trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v) => `${Number(v).toFixed(1)}%` };
    return opt;
  }, [s, b, baseLabel, capacity, baseCapacity]);
  return <EChart option={option} height={b ? 150 : 110} />;
}

function CostTable({ s, b, costs, hindsight }: { s: Summary; b: Summary | null; costs: Costs; hindsight: number | null }) {
  const rows = useMemo(() => {
    const parts = (x: Summary) => [
      { key: "service", label: "Bay service", q: x.service_cycles, unit: "bay-cycles", price: costs.service, color: SERIES[0] },
      { key: "setup", label: "Job setup", q: starts(x), unit: "job starts", price: costs.setup, color: SERIES[1] },
      { key: "downtime", label: "Downtime", q: x.down_cycles, unit: "aircraft-cycles", price: costs.downtime, color: STATE_COLORS[2] },
      { key: "failure", label: "Failures", q: x.failures, unit: "failures", price: costs.failure, color: STATUS.critical },
      { key: "idle", label: "Idle bays", q: x.idle_regular_cycles + x.idle_reserved_cycles, unit: "bay-cycles", price: costs.idle, color: NEUTRAL },
    ];
    const mine = parts(s);
    const base = b ? parts(b) : null;
    return mine.map((p, i) => ({ ...p, cost: p.q * p.price, base: base ? base[i].q * base[i].price : null }));
  }, [s, b, costs]);
  const option = useMemo<EChartsOption>(
    () => ({
      grid: { left: 8, right: 8, top: 4, bottom: 4 },
      tooltip: { trigger: "item", formatter: (p: any) => `${p.seriesName}: <b>${fmt.num(p.value, 0)}</b> (${fmt.pct((100 * p.value) / s.total_cost, 0)})` },
      xAxis: { type: "value", show: false, max: s.total_cost },
      yAxis: { type: "category", show: false, data: [""] },
      series: rows.map((r) => ({
        name: r.label,
        type: "bar" as const,
        stack: "c",
        barWidth: 18,
        itemStyle: { color: r.color, borderColor: "#fff", borderWidth: 1 },
        data: [r.cost],
      })),
    }),
    [rows, s.total_cost],
  );
  const total = s.total_cost;
  return (
    <div>
      <EChart option={option} height={30} />
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[440px] text-[12.5px] tabular-nums">
          <thead>
            <tr className="border-b border-slate-200 text-[11px] text-slate-500">
              <th className="py-1.5 text-left font-medium">Driver</th>
              <th className="py-1.5 text-right font-medium">Quantity</th>
              <th className="py-1.5 text-right font-medium">× Price</th>
              <th className="py-1.5 text-right font-medium">= Cost</th>
              <th className="py-1.5 text-right font-medium">Share</th>
              {b && <th className="py-1.5 text-right font-medium">Δ</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="py-1.5 text-left text-slate-800">
                  <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-[-1px]" style={{ background: r.color }} />
                  {r.label}
                  <span className="ml-1 text-[11px] text-slate-400">per {r.unit.replace(/s$/, "")}</span>
                </td>
                <td className="py-1.5 text-right text-slate-700">{fmt.num(r.q, r.key === "failure" || r.key === "setup" ? 1 : 0)}</td>
                <td className="py-1.5 text-right text-slate-600">{fmt.num(r.price, r.price % 1 ? 2 : 0)}</td>
                <td className="py-1.5 text-right font-medium text-slate-900">{fmt.num(r.cost, 0)}</td>
                <td className="py-1.5 text-right text-slate-600">{total > 0 ? fmt.pct((100 * r.cost) / total, 0) : "—"}</td>
                {b && (
                  <td className={`py-1.5 text-right ${r.base !== null && r.cost - r.base < -0.5 ? "text-emerald-700" : r.base !== null && r.cost - r.base > 0.5 ? "text-red-700" : "text-slate-500"}`}>
                    {r.base !== null ? fmt.signed(r.cost - r.base, 0) : "—"}
                  </td>
                )}
              </tr>
            ))}
            <tr className="border-t-2 border-slate-200 font-semibold">
              <td className="py-1.5 text-left text-slate-900">Total</td>
              <td />
              <td />
              <td className="py-1.5 text-right text-slate-900">{fmt.num(total, 0)}</td>
              <td className="py-1.5 text-right text-slate-600">100%</td>
              {b && <td className="py-1.5 text-right text-slate-700">{fmt.signed(total - b.total_cost, 0)}</td>}
            </tr>
            {hindsight !== null && (
              <tr>
                <td className="py-1.5 text-left text-slate-600" colSpan={3}>
                  Hindsight lower bound (cost only)
                </td>
                <td className="py-1.5 text-right text-slate-700">{fmt.num(hindsight, 0)}</td>
                <td className="py-1.5 text-right text-slate-500" colSpan={2}>
                  gap {fmt.signed(total - hindsight, 0)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ActivityChart({ s, b, baseLabel }: { s: Summary; b: Summary | null; baseLabel: string }) {
  const items: { label: string; f: (x: Summary) => number; color: string }[] = [
    { label: "Preventive jobs", f: (x) => x.preventive_jobs, color: JOB_COLORS.preventive },
    { label: "of which grounded first", f: (x) => x.high_risk_triggers, color: JOB_COLORS["high-risk"] },
    { label: "Jobs after failure", f: (x) => x.corrective_jobs, color: JOB_COLORS.failed },
    { label: "Completed", f: (x) => x.maintenance_completed, color: STATE_COLORS[4] },
    { label: "Still in a bay at end", f: (x) => x.in_service_at_end, color: STATE_COLORS[3] },
    { label: "Failed, waiting at end", f: (x) => x.waiting_failed_at_end, color: STATE_COLORS[1] },
    { label: "Grounded, waiting at end", f: (x) => x.waiting_grounded_at_end, color: STATE_COLORS[2] },
  ];
  const option = useMemo<EChartsOption>(
    () => ({
      grid: { left: 150, right: 40, top: b ? 28 : 8, bottom: 24 },
      legend: b ? { top: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 11 } } : undefined,
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v) => fmt.num(Number(v), 1) },
      xAxis: { type: "value", axisLabel: { fontSize: 10 }, minInterval: 1 },
      yAxis: { type: "category", inverse: true, data: items.map((i) => i.label), axisLabel: { fontSize: 11, color: TEXT.primary } },
      series: [
        {
          name: "This scenario",
          type: "bar",
          barWidth: b ? 9 : 14,
          data: items.map((i) => ({ value: i.f(s), itemStyle: { color: i.color, borderRadius: [0, 3, 3, 0] } })),
          label: { show: true, position: "right", fontSize: 10, color: TEXT.secondary, formatter: (p: any) => fmt.num(p.value, 1) },
        },
        ...(b
          ? [
              {
                name: baseLabel,
                type: "bar" as const,
                barWidth: 9,
                data: items.map((i) => i.f(b)),
                itemStyle: { color: "#cbd5e1", borderRadius: [0, 3, 3, 0] },
              },
            ]
          : []),
      ],
    }),
    [s, b, baseLabel],
  );
  return <EChart option={option} height={b ? 300 : 250} />;
}

const KPI_ROWS: { key: MetricKey; label: string; digits: number; unit?: string; better: "lower" | "higher" | "none" }[] = [
  { key: "total_cost", label: "Total cost", digits: 0, unit: "units", better: "lower" },
  { key: "maintenance_cost", label: "Maintenance cost (service + setup)", digits: 0, better: "lower" },
  { key: "downtime_cost", label: "Downtime cost", digits: 0, better: "lower" },
  { key: "failure_cost", label: "Failure cost", digits: 0, better: "lower" },
  { key: "idle_bay_cost", label: "Idle bay cost", digits: 0, better: "lower" },
  { key: "failures", label: "Failures", digits: 1, better: "lower" },
  { key: "down_cycles", label: "Downtime", digits: 0, unit: "aircraft-cycles", better: "lower" },
  { key: "downtime_pct", label: "Downtime share", digits: 1, unit: "%", better: "lower" },
  { key: "active_cycles_pct", label: "Fleet availability", digits: 1, unit: "%", better: "higher" },
  { key: "failed_wait_cycles", label: "Waiting after failure", digits: 0, unit: "aircraft-cycles", better: "lower" },
  { key: "grounded_wait_cycles", label: "Grounded, waiting", digits: 0, unit: "aircraft-cycles", better: "lower" },
  { key: "service_cycles", label: "Busy bay-cycles", digits: 0, better: "none" },
  { key: "bay_utilization_pct", label: "Bay utilization", digits: 1, unit: "%", better: "none" },
  { key: "idle_regular_cycles", label: "Idle regular bay-cycles", digits: 0, better: "lower" },
  { key: "idle_reserved_cycles", label: "Idle reserved bay-cycles", digits: 0, better: "none" },
  { key: "preventive_jobs", label: "Preventive jobs", digits: 1, better: "none" },
  { key: "high_risk_triggers", label: "Groundings", digits: 1, better: "none" },
  { key: "corrective_jobs", label: "Jobs after failure", digits: 1, better: "lower" },
  { key: "maintenance_completed", label: "Jobs completed", digits: 1, better: "none" },
  { key: "in_service_at_end", label: "In a bay at end", digits: 1, better: "none" },
  { key: "waiting_failed_at_end", label: "Failed, waiting at end", digits: 1, better: "lower" },
  { key: "waiting_grounded_at_end", label: "Grounded, waiting at end", digits: 1, better: "lower" },
];

function KpiTable({ runs, s, b }: { runs: RunMetrics[]; s: Summary; b: Summary | null }) {
  const rows = KPI_ROWS.map((r) => ({ ...r, v: s[r.key], bv: b ? b[r.key] : null, rg: range(runs, (x) => x[r.key]) }));
  return (
    <DataTable
      rows={rows}
      maxHeight={420}
      columns={[
        { key: "label", label: "KPI", align: "left", value: (r) => r.label, format: (v, r) => `${v}${r.unit && r.unit !== "%" ? ` (${r.unit})` : ""}` },
        { key: "v", label: "Scenario", value: (r) => r.v, format: (v, r) => `${fmt.num(Number(v), r.digits)}${r.unit === "%" ? "%" : ""}` },
        { key: "rg", label: "Range over draws", value: (r) => r.rg.max - r.rg.min, format: (_, r) => (r.rg.min === r.rg.max ? "—" : `${fmt.num(r.rg.min, r.digits)} – ${fmt.num(r.rg.max, r.digits)}`) },
        ...(b
          ? [
              { key: "bv", label: "Baseline", value: (r: (typeof rows)[number]) => r.bv, format: (v: number | string | null, r: (typeof rows)[number]) => (v === null ? "—" : `${fmt.num(Number(v), r.digits)}${r.unit === "%" ? "%" : ""}`) },
              {
                key: "d",
                label: "Δ",
                value: (r: (typeof rows)[number]) => (r.bv === null ? null : r.v - r.bv),
                format: (v: number | string | null, r: (typeof rows)[number]) => {
                  if (v === null) return "—";
                  const x = Number(v);
                  const good = r.better === "none" || Math.abs(x) < 1e-9 ? null : r.better === "lower" ? x < 0 : x > 0;
                  return <span className={good === null ? "text-slate-600" : good ? "text-emerald-700" : "text-red-700"}>{`${fmt.signed(x, r.digits)}${r.unit === "%" ? " pp" : ""}`}</span>;
                },
              },
            ]
          : []),
      ]}
    />
  );
}

/** Mean, min, and max of paired per-draw differences. */
function paired(a: RunMetrics[], b: RunMetrics[], key: keyof RunMetrics) {
  const d = a.map((r, k) => r[key] - (b[k]?.[key] ?? Number.NaN));
  return { mean: d.reduce((x, y) => x + y, 0) / d.length, min: Math.min(...d), max: Math.max(...d), all: d };
}

function PairedChart({ result, base, baseLabel, hindsight }: { result: CaseResult; base: CaseResult | null; baseLabel: string; hindsight: number[] | null }) {
  const option = useMemo<EChartsOption>(() => {
    const reps = result.runs.map((r) => `#${r.replication}`);
    const other = hindsight ?? base?.runs.map((r) => r.total_cost) ?? [];
    return {
      grid: { left: 52, right: 16, top: 34, bottom: 30 },
      legend: { top: 0 },
      tooltip: { trigger: "axis", valueFormatter: (v) => fmt.num(Number(v), 1) },
      xAxis: { type: "category", data: reps, name: "Draw", nameLocation: "middle", nameGap: 22 },
      yAxis: { type: "value", scale: true, axisLabel: { fontSize: 10 } },
      series: [
        { name: "This scenario", type: "line", data: result.runs.map((r) => r.total_cost), symbolSize: 8, itemStyle: { color: SERIES[0] } },
        ...(other.length
          ? [{ name: hindsight ? "Hindsight bound" : baseLabel, type: "line" as const, data: other, symbolSize: 8, itemStyle: { color: SERIES[1] }, lineStyle: { type: "dashed" as const } }]
          : []),
      ],
    } as EChartsOption;
  }, [result, base, baseLabel, hindsight]);
  return <EChart option={option} height={200} />;
}
