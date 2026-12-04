/** The committed Python CLI outputs: ordinary replay per shop policy, hindsight bound, exploratory sweep, browser parity check. */
import { useMemo, useState } from "react";
import { EChart, type EChartsOption } from "../components/EChart";
import { Badge, Button, Card, Caveat, DataTable, Kpi, PageHeader, Progress, Segmented, Select } from "../components/ui";
import { useData, useTable } from "../data/DataContext";
import { HelpButton } from "../help/HelpUI";
import { buildConfig, defaultAssumptions, defaultCosts, defaultParams } from "../sim/config";
import { runCase } from "../sim/run";
import { MODEL_COLORS, MODEL_SHORT, NEUTRAL, POLICY_LABELS, STATUS, TEXT, fmt } from "../theme";
import { Loading, Section, dot, mean } from "./ds/common";

interface SummaryRow {
  policy: string;
  model: string;
  failures: number;
  preventive_jobs: number;
  corrective_jobs: number;
  maintenance_completed: number;
  high_risk_triggers: number;
  waiting_failed_at_end: number;
  waiting_grounded_at_end: number;
  down_cycles: number;
  active_cycles_pct: number;
  service_cycles: number;
  bay_utilization_pct: number;
  maintenance_cost: number;
  downtime_cost: number;
  failure_cost: number;
  idle_bay_cost: number;
  total_cost: number;
}
type RunRow = SummaryRow & { replication: number };
interface BoundRow {
  replication: number;
  cost_lower_bound: number;
}
interface SweepRow {
  config_id: number;
  policy: string;
  is_current: boolean;
  slots: number;
  regular_slots: number;
  regular_percent: number;
  regular_risk: number | null;
  urgent_risk: number | null;
  failures: number;
  active_cycles_pct: number;
  bay_utilization_pct: number;
  total_cost: number;
  in_service_at_end: number;
  waiting_at_end: number;
  max_failures: number;
  on_frontier: boolean;
}

type Metric = "total_cost" | "failures" | "active_cycles_pct" | "bay_utilization_pct";
const METRICS: { value: Metric; label: string; unit: string; digits: number }[] = [
  { value: "total_cost", label: "Mean total cost", unit: "", digits: 0 },
  { value: "failures", label: "Mean failures", unit: "", digits: 1 },
  { value: "active_cycles_pct", label: "Active cycles %", unit: "%", digits: 1 },
  { value: "bay_utilization_pct", label: "Bay utilization %", unit: "%", digits: 1 },
];
const REFS = ["all_oldest", "run_to_failure", "random_slots"];
const REF_COLORS: Record<string, string> = { all_oldest: "#64748b", run_to_failure: "#94a3b8", random_slots: "#cbd5e1" };

export function SnapshotTab() {
  const { bundle } = useData();
  const summary = useTable<SummaryRow>("maintenance_summary");
  const runs = useTable<RunRow>("maintenance_runs");
  const bound = useTable<BoundRow>("maintenance_hindsight_bound");
  const sweep = useTable<SweepRow>("maintenance_sweep_summary");
  const sc = bundle.manifest.scenario;
  return (
    <div className="space-y-5">
      <PageHeader
        title="CLI snapshot"
        help="snapshot.page"
        lead="The committed outputs of the Python command line (simulate-maintenance and sweep-maintenance), shown as exported. Nothing on this page is recomputed except by the explicit verification button below."
      >
        <div className="flex flex-wrap gap-1.5">
          <Badge>{sc.cycles}-cycle replay</Badge>
          <Badge>{bundle.manifest.engine_count} validation engines</Badge>
          <Badge>{bundle.manifest.replications} paired draws · seed {bundle.manifest.seed}</Badge>
        </div>
      </PageHeader>

      <Caveat tone="danger" title="Shop-floor policies are alternative views of reality — do not compare or rank them.">
        Each of the nine policies (batch / rolling / optimized × shared / reserve-for-failures / reserve-for-high-risk) is a different assumption
        about how the shop works, not a choice to optimize. Compare forecasters (and parameters) only <b>within</b> one policy. Each panel below
        therefore has its own axis scale, and there is deliberately no cross-policy chart or ranking.
      </Caveat>

      <Section
        title="Ordinary replay: six forecasters within each shop policy"
        help="snapshot.replay"
        lead={`Default scenario: ${sc.slots} bays (${sc.regular_slots} regular in reserved policies), thresholds ${fmt.prob(sc.regular_risk)} preventive / ${fmt.prob(sc.urgent_risk)} grounding, prices service ${sc.costs.service}, downtime ${sc.costs.downtime}, failure ${sc.costs.failure}, idle ${sc.costs.idle}, setup ${sc.costs.setup} (dimensionless, illustrative). Bars = mean over the ${bundle.manifest.replications} paired draws; dots = individual draws.`}
      >
        {summary && runs && bound ? <ReplayFacets summary={summary} runs={runs} bound={bound} /> : <Loading height={400} />}
      </Section>

      <Section
        title="Exploratory resource sweep"
        help="snapshot.sweep"
        lead="Grid over total bays (5, 7, 10, 12, 15), regular split and applicable thresholds, run independently within each shop policy. 776 configurations × 10 paired draws = 7,760 replays."
      >
        <Caveat title="LIMITATION">{bundle.manifest.limitation}</Caveat>
        <Caveat tone="info">
          The sweep uses <b>only</b> the reference forest (<code>{bundle.manifest.sweep_model}</code>) and <b>only</b> its recorded prices. The default
          replay above has all six forecasters but only the current settings — the two are not a combined cube. The <code>on_frontier</code> flag
          (non-dominated on total bays, mean failures and mean cost) applies only at those prices and only within its policy.
        </Caveat>
        {sweep ? <SweepFacets rows={sweep} /> : <Loading height={400} />}
      </Section>

      <Section
        title="Verify the browser simulator"
        help="snapshot.verify"
        lead="Every figure in the other tabs is simulated live in your browser by a TypeScript port of the Python replay. Re-run all 57 policy/model combinations here and compare with the CLI's maintenance_runs export."
      >
        {runs ? <Verify expected={runs} /> : <Loading />}
      </Section>
    </div>
  );
}

function ReplayFacets({ summary, runs, bound }: { summary: SummaryRow[]; runs: RunRow[]; bound: BoundRow[] }) {
  const { bundle } = useData();
  const [metric, setMetric] = useState<Metric>("total_cost");
  const [detail, setDetail] = useState<string>("rolling_shared");
  const m = METRICS.find((x) => x.value === metric)!;
  const models = bundle.manifest.models.map((x) => x.risk);
  const hindsight = mean(bound.map((b) => b.cost_lower_bound));

  const facet = (policy: string, keys: string[], withBound: boolean): EChartsOption => {
    const rows = keys.map((k) => summary.find((s) => s.policy === (REFS.includes(k) ? k : policy) && s.model === (REFS.includes(k) ? "no_forecast" : k))!);
    const label = (k: string) => (REFS.includes(k) ? POLICY_LABELS[k].replace(" (no forecast)", "") : MODEL_SHORT[k]);
    const color = (k: string) => (REFS.includes(k) ? REF_COLORS[k] : MODEL_COLORS[k]);
    const perRun = keys.flatMap((k, y) =>
      runs
        .filter((r) => (REFS.includes(k) ? r.policy === k && r.model === "no_forecast" : r.policy === policy && r.model === k))
        .map((r) => ({ value: [r[metric], y], rep: r.replication, k })),
    );
    const fmtV = (v: number) => `${v.toLocaleString("en-US", { maximumFractionDigits: m.digits, minimumFractionDigits: m.digits })}${m.unit}`;
    return {
      title: { text: withBound ? "" : POLICY_LABELS[policy], left: 0, top: 0, textStyle: { fontSize: 12 } },
      grid: { left: 104, right: 52, top: withBound ? 28 : 26, bottom: 24 },
      tooltip: {
        trigger: "item",
        formatter: (p: any) => {
          if (p.seriesType === "custom") return `${dot(color(p.data.k))}${label(p.data.k)} · draw ${p.data.rep}: <b>${fmtV(p.data.value[0])}</b>`;
          const r = rows[p.dataIndex];
          const k = keys[p.dataIndex];
          return `${dot(color(k))}<b>${label(k)}</b>${REFS.includes(k) ? " (no-forecast reference)" : ""}<br/>${POLICY_LABELS[REFS.includes(k) ? k : policy]}<br/>
            mean total cost <b>${fmt.num(r.total_cost, 1)}</b> · failures ${fmt.num(r.failures, 1)}<br/>
            active ${fmt.pct(r.active_cycles_pct)} · bay utilization ${fmt.pct(r.bay_utilization_pct)}<br/>
            costs: maintenance ${fmt.num(r.maintenance_cost, 0)}, downtime ${fmt.num(r.downtime_cost, 0)}, failure ${fmt.num(r.failure_cost, 0)}, idle ${fmt.num(r.idle_bay_cost, 0)}`;
        },
      },
      xAxis: {
        type: "value",
        ...(metric.endsWith("pct") ? { min: (v: { min: number }) => Math.max(0, Math.floor(v.min / 10) * 10 - 10), max: 100 } : { min: 0 }),
        axisLabel: { fontSize: 9, hideOverlap: true },
      },
      yAxis: { type: "category", inverse: true, data: keys.map(label), axisLabel: { fontSize: 10 } },
      series: [
        {
          type: "bar",
          barWidth: 10,
          data: rows.map((r, i) => ({ value: r[metric], itemStyle: { color: color(keys[i]), borderRadius: 3, opacity: 0.85 } })),
          label: { show: true, position: "right", fontSize: 9, color: TEXT.secondary, formatter: (p: any) => fmtV(p.value) },
          ...(withBound && metric === "total_cost"
            ? {
                markLine: {
                  silent: true,
                  symbol: "none",
                  lineStyle: { color: "#0f172a", type: "dashed", width: 1.2 },
                  label: { formatter: `hindsight cost lower bound ${fmt.num(hindsight, 0)}`, fontSize: 10, position: "start", color: TEXT.primary },
                  data: [{ xAxis: hindsight }],
                },
              }
            : {}),
        },
        {
          type: "custom",
          name: "draws",
          renderItem: (_: unknown, api: any) => {
            const [x, y] = api.coord([api.value(0), api.value(1)]);
            return { type: "circle", shape: { cx: x, cy: y + 10, r: 2 }, style: { fill: "#0f172a", opacity: 0.4 } };
          },
          encode: { x: 0, y: 1 },
          data: perRun,
          z: 3,
        },
      ],
    } as EChartsOption;
  };

  const facets = useMemo(
    () => bundle.manifest.policies.map((p) => ({ p: p.name, option: facet(p.name, models, false) })),
    [bundle, summary, runs, metric],
  );
  const refOption = useMemo(() => facet("rolling_shared", [...models, ...REFS], true), [bundle, summary, runs, metric, hindsight]);

  const detailRows = useMemo(() => {
    const rows = summary.filter((s) => s.policy === detail);
    return detail === "rolling_shared" ? [...rows, ...summary.filter((s) => REFS.includes(s.policy))] : rows;
  }, [summary, detail]);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-600">Metric</span>
        <Segmented size="sm" value={metric} onChange={setMetric} options={METRICS.map((x) => ({ value: x.value, label: x.label }))} />
        <HelpButton topic="snapshot.metric" />
      </div>
      <div className="grid gap-3 [&>*]:min-w-0 md:grid-cols-2 2xl:grid-cols-3">
        {facets.map((f) => (
          <Card key={f.p} pad={false} className="relative p-2">
            <HelpButton topic="snapshot.policy-panel" className="absolute right-2 top-2 z-10" />
            <EChart option={f.option} height={200} />
          </Card>
        ))}
      </div>
      <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-5">
        <Card
          className="xl:col-span-3"
          title="Rolling / shared lens: forecasters, no-forecast references and the hindsight bound"
          help="snapshot.rolling-lens"
          subtitle="The three no-forecast references run rolling/shared, so they belong in this lens only. The hindsight value is a cost lower bound from an LP with known failure times — not a policy, schedule or failure count — and applies only here (rolling, shared bays, no grounding)."
        >
          <EChart option={refOption} height={290} />
          {metric !== "total_cost" && <p className="text-[11px] text-slate-500">The hindsight bound is shown only for total cost.</p>}
        </Card>
        <Card className="xl:col-span-2" title="Hindsight cost lower bound per draw" help="snapshot.hindsight" subtitle="One time-indexed LP per paired duration draw (fractional starts allowed).">
          <div className="grid grid-cols-2 gap-3">
            <Kpi help="snapshot.hindsight" label="Mean lower bound" value={fmt.num(hindsight, 1)} sub="rolling / shared only" accent="#0f172a" />
            <Kpi
              help="snapshot.best-forecast"
              label="Best forecast here"
              value={fmt.num(Math.min(...summary.filter((s) => s.policy === "rolling_shared").map((s) => s.total_cost)), 1)}
              sub="mean total cost, rolling / shared"
            />
          </div>
          <div className="mt-3">
            <DataTable
              rows={bound}
              maxHeight={200}
              columns={[
                { key: "r", label: "Draw", align: "left", value: (r) => r.replication, format: (v) => String(v) },
                { key: "b", label: "Cost lower bound", value: (r) => r.cost_lower_bound, format: (v) => fmt.num(Number(v), 2) },
              ]}
            />
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            Do not compare its failures or availability, and do not use it as a bound for batch or grounding policies.
          </p>
        </Card>
      </div>
      <Card
        title="Policy detail (CLI maintenance_summary)"
        help="snapshot.policy-detail"
        subtitle="Means over paired draws for one policy. Heat shading compares forecasters within this policy only."
        actions={
          <Select
            value={detail}
            onChange={setDetail}
            options={bundle.manifest.policies.map((p) => ({ value: p.name, label: POLICY_LABELS[p.name] }))}
          />
        }
      >
        <DataTable
          rows={detailRows}
          columns={[
            {
              key: "m",
              label: "Forecast",
              align: "left",
              value: (r) => (r.model === "no_forecast" ? POLICY_LABELS[r.policy] : MODEL_SHORT[r.model]),
              format: (v, r) => (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: r.model === "no_forecast" ? REF_COLORS[r.policy] : MODEL_COLORS[r.model] }} />
                  {v}
                </span>
              ),
            },
            { key: "tc", label: "Total cost", value: (r) => r.total_cost, format: (v) => fmt.num(Number(v), 1), heat: "lower" },
            { key: "f", label: "Failures", value: (r) => r.failures, format: (v) => fmt.num(Number(v), 1), heat: "lower" },
            { key: "pj", label: "Preventive jobs", value: (r) => r.preventive_jobs, format: (v) => fmt.num(Number(v), 1) },
            { key: "cj", label: "Corrective jobs", value: (r) => r.corrective_jobs, format: (v) => fmt.num(Number(v), 1) },
            { key: "hr", label: "High-risk triggers", value: (r) => r.high_risk_triggers, format: (v) => fmt.num(Number(v), 1) },
            { key: "ac", label: "Active %", value: (r) => r.active_cycles_pct, format: (v) => fmt.pct(Number(v)), heat: "higher" },
            { key: "bu", label: "Bay util. %", value: (r) => r.bay_utilization_pct, format: (v) => fmt.pct(Number(v)) },
            { key: "mc", label: "Maint. cost", value: (r) => r.maintenance_cost, format: (v) => fmt.num(Number(v), 0) },
            { key: "dc", label: "Downtime cost", value: (r) => r.downtime_cost, format: (v) => fmt.num(Number(v), 0) },
            { key: "fc", label: "Failure cost", value: (r) => r.failure_cost, format: (v) => fmt.num(Number(v), 0) },
            { key: "ic", label: "Idle cost", value: (r) => r.idle_bay_cost, format: (v) => fmt.num(Number(v), 1) },
          ]}
        />
      </Card>
    </>
  );
}

function SweepFacets({ rows }: { rows: SweepRow[] }) {
  const { bundle } = useData();
  const [detail, setDetail] = useState("rolling_reserved_risk");
  const policies = bundle.manifest.policies.map((p) => p.name);

  const facet = (policy: string): EChartsOption => {
    const sel = rows.filter((r) => r.policy === policy);
    const describe = (r: SweepRow) =>
      `${r.slots} bays${r.regular_slots !== r.slots ? ` (${r.regular_slots} regular)` : ""}${r.regular_risk !== null ? ` · preventive ≥ ${fmt.prob(r.regular_risk)}` : ""}${
        r.urgent_risk !== null ? ` · grounding ≥ ${fmt.prob(r.urgent_risk)}` : ""
      }`;
    const point = (r: SweepRow) => ({ value: [r.failures, r.total_cost, r.slots], row: r });
    const size = (v: number[]) => 4 + v[2] * 0.9;
    return {
      title: { text: POLICY_LABELS[policy], subtext: `${sel.length} configurations`, left: 0, top: 0, textStyle: { fontSize: 12 }, subtextStyle: { fontSize: 10 }, itemGap: 2 },
      grid: { left: 52, right: 12, top: 42, bottom: 36 },
      tooltip: {
        trigger: "item",
        formatter: (p: any) => {
          const r = p.data.row as SweepRow;
          return `<b>${POLICY_LABELS[policy]}</b> · config ${r.config_id}${r.is_current ? " · <b>current</b>" : ""}${r.on_frontier ? " · on frontier" : ""}<br/>${describe(r)}<br/>
            mean cost <b>${fmt.num(r.total_cost, 1)}</b> · mean failures <b>${fmt.num(r.failures, 2)}</b> (max ${r.max_failures})<br/>
            active ${fmt.pct(r.active_cycles_pct)} · bay utilization ${fmt.pct(r.bay_utilization_pct)}<br/>in service at end ${fmt.num(r.in_service_at_end, 1)} · waiting ${fmt.num(r.waiting_at_end, 1)}`;
        },
      },
      xAxis: { type: "value", name: "Mean failures", nameLocation: "middle", nameGap: 22, axisLabel: { fontSize: 9 }, min: 0 },
      yAxis: { type: "value", name: "Mean total cost", nameLocation: "middle", nameGap: 38, scale: true, axisLabel: { fontSize: 9 } },
      series: [
        {
          name: "Dominated",
          type: "scatter",
          symbolSize: size,
          itemStyle: { color: NEUTRAL, opacity: 0.55 },
          data: sel.filter((r) => !r.on_frontier && !r.is_current).map(point),
        },
        {
          name: "Within-policy frontier",
          type: "scatter",
          symbolSize: size,
          itemStyle: { color: MODEL_COLORS.reference_forest_risk, borderColor: "#0f172a", borderWidth: 0.8 },
          data: sel.filter((r) => r.on_frontier && !r.is_current).map(point),
          z: 3,
        },
        {
          name: "Current configuration",
          type: "scatter",
          symbol: "diamond",
          symbolSize: 16,
          itemStyle: { color: "#fff", borderColor: STATUS.critical, borderWidth: 2.5 },
          label: { show: true, position: "right", formatter: "current", fontSize: 10, color: TEXT.primary },
          data: sel.filter((r) => r.is_current).map(point),
          z: 4,
        },
      ],
    } as EChartsOption;
  };
  const facets = useMemo(() => policies.map((p) => ({ p, option: facet(p) })), [rows]);

  const filtered = useMemo(
    () =>
      policies.map((p) => {
        const sel = rows.filter((r) => r.policy === p);
        const cur = sel.find((r) => r.is_current)!;
        const ok = sel.filter((r) => r.slots <= cur.slots && r.failures <= cur.failures + 1e-9);
        const best = ok.reduce((a, b) => (b.total_cost < a.total_cost - 1e-9 ? b : a), cur);
        return { p, cur, best };
      }),
    [rows, policies],
  );
  const frontierRows = useMemo(() => rows.filter((r) => r.policy === detail && (r.on_frontier || r.is_current)), [rows, detail]);
  const thr = (v: number | null) => (v === null ? "—" : fmt.prob(v));

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: NEUTRAL }} /> dominated within policy
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full border border-slate-900" style={{ background: MODEL_COLORS.reference_forest_risk }} /> on within-policy
          frontier (bays, failures, cost)
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rotate-45 border-2" style={{ borderColor: STATUS.critical }} /> current configuration
        </span>
        <span>marker size ∝ total bays · every panel has its own scales</span>
      </div>
      <div className="grid gap-3 [&>*]:min-w-0 md:grid-cols-2 2xl:grid-cols-3">
        {facets.map((f) => (
          <Card key={f.p} pad={false} className="relative p-2">
            <HelpButton topic="snapshot.sweep-panel" className="absolute right-2 top-2 z-10" />
            <EChart option={f.option} height={240} />
          </Card>
        ))}
      </div>
      <p className="text-[11px] text-slate-500">
        The frontier is three-dimensional (total bays, mean failures, mean cost), so a frontier point can look dominated in this two-axis view when it
        uses fewer bays.
      </p>
      <div className="grid gap-4 [&>*]:min-w-0 2xl:grid-cols-2">
        <Card
          title="Illustrative filter, within each policy"
          help="snapshot.sweep-filter"
          subtitle="Lowest mean-cost grid configuration using no more total bays and no more mean failures than that policy's current configuration (the CLI's example filter, not an operational failure limit). Rows are not comparable with each other."
        >
          <DataTable
            rows={filtered}
            columns={[
              { key: "p", label: "Fixed policy", align: "left", value: (r) => POLICY_LABELS[r.p] },
              { key: "b", label: "Bays total / regular", value: (r) => `${r.best.slots} / ${r.best.regular_slots}` },
              { key: "rk", label: "Risk reg. / urgent", value: (r) => `${thr(r.best.regular_risk)} / ${thr(r.best.urgent_risk)}` },
              { key: "f", label: "Failures cur → cand.", value: (r) => `${r.cur.failures.toFixed(2)} → ${r.best.failures.toFixed(2)}` },
              { key: "c", label: "Cost cur → cand.", value: (r) => `${fmt.num(r.cur.total_cost, 2)} → ${fmt.num(r.best.total_cost, 2)}` },
            ]}
          />
          <p className="mt-2 text-[11px] text-slate-500">
            Where capacity and threshold change together the comparison does not isolate either effect; a 95% grounding threshold is the edge of the
            grid, not an estimated optimum.
          </p>
        </Card>
        <Card
          title="Frontier rows for one policy"
          help="snapshot.frontier"
          subtitle="Non-dominated configurations at the recorded prices, plus the current configuration (highlighted)."
          actions={<Select value={detail} onChange={setDetail} options={policies.map((p) => ({ value: p, label: POLICY_LABELS[p] }))} />}
        >
          <DataTable
            rows={frontierRows}
            maxHeight={320}
            highlight={(r) => r.is_current}
            initialSort={{ key: "c", dir: 1 }}
            columns={[
              { key: "s", label: "Bays", align: "left", value: (r) => r.slots, format: (v) => String(v) },
              { key: "rs", label: "Regular", value: (r) => r.regular_slots, format: (v) => String(v) },
              { key: "rr", label: "Preventive ≥", value: (r) => r.regular_risk, format: (v) => thr(v as number | null) },
              { key: "ur", label: "Grounding ≥", value: (r) => r.urgent_risk, format: (v) => thr(v as number | null) },
              { key: "f", label: "Mean failures", value: (r) => r.failures, format: (v) => fmt.num(Number(v), 2) },
              { key: "mf", label: "Max", value: (r) => r.max_failures, format: (v) => String(v) },
              { key: "c", label: "Mean cost", value: (r) => r.total_cost, format: (v) => fmt.num(Number(v), 1) },
              { key: "a", label: "Active %", value: (r) => r.active_cycles_pct, format: (v) => fmt.pct(Number(v)) },
            ]}
          />
        </Card>
      </div>
    </>
  );
}

interface VerifyState {
  running: boolean;
  done: number;
  total: number;
  runsChecked: number;
  identical: number;
  mismatches: string[];
  ms: number;
}

function Verify({ expected }: { expected: RunRow[] }) {
  const { bundle } = useData();
  const [state, setState] = useState<VerifyState | null>(null);
  const run = async () => {
    const m = bundle.manifest;
    const config = buildConfig(defaultAssumptions(m), defaultCosts(m), defaultParams(m));
    const allPolicies = [...m.policies, ...m.reference_policies];
    const combos = [...new Set(expected.map((r) => `${r.policy}|${r.model}`))];
    const t0 = performance.now();
    const s: VerifyState = { running: true, done: 0, total: combos.length, runsChecked: 0, identical: 0, mismatches: [], ms: 0 };
    setState({ ...s });
    for (const combo of combos) {
      await new Promise((r) => setTimeout(r));
      const [policyName, model] = combo.split("|");
      const policy = allPolicies.find((p) => p.name === policyName)!;
      const modelIndex = model === "no_forecast" ? null : bundle.replay.modelKeys.indexOf(model);
      const result = runCase(bundle.replay, config, policy, modelIndex);
      for (const row of expected.filter((r) => r.policy === policyName && r.model === model)) {
        const got = result.runs[row.replication - 1];
        s.runsChecked++;
        const same = got && got.failures === row.failures && Math.abs(got.total_cost - row.total_cost) <= 1e-6;
        if (same) s.identical++;
        else
          s.mismatches.push(
            `${POLICY_LABELS[policyName]} · ${MODEL_SHORT[model]} · draw ${row.replication}: browser ${got?.total_cost} / ${got?.failures} vs CLI ${row.total_cost} / ${row.failures}`,
          );
      }
      s.done++;
      s.ms = performance.now() - t0;
      setState({ ...s, mismatches: [...s.mismatches] });
    }
    s.running = false;
    s.ms = performance.now() - t0;
    setState({ ...s, mismatches: [...s.mismatches] });
  };
  const ok = state && !state.running && state.identical === state.runsChecked && state.runsChecked === expected.length;
  return (
    <Card
      title="Browser vs CLI parity"
      help="snapshot.verify"
      subtitle={`Default scenario, ${new Set(expected.map((r) => `${r.policy}|${r.model}`)).size} policy/model combinations × ${bundle.manifest.replications} paired draws = ${expected.length} runs. Compares total cost and failures of every run with maintenance_runs. Runs on the main thread, yielding between combinations.`}
      actions={
        <>
          <Button variant="primary" onClick={run} disabled={state?.running}>
            {state?.running ? "Verifying…" : state ? "Run again" : "Verify browser simulator"}
          </Button>
          <HelpButton topic="snapshot.verify-run" />
        </>
      }
    >
      {!state ? (
        <p className="text-sm text-slate-600">
          Press the button to replay all {expected.length} runs with the TypeScript simulator (including the optimized dispatch and the seeded
          random-slots lottery) and check them against the Python export. The repository&apos;s test suite asserts the same equivalence.
        </p>
      ) : (
        <div className="space-y-3">
          <Progress done={state.done} total={state.total} label={state.running ? "Simulating combinations…" : `Finished in ${(state.ms / 1000).toFixed(1)} s`} />
          <div className="flex flex-wrap items-center gap-3">
            <span
              className={`rounded-lg px-3 py-1.5 text-lg font-semibold tabular-nums ${
                ok ? "bg-emerald-50 text-emerald-800" : state.mismatches.length ? "bg-red-50 text-red-800" : "bg-slate-50 text-slate-800"
              }`}
            >
              {state.identical}/{state.running ? state.runsChecked : expected.length} runs identical
            </span>
            {ok && <span className="text-sm text-emerald-700">✓ Every run matches the CLI snapshot (failures exactly, total cost within 1e-6).</span>}
          </div>
          {state.mismatches.length > 0 && (
            <ul className="max-h-48 list-disc overflow-auto pl-5 text-xs text-red-800">
              {state.mismatches.slice(0, 50).map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
