/** Forecast explorer: per-engine RUL and risk trajectories, inspection-time accuracy, fleet heatmap. */
import { useMemo, useState } from "react";
import { EChart, type EChartsOption } from "../components/EChart";
import { Caveat, Card, DataTable, PageHeader, Segmented } from "../components/ui";
import { useData, useTable } from "../data/DataContext";
import { DIVERGING, MODEL_COLORS, MODEL_SHORT, SEQUENTIAL, STATUS, TEXT, fmt } from "../theme";
import { Legend, Loading, RUL_KEYS, SUBSETS, Section, dot, modelColor, modelShort, subsetColor } from "./ds/common";
import { EnginePicker, useEnginePick } from "./ds/EnginePicker";

type ValRow = Record<string, number | string | boolean> & { subset: string; engine_id: number; rul: number; cycle: number };

const HINDSIGHT = "#111827";

export function ForecastsTab() {
  const { bundle } = useData();
  const s = bundle.manifest.scenario;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Forecast explorer"
        help="forecasts.page"
        lead="What each frozen model said about each replay engine, cycle by cycle, from its causal sensor prefix. Actual remaining life is shown only as hindsight to judge the forecasts — it is never available to a dispatch decision."
        plain="What each model predicted for each test engine, flight by flight, next to what really happened. The real outcome is shown only to judge the models; the workshop never sees it in advance."
      />
      <Section title="One engine through the replay" help="forecasts.trajectories" lead="Elapsed replay cycle 0 = the saved validation inspection. Forecasts stop when the untreated engine fails." plain="Pick an engine to follow its predictions from the start of the simulation until it fails.">
        <EngineTrajectories regular={s.regular_risk} urgent={s.urgent_risk} horizon={s.cycles} />
      </Section>
      <Section title="Accuracy at the 132 validation inspections" lead="Point RUL forecasts at cycle 0 of the replay, against the actual remaining life of each engine." plain="At the start of the simulation: the flights each engine was predicted to have left, against the flights it really had.">
        <InspectionScatter />
      </Section>
      <Section title="Fleet view" lead="All 132 replay engines at once, sorted by when they would fail without maintenance (hindsight ordering for display only)." plain="All 132 test engines at once, sorted by when they would fail if never serviced.">
        <FleetHeatmap horizon={s.cycles} regular={s.regular_risk} urgent={s.urgent_risk} />
      </Section>
    </div>
  );
}

function EngineTrajectories({ regular, urgent, horizon }: { regular: number; urgent: number; horizon: number }) {
  const { bundle } = useData();
  const { engine } = useEnginePick();
  const e = bundle.engines[engine];
  const T = bundle.replay.cyclesAvailable;
  const n = bundle.replay.engineCount;
  const keys = bundle.manifest.models;

  const series = useMemo(() => {
    const last = Math.min(T - 1, e.failure_at);
    const ts = Array.from({ length: last + 1 }, (_, t) => t);
    const rul = keys.map((_, m) => ts.map((t) => bundle.rul[m * T * n + t * n + engine]));
    const risk = keys.map((_, m) => ts.map((t) => bundle.replay.risks[m * T * n + t * n + engine]));
    return { ts, rul, risk };
  }, [bundle, engine, e.failure_at, T, n, keys]);

  const xMax = Math.max(e.failure_at, horizon) + 2;
  const commonMarks = (withLabels: boolean) => ({
    silent: true,
    symbol: "none",
    data: [
      {
        xAxis: horizon,
        lineStyle: { color: "#64748b", type: "dotted", width: 1 },
        label: { show: withLabels, formatter: `replay end (${horizon})`, fontSize: 10, color: TEXT.secondary, position: "insideEndTop" },
      },
      {
        xAxis: e.failure_at,
        lineStyle: { color: STATUS.critical, type: "dashed", width: 1.2 },
        label: { show: withLabels, formatter: "failure (hindsight)", fontSize: 10, color: STATUS.critical, position: "insideEndTop" },
      },
    ],
  });

  const rulOption = useMemo<EChartsOption>(
    () =>
      ({
        legend: { top: 0 },
        grid: { left: 52, right: 20, top: 52, bottom: 40 },
        tooltip: {
          trigger: "axis",
          formatter: (ps: any) => {
            const t = Number(ps[0].axisValue);
            return (
              `<b>Replay cycle ${t}</b> · engine age ${e.start_age + t}<br/>` +
              ps
                .map((p: any) => `${dot(p.color)}${p.seriesName}: <b>${Number.isFinite(p.value[1]) ? Number(p.value[1]).toFixed(1) : "—"}</b>`)
                .join("<br/>")
            );
          },
        },
        xAxis: { type: "value", min: 0, max: xMax, name: "Elapsed replay cycle", nameLocation: "middle", nameGap: 26 },
        yAxis: { type: "value", min: 0, name: "Remaining useful life (cycles)", nameLocation: "middle", nameGap: 38 },
        series: [
          ...keys.map((m, k) => ({
            name: MODEL_SHORT[m.risk],
            type: "line",
            showSymbol: false,
            lineStyle: { width: 1.6, color: MODEL_COLORS[m.risk] },
            itemStyle: { color: MODEL_COLORS[m.risk] },
            data: series.ts.map((t, j) => [t, series.rul[k][j]]),
            ...(k === 0 ? { markLine: commonMarks(true) } : {}),
          })),
          {
            name: "Actual RUL (hindsight — not available to dispatch)",
            type: "line",
            showSymbol: false,
            lineStyle: { width: 2, color: HINDSIGHT, type: "dashed" },
            itemStyle: { color: HINDSIGHT },
            data: [
              [0, e.failure_at],
              [e.failure_at, 0],
            ],
            z: 1,
          },
        ],
      }) as EChartsOption,
    [series, keys, e, xMax, horizon],
  );

  const riskOption = useMemo<EChartsOption>(
    () =>
      ({
        legend: { top: 0, type: "scroll" },
        grid: { left: 52, right: 20, top: 36, bottom: 40 },
        tooltip: {
          trigger: "axis",
          formatter: (ps: any) => {
            const t = Number(ps[0].axisValue);
            return (
              `<b>Replay cycle ${t}</b> · engine age ${e.start_age + t} · actual RUL ${e.failure_at - t} <i>(hindsight)</i><br/>` +
              ps
                .map((p: any) => `${dot(p.color)}${p.seriesName}: <b>${Number.isFinite(p.value[1]) ? fmt.prob(p.value[1], 1) : "—"}</b>`)
                .join("<br/>")
            );
          },
        },
        xAxis: { type: "value", min: 0, max: xMax, name: "Elapsed replay cycle", nameLocation: "middle", nameGap: 26 },
        yAxis: {
          type: "value",
          min: 0,
          max: 1,
          name: "30-cycle failure probability",
          nameLocation: "middle",
          nameGap: 38,
          axisLabel: { formatter: (v: number) => `${Math.round(v * 100)}%` },
        },
        series: keys.map((m, k) => ({
          name: MODEL_SHORT[m.risk],
          type: "line",
          showSymbol: false,
          lineStyle: { width: 1.6, color: MODEL_COLORS[m.risk] },
          itemStyle: { color: MODEL_COLORS[m.risk] },
          data: series.ts.map((t, j) => [t, series.risk[k][j]]),
          ...(k === 0
            ? {
                markLine: {
                  ...commonMarks(false),
                  data: [
                    ...commonMarks(false).data,
                    {
                      yAxis: regular,
                      lineStyle: { color: "#64748b", type: "dashed", width: 1 },
                      label: { show: true, formatter: `${fmt.prob(regular)} preventive`, fontSize: 10, color: TEXT.secondary, position: "insideEndTop" },
                    },
                    {
                      yAxis: urgent,
                      lineStyle: { color: "#64748b", type: "dashed", width: 1 },
                      label: { show: true, formatter: `${fmt.prob(urgent)} grounding`, fontSize: 10, color: TEXT.secondary, position: "insideEndTop" },
                    },
                  ],
                },
                markArea: {
                  silent: true,
                  itemStyle: { color: "rgba(220,60,61,0.06)" },
                  data: [[{ xAxis: Math.max(0, e.failure_at - 30) }, { xAxis: e.failure_at }]],
                },
              }
            : {}),
        })),
      }) as EChartsOption,
    [series, keys, e, xMax, regular, urgent],
  );

  const leadRows = useMemo(
    () =>
      keys.map((m, k) => {
        const first = (p: number) => {
          const j = series.risk[k].findIndex((v) => Number.isFinite(v) && v >= p);
          return j < 0 ? null : series.ts[j];
        };
        return { key: m.risk, r0: series.rul[k][0], p0: series.risk[k][0], reg: first(regular), urg: first(urgent) };
      }),
    [keys, series, regular, urgent],
  );

  return (
    <>
      <Card pad>
        <EnginePicker />
      </Card>
      <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-2">
        <Card
          title="Point forecasts: predicted RUL per cycle (*_rul)"
          help="forecasts.rul-trajectory"
          subtitle="Each model re-forecasts from the causal prefix available at that cycle. Dashed black = actual RUL, known only in hindsight."
        >
          <EChart option={rulOption} height={340} />
        </Card>
        <Card
          title="Calibrated 30-cycle failure probability per cycle (*_risk)"
          help="forecasts.risk-trajectory"
          subtitle="Same calibration applied at every cycle (an assumption; not a per-cycle hazard). Red tint = the final 30 cycles before failure (hindsight event window)."
        >
          <EChart option={riskOption} height={340} />
        </Card>
      </div>
      <Card
        title="When would each model raise its hand?"
        help="forecasts.lead-table"
        subtitle={`First replay cycle at which the untreated engine's probability reaches each snapshot threshold, versus failure at cycle ${e.failure_at} (hindsight). Actual dispatch also depends on policy, capacity and queue.`}
      >
        <DataTable
          rows={leadRows}
          columns={[
            {
              key: "m",
              label: "Model",
              align: "left",
              value: (r) => MODEL_SHORT[r.key],
              format: (v, r) => (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: MODEL_COLORS[r.key] }} />
                  {v}
                </span>
              ),
            },
            { key: "r0", label: "RUL forecast at inspection", value: (r) => r.r0, format: (v) => `${Number(v).toFixed(1)} cycles` },
            { key: "p0", label: "Risk at inspection", value: (r) => r.p0, format: (v) => fmt.prob(Number(v), 1) },
            {
              key: "reg",
              label: `First ≥ ${fmt.prob(regular)}`,
              value: (r) => r.reg,
              format: (v) => (v === null ? "never" : `cycle ${v} (${e.failure_at - Number(v)} before failure)`),
            },
            {
              key: "urg",
              label: `First ≥ ${fmt.prob(urgent)}`,
              value: (r) => r.urg,
              format: (v) => (v === null ? "never" : `cycle ${v} (${e.failure_at - Number(v)} before failure)`),
            },
          ]}
        />
      </Card>
    </>
  );
}

function InspectionScatter() {
  const rows = useTable<ValRow>("validation_risks");
  const charts = useMemo(() => {
    if (!rows) return null;
    const max = Math.max(...rows.map((r) => r.rul), ...RUL_KEYS.flatMap((k) => rows.map((r) => Number(r[k])))) + 10;
    return RUL_KEYS.map((k) => {
      const mae = rows.reduce((a, r) => a + Math.abs(Number(r[k]) - r.rul), 0) / rows.length;
      const bias = rows.reduce((a, r) => a + (Number(r[k]) - r.rul), 0) / rows.length;
      const zeros = rows.filter((r) => Number(r[k]) === 0).length;
      return {
        k,
        mae,
        option: {
          title: {
            text: `${modelShort(k)}`,
            subtext: `MAE ${mae.toFixed(2)} · bias ${fmt.signed(bias)}${zeros ? ` · ${zeros} forecasts at 0` : ""}`,
            left: 0,
            top: 0,
            textStyle: { fontSize: 12, color: TEXT.primary },
            subtextStyle: { fontSize: 10, color: TEXT.secondary },
            itemGap: 2,
          },
          grid: { left: 44, right: 10, top: 44, bottom: 38 },
          tooltip: {
            trigger: "item",
            formatter: (p: any) => {
              if (p.seriesType !== "scatter") return "";
              const r = p.data.row as ValRow;
              return `<b>${r.subset} #${r.engine_id}</b> · inspection at age ${r.cycle}<br/>actual RUL ${r.rul}<br/>${modelShort(k)} forecast <b>${Number(r[k]).toFixed(1)}</b> (error ${fmt.signed(Number(r[k]) - r.rul, 1)})`;
            },
          },
          xAxis: { type: "value", min: 0, max, name: "Actual RUL (hindsight)", nameLocation: "middle", nameGap: 22, axisLabel: { fontSize: 9 } },
          yAxis: { type: "value", min: 0, max, name: "Predicted RUL", nameLocation: "middle", nameGap: 30, axisLabel: { fontSize: 9 } },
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
            },
            ...SUBSETS.map((s) => ({
              name: s,
              type: "scatter",
              symbolSize: 6,
              itemStyle: { color: subsetColor(s), opacity: 0.85, borderColor: "#fff", borderWidth: 0.8 },
              data: rows.filter((r) => r.subset === s).map((r) => ({ value: [r.rul, Number(r[k])], row: r })),
            })),
          ],
        } as EChartsOption,
      };
    });
  }, [rows]);
  return (
    <Card
      title="Predicted vs actual RUL at inspection"
      help="forecasts.inspection-scatter"
      subtitle="Each point = one validation engine at its saved inspection. Points on the dashed y = x line are perfect; below it = the model expects failure sooner than it happened."
    >
      {charts ? (
        <>
          <Legend items={[...SUBSETS.map((s) => ({ label: s, color: subsetColor(s) })), { label: "y = x (perfect)", color: "#94a3b8", dashed: true }]} />
          <div className="mt-2 grid gap-2 [&>*]:min-w-0 sm:grid-cols-2 xl:grid-cols-3">
            {charts.map((c) => (
              <div key={c.k} className="rounded-lg border-l-4 pl-1" style={{ borderColor: modelColor(c.k) }}>
                <EChart option={c.option} height={260} />
              </div>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            Forecasts are uncapped, so very long actual lives are hard for every model; errors at short RUL matter most for maintenance. RUL errors
            include any zero-RUL fallback forecasts.
          </p>
        </>
      ) : (
        <Loading height={260} />
      )}
    </Card>
  );
}

type HeatMode = "risk" | "rul" | "error";

function FleetHeatmap({ horizon, regular, urgent }: { horizon: number; regular: number; urgent: number }) {
  const { bundle } = useData();
  const { setEngine, engine } = useEnginePick();
  const [model, setModel] = useState(bundle.manifest.models[2].risk);
  const [mode, setMode] = useState<HeatMode>("risk");
  const T = bundle.replay.cyclesAvailable;
  const n = bundle.replay.engineCount;
  const order = useMemo(
    () => bundle.engines.map((_, i) => i).sort((a, b) => bundle.engines[a].failure_at - bundle.engines[b].failure_at || a - b),
    [bundle],
  );
  const option = useMemo<EChartsOption>(() => {
    const m = bundle.replay.modelKeys.indexOf(model);
    const maxT = Math.min(T, Math.max(...bundle.engines.map((e) => e.failure_at)) + 1);
    const data: [number, number, number][] = [];
    order.forEach((i, y) => {
      const e = bundle.engines[i];
      for (let t = 0; t < Math.min(maxT, e.failure_at + 1); t++) {
        const off = m * T * n + t * n + i;
        const v = mode === "risk" ? bundle.replay.risks[off] : mode === "rul" ? bundle.rul[off] : bundle.rul[off] - (e.failure_at - t);
        if (Number.isFinite(v)) data.push([t, y, v]);
      }
    });
    const labels = order.map((i) => `${bundle.engines[i].subset} #${bundle.engines[i].engine_id}`);
    const errMax = 120;
    return {
      grid: { left: 84, right: 24, top: 46, bottom: 40 },
      tooltip: {
        formatter: (p: any) => {
          if (p.seriesType === "scatter") return `<b>${labels[p.value[1]]}</b> fails at replay cycle ${p.value[0]} (hindsight)`;
          const [t, y, v] = (p.value as (number | string)[]).map(Number);
          const e = bundle.engines[order[y]];
          const val = mode === "risk" ? fmt.prob(v, 1) : mode === "rul" ? `${v.toFixed(1)} cycles` : `${fmt.signed(v, 1)} cycles`;
          return `<b>${labels[y]}</b> · replay cycle ${t} (age ${e.start_age + t})<br/>${MODEL_SHORT[model]} ${
            mode === "risk" ? "risk" : mode === "rul" ? "predicted RUL" : "RUL error (pred − actual)"
          }: <b>${val}</b><br/>actual RUL ${e.failure_at - t} <i>(hindsight)</i>`;
        },
      },
      xAxis: {
        type: "category",
        data: Array.from({ length: maxT }, (_, t) => String(t)),
        name: "Elapsed replay cycle",
        nameLocation: "middle",
        nameGap: 24,
        axisLabel: { interval: 24 },
        splitArea: { show: false },
      },
      yAxis: {
        type: "category",
        data: labels,
        inverse: true,
        axisLabel: { fontSize: 8, interval: 5 },
      },
      visualMap: {
        type: "continuous",
        seriesIndex: 0,
        orient: "horizontal",
        top: 0,
        right: 10,
        itemWidth: 10,
        itemHeight: 160,
        calculable: false,
        textStyle: { fontSize: 10 },
        ...(mode === "risk"
          ? { min: 0, max: 1, inRange: { color: ["#f8fafc", ...SEQUENTIAL] }, formatter: (v: number) => fmt.prob(v) }
          : mode === "rul"
            ? { min: 0, max: 250, inRange: { color: [...SEQUENTIAL].reverse().concat("#f8fafc") }, formatter: (v: number) => `${Math.round(v)}` }
            : { min: -errMax, max: errMax, inRange: { color: DIVERGING }, formatter: (v: number) => `${v > 0 ? "+" : ""}${Math.round(v)}` }),
        text: mode === "risk" ? ["100% risk", "0%"] : mode === "rul" ? ["250+ cycles", "0"] : ["+120 too late", "−120 too soon"],
      },
      series: [
        {
          type: "heatmap",
          data,
          progressive: 0,
          emphasis: { itemStyle: { borderColor: "#111", borderWidth: 1 } },
          markLine: {
            silent: true,
            symbol: "none",
            lineStyle: { color: "#0f172a", type: "dashed", width: 1 },
            label: { formatter: `replay end (${horizon})`, fontSize: 10, position: "insideEndTop" },
            data: [{ xAxis: horizon }],
          },
        },
        {
          type: "scatter",
          name: "failure",
          symbol: "rect",
          symbolSize: [2, 4],
          itemStyle: { color: STATUS.critical },
          data: order.map((i, y) => [bundle.engines[i].failure_at, y]),
          z: 3,
        },
      ],
    } as EChartsOption;
  }, [bundle, model, mode, order, T, n, horizon]);

  return (
    <Card
      help="forecasts.fleet-heatmap"
      title={`Fleet ${mode === "risk" ? "risk" : mode === "rul" ? "point-RUL" : "RUL-error"} heatmap · ${MODEL_SHORT[model]}`}
      subtitle={
        mode === "risk"
          ? `Untreated-engine probabilities from causal prefixes. Snapshot thresholds: ${fmt.prob(regular)} preventive, ${fmt.prob(urgent)} grounding. Red tick = failure (hindsight). Click a row to open that engine above.`
          : mode === "rul"
            ? "Predicted RUL per cycle (darker = sooner failure expected). Red tick = failure (hindsight). Click a row to open that engine above."
            : "Predicted minus actual RUL (blue = expects failure too soon, red = too late). Uses hindsight failure times; diagnostics only."
      }
      actions={
        <>
          <Segmented
            size="sm"
            value={mode}
            onChange={setMode}
            options={[
              { value: "risk", label: "Risk" },
              { value: "rul", label: "Pred. RUL" },
              { value: "error", label: "RUL error" },
            ]}
          />
          <select
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
            value={model}
            onChange={(ev) => setModel(ev.target.value)}
          >
            {bundle.manifest.models.map((m) => (
              <option key={m.risk} value={m.risk}>
                {m.label}
              </option>
            ))}
          </select>
        </>
      }
    >
      <EChart option={option} height={640} onClick={(p) => p.value && Array.isArray(p.value) && setEngine(order[Number(p.value[1])])} />
      <p className="mt-1 text-[11px] text-slate-500">
        Selected engine: {bundle.engines[engine].subset} #{bundle.engines[engine].engine_id}. Cells exist only while the untreated engine operates;
        in the actual replay an engine also leaves this matrix when it is grounded or serviced.
      </p>
      <Caveat tone="neutral">
        This is the untreated forecast matrix the simulator reads from. It is not a schedule; whether an engine is serviced depends on the shop policy,
        capacity and queue (see the Scenario studio).
      </Caveat>
    </Card>
  );
}
