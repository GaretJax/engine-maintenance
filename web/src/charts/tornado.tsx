/**
 * Tornado charts of what changed between two configurations of the same lens:
 * one bar per item, centred on zero, sorted by size, green when the change is
 * an improvement and red when it is not.
 */
import { useMemo } from "react";
import { EChart, type EChartsOption } from "../components/EChart";
import type { CaseResult } from "../sim/run";
import type { Costs } from "../sim/types";
import { STATUS, fmt } from "../theme";

type Summary = CaseResult["summary"];

export interface TornadoItem {
  label: string;
  from: number;
  to: number;
  better: "lower" | "higher" | "none";
  /** Draw this row's label in bold (for example the working scenario's own row). */
  strong?: boolean;
  /** Formats the from/to values (default: one decimal). */
  format?: (v: number) => string;
}

const NEUTRAL_BAR = "#94a3b8";
/** Relative changes are capped so one item starting near zero cannot flatten the rest. */
const CAP = 200;
const EPS = 1e-9;

export function Tornado({
  items,
  mode,
  empty = "No differences.",
  sort = "magnitude",
}: {
  items: TornadoItem[];
  /** "magnitude": largest change first (default). "value": most negative first, as a ranking. */
  sort?: "magnitude" | "value";
  /** "absolute": bars in the items' common unit. "relative": bars in % of the from value. */
  mode: "absolute" | "relative";
  empty?: string;
}) {
  const rows = useMemo(
    () =>
      items
        .filter((it) => Math.abs(it.from) > EPS || Math.abs(it.to) > EPS)
        .map((it) => {
          const d = it.to - it.from;
          const fromZero = Math.abs(it.from) < EPS;
          let v = d;
          if (mode === "relative")
            v = fromZero
              ? Math.sign(d) * CAP
              : Math.max(-CAP, Math.min(CAP, (100 * d) / Math.abs(it.from)));
          const capped =
            mode === "relative" &&
            (fromZero || Math.abs((100 * d) / Math.abs(it.from)) > CAP);
          const good =
            it.better === "none" || Math.abs(d) < EPS
              ? null
              : it.better === "lower"
                ? d < 0
                : d > 0;
          return { ...it, d, v, capped, fromZero, good };
        })
        .sort((a, b) => (sort === "value" ? a.v - b.v : Math.abs(b.v) - Math.abs(a.v))),
    [items, mode, sort],
  );
  const changed = rows.some((r) => Math.abs(r.d) > EPS);

  const option = useMemo<EChartsOption>(() => {
    const max = Math.max(...rows.map((r) => Math.abs(r.v)), EPS);
    const f = (r: (typeof rows)[number], v: number) =>
      r.format ? r.format(v) : fmt.num(v, 1);
    const barText = (r: (typeof rows)[number]) => {
      if (Math.abs(r.d) < EPS) return "=";
      if (mode === "absolute")
        return fmt.signed(r.d, Math.abs(r.d) >= 10 ? 0 : 1);
      if (r.fromZero) return "new";
      const pct = (100 * r.d) / Math.abs(r.from);
      return `${fmt.signed(pct, 0)}%${r.capped ? "+" : ""}`;
    };
    return {
      grid: { left: 8, right: 8, top: 4, bottom: 22, containLabel: true },
      tooltip: {
        trigger: "item",
        formatter: (p: any) => {
          const r = rows[p.dataIndex];
          const pct = r.fromZero
            ? ""
            : ` (${fmt.signed((100 * r.d) / Math.abs(r.from), 0)}%)`;
          return `<b>${r.label}</b><br/>${f(r, r.from)} → <b>${f(r, r.to)}</b><br/>change ${fmt.signed(r.d, 1)}${pct}`;
        },
      },
      xAxis: {
        type: "value",
        // Room for the value labels at the ends of the longest bars.
        min: -max * 1.4,
        max: max * 1.4,
        splitNumber: 4,
        axisLabel: {
          showMinLabel: false,
          showMaxLabel: false,
          fontSize: 10,
          color: "#64748b",
          formatter: (v: number) =>
            mode === "relative"
              ? `${Math.round(v)}%`
              : Math.abs(v) >= 1000
                ? `${(v / 1000).toFixed(1)}k`
                : String(Math.round(v)),
        },
        splitLine: { lineStyle: { color: "#f1f5f9" } },
      },
      yAxis: {
        type: "category",
        inverse: true,
        data: rows.map((_, k) => String(k)),
        axisTick: { show: false },
        axisLine: { show: false },
        axisLabel: {
          formatter: (k: string) => {
            const r = rows[Number(k)];
            return `{${r.strong ? "s" : "l"}|${r.label}}\n{v|${f(r, r.from)} → ${f(r, r.to)}}`;
          },
          rich: {
            l: { fontSize: 11, color: "#0f172a", lineHeight: 14 },
            s: { fontSize: 11, color: "#0f172a", lineHeight: 14, fontWeight: 700 },
            v: { fontSize: 10, color: "#64748b", lineHeight: 13 },
          },
        },
      },
      series: [
        {
          type: "bar",
          barWidth: 12,
          data: rows.map((r) => ({
            value: r.v,
            itemStyle: {
              color:
                r.good === null
                  ? NEUTRAL_BAR
                  : r.good
                    ? STATUS.good
                    : STATUS.critical,
              borderRadius: r.v >= 0 ? [0, 3, 3, 0] : [3, 0, 0, 3],
              opacity: r.capped ? 0.6 : 1,
            },
            label: {
              show: true,
              position: r.v >= 0 ? "right" : "left",
              fontSize: 10,
              color: "#334155",
              formatter: () => barText(r),
            },
          })),
          markLine: {
            silent: true,
            symbol: "none",
            label: { show: false },
            lineStyle: { color: "#64748b", width: 1, type: "solid" },
            data: [{ xAxis: 0 }],
          },
        },
      ],
    } as EChartsOption;
  }, [rows, mode]);

  if (!changed)
    return <p className="py-6 text-center text-sm text-slate-500">{empty}</p>;
  return <EChart option={option} height={30 + rows.length * 34} />;
}

const starts = (s: Summary) => s.maintenance_completed + s.in_service_at_end;
const n0 = (v: number) => fmt.num(v, 0);
const n1 = (v: number) => fmt.num(v, 1);

/** Cost drivers in cost units. Both sides share the lens, so the same prices split maintenance into service and setup. */
export function costItems(
  from: Summary,
  to: Summary,
  costs: Costs,
): TornadoItem[] {
  return [
    {
      label: "Bay service",
      from: from.service_cycles * costs.service,
      to: to.service_cycles * costs.service,
      better: "lower",
      format: n0,
    },
    {
      label: "Job setup",
      from: starts(from) * costs.setup,
      to: starts(to) * costs.setup,
      better: "lower",
      format: n0,
    },
    {
      label: "Downtime",
      from: from.downtime_cost,
      to: to.downtime_cost,
      better: "lower",
      format: n0,
    },
    {
      label: "Failures",
      from: from.failure_cost,
      to: to.failure_cost,
      better: "lower",
      format: n0,
    },
    {
      label: "Idle bays",
      from: from.idle_bay_cost,
      to: to.idle_bay_cost,
      better: "lower",
      format: n0,
    },
  ];
}

/** Operational KPIs, compared in % of the from value. Counts are means over the paired draws. */
export function kpiItems(from: Summary, to: Summary): TornadoItem[] {
  const k = (
    label: string,
    key: keyof Summary,
    better: TornadoItem["better"],
    format = n1,
  ): TornadoItem => ({
    label,
    from: from[key] as number,
    to: to[key] as number,
    better,
    format,
  });
  return [
    k("Failures (mean)", "failures", "lower"),
    k("Down aircraft-cycles", "down_cycles", "lower", n0),
    k("Waiting after failure", "failed_wait_cycles", "lower", n0),
    k("Grounded, waiting", "grounded_wait_cycles", "lower", n0),
    k("Busy bay-cycles", "service_cycles", "none", n0),
    k("Idle regular bay-cycles", "idle_regular_cycles", "lower", n0),
    k("Idle reserved bay-cycles", "idle_reserved_cycles", "none", n0),
    k("Preventive jobs", "preventive_jobs", "none"),
    k("Groundings", "high_risk_triggers", "none"),
    k("Jobs after failure", "corrective_jobs", "lower"),
    k("Failed, waiting at end", "waiting_failed_at_end", "lower"),
  ];
}

/** The two tornados side by side: cost drivers (absolute) and operational KPIs (relative). */
export function ChangeTornados({
  from,
  to,
  costs,
  empty,
}: {
  from: Summary;
  to: Summary;
  costs: Costs;
  empty: string;
}) {
  const cost = useMemo(() => costItems(from, to, costs), [from, to, costs]);
  const kpi = useMemo(() => kpiItems(from, to), [from, to]);
  const total = to.total_cost - from.total_cost;
  return (
    <div className="@container">
      <div className="grid gap-4 [&>*]:min-w-0 @3xl:grid-cols-2">
        <div>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
            <span className="font-medium text-slate-700">
              Cost drivers (cost units, mean per run)
            </span>
            <span
              className={`tabular-nums ${Math.abs(total) < 0.5 ? "text-slate-500" : total < 0 ? "text-emerald-700" : "text-red-700"}`}
            >
              total {fmt.signed(total, 0)}
            </span>
          </div>
          <Tornado items={cost} mode="absolute" empty={empty} />
        </div>
        <div>
          <div className="mb-1 text-xs font-medium text-slate-700">
            Operations (% change)
          </div>
          <Tornado items={kpi} mode="relative" empty={empty} />
        </div>
      </div>
    </div>
  );
}
