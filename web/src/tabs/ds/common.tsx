/** Shared helpers for the data-science tabs: row types, small stats, loaders, labels. */
import type { ReactNode } from "react";
import { Card, Spinner } from "../../components/ui";
import { HelpButton } from "../../help/HelpUI";
import type { EngineRow } from "../../data/bundle";
import { MODEL_COLORS, MODEL_SHORT, NEUTRAL, SUBSET_COLORS, rulToRisk } from "../../theme";
import { useSimple } from "../../state/store";

export const SUBSETS = ["FD001", "FD002", "FD003", "FD004"] as const;
export const SUBSET_ALL_COLOR = "#334155";
export const subsetColor = (s: string) => SUBSET_COLORS[s] ?? SUBSET_ALL_COLOR;

/** Point-forecast columns in canonical order (age, ridge, ref forest, tuned forest, boosted, neural). */
export const RUL_KEYS = [
  "age_rul",
  "ridge_rul",
  "reference_forest_rul",
  "tuned_forest_rul",
  "boosted_rul",
  "neural_rul",
] as const;
export type RulKey = (typeof RUL_KEYS)[number];
export const RISK_KEYS = RUL_KEYS.map(rulToRisk);

export const modelColor = (key: string) => MODEL_COLORS[key.endsWith("_rul") ? rulToRisk(key) : key] ?? NEUTRAL;
export const modelShort = (key: string) => MODEL_SHORT[key.endsWith("_rul") ? rulToRisk(key) : key] ?? key;

/** Partitions are an entity of their own; keep their colors off the model/subset palettes. */
export const PARTITION_COLORS: Record<string, string> = {
  fit: "#64748b",
  calibration: "#d97706",
  validation: "#0284c7",
};
export const PARTITION_LABEL: Record<string, string> = {
  fit: "Fit",
  calibration: "Calibration",
  validation: "Validation",
};

export const engineName = (e: EngineRow) => `${e.subset} · engine ${e.engine_id}`;

export const logistic = (z: number) => 1 / (1 + Math.exp(-z));

export interface CalibrationCurve {
  center: number;
  scale: number;
  slope: number;
  intercept: number;
}
export interface RiskCalibration {
  horizon: number;
  inspections: number;
  events: number;
  curves: Record<string, CalibrationCurve>;
}
export const calibratedRisk = (c: CalibrationCurve, rul: number) =>
  logistic(c.intercept + (c.slope * (rul - c.center)) / c.scale);

export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return Number.NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
export const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : Number.NaN);

/** Five-number summary for an ECharts boxplot (min, q1, median, q3, max). */
export function boxStats(values: number[]): [number, number, number, number, number] {
  const s = [...values].sort((a, b) => a - b);
  return [s[0], quantile(s, 0.25), quantile(s, 0.5), quantile(s, 0.75), s[s.length - 1]];
}

/** Deterministic jitter so strip plots don't shimmer between renders. */
export function jitter(i: number, width = 0.28) {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x) - 0.5) * width;
}

export function Loading({ label = "Loading table…", height = 200 }: { label?: string; height?: number }) {
  return (
    <div className="flex items-center justify-center" style={{ height }}>
      <Spinner label={label} />
    </div>
  );
}

/** Render children only when every table has loaded; otherwise a spinner card body. */
export function Ready({ when, children, height }: { when: unknown[]; children: () => ReactNode; height?: number }) {
  if (when.some((w) => w === undefined)) return <Loading height={height} />;
  return <>{children()}</>;
}

export function Section({
  id,
  title,
  lead,
  plain,
  children,
  help,
}: {
  id?: string;
  title: string;
  lead?: ReactNode;
  /** Lead in plain words for the simple view (falls back to lead). */
  plain?: ReactNode;
  children: ReactNode;
  /** Help topic id; shows a "?" next to the heading. */
  help?: string;
}) {
  const simple = useSimple();
  if (simple && plain !== undefined) lead = plain;
  return (
    <section id={id} className="space-y-3 pt-2">
      <div className="border-b border-slate-200 pb-1">
        <h2 className="flex items-center gap-1.5 text-base font-semibold text-slate-900">
          {title}
          {help && <HelpButton topic={help} />}
        </h2>
        {lead && <p className="mt-0.5 max-w-4xl text-xs text-slate-600">{lead}</p>}
      </div>
      {children}
    </section>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1">
          <span
            className="inline-block h-0.5 w-4"
            style={{ background: i.dashed ? "transparent" : i.color, borderTop: i.dashed ? `2px dashed ${i.color}` : undefined }}
          />
          {i.label}
        </span>
      ))}
    </div>
  );
}

export { Card };

/** Tooltip helper: a colored dot + label + value line. */
export const dot = (color: string) =>
  `<span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${color};margin-right:5px"></span>`;

export const featureLabel = (f: string) => {
  if (f === "cycle") return "age (cycle)";
  const m = /^sensor_(\d+)_mean(\d+)$/.exec(f);
  if (m) return `s${m[1]} ${m[2]}-cycle mean`;
  const s = /^sensor_(\d+)$/.exec(f);
  if (s) return `s${s[1]} current`;
  return f.replace("_", " ");
};

export const WINDOW_WARNING =
  "Selection warning: trying multiple windows can overfit the CV draws. The best CV error is optimistic; do not use validation to choose or retune the window.";
