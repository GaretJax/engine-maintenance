/** Explore one configuration: KPIs vs a chosen baseline, costs, and the shop floor over time. */
import { useEffect, useMemo, useRef, useState } from "react";
import { type BaselineOption, baselineOptions, describeParams, findPolicy, scenarioCase } from "../analysis/scenario";
import { BayBoard, BayGantt, FleetHeatmap, OutcomeSankey, StateArea } from "../charts/shopfloor";
import { EChart, type EChartsOption } from "../components/EChart";
import { useScenarioErrors } from "../components/Sidebar";
import { Badge, Button, Card, Caveat, Kpi, PageHeader, Segmented, Slider, Spinner } from "../components/ui";
import { useData } from "../data/DataContext";
import { HelpButton } from "../help/HelpUI";
import { type CaseResult, runCase, runDetailed } from "../sim/run";
import { type RunMetrics, regularBays } from "../sim/types";
import { useStore } from "../state/store";
import { JOB_COLORS, MODEL_COLORS, MODEL_SHORT, NEUTRAL, POLICY_LABELS, SERIES, STATUS, fmt } from "../theme";

export function BaselinePicker({ options }: { options: BaselineOption[] }) {
  const { baseline, setBaseline } = useStore();
  const groups = [...new Set(options.map((o) => o.group))];
  const current = options.find((o) => o.id === baseline);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
        Compare against baseline <HelpButton topic="studio.baseline" />
      </label>
      <select
        className="max-w-xs rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
        value={baseline}
        onChange={(e) => setBaseline(e.target.value as typeof baseline)}
      >
        {groups.map((g) => (
          <optgroup key={g} label={g}>
            {options
              .filter((o) => o.group === g)
              .map((o) => (
                <option key={o.id} value={o.id} disabled={!o.available} title={o.reason ?? o.description}>
                  {o.label}
                  {!o.available ? " — n/a" : ""}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
      {current && <span className="max-w-xs text-[10px] leading-snug text-slate-500">{current.available ? current.description : current.reason}</span>}
    </div>
  );
}

/** Mean, min, and max of paired per-draw differences. */
function paired(a: RunMetrics[], b: RunMetrics[], key: keyof RunMetrics) {
  const d = a.map((r, k) => r[key] - (b[k]?.[key] ?? Number.NaN));
  return { mean: d.reduce((x, y) => x + y, 0) / d.length, min: Math.min(...d), max: Math.max(...d), all: d };
}

export function useBaseline(options: BaselineOption[]) {
  const { bundle, pool } = useData();
  const { baseline, scenario } = useStore();
  const chosen = options.find((o) => o.id === baseline && o.available) ?? options[0];
  const result = useMemo<CaseResult | null>(() => {
    if (!chosen.spec) return null;
    try {
      return runCase(bundle.replay, chosen.spec.config, chosen.spec.policy, chosen.spec.modelIndex);
    } catch {
      return null;
    }
  }, [bundle, chosen]);
  const [hindsight, setHindsight] = useState<{ key: string; values: number[] } | null>(null);
  const [hProgress, setHProgress] = useState(0);
  const hKey = JSON.stringify([scenario.assumptions, scenario.costs, scenario.params.slots]);
  useEffect(() => {
    if (!chosen.hindsight || hindsight?.key === hKey) return;
    let live = true;
    setHProgress(0);
    const spec = scenarioCase(bundle, scenario);
    pool
      .hindsight(spec.config, (d) => live && setHProgress(d))
      .then((values) => live && setHindsight({ key: hKey, values }))
      .catch(() => live && setHindsight({ key: hKey, values: [] }));
    return () => {
      live = false;
    };
  }, [chosen, hKey, bundle, pool, scenario, hindsight?.key]);
  return { chosen, result, hindsight: hindsight?.key === hKey ? hindsight.values : null, hProgress };
}

export function StudioTab() {
  const { bundle } = useData();
  const { scenario, saved, replication, setReplication } = useStore();
  const errors = useScenarioErrors();
  const engines = bundle.engines;
  const n = bundle.replay.engineCount;
  const spec = useMemo(() => (errors.length ? null : scenarioCase(bundle, scenario)), [bundle, scenario, errors.length]);
  const options = useMemo(() => baselineOptions(bundle, scenario, saved), [bundle, scenario, saved]);
  const { chosen, result: base, hindsight, hProgress } = useBaseline(options);
  const result = useMemo(() => (spec ? runCase(bundle.replay, spec.config, spec.policy, spec.modelIndex) : null), [bundle, spec]);
  const rep = Math.min(replication, scenario.assumptions.replications);
  const detail = useMemo(() => (spec ? runDetailed(bundle.replay, spec.config, spec.policy, spec.modelIndex, rep) : null), [bundle, spec, rep]);
  const cycles = scenario.assumptions.cycles;
  const [tick, setTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [heatMode, setHeatMode] = useState<"state" | "risk">("state");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!playing) return;
    timer.current = window.setInterval(() => setTick((t) => (t >= cycles ? (setPlaying(false), t) : t + 1)), 140);
    return () => window.clearInterval(timer.current);
  }, [playing, cycles]);
  useEffect(() => setTick((t) => Math.min(t, cycles)), [cycles]);

  if (!spec || !result || !detail) {
    return (
      <>
        <PageHeader title="Scenario studio" />
        <Caveat tone="danger" title="Invalid scenario.">
          {errors.join(" ")}
        </Caveat>
      </>
    );
  }
  const s = result.summary;
  const policy = findPolicy(bundle, scenario.policy);
  const regular = regularBays(spec.config, policy);
  const T = bundle.replay.cyclesAvailable;
  const mi = spec.modelIndex!;
  const risk = (t: number, i: number) => bundle.replay.risks[mi * T * n + t * n + i];
  const b = base?.summary;
  const delta = (k: keyof typeof s) => (b ? s[k] - b[k] : null);
  const hMean = hindsight && hindsight.length ? hindsight.reduce((x, y) => x + y, 0) / hindsight.length : null;
  const costDelta = chosen.hindsight ? (hMean !== null ? s.total_cost - hMean : null) : delta("total_cost");

  return (
    <div className="space-y-4">
      <PageHeader
        title="Scenario studio"
        help="studio.page"
        lead="One configuration, simulated live in your browser on the frozen validation fleet with paired service-duration draws. Change anything in the scenario panel; results update instantly."
      >
        <BaselinePicker options={options} />
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge>{POLICY_LABELS[scenario.policy]}</Badge>
        <Badge color={MODEL_COLORS[scenario.model]}>{MODEL_SHORT[scenario.model]}</Badge>
        <Badge>{describeParams(policy, scenario.params)}</Badge>
        <Badge>
          {cycles} cycles · {scenario.assumptions.replications} paired draws · {n} aircraft
        </Badge>
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
        <Kpi help="studio.kpi.cost" label="Total cost (mean)" value={fmt.num(s.total_cost, 0)} delta={costDelta} accent={SERIES[0]} sub={chosen.hindsight ? "Δ vs hindsight bound (≥ 0 gap)" : undefined} />
        <Kpi
          help="studio.kpi.failures"
          label="Failures"
          value={fmt.num(s.failures, 1)}
          sub={`max ${s.max_failures} in a draw`}
          delta={chosen.hindsight ? null : delta("failures")}
          accent={STATUS.critical}
        />
        <Kpi help="studio.kpi.downtime" label="Downtime" value={fmt.pct(s.downtime_pct)} sub={`${fmt.int(s.down_cycles)} aircraft-cycles`} delta={chosen.hindsight ? null : delta("downtime_pct")} deltaFormat={(d) => `${fmt.signed(d, 1)} pp`} />
        <Kpi help="studio.kpi.active" label="Active aircraft-cycles" value={fmt.pct(s.active_cycles_pct)} better="higher" delta={chosen.hindsight ? null : delta("active_cycles_pct")} deltaFormat={(d) => `${fmt.signed(d, 1)} pp`} />
        <Kpi help="studio.kpi.utilization" label="Bay utilization" value={fmt.pct(s.bay_utilization_pct)} better="none" delta={chosen.hindsight ? null : delta("bay_utilization_pct")} deltaFormat={(d) => `${fmt.signed(d, 1)} pp`} />
        <Kpi help="studio.kpi.preventive" label="Preventive jobs" value={fmt.num(s.preventive_jobs, 1)} better="none" delta={chosen.hindsight ? null : delta("preventive_jobs")} accent={JOB_COLORS.preventive} sub="incl. grounded starts" />
        <Kpi help="studio.kpi.corrective" label="Corrective jobs" value={fmt.num(s.corrective_jobs, 1)} delta={chosen.hindsight ? null : delta("corrective_jobs")} accent={JOB_COLORS.failed} />
        <Kpi
          help="studio.kpi.waiting"
          label="Waiting at end"
          value={fmt.num(s.waiting_failed_at_end + s.waiting_grounded_at_end, 1)}
          sub={`${fmt.num(s.high_risk_triggers, 1)} groundings · ${fmt.num(s.in_service_at_end, 1)} in bay`}
          delta={chosen.hindsight || !b ? null : s.waiting_failed_at_end + s.waiting_grounded_at_end - b.waiting_failed_at_end - b.waiting_grounded_at_end}
        />
      </div>
      {chosen.hindsight && hindsight === null && <Spinner label={`Solving hindsight LP with HiGHS (${hProgress}/${scenario.assumptions.replications} draws)…`} />}
      {chosen.hindsight && hindsight !== null && hMean === null && (
        <Caveat tone="danger" title="Hindsight bound unavailable.">The LP solver (WebAssembly) could not run in this environment.</Caveat>
      )}
      {chosen.hindsight && (
        <Caveat tone="info" title="Hindsight bound.">
          A lower bound on cost for rolling shared-bay dispatch without grounding, using actual failure times. It is not a policy, a schedule, or a failure count — only cost is compared.
        </Caveat>
      )}
      {s.failures === 0 && (
        <Caveat title="Zero observed failures">does not establish zero future risk; it is one validation fleet over a finite replay.</Caveat>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <Card help="studio.costs" title="Cost breakdown" subtitle="Mean per run · stacked by cost driver">
          <CostBars result={result} base={base} baseLabel={chosen.label} hindsight={chosen.hindsight ? hMean : null} />
        </Card>
        <Card help="studio.paired" title="Paired comparison per duration draw" subtitle="Same engines and job durations in both arms; the spread shows sensitivity to durations, not to new fleets.">
          <PairedChart result={result} base={chosen.hindsight ? null : base} hindsight={chosen.hindsight ? hindsight : null} baseLabel={chosen.label} />
          {base && !chosen.hindsight && (
            <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
              {(["total_cost", "failures", "down_cycles"] as const).map((k) => {
                const d = paired(result.runs, base.runs, k);
                return (
                  <div key={k} className="rounded-md bg-slate-50 p-2">
                    <div className="text-[10px] uppercase text-slate-500">{k.replace("_", " ")} Δ</div>
                    <div className="font-semibold tabular-nums">{fmt.signed(d.mean, k === "failures" ? 2 : 1)}</div>
                    <div className="text-[10px] tabular-nums text-slate-500">
                      range {fmt.signed(d.min, 1)} … {fmt.signed(d.max, 1)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      <Card
        title="Shop floor"
        help="studio.shopfloor"
        subtitle="Which engine is in which bay, and when. Click a job to jump the playhead. Faded jobs finish after the replay endpoint."
        actions={
          <>
            <span className="text-[11px] text-slate-500">Duration draw</span>
            <Segmented
              size="sm"
              value={String(rep)}
              onChange={(v) => setReplication(Number(v))}
              options={Array.from({ length: Math.min(10, scenario.assumptions.replications) }, (_, k) => ({ value: String(k + 1), label: String(k + 1) }))}
            />
          </>
        }
      >
        <div className="mb-3 flex items-center gap-3">
          <Button size="sm" variant="primary" onClick={() => (tick >= cycles ? (setTick(0), setPlaying(true)) : setPlaying(!playing))}>
            {playing ? "❚❚ Pause" : "▶ Play"}
          </Button>
          <div className="flex-1">
            <Slider value={tick} min={0} max={cycles} onChange={(v) => (setPlaying(false), setTick(v))} format={(v) => `t=${v}`} />
          </div>
        </div>
        <div className="grid gap-4 2xl:grid-cols-[3fr_2fr]">
          <BayGantt run={detail} engines={engines} slots={spec.config.slots} regular={regular} cycles={cycles} tick={tick} onTick={setTick} />
          <BayBoard
            run={detail}
            engines={engines}
            slots={spec.config.slots}
            regular={regular}
            tick={Math.min(tick, cycles)}
            risk={policy.preventive_rule === "risk" || policy.preventive_rule === "optimize" ? risk : undefined}
          />
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          Dispatch sees only each engine's forecast risk up to the current cycle. Actual failure times shown in tooltips are hindsight, for accounting only.
        </p>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[2fr_3fr]">
        <div className="space-y-4">
          <Card help="studio.states" title="Fleet status over time" subtitle={`Draw ${rep}`}>
            <StateArea run={detail} n={n} cycles={cycles} tick={tick} />
          </Card>
          <Card help="studio.outcomes" title="Where the aircraft ended up" subtitle={`Draw ${rep} · each aircraft has at most one job`}>
            <OutcomeSankey run={detail} n={n} cycles={cycles} />
          </Card>
        </div>
        <Card
          title="Fleet timeline"
          help="studio.timeline"
          subtitle="Every aircraft × cycle"
          actions={
            <Segmented
              size="sm"
              value={heatMode}
              onChange={setHeatMode}
              options={[
                { value: "state", label: "State" },
                { value: "risk", label: "Forecast risk" },
              ]}
            />
          }
        >
          <FleetHeatmap run={detail} engines={engines} cycles={cycles} mode={heatMode} risk={risk} tick={tick} modelKey={scenario.model} />
        </Card>
      </div>
    </div>
  );
}

const COST_PARTS = [
  { key: "maintenance_cost", label: "Maintenance (service + setup)", color: SERIES[0] },
  { key: "downtime_cost", label: "Downtime", color: SERIES[3] },
  { key: "failure_cost", label: "Failures", color: STATUS.critical },
  { key: "idle_bay_cost", label: "Idle bays", color: NEUTRAL },
] as const;

function CostBars({ result, base, baseLabel, hindsight }: { result: CaseResult; base: CaseResult | null; baseLabel: string; hindsight: number | null }) {
  const option = useMemo<EChartsOption>(() => {
    const cats = ["This scenario", ...(base && hindsight === null ? [baseLabel] : [])];
    const rows = [result.summary, ...(base && hindsight === null ? [base.summary] : [])];
    return {
      grid: { left: 110, right: 30, top: 30, bottom: 30 },
      legend: { top: 0 },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v) => fmt.num(Number(v), 1) },
      xAxis: { type: "value", name: "Cost units", nameLocation: "middle", nameGap: 22 },
      yAxis: { type: "category", data: cats, inverse: true, axisLabel: { width: 100, overflow: "truncate" } },
      series: [
        ...COST_PARTS.map((p) => ({
          name: p.label,
          type: "bar" as const,
          stack: "c",
          barWidth: 26,
          itemStyle: { color: p.color, borderColor: "#fff", borderWidth: 1 },
          data: rows.map((r) => r[p.key]),
        })),
        ...(hindsight !== null
          ? [
              {
                name: "Hindsight lower bound",
                type: "scatter" as const,
                data: [],
                markLine: {
                  symbol: "none",
                  data: [{ xAxis: hindsight, label: { formatter: `hindsight bound ${fmt.num(hindsight, 0)}`, fontSize: 10 } }],
                  lineStyle: { color: "#191919", type: "dashed" },
                },
              },
            ]
          : []),
      ],
    } as EChartsOption;
  }, [result, base, baseLabel, hindsight]);
  return <EChart option={option} height={200} />;
}

function PairedChart({ result, base, baseLabel, hindsight }: { result: CaseResult; base: CaseResult | null; baseLabel: string; hindsight: number[] | null }) {
  const option = useMemo<EChartsOption>(() => {
    const reps = result.runs.map((r) => `#${r.replication}`);
    const other = hindsight ?? base?.runs.map((r) => r.total_cost) ?? [];
    return {
      grid: { left: 56, right: 16, top: 30, bottom: 30 },
      legend: { top: 0 },
      tooltip: { trigger: "axis", valueFormatter: (v) => fmt.num(Number(v), 1) },
      xAxis: { type: "category", data: reps, name: "Draw", nameLocation: "middle", nameGap: 22 },
      yAxis: { type: "value", scale: true, name: "Total cost" },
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
