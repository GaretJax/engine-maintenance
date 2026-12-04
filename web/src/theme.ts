/** Palette and labels. Colors follow the entity (model, reason, state), never rank. */

export const SERIES = [
  "#257de0", // 1 blue
  "#f47230", // 2 orange
  "#00b894", // 3 aqua
  "#f2a600", // 4 yellow
  "#ee7fac", // 5 magenta
  "#008a17", // 6 green
  "#6a4ce2", // 7 violet
  "#ec4647", // 8 red
];

export const STATUS = {
  good: "#0aac23",
  warning: "#fbb315",
  serious: "#f18a59",
  critical: "#dc3c3d",
};

export const TEXT = { primary: "#191919", secondary: "#666666", muted: "#8a8a8a" };
export const GRID = "#e8e8e8";
export const NEUTRAL = "#c9ced6";

export const SEQUENTIAL = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"];
export const DIVERGING = ["#1757ac", "#519ced", "#b6d5f8", "#efefef", "#f7b6b6", "#ec6a6a", "#b52b2c"];

/** Each forecaster keeps one color everywhere. */
export const MODEL_COLORS: Record<string, string> = {
  age_risk: SERIES[0],
  ridge_risk: SERIES[1],
  reference_forest_risk: SERIES[2],
  tuned_forest_risk: SERIES[3],
  boosted_risk: SERIES[4],
  neural_risk: SERIES[5],
  prevalence_risk: "#8a8a8a",
  no_forecast: "#8a8a8a",
};

export const MODEL_SHORT: Record<string, string> = {
  age_risk: "Age only",
  ridge_risk: "Ridge",
  reference_forest_risk: "Ref. forest",
  tuned_forest_risk: "Tuned forest",
  boosted_risk: "Boosted trees",
  neural_risk: "Neural net",
  prevalence_risk: "Event-rate baseline",
  no_forecast: "No forecast",
};

/** Map `*_rul` forecast columns to their risk keys. */
export const rulToRisk = (rul: string) => rul.replace(/_rul$/, "_risk");

export const JOB_COLORS = {
  preventive: SERIES[0],
  "high-risk": SERIES[6],
  failed: STATUS.critical,
};

export const STATE_LABELS = ["Operating", "Failed (waiting)", "Grounded (waiting)", "In bay", "Returned to service"];
export const STATE_COLORS = ["#cfe8d6", STATUS.critical, STATUS.serious, SERIES[0], "#9aa3ad"];

export const POLICY_LABELS: Record<string, string> = {
  batch_shared: "Batch / shared",
  rolling_shared: "Rolling / shared",
  optimized_shared: "Optimized / shared",
  batch_reserved_failures: "Batch / failures",
  rolling_reserved_failures: "Rolling / failures",
  optimized_reserved_failures: "Optimized / failures",
  batch_reserved_risk: "Batch / high risk",
  rolling_reserved_risk: "Rolling / high risk",
  optimized_reserved_risk: "Optimized / high risk",
  all_oldest: "All oldest (no forecast)",
  run_to_failure: "Run to failure (no forecast)",
  random_slots: "Random slots (no forecast)",
};

export const SUBSET_COLORS: Record<string, string> = {
  FD001: SERIES[0],
  FD002: SERIES[1],
  FD003: SERIES[2],
  FD004: SERIES[6],
};

export const fmt = {
  int: (v: number) => Math.round(v).toLocaleString("en-US"),
  num: (v: number, d = 2) =>
    v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }),
  pct: (v: number, d = 1) => `${v.toFixed(d)}%`,
  prob: (v: number, d = 0) => `${(100 * v).toFixed(d)}%`,
  signed: (v: number, d = 2) =>
    `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`,
};
