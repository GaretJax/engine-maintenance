/**
 * Pipeline overview: raw data → engine split → features → forecaster →
 * calibration → fleet replay → cost → results against a baseline, with live
 * numbers for the working scenario. Each stage opens a detail panel.
 */
import { useMemo, useState, type ReactNode } from "react";
import { type BaselineOption, baselineOptions, scenarioCase } from "../analysis/scenario";
import { FleetHeatmap, OutcomeSankey } from "../charts/shopfloor";
import { ChangeTornados } from "../charts/tornado";
import { EChart, type EChartsOption } from "../components/EChart";
import { useScenarioErrors } from "../components/Sidebar";
import { Button, Card, Caveat, Kpi, PageHeader, Segmented, Spinner } from "../components/ui";
import { useData, useJson, useTable } from "../data/DataContext";
import { FeatureDots, MiniArea, MiniBars, MiniCurve, PipelineFlow, Segments, type FlowStage, type StageId } from "./pipeline/Flow";
import { type CaseResult, runCase, runDetailed } from "../sim/run";
import { type TabId, useStore } from "../state/store";
import { JOB_COLORS, MODEL_COLORS, MODEL_SHORT, NEUTRAL, POLICY_LABELS, SERIES, STATUS, SUBSET_COLORS, fmt } from "../theme";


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

const PARTITION_LABEL: Record<string, string> = { fit: "Model fitting", calibration: "Calibration", validation: "Validation replay" };
const PARTITION_COLOR: Record<string, string> = { fit: SERIES[0], calibration: SERIES[3], validation: SERIES[2] };

export function PipelineTab() {
  const { bundle } = useData();
  const { scenario, saved, setTab } = useStore();
  const errors = useScenarioErrors();
  const m = bundle.manifest;
  const inventory = useTable<SubsetRow>("subset_inventory");
  const splits = useTable<SplitRow>("engine_splits");
  const riskMetrics = useTable<RiskMetricRow>("validation_risk_metrics");
  const calibration = useJson<Calibration>("tables/risk_calibration.json");
  const models = useJson<ModelsJson>("models.json");
  const [stage, setStage] = useState<StageId>("results");
  const [baseId, setBaseId] = useState<string>("ref:run_to_failure");

  const spec = useMemo(() => (errors.length ? null : scenarioCase(bundle, scenario)), [bundle, scenario, errors.length]);
  const result = useMemo(() => (spec ? runCase(bundle.replay, spec.config, spec.policy, spec.modelIndex) : null), [bundle, spec]);
  const detail = useMemo(() => (spec ? runDetailed(bundle.replay, spec.config, spec.policy, spec.modelIndex, 1) : null), [bundle, spec]);
  // Baselines for the results stage: what planning buys (no-forecast benchmarks) and what sensors add (age-only forecast).
  const bases = useMemo(
    () => baselineOptions(bundle, scenario, saved).filter((o) => o.available && (o.id.startsWith("ref:") || o.id === "age-model")),
    [bundle, scenario, saved],
  );
  const base = bases.find((o) => o.id === baseId) ?? bases[0];
  const baseResult = useMemo<CaseResult | null>(() => {
    if (!base?.spec) return null;
    try {
      return runCase(bundle.replay, base.spec.config, base.spec.policy, base.spec.modelIndex);
    } catch {
      return null;
    }
  }, [bundle, base]);
  const modelMeta = m.models.find((x) => x.risk === scenario.model)!;
  const partCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of splits ?? []) c[r.partition] = (c[r.partition] ?? 0) + 1;
    return c;
  }, [splits]);
  const featureCount = scenario.model === "age_risk" ? 1 : (models?.[modelMeta.rul]?.FD001?.features.length ?? null);
  const brier = riskMetrics?.find((r) => r.subset === "All" && r.model === scenario.model)?.brier;
  const s = result?.summary;
  const bs = baseResult?.summary;
  const reduction = s && bs && bs.total_cost > 0 ? 100 * (1 - s.total_cost / bs.total_cost) : null;

  const mColor = MODEL_COLORS[scenario.model];
  const trainEngines = inventory ? inventory.reduce((a, r) => a + r.train_engines, 0) : null;
  const curve = calibration?.curves[modelMeta.rul];
  const downSeries = useMemo(() => {
    const tr = detail?.trace;
    if (!tr) return [];
    const n = m.engine_count;
    const out: number[] = [];
    for (let t = 0; t * n < tr.states.length && t <= scenario.assumptions.cycles; t++) {
      let c = 0;
      for (let i = 0; i < n; i++) {
        const st = tr.states[t * n + i];
        if (st === 1 || st === 2 || st === 3) c++;
      }
      out.push(c);
    }
    return out;
  }, [detail, m.engine_count, scenario.assumptions.cycles]);
  const glyph: Partial<Record<StageId, ReactNode>> = {
    raw: inventory && (
      <Segments parts={inventory.map((r) => ({ label: r.subset, value: r.train_engines, color: SUBSET_COLORS[r.subset] ?? NEUTRAL }))} />
    ),
    split: splits && (
      <Segments
        parts={(["fit", "calibration", "validation"] as const).map((k) => ({ label: { fit: "fit", calibration: "calibrate", validation: "replay" }[k], value: partCounts[k] ?? 0, color: PARTITION_COLOR[k] }))}
      />
    ),
    features:
      scenario.model === "age_risk" ? (
        <FeatureDots groups={[{ label: "age", n: 1, color: "#334155" }]} />
      ) : (
        <FeatureDots
          groups={[
            { label: "age", n: 1, color: "#334155" },
            { label: "settings", n: 3, color: "#94a3b8" },
            { label: "sensors", n: 21, color: mColor },
            { label: "2-cycle means", n: 21, color: `${mColor}88` },
          ]}
        />
      ),
    model: riskMetrics && (
      <span className="block">
        <MiniBars
          items={m.models.map((x) => ({ label: x.label, value: riskMetrics.find((r) => r.subset === "All" && r.model === x.risk)?.brier ?? 0, color: MODEL_COLORS[x.risk], active: x.risk === scenario.model }))}
        />
        <span className="mt-0.5 block text-[10px] text-slate-500">Brier of the six forecasters · lower is better</span>
      </span>
    ),
    calibration: curve && (
      <span className="block">
        <MiniCurve
          f={(x) => 1 / (1 + Math.exp(-(curve.intercept + (curve.slope * (x - curve.center)) / curve.scale)))}
          xMax={200}
          refs={[scenario.params.regularRisk, scenario.params.urgentRisk]}
          color={mColor}
        />
        <span className="mt-0.5 block text-[10px] text-slate-500">RUL 0 → 200 cycles · dashed: your thresholds</span>
      </span>
    ),
    replay: downSeries.length > 0 && (
      <span className="block">
        <MiniArea values={downSeries} max={Math.max(...downSeries)} color="#0f766e" />
        <span className="mt-0.5 block text-[10px] text-slate-500">aircraft down per cycle (peak {Math.max(...downSeries)}), draw 1</span>
      </span>
    ),
    cost: s && (
      <Segments
        parts={[
          { label: "maintenance", value: s.maintenance_cost, color: SERIES[0] },
          { label: "downtime", value: s.downtime_cost, color: STATUS.serious },
          { label: "failures", value: s.failure_cost, color: STATUS.critical },
          { label: "idle", value: s.idle_bay_cost, color: NEUTRAL },
        ].map((p) => ({ ...p, text: s.total_cost > 0 ? fmt.pct((100 * p.value) / s.total_cost, 0) : "" }))}
      />
    ),
    results: s && bs && <ResultBars s={s} b={bs} />,
  };
  const edges: Partial<Record<StageId, string>> = {
    raw: trainEngines ? `${trainEngines} engine histories` : "engine histories",
    split: "fit engines' cycles",
    features: `${featureCount ?? "…"} feature${featureCount === 1 ? "" : "s"} per cycle`,
    model: "RUL forecast (cycles)",
    calibration: `P(fail within ${m.risk_horizon} cycles) for every engine and cycle`,
    replay: "jobs, failures and waiting time per cycle",
    cost: "mean cost and KPIs per run",
  };

  const stages: (Omit<FlowStage, "glyph"> & { tone: string })[] = [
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
      value: splits ? `${partCounts.fit ?? 0} / ${partCounts.calibration ?? 0} / ${partCounts.validation ?? 0}` : "…",
      caption: "engines to fit / calibrate / replay; split by engine, no leakage",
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
      id: "cost",
      title: "Cost",
      value: s ? fmt.int(s.total_cost) : "—",
      caption: s ? `mean per run · ${fmt.num(s.failures, 2)} failures · ${fmt.pct(s.downtime_pct, 1)} downtime` : "invalid scenario",
      tone: STATUS.critical,
    },
    {
      id: "results",
      title: "Results",
      value: reduction === null ? "—" : `${reduction >= 0 ? "−" : "+"}${fmt.num(Math.abs(reduction), 0)}% cost`,
      caption: s && bs && base ? `vs ${base.label.toLowerCase()} · availability ${fmt.pct(s.active_cycles_pct, 1)} · ${fmt.num(s.failures, 1)} failures` : "invalid scenario",
      tone: "#c2410c",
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
            probability drives the dispatch rules of <b>{POLICY_LABELS[scenario.policy]}</b>, the replay prices every cycle, and the result is set against a
            baseline. Numbers follow the working scenario, which you edit on the Business pages; click a stage for its details below.
          </>
        }
      />

      <PipelineFlow stages={stages.map((st) => ({ ...st, glyph: glyph[st.id] }))} edges={edges} selected={stage} onSelect={setStage} go={(t) => setTab(t)} />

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
        {stage === "results" && s && (
          <ResultsPanel s={s} bs={bs ?? null} bases={bases} base={base} onBase={setBaseId} costs={scenario.costs} />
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
    cost: ["optimizer", "Optimize parameters"],
    results: ["dashboard", "All KPIs on the Dashboard"],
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

type Summary = CaseResult["summary"];

/** Three diverging bars for the results stage: cost, availability and failures against the baseline. */
function ResultBars({ s, b }: { s: Summary; b: Summary }) {
  const rows = [
    { label: "cost", d: b.total_cost > 0 ? (100 * (s.total_cost - b.total_cost)) / b.total_cost : 0, good: s.total_cost <= b.total_cost, text: (v: number) => `${fmt.signed(v, 0)}%` },
    { label: "availability", d: s.active_cycles_pct - b.active_cycles_pct, good: s.active_cycles_pct >= b.active_cycles_pct, text: (v: number) => `${fmt.signed(v, 1)} pp` },
    { label: "failures", d: s.failures - b.failures, good: s.failures <= b.failures, text: (v: number) => fmt.signed(v, 1) },
  ];
  const max = Math.max(...rows.map((r) => Math.abs(r.d)), 1e-9);
  return (
    <span className="block space-y-0.5">
      {rows.map((r) => (
        <span key={r.label} className="grid grid-cols-[64px_1fr_44px] items-center gap-1 text-[10px] text-slate-500">
          <span>{r.label}</span>
          <span className="relative h-2 rounded-sm bg-slate-100">
            <span className="absolute inset-y-0 left-1/2 w-px bg-slate-300" />
            <span
              className="absolute inset-y-0 rounded-sm"
              style={{
                background: Math.abs(r.d) < 1e-9 ? NEUTRAL : r.good ? STATUS.good : STATUS.critical,
                width: `${(50 * Math.abs(r.d)) / max}%`,
                ...(r.d < 0 ? { right: "50%" } : { left: "50%" }),
              }}
            />
          </span>
          <span className="text-right tabular-nums text-slate-700">{r.text(r.d)}</span>
        </span>
      ))}
    </span>
  );
}

function ResultsPanel({
  s,
  bs,
  bases,
  base,
  onBase,
  costs,
}: {
  s: Summary;
  bs: Summary | null;
  bases: BaselineOption[];
  base: BaselineOption | undefined;
  onBase: (id: string) => void;
  costs: Parameters<typeof ChangeTornados>[0]["costs"];
}) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-slate-600">Compared with</span>
        <Segmented
          size="sm"
          value={base?.id ?? ""}
          onChange={onBase}
          options={bases.map((o) => ({ value: o.id, label: o.label, title: o.description }))}
        />
      </div>
      {base && <p className="-mt-2 text-xs text-slate-500">{base.description} Same aircraft, prices and paired duration draws.</p>}
      {bs ? (
        <>
          <div className="grid grid-cols-1 gap-3 [&>*]:min-w-0 sm:grid-cols-3">
            <Kpi
              label="Total cost"
              value={`${fmt.num(Math.abs(100 * (1 - s.total_cost / bs.total_cost)), 0)}% ${s.total_cost <= bs.total_cost ? "lower" : "higher"}`}
              delta={s.total_cost - bs.total_cost}
              deltaFormat={(d) => fmt.signed(d, 0)}
              versus={base?.label.toLowerCase()}
              accent={SERIES[0]}
              sub={`${fmt.num(s.total_cost, 0)} vs ${fmt.num(bs.total_cost, 0)} units, mean per run`}
            />
            <Kpi
              label="Fleet availability"
              value={fmt.pct(s.active_cycles_pct, 1)}
              delta={s.active_cycles_pct - bs.active_cycles_pct}
              deltaFormat={(d) => `${fmt.signed(d, 1)} pp`}
              better="higher"
              versus={base?.label.toLowerCase()}
              accent="#2f7a43"
              sub={`baseline ${fmt.pct(bs.active_cycles_pct, 1)} of aircraft-cycles in service`}
            />
            <Kpi
              label="Failures"
              value={fmt.num(s.failures, 1)}
              unit="mean per run"
              delta={s.failures - bs.failures}
              deltaFormat={(d) => fmt.signed(d, 1)}
              versus={base?.label.toLowerCase()}
              accent={STATUS.critical}
              sub={`baseline ${fmt.num(bs.failures, 1)} · means over the paired draws`}
            />
          </div>
          <ChangeTornados from={bs} to={s} costs={costs} empty="The baseline gives exactly the same results." />
        </>
      ) : (
        <Caveat tone="danger">The baseline could not be simulated.</Caveat>
      )}
    </div>
  );
}
