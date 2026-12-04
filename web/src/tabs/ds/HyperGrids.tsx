/** Hyperparameter grids (tuned forest, boosted trees, neural width/depth) and neural training-loss traces. */
import { useMemo, useState } from "react";
import { EChart, type EChartsOption } from "../../components/EChart";
import { Card, Caveat, Segmented } from "../../components/ui";
import { useTable } from "../../data/DataContext";
import { HelpButton } from "../../help/HelpUI";
import { DIVERGING, SEQUENTIAL, TEXT, fmt } from "../../theme";
import { Loading, SUBSETS, dot } from "./common";

interface CvMetric {
  subset: string;
  inspections: number;
  mae: number;
  rmse: number;
  bias: number;
  reference_mae: number;
  mae_delta_vs_reference: number;
  rank: number;
}
interface CvFold {
  subset: string;
  fold: number;
  inspections: number;
  mae: number;
  reference_mae: number;
  mae_delta_vs_reference: number;
}
type ForestMetric = CvMetric & { max_depth: number | null; min_samples_leaf: number };
type ForestFold = CvFold & { max_depth: number | null; min_samples_leaf: number };
type BoostMetric = CvMetric & { max_leaf_nodes: number; min_samples_leaf: number };
type BoostFold = CvFold & { max_leaf_nodes: number; min_samples_leaf: number };
type NeuralMetric = CvMetric & { hidden_units: number; second_layer_units: number | null; parameters: number };
type NeuralFold = CvFold & { hidden_units: number; second_layer_units: number | null; parameters: number };
interface LossRow {
  subset: string;
  stage: string;
  fold: number | null;
  hidden_units: number;
  second_layer_units: number | null;
  parameters: number;
  epoch: number;
  training_loss: number;
  epochs_run: number;
  epoch_limit: number;
  at_epoch_cap: boolean;
}

export const CV_WINNER_CAVEAT = "CV selected these winners; use separate validation to check generalization.";
export const DELTA_CAVEAT = "Δ is candidate minus reference MAE (negative favors the candidate).";

type Mode = "delta" | "mae";

interface Cell {
  x: number;
  y: number;
  metric: CvMetric;
  folds: CvFold[];
  isRef: boolean;
  label: string;
}

function GridHeatmap({
  title,
  xName,
  yName,
  xLabels,
  yLabels,
  cells,
  mode,
  deltaRange,
}: {
  title: string;
  xName: string;
  yName: string;
  xLabels: string[];
  yLabels: string[];
  cells: Cell[];
  mode: Mode;
  deltaRange: number;
}) {
  const option = useMemo<EChartsOption>(() => {
    const maes = cells.map((c) => c.metric.mae);
    const value = (c: Cell) => (mode === "delta" ? c.metric.mae_delta_vs_reference : c.metric.mae);
    return {
      title: { text: title, left: "center", top: 0, textStyle: { fontSize: 12 } },
      grid: { left: 62, right: 8, top: 24, bottom: 40 },
      tooltip: {
        formatter: (p: any) => {
          const c = cells[p.data.k];
          const folds = c.folds
            .sort((a, b) => a.fold - b.fold)
            .map((f) => `fold ${f.fold} (${f.inspections} insp.): MAE ${f.mae.toFixed(2)} · Δ ${fmt.signed(f.mae_delta_vs_reference)}`)
            .join("<br/>");
          return `<b>${title} · ${c.label}</b>${c.metric.rank === 1 ? " ★ CV winner" : ""}${c.isRef ? " (reference)" : ""}<br/>
            pooled CV MAE <b>${c.metric.mae.toFixed(2)}</b> over ${c.metric.inspections} inspections<br/>
            Δ vs reference ${fmt.signed(c.metric.mae_delta_vs_reference)} · RMSE ${c.metric.rmse.toFixed(2)} · bias ${fmt.signed(c.metric.bias)} · rank ${c.metric.rank}<br/>
            <span style="color:#666">${folds}</span>`;
        },
      },
      xAxis: { type: "category", data: xLabels, name: xName, nameLocation: "middle", nameGap: 24, splitArea: { show: false } },
      yAxis: { type: "category", data: yLabels, name: yName, nameLocation: "middle", nameGap: 46 },
      visualMap:
        mode === "delta"
          ? { show: false, min: -deltaRange, max: deltaRange, inRange: { color: DIVERGING } }
          : { show: false, min: Math.min(...maes), max: Math.max(...maes), inRange: { color: SEQUENTIAL.slice(0, 6) } },
      series: [
        {
          type: "heatmap",
          data: cells.map((c, k) => ({
            value: [c.x, c.y, value(c)],
            k,
            itemStyle: c.metric.rank === 1 ? { borderColor: "#111827", borderWidth: 2.5 } : { borderColor: "#fff", borderWidth: 1 },
          })),
          label: {
            show: true,
            fontSize: 10,
            color: TEXT.primary,
            formatter: (p: any) => {
              const c = cells[p.data.k];
              const v = mode === "delta" ? fmt.signed(c.metric.mae_delta_vs_reference, 1) : c.metric.mae.toFixed(1);
              return `${c.metric.rank === 1 ? "★ " : ""}${v}${c.isRef ? "\n(ref)" : ""}`;
            },
          },
        },
      ],
    } as EChartsOption;
  }, [title, xName, yName, xLabels, yLabels, cells, mode, deltaRange]);
  return <EChart option={option} height={230} />;
}

const depthLabel = (d: number | null) => (d === null ? "∞" : String(d));

export function TunedForestGrid() {
  const metrics = useTable<ForestMetric>("tuned_forest_cv_metrics");
  const folds = useTable<ForestFold>("tuned_forest_cv_folds");
  const [mode, setMode] = useState<Mode>("delta");
  const depths: (number | null)[] = [6, 12, 18, null];
  const leaves = [1, 3, 8, 24];
  const range = useMemo(() => (metrics ? Math.max(...metrics.map((m) => Math.abs(m.mae_delta_vs_reference))) : 1), [metrics]);
  return (
    <Card
      title="Tuned forest: depth × minimum leaf rows (grouped 3-fold CV MAE)"
      help="models.tuned-forest-grid"
      subtitle="48 trees, fixed fractions; reference forest = depth 12, leaf 8; ∞ = unbounded depth. ★ = CV winner (rank 1) within the subset. Hover a cell for fold-level scores."
      actions={<ModeToggle mode={mode} setMode={setMode} />}
    >
      {!metrics || !folds ? (
        <Loading />
      ) : (
        <>
          <div className="grid gap-2 [&>*]:min-w-0 sm:grid-cols-2 2xl:grid-cols-4">
            {SUBSETS.map((s) => {
              const cells: Cell[] = metrics
                .filter((m) => m.subset === s)
                .map((m) => ({
                  x: leaves.indexOf(m.min_samples_leaf),
                  y: depths.indexOf(m.max_depth),
                  metric: m,
                  folds: folds.filter((f) => f.subset === s && f.max_depth === m.max_depth && f.min_samples_leaf === m.min_samples_leaf),
                  isRef: m.max_depth === 12 && m.min_samples_leaf === 8,
                  label: `depth ${depthLabel(m.max_depth)}, leaf ${m.min_samples_leaf}`,
                }));
              return (
                <GridHeatmap
                  key={s}
                  title={s}
                  xName="min_samples_leaf"
                  yName="max_depth"
                  xLabels={leaves.map(String)}
                  yLabels={depths.map(depthLabel)}
                  cells={cells}
                  mode={mode}
                  deltaRange={range}
                />
              );
            })}
          </div>
          <GridCaveats extra="Leaf sizes count sampled cycle rows, not engines. Exact ties prefer the reference, then shallower depth, then larger leaves. A winner on the edge of the grid is not an estimated optimum." />
        </>
      )}
    </Card>
  );
}

export function BoostedGrid() {
  const metrics = useTable<BoostMetric>("boosted_trees_cv_metrics");
  const folds = useTable<BoostFold>("boosted_trees_cv_folds");
  const [mode, setMode] = useState<Mode>("delta");
  const nodes = [7, 15, 31];
  const leaves = [3, 8, 20];
  const range = useMemo(() => (metrics ? Math.max(...metrics.map((m) => Math.abs(m.mae_delta_vs_reference))) : 1), [metrics]);
  return (
    <Card
      title="Boosted trees: max leaf nodes × minimum leaf rows (CV MAE)"
      help="models.boosted-grid"
      subtitle="Histogram gradient boosting, 100 iterations, learning rate 0.06 (not tuned). Reference = 15 leaves, leaf 20."
      actions={<ModeToggle mode={mode} setMode={setMode} />}
    >
      {!metrics || !folds ? (
        <Loading />
      ) : (
        <>
          <div className="grid gap-2 [&>*]:min-w-0 sm:grid-cols-2 2xl:grid-cols-4">
            {SUBSETS.map((s) => {
              const cells: Cell[] = metrics
                .filter((m) => m.subset === s)
                .map((m) => ({
                  x: leaves.indexOf(m.min_samples_leaf),
                  y: nodes.indexOf(m.max_leaf_nodes),
                  metric: m,
                  folds: folds.filter((f) => f.subset === s && f.max_leaf_nodes === m.max_leaf_nodes && f.min_samples_leaf === m.min_samples_leaf),
                  isRef: m.max_leaf_nodes === 15 && m.min_samples_leaf === 20,
                  label: `${m.max_leaf_nodes} leaves, leaf ${m.min_samples_leaf}`,
                }));
              return (
                <GridHeatmap
                  key={s}
                  title={s}
                  xName="min_samples_leaf"
                  yName="max_leaf_nodes"
                  xLabels={leaves.map(String)}
                  yLabels={nodes.map(String)}
                  cells={cells}
                  mode={mode}
                  deltaRange={range}
                />
              );
            })}
          </div>
          <GridCaveats extra="Tie preference: the reference, then fewer leaves, then larger minimum leaf. The boosted model exposes no feature importances in this snapshot." />
        </>
      )}
    </Card>
  );
}

function ModeToggle({ mode, setMode }: { mode: Mode; setMode: (m: Mode) => void }) {
  return (
    <>
      <Segmented
        size="sm"
        value={mode}
        onChange={setMode}
        options={[
          { value: "delta", label: "Δ vs reference" },
          { value: "mae", label: "CV MAE" },
        ]}
      />
      <HelpButton topic="models.grid-mode" />
    </>
  );
}

function GridCaveats({ extra }: { extra?: string }) {
  return (
    <div className="mt-2 space-y-1.5">
      <Caveat>
        {CV_WINNER_CAVEAT} {DELTA_CAVEAT}
      </Caveat>
      {extra && <p className="text-[11px] text-slate-500">{extra}</p>}
    </div>
  );
}

export const archLabel = (h: number, h2: number | null) => (h2 === null ? `(${h},)` : `(${h}, ${h2})`);
/** Hue encodes depth, lightness encodes size: one-layer blues, two-layer oranges. */
export function archColor(h: number, h2: number | null) {
  const one: Record<number, string> = { 12: "#9dc8f7", 24: "#338ced", 48: "#0e3d7e" };
  const two: Record<number, string> = { 10: "#fbc49b", 20: "#f47230", 38: "#a8410f" };
  return (h2 === null ? one[h] : two[h]) ?? "#888";
}
const ARCH_ORDER = ["(12,)", "(24,)", "(48,)", "(10, 9)", "(20, 10)", "(38, 13)"];

export function NeuralCandidates() {
  const metrics = useTable<NeuralMetric>("neural_net_depth_cv_metrics");
  const folds = useTable<NeuralFold>("neural_net_depth_cv_folds");
  return (
    <Card
      title="Neural net: matched-parameter width/depth candidates"
      help="models.neural-candidates"
      subtitle="Δ CV MAE vs the 24-unit one-layer reference. Pairs are matched on trainable parameters (577/579, 1,153/1,161, 2,305/2,307), so depth is not just a bigger model. ★ = CV winner."
    >
      {!metrics || !folds ? (
        <Loading />
      ) : (
        <>
          <div className="grid gap-2 [&>*]:min-w-0 sm:grid-cols-2 2xl:grid-cols-4">
            {SUBSETS.map((s) => (
              <NeuralBars key={s} subset={s} rows={metrics.filter((m) => m.subset === s)} folds={folds.filter((f) => f.subset === s)} />
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-600">
            {ARCH_ORDER.map((a) => {
              const m = /\((\d+),\s*(\d+)?\)/.exec(a)!;
              return (
                <span key={a} className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: archColor(Number(m[1]), m[2] ? Number(m[2]) : null) }} />
                  {a}
                </span>
              );
            })}
            <span className="text-slate-400">blue = one hidden layer · orange = two hidden layers</span>
          </div>
          <GridCaveats extra="Matched-depth winners are the canonical neural forecast; depth did not win in every subset. The width-only run is retained for comparison, not exposed as a seventh forecaster." />
        </>
      )}
    </Card>
  );
}

function NeuralBars({ subset, rows, folds }: { subset: string; rows: NeuralMetric[]; folds: NeuralFold[] }) {
  const option = useMemo<EChartsOption>(() => {
    const sorted = ARCH_ORDER.map((a) => rows.find((r) => archLabel(r.hidden_units, r.second_layer_units) === a)!).filter(Boolean);
    const labels = sorted.map((r) => `${r.rank === 1 ? "★ " : ""}${archLabel(r.hidden_units, r.second_layer_units)} · ${fmt.int(r.parameters)}p`);
    return {
      title: { text: subset, left: "center", top: 0, textStyle: { fontSize: 12 } },
      grid: { left: 104, right: 14, top: 24, bottom: 36 },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (ps: any) => {
          const r = sorted[ps[0].dataIndex];
          const fs = folds
            .filter((f) => f.hidden_units === r.hidden_units && f.second_layer_units === r.second_layer_units)
            .sort((a, b) => a.fold - b.fold)
            .map((f) => `fold ${f.fold}: MAE ${f.mae.toFixed(2)} · Δ ${fmt.signed(f.mae_delta_vs_reference)}`)
            .join("<br/>");
          return `<b>${subset} · ${archLabel(r.hidden_units, r.second_layer_units)}</b>${r.rank === 1 ? " ★ CV winner" : ""}<br/>${fmt.int(r.parameters)} trainable parameters<br/>CV MAE <b>${r.mae.toFixed(2)}</b> (reference ${r.reference_mae.toFixed(2)}) · Δ ${fmt.signed(r.mae_delta_vs_reference)} · rank ${r.rank}<br/><span style="color:#666">${fs}</span>`;
        },
      },
      xAxis: { type: "value", name: "Δ MAE (cycles)", nameLocation: "middle", nameGap: 18, axisLabel: { fontSize: 9 } },
      yAxis: { type: "category", data: labels, inverse: true, axisLabel: { fontSize: 10 } },
      series: [
        {
          type: "bar",
          barWidth: 12,
          data: sorted.map((r) => ({
            value: r.mae_delta_vs_reference,
            itemStyle: {
              color: archColor(r.hidden_units, r.second_layer_units),
              borderColor: r.rank === 1 ? "#111827" : undefined,
              borderWidth: r.rank === 1 ? 1.5 : 0,
              borderRadius: 3,
            },
          })),
        },
      ],
    } as EChartsOption;
  }, [subset, rows, folds]);
  return <EChart option={option} height={210} />;
}

export function NeuralLoss() {
  const rows = useTable<LossRow>("neural_net_depth_training_loss");
  const [subset, setSubset] = useState<string>("FD001");
  const [fold, setFold] = useState<string>("1");
  const option = useMemo<EChartsOption | null>(() => {
    if (!rows) return null;
    const sel = rows.filter((r) => r.subset === subset && (fold === "refit" ? r.stage === "refit" : r.fold === Number(fold)));
    const groups = new Map<string, LossRow[]>();
    for (const r of sel) {
      const k = archLabel(r.hidden_units, r.second_layer_units);
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    const keys = ARCH_ORDER.filter((k) => groups.has(k));
    return {
      legend: { top: 0, type: "scroll", data: keys },
      grid: { left: 56, right: 44, top: 32, bottom: 40 },
      tooltip: {
        trigger: "axis",
        formatter: (ps: any) =>
          `<b>Epoch ${ps[0].axisValue}</b><br/>` +
          ps
            .map((p: any) => {
              const g = groups.get(p.seriesName)![0];
              return `${dot(p.color)}${p.seriesName} · ${fmt.int(g.parameters)}p: <b>${Number(p.value[1]).toFixed(4)}</b>`;
            })
            .join("<br/>"),
      },
      xAxis: { type: "value", name: "Epoch", nameLocation: "middle", nameGap: 24, min: 1 },
      yAxis: { type: "log", name: "Training loss (standardized target units)", nameLocation: "middle", nameGap: 42 },
      series: keys.map((k) => {
        const g = groups.get(k)!.sort((a, b) => a.epoch - b.epoch);
        const c = archColor(g[0].hidden_units, g[0].second_layer_units);
        return {
          name: k,
          type: "line",
          showSymbol: false,
          lineStyle: { width: 1.6, color: c },
          itemStyle: { color: c },
          data: g.map((r) => [r.epoch, r.training_loss]),
          endLabel: { show: true, fontSize: 9, color: TEXT.secondary, formatter: () => `${g[0].epochs_run}${g[0].at_epoch_cap ? " (cap)" : ""}` },
        };
      }),
    } as EChartsOption;
  }, [rows, subset, fold]);
  return (
    <Card
      title="Neural training loss by epoch"
      help="models.neural-loss"
      subtitle="Adam, up to 500 epochs; stops when training loss fails to improve by 0.0005 for 15 epochs. End labels = epochs run. The final refit trains only the CV winner."
      actions={
        <>
          <Segmented size="sm" value={subset} onChange={setSubset} options={SUBSETS.map((s) => ({ value: s, label: s }))} />
          <Segmented
            size="sm"
            value={fold}
            onChange={setFold}
            options={[
              { value: "1", label: "CV fold 1" },
              { value: "2", label: "fold 2" },
              { value: "3", label: "fold 3" },
              { value: "refit", label: "Final refit" },
            ]}
          />
        </>
      }
    >
      {option ? <EChart option={option} height={300} /> : <Loading height={300} label="Loading 8,925 epoch rows…" />}
      <Caveat tone="info">
        Loss is in standardized target units on the training data: a convergence diagnostic, not a generalization metric. The 500-epoch cap is a
        safeguard (it replaced a 240-epoch cap that clipped some fits); with 500 the committed traces stop by epoch 294.
      </Caveat>
    </Card>
  );
}
