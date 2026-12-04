/** Data story: inventory, engine-level splits, inspection cohort, lifetimes, age baseline, sensor explorer. */
import { useMemo, useState } from "react";
import { EChart, type EChartsOption } from "../components/EChart";
import { Badge, Card, Caveat, DataTable, Kpi, PageHeader, Segmented, Spinner } from "../components/ui";
import { useData, useHistories, useTable } from "../data/DataContext";
import { HelpButton } from "../help/HelpUI";
import { NEUTRAL, SERIES, TEXT, fmt } from "../theme";
import {
  Legend,
  Loading,
  PARTITION_COLORS,
  PARTITION_LABEL,
  SUBSETS,
  Section,
  boxStats,
  dot,
  subsetColor,
} from "./ds/common";
import { EnginePicker, useEnginePick } from "./ds/EnginePicker";
import { useSimple } from "../state/store";

interface InventoryRow {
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
interface DrawRow extends SplitRow {
  inspection_cycle: number;
  in_cohort: boolean;
}
interface AgeRow {
  subset: string;
  cycle: number;
  average_useful_cycles: number;
  age_rul_std: number | null;
  age_rul_n: number;
  age_failure_n: number;
  age_failure_prob: number | null;
  risk_horizon: number;
}

const PARTITIONS = ["fit", "calibration", "validation"];

/** C-MAPSS sensor descriptions (Saxena et al., 2008). */
const SENSOR_NAMES: Record<number, string> = {
  1: "T2 fan inlet temp.",
  2: "T24 LPC outlet temp.",
  3: "T30 HPC outlet temp.",
  4: "T50 LPT outlet temp.",
  5: "P2 fan inlet pressure",
  6: "P15 bypass-duct pressure",
  7: "P30 HPC outlet pressure",
  8: "Nf physical fan speed",
  9: "Nc physical core speed",
  10: "epr engine pressure ratio",
  11: "Ps30 HPC static pressure",
  12: "phi fuel flow / Ps30",
  13: "NRf corrected fan speed",
  14: "NRc corrected core speed",
  15: "BPR bypass ratio",
  16: "farB burner fuel-air ratio",
  17: "htBleed bleed enthalpy",
  18: "Nf_dmd demanded fan speed",
  19: "PCNfR_dmd demanded corr. fan speed",
  20: "W31 HPT coolant bleed",
  21: "W32 LPT coolant bleed",
};
const DEFAULT_SENSORS = [2, 3, 4, 7, 11, 12, 15, 17, 20, 21];

export function DataTab() {
  const inventory = useTable<InventoryRow>("subset_inventory");
  const splits = useTable<SplitRow>("engine_splits");
  const draws = useTable<DrawRow>("inspection_draws");
  const age = useTable<AgeRow>("age_baseline_curve");
  const simple = useSimple();

  return (
    <div className="space-y-5">
      <PageHeader
        title="Data"
        help="data.page"
        lead="NASA C-MAPSS run-to-failure histories: simulated turbofan degradation, split by whole engine into fit, calibration and validation partitions. Everything downstream — models, calibration and the maintenance replay — is built from these partitions."
        plain="The engines behind everything: simulated jet engines from NASA, each run until it failed, with sensor readings at every flight. Some engines teach the models, others are kept apart to test them."
      >
        <Badge>Simulated data · not maintenance records</Badge>
      </PageHeader>

      {simple ? (
        <Caveat tone="info" title="Four groups of engines.">
          FD001–FD004 are four groups that differ in operating conditions and in the kind of wear. The data are simulated; no real airline records are used.
        </Caveat>
      ) : (
      <Caveat tone="info" title="What the subsets mean.">
        FD001–FD004 differ in <b>operating conditions</b> (1 or 6 regimes) and <b>fault modes</b> (HPC only, or HPC + fan). They are not
        aircraft types or complexity levels. The data are simulated by NASA&apos;s C-MAPSS model; no real airline maintenance records are used.
        The 707 official test trajectories are truncated and unlabelled in use — no model selection, calibration, validation, or replay uses them.
      </Caveat>
      )}

      {inventory && splits && draws ? <Overview inventory={inventory} splits={splits} draws={draws} /> : <Loading height={320} />}

      <Section
        title="Lifetimes and inspection ages"
        help="data.inspection-draws"
        lead="Each calibration and validation engine received one seeded, uniform inspection draw in cycles 40–215. Draws at or after failure were dropped (not redrawn), so the replay starts from aircraft that are still operating."
        plain="How long the engines lasted, and the age at which each test engine is picked up for the simulation (somewhere between 40 and 215 flights, while it still works)."
      >
        {splits && draws ? <Lifetimes splits={splits} draws={draws} /> : <Loading height={320} />}
      </Section>

      {!simple && (
      <Section
        title="Age-only baseline"
        help="data.age-baseline"
        lead="The simplest forecaster: the mean remaining life of same-subset fit engines that survived to the same cycle (uncapped). Support shrinks with age; unsupported ages fall back to a zero-RUL forecast in aligned scoring."
      >
        {age ? <AgeBaseline rows={age} /> : <Loading height={320} />}
      </Section>
      )}

      <Section
        title="Engine explorer"
        lead="Sensor histories of the 132 replay (validation) engines. The inspection age is where the replay starts; readings after it arrive one cycle at a time and are never available to a dispatch decision in advance."
        plain="The sensor readings of the 132 test engines, flight by flight. The simulation starts at the marked age and only ever sees readings up to the current flight."
      >
        <EngineExplorer />
      </Section>
    </div>
  );
}

function Overview({ inventory, splits, draws }: { inventory: InventoryRow[]; splits: SplitRow[]; draws: DrawRow[] }) {
  const totals = useMemo(() => {
    const sum = (k: keyof InventoryRow) => inventory.reduce((a, r) => a + Number(r[k]), 0);
    const part = (p: string) => splits.filter((s) => s.partition === p).length;
    const cohort = (p: string) => draws.filter((d) => d.partition === p && d.in_cohort).length;
    return {
      engines: sum("train_engines"),
      cycles: sum("train_cycles"),
      testEngines: sum("test_engines"),
      fit: part("fit"),
      cal: part("calibration"),
      val: part("validation"),
      calCohort: cohort("calibration"),
      valCohort: cohort("validation"),
      drawn: draws.length,
      excluded: draws.filter((d) => !d.in_cohort).length,
    };
  }, [inventory, splits, draws]);

  const sankey = useMemo<EChartsOption>(() => {
    const t = totals;
    const nodes = [
      { name: `Training engines (${t.engines})`, itemStyle: { color: "#334155" } },
      { name: `Fit (${t.fit})`, itemStyle: { color: PARTITION_COLORS.fit } },
      { name: `Calibration (${t.cal})`, itemStyle: { color: PARTITION_COLORS.calibration } },
      { name: `Validation (${t.val})`, itemStyle: { color: PARTITION_COLORS.validation } },
      { name: `Calibration inspections (${t.calCohort})`, itemStyle: { color: PARTITION_COLORS.calibration } },
      { name: `Validation inspections = replay fleet (${t.valCohort})`, itemStyle: { color: PARTITION_COLORS.validation } },
      { name: `Excluded: drawn at/after failure (${t.excluded})`, itemStyle: { color: NEUTRAL } },
    ];
    const n = nodes.map((x) => x.name);
    const calEx = draws.filter((d) => d.partition === "calibration" && !d.in_cohort).length;
    const valEx = draws.filter((d) => d.partition === "validation" && !d.in_cohort).length;
    return {
      tooltip: { trigger: "item", formatter: (p: any) => (p.dataType === "edge" ? `${p.data.source} → ${p.data.target}: <b>${p.data.value}</b> engines` : p.name) },
      series: [
        {
          type: "sankey",
          left: 4,
          right: 150,
          top: 8,
          bottom: 8,
          nodeWidth: 12,
          nodeGap: 14,
          nodeAlign: "left",
          draggable: false,
          label: { fontSize: 11, color: TEXT.primary, overflow: "break", width: 140 },
          lineStyle: { color: "source", opacity: 0.25, curveness: 0.5 },
          emphasis: { focus: "adjacency" },
          data: nodes,
          links: [
            { source: n[0], target: n[1], value: t.fit },
            { source: n[0], target: n[2], value: t.cal },
            { source: n[0], target: n[3], value: t.val },
            { source: n[2], target: n[4], value: t.calCohort },
            { source: n[2], target: n[6], value: calEx },
            { source: n[3], target: n[5], value: t.valCohort },
            { source: n[3], target: n[6], value: valEx },
          ],
        },
      ],
    } as EChartsOption;
  }, [totals, draws]);

  const splitBars = useMemo<EChartsOption>(() => {
    const count = (s: string, p: string) => splits.filter((r) => r.subset === s && r.partition === p).length;
    return {
      legend: { top: 0, type: "scroll" },
      grid: { left: 50, right: 16, top: 30, bottom: 40 },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      xAxis: { type: "value", name: "Engines", nameLocation: "middle", nameGap: 22 },
      yAxis: { type: "category", data: [...SUBSETS], inverse: true },
      series: PARTITIONS.map((p) => ({
        name: PARTITION_LABEL[p],
        type: "bar",
        stack: "e",
        barWidth: 18,
        itemStyle: { color: PARTITION_COLORS[p], borderColor: "#fff", borderWidth: 1 },
        label: { show: true, fontSize: 10, color: "#fff", formatter: (q: any) => (q.value >= 15 ? q.value : "") },
        data: SUBSETS.map((s) => count(s, p)),
      })),
    } as EChartsOption;
  }, [splits]);

  const perSubset = useMemo(
    () =>
      SUBSETS.map((s) => {
        const d = draws.filter((r) => r.subset === s);
        return {
          subset: s,
          cal: d.filter((r) => r.partition === "calibration" && r.in_cohort).length,
          val: d.filter((r) => r.partition === "validation" && r.in_cohort).length,
          excluded: d.filter((r) => !r.in_cohort).length,
        };
      }),
    [draws],
  );

  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi help="data.training-set" label="Training engines" value={fmt.int(totals.engines)} sub="complete run-to-failure" accent="#334155" />
        <Kpi help="data.training-set" label="Training cycles" value={fmt.int(totals.cycles)} sub="observations" />
        <Kpi help="data.training-set" label="Subsets" value={String(inventory.length)} sub="FD001–FD004" />
        <Kpi help="data.fit-engines" label="Fit engines" value={fmt.int(totals.fit)} sub="models + CV only" accent={PARTITION_COLORS.fit} />
        <Kpi
          help="data.calibration-cohort"
          label="Calibration"
          value={`${totals.calCohort}`}
          unit={`/ ${totals.cal}`}
          sub="inspected before failure"
          accent={PARTITION_COLORS.calibration}
        />
        <Kpi
          help="data.validation-cohort"
          label="Validation = replay"
          value={`${totals.valCohort}`}
          unit={`/ ${totals.val}`}
          sub="inspected before failure"
          accent={PARTITION_COLORS.validation}
        />
      </div>

      <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-5">
        <Card
          className="xl:col-span-3"
          title="Engine split and inspection cohort"
          help="data.split-flow"
          subtitle={`Whole engines are split within each subset (seed 15774): ~20% calibration, ~20% validation, rest fit. ${totals.drawn} inspections drawn; ${totals.excluded} fell at or after failure and were excluded.`}
        >
          <EChart option={sankey} height={300} />
        </Card>
        <Card className="xl:col-span-2" title="Engines per subset and partition" help="data.split-bars" subtitle="Splits are by engine, never by cycle, so correlated cycles never cross partitions.">
          <EChart option={splitBars} height={200} />
          <table className="mt-2 w-full text-xs tabular-nums">
            <thead>
              <tr className="text-slate-500">
                <th className="text-left font-medium">Inspections</th>
                {perSubset.map((r) => (
                  <th key={r.subset} className="text-right font-medium">
                    {r.subset}
                  </th>
                ))}
                <th className="text-right font-medium">Total</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ["Calibration", "cal"],
                  ["Validation", "val"],
                  ["Excluded", "excluded"],
                ] as const
              ).map(([label, k]) => (
                <tr key={k} className="border-t border-slate-100">
                  <td>{label}</td>
                  {perSubset.map((r) => (
                    <td key={r.subset} className="text-right">
                      {r[k]}
                    </td>
                  ))}
                  <td className="text-right font-semibold">{perSubset.reduce((a, r) => a + r[k], 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>

      <Card title="Subset inventory" help="data.inventory" subtitle="Official test trajectories are listed for completeness only; they are not used downstream.">
        <DataTable
          rows={inventory}
          columns={[
            { key: "subset", label: "Subset", value: (r) => r.subset, align: "left" },
            { key: "oc", label: "Operating conditions", value: (r) => r.operating_conditions },
            { key: "fm", label: "Fault modes", value: (r) => r.fault_modes },
            { key: "te", label: "Train engines", value: (r) => r.train_engines, format: (v) => fmt.int(Number(v)) },
            { key: "tc", label: "Train cycles", value: (r) => r.train_cycles, format: (v) => fmt.int(Number(v)) },
            {
              key: "ml",
              label: "Mean lifetime",
              value: (r) => r.train_cycles / r.train_engines,
              format: (v) => fmt.num(Number(v), 1),
            },
            { key: "xe", label: "Test engines (unused)", value: (r) => r.test_engines, format: (v) => fmt.int(Number(v)) },
            { key: "xc", label: "Test cycles (unused)", value: (r) => r.test_cycles, format: (v) => fmt.int(Number(v)) },
          ]}
        />
      </Card>
    </>
  );
}

function Lifetimes({ splits, draws }: { splits: SplitRow[]; draws: DrawRow[] }) {
  const box = useMemo<EChartsOption>(() => {
    return {
      legend: { top: 0, type: "scroll" },
      grid: { left: 52, right: 12, top: 30, bottom: 28 },
      tooltip: {
        trigger: "item",
        formatter: (p: any) => {
          const [, mn, q1, md, q3, mx] = p.value as number[];
          const n = splits.filter((s) => s.subset === p.name && s.partition === p.seriesId).length;
          return `<b>${p.name} · ${p.seriesName}</b> (${n} engines)<br/>min ${mn} · q1 ${q1.toFixed(0)} · median ${md.toFixed(0)} · q3 ${q3.toFixed(0)} · max ${mx}`;
        },
      },
      xAxis: { type: "category", data: [...SUBSETS] },
      yAxis: { type: "value", name: "Cycles to failure", nameLocation: "middle", nameGap: 38 },
      series: PARTITIONS.map((p) => ({
        id: p,
        name: PARTITION_LABEL[p],
        type: "boxplot",
        boxWidth: [8, 22],
        itemStyle: { color: `${PARTITION_COLORS[p]}33`, borderColor: PARTITION_COLORS[p], borderWidth: 1.5 },
        data: SUBSETS.map((s) => boxStats(splits.filter((r) => r.subset === s && r.partition === p).map((r) => r.cycles_to_failure))),
      })),
    } as EChartsOption;
  }, [splits]);

  const scatter = useMemo<EChartsOption>(() => {
    const groups = [
      { key: "calibration", label: "Calibration · kept", color: PARTITION_COLORS.calibration, f: (d: DrawRow) => d.partition === "calibration" && d.in_cohort },
      { key: "validation", label: "Validation · kept", color: PARTITION_COLORS.validation, f: (d: DrawRow) => d.partition === "validation" && d.in_cohort },
      { key: "excluded", label: "Excluded (inspection ≥ failure)", color: "#dc3c3d", f: (d: DrawRow) => !d.in_cohort },
    ];
    const max = Math.max(...draws.map((d) => d.cycles_to_failure)) + 10;
    return {
      legend: { top: 0, type: "scroll" },
      grid: { left: 52, right: 16, top: 56, bottom: 40 },
      tooltip: {
        trigger: "item",
        formatter: (p: any) => {
          const d = p.data.row as DrawRow;
          return `<b>${d.subset} #${d.engine_id}</b> · ${d.partition}<br/>inspection at cycle ${d.inspection_cycle}<br/>fails at cycle ${d.cycles_to_failure}${
            d.in_cohort ? `<br/>RUL at inspection: ${d.cycles_to_failure - d.inspection_cycle}` : "<br/><i>excluded — not operating at the draw</i>"
          }`;
        },
      },
      xAxis: { type: "value", name: "Inspection cycle (drawn uniformly in 40–215)", nameLocation: "middle", nameGap: 26, min: 30, max: 225 },
      yAxis: { type: "value", name: "Cycles to failure", nameLocation: "middle", nameGap: 38, min: (v: { min: number }) => Math.floor(v.min / 20) * 20, max },
      series: [
        ...groups.map((g) => ({
          name: g.label,
          type: "scatter",
          symbolSize: g.key === "excluded" ? 9 : 7,
          symbol: g.key === "excluded" ? "diamond" : "circle",
          itemStyle: { color: g.color, opacity: 0.85, borderColor: "#fff", borderWidth: 1 },
          data: draws.filter(g.f).map((d) => ({ value: [d.inspection_cycle, d.cycles_to_failure], row: d })),
        })),
        {
          name: "inspection = failure line",
          type: "line",
          showSymbol: false,
          silent: true,
          lineStyle: { color: "#94a3b8", type: "dashed", width: 1 },
          data: [
            [100, 100],
            [225, 225],
          ],
          tooltip: { show: false },
        },
      ],
    } as EChartsOption;
  }, [draws]);

  const hist = useMemo<EChartsOption>(() => {
    const edges = Array.from({ length: 18 }, (_, k) => 40 + 10 * k);
    const label = (e: number) => `${e}–${Math.min(e + 9, 215)}`;
    const bin = (rows: DrawRow[]) => edges.map((e) => rows.filter((d) => d.inspection_cycle >= e && d.inspection_cycle < e + 10).length);
    const groups = [
      { name: "Calibration · kept", color: PARTITION_COLORS.calibration, rows: draws.filter((d) => d.partition === "calibration" && d.in_cohort) },
      { name: "Validation · kept", color: PARTITION_COLORS.validation, rows: draws.filter((d) => d.partition === "validation" && d.in_cohort) },
      { name: "Excluded", color: "#dc3c3d", rows: draws.filter((d) => !d.in_cohort) },
    ];
    return {
      legend: { top: 0, type: "scroll" },
      grid: { left: 40, right: 12, top: 50, bottom: 48 },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      xAxis: { type: "category", data: edges.map(label), axisLabel: { rotate: 45, fontSize: 9 }, name: "Inspection cycle", nameLocation: "middle", nameGap: 36 },
      yAxis: { type: "value", name: "Draws", minInterval: 1 },
      series: groups.map((g) => ({
        name: g.name,
        type: "bar",
        stack: "h",
        barCategoryGap: "8%",
        itemStyle: { color: g.color, borderColor: "#fff", borderWidth: 1 },
        data: bin(g.rows),
      })),
    } as EChartsOption;
  }, [draws]);

  return (
    <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-3">
      <Card title="Lifetime distribution by subset and partition" help="data.lifetime-box" subtitle="Cycles to failure per engine (box = quartiles, whiskers = min–max). Partitions have similar spreads by construction (random engine split).">
        <EChart option={box} height={300} />
      </Card>
      <Card title="Inspection draw vs. failure" help="data.draw-scatter" subtitle="Points below the dashed line were drawn at or after the engine's failure and were excluded (23 of 284).">
        <EChart option={scatter} height={300} />
      </Card>
      <Card title="Inspection-age histogram" help="data.draw-histogram" subtitle="10-cycle bins. Late draws are more often excluded because short-lived engines have already failed.">
        <EChart option={hist} height={300} />
      </Card>
    </div>
  );
}

function AgeBaseline({ rows }: { rows: AgeRow[] }) {
  const [focus, setFocus] = useState<string>("FD001");
  const bySubset = useMemo(() => {
    const m = new Map<string, AgeRow[]>();
    for (const s of SUBSETS) m.set(s, rows.filter((r) => r.subset === s).sort((a, b) => a.cycle - b.cycle));
    return m;
  }, [rows]);

  const curve = useMemo<EChartsOption>(() => {
    const f = bySubset.get(focus)!;
    const lower = f.map((r) => [r.cycle, Math.max(0, r.average_useful_cycles - (r.age_rul_std ?? 0))]);
    const upper = f.map((r) => [r.cycle, r.average_useful_cycles + (r.age_rul_std ?? 0)]);
    const lookup = new Map(rows.map((r) => [`${r.subset}|${r.cycle}`, r]));
    return {
      legend: { top: 0, type: "scroll", data: [...SUBSETS, "± 1 std"] },
      grid: { left: 52, right: 16, top: 30, bottom: 40 },
      tooltip: {
        trigger: "axis",
        formatter: (ps: any) => {
          const c = Number(ps[0]?.axisValue);
          const lines = SUBSETS.map((s) => {
            const r = lookup.get(`${s}|${c}`);
            if (!r) return `${dot(subsetColor(s))}${s}: <i>no fit engine survives</i>`;
            return `${dot(subsetColor(s))}${s}: <b>${r.average_useful_cycles.toFixed(1)}</b> ± ${r.age_rul_std === null ? "—" : r.age_rul_std.toFixed(1)} (n=${r.age_rul_n})`;
          });
          return `<b>Age ${c}</b> · mean remaining cycles ± std<br/>${lines.join("<br/>")}`;
        },
      },
      xAxis: { type: "value", name: "Engine age (cycle)", nameLocation: "middle", nameGap: 26, min: 0 },
      yAxis: { type: "value", name: "Average useful cycles left", nameLocation: "middle", nameGap: 38, min: 0 },
      series: [
        {
          name: "± 1 std",
          type: "custom",
          silent: true,
          tooltip: { show: false },
          z: 1,
          renderItem: (_: unknown, api: any) => {
            const pts = [...upper.map((p) => api.coord(p)), ...lower.slice().reverse().map((p) => api.coord(p))];
            return { type: "polygon", shape: { points: pts }, style: { fill: subsetColor(focus), opacity: 0.14 } };
          },
          data: [0],
        },
        ...SUBSETS.map((s) => ({
          name: s,
          type: "line",
          showSymbol: false,
          lineStyle: { width: s === focus ? 2.5 : 1.5, color: subsetColor(s), opacity: s === focus ? 1 : 0.6 },
          itemStyle: { color: subsetColor(s) },
          data: bySubset.get(s)!.map((r) => [r.cycle, r.average_useful_cycles]),
        })),
      ],
    } as EChartsOption;
  }, [bySubset, focus, rows]);

  const support = useMemo<EChartsOption>(
    () => ({
      legend: { top: 0, type: "scroll" },
      grid: { left: 46, right: 16, top: 30, bottom: 40 },
      tooltip: { trigger: "axis", valueFormatter: (v: any) => `${v} engines` },
      xAxis: { type: "value", name: "Engine age (cycle)", nameLocation: "middle", nameGap: 26, min: 0 },
      yAxis: { type: "value", name: "Surviving fit engines", nameLocation: "middle", nameGap: 32 },
      series: SUBSETS.map((s) => ({
        name: s,
        type: "line",
        step: "end",
        showSymbol: false,
        lineStyle: { width: 1.5, color: subsetColor(s) },
        itemStyle: { color: subsetColor(s) },
        data: bySubset.get(s)!.map((r) => [r.cycle, r.age_rul_n]),
      })),
    }) as EChartsOption,
    [bySubset],
  );

  return (
    <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-3">
      <Card
        className="xl:col-span-2"
        title="Average useful cycles remaining by age"
        help="data.age-curve"
        subtitle="Band = ±1 standard deviation of remaining life among survivors (variability across engines, not uncertainty of an individual forecast)."
        actions={<Segmented size="sm" value={focus} onChange={setFocus} options={SUBSETS.map((s) => ({ value: s, label: s }))} />}
      >
        <EChart option={curve} height={320} />
      </Card>
      <Card title="Support (survivors)" help="data.age-support" subtitle="Fit engines still running at each age. The curve ends at the last fitted lifetime.">
        <EChart option={support} height={320} />
        <p className="mt-2 text-[11px] text-slate-500">
          The empirical <code>age_failure_prob</code> in this table is <b>not</b> the logistic <code>age_risk</code> used for dispatch; the latter is
          calibrated on the calibration inspections like every other model.
        </p>
      </Card>
    </div>
  );
}

function EngineExplorer() {
  const { bundle } = useData();
  const histories = useHistories();
  const { engine } = useEnginePick();
  const [mode, setMode] = useState<"norm" | "raw">("norm");
  const [sensors, setSensors] = useState<number[]>(DEFAULT_SENSORS);
  const meta = bundle.manifest.arrays.histories;
  const e = bundle.engines[engine];
  const toggle = (s: number) => setSensors((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s].sort((a, b) => a - b)));

  const series = useMemo(() => {
    if (!histories) return null;
    const ncol = meta.columns.length;
    const off = meta.offsets[engine];
    const len = meta.lengths[engine];
    const cycleCol = meta.columns.indexOf("cycle");
    const cycles = Array.from({ length: len }, (_, r) => histories[(off + r) * ncol + cycleCol]);
    const out = new Map<number, number[][]>();
    for (const s of sensors) {
      const name = `sensor_${String(s).padStart(2, "0")}${mode === "norm" ? "_norm" : ""}`;
      const col = meta.columns.indexOf(name);
      out.set(
        s,
        cycles.map((c, r) => [c, histories[(off + r) * ncol + col]]),
      );
    }
    return { cycles, out, len };
  }, [histories, meta, engine, sensors, mode]);

  return (
    <Card
      title={`Sensor history · ${e.subset} engine ${e.engine_id}`}
      help="data.engine-explorer"
      subtitle={
        <>
          Inspection (replay start) at age <b>{e.start_age}</b>; failure at age <b>{e.start_age + e.failure_at}</b>. The shaded span holds future readings
          — not available to dispatch at the inspection time. The 100-cycle replay ends at age {e.start_age + 100}.
        </>
      }
      actions={
        <>
          <Segmented
            size="sm"
            value={mode}
            onChange={setMode}
            options={[
              { value: "norm", label: "Normalized (per regime)" },
              { value: "raw", label: "Raw" },
            ]}
          />
          <HelpButton topic="data.normalization" />
        </>
      }
    >
      <div className="space-y-3">
        <EnginePicker />
        <div className="flex flex-wrap items-center gap-1">
          <HelpButton topic="data.sensors" className="mr-0.5" />
          {Array.from({ length: 21 }, (_, k) => k + 1).map((s) => (
            <button
              key={s}
              type="button"
              title={SENSOR_NAMES[s]}
              onClick={() => toggle(s)}
              className={`rounded border px-1.5 py-0.5 text-[11px] tabular-nums ${
                sensors.includes(s) ? "border-sky-600 bg-sky-50 font-semibold text-sky-800" : "border-slate-200 bg-white text-slate-500 hover:border-slate-400"
              }`}
            >
              s{String(s).padStart(2, "0")}
            </button>
          ))}
          <button type="button" className="ml-1 text-[11px] text-sky-700 underline" onClick={() => setSensors(DEFAULT_SENSORS)}>
            reset
          </button>
        </div>
        {mode === "raw" ? (
          <Caveat tone="neutral">
            Raw readings mix operating regimes: FD002 and FD004 jump between six flight conditions, which hides degradation. Models use readings
            normalized within each (subset, rounded <code>setting_1</code>) regime with fit-only means and scales.
          </Caveat>
        ) : (
          <p className="text-[11px] text-slate-500">
            Normalized = (reading − fit mean) / fit std within the engine&apos;s operating regime. Sensors with constant readings normalize to zero.
          </p>
        )}
        {!series ? (
          <div className="flex h-40 items-center justify-center">
            <Spinner label="Loading sensor histories (≈5 MB)…" />
          </div>
        ) : sensors.length === 0 ? (
          <p className="text-sm text-slate-500">Select at least one sensor.</p>
        ) : (
          <>
          <Legend
            items={[
              { label: mode === "norm" ? "normalized reading" : "raw reading", color: SERIES[0] },
              { label: "inspection = replay start", color: "#0f172a" },
              { label: "failure (hindsight)", color: "#dc3c3d", dashed: true },
              { label: "grey span: future readings, unavailable at inspection", color: "rgba(148,163,184,0.5)" },
            ]}
          />
          <div className="grid gap-3 [&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
            {sensors.map((s) => (
              <SensorPanel
                key={s}
                sensor={s}
                data={series.out.get(s)!}
                start={e.start_age}
                failure={e.start_age + e.failure_at}
                mode={mode}
              />
            ))}
          </div>
          </>
        )}
      </div>
    </Card>
  );
}

function SensorPanel({ sensor, data, start, failure, mode }: { sensor: number; data: number[][]; start: number; failure: number; mode: "norm" | "raw" }) {
  const option = useMemo<EChartsOption>(() => {
    const vals = data.map((d) => d[1]);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const pad = (hi - lo) * 0.08 || 0.5;
    const digits = mode === "raw" && Math.abs(hi) > 100 ? 1 : 3;
    return {
      title: { text: `s${String(sensor).padStart(2, "0")} · ${SENSOR_NAMES[sensor]}`, left: 0, top: 0, textStyle: { fontSize: 11, fontWeight: 600 } },
      grid: { left: 48, right: 8, top: 26, bottom: 22 },
      tooltip: {
        trigger: "axis",
        formatter: (ps: any) => {
          const [c, v] = ps[0].value as number[];
          return `Age ${c}${c > start ? " <i>(future at inspection)</i>" : ""}<br/>${mode === "norm" ? "normalized" : "raw"}: <b>${v.toFixed(digits)}</b>`;
        },
      },
      xAxis: { type: "value", min: 1, max: failure, axisLabel: { fontSize: 9 } },
      yAxis: {
        type: "value",
        min: lo - pad,
        max: hi + pad,
        scale: true,
        axisLabel: { fontSize: 9, showMinLabel: false, showMaxLabel: false, formatter: (v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(+v.toFixed(2))) },
      },
      series: [
        {
          type: "line",
          name: `s${sensor}`,
          showSymbol: false,
          lineStyle: { width: 1.2, color: SERIES[0] },
          itemStyle: { color: SERIES[0] },
          data,
          markArea: {
            silent: true,
            itemStyle: { color: "rgba(148,163,184,0.18)" },
            data: [[{ xAxis: start }, { xAxis: failure }]],
          },
          markLine: {
            silent: true,
            symbol: "none",
            label: { show: false },
            data: [
              { xAxis: start, lineStyle: { color: "#0f172a", type: "solid", width: 1.2 } },
              { xAxis: failure, lineStyle: { color: "#dc3c3d", type: "dashed", width: 1.2 } },
            ],
          },
        },
      ],
    } as EChartsOption;
  }, [sensor, data, start, failure, mode]);
  return (
    <div className="rounded-lg border border-slate-100 p-1">
      <EChart option={option} height={150} />
    </div>
  );
}
