/**
 * Every forecaster and every no-forecast benchmark under the working scenario's
 * shop-floor model, policy, prices and parameters: final cost by driver and the main KPIs.
 */
import { useMemo, useState } from "react";
import { Tornado } from "../charts/tornado";
import { findPolicy, modelIndex, scenarioConfig } from "../analysis/scenario";
import { useData } from "../data/DataContext";
import { type CaseResult, runCase } from "../sim/run";
import { useSimple, useStore } from "../state/store";
import { MODEL_COLORS, MODEL_SHORT, NEUTRAL, POLICY_LABELS, SERIES, STATUS, fmt } from "../theme";
import { EChart, type EChartsOption } from "./EChart";
import { Caveat, Segmented } from "./ui";

interface Row {
  key: string;
  label: string;
  kind: "model" | "benchmark";
  color: string;
  result: CaseResult;
}

const DRIVERS = [
  { key: "maintenance_cost", label: "Maintenance", color: SERIES[0] },
  { key: "downtime_cost", label: "Downtime", color: STATUS.serious },
  { key: "failure_cost", label: "Failures", color: STATUS.critical },
  { key: "idle_bay_cost", label: "Idle bays", color: NEUTRAL },
] as const;

export function useForecasterComparison(): Row[] | null {
  const { bundle } = useData();
  const scenario = useStore((s) => s.scenario);
  return useMemo(() => {
    try {
      const cfg = scenarioConfig(scenario);
      const policy = findPolicy(bundle, scenario.policy);
      const rows: Row[] = bundle.manifest.models.map((m) => ({
        key: m.risk,
        label: MODEL_SHORT[m.risk],
        kind: "model",
        color: MODEL_COLORS[m.risk],
        result: runCase(bundle.replay, cfg, policy, modelIndex(bundle, m.risk)),
      }));
      for (const ref of bundle.manifest.reference_policies)
        rows.push({
          key: ref.name,
          label: POLICY_LABELS[ref.name].replace(" (no forecast)", ""),
          kind: "benchmark",
          color: "#64748b",
          result: runCase(bundle.replay, cfg, ref, null),
        });
      return rows;
    } catch {
      return null;
    }
  }, [bundle, scenario]);
}

export function ForecasterComparison({
  hindsight,
  defaultRef,
}: {
  hindsight?: number | null;
  /** Row the relative tab starts from (a forecaster or benchmark key); defaults to the age-only forecast. */
  defaultRef?: string | null;
}) {
  const rows = useForecasterComparison();
  const [view, setView] = useState<"absolute" | "relative">("absolute");
  const [refPick, setRefPick] = useState<string | null>(null);
  const showRelative = view === "relative";
  const scenario = useStore((s) => s.scenario);
  const simple = useSimple();
  const setScenario = useStore((s) => s.setScenario);
  const sorted = useMemo(() => (rows ? [...rows].sort((a, b) => a.result.summary.total_cost - b.result.summary.total_cost) : null), [rows]);
  const current = rows?.find((r) => r.key === scenario.model) ?? null;
  const refKey = [refPick, defaultRef, "age_risk"].find((k) => k && rows?.some((r) => r.key === k)) ?? rows?.[0]?.key;
  const ref = rows?.find((r) => r.key === refKey) ?? null;
  const refLabel = ref ? `${ref.label}${ref.kind === "benchmark" ? " (no forecast)" : ""}` : "";

  const option = useMemo<EChartsOption | null>(() => {
    if (!sorted) return null;
    const label = (r: Row) => (r.key === scenario.model ? `▶ ${r.label}` : r.kind === "benchmark" ? `${r.label} ·` : r.label);
    return {
      grid: { left: 150, right: 64, top: 28, bottom: 38 },
      legend: { top: 0, itemWidth: 10, itemHeight: 10, textStyle: { fontSize: 11 } },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (ps: any) => {
          const r = sorted[ps[0].dataIndex];
          const s = r.result.summary;
          return (
            `<b>${r.label}</b>${r.kind === "benchmark" ? " (no-forecast benchmark)" : ""}<br/>` +
            ps.map((p: any) => `${p.marker}${p.seriesName}: <b>${fmt.num(p.value, 0)}</b>`).join("<br/>") +
            `<br/>Total <b>${fmt.num(s.total_cost, 0)}</b> · ${fmt.num(s.failures, 1)} failures · ${fmt.int(s.down_cycles)} down aircraft-cycles`
          );
        },
      },
      xAxis: { type: "value", name: "Mean total cost per run", nameLocation: "middle", nameGap: 24, axisLabel: { fontSize: 10, formatter: (v: number) => (v >= 1000 ? `${v / 1000}k` : String(v)) } },
      yAxis: {
        type: "category",
        inverse: true,
        data: sorted.map(label),
        axisLabel: {
          fontSize: 11,
          formatter: (v: string) => (v.startsWith("▶") ? `{cur|${v}}` : v.endsWith("·") ? `{bench|${v.slice(0, -2)}}` : v),
          rich: { cur: { fontWeight: 700, color: "#0f172a" }, bench: { color: "#64748b", fontStyle: "italic" } },
        },
      },
      series: [
        ...DRIVERS.map((d, i) => ({
          name: d.label,
          type: "bar" as const,
          stack: "c",
          barWidth: 16,
          itemStyle: { color: d.color },
          data: sorted.map((r) => ({
            value: r.result.summary[d.key],
            itemStyle: { color: d.color, opacity: r.kind === "benchmark" ? 0.55 : 1, borderColor: "#fff", borderWidth: 1 },
          })),
          ...(i === DRIVERS.length - 1
            ? {
                label: {
                  show: true,
                  position: "right" as const,
                  fontSize: 10,
                  color: "#334155",
                  formatter: (p: any) => fmt.num(sorted[p.dataIndex].result.summary.total_cost, 0),
                },
                markLine:
                  hindsight != null
                    ? {
                        symbol: "none",
                        silent: true,
                        lineStyle: { color: "#0f172a", type: "dashed" as const },
                        label: { formatter: `hindsight bound ${fmt.num(hindsight, 0)}`, fontSize: 10, position: "insideEndTop" as const },
                        data: [{ xAxis: hindsight }],
                      }
                    : undefined,
              }
            : {}),
        })),
      ],
    } as EChartsOption;
  }, [sorted, scenario.model, hindsight]);

  if (!sorted || !option) return <Caveat tone="danger">The scenario is invalid, so nothing can be compared.</Caveat>;
  const cur = current?.result.summary;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Segmented
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { value: "absolute", label: "Final cost" },
            { value: "relative", label: "Relative to a baseline" },
          ]}
        />
        {showRelative && ref && (
          <label className="flex items-center gap-1.5 text-[11px] text-slate-500">
            Baseline
            <select
              value={ref.key}
              onChange={(e) => setRefPick(e.target.value)}
              className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[12px] text-slate-800"
            >
              <optgroup label="Forecasters">
                {rows!.filter((r) => r.kind === "model").map((r) => (
                  <option key={r.key} value={r.key}>{r.label}{r.key === scenario.model ? " (yours)" : ""}</option>
                ))}
              </optgroup>
              <optgroup label="No-forecast benchmarks">
                {rows!.filter((r) => r.kind === "benchmark").map((r) => (
                  <option key={r.key} value={r.key}>{r.label}</option>
                ))}
              </optgroup>
            </select>
            <span>
              % change in mean total cost vs {refLabel} ({fmt.num(ref.result.summary.total_cost, 0)}), which sits at 0; green is cheaper.
            </span>
          </label>
        )}
      </div>
      {showRelative && ref ? (
        <Tornado
          mode="relative"
          sort="value"
          items={sorted.map((r) => ({
            label: `${r.key === scenario.model ? "▶ " : ""}${r.label}${r.kind === "benchmark" ? " (no forecast)" : ""}${r.key === ref.key ? " · baseline" : ""}`,
            from: ref.result.summary.total_cost,
            to: r.result.summary.total_cost,
            better: "lower" as const,
            strong: r.key === scenario.model,
            format: (v: number) => fmt.num(v, 0),
          }))}
          empty={`Every row costs the same as ${refLabel}.`}
        />
      ) : (
        <EChart option={option} height={70 + sorted.length * 30} />
      )}
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[640px] text-[12.5px] tabular-nums">
          <thead>
            <tr className="border-b border-slate-200 text-[11px] text-slate-500">
              <th className="py-1.5 text-left font-medium">Forecaster or benchmark</th>
              <th className="py-1.5 text-right font-medium">Total cost</th>
              <th className="py-1.5 text-right font-medium">Δ vs yours</th>
              <th className="py-1.5 text-right font-medium">{simple ? "Failures" : "Failures (mean)"}</th>
              <th className="py-1.5 text-right font-medium">{simple ? "Flights lost" : "Down aircraft-cycles"}</th>
              <th className="py-1.5 text-right font-medium">Availability</th>
              <th className="py-1.5 text-right font-medium">{simple ? "Bays busy" : "Bay util."}</th>
              <th className="py-1.5 text-right font-medium">{simple ? "Jobs" : "Jobs (mean)"}</th>
              <th className="py-1.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sorted.map((r) => {
              const s = r.result.summary;
              const mine = r.key === scenario.model;
              const d = cur ? s.total_cost - cur.total_cost : null;
              return (
                <tr key={r.key} className={mine ? "bg-sky-50/70 font-medium" : ""}>
                  <td className="py-1.5 text-left">
                    <span className="inline-flex items-center gap-1.5">
                      <span className={`h-2.5 w-2.5 ${r.kind === "benchmark" ? "rounded-sm border border-slate-400 bg-white" : "rounded-full"}`} style={r.kind === "model" ? { background: r.color } : undefined} />
                      <span className={r.kind === "benchmark" ? "italic text-slate-600" : "text-slate-900"}>{r.label}</span>
                      {r.kind === "benchmark" && <span className="rounded bg-slate-100 px-1 text-[10px] not-italic text-slate-500">no forecast</span>}
                      {mine && <span className="rounded bg-sky-100 px-1 text-[10px] text-sky-800">yours</span>}
                    </span>
                  </td>
                  <td className="py-1.5 text-right text-slate-900">{fmt.num(s.total_cost, 0)}</td>
                  <td className={`py-1.5 text-right ${d === null || Math.abs(d) < 0.5 ? "text-slate-400" : d < 0 ? "text-emerald-700" : "text-red-700"}`}>
                    {d === null || mine ? "—" : fmt.signed(d, 0)}
                  </td>
                  <td className="py-1.5 text-right text-slate-700">{fmt.num(s.failures, 1)}</td>
                  <td className="py-1.5 text-right text-slate-700">{fmt.int(s.down_cycles)}</td>
                  <td className="py-1.5 text-right text-slate-700">{fmt.pct(s.active_cycles_pct)}</td>
                  <td className="py-1.5 text-right text-slate-700">{fmt.pct(s.bay_utilization_pct)}</td>
                  <td className="py-1.5 text-right text-slate-700">{fmt.num(s.preventive_jobs + s.corrective_jobs, 1)}</td>
                  <td className="py-1.5 pl-2 text-right">
                    {r.kind === "model" && !mine && (
                      <button type="button" onClick={() => setScenario({ model: r.key })} className="whitespace-nowrap text-[11px] font-medium text-sky-700 hover:text-sky-900">
                        Use
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {simple ? (
        <p className="mt-2 text-[11px] leading-snug text-slate-500">
          Every row uses the same aircraft, workshop and prices; only the way engines are picked changes. The rules without a forecast service engines
          after they break, the oldest first, or at random.
        </p>
      ) : (
      <p className="mt-2 text-[11px] leading-snug text-slate-500">
        Forecasters run your policy ({POLICY_LABELS[scenario.policy]}) with your parameters. Benchmarks use no forecast and run rolling dispatch on shared
        bays with the same number of bays{scenario.policy.startsWith("batch") ? " (under Batch reviews they are a reference from the rolling schedule)" : ""}. All rows share your prices, replay assumptions and paired duration draws. Rankings are exploratory: the replay fleet
        was also used to choose the models (winner's curse).
      </p>
      )}
    </div>
  );
}
