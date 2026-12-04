/**
 * Fixed policy, schedule and prices → compare shop-floor parameters and forecast models.
 *
 * Small-multiple heatmaps (bays × one swept parameter) per forecaster, a
 * capacity envelope, and a model comparison at the current parameters.
 */
import { useMemo, useRef, useState } from "react";
import { parseList, range } from "../analysis/grid";
import { findPolicy, modelIndex, scenarioConfig } from "../analysis/scenario";
import { EChart, type EChartsOption } from "../components/EChart";
import { useScenarioErrors } from "../components/Sidebar";
import { Badge, Button, Card, Caveat, DataTable, Field, NumberInput, PageHeader, Progress, Select } from "../components/ui";
import { useData } from "../data/DataContext";
import { applicableParams } from "../sim/config";
import { type CaseResult, runCase } from "../sim/run";
import type { MetricKey, Params, Policy } from "../sim/types";
import { useStore } from "../state/store";
import { MODEL_COLORS, MODEL_SHORT, NEUTRAL, POLICY_LABELS, SEQUENTIAL, SERIES, fmt } from "../theme";
import { CancelledError } from "../workers/pool";

type Better = "lower" | "higher";
interface MetricDef {
  key: MetricKey;
  label: string;
  better: Better;
  format: (v: number) => string;
}

export const METRICS: MetricDef[] = [
  { key: "total_cost", label: "Mean total cost", better: "lower", format: (v) => fmt.num(v, 0) },
  { key: "failures", label: "Mean failures", better: "lower", format: (v) => fmt.num(v, 2) },
  { key: "downtime_pct", label: "Downtime %", better: "lower", format: (v) => fmt.pct(v, 2) },
  { key: "active_cycles_pct", label: "Active cycles %", better: "higher", format: (v) => fmt.pct(v, 2) },
  { key: "bay_utilization_pct", label: "Bay utilization %", better: "higher", format: (v) => fmt.pct(v, 1) },
  { key: "maintenance_cost", label: "Maintenance cost", better: "lower", format: (v) => fmt.num(v, 0) },
  { key: "downtime_cost", label: "Downtime cost", better: "lower", format: (v) => fmt.num(v, 0) },
  { key: "failure_cost", label: "Failure cost", better: "lower", format: (v) => fmt.num(v, 0) },
  { key: "idle_bay_cost", label: "Idle-bay cost", better: "lower", format: (v) => fmt.num(v, 0) },
  { key: "preventive_jobs", label: "Preventive jobs", better: "lower", format: (v) => fmt.num(v, 1) },
];

type Axis = "regularShare" | "regularRisk" | "urgentRisk" | "budget";
const AXIS_LABEL: Record<Axis, string> = {
  regularRisk: "Preventive threshold (risk ≥)",
  urgentRisk: "Grounding threshold (risk ≥)",
  budget: "Spend cap per dispatch",
  regularShare: "Regular share of bays (%)",
};
const AXIS_DEFAULT: Record<Axis, string> = {
  regularShare: "40, 50, 60, 70, 80, 90",
  regularRisk: range(0.05, 0.6, 0.05).join(", "),
  urgentRisk: range(0.5, 0.95, 0.05).join(", "),
  budget: "0, 20, 40, 60, 80, 120, ∞",
};
const axisValueLabel = (axis: Axis, v: number | null) =>
  v === null ? "∞" : axis === "regularRisk" || axis === "urgentRisk" ? fmt.prob(v) : axis === "regularShare" ? `${v}%` : String(v);

/** Apply one swept value; `null` when the combination is not a valid configuration. */
function withAxis(policy: Policy, base: Params, slots: number, axis: Axis, v: number | null): Params | null {
  const share = base.slots > 0 ? (100 * base.regularSlots) / base.slots : 50;
  const p: Params = { ...base, slots, regularSlots: Math.max(1, Math.min(slots - 1, Math.round((slots * share) / 100))) };
  if (axis === "regularShare") p.regularSlots = Math.floor((slots * (v ?? 0)) / 100);
  if (axis === "regularRisk") {
    p.regularRisk = v ?? 0;
    p.urgentRisk = Math.max(p.urgentRisk, p.regularRisk);
  }
  if (axis === "urgentRisk") {
    p.urgentRisk = v ?? 1;
    p.regularRisk = Math.min(p.regularRisk, p.urgentRisk);
  }
  if (axis === "budget") p.budget = v;
  if (policy.reserved && !(p.regularSlots >= 1 && p.regularSlots < slots)) return null;
  return p;
}

interface Cell {
  model: string;
  bays: number;
  y: number | null;
  params: Params;
  result: CaseResult;
}

const metricOf = (r: CaseResult, k: MetricKey) => r.summary[k];

export function LandscapeTab() {
  const { bundle, pool } = useData();
  const { scenario, setScenario } = useStore();
  const errors = useScenarioErrors();
  const m = bundle.manifest;
  const policy = findPolicy(bundle, scenario.policy);
  const use = applicableParams(policy);
  const axes = (Object.keys(AXIS_LABEL) as Axis[]).filter((a) =>
    a === "regularShare" ? use.regularSplit : a === "regularRisk" ? use.regularRisk : a === "urgentRisk" ? use.urgentRisk : use.budget,
  );

  const allModels = m.models.map((x) => x.risk);
  const [models, setModels] = useState<string[]>(allModels);
  const [bays, setBays] = useState<[number, number]>([4, 15]);
  const [axisChoice, setAxis] = useState<Axis | null>(null);
  const axis: Axis | null = axisChoice && axes.includes(axisChoice) ? axisChoice : (axes[0] ?? null);
  const [yText, setYText] = useState<Partial<Record<Axis, string>>>({});
  const [metric, setMetric] = useState<MetricKey>("total_cost");
  const [state, setState] = useState<{ running: boolean; done: number; total: number; error?: string }>({ running: false, done: 0, total: 0 });
  const [results, setResults] = useState<{ key: string; axis: Axis | null; ys: (number | null)[]; bays: number[]; cells: Cell[] } | null>(null);
  const abort = useRef<AbortController | null>(null);

  const def = METRICS.find((x) => x.key === metric)!;
  const ys: (number | null)[] = axis
    ? [...new Set(parseList(yText[axis] ?? AXIS_DEFAULT[axis], axis === "budget"))]
        .filter((v) => v === null || (axis === "regularShare" ? v > 0 && v < 100 : axis === "budget" ? v >= 0 : v >= 0 && v <= 1))
        .sort((a, b) => (a === null ? 1 : b === null ? -1 : a - b))
    : [null];
  const bayList = range(Math.max(1, bays[0]), Math.max(bays[0], bays[1]), 1);
  const plan = useMemo(() => {
    const out: { model: string; bays: number; y: number | null; params: Params }[] = [];
    for (const model of models)
      for (const b of bayList)
        for (const y of ys) {
          const p = axis ? withAxis(policy, scenario.params, b, axis, y) : { ...scenario.params, slots: b, regularSlots: scenario.params.regularSlots };
          if (p) out.push({ model, bays: b, y, params: p });
        }
    return out;
  }, [models, JSON.stringify(bayList), JSON.stringify(ys), axis, policy, scenario.params]); // eslint-disable-line react-hooks/exhaustive-deps

  const lensKey = JSON.stringify([scenario.policy, scenario.assumptions, scenario.costs, axis, scenario.params]);
  const stale = results && results.key !== lensKey;
  const runs = plan.length * scenario.assumptions.replications;
  const estSeconds = (runs * (policy.preventive_rule === "optimize" ? 3 : 1.6)) / 1000 / pool.size;

  const run = async () => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setState({ running: true, done: 0, total: plan.length });
    try {
      const out = await pool.runCases(
        plan.map((c) => ({ config: scenarioConfig(scenario, c.params), policy, modelIndex: modelIndex(bundle, c.model) })),
        { signal: ctrl.signal, onProgress: (done, total) => setState({ running: true, done, total }) },
      );
      setResults({ key: lensKey, axis, ys, bays: bayList, cells: plan.map((c, k) => ({ ...c, result: out[k] })) });
      setState({ running: false, done: plan.length, total: plan.length });
    } catch (e) {
      setState({ running: false, done: 0, total: 0, error: e instanceof CancelledError ? "Cancelled." : String((e as Error).message) });
    }
  };

  // Model comparison at the current parameters: cheap enough to run inline.
  const comparison = useMemo(() => {
    if (errors.length) return null;
    const cfg = scenarioConfig(scenario);
    const rows: { key: string; label: string; color: string; kind: "model" | "reference"; result: CaseResult }[] = allModels.map((k) => ({
      key: k,
      label: MODEL_SHORT[k],
      color: MODEL_COLORS[k],
      kind: "model",
      result: runCase(bundle.replay, cfg, policy, modelIndex(bundle, k)),
    }));
    for (const ref of m.reference_policies)
      rows.push({ key: ref.name, label: POLICY_LABELS[ref.name].replace(" (no forecast)", ""), color: NEUTRAL, kind: "reference", result: runCase(bundle.replay, cfg, ref, null) });
    return rows;
  }, [bundle, scenario, policy, errors.length]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-4">
      <PageHeader
        title="Parameter landscape"
        help="landscape.page"
        lead="Holds the shop-floor model, policy and prices fixed, then maps how the shop-floor parameters and the forecaster change the outcome. Click any heatmap cell to load that configuration into the scenario. To compare dispatch and reservation, use the Optimizer or a policy baseline on the Dashboard."
      />
      <div className="flex flex-wrap gap-2">
        <Badge>① {POLICY_LABELS[scenario.policy]}</Badge>
        <Badge>
          ② prices S{scenario.costs.service}/D{scenario.costs.downtime}/F{scenario.costs.failure}/I{scenario.costs.idle}/U{scenario.costs.setup}
        </Badge>
        <Badge>{scenario.assumptions.replications} paired draws per cell</Badge>
      </div>
      <Caveat title="Same fleet, many configurations.">
        {m.limitation} Differences between neighbouring cells are often within draw-to-draw noise; read the shape of the landscape, not single cells.
      </Caveat>

      {comparison && <ModelComparison rows={comparison} metric={def} current={scenario.model} onPick={(k) => setScenario({ model: k })} />}

      <Card help="landscape.sweep" title="③ × ④ Sweep" subtitle="Each cell is a full paired replay. Parameters not swept keep the scenario's values.">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Forecast models">
            <div className="flex flex-wrap gap-1">
              {allModels.map((k) => {
                const on = models.includes(k);
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setModels(on ? models.filter((x) => x !== k) : allModels.filter((x) => x === k || models.includes(x)))}
                    className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${on ? "border-slate-400 bg-white text-slate-900" : "border-slate-200 bg-slate-50 text-slate-400"}`}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ background: on ? MODEL_COLORS[k] : NEUTRAL }} />
                    {MODEL_SHORT[k]}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="Total bays (from – to)">
            <div className="grid grid-cols-2 gap-1">
              <NumberInput value={bays[0]} min={1} step={1} onChange={(v) => setBays([Math.round(v), bays[1]])} />
              <NumberInput value={bays[1]} min={1} step={1} onChange={(v) => setBays([bays[0], Math.round(v)])} />
            </div>
          </Field>
          <Field label="Second axis" hint={axes.length ? undefined : "no other parameter is used"}>
            {axis ? (
              <Select value={axis} onChange={(v) => setAxis(v)} options={axes.map((a) => ({ value: a, label: AXIS_LABEL[a] }))} className="w-full" />
            ) : (
              <div className="text-xs text-slate-500">Bays only</div>
            )}
          </Field>
          {axis && (
            <Field label="Values" hint={axis === "budget" ? "∞ = unlimited" : undefined}>
              <input
                className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm"
                value={yText[axis] ?? AXIS_DEFAULT[axis]}
                onChange={(e) => setYText({ ...yText, [axis]: e.target.value })}
              />
            </Field>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="primary" onClick={run} disabled={state.running || !plan.length || errors.length > 0}>
            ▶ Run {fmt.int(plan.length)} configurations
          </Button>
          {state.running && (
            <Button variant="ghost" onClick={() => abort.current?.abort()}>
              Cancel
            </Button>
          )}
          <span className="text-xs text-slate-500">
            {fmt.int(runs)} replays · ≈{estSeconds < 1 ? "<1" : Math.ceil(estSeconds)} s on {pool.size} {pool.fallback ? "thread (workers unavailable)" : "workers"}
          </span>
          {errors.length > 0 && <span className="text-xs text-red-700">Fix the scenario first: {errors[0]}</span>}
        </div>
        {(state.running || state.error) && (
          <div className="mt-3">
            {state.running ? <Progress done={state.done} total={state.total} label="Simulating configurations" /> : <p className="text-xs text-slate-500">{state.error}</p>}
          </div>
        )}
      </Card>

      {results && (
        <>
          {stale && (
            <Caveat tone="info" title="Results are from an earlier setting.">
              The policy, schedule, prices, assumptions or fixed parameters changed since this sweep. Run it again to refresh.
            </Caveat>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-600">Metric</span>
            <Select value={metric} onChange={setMetric} options={METRICS.map((x) => ({ value: x.key, label: x.label }))} />
            <span className="text-xs text-slate-500">{def.better === "lower" ? "lower is better" : "higher is better"} · ★ best cell per model · ◆ current scenario</span>
          </div>
          <Heatmaps results={results} metric={def} scenario={scenario} onPick={(c) => setScenario({ model: c.model, params: c.params })} />
          <Card help="landscape.envelope" title="Capacity envelope" subtitle={`Best ${def.label.toLowerCase()} over the swept ${results.axis ? AXIS_LABEL[results.axis].toLowerCase() : "values"}, per bay count.`}>
            <Envelope results={results} metric={def} />
          </Card>
        </>
      )}
    </div>
  );
}

function ModelComparison({
  rows,
  metric,
  current,
  onPick,
}: {
  rows: { key: string; label: string; color: string; kind: "model" | "reference"; result: CaseResult }[];
  metric: MetricDef;
  current: string;
  onPick: (k: string) => void;
}) {
  const [shown, setShown] = useState<MetricKey>("total_cost");
  const def = METRICS.find((x) => x.key === shown) ?? metric;
  const sel = rows.find((r) => r.key === current);
  const option = useMemo<EChartsOption>(() => {
    const ordered = [...rows].sort((a, b) => (metricOf(a.result, shown) - metricOf(b.result, shown)) * (def.better === "lower" ? 1 : -1));
    return {
      grid: { left: 110, right: 70, top: 8, bottom: 24 },
      tooltip: {
        trigger: "item",
        formatter: (p: unknown) => {
          const q = p as { name: string; value: number; dataIndex: number };
          const r = ordered[q.dataIndex];
          const lo = Math.min(...r.result.runs.map((x) => x[shown] as number));
          const hi = Math.max(...r.result.runs.map((x) => x[shown] as number));
          return `<b>${q.name}</b>${r.kind === "reference" ? " (no-forecast benchmark)" : ""}<br/>${def.label}: ${def.format(q.value)}<br/>range over draws: ${def.format(lo)} – ${def.format(hi)}`;
        },
      },
      xAxis: { type: "value", axisLabel: { formatter: (v: number) => (Math.abs(v) >= 1000 ? `${v / 1000}k` : String(v)) } },
      yAxis: { type: "category", inverse: true, data: ordered.map((r) => r.label), axisLabel: { fontWeight: 500 } },
      series: [
        {
          type: "bar",
          barWidth: "60%",
          data: ordered.map((r) => ({
            value: metricOf(r.result, shown),
            itemStyle: {
              color: r.color,
              opacity: r.kind === "reference" ? 0.7 : 1,
              borderRadius: [0, 4, 4, 0],
              borderColor: r.key === current ? "#111" : undefined,
              borderWidth: r.key === current ? 1.5 : 0,
            },
          })),
          label: { show: true, position: "right", formatter: (p: { value: number }) => def.format(p.value), fontSize: 11, color: "#444" },
        },
      ],
    } as EChartsOption;
  }, [rows, shown, def, current]);

  return (
    <Card
      title="Forecasters at the current parameters"
      help="landscape.models"
      subtitle="Same shop-floor model, policy, prices and parameters; only the forecast driving dispatch changes. Grey bars are no-forecast benchmarks (rolling / shared, same bays). Click a model to select it."
      actions={<Select value={shown} onChange={setShown} options={METRICS.map((x) => ({ value: x.key, label: x.label }))} />}
    >
      <div className="grid gap-4 lg:grid-cols-[3fr_4fr]">
        <EChart
          option={option}
          height={Math.max(220, rows.length * 30 + 40)}
          onClick={(p) => {
            const r = rows.find((x) => x.label === (p as { name: string }).name);
            if (r?.kind === "model") onPick(r.key);
          }}
        />
        <DataTable
          rows={rows}
          maxHeight={340}
          highlight={(r) => r.key === current}
          onRowClick={(r) => r.kind === "model" && onPick(r.key)}
          columns={[
            {
              key: "label",
              label: "Forecaster",
              align: "left",
              value: (r) => r.label,
              format: (_, r) => (
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: r.color }} />
                  {r.label}
                  {r.kind === "reference" && <span className="text-[10px] text-slate-400">benchmark</span>}
                </span>
              ),
            },
            { key: "cost", label: "Cost", value: (r) => r.result.summary.total_cost, format: (v) => fmt.num(Number(v), 0), heat: "lower" },
            {
              key: "dcost",
              label: "Δ vs selected",
              value: (r) => (sel ? pairedMean(r.result, sel.result, "total_cost") : null),
              format: (v) => (v === null ? "—" : fmt.signed(Number(v), 0)),
            },
            { key: "fail", label: "Failures", value: (r) => r.result.summary.failures, format: (v) => fmt.num(Number(v), 2), heat: "lower" },
            { key: "down", label: "Downtime %", value: (r) => r.result.summary.downtime_pct, format: (v) => fmt.pct(Number(v), 2), heat: "lower" },
            { key: "util", label: "Util. %", value: (r) => r.result.summary.bay_utilization_pct, format: (v) => fmt.pct(Number(v), 1) },
          ]}
        />
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        Δ is the paired mean over the same duration draws. Forecaster rankings on 132 validation engines are uncertain; see the Forecast models tab for
        out-of-sample metrics.
      </p>
    </Card>
  );
}

function pairedMean(a: CaseResult, b: CaseResult, k: MetricKey) {
  let s = 0;
  for (let i = 0; i < a.runs.length; i++) s += (a.runs[i][k] as number) - (b.runs[i][k] as number);
  return s / a.runs.length;
}

interface Results {
  axis: Axis | null;
  ys: (number | null)[];
  bays: number[];
  cells: Cell[];
}

function Heatmaps({
  results,
  metric,
  scenario,
  onPick,
}: {
  results: Results;
  metric: MetricDef;
  scenario: { model: string; params: Params };
  onPick: (c: Cell) => void;
}) {
  const models = [...new Set(results.cells.map((c) => c.model))];
  // Clip the colour scale to the 5th–85th percentile so a few extreme cells
  // (usually the smallest shops) do not wash out the rest of the landscape.
  const values = results.cells.map((c) => metricOf(c.result, metric.key)).sort((a, b) => a - b);
  const q = (f: number) => values[Math.min(values.length - 1, Math.max(0, Math.round(f * (values.length - 1))))];
  const lo = metric.better === "lower" ? values[0] : q(0.15);
  const hi = metric.better === "lower" ? q(0.85) : values[values.length - 1];
  // Light = good, dark = bad, whichever direction the metric runs.
  const ramp = SEQUENTIAL;
  const rows = results.axis ? results.ys : [null];
  return (
    <Card
      help="landscape.heatmaps"
      title={`${metric.label} by bays × ${results.axis ? AXIS_LABEL[results.axis].toLowerCase() : "configuration"}`}
      subtitle="One panel per forecaster, all on the same colour scale. Empty cells are invalid combinations."
      actions={
        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          <span>{metric.better === "lower" ? metric.format(lo) : `≥ ${metric.format(hi)}`}</span>
          <span className="h-2.5 w-32 rounded-sm" style={{ background: `linear-gradient(90deg, ${ramp.join(",")})` }} />
          <span>{metric.better === "lower" ? `≥ ${metric.format(hi)}` : `≤ ${metric.format(lo)}`}</span>
          <span className="ml-1">better → worse</span>
        </div>
      }
    >
      <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">
        {models.map((model) => (
          <HeatPanel key={model} model={model} results={results} rows={rows} metric={metric} lo={lo} hi={hi} scenario={scenario} onPick={onPick} />
        ))}
      </div>
    </Card>
  );
}

function HeatPanel({
  model,
  results,
  rows,
  metric,
  lo,
  hi,
  scenario,
  onPick,
}: {
  model: string;
  results: Results;
  rows: (number | null)[];
  metric: MetricDef;
  lo: number;
  hi: number;
  scenario: { model: string; params: Params };
  onPick: (c: Cell) => void;
}) {
  const cells = results.cells.filter((c) => c.model === model);
  const yIndex = (y: number | null) => rows.indexOf(y);
  const xIndex = (b: number) => results.bays.indexOf(b);
  const sign = metric.better === "lower" ? 1 : -1;
  const best = [...cells].sort((a, b) => sign * (metricOf(a.result, metric.key) - metricOf(b.result, metric.key)) || a.bays - b.bays)[0];
  const finiteYs = rows.filter((y): y is number => y !== null);
  const atEdge =
    !!best &&
    ((results.bays.length > 1 && (best.bays === results.bays[0] || best.bays === results.bays[results.bays.length - 1])) ||
      (finiteYs.length > 1 && best.y !== null && (best.y === finiteYs[0] || best.y === finiteYs[finiteYs.length - 1])));
  const axisVal = (p: Params): number | null =>
    results.axis === "regularRisk"
      ? p.regularRisk
      : results.axis === "urgentRisk"
        ? p.urgentRisk
        : results.axis === "budget"
          ? p.budget
          : results.axis === "regularShare"
            ? null
            : null;
  const isCurrent = (c: Cell) =>
    c.model === scenario.model &&
    c.params.slots === scenario.params.slots &&
    (results.axis === "regularShare" ? c.params.regularSlots === scenario.params.regularSlots : axisVal(c.params) === axisVal(scenario.params));
  const option = useMemo<EChartsOption>(() => {
    const clamp = (v: number) => Math.min(hi, Math.max(lo, v));
    const data = cells.map((c) => [xIndex(c.bays), yIndex(c.y), clamp(metricOf(c.result, metric.key)), results.cells.indexOf(c), metricOf(c.result, metric.key)]);
    const marks = [
      ...(best ? [{ c: best, sym: "★" }] : []),
      ...cells.filter(isCurrent).map((c) => ({ c, sym: "◆" })),
    ];
    return {
      grid: { left: 52, right: 8, top: 8, bottom: 34 },
      tooltip: {
        formatter: (p: unknown) => {
          const v = (p as { value: number[] }).value;
          const c = results.cells[v[3]];
          if (!c) return "";
          const s = c.result.summary;
          return `<b>${MODEL_SHORT[c.model]}</b> · ${c.params.slots} bays${c.params.regularSlots !== c.params.slots ? ` (${c.params.regularSlots} regular)` : ""}${results.axis ? ` · ${axisValueLabel(results.axis, c.y)}` : ""}<br/>${metric.label}: <b>${metric.format(v[4])}</b><br/>cost ${fmt.num(s.total_cost, 0)} · failures ${fmt.num(s.failures, 2)} · downtime ${fmt.pct(s.downtime_pct, 2)}<br/><span style="color:#888">click to load into the scenario</span>`;
        },
      },
      xAxis: { type: "category", data: results.bays.map(String), name: "Total bays", nameLocation: "middle", nameGap: 22, splitArea: { show: false } },
      yAxis: { type: "category", data: rows.map((y) => (results.axis ? axisValueLabel(results.axis, y) : "")), splitArea: { show: false } },
      visualMap: {
        show: false,
        min: lo,
        max: hi === lo ? lo + 1 : hi,
        dimension: 2,
        inRange: { color: metric.better === "lower" ? SEQUENTIAL : [...SEQUENTIAL].reverse() },
      },
      series: [
        {
          type: "heatmap",
          data,
          itemStyle: { borderColor: "#fff", borderWidth: 1.5, borderRadius: 2 },
          emphasis: { itemStyle: { borderColor: "#111", borderWidth: 1.5 } },
        },
        {
          type: "scatter",
          silent: true,
          symbolSize: 0,
          data: marks.map(({ c, sym }) => ({ value: [xIndex(c.bays), yIndex(c.y)], label: { show: true, formatter: sym, color: "#fff", fontSize: 13, textBorderColor: "#111", textBorderWidth: 2 } })),
        },
      ],
    } as EChartsOption;
  }, [cells, results, rows, metric, lo, hi, scenario]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="min-w-0 rounded-lg border border-slate-200 p-2">
      <div className="mb-1 flex items-center justify-between gap-2 px-1 text-xs">
        <span className="flex items-center gap-1.5 font-semibold text-slate-800">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: MODEL_COLORS[model] }} />
          {MODEL_SHORT[model]}
        </span>
        {best && (
          <span className="truncate text-slate-500">
            ★ {metric.format(metricOf(best.result, metric.key))} at {best.bays} bays
            {results.axis ? ` · ${axisValueLabel(results.axis, best.y)}` : ""}
            {atEdge && <span className="ml-1 text-amber-700" title="The best cell sits on the edge of the swept range: widen it before reading this as an optimum.">· grid edge</span>}
          </span>
        )}
      </div>
      <EChart
        option={option}
        height={Math.max(180, rows.length * 20 + 50)}
        onClick={(p) => {
          const v = (p as { value?: number[]; seriesType?: string }).value;
          if (v && v[3] !== undefined) onPick(results.cells[v[3]]);
        }}
      />
    </div>
  );
}

function Envelope({ results, metric }: { results: Results; metric: MetricDef }) {
  const option = useMemo<EChartsOption>(() => {
    const models = [...new Set(results.cells.map((c) => c.model))];
    const sign = metric.better === "lower" ? 1 : -1;
    return {
      grid: { left: 64, right: 20, top: 34, bottom: 40 },
      legend: { top: 0 },
      tooltip: { trigger: "axis", valueFormatter: (v) => (v === null || v === undefined ? "—" : metric.format(Number(v))) },
      xAxis: { type: "category", data: results.bays.map(String), name: "Total bays", nameLocation: "middle", nameGap: 26 },
      yAxis: { type: "value", scale: true },
      series: models.map((model) => ({
        name: MODEL_SHORT[model],
        type: "line",
        symbolSize: 7,
        lineStyle: { width: 2 },
        itemStyle: { color: MODEL_COLORS[model] ?? SERIES[0] },
        data: results.bays.map((b) => {
          const vals = results.cells.filter((c) => c.model === model && c.bays === b).map((c) => metricOf(c.result, metric.key));
          return vals.length ? vals.reduce((x, y) => (sign * (x - y) <= 0 ? x : y)) : null;
        }),
      })),
    } as EChartsOption;
  }, [results, metric]);
  return <EChart option={option} height={320} />;
}
