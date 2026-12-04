/**
 * Pipeline overview: raw data → engine split → features → forecaster →
 * calibration → fleet replay → dispatch decisions → cost, with live numbers
 * for the working scenario. Each stage opens a detail panel.
 */
import { useMemo, useState, type ReactNode } from "react";
import { describeParams, findPolicy, scenarioCase } from "../analysis/scenario";
import { BayGantt, FleetHeatmap, OutcomeSankey } from "../charts/shopfloor";
import { EChart, type EChartsOption } from "../components/EChart";
import { useScenarioErrors } from "../components/Sidebar";
import { Button, Card, Caveat, PageHeader, Spinner } from "../components/ui";
import { useData, useJson, useTable } from "../data/DataContext";
import { HelpButton } from "../help/HelpUI";
import { runCase, runDetailed } from "../sim/run";
import { regularBays } from "../sim/types";
import { type TabId, useStore } from "../state/store";
import { JOB_COLORS, MODEL_COLORS, MODEL_SHORT, NEUTRAL, POLICY_LABELS, SERIES, STATUS, SUBSET_COLORS, fmt } from "../theme";

type StageId = "raw" | "split" | "features" | "model" | "calibration" | "replay" | "decisions" | "cost";

interface SubsetRow {
  subset: string;
  operating_conditions: number;
  fault_modes: string;
  train_engines: number;
  train_cycles: number;
  test_engines: number;
  test_cycles: number;
}
interface SplitRow {
  subset: string;
  engine_id: number;
  partition: string;
  cycles_to_failure: number;
}
interface RiskMetricRow {
  subset: string;
  model: string;
  inspections: number;
  events: number;
  brier: number;
  mean_probability: number;
  observed_rate: number;
}
interface Calibration {
  horizon: number;
  inspections: number;
  events: number;
  curves: Record<string, { center: number; scale: number; slope: number; intercept: number }>;
}
type ModelsJson = Record<string, Record<string, { features: string[]; importance_kind?: string; importance?: number[]; params: Record<string, unknown> }>>;

const OFFLINE = { label: "offline", bg: "#f1f5f9", fg: "#475569" };
const LIVE = { label: "live", bg: "#dcfce7", fg: "#166534" };
const PHASE: Record<StageId, typeof OFFLINE> = {
  raw: OFFLINE,
  split: OFFLINE,
  features: OFFLINE,
  model: OFFLINE,
  calibration: OFFLINE,
  replay: LIVE,
  decisions: LIVE,
  cost: LIVE,
};

const PARTITION_LABEL: Record<string, string> = { fit: "Model fitting", calibration: "Calibration", validation: "Validation replay" };
const PARTITION_COLOR: Record<string, string> = { fit: SERIES[0], calibration: SERIES[3], validation: SERIES[2] };

export function PipelineTab() {
  const { bundle } = useData();
  const { scenario, setTab } = useStore();
  const errors = useScenarioErrors();
  const m = bundle.manifest;
  const inventory = useTable<SubsetRow>("subset_inventory");
  const splits = useTable<SplitRow>("engine_splits");
  const riskMetrics = useTable<RiskMetricRow>("validation_risk_metrics");
  const calibration = useJson<Calibration>("tables/risk_calibration.json");
  const models = useJson<ModelsJson>("models.json");
  const [stage, setStage] = useState<StageId>("decisions");

  const spec = useMemo(() => (errors.length ? null : scenarioCase(bundle, scenario)), [bundle, scenario, errors.length]);
  const result = useMemo(() => (spec ? runCase(bundle.replay, spec.config, spec.policy, spec.modelIndex) : null), [bundle, spec]);
  const detail = useMemo(() => (spec ? runDetailed(bundle.replay, spec.config, spec.policy, spec.modelIndex, 1) : null), [bundle, spec]);
  const policy = findPolicy(bundle, scenario.policy);
  const modelMeta = m.models.find((x) => x.risk === scenario.model)!;
  const partCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of splits ?? []) c[r.partition] = (c[r.partition] ?? 0) + 1;
    return c;
  }, [splits]);
  const featureCount = scenario.model === "age_risk" ? 1 : (models?.[modelMeta.rul]?.FD001?.features.length ?? null);
  const brier = riskMetrics?.find((r) => r.subset === "All" && r.model === scenario.model)?.brier;
  const s = result?.summary;

  const stages: { id: StageId; title: string; value: ReactNode; caption: ReactNode; tone: string }[] = [
    {
      id: "raw",
      title: "Raw data",
      value: inventory ? fmt.int(inventory.reduce((a, r) => a + r.train_engines, 0)) : "…",
      caption: inventory ? `run-to-failure engines · ${inventory.length} C-MAPSS subsets` : "loading",
      tone: "#475569",
    },
    {
      id: "split",
      title: "Engine split",
      value: splits ? `${partCounts.fit ?? 0} · ${partCounts.calibration ?? 0} · ${partCounts.validation ?? 0}` : "…",
      caption: "fit · calibrate · replay (by engine, no leakage)",
      tone: "#475569",
    },
    {
      id: "features",
      title: "Features",
      value: featureCount ?? "…",
      caption: scenario.model === "age_risk" ? "age only" : "settings, sensors, short rolling means",
      tone: MODEL_COLORS[scenario.model],
    },
    {
      id: "model",
      title: "Forecaster",
      value: modelMeta.label,
      caption: brier !== undefined ? `validation Brier ${brier.toFixed(3)}` : "frozen RUL model",
      tone: MODEL_COLORS[scenario.model],
    },
    {
      id: "calibration",
      title: "Calibration",
      value: `${m.risk_horizon}-cycle risk`,
      caption: calibration ? `logistic on ${calibration.inspections} inspections, ${calibration.events} events` : "logistic link",
      tone: MODEL_COLORS[scenario.model],
    },
    {
      id: "replay",
      title: "Fleet replay",
      value: `${m.engine_count} × ${scenario.assumptions.cycles}`,
      caption: `engines × cycles · ${scenario.assumptions.replications} paired duration draws`,
      tone: SERIES[2],
    },
    {
      id: "decisions",
      title: "Decisions",
      value: s ? fmt.num(s.preventive_jobs + s.corrective_jobs, 1) : "—",
      caption: s ? `jobs per run · ${fmt.num(s.preventive_jobs, 1)} preventive, ${fmt.num(s.corrective_jobs, 1)} after failure` : "invalid scenario",
      tone: SERIES[1],
    },
    {
      id: "cost",
      title: "Cost",
      value: s ? fmt.int(s.total_cost) : "—",
      caption: s ? `mean per run · ${fmt.num(s.failures, 2)} failures · ${fmt.pct(s.downtime_pct, 1)} downtime` : "invalid scenario",
      tone: STATUS.critical,
    },
  ];

  const go = (t: TabId) => () => setTab(t);

  return (
    <div className="space-y-4">
      <PageHeader
        title="From sensor data to shop-floor cost"
        help="pipeline.page"
        lead={
          <>
            How the working scenario is produced: frozen forecasters score the validation engines, a calibrated {m.risk_horizon}-cycle failure
            probability drives the dispatch rules of <b>{POLICY_LABELS[scenario.policy]}</b>, and the replay prices every cycle. Numbers update with the
            scenario panel; click a stage for details.
          </>
        }
      />

      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4 2xl:grid-cols-8">
        {stages.map((st, i) => (
          <li key={st.id} className="min-w-0">
            <button
              type="button"
              onClick={() => setStage(st.id)}
              className={`relative flex h-full w-full flex-col rounded-xl border bg-white px-3 pb-2.5 pt-3 text-left shadow-sm transition ${
                stage === st.id ? "border-slate-900 ring-2 ring-slate-900/10" : "border-slate-200 hover:border-slate-400"
              }`}
            >
              <span className="absolute inset-x-0 top-0 h-1 rounded-t-xl" style={{ background: st.tone }} />
              <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[9px] text-slate-600">{i + 1}</span>
                <span className="truncate">{st.title}</span>
                <HelpButton topic={`pipeline.${st.id}`} />
                <span className="ml-auto shrink-0 rounded px-1 text-[9px] font-medium normal-case tracking-normal" style={{ background: PHASE[st.id].bg, color: PHASE[st.id].fg }}>
                  {PHASE[st.id].label}
                </span>
              </span>
              <span className="mt-1 text-base font-semibold leading-tight tabular-nums text-slate-900">{st.value}</span>
              <span className="mt-0.5 text-[11px] leading-snug text-slate-500">{st.caption}</span>
            </button>
          </li>
        ))}
      </ol>
      <p className="text-[11px] text-slate-500">
        <b>Offline</b> stages were run once by the CLI and frozen into the export. <b>Live</b> stages are re-simulated in your browser for every change.
      </p>

      {errors.length > 0 && (
        <Caveat tone="danger" title="The scenario is invalid.">
          {errors.join(" ")}
        </Caveat>
      )}

      <Card
        title={stages.find((x) => x.id === stage)!.title}
        help={`pipeline.${stage}`}
        actions={
          <StageLink stage={stage} go={go} />
        }
      >
        {stage === "raw" && (inventory ? <RawPanel rows={inventory} /> : <Spinner label="Loading inventory" />)}
        {stage === "split" && (splits ? <SplitPanel rows={splits} /> : <Spinner label="Loading split" />)}
        {stage === "features" &&
          (scenario.model === "age_risk" ? (
            <p className="text-sm text-slate-600">
              The age-only forecaster uses nothing but the engine's age in cycles: the naive benchmark every sensor model must beat.
            </p>
          ) : models ? (
            <FeaturesPanel models={models} rul={modelMeta.rul} model={scenario.model} />
          ) : (
            <Spinner label="Loading model metadata" />
          ))}
        {stage === "model" && (riskMetrics ? <ModelPanel rows={riskMetrics} selected={scenario.model} /> : <Spinner label="Loading metrics" />)}
        {stage === "calibration" && (calibration ? <CalibrationPanel cal={calibration} selected={modelMeta.rul} /> : <Spinner label="Loading calibration" />)}
        {stage === "replay" && detail && (
          <>
            <p className="mb-2 text-xs text-slate-600">
              The {m.engine_count} validation engines enter the replay at their observed age and fail at their recorded end of life unless serviced
              first. Below: fleet state per engine over the first duration draw, sorted by failure time.
            </p>
            <FleetHeatmap run={detail} engines={bundle.engines} cycles={scenario.assumptions.cycles} mode="state" tick={0} modelKey={scenario.model} />
          </>
        )}
        {stage === "decisions" && detail && spec && (
          <>
            <p className="mb-2 text-xs text-slate-600">
              {POLICY_LABELS[scenario.policy]} · {describeParams(policy, scenario.params)}. Bay occupancy in the first duration draw: each bar is a
              job, coloured by why it started.
            </p>
            <BayGantt
              run={detail}
              engines={bundle.engines}
              slots={spec.config.slots}
              regular={regularBays(spec.config, policy)}
              cycles={scenario.assumptions.cycles}
              tick={scenario.assumptions.cycles}
            />
          </>
        )}
        {stage === "cost" && detail && result && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <h4 className="mb-1 text-xs font-semibold text-slate-700">Where the {m.engine_count} engines end up (first draw)</h4>
              <OutcomeSankey run={detail} n={m.engine_count} cycles={scenario.assumptions.cycles} />
            </div>
            <div>
              <h4 className="mb-1 text-xs font-semibold text-slate-700">Mean cost per run, by driver</h4>
              <CostWaterfall summary={result.summary} />
            </div>
          </div>
        )}
      </Card>

      <Caveat title="Read the costs as illustrative.">
        {m.limitation} Prices are scenario inputs, not estimates of real airline costs.
      </Caveat>
    </div>
  );
}

function StageLink({ stage, go }: { stage: StageId; go: (t: TabId) => () => void }) {
  const map: Record<StageId, [TabId, string]> = {
    raw: ["data", "Explore the data"],
    split: ["data", "Explore the data"],
    features: ["models", "Model details"],
    model: ["models", "Compare forecasters"],
    calibration: ["forecasts", "Forecast explorer"],
    replay: ["studio", "Scenario studio"],
    decisions: ["studio", "Scenario studio"],
    cost: ["optimizer", "Optimize parameters"],
  };
  const [tab, label] = map[stage];
  return (
    <Button size="sm" variant="ghost" onClick={go(tab)}>
      {label} →
    </Button>
  );
}

function RawPanel({ rows }: { rows: SubsetRow[] }) {
  const option = useMemo<EChartsOption>(
    () => ({
      grid: { left: 56, right: 16, top: 30, bottom: 28 },
      legend: { top: 0 },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      xAxis: { type: "category", data: rows.map((r) => r.subset) },
      yAxis: { type: "value", name: "Engines" },
      series: [
        { name: "Training (run to failure)", type: "bar", data: rows.map((r) => r.train_engines), itemStyle: { color: SERIES[0], borderRadius: [4, 4, 0, 0] } },
        { name: "Test (censored)", type: "bar", data: rows.map((r) => r.test_engines), itemStyle: { color: NEUTRAL, borderRadius: [4, 4, 0, 0] } },
      ],
    }),
    [rows],
  );
  return (
    <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
      <EChart option={option} height={240} />
      <table className="w-full self-start text-xs">
        <thead>
          <tr className="border-b border-slate-200 text-slate-500">
            <th className="py-1 text-left font-medium">Subset</th>
            <th className="text-right font-medium">Conditions</th>
            <th className="text-right font-medium">Fault modes</th>
            <th className="text-right font-medium">Train cycles</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.subset} className="border-b border-slate-100">
              <td className="py-1 font-semibold" style={{ color: SUBSET_COLORS[r.subset] }}>
                {r.subset}
              </td>
              <td className="text-right tabular-nums">{r.operating_conditions}</td>
              <td className="text-right">{r.fault_modes}</td>
              <td className="text-right tabular-nums">{fmt.int(r.train_cycles)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-slate-500 lg:col-span-2">
        NASA C-MAPSS turbofan simulations: each engine runs from an unknown initial wear to failure. Only the training files have known failure times,
        so every split below comes from them.
      </p>
    </div>
  );
}

function SplitPanel({ rows }: { rows: SplitRow[] }) {
  const option = useMemo<EChartsOption>(() => {
    const subsets = [...new Set(rows.map((r) => r.subset))];
    const parts = ["fit", "calibration", "validation"];
    const links = subsets.flatMap((s) =>
      parts.map((p) => ({ source: s, target: PARTITION_LABEL[p], value: rows.filter((r) => r.subset === s && r.partition === p).length })),
    );
    return {
      tooltip: { trigger: "item" },
      series: [
        {
          type: "sankey",
          left: 8,
          right: 140,
          top: 8,
          bottom: 8,
          nodeWidth: 12,
          nodeGap: 10,
          label: { fontSize: 11, color: "#333", formatter: (p: { name: string; value: number }) => `${p.name}  ${p.value}` },
          lineStyle: { color: "gradient", opacity: 0.35 },
          data: [
            ...subsets.map((s) => ({ name: s, itemStyle: { color: SUBSET_COLORS[s] } })),
            ...parts.map((p) => ({ name: PARTITION_LABEL[p], itemStyle: { color: PARTITION_COLOR[p] } })),
          ],
          links: links.filter((l) => l.value > 0),
        },
      ],
    } as EChartsOption;
  }, [rows]);
  return (
    <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
      <EChart option={option} height={260} />
      <div className="space-y-2 text-xs text-slate-600">
        <p>
          Engines, not rows, are split, so no engine's history leaks between fitting and evaluation. Each subset keeps its share in every partition.
        </p>
        <ul className="space-y-1">
          <li>
            <b style={{ color: PARTITION_COLOR.fit }}>Model fitting</b>: trains and cross-validates the RUL forecasters.
          </li>
          <li>
            <b style={{ color: PARTITION_COLOR.calibration }}>Calibration</b>: maps each forecast to a failure probability.
          </li>
          <li>
            <b style={{ color: PARTITION_COLOR.validation }}>Validation replay</b>: the fleet the shop floor is simulated on. It was also used to choose
            the snapshot's settings, so it is not a clean test set.
          </li>
        </ul>
      </div>
    </div>
  );
}

function FeaturesPanel({ models, rul, model }: { models: ModelsJson; rul: string; model: string }) {
  const subsets = Object.keys(models[rul] ?? {});
  const [subset, setSubset] = useState(subsets[0]);
  const entry = models[rul]?.[subset];
  const option = useMemo<EChartsOption | null>(() => {
    if (!entry?.importance) return null;
    const pairs = entry.features.map((f, i) => [f, entry.importance![i]] as const).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 12).reverse();
    return {
      grid: { left: 130, right: 30, top: 8, bottom: 24 },
      tooltip: { trigger: "item" },
      xAxis: { type: "value" },
      yAxis: { type: "category", data: pairs.map((p) => p[0]) },
      series: [
        {
          type: "bar",
          data: pairs.map((p) => ({ value: +p[1].toFixed(4), itemStyle: { color: p[1] < 0 ? SERIES[1] : MODEL_COLORS[model], borderRadius: 3 } })),
        },
      ],
    } as EChartsOption;
  }, [entry, model]);
  if (!entry) return null;
  return (
    <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
      <div>
        <div className="mb-2 flex flex-wrap gap-1">
          {subsets.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSubset(s)}
              className={`rounded-full border px-2 py-0.5 text-xs ${s === subset ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 text-slate-600"}`}
            >
              {s}
            </button>
          ))}
        </div>
        {option ? (
          <EChart option={option} height={300} />
        ) : (
          <p className="text-sm text-slate-500">This model type does not expose per-feature importances.</p>
        )}
      </div>
      <div className="space-y-2 text-xs text-slate-600">
        <p>
          <b>{entry.features.length} features</b> per subset: age, operating settings, 21 sensors and their short rolling means.
          {entry.importance_kind === "standardized_coefficient"
            ? " Bars are standardized ridge coefficients (sign shows direction)."
            : entry.importance_kind === "impurity"
              ? " Bars are impurity importances, which favour high-cardinality features."
              : ""}
        </p>
        <div className="rounded-md bg-slate-50 p-2 font-mono text-[11px] leading-relaxed text-slate-700">
          {Object.entries(entry.params).map(([k, v]) => (
            <div key={k}>
              {k} = {JSON.stringify(v)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ModelPanel({ rows, selected }: { rows: RiskMetricRow[]; selected: string }) {
  const all = rows.filter((r) => r.subset === "All").sort((a, b) => a.brier - b.brier);
  const option = useMemo<EChartsOption>(
    () => ({
      grid: { left: 110, right: 50, top: 8, bottom: 24 },
      tooltip: { trigger: "item" },
      xAxis: { type: "value", name: "Brier (lower is better)", nameLocation: "middle", nameGap: 22 },
      yAxis: { type: "category", inverse: true, data: all.map((r) => MODEL_SHORT[r.model] ?? r.model) },
      series: [
        {
          type: "bar",
          data: all.map((r) => ({
            value: +r.brier.toFixed(4),
            itemStyle: { color: MODEL_COLORS[r.model], opacity: r.model === selected ? 1 : 0.45, borderRadius: [0, 4, 4, 0] },
          })),
          label: { show: true, position: "right", fontSize: 11, formatter: (p: { value: number }) => p.value.toFixed(3) },
        },
      ],
    }) as EChartsOption,
    [all, selected],
  );
  const r = all.find((x) => x.model === selected);
  return (
    <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
      <EChart option={option} height={240} />
      <div className="space-y-2 text-xs text-slate-600">
        <p>
          Each forecaster predicts remaining useful life; after calibration it is scored on whether the engine fails within the risk horizon, on one
          inspection per validation engine.
        </p>
        {r && (
          <p>
            <b>{MODEL_SHORT[selected]}</b>: mean predicted risk {fmt.prob(r.mean_probability, 1)} vs observed {fmt.prob(r.observed_rate, 1)} on{" "}
            {r.inspections} inspections ({r.events} events).
          </p>
        )}
        <p className="text-slate-500">With so few events, Brier differences between the tree models are within noise.</p>
      </div>
    </div>
  );
}

function CalibrationPanel({ cal, selected }: { cal: Calibration; selected: string }) {
  const option = useMemo<EChartsOption>(() => {
    const xs = Array.from({ length: 61 }, (_, i) => i * 5);
    const curve = (k: string) => {
      const c = cal.curves[k];
      return xs.map((x) => {
        const z = c.intercept + c.slope * ((x - c.center) / c.scale);
        return [x, 1 / (1 + Math.exp(-z))];
      });
    };
    return {
      grid: { left: 52, right: 16, top: 30, bottom: 40 },
      legend: { top: 0, type: "scroll" },
      tooltip: { trigger: "axis", valueFormatter: (v) => fmt.prob(Number(v), 1) },
      xAxis: { type: "value", name: "Forecast remaining life (cycles)", nameLocation: "middle", nameGap: 26, max: 300 },
      yAxis: { type: "value", max: 1, axisLabel: { formatter: (v: number) => `${Math.round(v * 100)}%` } },
      series: Object.keys(cal.curves).map((k) => {
        const risk = k.replace(/_rul$/, "_risk");
        return {
          name: MODEL_SHORT[risk] ?? k,
          type: "line",
          showSymbol: false,
          data: curve(k),
          lineStyle: { width: k === selected ? 3 : 1.5, opacity: k === selected ? 1 : 0.5 },
          itemStyle: { color: MODEL_COLORS[risk] },
          z: k === selected ? 5 : 1,
        };
      }),
    } as EChartsOption;
  }, [cal, selected]);
  return (
    <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
      <EChart option={option} height={260} />
      <div className="space-y-2 text-xs text-slate-600">
        <p>
          A one-variable logistic regression, fitted on the calibration engines ({cal.inspections} inspections, {cal.events} failures within{" "}
          {cal.horizon} cycles), turns each forecast into the probability of failing within the next {cal.horizon} cycles.
        </p>
        <p>The shop floor only ever sees this probability: thresholds and the optimized dispatch rank engines by it.</p>
        <p className="text-slate-500">Steeper curves separate risky and safe engines more sharply.</p>
      </div>
    </div>
  );
}

function CostWaterfall({ summary }: { summary: Record<string, number> }) {
  const parts = [
    { key: "maintenance_cost", label: "Maintenance", color: JOB_COLORS.preventive ?? SERIES[0] },
    { key: "downtime_cost", label: "Downtime", color: SERIES[3] },
    { key: "failure_cost", label: "Failures", color: STATUS.critical },
    { key: "idle_bay_cost", label: "Idle bays", color: NEUTRAL },
  ];
  const option = useMemo<EChartsOption>(() => {
    let acc = 0;
    const base: number[] = [];
    const vals: number[] = [];
    for (const p of parts) {
      base.push(acc);
      vals.push(summary[p.key]);
      acc += summary[p.key];
    }
    return {
      grid: { left: 56, right: 16, top: 16, bottom: 28 },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, formatter: (ps: unknown) => {
        const p = (ps as { name: string; value: number; seriesName: string }[]).find((x) => x.seriesName === "value");
        return p ? `${p.name}: ${fmt.num(p.value, 1)}` : "";
      } },
      xAxis: { type: "category", data: [...parts.map((p) => p.label), "Total"] },
      yAxis: { type: "value" },
      series: [
        { name: "base", type: "bar", stack: "w", silent: true, itemStyle: { color: "transparent" }, data: [...base, 0] },
        {
          name: "value",
          type: "bar",
          stack: "w",
          barWidth: "55%",
          label: { show: true, position: "top", fontSize: 11, formatter: (p: { value: number }) => fmt.int(p.value) },
          data: [
            ...parts.map((p, i) => ({ value: +vals[i].toFixed(1), itemStyle: { color: p.color, borderRadius: 3 } })),
            { value: +acc.toFixed(1), itemStyle: { color: "#1f2937", borderRadius: 3 } },
          ],
        },
      ],
    } as EChartsOption;
  }, [summary]); // eslint-disable-line react-hooks/exhaustive-deps
  return <EChart option={option} height={260} />;
}
