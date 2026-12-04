/** One forecaster in depth: how it was fit, how it scores, how it is calibrated, and its family-specific diagnostics. */
import { useMemo, useState } from "react";
import { EChart, type EChartsOption } from "../../components/EChart";
import { Card, Caveat, Kpi, Segmented } from "../../components/ui";
import { HelpButton } from "../../help/HelpUI";
import { HELP } from "../../help";
import { useSimple, useStore } from "../../state/store";
import { useJson, useTable } from "../../data/DataContext";
import { TEXT, fmt, rulToRisk } from "../../theme";
import { Reliability, type ReliabilityRow } from "./Calibration";
import { BoostedGrid, NeuralCandidates, NeuralLoss, TunedForestGrid } from "./HyperGrids";
import { AgeCurve, HyperparamTable, Importances } from "./ModelParts";
import { MODEL_PROFILES, SHARED_SENSOR_FACTS, PLAIN_PROFILES } from "./modelProfiles";
import {
  Loading,
  RUL_KEYS,
  type RiskCalibration,
  type RulKey,
  SUBSETS,
  calibratedRisk,
  dot,
  modelColor,
  modelShort,
  subsetColor,
} from "./common";

export interface ScoreRow {
  model: string;
  subset: string;
  inspections: number;
  mae: number;
  rmse: number;
  bias: number;
}
export interface RiskMetric {
  subset: string;
  model: string;
  inspections: number;
  events: number;
  brier: number;
}
interface ValRow {
  subset: string;
  engine_id: number;
  cycle: number;
  rul: number;
  failure_event: number | boolean;
  [k: string]: unknown;
}

const OTHER = "#cbd5e1";

type Metric = "mae" | "rmse" | "bias" | "brier";
const METRIC_LABEL: Record<Metric, string> = { mae: "MAE", rmse: "RMSE", bias: "Signed bias", brier: "Brier" };

/** Pooled metric per model, with this model's rank (1 = best; bias ranked by |bias|). */
export function useModelScores() {
  const scores = useTable<ScoreRow>("validation_model_comparison");
  const risk = useTable<RiskMetric>("validation_risk_metrics");
  return useMemo(() => {
    if (!scores || !risk) return null;
    const value = (k: string, s: string, m: Metric) =>
      m === "brier" ? risk.find((r) => r.model === rulToRisk(k) && r.subset === s)?.brier : scores.find((r) => r.model === k && r.subset === s)?.[m];
    const rank = (k: string, s: string, m: Metric) => {
      const key = (x: string) => (m === "bias" ? Math.abs(value(x, s, m) ?? Infinity) : (value(x, s, m) ?? Infinity));
      return 1 + RUL_KEYS.filter((x) => key(x) < key(k)).length;
    };
    const prevalence = risk.find((r) => r.model === "prevalence_risk" && r.subset === "All")?.brier;
    return { value, rank, prevalence, scores, risk };
  }, [scores, risk]);
}

export function ModelDetail({ k }: { k: RulKey }) {
  const p = MODEL_PROFILES[k];
  const sensor = k !== "age_rul";
  const s = useStore((st) => st.scenario.params);
  const topic = `models.model.${k}`;
  const simple = useSimple();
  if (simple)
    return (
      <div className="space-y-4">
        <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
          <span className="absolute inset-y-0 left-0 w-1.5" style={{ background: modelColor(k) }} />
          <h2 className="flex items-center gap-2 text-xl font-semibold text-slate-900">
            {modelShort(k)}
            {HELP[topic] && <HelpButton topic={topic} />}
          </h2>
          <p className="mt-1.5 max-w-3xl text-sm text-slate-700">{PLAIN_PROFILES[k]}</p>
        </div>
        <ModelKpis k={k} />
        <PredVsActual k={k} />
      </div>
    );
  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <span className="absolute inset-y-0 left-0 w-1.5" style={{ background: modelColor(k) }} />
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="flex items-center gap-2 text-xl font-semibold text-slate-900">
            {modelShort(k)}
            {HELP[topic] && <HelpButton topic={topic} />}
          </h2>
          <span className="text-sm text-slate-500">{p.family}</span>
          <code className="text-xs text-slate-400">
            {k} → {rulToRisk(k)}
          </code>
        </div>
        <p className="mt-1.5 max-w-3xl text-sm text-slate-700">{p.oneLine}</p>
        <div className="mt-3 grid gap-x-8 gap-y-1 text-[13px] text-slate-600 md:grid-cols-2">
          <ul className="list-disc space-y-1 pl-4 marker:text-slate-300">
            {p.facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          {sensor && (
            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Shared by all sensor models</div>
              <ul className="list-disc space-y-1 pl-4 marker:text-slate-300">
                {SHARED_SENSOR_FACTS.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      <ModelKpis k={k} />

      <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-2">
        <RankStrip k={k} />
        <PredVsActual k={k} />
      </div>

      <ModelCalibration k={k} regular={s.regularRisk} urgent={s.urgentRisk} />

      <FamilySection k={k} />
    </div>
  );
}

function ModelKpis({ k }: { k: RulKey }) {
  const sc = useModelScores();
  const simple = useSimple();
  if (!sc) return <Loading height={96} />;
  const metrics: { m: Metric; unit: string; digits: number; help: string }[] = [
    { m: "mae", unit: "cycles", digits: 1, help: "models.scorecard" },
    { m: "rmse", unit: "cycles", digits: 1, help: "models.scorecard" },
    { m: "bias", unit: "cycles", digits: 1, help: "models.scorecard" },
    { m: "brier", unit: "", digits: 4, help: "models.brier" },
  ];
  const isAge = k === "age_rul";
  const shown = simple ? metrics.filter((x) => x.m === "mae" || x.m === "brier") : metrics;
  return (
    <div className={`grid gap-3 [&>*]:min-w-0 sm:grid-cols-2 ${simple ? "" : "xl:grid-cols-4"}`}>
      {shown.map(({ m, unit, digits, help }) => {
        const v = sc.value(k, "All", m) ?? NaN;
        const age = sc.value("age_rul", "All", m) ?? NaN;
        const r = sc.rank(k, "All", m);
        const show = (x: number) => (m === "bias" ? fmt.signed(x, digits) : x.toFixed(digits));
        return (
          <Kpi
            key={m}
            help={help}
            label={simple ? (m === "mae" ? "Average error" : "Risk score (lower is better)") : `${METRIC_LABEL[m]}${m === "brier" ? " (30-cycle risk)" : " (point RUL)"}`}
            value={show(v)}
            unit={simple && unit === "cycles" ? "flights" : unit}
            accent={modelColor(k)}
            delta={isAge ? null : m === "bias" ? Math.abs(v) - Math.abs(age) : v - age}
            deltaFormat={(d) => fmt.signed(d, digits)}
            versus={m === "bias" ? "Age only (size)" : "Age only"}
            better="lower"
            sub={
              <span>
                Rank <b className="text-slate-800">{r}</b> of {RUL_KEYS.length}
                {simple && m === "mae" && <> · how far off the predicted flights left are, on average</>}
                {simple && m === "brier" && <> · how well it spots engines about to fail</>}
                {!simple && m === "brier" && sc.prevalence !== undefined && <> · event-rate baseline {sc.prevalence.toFixed(4)}</>}
                {isAge && <> · reference model</>}
              </span>
            }
          />
        );
      })}
    </div>
  );
}

function RankStrip({ k }: { k: RulKey }) {
  const sc = useModelScores();
  const [metric, setMetric] = useState<Metric>("mae");
  const option = useMemo<EChartsOption | null>(() => {
    if (!sc) return null;
    const cols = [...SUBSETS, "All"];
    const label = (s: string) => (s === "All" ? "Pooled" : s);
    const digits = metric === "brier" ? 4 : 2;
    const show = (v: number) => (metric === "bias" ? fmt.signed(v, digits) : v.toFixed(digits));
    const pts = (keys: readonly string[]) =>
      keys.flatMap((m) =>
        cols.map((s) => {
          const v = sc.value(m, s, metric);
          return v === undefined ? null : { value: [v, label(s)], m, s };
        }),
      ).filter(Boolean) as { value: [number, string]; m: string; s: string }[];
    const others = pts(RUL_KEYS.filter((x) => x !== k));
    const mine = pts([k]);
    return {
      grid: { left: 64, right: 24, top: 12, bottom: 40 },
      tooltip: {
        trigger: "item",
        formatter: (p: any) => {
          const d = p.data as { value: [number, string]; m: string; s: string };
          const n = sc.scores.find((r) => r.subset === d.s)?.inspections;
          return `${dot(modelColor(d.m))}<b>${modelShort(d.m)}</b> · ${d.value[1]}<br/>${METRIC_LABEL[metric]}: <b>${show(d.value[0])}</b><br/>rank ${sc.rank(d.m, d.s, metric)} of ${RUL_KEYS.length}${n ? ` · ${n} inspections` : ""}`;
        },
      },
      xAxis: {
        type: "value",
        scale: metric !== "bias",
        name: `${METRIC_LABEL[metric]}${metric === "brier" ? "" : " (cycles)"} · lower is better${metric === "bias" ? " in size" : ""}`,
        nameLocation: "middle",
        nameGap: 26,
        axisLabel: { fontSize: 9 },
      },
      yAxis: { type: "category", data: cols.map(label), inverse: true, axisLabel: { fontSize: 11 }, splitLine: { show: true, lineStyle: { color: "#f1f5f9" } } },
      series: [
        { type: "scatter", data: others, symbolSize: 9, itemStyle: { color: OTHER, borderColor: "#fff", borderWidth: 1 }, z: 2 },
        {
          type: "scatter",
          data: mine,
          symbolSize: 15,
          itemStyle: { color: modelColor(k), borderColor: "#fff", borderWidth: 2 },
          label: { show: true, position: "top", fontSize: 10, color: TEXT.primary, formatter: (p: any) => `#${sc.rank(k, p.data.s, metric)}` },
          z: 3,
          ...(metric === "bias"
            ? { markLine: { silent: true, symbol: "none", lineStyle: { color: "#94a3b8", type: "dashed" }, label: { show: false }, data: [{ xAxis: 0 }] } }
            : {}),
        },
      ],
    } as EChartsOption;
  }, [sc, k, metric]);
  return (
    <Card
      title="Where it ranks, by subset"
      subtitle={`${modelShort(k)} (large dot, with its rank) against the other five models (grey). Bias is ranked by its size.`}
      help="models.scorecard"
      actions={
        <Segmented
          size="sm"
          value={metric}
          onChange={setMetric}
          options={(["mae", "rmse", "bias", "brier"] as Metric[]).map((m) => ({ value: m, label: m === "bias" ? "Bias" : METRIC_LABEL[m] }))}
        />
      }
    >
      {option ? <EChart option={option} height={270} /> : <Loading height={270} />}
      <p className="mt-1 text-[11px] text-slate-500">Subsets have 17–49 inspections each: per-subset ranks move with a handful of engines.</p>
    </Card>
  );
}

function PredVsActual({ k }: { k: RulKey }) {
  const simple = useSimple();
  const rows = useTable<ValRow>("validation_risks");
  const view = useMemo(() => {
    if (!rows) return null;
    const pred = (r: ValRow) => Number(r[k]);
    const max = Math.ceil((Math.max(...rows.map((r) => Math.max(r.rul, pred(r)))) + 10) / 50) * 50;
    const zeros = rows.filter((r) => pred(r) === 0).length;
    const within = rows.filter((r) => Math.abs(pred(r) - r.rul) <= 30).length;
    const option: EChartsOption = {
      legend: { top: 0, data: [...SUBSETS] },
      grid: { left: 48, right: 14, top: 30, bottom: 40 },
      tooltip: {
        trigger: "item",
        formatter: (p: any) => {
          if (p.seriesType !== "scatter") return "";
          const r = p.data.row as ValRow;
          return `<b>${r.subset} · engine ${r.engine_id}</b>, inspected at age ${r.cycle}<br/>actual RUL ${r.rul} · forecast <b>${pred(r).toFixed(1)}</b><br/>error ${fmt.signed(pred(r) - r.rul, 1)} cycles`;
        },
      },
      xAxis: { type: "value", min: 0, max, name: "Actual RUL (known in hindsight)", nameLocation: "middle", nameGap: 26, axisLabel: { fontSize: 9 } },
      yAxis: { type: "value", min: 0, max, name: "Forecast RUL", nameLocation: "middle", nameGap: 34, axisLabel: { fontSize: 9 } },
      series: [
        {
          type: "line",
          silent: true,
          showSymbol: false,
          lineStyle: { color: "#94a3b8", type: "dashed", width: 1 },
          data: [
            [0, 0],
            [max, max],
          ],
          tooltip: { show: false },
          markArea: {
            silent: true,
            itemStyle: { color: "rgba(217,119,6,0.06)" },
            label: { show: true, position: "insideTopLeft", fontSize: 9, color: TEXT.secondary, formatter: "fails within 30" },
            data: [[{ xAxis: 0 }, { xAxis: 30 }]],
          },
        },
        ...SUBSETS.map((s) => ({
          name: s,
          type: "scatter" as const,
          symbolSize: 7,
          itemStyle: { color: subsetColor(s), opacity: 0.85, borderColor: "#fff", borderWidth: 0.5 },
          data: rows.filter((r) => r.subset === s).map((r) => ({ value: [r.rul, pred(r)], row: r })),
        })),
      ],
    } as EChartsOption;
    return { option, zeros, within, n: rows.length };
  }, [rows, k]);
  return (
    <Card
      title={simple ? "Predicted vs real flights left" : "Forecast vs actual on validation"}
      subtitle="Each dot is one validation inspection. On the dashed line the forecast is exact; above it the model over-predicts remaining life (optimistic)."
      plain="Each dot is one test engine: the flights it was predicted to have left against the flights it really had. Dots on the dashed line are exact; dots above it were too optimistic."
      help="forecasts.inspection-scatter"
    >
      {view ? <EChart option={view.option} height={270} /> : <Loading height={270} />}
      {view && (
        <p className="mt-1 text-[11px] text-slate-500">
          {view.within} of {view.n} forecasts within ±30 cycles.
          {view.zeros > 0 && ` ${view.zeros} forecast${view.zeros > 1 ? "s" : ""} clipped at 0 cycles.`} The shaded band holds the inspections that count as events for the 30-cycle risk.
        </p>
      )}
    </Card>
  );
}

function ModelCalibration({ k, regular, urgent }: { k: RulKey; regular: number; urgent: number }) {
  const cal = useJson<RiskCalibration>("tables/risk_calibration.json");
  const reliability = useTable<ReliabilityRow>("validation_risk_reliability");
  const view = useMemo(() => {
    if (!cal) return null;
    const c = cal.curves[k];
    const inv = (p: number) => c.center + ((Math.log(p / (1 - p)) - c.intercept) * c.scale) / c.slope;
    const xs = Array.from({ length: 101 }, (_, i) => i * 2);
    const option: EChartsOption = {
      grid: { left: 52, right: 20, top: 16, bottom: 40 },
      tooltip: {
        trigger: "axis",
        formatter: (ps: any) => {
          const mine = ps.find((p: any) => p.seriesName === modelShort(k));
          return mine ? `<b>Forecast RUL ${mine.value[0]} cycles</b><br/>${dot(modelColor(k))}${modelShort(k)}: <b>${fmt.prob(mine.value[1], 1)}</b>` : "";
        },
      },
      xAxis: { type: "value", min: 0, max: 200, name: "Forecast RUL (cycles)", nameLocation: "middle", nameGap: 26 },
      yAxis: {
        type: "value",
        min: 0,
        max: 1,
        name: `P(fail within ${cal.horizon})`,
        nameLocation: "middle",
        nameGap: 38,
        axisLabel: { formatter: (v: number) => `${Math.round(v * 100)}%` },
      },
      series: [
        ...RUL_KEYS.filter((x) => x !== k).map((x) => ({
          name: modelShort(x),
          type: "line" as const,
          silent: true,
          showSymbol: false,
          lineStyle: { width: 1, color: OTHER },
          data: xs.map((v) => [v, calibratedRisk(cal.curves[x], v)]),
          z: 1,
        })),
        {
          name: modelShort(k),
          type: "line",
          showSymbol: false,
          lineStyle: { width: 3, color: modelColor(k) },
          itemStyle: { color: modelColor(k) },
          data: xs.map((v) => [v, calibratedRisk(c, v)]),
          z: 3,
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: "#64748b", type: "dashed", width: 1 },
            label: { fontSize: 10, color: TEXT.secondary, position: "insideEndTop" },
            data: [
              { yAxis: regular, label: { formatter: `${fmt.prob(regular)} preventive` } },
              { yAxis: urgent, label: { formatter: `${fmt.prob(urgent)} grounding` } },
            ],
          },
        },
      ],
    } as EChartsOption;
    return { option, regularRul: inv(regular), urgentRul: inv(urgent), c };
  }, [cal, k, regular, urgent]);
  const rows = useMemo(() => reliability?.filter((r) => r.model === rulToRisk(k)) ?? null, [reliability, k]);
  return (
    <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-5">
      <Card
        className="xl:col-span-3"
        title="Calibration: forecast RUL → 30-cycle failure probability"
        subtitle={
          cal
            ? `Logistic curve fit on ${cal.inspections} calibration inspections (${cal.events} events). Other models in grey. Dashed: your working scenario's thresholds.`
            : undefined
        }
        help="models.calibration-curves"
      >
        {view ? <EChart option={view.option} height={280} /> : <Loading height={280} />}
        {view && (
          <p className="mt-1 text-[12px] text-slate-600">
            This model sends an engine to preventive maintenance when its forecast drops below <b>{view.regularRul.toFixed(1)} cycles</b>{" "}
            ({fmt.prob(regular)} risk) and grounds it below <b>{view.urgentRul.toFixed(1)} cycles</b> ({fmt.prob(urgent)}).
          </p>
        )}
      </Card>
      <Card
        className="xl:col-span-2"
        title="Reliability on validation"
        subtitle="Mean predicted probability vs observed rate per bin; whiskers are 95% Wilson intervals; marker area ∝ inspections."
        help="models.reliability"
      >
        {rows ? <Reliability model={rulToRisk(k)} rows={rows} /> : <Loading height={250} />}
        <p className="mt-1 text-[11px] text-slate-500">19 events among 132 inspections: most bins hold a few events, so intervals are wide.</p>
      </Card>
    </div>
  );
}

function FamilySection({ k }: { k: RulKey }) {
  const setView = useStore((s) => s.setModelView);
  const header = (title: string, lead: string) => (
    <div className="pt-2">
      <h3 className="text-base font-semibold text-slate-900">{title}</h3>
      <p className="max-w-3xl text-sm text-slate-600">{lead}</p>
    </div>
  );
  switch (k) {
    case "age_rul":
      return (
        <>
          {header("The lifetime table", "What the age-only forecast is made of: the fit engines' lifetimes in each subset.")}
          <AgeCurve />
        </>
      );
    case "ridge_rul":
      return (
        <>
          {header("Coefficients and settings", "Ridge is the only model whose inputs act in one direction across the whole range.")}
          <Importances model="ridge_rul" />
          <HyperparamTable model="ridge_rul" />
        </>
      );
    case "reference_forest_rul":
      return (
        <>
          {header("What drives it", "Impurity importances per subset, and the fixed settings.")}
          <Importances model="reference_forest_rul" />
          <HyperparamTable model="reference_forest_rul" />
          <Caveat tone="info" title="Window choice.">
            This forest was used to choose the 2-cycle trailing window that every sensor model shares; see{" "}
            <button type="button" className="font-medium text-sky-700 underline" onClick={() => setView("overview")}>
              shared inputs in the overview
            </button>
            .
          </Caveat>
        </>
      );
    case "tuned_forest_rul":
      return (
        <>
          {header("Tuning and what drives it", "The grid search behind the per-subset settings, then the importances of the selected forests.")}
          <TunedForestGrid />
          <Importances model="tuned_forest_rul" />
          <HyperparamTable model="tuned_forest_rul" />
        </>
      );
    case "boosted_rul":
      return (
        <>
          {header("Tuning", "The grid search behind the per-subset settings. This snapshot exports no importances for boosted trees, so none are shown.")}
          <BoostedGrid />
          <HyperparamTable model="boosted_rul" />
        </>
      );
    case "neural_rul":
      return (
        <>
          {header("Architecture and training", "Candidate architectures compared by grouped CV, and the training loss of each fold. No importances are exported for the network.")}
          <NeuralCandidates />
          <NeuralLoss />
          <HyperparamTable model="neural_rul" />
        </>
      );
  }
}

/** Compact cards for the overview: one per model, opening its section. */
export function ModelLineup() {
  const sc = useModelScores();
  const setView = useStore((s) => s.setModelView);
  return (
    <div className="grid gap-3 [&>*]:min-w-0 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
      {RUL_KEYS.map((k) => {
        const p = MODEL_PROFILES[k];
        const mae = sc?.value(k, "All", "mae");
        const brier = sc?.value(k, "All", "brier");
        return (
          <button
            key={k}
            type="button"
            onClick={() => setView(k)}
            className="group relative flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white px-4 py-3 text-left shadow-sm transition hover:border-sky-300 hover:shadow"
          >
            <span className="absolute inset-y-0 left-0 w-1" style={{ background: modelColor(k) }} />
            <span className="font-semibold text-slate-900">{modelShort(k)}</span>
            <span className="text-xs text-slate-500">{p.family}</span>
            <span className="mt-2 grid grid-cols-2 gap-2 text-xs">
              <span>
                <span className="block text-slate-500">MAE</span>
                <span className="font-semibold tabular-nums text-slate-800">{mae !== undefined ? mae.toFixed(1) : "…"}</span>
                {sc && <span className="ml-1 text-slate-400">#{sc.rank(k, "All", "mae")}</span>}
              </span>
              <span>
                <span className="block text-slate-500">Brier</span>
                <span className="font-semibold tabular-nums text-slate-800">{brier !== undefined ? brier.toFixed(3) : "…"}</span>
                {sc && <span className="ml-1 text-slate-400">#{sc.rank(k, "All", "brier")}</span>}
              </span>
            </span>
            <span className="mt-2 text-xs font-medium text-sky-700 group-hover:text-sky-900">Details →</span>
          </button>
        );
      })}
    </div>
  );
}
