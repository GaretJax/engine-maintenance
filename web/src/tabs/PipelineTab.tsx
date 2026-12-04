/**
 * Pipeline overview: raw data → engine split → features → forecaster →
 * calibration → fleet replay → results against a baseline, with live
 * numbers for the working scenario.
 */
import { useMemo, useState, type ReactNode } from "react";
import { type BaselineOption, baselineOptions, scenarioCase } from "../analysis/scenario";
import { useScenarioErrors } from "../components/Sidebar";
import { Caveat, Kpi, PageHeader, Segmented } from "../components/ui";
import { useData, useJson, useTable } from "../data/DataContext";
import { FeatureDots, MiniArea, MiniBars, MiniCurve, PipelineFlow, Segments, type FlowStage, type StageId } from "./pipeline/Flow";
import { type CaseResult, runCase, runDetailed } from "../sim/run";
import { useSimple, useStore } from "../state/store";
import { MODEL_COLORS, NEUTRAL, POLICY_LABELS, SERIES, STATUS, SUBSET_COLORS, fmt } from "../theme";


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

const PARTITION_COLOR: Record<string, string> = { fit: SERIES[0], calibration: SERIES[3], validation: SERIES[2] };

export function PipelineTab() {
  const { bundle } = useData();
  const { scenario, saved, setTab, setScenario } = useStore();
  const simple = useSimple();
  const errors = useScenarioErrors();
  const m = bundle.manifest;
  const inventory = useTable<SubsetRow>("subset_inventory");
  const splits = useTable<SplitRow>("engine_splits");
  const riskMetrics = useTable<RiskMetricRow>("validation_risk_metrics");
  const calibration = useJson<Calibration>("tables/risk_calibration.json");
  const models = useJson<ModelsJson>("models.json");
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
        <span className="mt-0.5 block text-[10px] text-slate-500">{simple ? "error score of the six models · lower is better" : "Brier of the six forecasters · lower is better"}</span>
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
        <span className="mt-0.5 block text-[10px] text-slate-500">{simple ? "0 → 200 flights left · dashed: your risk levels" : "RUL 0 → 200 cycles · dashed: your thresholds"}</span>
      </span>
    ),
    replay: downSeries.length > 0 && (
      <span className="block">
        <MiniArea values={downSeries} max={Math.max(...downSeries)} color="#0f766e" />
        <span className="mt-0.5 block text-[10px] text-slate-500">{simple ? `aircraft on the ground per flight (at most ${Math.max(...downSeries)})` : `aircraft down per cycle (peak ${Math.max(...downSeries)}), draw 1`}</span>
      </span>
    ),
  };
  const edges: Partial<Record<StageId, string>> = {
    raw: trainEngines ? `${trainEngines} engine histories` : "engine histories",
    split: "fit engines' cycles",
    features: `${featureCount ?? "…"} feature${featureCount === 1 ? "" : "s"} per cycle`,
    model: "RUL forecast (cycles)",
    calibration: `P(fail within ${m.risk_horizon} cycles) for every engine and cycle`,
    replay: "jobs, failures and waiting time per cycle",
  };
  if (simple) {
    edges.split = "engines to learn from";
    edges.features = "sensor readings per flight";
    edges.model = "predicted flights left";
    edges.calibration = `chance of failing within ${m.risk_horizon} flights`;
    edges.replay = "jobs, failures and waiting per flight";
  }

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
  ];

  if (simple) {
    const plain: Partial<Record<StageId, ReactNode>> = {
      raw: inventory ? `simulated engines run until they failed, in ${inventory.length} groups` : "loading",
      split: "engines to learn from / to tune / to test on; no engine is used twice",
      features: scenario.model === "age_risk" ? "only the engine's age" : "operating settings and sensor readings",
      model: "predicts how many flights each engine has left",
      calibration: `turns the prediction into a chance of failing within ${m.risk_horizon} flights`,
      replay: `test engines × flights, replayed ${scenario.assumptions.replications} times with different job lengths`,
    };
    for (const st of stages) if (plain[st.id] !== undefined) st.caption = plain[st.id];
  }


  return (
    <div className="space-y-4">
      <PageHeader
        title="From sensor data to shop-floor cost"
        help="pipeline.page"
        plain={
          <>
            How sensor readings become maintenance decisions. A model predicts which engines will fail soon, the workshop services the riskiest ones
            first, and the result is compared with simpler rules. The ? on each step explains it.
          </>
        }
        lead={
          <>
            How the working scenario is produced: frozen forecasters score the validation engines, a calibrated {m.risk_horizon}-cycle failure
            probability drives the dispatch rules of <b>{POLICY_LABELS[scenario.policy]}</b>, the replay prices every cycle, and the result is set against a
            baseline. Numbers follow the working scenario, which you edit on the Business pages; the ? on each stage explains it.
          </>
        }
      >
        <label className="flex items-center gap-2 text-xs text-slate-600">
          Forecaster
          <span className="relative inline-flex items-center">
            <span aria-hidden className="pointer-events-none absolute left-2.5 h-2.5 w-2.5 rounded-full" style={{ background: MODEL_COLORS[scenario.model] }} />
            <select
              value={scenario.model}
              onChange={(e) => setScenario({ model: e.target.value })}
              className="rounded-md border border-slate-300 bg-white py-1.5 pl-7 pr-2 text-sm font-medium text-slate-900 shadow-sm"
            >
              {m.models.map((x) => (
                <option key={x.risk} value={x.risk}>
                  {x.label}
                </option>
              ))}
            </select>
          </span>
        </label>
      </PageHeader>

      {errors.length > 0 && (
        <Caveat tone="danger" title="The scenario is invalid.">
          {errors.join(" ")}
        </Caveat>
      )}

      <PipelineFlow
        stages={stages.map((st) => ({ ...st, glyph: glyph[st.id] }))}
        edges={edges}
        go={(t) => setTab(t)}
        results={s ? <ResultsPanel s={s} bs={bs ?? null} bases={bases} base={base} onBase={setBaseId} /> : <Caveat tone="danger">The scenario is invalid.</Caveat>}
      />
    </div>
  );
}

type Summary = CaseResult["summary"];

function ResultsPanel({
  s,
  bs,
  bases,
  base,
  onBase,
}: {
  s: Summary;
  bs: Summary | null;
  bases: BaselineOption[];
  base: BaselineOption | undefined;
  onBase: (id: string) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-700">Compared with</span>
        <Segmented
          size="sm"
          value={base?.id ?? ""}
          onChange={onBase}
          options={bases.map((o) => ({ value: o.id, label: o.label, title: o.description }))}
        />
      </div>
      {base && <p className="-mt-2 text-[11.5px] leading-snug text-slate-500">{base.description} Same aircraft, prices and paired duration draws.</p>}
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
        </>
      ) : (
        <Caveat tone="danger">The baseline could not be simulated.</Caveat>
      )}
    </div>
  );
}
