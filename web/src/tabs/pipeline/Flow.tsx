/**
 * The pipeline as a flow diagram: five phases (data preparation, modeling,
 * decision, analysis, results) on a numbered spine, stages joined by labelled arrows,
 * and a small live graphic in every stage.
 */
import { Fragment, type ReactNode } from "react";
import { HelpButton } from "../../help/HelpUI";
import { type TabId, tabVisible, useSimple } from "../../state/store";

export type StageId = "raw" | "split" | "features" | "model" | "calibration" | "replay";

export interface FlowStage {
  id: StageId;
  title: string;
  value: ReactNode;
  caption: ReactNode;
  glyph?: ReactNode;
}

interface Phase {
  n: number;
  title: string;
  live: boolean;
  blurb: string;
  /** Blurb in plain words for the simple view. */
  plain: string;
  color: string;
  band: string;
  stages: StageId[];
  explore: [TabId, string][];
  /** Help topic shown next to the phase title. */
  help?: string;
  /** The phase body is the page's results block. */
  body?: boolean;
  /** Label on the connector after a phase without stages. */
  out?: string;
}

const PHASES: Phase[] = [
  {
    n: 1,
    title: "Data preparation",
    live: false,
    blurb: "C-MAPSS run-to-failure histories, split by engine and turned into causal features.",
    plain: "Simulated engine histories, split into engines to learn from and engines to test on.",
    color: "#475569",
    band: "#f8fafc",
    stages: ["raw", "split", "features"],
    explore: [["data", "Data"]],
  },
  {
    n: 2,
    title: "Modeling",
    live: false,
    blurb: "A frozen forecaster predicts remaining life; calibration turns it into a failure probability.",
    plain: "A model predicts how many flights each engine has left, turned into a chance of failing soon.",
    color: "#7c3aed",
    band: "#faf7ff",
    stages: ["model", "calibration"],
    explore: [
      ["models", "Forecast models"],
      ["forecasts", "Forecast explorer"],
    ],
  },
  {
    n: 3,
    title: "Decision",
    live: true,
    blurb: "The validation fleet is replayed cycle by cycle; at each dispatch the rules send engines to bays by forecast risk.",
    plain: "The test engines fly flight by flight; the riskiest ones are sent to the workshop when a bay is free.",
    color: "#0f766e",
    band: "#f3fbf9",
    stages: ["replay"],
    explore: [["studio", "Scenario studio"]],
  },
  {
    n: 4,
    title: "Analysis",
    live: true,
    blurb: "Every cycle is priced: maintenance, downtime, failures and idle bays. Compare and optimize on the Business pages.",
    plain: "Every flight is priced: maintenance, aircraft on the ground, breakdowns and empty bays.",
    color: "#c2410c",
    band: "#fffaf5",
    stages: [],
    explore: [],
    help: "pipeline.cost",
    out: "mean cost and KPIs per run",
  },
  {
    n: 5,
    title: "Results",
    live: true,
    blurb: "The bottom line against a baseline: total cost, fleet availability and failures.",
    plain: "The bottom line: cost, aircraft available and breakdowns, compared with a simpler rule.",
    color: "#be123c",
    band: "#fff6f7",
    stages: [],
    explore: [],
    help: "pipeline.results",
    body: true,
  },
];

const NEXT_STEPS: { tab: TabId; title: string; text: string; plain?: string }[] = [
  { tab: "dashboard", title: "Dashboard", text: "All KPIs vs a baseline", plain: "How your plan compares" },
  { tab: "studio", title: "Scenario studio", text: "Bays and queues over time", plain: "Watch the workshop at work" },
  { tab: "landscape", title: "Parameter landscape", text: "Sweep bays and thresholds" },
  { tab: "optimizer", title: "Optimizer", text: "Best parameters under limits" },
];

export function PipelineFlow({
  stages,
  edges,
  selected,
  onSelect,
  go,
  results,
}: {
  stages: FlowStage[];
  /** Body of the Results phase. */
  results: ReactNode;
  /** What flows out of each stage (label on the arrow after it). */
  edges: Partial<Record<StageId, string>>;
  selected: StageId;
  onSelect: (s: StageId) => void;
  go: (t: TabId) => void;
}) {
  const byId = Object.fromEntries(stages.map((s) => [s.id, s])) as Record<StageId, FlowStage>;
  const simple = useSimple();
  const next = NEXT_STEPS.filter((n) => tabVisible(n.tab, simple));
  return (
    <div className="space-y-0">
      {PHASES.map((ph, pi) => {
        const last = pi === PHASES.length - 1;
        const exit = ph.stages[ph.stages.length - 1];
        return (
          <section key={ph.n} aria-label={`Phase ${ph.n}: ${ph.title}`}>
            <div className="relative grid gap-3 rounded-2xl border border-slate-200 p-3 md:grid-cols-[170px_minmax(0,1fr)] md:p-4" style={{ background: ph.band }}>
              {/* Phase header with the spine. */}
              <div className="relative flex gap-3 md:block">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white" style={{ background: ph.color }}>
                    {ph.n}
                  </span>
                  <h3 className="text-sm font-semibold text-slate-900">{ph.title}</h3>
                  {ph.help && <HelpButton topic={ph.help} />}
                </div>
                <div className="min-w-0 md:mt-2 md:pl-9">
                  <span
                    className={`inline-block rounded px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide ${ph.live ? "bg-emerald-100 text-emerald-800" : "bg-slate-200/70 text-slate-600"}`}
                    title={ph.live ? "Re-simulated in your browser for every change" : "Run once by the CLI and frozen into the export"}
                  >
                    {simple ? (ph.live ? "updates as you edit" : "prepared in advance") : ph.live ? "live in browser" : "offline · frozen"}
                  </span>
                  <p className="mt-1 hidden text-[11.5px] leading-snug text-slate-600 md:block">{simple ? ph.plain : ph.blurb}</p>
                  {ph.explore.length > 0 && (
                    <div className="mt-1.5 hidden flex-col items-start gap-0.5 md:flex">
                      {ph.explore.map(([tab, label]) => (
                        <button key={tab} type="button" onClick={() => go(tab)} className="text-[11.5px] font-medium hover:underline" style={{ color: ph.color }}>
                          {label} →
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Stages joined by arrows, the "go deeper" links, or the page's results block. */}
              {ph.body ? (
                <div className="min-w-0">{results}</div>
              ) : ph.stages.length === 0 ? (
                <div className={`grid min-w-0 grid-cols-2 gap-2 self-center ${next.length > 2 ? "lg:grid-cols-4" : ""}`}>
                  {next.map((n) => (
                    <DeeperLink key={n.tab} n={n} go={go} simple={simple} />
                  ))}
                </div>
              ) : (
                <div className="flex min-w-0 flex-col md:flex-row md:items-stretch">
                  {ph.stages.map((id, i) => (
                    <Fragment key={id}>
                      {i > 0 && <Arrow label={edges[ph.stages[i - 1]]} color={ph.color} />}
                      <StageNode stage={byId[id]} index={`${ph.n}.${i + 1}`} color={ph.color} active={selected === id} onSelect={onSelect} />
                    </Fragment>
                  ))}
                </div>
              )}
            </div>
            {!last && <PhaseConnector label={ph.out ? (simple ? "costs and results" : ph.out) : edges[exit]} from={ph.color} to={PHASES[pi + 1].color} />}
          </section>
        );
      })}
    </div>
  );
}

function DeeperLink({ n, go, simple }: { n: (typeof NEXT_STEPS)[number]; go: (t: TabId) => void; simple: boolean }) {
  return (
    <button
      type="button"
      onClick={() => go(n.tab)}
      className="group flex min-w-0 flex-col justify-center rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left shadow-sm transition hover:border-orange-300 hover:shadow"
    >
      <span className="flex items-center justify-between gap-1 text-[13px] font-semibold text-slate-900">
        {n.title}
        <span aria-hidden className="text-slate-400 transition group-hover:translate-x-0.5 group-hover:text-orange-600">
          →
        </span>
      </span>
      <span className="text-[11px] leading-snug text-slate-500">{(simple && n.plain) || n.text}</span>
    </button>
  );
}

function StageNode({ stage, index, color, active, onSelect }: { stage: FlowStage; index: string; color: string; active: boolean; onSelect: (s: StageId) => void }) {
  return (
    <button
      type="button"
      onClick={() => onSelect(stage.id)}
      aria-pressed={active}
      className={`relative flex min-w-0 flex-1 flex-col rounded-xl border bg-white px-3 pb-2.5 pt-2.5 text-left shadow-sm transition ${
        active ? "shadow-md" : "border-slate-200 hover:border-slate-400"
      }`}
      style={active ? { borderColor: color, boxShadow: `0 0 0 3px ${color}22` } : undefined}
    >
      <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
        <span className="tabular-nums text-slate-400">{index}</span>
        <span className="truncate">{stage.title}</span>
        <HelpButton topic={`pipeline.${stage.id}`} className="ml-auto" />
      </span>
      <span className="mt-1 text-lg font-semibold leading-tight tabular-nums text-slate-900">{stage.value}</span>
      <span className="mt-0.5 text-[11px] leading-snug text-slate-500">{stage.caption}</span>
      {stage.glyph && <span className="mt-2 block">{stage.glyph}</span>}
      {active && (
        <span className="absolute -bottom-px left-1/2 hidden h-1 w-10 -translate-x-1/2 rounded-t md:block" style={{ background: color }} aria-hidden />
      )}
    </button>
  );
}

/** Horizontal arrow on wide screens, vertical on phones; the label names what flows. */
function Arrow({ label, color }: { label?: string; color: string }) {
  return (
    <div className="flex shrink-0 items-center justify-center md:w-[88px] md:flex-col" aria-hidden>
      <div className="flex items-center gap-2 py-1 md:hidden">
        <svg width="12" height="22" viewBox="0 0 12 22">
          <path d="M6 0 V17" stroke={color} strokeWidth="2" />
          <path d="M1 14 L6 21 L11 14" fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
        </svg>
        {label && <span className="text-[10.5px] text-slate-500">{label}</span>}
      </div>
      <div className="hidden w-full flex-col items-center md:flex">
        {label && <span className="mb-0.5 px-1 text-center text-[10px] leading-tight text-slate-500">{label}</span>}
        <svg className="w-full" height="14" viewBox="0 0 88 14" preserveAspectRatio="none">
          <path d="M4 7 H78" stroke={color} strokeWidth="2" />
          <path d="M74 2 L82 7 L74 12" fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
        </svg>
      </div>
    </div>
  );
}

/** Down arrow between phases, on the spine, with what crosses the boundary. */
function PhaseConnector({ label, from, to }: { label?: string; from: string; to: string }) {
  return (
    <div className="flex items-center gap-2 py-1 pl-[26px] md:pl-[30px]" aria-hidden>
      <svg width="12" height="30" viewBox="0 0 12 30">
        <defs>
          <linearGradient id={`g${from.slice(1)}${to.slice(1)}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={from} />
            <stop offset="1" stopColor={to} />
          </linearGradient>
        </defs>
        <path d="M6 0 V25" stroke={`url(#g${from.slice(1)}${to.slice(1)})`} strokeWidth="2" />
        <path d="M1 22 L6 29 L11 22" fill="none" stroke={to} strokeWidth="2" strokeLinejoin="round" />
      </svg>
      {label && <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 shadow-sm">{label}</span>}
    </div>
  );
}

// ── Glyphs: tiny graphics inside the stage nodes ─────────────────────────────

/** A proportional bar with a micro legend. */
export function Segments({ parts, legend = true }: { parts: { label: string; value: number; color: string; text?: string }[]; legend?: boolean }) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  return (
    <span className="block">
      <span className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
        {parts.map((p) =>
          p.value > 0 ? (
            <span key={p.label} title={`${p.label}: ${p.text ?? p.value}`} style={{ width: `${(100 * p.value) / total}%`, background: p.color }} className="h-full border-r border-white last:border-r-0" />
          ) : null,
        )}
      </span>
      {legend && (
        <span className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] leading-tight text-slate-500">
          {parts.map((p) => (
            <span key={p.label} className="inline-flex items-center gap-1 whitespace-nowrap">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: p.color }} />
              {p.label} {p.text ?? ""}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}

/** One square per feature, coloured by group. */
export function FeatureDots({ groups }: { groups: { label: string; n: number; color: string }[] }) {
  return (
    <span className="block">
      <span className="flex flex-wrap gap-[2px]">
        {groups.flatMap((g) => Array.from({ length: g.n }, (_, i) => <span key={`${g.label}${i}`} title={g.label} className="h-[7px] w-[7px] rounded-[1.5px]" style={{ background: g.color }} />))}
      </span>
      <span className="mt-1 flex flex-wrap gap-x-2 text-[10px] leading-tight text-slate-500">
        {groups.map((g) => (
          <span key={g.label} className="inline-flex items-center gap-1 whitespace-nowrap">
            <span className="h-1.5 w-1.5 rounded-sm" style={{ background: g.color }} />
            {g.n} {g.label}
          </span>
        ))}
      </span>
    </span>
  );
}

/** Small vertical bars, one per model, the selected one coloured; lower is better. */
export function MiniBars({ items, height = 30 }: { items: { label: string; value: number; color: string; active: boolean }[]; height?: number }) {
  const max = Math.max(...items.map((i) => i.value), 1e-9);
  const w = 100 / items.length;
  return (
    <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} role="img" aria-label="Validation Brier by model">
      {items.map((it, i) => {
        const h = (it.value / max) * (height - 2);
        return (
          <rect key={it.label} x={i * w + w * 0.18} width={w * 0.64} y={height - h} height={h} rx="1.5" fill={it.active ? it.color : "#cbd5e1"}>
            <title>{`${it.label}: ${it.value.toFixed(4)}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

/** A function sketch on [0, xMax] with optional horizontal reference lines (values in 0..1). */
export function MiniCurve({ f, xMax, refs = [], color, height = 34 }: { f: (x: number) => number; xMax: number; refs?: number[]; color: string; height?: number }) {
  const pts = Array.from({ length: 41 }, (_, i) => {
    const x = (i / 40) * xMax;
    return `${(i / 40) * 100},${(1 - f(x)) * (height - 2) + 1}`;
  }).join(" ");
  return (
    <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} aria-hidden>
      {refs.map((r) => (
        <line key={r} x1="0" x2="100" y1={(1 - r) * (height - 2) + 1} y2={(1 - r) * (height - 2) + 1} stroke="#94a3b8" strokeDasharray="2 2" strokeWidth="0.8" vectorEffect="non-scaling-stroke" />
      ))}
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Area sparkline of a count over cycles. */
export function MiniArea({ values, max, color, height = 30 }: { values: number[]; max: number; color: string; height?: number }) {
  if (!values.length) return null;
  const top = Math.max(max, 1);
  const pts = values.map((v, i) => `${(i / Math.max(values.length - 1, 1)) * 100},${height - (v / top) * (height - 2)}`);
  return (
    <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} aria-hidden>
      <polygon points={`0,${height} ${pts.join(" ")} 100,${height}`} fill={color} fillOpacity="0.22" />
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
