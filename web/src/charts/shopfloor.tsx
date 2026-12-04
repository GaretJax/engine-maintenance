/** Shop-floor visuals: bay Gantt, live bay board, fleet state heatmap, state area, outcomes. */
import { useMemo } from "react";
import type { EngineRow } from "../data/bundle";
import type { Job, RawRun } from "../sim/types";
import { JOB_COLORS, MODEL_SHORT, NEUTRAL, SEQUENTIAL, STATE_COLORS, STATE_LABELS, STATUS } from "../theme";
import { EChart, type EChartsOption } from "../components/EChart";

export const engineLabel = (e: EngineRow) => `${e.subset}·${e.engine_id}`;
const REASON_LABEL: Record<Job["reason"], string> = { preventive: "Preventive", "high-risk": "Grounded (high risk)", failed: "Corrective (failed)" };

export function bayLabel(bay: number, regular: number) {
  return bay < regular ? `Regular ${bay + 1}` : `Reserved ${bay - regular + 1}`;
}

export function BayGantt({
  run,
  engines,
  slots,
  regular,
  cycles,
  tick,
  onTick,
}: {
  run: RawRun;
  engines: EngineRow[];
  slots: number;
  regular: number;
  cycles: number;
  tick: number;
  onTick?: (t: number) => void;
}) {
  const option = useMemo<EChartsOption>(() => {
    const bays = Array.from({ length: slots }, (_, b) => bayLabel(b, regular));
    const reasons = Object.keys(REASON_LABEL) as Job["reason"][];
    const maxEnd = Math.max(cycles, ...run.jobs.map((j) => j.end));
    const failures: [number, number, string][] = [];
    if (run.trace) {
      run.trace.failureTicks.forEach((t, i) => t >= 0 && failures.push([t, slots, engineLabel(engines[i])]));
    }
    return {
      grid: { left: 92, right: 20, top: 34, bottom: 40 },
      legend: { top: 0, data: [...reasons.map((r) => REASON_LABEL[r]), "Failure event"] },
      tooltip: {
        formatter: (p: unknown) => {
          const q = p as { seriesName: string; value: (number | string)[] };
          if (q.seriesName === "Failure event") return `<b>${q.value[2]}</b> failed at cycle ${q.value[0]}`;
          const [bay, start, end, , label] = q.value;
          return `<b>${label}</b> · ${q.seriesName}<br/>${bays[Number(bay)]} · cycles ${start}–${end} (${Number(end) - Number(start)} cycles)${
            Number(end) > cycles ? "<br/><i>finishes after the replay endpoint</i>" : ""
          }`;
        },
      },
      xAxis: { type: "value", min: 0, max: maxEnd, name: "Replay cycle", nameLocation: "middle", nameGap: 26 },
      yAxis: {
        type: "category",
        data: [...bays, "Failures"],
        inverse: true,
        axisLabel: { fontSize: 10, color: (v?: string | number) => (String(v).startsWith("Reserved") ? "#6a4ce2" : "#666") } as object,
        splitLine: { show: true, lineStyle: { color: "#f0f0f0" } },
      },
      dataZoom: [{ type: "inside", xAxisIndex: 0 }, { type: "slider", xAxisIndex: 0, height: 12, bottom: 4, showDetail: false }],
      series: [
        ...reasons.map((reason) => ({
          name: REASON_LABEL[reason],
          type: "custom" as const,
          encode: { x: [1, 2], y: 0 },
          itemStyle: { color: JOB_COLORS[reason] },
          renderItem: (_: unknown, api: any) => {
            const y = api.value(0);
            const start = api.coord([api.value(1), y]);
            const end = api.coord([api.value(2), y]);
            const h = api.size([0, 1])[1] * 0.72;
            return {
              type: "rect",
              shape: { x: start[0] + 0.5, y: start[1] - h / 2, width: Math.max(1, end[0] - start[0] - 1.5), height: h, r: 3 },
              style: { fill: JOB_COLORS[reason], opacity: api.value(3) ? 0.55 : 1 },
            };
          },
          data: run.jobs
            .filter((j) => j.reason === reason)
            .map((j) => [j.bay, j.start, j.end, j.end > cycles ? 1 : 0, engineLabel(engines[j.engine])]),
        })),
        {
          name: "Failure event",
          type: "scatter",
          symbol: "triangle",
          symbolSize: 8,
          itemStyle: { color: STATUS.critical },
          data: failures,
          markLine: {
            silent: true,
            symbol: "none",
            label: { formatter: `t = ${tick}`, fontSize: 10 },
            lineStyle: { color: "#191919", type: "solid", width: 1 },
            data: [...(tick < cycles ? [{ xAxis: tick }] : []), { xAxis: cycles, label: { formatter: "end", position: "insideEndTop" }, lineStyle: { color: "#999", type: "dashed" } }],
          },
        },
      ],
    } as EChartsOption;
  }, [run, engines, slots, regular, cycles, tick]);
  return (
    <EChart
      option={option}
      height={Math.max(220, 34 * (slots + 1) + 80)}
      onClick={(p) => {
        const v = p.value as number[] | undefined;
        if (v && onTick) onTick(Math.min(cycles, Number(v[p.seriesName === "Failure event" ? 0 : 1])));
      }}
    />
  );
}

/** Snapshot of the shop floor at one cycle: bay tiles plus waiting queues. */
export function BayBoard({
  run,
  engines,
  slots,
  regular,
  tick,
  risk,
}: {
  run: RawRun;
  engines: EngineRow[];
  slots: number;
  regular: number;
  tick: number;
  risk?: (tick: number, engine: number) => number;
}) {
  const n = engines.length;
  const occupant = Array.from({ length: slots }, (_, b) => run.jobs.find((j) => j.bay === b && j.start <= tick && tick < j.end));
  const states = run.trace ? run.trace.states.subarray(tick * n, (tick + 1) * n) : new Uint8Array(n);
  const counts = [0, 0, 0, 0, 0];
  states.forEach((s) => counts[s]++);
  const failedQ: number[] = [];
  const groundedQ: number[] = [];
  states.forEach((s, i) => (s === 1 ? failedQ.push(i) : s === 2 ? groundedQ.push(i) : null));
  const topRisk =
    risk &&
    [...Array(n).keys()]
      .filter((i) => states[i] === 0)
      .map((i) => ({ i, p: risk(tick, i) }))
      .sort((a, b) => b.p - a.p)
      .slice(0, 6);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-5 gap-1 text-center">
        {STATE_LABELS.map((label, s) => (
          <div key={label} className="rounded-md border border-slate-200 px-1 py-1">
            <div className="text-lg font-semibold tabular-nums" style={{ color: s === 0 ? "#2f7a43" : STATE_COLORS[s] }}>
              {counts[s]}
            </div>
            <div className="text-[10px] leading-tight text-slate-500">{label}</div>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-1.5">
        {occupant.map((job, b) => {
          const reserved = b >= regular;
          const progress = job ? (tick - job.start) / (job.end - job.start) : 0;
          return (
            <div
              key={b}
              className={`rounded-lg border px-2 py-1.5 text-[11px] ${reserved ? "border-violet-300 bg-violet-50/40" : "border-slate-200 bg-white"}`}
            >
              <div className="flex justify-between text-[10px] text-slate-500">
                <span>{bayLabel(b, regular)}</span>
              </div>
              {job ? (
                <>
                  <div className="mt-0.5 flex items-center gap-1 font-semibold text-slate-900">
                    <span className="h-2 w-2 rounded-sm" style={{ background: JOB_COLORS[job.reason] }} />
                    {engineLabel(engines[job.engine])}
                  </div>
                  <div className="text-[10px] text-slate-500">{REASON_LABEL[job.reason]}</div>
                  <div className="mt-1 h-1 rounded bg-slate-200">
                    <div className="h-1 rounded" style={{ width: `${100 * progress}%`, background: JOB_COLORS[job.reason] }} />
                  </div>
                  <div className="mt-0.5 text-[10px] tabular-nums text-slate-400">
                    {tick - job.start}/{job.end - job.start} cycles
                  </div>
                </>
              ) : (
                <div className="mt-1 text-slate-400 italic">idle</div>
              )}
            </div>
          );
        })}
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Queue title="Failed, waiting for a bay" color={STATE_COLORS[1]} items={failedQ.map((i) => engineLabel(engines[i]))} />
        <Queue title="Grounded, waiting" color={STATE_COLORS[2]} items={groundedQ.map((i) => engineLabel(engines[i]))} />
        <Queue
          title="Highest-risk operating (forecast)"
          color={SEQUENTIAL[4]}
          items={(topRisk || []).map(({ i, p }) => `${engineLabel(engines[i])} ${(100 * p).toFixed(0)}%`)}
          empty={risk ? "—" : "No forecast in this dispatch"}
        />
      </div>
    </div>
  );
}

function Queue({ title, items, color, empty = "empty" }: { title: string; items: string[]; color: string; empty?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 p-2">
      <div className="mb-1 flex items-center gap-1 text-[11px] font-medium text-slate-600">
        <span className="h-2 w-2 rounded-full" style={{ background: color }} />
        {title} <span className="ml-auto tabular-nums text-slate-400">{items.length}</span>
      </div>
      <div className="flex max-h-16 flex-wrap gap-1 overflow-y-auto">
        {items.length ? (
          items.map((x) => (
            <span key={x} className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] tabular-nums text-slate-700">
              {x}
            </span>
          ))
        ) : (
          <span className="text-[10px] text-slate-400">{empty}</span>
        )}
      </div>
    </div>
  );
}

/** Fleet state per engine and cycle; optionally overlay forecast risk on operating cells. */
export function FleetHeatmap({
  run,
  engines,
  cycles,
  mode,
  risk,
  tick,
  modelKey,
}: {
  run: RawRun;
  engines: EngineRow[];
  cycles: number;
  mode: "state" | "risk";
  risk?: (tick: number, engine: number) => number;
  tick: number;
  modelKey?: string;
}) {
  const option = useMemo<EChartsOption>(() => {
    const n = engines.length;
    const order = [...Array(n).keys()].sort((a, b) => engines[a].failure_at - engines[b].failure_at || a - b);
    const states: [number, number, number][] = [];
    const risks: [number, number, number][] = [];
    const st = run.trace!.states;
    for (let row = 0; row < n; row++) {
      const i = order[row];
      for (let t = 0; t <= cycles; t++) {
        const s = st[t * n + i];
        if (mode === "risk" && s === 0 && risk && t < cycles) risks.push([t, row, risk(t, i)]);
        else states.push([t, row, s]);
      }
    }
    return {
      grid: { left: 70, right: 16, top: 40, bottom: 36 },
      tooltip: {
        formatter: (p: unknown) => {
          const q = p as { seriesIndex: number; value: number[] };
          const [t, row, v] = q.value;
          const e = engines[order[row]];
          const head = `<b>${engineLabel(e)}</b> · cycle ${t}<br/>age ${e.start_age + t} · actual failure at replay cycle ${e.failure_at} (hindsight)`;
          return q.seriesIndex === 0 && mode === "risk"
            ? `${head}<br/>Operating · ${MODEL_SHORT[modelKey ?? ""] ?? ""} risk ${(100 * v).toFixed(1)}%`
            : `${head}<br/>${STATE_LABELS[v]}`;
        },
      },
      xAxis: { type: "category", data: [...Array(cycles + 1).keys()], name: "Replay cycle", nameLocation: "middle", nameGap: 22, axisLabel: { interval: 9 } },
      yAxis: {
        type: "category",
        data: order.map((i) => engineLabel(engines[i])),
        axisLabel: { fontSize: 8, interval: 9 },
        name: "Engines (by actual failure time)",
        nameTextStyle: { fontSize: 10 },
      },
      visualMap: [
        ...(mode === "risk"
          ? [
              {
                type: "continuous" as const,
                seriesIndex: 0,
                min: 0,
                max: 1,
                inRange: { color: SEQUENTIAL },
                orient: "horizontal" as const,
                top: 0,
                left: 70,
                itemHeight: 120,
                itemWidth: 10,
                text: ["risk 100%", "0%"],
                textStyle: { fontSize: 10 },
              },
            ]
          : []),
        {
          type: "piecewise" as const,
          seriesIndex: mode === "risk" ? 1 : 0,
          pieces: STATE_LABELS.map((label, s) => ({ value: s, label, color: s === 0 && mode === "risk" ? NEUTRAL : STATE_COLORS[s] })).filter(
            (_, s) => !(mode === "risk" && s === 0),
          ),
          orient: "horizontal" as const,
          top: 0,
          right: 10,
          itemWidth: 10,
          itemHeight: 10,
          textStyle: { fontSize: 10 },
        },
      ],
      series: [
        ...(mode === "risk" ? [{ type: "heatmap" as const, data: risks, progressive: 0 }] : []),
        {
          type: "heatmap" as const,
          data: states,
          progressive: 0,
          markLine: { silent: true, symbol: "none", data: [{ xAxis: tick }], lineStyle: { color: "#191919" }, label: { show: false } },
        },
      ],
    } as EChartsOption;
  }, [run, engines, cycles, mode, risk, tick, modelKey]);
  return <EChart option={option} height={520} />;
}

export function StateArea({ run, n, cycles, tick }: { run: RawRun; n: number; cycles: number; tick: number }) {
  const option = useMemo<EChartsOption>(() => {
    const series = STATE_LABELS.map(() => [] as number[]);
    for (let t = 0; t <= cycles; t++) {
      const c = [0, 0, 0, 0, 0];
      const row = run.trace!.states.subarray(t * n, (t + 1) * n);
      row.forEach((s) => c[s]++);
      c.forEach((v, s) => series[s].push(v));
    }
    const order = [3, 1, 2, 4, 0];
    return {
      grid: { left: 44, right: 16, top: 64, bottom: 36 },
      legend: { top: 0 },
      tooltip: { trigger: "axis" },
      xAxis: { type: "category", data: [...Array(cycles + 1).keys()], boundaryGap: false, name: "Replay cycle", nameLocation: "middle", nameGap: 22 },
      yAxis: { type: "value", max: n },
      series: order.map((s) => ({
        name: STATE_LABELS[s],
        type: "line",
        stack: "fleet",
        symbol: "none",
        lineStyle: { width: 0 },
        areaStyle: { color: s === 0 ? "#cfe8d6" : STATE_COLORS[s], opacity: 0.9 },
        itemStyle: { color: s === 0 ? "#8fc79f" : STATE_COLORS[s] },
        data: series[s],
        ...(s === 3 ? { markLine: { silent: true, symbol: "none", data: [{ xAxis: tick }], lineStyle: { color: "#191919" }, label: { show: false } } } : {}),
      })),
    } as EChartsOption;
  }, [run, n, cycles, tick]);
  return <EChart option={option} height={280} />;
}

export function OutcomeSankey({ run, n, cycles }: { run: RawRun; n: number; cycles: number }) {
  const option = useMemo<EChartsOption>(() => {
    const finalStates = run.trace!.states.subarray(cycles * n, (cycles + 1) * n);
    const jobOf = new Map(run.jobs.map((j) => [j.engine, j]));
    const counts = new Map<string, number>();
    const add = (a: string, b: string) => counts.set(`${a}→${b}`, (counts.get(`${a}→${b}`) ?? 0) + 1);
    for (let i = 0; i < n; i++) {
      const job = jobOf.get(i);
      const failed = run.trace!.failureTicks[i] >= 0;
      const grounded = run.trace!.groundTicks[i] >= 0;
      const fleet = `Fleet (${n})`;
      if (job) {
        const first = job.reason === "preventive" ? "Preventive start" : job.reason === "high-risk" ? "Grounded" : "Failed";
        add(fleet, first);
        const done = job.end <= cycles ? "Returned to service" : "In bay at end";
        add(first, done);
      } else if (failed) {
        add(fleet, "Failed");
        add("Failed", "Waiting at end");
      } else if (grounded) {
        add(fleet, "Grounded");
        add("Grounded", "Waiting at end");
      } else {
        add(fleet, finalStates[i] === 0 ? "Operating at end" : "Other");
      }
    }
    const nodeColor: Record<string, string> = {
      "Preventive start": JOB_COLORS.preventive,
      Grounded: STATE_COLORS[2],
      Failed: STATE_COLORS[1],
      "Returned to service": STATE_COLORS[4],
      "In bay at end": STATE_COLORS[3],
      "Waiting at end": STATUS.critical,
      "Operating at end": "#8fc79f",
    };
    const names = new Set<string>();
    const links = [...counts].map(([k, v]) => {
      const [source, target] = k.split("→");
      names.add(source);
      names.add(target);
      return { source, target, value: v };
    });
    return {
      tooltip: { trigger: "item" },
      series: [
        {
          type: "sankey",
          left: 8,
          right: 170,
          top: 10,
          bottom: 10,
          nodeGap: 10,
          emphasis: { focus: "adjacency" },
          label: { fontSize: 11, formatter: (p: { name: string; value: number }) => `${p.name}  ${p.value}` } as object,
          lineStyle: { color: "gradient", opacity: 0.35 },
          data: [...names].map((name) => ({ name, itemStyle: { color: nodeColor[name] ?? "#5b6b7f" } })),
          links,
        },
      ],
    } as EChartsOption;
  }, [run, n, cycles]);
  return <EChart option={option} height={280} />;
}
