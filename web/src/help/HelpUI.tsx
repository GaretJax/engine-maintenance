/** The "?" button and the right-side help drawer. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { tabVisible, useStore } from "../state/store";
import { HELP } from "./index";
import { REFERENCES, type Reference } from "./references";
import { useHelp } from "./store";
import type { HelpTopic } from "./types";

/**
 * Small muted "?" disc that opens a help topic. Rendered as a span with
 * role="button" so it can sit inside other buttons and labels (stage cards,
 * form fields) without nesting interactive elements.
 */
export function HelpButton({ topic, className = "" }: { topic: string; className?: string }) {
  const open = useHelp((s) => s.open);
  const active = useHelp((s) => s.topic === topic);
  const t = HELP[topic];
  const label = `Help: ${t?.title ?? topic}`;
  const fire = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    open(topic);
  };
  return (
    <span
      role="button"
      tabIndex={0}
      aria-label={label}
      title={label}
      data-help={topic}
      onClick={fire}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && fire(e)}
      className={`inline-flex h-4 w-4 shrink-0 cursor-pointer select-none items-center justify-center rounded-full align-middle text-[10px] font-bold leading-none transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
        active ? "bg-sky-600 text-white" : "bg-slate-200 text-slate-500 hover:bg-slate-300 hover:text-slate-700"
      } ${className}`}
    >
      ?
    </span>
  );
}

/** Inline markup: **bold**, *italic*, `code`, [[topic.id|label]]. Text is never parsed as HTML. */
function Rich({ text }: { text: string }) {
  const open = useHelp((s) => s.open);
  const parts: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`(.+?)`|\[\[([\w.-]+)(?:\|(.+?))?\]\]|\*([^*\s][^*]*?)\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1]) parts.push(<strong key={k++} className="font-semibold text-slate-900">{m[1]}</strong>);
    else if (m[2]) parts.push(<code key={k++} className="rounded bg-slate-100 px-1 py-px font-mono text-[11.5px] text-slate-800">{m[2]}</code>);
    else if (m[5]) parts.push(<em key={k++}>{m[5]}</em>);
    else {
      const id = m[3];
      const label = m[4] ?? HELP[id]?.title ?? (id === "reading" ? "Reading list" : id);
      parts.push(
        <button key={k++} type="button" className="font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900" onClick={() => open(id)}>
          {label}
        </button>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

function Section({ title, items, tone }: { title: string; items?: string[]; tone?: "caveat" }) {
  if (!items?.length) return null;
  const body =
    items.length === 1 ? (
      <p>
        <Rich text={items[0]} />
      </p>
    ) : (
      <ul className="list-disc space-y-1.5 pl-4 marker:text-slate-400">
        {items.map((t, i) => (
          <li key={i}>
            <Rich text={t} />
          </li>
        ))}
      </ul>
    );
  if (tone === "caveat")
    return (
      <section className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-amber-950">
        <h3 className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-800">
          <span aria-hidden>⚠</span> {title}
        </h3>
        {body}
      </section>
    );
  return (
    <section>
      <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{title}</h3>
      {body}
    </section>
  );
}

function TopicView({ id, topic }: { id: string; topic: HelpTopic }) {
  const open = useHelp((s) => s.open);
  const setTab = useStore((s) => s.setTab);
  const tab = useStore((s) => s.tab);
  const simple = useStore((s) => s.simple);
  const tabLink = topic.tab && topic.tab !== tab && tabVisible(topic.tab, simple) ? topic.tab : null;
  return (
    <div className="space-y-4 text-[13px] leading-relaxed text-slate-700">
      <p className="text-sm text-slate-800">
        <Rich text={topic.summary} />
      </p>
      <Section title="Data source" items={topic.source} />
      <Section title="Method" items={topic.method} />
      <Section title="How to read it" items={topic.read} />
      <Section title="Caveats" items={topic.caveats} tone="caveat" />
      <Reading ids={topic.reading} />
      {(topic.related?.length || tabLink) && (
        <section>
          <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">See also</h3>
          <div className="flex flex-wrap gap-1.5">
            {topic.related
              ?.filter((r) => HELP[r] && r !== id)
              .map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => open(r)}
                  className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs text-slate-700 hover:border-sky-400 hover:text-sky-800"
                >
                  {HELP[r].title}
                </button>
              ))}
            {tabLink && (
              <button
                type="button"
                onClick={() => setTab(tabLink)}
                className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-800 hover:bg-sky-100"
              >
                Open the {TAB_NAMES[tabLink]} tab →
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

const KIND_LABEL: Record<Reference["kind"], string> = { paper: "Paper", book: "Book", docs: "Docs", data: "Data", article: "Article" };

function citation(r: Reference) {
  return [r.authors, r.year, r.venue].filter(Boolean).join(" · ");
}

/** External links. Opens in a new tab; the app itself sends nothing to these sites. */
export function ReferenceItem({ r }: { r: Reference }) {
  return (
    <li className="py-2 first:pt-0 last:pb-0">
      <a href={r.url} target="_blank" rel="noopener noreferrer" className="group block">
        <span className="mr-1.5 inline-block rounded bg-slate-100 px-1 py-px align-[1px] text-[10px] font-semibold uppercase tracking-wide text-slate-500">
          {KIND_LABEL[r.kind]}
        </span>
        <span className="font-medium text-sky-800 underline decoration-sky-200 underline-offset-2 group-hover:text-sky-950 group-hover:decoration-sky-500">{r.title}</span>
        <span aria-hidden className="ml-1 text-slate-400">↗</span>
      </a>
      {citation(r) && <div className="mt-0.5 text-xs text-slate-500">{citation(r)}</div>}
      {r.note && <div className="mt-0.5 text-xs text-slate-600">{r.note}</div>}
    </li>
  );
}

function Reading({ ids }: { ids?: string[] }) {
  const refs = (ids ?? []).map((id) => REFERENCES[id]).filter(Boolean);
  if (!refs.length) return null;
  return (
    <section>
      <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Further reading</h3>
      <ul className="divide-y divide-slate-200">
        {refs.map((r) => (
          <ReferenceItem key={r.url} r={r} />
        ))}
      </ul>
    </section>
  );
}

const READING_GROUPS: [string, string[]][] = [
  ["Project context", ["gao2026", "aflcmc-cbm", "mitici2023"]],
  ["Data set and prognostics", ["saxena2008", "nasa-pcoe", "arias2021", "ramasso2014", "heimes2008", "lei2018", "dejonge2020"]],
  ["Forecast models", ["breiman2001", "friedman2001", "hoerl1970", "kingma2014", "esl", "sklearn-linear", "sklearn-ensemble", "sklearn-mlp"]],
  ["Validation and overfitting", ["sklearn-cv", "cawley2010", "smith2006", "strobl2007", "sklearn-permutation"]],
  ["Probabilities and calibration", ["niculescu2005", "sklearn-calibration", "brier1950", "brier-wiki", "wilson1927", "wilson-wiki"]],
  ["Simulation and optimization", ["variance-reduction", "littles-law", "pareto", "huangfu2018", "highs", "scipy-milp", "oneill2014", "numpy-pcg64"]],
];

/** The whole catalogue, grouped; shown as the "Reading list" topic. */
function ReadingList() {
  return (
    <div className="space-y-5 text-[13px] leading-relaxed text-slate-700">
      <p className="text-sm text-slate-800">Papers, books, documentation and data behind the methods in this app. Links open in a new tab.</p>
      {READING_GROUPS.map(([g, ids]) => (
        <section key={g}>
          <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{g}</h3>
          <ul className="divide-y divide-slate-200">
            {ids.map((id) => REFERENCES[id] && <ReferenceItem key={id} r={REFERENCES[id]} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

const TAB_NAMES: Record<string, string> = {
  pipeline: "Pipeline overview",
  project: "Project & data set",
  dashboard: "Dashboard",
  studio: "Scenario studio",
  landscape: "Parameter landscape",
  optimizer: "Optimizer",
  library: "My scenarios",
  data: "Data",
  models: "Forecast models",
  forecasts: "Forecast explorer",
  snapshot: "CLI snapshot",
  caveats: "Caveats & method",
};

function IndexView() {
  const open = useHelp((s) => s.open);
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const map = new Map<string, [string, HelpTopic][]>();
    for (const [id, t] of Object.entries(HELP)) {
      if (needle && !`${t.title} ${t.summary} ${t.area}`.toLowerCase().includes(needle)) continue;
      map.set(t.area, [...(map.get(t.area) ?? []), [id, t]]);
    }
    return [...map.entries()];
  }, [q]);
  return (
    <div className="space-y-4">
      <input
        id="help-search"
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search help topics"
        className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm focus:border-sky-500 focus:outline-none"
      />
      {!q && (
        <button type="button" onClick={() => open("reading")} className="flex w-full items-center justify-between rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-left text-sm font-medium text-sky-900 hover:bg-sky-100">
          <span>Reading list: papers, docs and data</span>
          <span aria-hidden>→</span>
        </button>
      )}
      {groups.length === 0 && <p className="text-sm text-slate-500">No topic matches “{q}”.</p>}
      {groups.map(([area, items]) => (
        <section key={area}>
          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{area}</h3>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
            {items.map(([id, t]) => (
              <li key={id}>
                <button type="button" onClick={() => open(id)} className="block w-full px-3 py-1.5 text-left text-sm text-slate-800 hover:bg-slate-50">
                  {t.title}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Right-side drawer. Non-modal on wide screens so the page stays usable; modal overlay on phones. */
export function HelpDrawer() {
  const { topic, history, back, close, open } = useHelp();
  const heading = useRef<HTMLHeadingElement>(null);
  const isOpen = topic !== null;
  const t = topic && topic !== "index" && topic !== "reading" ? HELP[topic] : undefined;

  useEffect(() => {
    if (!isOpen) return;
    heading.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, topic, close]);

  return (
    <>
      {isOpen && <div className="fixed inset-0 z-40 bg-black/25 md:hidden" onClick={close} aria-hidden />}
      <aside
        role="complementary"
        aria-label="Help"
        aria-hidden={!isOpen}
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-[420px] flex-col border-l border-slate-200 bg-slate-50 shadow-2xl transition-transform duration-200 ${
          isOpen ? "translate-x-0" : "pointer-events-none translate-x-full"
        }`}
      >
        <header className="flex items-start gap-2 border-b border-slate-200 bg-white px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div className="min-w-0 flex-1">
            <div className="mb-0.5 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-slate-400">
              {history.length > 0 && (
                <button type="button" onClick={back} className="rounded px-1 text-slate-500 normal-case tracking-normal hover:bg-slate-100 hover:text-slate-800">
                  ← Back
                </button>
              )}
              <span>{t ? t.area : topic === "reading" ? "References" : "Help"}</span>
            </div>
            <h2 ref={heading} tabIndex={-1} className="text-base font-semibold leading-snug text-slate-900 focus:outline-none">
              {topic === "index" ? "All help topics" : topic === "reading" ? "Reading list" : (t?.title ?? "Help")}
            </h2>
          </div>
          {topic !== "index" && (
            <button type="button" onClick={() => open("index")} className="mt-0.5 rounded-md px-2 py-1 text-xs text-slate-600 hover:bg-slate-100" title="All help topics">
              All topics
            </button>
          )}
          <button type="button" onClick={close} aria-label="Close help" className="rounded-md px-2 py-0.5 text-lg leading-none text-slate-500 hover:bg-slate-100 hover:text-slate-900">
            ×
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {topic === "index" ? (
            <IndexView />
          ) : topic === "reading" ? (
            <ReadingList />
          ) : t ? (
            <TopicView id={topic!} topic={t} />
          ) : isOpen ? (
            <p className="text-sm text-slate-500">No help is written for “{topic}” yet.</p>
          ) : null}
        </div>
      </aside>
    </>
  );
}

/** Title text followed by its help button, for headings that are not Cards. */
export function Titled({ children, help }: { children: ReactNode; help?: string }) {
  if (!help) return <>{children}</>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span>{children}</span>
      <HelpButton topic={help} />
    </span>
  );
}

