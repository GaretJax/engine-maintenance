/** Forecast models: a comparison overview (scorecard, calibration, shared inputs) and one section per model. */
import { useMemo, useState } from "react";
import { EChart, type EChartsOption } from "../components/EChart";
import { Card, Caveat, DataTable, PageHeader, Segmented } from "../components/ui";
import { useJson, useTable } from "../data/DataContext";
import { useSimple, useStore } from "../state/store";
import { HelpButton } from "../help/HelpUI";
import { DIVERGING, SEQUENTIAL, TEXT, fmt } from "../theme";
import { ForecasterComparison } from "../components/ForecasterComparison";
import { CalibrationSection } from "./ds/Calibration";
import { ModelDetail, ModelLineup } from "./ds/ModelDetail";
import { type ModelInfoJson, type ModelsJson, fmtParams } from "./ds/ModelParts";
import {
  Loading,
  RISK_KEYS,
  RUL_KEYS,
  type RulKey,
  SUBSETS,
  SUBSET_ALL_COLOR,
  Section,
  dot,
  modelColor,
  modelShort,
  subsetColor,
} from "./ds/common";

interface ScoreRow {
  partition?: string;
  model: string;
  subset: string;
  inspections: number;
  mae: number;
  rmse: number;
  bias: number;
}
interface RiskMetric {
  subset: string;
  model: string;
  inspections: number;
  events: number;
  brier: number;
}
interface WindowRow {
  window: number;
  stage: string;
  subset: string;
  inspections: number;
  mae: number;
  rmse: number;
  bias: number;
}

export function ModelsTab() {
  const params = useStore((st) => st.scenario.params);
  const simple = useSimple();
  // The simple view has no comparison overview: it opens on the first model.
  const stored = useStore((st) => st.modelView);
  const view = simple && stored === "overview" ? RUL_KEYS[0] : stored;
  const setView = useStore((st) => st.setModelView);
  return (
    <div className="space-y-5">
      <PageHeader
        title="Forecast models"
        help="models.page"
        lead="Six frozen forecasters predict remaining useful life (point RUL, in cycles). Each is then calibrated into a probability of failure within 30 cycles. Point accuracy and probability quality are different questions — they are labelled separately throughout."
        plain="Six models predict how many flights each engine has left before it fails. Pick one to see how it works and how accurate it is."
      />
      <ModelNav view={view} setView={setView} simple={simple} />
      {view === "overview" ? <Overview regular={params.regularRisk} urgent={params.urgentRisk} /> : <ModelDetail key={view} k={view} />}
    </div>
  );
}

/** Overview first, then one entry per model; sticky so switching never needs a scroll back up. */
function ModelNav({ view, setView, simple }: { view: "overview" | RulKey; setView: (v: "overview" | RulKey) => void; simple: boolean }) {
  const item = (v: "overview" | RulKey, label: string, color?: string) => (
    <button
      key={v}
      type="button"
      role="tab"
      aria-selected={view === v}
      onClick={() => {
        setView(v);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition ${
        view === v ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:border-slate-400"
      }`}
    >
      {color && <span className="h-2 w-2 rounded-full" style={{ background: color }} />}
      {label}
    </button>
  );
  return (
    <nav role="tablist" aria-label="Forecast model sections" className="sticky top-0 z-20 -mx-1 flex gap-1.5 overflow-x-auto bg-slate-50/95 px-1 py-2 backdrop-blur">
      {!simple && item("overview", "Comparison")}
      {!simple && <span aria-hidden className="mx-1 self-center text-slate-300">|</span>}
      {RUL_KEYS.map((k) => item(k, modelShort(k), modelColor(k)))}
    </nav>
  );
}

function Overview({ regular, urgent }: { regular: number; urgent: number }) {
  return (
    <div className="space-y-5">
      <Caveat tone="info" title="Two different outputs.">
        <code>*_rul</code> = point forecast of remaining cycles (scored by MAE, RMSE, signed bias = predicted − actual).{" "}
        <code>*_risk</code> = calibrated probability that actual RUL ≤ 30 cycles (scored by Brier). Dispatch uses only the probabilities.
      </Caveat>

      <Section title="The six models" help="models.page" lead="Pooled validation MAE and Brier with their rank among the six (1 = best). Open a model for how it was fit, where it does well, and its calibration.">
        <ModelLineup />
      </Section>

      <Section
        title="What each forecaster costs on the shop floor"
        help="dashboard.forecasters"
        lead="Forecast accuracy is not the goal; cost is. Each forecaster drives your working scenario's dispatch rule on the replay fleet, next to three dispatch rules that use no forecast at all."
      >
        <Card>
          <ForecasterComparison />
        </Card>
      </Section>

      <Section title="Validation scorecard" help="models.validation" lead="132 eligible validation inspections (FD001 17, FD002 49, FD003 19, FD004 47; 19 events). Metrics were not used to retune any model.">
        <Scorecard />
        <SubsetHeatmap />
      </Section>

      <Section title="Calibration: point RUL → probability" help="models.calibration" lead="A decreasing logistic curve turns each model's point forecast into a 30-cycle failure probability. The event horizon (30 cycles) is unrelated to the 100-cycle replay length. Dashed lines are your working scenario's thresholds.">
        <CalibrationSection regular={regular} urgent={urgent} />
      </Section>

      <Section title="Shared inputs" help="models.features" lead="All sensor models share the same 46 causal features at window 2: age, 3 raw settings, 21 current normalized sensors and 21 two-cycle trailing means. The window was chosen once, with the reference forest.">
        <WindowSelection />
        <ParamsOverview />
      </Section>

      <Caveat tone="info" title="Tuning grids, importances and per-model diagnostics">
        now live in each model's section. Each family was tuned within subset by MAE pooled over individual held-out inspections (not the average of fold means), then refit on all fit engines of that subset. No validation-selected hybrid is formed.
      </Caveat>
    </div>
  );
}

function Scorecard() {
  const scores = useTable<ScoreRow>("validation_model_comparison");
  const risk = useTable<RiskMetric>("validation_risk_metrics");
  const charts = useMemo(() => {
    if (!scores || !risk) return null;
    const pooled = RUL_KEYS.map((k) => scores.find((r) => r.subset === "All" && r.model === k)!);
    const bar = (title: string, unit: string, values: { key: string; v: number }[], opts: { signed?: boolean; baseline?: number; digits?: number }) =>
      ({
        title: { text: title, left: 0, top: 0, textStyle: { fontSize: 12 } },
        grid: { left: 92, right: 54, top: 26, bottom: 26 },
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          formatter: (ps: any) => {
            const p = ps[0];
            const key = values[p.dataIndex].key;
            return `${dot(modelColor(key))}<b>${modelShort(key)}</b><br/>${title}: <b>${opts.signed ? fmt.signed(p.value, opts.digits ?? 2) : Number(p.value).toFixed(opts.digits ?? 2)}</b> ${unit}`;
          },
        },
        xAxis: { type: "value", axisLabel: { fontSize: 9 }, ...(opts.signed ? {} : { min: 0 }) },
        yAxis: { type: "category", inverse: true, data: values.map((v) => modelShort(v.key)), axisLabel: { fontSize: 10 } },
        series: [
          {
            type: "bar",
            barWidth: 12,
            data: values.map((v) => ({ value: v.v, itemStyle: { color: modelColor(v.key), borderRadius: 3 } })),
            label: {
              show: true,
              position: "right",
              fontSize: 10,
              color: TEXT.secondary,
              formatter: (p: any) => (opts.signed ? fmt.signed(p.value, opts.digits ?? 2) : Number(p.value).toFixed(opts.digits ?? 2)),
            },
            ...(opts.baseline !== undefined
              ? {
                  markLine: {
                    silent: true,
                    symbol: "none",
                    lineStyle: { color: "#64748b", type: "dashed" },
                    label: { formatter: "event-rate\nbaseline", fontSize: 9, color: TEXT.secondary },
                    data: [{ xAxis: opts.baseline }],
                  },
                }
              : {}),
          },
        ],
      }) as EChartsOption;
    const brier = RISK_KEYS.map((k) => ({ key: k, v: risk.find((r) => r.subset === "All" && r.model === k)!.brier }));
    const prevalence = risk.find((r) => r.subset === "All" && r.model === "prevalence_risk")!.brier;
    return [
      bar("MAE", "cycles", pooled.map((r) => ({ key: r.model, v: r.mae })), {}),
      bar("RMSE", "cycles", pooled.map((r) => ({ key: r.model, v: r.rmse })), {}),
      bar("Signed bias (pred − actual)", "cycles", pooled.map((r) => ({ key: r.model, v: r.bias })), { signed: true }),
      bar("Brier (30-cycle risk)", "", brier, { baseline: prevalence, digits: 4 }),
    ];
  }, [scores, risk]);
  return (
    <Card title="Pooled validation scorecard" help="models.scorecard" subtitle="MAE, RMSE, bias: point RUL (*_rul) in cycles. Brier: calibrated probability (*_risk), lower is better; dashed = constant calibration event rate (0.1240).">
      {charts ? (
        <div className="grid gap-3 [&>*]:min-w-0 sm:grid-cols-2 2xl:grid-cols-4">
          {charts.map((o, i) => (
            <EChart key={i} option={o} height={210} />
          ))}
        </div>
      ) : (
        <Loading height={210} />
      )}
      <p className="mt-1 text-[11px] text-slate-500">
        Small differences need not indicate robust model superiority. RUL errors include any zero-RUL fallback forecasts (age-only at unsupported ages).
      </p>
    </Card>
  );
}

type HeatMetric = "mae" | "rmse" | "bias" | "brier";

function SubsetHeatmap() {
  const scores = useTable<ScoreRow>("validation_model_comparison");
  const risk = useTable<RiskMetric>("validation_risk_metrics");
  const [metric, setMetric] = useState<HeatMetric>("mae");
  const option = useMemo<EChartsOption | null>(() => {
    if (!scores || !risk) return null;
    const cols = [...SUBSETS, "All"];
    const rows = metric === "brier" ? [...RISK_KEYS, "prevalence_risk"] : [...RUL_KEYS];
    const get = (m: string, s: string) => {
      if (metric === "brier") {
        const r = risk.find((x) => x.model === m && x.subset === s);
        return r ? { v: r.brier, n: r.inspections, e: r.events } : null;
      }
      const r = scores.find((x) => x.model === m && x.subset === s);
      return r ? { v: r[metric], n: r.inspections, e: undefined } : null;
    };
    const data: { value: [number, number, number]; n: number; e?: number }[] = [];
    rows.forEach((m, y) =>
      cols.forEach((s, x) => {
        const g = get(m, s);
        if (g) data.push({ value: [x, y, g.v], n: g.n, e: g.e });
      }),
    );
    const vals = data.map((d) => d.value[2]);
    const absMax = Math.max(...vals.map(Math.abs));
    const digits = metric === "brier" ? 3 : 1;
    const label = { mae: "MAE (cycles)", rmse: "RMSE (cycles)", bias: "Signed bias (cycles)", brier: "Brier" }[metric];
    const nFor = (s: string) => scores.find((r) => r.subset === s)?.inspections;
    return {
      grid: { left: 110, right: 20, top: 10, bottom: 56 },
      tooltip: {
        formatter: (p: any) => {
          const [x, y, v] = p.data.value;
          return `${dot(modelColor(rows[y]))}<b>${modelShort(rows[y])}</b> · ${cols[x]}${cols[x] === "All" ? " (pooled)" : ""}<br/>${label}: <b>${metric === "bias" ? fmt.signed(v, 2) : v.toFixed(metric === "brier" ? 4 : 2)}</b><br/>${p.data.n} inspections${p.data.e !== undefined ? `, ${p.data.e} events` : ""}`;
        },
      },
      xAxis: {
        type: "category",
        data: cols.map((c) => `${c === "All" ? "Pooled" : c}\nn=${nFor(c)}`),
        axisLabel: { fontSize: 10, lineHeight: 13, interval: 0 },
        splitArea: { show: false },
      },
      yAxis: { type: "category", data: rows.map(modelShort), inverse: true, axisLabel: { fontSize: 11 } },
      visualMap:
        metric === "bias"
          ? { show: false, min: -absMax, max: absMax, inRange: { color: DIVERGING } }
          : { show: false, min: Math.min(...vals), max: Math.max(...vals), inRange: { color: SEQUENTIAL.slice(0, 6) } },
      series: [
        {
          type: "heatmap",
          data,
          itemStyle: { borderColor: "#fff", borderWidth: 2 },
          label: {
            show: true,
            fontSize: 11,
            formatter: (p: any) => (metric === "bias" ? fmt.signed(p.data.value[2], digits) : p.data.value[2].toFixed(digits)),
            color: TEXT.primary,
          },
        },
      ],
    } as EChartsOption;
  }, [scores, risk, metric]);
  return (
    <Card
      title="Model × subset"
      help="models.subset-heatmap"
      subtitle={
        metric === "brier"
          ? "Brier of calibrated 30-cycle probabilities; the event-rate row is a constant baseline. Darker = worse."
          : metric === "bias"
            ? "Signed bias of point RUL (predicted − actual): blue = under-predicts remaining life (conservative), red = over-predicts."
            : "Point RUL error on validation inspections; darker = larger error. The pooled column is computed over all 132 inspections — never an average of the subset columns."
      }
      actions={
        <>
          <Segmented
            size="sm"
            value={metric}
            onChange={setMetric}
            options={[
              { value: "mae", label: "MAE" },
              { value: "rmse", label: "RMSE" },
              { value: "bias", label: "Bias" },
              { value: "brier", label: "Brier" },
            ]}
          />
          <HelpButton topic="models.metrics" />
        </>
      }
    >
      {option ? <EChart option={option} height={metric === "brier" ? 300 : 270} /> : <Loading height={270} />}
    </Card>
  );
}

function WindowSelection() {
  const sweep = useTable<WindowRow>("sensor_windows_1_to_40_metrics");
  const w0 = useTable<WindowRow>("sensor_window_0_metrics_with_validation");
  const w2 = useTable<WindowRow>("sensor_window_2_metrics_with_validation");
  const w10 = useTable<WindowRow>("sensor_window_10_metrics");
  const [metric, setMetric] = useState<"mae" | "rmse">("mae");

  const curve = useMemo<EChartsOption | null>(() => {
    if (!sweep) return null;
    const keys = ["All", ...SUBSETS];
    const best = (s: string) => sweep.filter((r) => r.subset === s).reduce((a, b) => (b[metric] < a[metric] ? b : a));
    return {
      legend: { top: 0, type: "scroll", data: keys.map((k) => (k === "All" ? "All (pooled, 387 insp.)" : k)) },
      grid: { left: 52, right: 20, top: 34, bottom: 40 },
      tooltip: {
        trigger: "axis",
        formatter: (ps: any) =>
          `<b>Window ${ps[0].axisValue} cycles</b> · CV ${metric.toUpperCase()}<br/>` +
          ps.map((p: any) => `${dot(p.color)}${p.seriesName}: <b>${Number(p.value[1]).toFixed(2)}</b>`).join("<br/>"),
      },
      xAxis: { type: "value", min: 1, max: 40, name: "Trailing window (cycles, incl. current)", nameLocation: "middle", nameGap: 26 },
      yAxis: { type: "value", scale: true, name: `CV ${metric.toUpperCase()} (cycles)`, nameLocation: "middle", nameGap: 36 },
      series: keys.map((k) => {
        const rows = sweep.filter((r) => r.subset === k).sort((a, b) => a.window - b.window);
        const b = best(k);
        const color = k === "All" ? SUBSET_ALL_COLOR : subsetColor(k);
        return {
          name: k === "All" ? "All (pooled, 387 insp.)" : k,
          type: "line",
          showSymbol: false,
          lineStyle: { width: k === "All" ? 3 : 1.4, color, opacity: k === "All" ? 1 : 0.75 },
          itemStyle: { color },
          data: rows.map((r) => [r.window, r[metric]]),
          markPoint: {
            symbol: "circle",
            symbolSize: k === "All" ? 10 : 7,
            label: { show: k === "All", position: "bottom", fontSize: 10, formatter: `min at ${b.window}`, color: TEXT.primary },
            itemStyle: { color, borderColor: "#fff", borderWidth: 1.5 },
            data: [{ coord: [b.window, b[metric]] }],
          },
          ...(k === "All"
            ? {
                markLine: {
                  silent: true,
                  symbol: "none",
                  lineStyle: { color: "#0f172a", type: "dashed", width: 1 },
                  label: { formatter: "selected: 2", fontSize: 10, position: "end" },
                  data: [{ xAxis: 2 }],
                },
              }
            : {}),
        };
      }),
    } as EChartsOption;
  }, [sweep, metric]);

  const compare = useMemo<EChartsOption | null>(() => {
    if (!w0 || !w2 || !w10) return null;
    const cols = [...SUBSETS, "All"];
    const sets = [
      { name: "CV · window 0 (current only)", rows: w0, stage: "cross-validation", color: SEQUENTIAL[1] },
      { name: "CV · window 2 (selected)", rows: w2, stage: "cross-validation", color: SEQUENTIAL[4] },
      { name: "CV · window 10", rows: w10, stage: "cross-validation", color: SEQUENTIAL[6] },
    ];
    return {
      legend: { top: 0, type: "scroll" },
      grid: { left: 46, right: 12, top: 34, bottom: 28 },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        valueFormatter: (v: any) => `${Number(v).toFixed(2)} cycles`,
      },
      xAxis: { type: "category", data: cols.map((c) => (c === "All" ? "All (pooled)" : c)) },
      yAxis: { type: "value", name: `CV ${metric.toUpperCase()}`, nameLocation: "middle", nameGap: 32 },
      series: sets.map((s) => ({
        name: s.name,
        type: "bar",
        barGap: "10%",
        itemStyle: { color: s.color, borderRadius: [3, 3, 0, 0] },
        data: cols.map((c) => s.rows.find((r) => r.subset === c && r.stage === s.stage)?.[metric] ?? null),
      })),
    } as EChartsOption;
  }, [w0, w2, w10, metric]);

  const validationRows = useMemo(() => {
    if (!w0 || !w2) return null;
    return [...SUBSETS, "All"].map((s) => ({
      subset: s,
      v0: w0.find((r) => r.subset === s && r.stage === "validation")!,
      v2: w2.find((r) => r.subset === s && r.stage === "validation")!,
    }));
  }, [w0, w2]);

  return (
    <>
      <Caveat title="Selection warning:">
        trying multiple windows can overfit the CV draws. The best CV error is optimistic; do not use validation to choose or retune the window.
      </Caveat>
      <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-5">
        <Card
          className="xl:col-span-3"
          title="CV error by trailing window (reference forest)"
          help="models.window-curve"
          subtitle="Selection used the pooled curve (thick). Subset curves are shown for context; their own minima are dots and were not used."
          actions={
            <Segmented
              size="sm"
              value={metric}
              onChange={setMetric}
              options={[
                { value: "mae", label: "MAE" },
                { value: "rmse", label: "RMSE" },
              ]}
            />
          }
        >
          {curve ? <EChart option={curve} height={320} /> : <Loading height={320} />}
        </Card>
        <Card className="xl:col-span-2" title="Windows 0 / 2 / 10 compared" help="models.window-compare" subtitle="Fit-only grouped CV. Window 10 has no validation run.">
          {compare ? <EChart option={compare} height={210} /> : <Loading />}
          {validationRows && (
            <div className="mt-2">
              <div className="mb-1 text-[11px] font-medium text-slate-600">Validation check after fixing the window (not used to choose it)</div>
              <DataTable
                rows={validationRows}
                columns={[
                  { key: "s", label: "Subset", align: "left", value: (r) => (r.subset === "All" ? "All (pooled)" : r.subset) },
                  { key: "n", label: "n", value: (r) => r.v2.inspections, format: (v) => String(v) },
                  { key: "m0", label: "MAE w0", value: (r) => r.v0.mae },
                  { key: "m2", label: "MAE w2", value: (r) => r.v2.mae },
                  { key: "r0", label: "RMSE w0", value: (r) => r.v0.rmse },
                  { key: "r2", label: "RMSE w2", value: (r) => r.v2.rmse },
                ]}
                highlight={(r) => r.subset === "All"}
              />
              <p className="mt-1 text-[11px] text-slate-500">A modest, experiment-specific benefit, not proof that two cycles is universally preferable.</p>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

function ParamsOverview() {
  const models = useJson<ModelsJson>("models.json");
  const paramRows = useMemo(() => (models ? RUL_KEYS.filter((k) => models[k]).map((k) => ({ k, per: models[k] })) : null), [models]);
  return (
    <Card title="Frozen hyperparameters per subset" help="models.params" subtitle="As stored with each fitted model. Age-only has no parameters (surviving-engine lookup).">
      {paramRows ? (
        <DataTable
          rows={paramRows}
          maxHeight={360}
          columns={[
            {
              key: "m",
              label: "Model",
              align: "left",
              value: (r) => modelShort(r.k),
              format: (v, r) => (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: modelColor(r.k) }} />
                  {v}
                </span>
              ),
            },
            ...SUBSETS.map((s) => ({
              key: s,
              label: s,
              align: "left" as const,
              value: (r: { k: string; per: Record<string, ModelInfoJson> }) => (r.per[s] ? fmtParams(r.per[s].params) : null),
              format: (v: number | string | null) => <span className="whitespace-normal text-[11px] text-slate-700">{v ?? "—"}</span>,
            })),
          ]}
        />
      ) : (
        <Loading />
      )}
    </Card>
  );
}
