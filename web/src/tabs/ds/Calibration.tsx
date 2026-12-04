/** Logistic RUL → 30-cycle risk curves, reliability diagrams with Wilson intervals, and the Brier table. */
import { useMemo } from "react";
import { EChart, type EChartsOption } from "../../components/EChart";
import { Card, Caveat, DataTable } from "../../components/ui";
import { useJson, useTable } from "../../data/DataContext";
import { MODEL_COLORS, TEXT, fmt } from "../../theme";
import { Loading, RISK_KEYS, RUL_KEYS, type RiskCalibration, SUBSETS, calibratedRisk, dot, modelColor, modelShort } from "./common";

interface RiskMetric {
  risk_horizon: number;
  subset: string;
  model: string;
  inspections: number;
  events: number;
  mean_probability: number;
  observed_rate: number;
  brier: number;
}
export interface ReliabilityRow {
  model: string;
  bin_lower: number;
  bin_upper: number;
  inspections: number;
  events: number;
  mean_probability: number;
  observed_rate: number;
  wilson_low: number;
  wilson_high: number;
}

export const CALIBRATION_CAVEATS = [
  "Lower Brier is better. All probability curves were fit on calibration only.",
  "Small differences need not indicate robust model superiority.",
  "Applying a single-inspection calibration at every replay cycle is an assumption; the probabilities are not per-cycle hazards.",
  "RUL errors include any zero-RUL fallback forecasts.",
];

export function CalibrationSection({ regular, urgent }: { regular: number; urgent: number }) {
  const cal = useJson<RiskCalibration>("tables/risk_calibration.json");
  const metrics = useTable<RiskMetric>("validation_risk_metrics");
  const reliability = useTable<ReliabilityRow>("validation_risk_reliability");

  const curves = useMemo<EChartsOption | null>(() => {
    if (!cal) return null;
    const xs = Array.from({ length: 201 }, (_, k) => k);
    return {
      legend: { top: 0, type: "scroll" },
      grid: { left: 52, right: 20, top: 48, bottom: 40 },
      tooltip: {
        trigger: "axis",
        formatter: (ps: any) =>
          `<b>Predicted RUL ${ps[0].axisValue} cycles</b><br/>` +
          ps.map((p: any) => `${dot(p.color)}${p.seriesName}: <b>${fmt.prob(p.value[1], 1)}</b>`).join("<br/>"),
      },
      xAxis: { type: "value", min: 0, max: 200, name: "Point forecast: predicted RUL (cycles)", nameLocation: "middle", nameGap: 26 },
      yAxis: {
        type: "value",
        min: 0,
        max: 1,
        name: `Probability of failure within ${cal.horizon} cycles`,
        nameLocation: "middle",
        nameGap: 38,
        axisLabel: { formatter: (v: number) => `${Math.round(v * 100)}%` },
      },
      series: RUL_KEYS.map((k, i) => ({
        name: modelShort(k),
        type: "line",
        showSymbol: false,
        lineStyle: { width: 2, color: modelColor(k) },
        itemStyle: { color: modelColor(k) },
        data: xs.map((x) => [x, calibratedRisk(cal.curves[k], x)]),
        ...(i === 0
          ? {
              markLine: {
                silent: true,
                symbol: "none",
                lineStyle: { color: "#64748b", type: "dashed", width: 1 },
                label: { fontSize: 10, color: TEXT.secondary, position: "insideEndTop" },
                data: [
                  { yAxis: regular, label: { formatter: `${fmt.prob(regular)} preventive` } },
                  { yAxis: urgent, label: { formatter: `${fmt.prob(urgent)} grounding` } },
                  { xAxis: cal.horizon, label: { formatter: `RUL = ${cal.horizon}`, position: "end" } },
                ],
              },
            }
          : {}),
      })),
    } as EChartsOption;
  }, [cal, regular, urgent]);

  const cutoffs = useMemo(() => {
    if (!cal) return null;
    // RUL where each calibrated curve crosses a given risk (decreasing logistic → unique crossing).
    const inv = (k: string, p: number) => {
      const c = cal.curves[k];
      const z = Math.log(p / (1 - p));
      return c.center + ((z - c.intercept) * c.scale) / c.slope;
    };
    return RUL_KEYS.map((k) => ({ k, regular: inv(k, regular), urgent: inv(k, urgent) }));
  }, [cal, regular, urgent]);

  const brierRows = useMemo(() => {
    if (!metrics) return null;
    const keys = [...RISK_KEYS, "prevalence_risk"];
    const base = metrics.find((m) => m.subset === "All" && m.model === "prevalence_risk")!.brier;
    return keys.map((k) => {
      const all = metrics.find((m) => m.subset === "All" && m.model === k)!;
      const per = Object.fromEntries(SUBSETS.map((s) => [s, metrics.find((m) => m.subset === s && m.model === k)]));
      return { k, all, per, skill: 1 - all.brier / base };
    });
  }, [metrics]);

  return (
    <>
      <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-5">
        <Card
          className="xl:col-span-3"
          title={`Calibration curves: point RUL (*_rul) → ${cal?.horizon ?? 30}-cycle failure probability (*_risk)`}
          help="models.calibration-curves"
          subtitle={
            cal
              ? `One logistic curve per model, fit on ${cal.inspections} calibration inspections (${cal.events} events) with the calibration mean/scale of predicted RUL; subsets pooled. Probability = logistic(intercept + slope × (RUL − center) / scale).`
              : undefined
          }
        >
          {curves ? <EChart option={curves} height={340} /> : <Loading height={340} />}
        </Card>
        <Card
          className="xl:col-span-2"
          title="Same risk ≠ same RUL cutoff"
          help="models.risk-cutoffs"
          subtitle="Predicted RUL at which each calibrated curve crosses your working scenario's thresholds. A shared risk threshold implies a model-specific RUL cutoff."
        >
          {cutoffs ? (
            <DataTable
              rows={cutoffs}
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
                { key: "r", label: `RUL at ${fmt.prob(regular)}`, value: (r) => r.regular, format: (v) => `${Number(v).toFixed(1)} cycles` },
                { key: "u", label: `RUL at ${fmt.prob(urgent)}`, value: (r) => r.urgent, format: (v) => `${Number(v).toFixed(1)} cycles` },
              ]}
            />
          ) : (
            <Loading />
          )}
          <p className="mt-2 text-[11px] text-slate-500">
            Steeper curves (forests) separate risk sharply around their crossing; the age-only curve is flat, so its probabilities stay closer to
            the base rate.
          </p>
        </Card>
      </div>

      <Card
        title="Reliability on the 132 validation inspections"
        help="models.reliability"
        subtitle="Mean predicted probability vs observed event rate per bin (edges 0, 10, 25, 50, 75, 100%; empty bins omitted). Whiskers = 95% Wilson intervals for the observed bin rate; marker area ∝ inspections. Diagonal = perfect calibration."
      >
        {reliability ? (
          <div className="grid gap-2 [&>*]:min-w-0 sm:grid-cols-2 xl:grid-cols-3">
            {[...RISK_KEYS].map((k) => (
              <Reliability key={k} model={k} rows={reliability.filter((r) => r.model === k)} />
            ))}
          </div>
        ) : (
          <Loading height={260} />
        )}
        <p className="mt-1 text-[11px] text-slate-500">Wilson intervals describe observed bin rates, not confidence in each engine&apos;s prediction.</p>
      </Card>

      <Card
        title="Brier score at the 30-cycle horizon"
        help="models.brier"
        subtitle="Validation inspections only. Skill = 1 − Brier / Brier of the constant calibration event rate (higher is better). Per-subset event counts are small."
      >
        {brierRows ? (
          <DataTable
            rows={brierRows}
            initialSort={{ key: "brier", dir: 1 }}
            columns={[
              {
                key: "m",
                label: "Probability (*_risk)",
                align: "left",
                value: (r) => modelShort(r.k),
                format: (v, r) => (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ background: MODEL_COLORS[r.k] }} />
                    {v}
                  </span>
                ),
              },
              { key: "mp", label: "Mean prob.", value: (r) => r.all.mean_probability, format: (v) => fmt.prob(Number(v), 1) },
              { key: "or", label: "Observed rate", value: (r) => r.all.observed_rate, format: (v) => fmt.prob(Number(v), 1) },
              { key: "brier", label: "Brier (all)", value: (r) => r.all.brier, format: (v) => Number(v).toFixed(4), heat: "lower" },
              { key: "skill", label: "Skill vs event rate", value: (r) => r.skill, format: (v) => fmt.prob(Number(v), 0), heat: "higher" },
              ...SUBSETS.map((s) => ({
                key: s,
                label: s,
                value: (r: (typeof brierRows)[number]) => r.per[s]?.brier ?? null,
                format: (v: number | string | null, r: (typeof brierRows)[number]) =>
                  v === null ? "—" : `${Number(v).toFixed(3)} · ${r.per[s]?.events}/${r.per[s]?.inspections}`,
              })),
            ]}
          />
        ) : (
          <Loading />
        )}
        <p className="mt-1 text-[11px] text-slate-500">Per-subset cells show Brier · events / inspections.</p>
        <div className="mt-2 grid gap-1.5 md:grid-cols-2">
          {CALIBRATION_CAVEATS.map((c) => (
            <Caveat key={c}>{c}</Caveat>
          ))}
        </div>
      </Card>
    </>
  );
}

export function Reliability({ model, rows }: { model: string; rows: ReliabilityRow[] }) {
  const option = useMemo<EChartsOption>(() => {
    const color = MODEL_COLORS[model];
    return {
      title: { text: modelShort(model), left: 0, top: 0, textStyle: { fontSize: 12 } },
      grid: { left: 46, right: 12, top: 26, bottom: 38 },
      tooltip: {
        trigger: "item",
        formatter: (p: any) => {
          const r = rows[p.dataIndex];
          if (!r) return "";
          return `<b>${modelShort(model)}</b> · bin ${fmt.prob(r.bin_lower)}–${fmt.prob(r.bin_upper)}<br/>${r.inspections} inspections, ${r.events} events<br/>mean predicted <b>${fmt.prob(r.mean_probability, 1)}</b><br/>observed <b>${fmt.prob(r.observed_rate, 1)}</b> (95% Wilson ${fmt.prob(r.wilson_low, 0)}–${fmt.prob(r.wilson_high, 0)})`;
        },
      },
      xAxis: { type: "value", min: 0, max: 1, name: "Mean predicted probability", nameLocation: "middle", nameGap: 22, axisLabel: { fontSize: 9, formatter: (v: number) => `${v * 100}%` } },
      yAxis: { type: "value", min: 0, max: 1, name: "Observed rate", nameLocation: "middle", nameGap: 32, axisLabel: { fontSize: 9, formatter: (v: number) => `${v * 100}%` } },
      series: [
        {
          type: "line",
          silent: true,
          showSymbol: false,
          lineStyle: { color: "#94a3b8", type: "dashed", width: 1 },
          data: [
            [0, 0],
            [1, 1],
          ],
          tooltip: { show: false },
        },
        {
          type: "custom",
          silent: true,
          renderItem: (_: unknown, api: any) => {
            const x = api.value(0);
            const lo = api.coord([x, api.value(1)]);
            const hi = api.coord([x, api.value(2)]);
            return {
              type: "group",
              children: [
                { type: "line", shape: { x1: lo[0], y1: lo[1], x2: hi[0], y2: hi[1] }, style: { stroke: color, lineWidth: 1.5 } },
                { type: "line", shape: { x1: lo[0] - 4, y1: lo[1], x2: lo[0] + 4, y2: lo[1] }, style: { stroke: color, lineWidth: 1.5 } },
                { type: "line", shape: { x1: hi[0] - 4, y1: hi[1], x2: hi[0] + 4, y2: hi[1] }, style: { stroke: color, lineWidth: 1.5 } },
              ],
            };
          },
          data: rows.map((r) => [r.mean_probability, r.wilson_low, r.wilson_high]),
          tooltip: { show: false },
          z: 2,
        },
        {
          type: "scatter",
          name: modelShort(model),
          data: rows.map((r) => [r.mean_probability, r.observed_rate, r.inspections]),
          symbolSize: (v: number[]) => 6 + Math.sqrt(v[2]) * 1.6,
          itemStyle: { color, borderColor: "#fff", borderWidth: 1.5 },
          z: 3,
        },
      ],
    } as EChartsOption;
  }, [model, rows]);
  return <EChart option={option} height={250} />;
}
