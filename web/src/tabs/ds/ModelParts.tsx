/** Per-model building blocks: feature importances, frozen hyperparameters, and the age-only lifetime table. */
import { useMemo, useState } from "react";
import { EChart, type EChartsOption } from "../../components/EChart";
import { Card, DataTable, Segmented } from "../../components/ui";
import { HELP } from "../../help";
import { useJson, useTable } from "../../data/DataContext";
import { DIVERGING, MODEL_COLORS, TEXT, fmt } from "../../theme";
import { Loading, SUBSETS, dot, featureLabel, modelShort, subsetColor } from "./common";

export interface ModelInfoJson {
  features: string[];
  importance?: number[];
  importance_kind?: "impurity" | "standardized_coefficient";
  params: Record<string, unknown>;
}
export type ModelsJson = Record<string, Record<string, ModelInfoJson>>;

const helpIf = (id: string) => (HELP[id] ? id : undefined);

export function Importances({ model }: { model: string }) {
  const models = useJson<ModelsJson>("models.json");
  const signed = model === "ridge_rul";
  const charts = useMemo(() => {
    if (!models?.[model]) return null;
    const m = models[model];
    return SUBSETS.map((s) => {
      const info = m[s];
      const imp = info.importance ?? [];
      const items = info.features
        .map((f, i) => ({ f, v: imp[i] ?? 0 }))
        .sort((a, b) => Math.abs(b.v) - Math.abs(a.v))
        .slice(0, 12);
      return {
        s,
        option: {
          title: { text: s, left: 0, top: 0, textStyle: { fontSize: 12, color: subsetColor(s) } },
          grid: { left: 128, right: 40, top: 24, bottom: 20 },
          tooltip: {
            trigger: "axis",
            axisPointer: { type: "shadow" },
            formatter: (ps: any) => {
              const it = items[ps[0].dataIndex];
              return `<b>${s} · ${featureLabel(it.f)}</b> (<code>${it.f}</code>)<br/>${signed ? "standardized coefficient" : "impurity importance"}: <b>${signed ? fmt.signed(it.v, 2) : it.v.toFixed(3)}</b>`;
            },
          },
          xAxis: { type: "value", axisLabel: { fontSize: 9 } },
          yAxis: { type: "category", inverse: true, data: items.map((i) => featureLabel(i.f)), axisLabel: { fontSize: 10 } },
          series: [
            {
              type: "bar",
              barWidth: 9,
              data: items.map((i) => ({
                value: i.v,
                itemStyle: { color: signed ? (i.v < 0 ? DIVERGING[0] : DIVERGING[6]) : MODEL_COLORS[model.replace(/_rul$/, "_risk")], borderRadius: 2 },
              })),
            },
          ],
        } as EChartsOption,
      };
    });
  }, [models, model, signed]);

  return (
    <Card
      title={signed ? "Standardized coefficients (top 12 per subset)" : "Feature importances (top 12 per subset)"}
      subtitle={
        signed
          ? "Signed: red raises the forecast RUL, blue lowers it, per standard deviation of the feature. Correlated features share and trade weight, so read magnitudes loosely."
          : "Mean impurity decrease (non-negative, sums to 1 per subset). Impurity importance favours features with many distinct values and splits credit among correlated sensors."
      }
      help={helpIf("models.importances")}
    >
      {charts ? (
        <div className="grid gap-2 [&>*]:min-w-0 sm:grid-cols-2 2xl:grid-cols-4">
          {charts.map((c) => (
            <EChart key={c.s} option={c.option} height={280} />
          ))}
        </div>
      ) : (
        <Loading height={280} />
      )}
      <p className="mt-1 text-[11px] text-slate-500">
        “current” = normalized reading at the inspection cycle; “2-cycle mean” = trailing mean including the current reading.
      </p>
    </Card>
  );
}

export const fmtParams = (p: Record<string, unknown>) =>
  Object.entries(p)
    .filter(([k]) => k !== "max_iter" && k !== "n_iter")
    .map(([k, v]) => `${k}=${Array.isArray(v) ? `(${v.join(", ")})` : v === null ? "None" : v}`)
    .join(" · ");

/** One model's frozen settings, one row per subset. */
export function HyperparamTable({ model }: { model: string }) {
  const models = useJson<ModelsJson>("models.json");
  const rows = useMemo(() => {
    const m = models?.[model];
    if (!m) return null;
    const keys = [...new Set(SUBSETS.flatMap((s) => Object.keys(m[s]?.params ?? {})))].filter((k) => k !== "max_iter" && k !== "n_iter");
    return { keys, data: SUBSETS.map((s) => ({ s, p: m[s]?.params ?? {} })) };
  }, [models, model]);
  const show = (v: unknown) => (v === undefined ? "—" : Array.isArray(v) ? `(${v.join(", ")})` : v === null ? "None" : String(v));
  return (
    <Card title={`Frozen settings: ${modelShort(model)}`} subtitle="As stored with each fitted model, one per subset." help={helpIf("models.hyperparams")}>
      {rows ? (
        <DataTable
          rows={rows.data}
          columns={[
            { key: "s", label: "Subset", align: "left", value: (r) => r.s },
            ...rows.keys.map((k) => ({
              key: k,
              label: k.replaceAll("_", " "),
              align: "left" as const,
              value: (r: { s: string; p: Record<string, unknown> }) => show(r.p[k]),
            })),
          ]}
        />
      ) : (
        <Loading />
      )}
    </Card>
  );
}

interface AgeRow {
  subset: string;
  cycle: number;
  average_useful_cycles: number;
  age_rul_std: number | null;
  age_rul_n: number;
  age_failure_n: number;
  age_failure_prob: number | null;
}

/** The age-only model: expected remaining life and support by age, per subset. */
export function AgeCurve() {
  const rows = useTable<AgeRow>("age_baseline_curve");
  const [view, setView] = useState<"rul" | "risk" | "support">("rul");
  const option = useMemo<EChartsOption | null>(() => {
    if (!rows) return null;
    const field = (r: AgeRow) => (view === "rul" ? r.average_useful_cycles : view === "risk" ? r.age_failure_prob : r.age_rul_n);
    const name = { rul: "Mean remaining cycles of survivors", risk: "Share of survivors failing within 30 cycles", support: "Fit engines still running" }[view];
    return {
      legend: { top: 0, data: [...SUBSETS] },
      grid: { left: 56, right: 20, top: 30, bottom: 40 },
      tooltip: {
        trigger: "axis",
        formatter: (ps: any) =>
          `<b>Age ${ps[0].value[0]} cycles</b><br/>` +
          ps
            .map((p: any) => {
              const r = p.data.row as AgeRow;
              return `${dot(p.color)}${p.seriesName}: <b>${view === "risk" ? fmt.prob(p.value[1] ?? 0, 0) : Number(p.value[1]).toFixed(view === "support" ? 0 : 1)}</b> <span style="color:#64748b">(${r.age_rul_n} engines)</span>`;
            })
            .join("<br/>"),
      },
      xAxis: { type: "value", min: 0, name: "Operating age (cycles)", nameLocation: "middle", nameGap: 26 },
      yAxis: {
        type: "value",
        min: 0,
        ...(view === "risk" ? { max: 1, axisLabel: { formatter: (v: number) => `${Math.round(v * 100)}%` } } : {}),
        name,
        nameLocation: "middle",
        nameGap: 40,
      },
      series: SUBSETS.map((s) => ({
        name: s,
        type: "line",
        showSymbol: false,
        lineStyle: { width: 1.8, color: subsetColor(s) },
        itemStyle: { color: subsetColor(s) },
        data: rows.filter((r) => r.subset === s && field(r) !== null).map((r) => ({ value: [r.cycle, field(r)], row: r })),
      })),
    } as EChartsOption;
  }, [rows, view]);
  return (
    <Card
      title="Lifetime table by subset"
      subtitle="Built from fit-engine lifetimes only. The forecast at a given age is the mean remaining life of the fit engines that survived to it; it becomes noisy as survivors thin out."
      help={helpIf("models.age-curve")}
      actions={
        <Segmented
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { value: "rul", label: "Remaining life" },
            { value: "risk", label: "30-cycle risk" },
            { value: "support", label: "Support" },
          ]}
        />
      }
    >
      {option ? <EChart option={option} height={300} /> : <Loading height={300} />}
      <p className="mt-1 text-[11px]" style={{ color: TEXT.secondary }}>
        Past the oldest fit engine of a subset the table has no support and the point forecast falls back to zero.
      </p>
    </Card>
  );
}
