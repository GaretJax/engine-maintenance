/** Small, dependency-free UI primitives used across tabs. */
import { useState, type ReactNode } from "react";
import { HelpButton } from "../help/HelpUI";
import { useSimple } from "../state/store";
import { fmt } from "../theme";

export function Card({
  title,
  subtitle,
  actions,
  children,
  className = "",
  pad = true,
  help,
  plain,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  /** Subtitle in plain words for the simple view (falls back to subtitle). */
  plain?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  pad?: boolean;
  /** Help topic id; shows a "?" next to the title. */
  help?: string;
}) {
  const simple = useSimple();
  if (simple && plain !== undefined) subtitle = plain;
  return (
    <section className={`rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>
      {(title || actions || help) && (
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <div className="min-w-0">
            {title && (
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <span className="min-w-0">{title}</span>
                {help && <HelpButton topic={help} />}
              </h3>
            )}
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={pad ? "p-4" : ""}>{children}</div>
    </section>
  );
}

export function PageHeader({
  title,
  lead,
  plain,
  children,
  help,
}: {
  title: string;
  lead?: ReactNode;
  /** Lead in plain words for the simple view (falls back to lead). */
  plain?: ReactNode;
  children?: ReactNode;
  help?: string;
}) {
  const simple = useSimple();
  if (simple && plain !== undefined) lead = plain;
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-slate-900">
          {title}
          {help && <HelpButton topic={help} />}
        </h1>
        {lead && <p className="mt-1 max-w-3xl text-sm text-slate-600">{lead}</p>}
      </div>
      {children}
    </div>
  );
}

type Tone = "warning" | "info" | "danger" | "neutral";
const toneClass: Record<Tone, string> = {
  warning: "border-amber-300 bg-amber-50 text-amber-900",
  info: "border-sky-200 bg-sky-50 text-sky-900",
  danger: "border-red-300 bg-red-50 text-red-900",
  neutral: "border-slate-200 bg-slate-50 text-slate-700",
};
const toneIcon: Record<Tone, string> = { warning: "⚠", info: "ℹ", danger: "⛔", neutral: "•" };

/** Retained CLI/documentation caveats. Never hide these behind help text only. */
export function Caveat({ tone = "warning", title, children }: { tone?: Tone; title?: string; children: ReactNode }) {
  return (
    <div className={`flex gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed ${toneClass[tone]}`} role="note">
      <span aria-hidden className="mt-px font-bold">
        {toneIcon[tone]}
      </span>
      <div>
        {title && <span className="font-semibold">{title} </span>}
        {children}
      </div>
    </div>
  );
}

export function Badge({ children, color }: { children: ReactNode; color?: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700"
    >
      {color && <span className="h-2 w-2 rounded-full" style={{ background: color }} />}
      {children}
    </span>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = "md",
  block = false,
}: {
  value: T;
  options: { value: T; label: ReactNode; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
  size?: "sm" | "md";
  /** Fill the width on one row; buttons share the spare space and keep their labels on one line. */
  block?: boolean;
}) {
  return (
    <div
      className={`${block ? "flex w-full" : "inline-flex flex-wrap"} rounded-lg border border-slate-200 bg-slate-100 p-0.5`}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          disabled={o.disabled}
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-md ${size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs"} ${block ? "flex-auto whitespace-nowrap px-1.5" : ""} font-medium transition ${
            value === o.value
              ? "bg-white text-slate-900 shadow-sm"
              : "text-slate-600 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
  help,
  group = false,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  help?: string;
  /** Wraps a group of buttons: rendered as a div so clicking the label does not press the first button. */
  group?: boolean;
}) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className="block">
      <span className="mb-1 flex items-baseline justify-between gap-2 text-[11px] font-medium text-slate-600">
        <span className="inline-flex items-center gap-1">
          {label}
          {help && <HelpButton topic={help} />}
        </span>
        {hint && <span className="font-normal text-slate-400">{hint}</span>}
      </span>
      {children}
    </Tag>
  );
}

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  disabled,
  className = "",
}: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      className={`w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-sm tabular-nums focus:border-sky-500 focus:outline-none disabled:bg-slate-100 ${className}`}
      value={draft ?? String(value)}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      onChange={(e) => {
        setDraft(e.target.value);
        const v = Number(e.target.value);
        if (e.target.value !== "" && Number.isFinite(v) && (min === undefined || v >= min) && (max === undefined || v <= max)) {
          onChange(v);
        }
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

export function Slider({
  value,
  onChange,
  min,
  max,
  step = 1,
  format = (v: number) => String(v),
  disabled,
}: {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  format?: (v: number) => string;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="range"
        className="h-1.5 w-full cursor-pointer accent-sky-600 disabled:cursor-not-allowed"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="w-14 shrink-0 text-right text-xs font-semibold tabular-nums text-slate-800">{format(value)}</span>
    </div>
  );
}

export function Select<T extends string>({
  value,
  onChange,
  options,
  className = "",
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; disabled?: boolean }[];
  className?: string;
}) {
  return (
    <select
      className={`rounded-md border border-slate-300 bg-white px-2 py-1 text-sm focus:border-sky-500 focus:outline-none ${className}`}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function Button({
  children,
  onClick,
  variant = "secondary",
  disabled,
  title,
  size = "md",
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  disabled?: boolean;
  title?: string;
  size?: "sm" | "md";
  type?: "button" | "submit";
}) {
  const v = {
    primary: "bg-sky-600 text-white hover:bg-sky-700 border-sky-600",
    secondary: "bg-white text-slate-800 hover:bg-slate-50 border-slate-300",
    ghost: "bg-transparent text-slate-600 hover:bg-slate-100 border-transparent",
    danger: "bg-white text-red-700 hover:bg-red-50 border-red-200",
  }[variant];
  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-md border font-medium shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${
        size === "sm" ? "px-2 py-0.5 text-xs" : "px-3 py-1.5 text-sm"
      } ${v}`}
    >
      {children}
    </button>
  );
}

export function Progress({ done, total, label }: { done: number; total: number; label?: string }) {
  const pct = total ? Math.min(100, (100 * done) / total) : 0;
  return (
    <div className="w-full" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className="mb-1 flex justify-between text-[11px] text-slate-600">
        <span>{label}</span>
        <span className="tabular-nums">
          {fmt.int(done)} / {fmt.int(total)} · {pct.toFixed(0)}%
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-200">
        <div className="h-full rounded-full bg-sky-600 transition-[width] duration-200" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** KPI tile with an optional paired delta against the selected baseline. */
export function Kpi({
  label,
  value,
  unit,
  delta,
  deltaFormat = (d: number) => fmt.signed(d),
  better = "lower",
  sub,
  accent,
  help,
  versus = "baseline",
}: {
  help?: string;
  /** What the delta compares against, shown after it. */
  versus?: string;
  label: string;
  value: string;
  unit?: string;
  delta?: number | null;
  deltaFormat?: (d: number) => string;
  better?: "lower" | "higher" | "none";
  sub?: ReactNode;
  accent?: string;
}) {
  let tone = "text-slate-500";
  let arrow = "";
  if (delta !== undefined && delta !== null && Math.abs(delta) > 1e-9) {
    const good = better === "none" ? null : better === "lower" ? delta < 0 : delta > 0;
    tone = good === null ? "text-slate-600" : good ? "text-emerald-700" : "text-red-700";
    arrow = delta > 0 ? "▲" : "▼";
  }
  return (
    <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      {accent && <span className="absolute inset-y-0 left-0 w-1" style={{ background: accent }} />}
      <div className="flex items-start justify-between gap-1 text-[11px] font-medium uppercase tracking-wide text-slate-500">
        <span>{label}</span>
        {help && <HelpButton topic={help} />}
      </div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className="text-2xl font-semibold tabular-nums text-slate-900">{value}</span>
        {unit && <span className="text-xs text-slate-500">{unit}</span>}
      </div>
      {delta !== undefined && delta !== null && (
        <div className={`mt-0.5 text-xs font-medium tabular-nums ${tone}`}>
          {arrow} {deltaFormat(delta)} <span className="font-normal text-slate-400">vs {versus}</span>
        </div>
      )}
      {sub && <div className="mt-0.5 text-[11px] text-slate-500">{sub}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-sm text-slate-500">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-sky-600" />
      {label}
    </div>
  );
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="text-sm font-semibold tabular-nums text-slate-900">{value}</div>
    </div>
  );
}

/** Simple sortable data table with optional per-column heat shading. */
export interface Column<T> {
  key: string;
  label: ReactNode;
  value: (row: T) => number | string | null;
  format?: (v: number | string | null, row: T) => ReactNode;
  align?: "left" | "right";
  heat?: "lower" | "higher";
}

export function DataTable<T>({
  rows,
  columns,
  maxHeight = 420,
  highlight,
  onRowClick,
  initialSort,
}: {
  rows: T[];
  columns: Column<T>[];
  maxHeight?: number;
  highlight?: (row: T) => boolean;
  onRowClick?: (row: T) => void;
  initialSort?: { key: string; dir: 1 | -1 };
}) {
  const [sort, setSort] = useState(initialSort);
  const sorted = [...rows];
  if (sort) {
    const col = columns.find((c) => c.key === sort.key);
    if (col) {
      sorted.sort((a, b) => {
        const va = col.value(a);
        const vb = col.value(b);
        if (va === vb) return 0;
        if (va === null) return 1;
        if (vb === null) return -1;
        return (va < vb ? -1 : 1) * sort.dir;
      });
    }
  }
  const ranges = new Map<string, [number, number]>();
  for (const c of columns) {
    if (!c.heat) continue;
    const vals = rows.map(c.value).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    if (vals.length) ranges.set(c.key, [Math.min(...vals), Math.max(...vals)]);
  }
  const heatColor = (c: Column<T>, v: number | string | null) => {
    const r = ranges.get(c.key);
    if (!r || typeof v !== "number" || r[1] === r[0]) return undefined;
    let t = (v - r[0]) / (r[1] - r[0]);
    if (c.heat === "higher") t = 1 - t;
    // good (low t) → green tint, bad → red tint
    const alpha = 0.08 + 0.3 * Math.abs(t - 0.5) * 2;
    return t < 0.5 ? `rgba(10,172,35,${alpha * (1 - t * 2)})` : `rgba(220,60,61,${alpha * (t * 2 - 1)})`;
  };
  return (
    <div className="overflow-auto rounded-lg border border-slate-200" style={{ maxHeight }}>
      <table className="w-full border-collapse text-xs">
        <thead className="sticky top-0 z-10 bg-slate-50">
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                onClick={() =>
                  setSort((s) => ({ key: c.key, dir: s?.key === c.key ? ((-s.dir) as 1 | -1) : 1 }))
                }
                className={`cursor-pointer select-none border-b border-slate-200 px-2 py-1.5 font-semibold whitespace-nowrap text-slate-600 hover:text-slate-900 ${
                  c.align === "left" ? "text-left" : "text-right"
                }`}
              >
                {c.label}
                {sort?.key === c.key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row, i) => (
            <tr
              key={i}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={`${highlight?.(row) ? "bg-sky-50 font-semibold" : "odd:bg-white even:bg-slate-50/50"} ${
                onRowClick ? "cursor-pointer hover:bg-sky-50" : ""
              }`}
            >
              {columns.map((c) => {
                const v = c.value(row);
                return (
                  <td
                    key={c.key}
                    className={`border-b border-slate-100 px-2 py-1 tabular-nums whitespace-nowrap ${
                      c.align === "left" ? "text-left" : "text-right"
                    }`}
                    style={{ background: heatColor(c, v) }}
                  >
                    {c.format ? c.format(v, row) : v === null ? "—" : typeof v === "number" ? fmt.num(v) : v}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
