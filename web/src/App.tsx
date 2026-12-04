import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { defaultScenario } from "./analysis/scenario";
import { Sidebar } from "./components/Sidebar";
import { HelpDrawer } from "./help/HelpUI";
import { useHelp } from "./help/store";
import { Spinner } from "./components/ui";
import { DataProvider, useData } from "./data/DataContext";
import { type TabId, tabVisible, useStore } from "./state/store";
import { CaveatsTab } from "./tabs/CaveatsTab";
import { DashboardTab } from "./tabs/DashboardTab";
import { DataTab } from "./tabs/DataTab";
import { ForecastsTab } from "./tabs/ForecastsTab";
import { LandscapeTab } from "./tabs/LandscapeTab";
import { LibraryTab } from "./tabs/LibraryTab";
import { ModelsTab } from "./tabs/ModelsTab";
import { OptimizerTab } from "./tabs/OptimizerTab";
import { PipelineTab } from "./tabs/PipelineTab";
import { ProjectTab } from "./tabs/ProjectTab";
import { SnapshotTab } from "./tabs/SnapshotTab";
import { StudioTab } from "./tabs/StudioTab";

interface TabDef {
  id: TabId;
  label: string;
  icon: string;
  sidebar: boolean;
  render: () => ReactNode;
}

/** The index: the project and data set (the landing page), then how forecasts become decisions and costs. Sits above both sections. */
const HOME: TabDef[] = [
  { id: "project", label: "Project & data set", icon: "◇", sidebar: false, render: () => <ProjectTab /> },
  { id: "pipeline", label: "Pipeline overview", icon: "◎", sidebar: false, render: () => <PipelineTab /> },
];
const BUSINESS: TabDef[] = [
  { id: "dashboard", label: "Dashboard", icon: "▣", sidebar: true, render: () => <DashboardTab /> },
  { id: "studio", label: "Scenario studio", icon: "▦", sidebar: true, render: () => <StudioTab /> },
  { id: "landscape", label: "Parameter landscape", icon: "▤", sidebar: true, render: () => <LandscapeTab /> },
  { id: "optimizer", label: "Optimizer", icon: "◆", sidebar: true, render: () => <OptimizerTab /> },
  { id: "library", label: "My scenarios", icon: "☰", sidebar: false, render: () => <LibraryTab /> },
];
const SCIENCE: TabDef[] = [
  { id: "data", label: "Data", icon: "⋯", sidebar: false, render: () => <DataTab /> },
  { id: "models", label: "Forecast models", icon: "∿", sidebar: false, render: () => <ModelsTab /> },
  { id: "forecasts", label: "Forecast explorer", icon: "⌁", sidebar: false, render: () => <ForecastsTab /> },
  { id: "snapshot", label: "CLI snapshot", icon: "⊞", sidebar: false, render: () => <SnapshotTab /> },
  { id: "caveats", label: "Caveats & method", icon: "!", sidebar: false, render: () => <CaveatsTab /> },
];
const ALL = [...HOME, ...BUSINESS, ...SCIENCE];

const SIDE_KEY = "engine-maintenance-sidebar-width";
const SIDE_DEFAULT = 320;
const SIDE_MIN = 260;
const SIDE_MAX = 560;
const clampSide = (w: number) => Math.round(Math.min(SIDE_MAX, Math.max(SIDE_MIN, w)));

/** Width of the scenario panel, remembered in this browser (a convenience only). */
function useSideWidth() {
  const [width, setWidth] = useState(() => {
    try {
      const v = Number(localStorage.getItem(SIDE_KEY));
      return v ? clampSide(v) : SIDE_DEFAULT;
    } catch {
      return SIDE_DEFAULT;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(SIDE_KEY, String(width));
    } catch {
      /* storage unavailable */
    }
  }, [width]);
  return [width, (w: number) => setWidth(clampSide(w))] as const;
}

/** Drag handle on the scenario panel's right edge (wide screens); arrows nudge it, double-click resets. */
function ResizeHandle({ width, setWidth }: { width: number; setWidth: (w: number) => void }) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    start.current = { x: e.clientX, w: width };
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    if (start.current) setWidth(start.current.w + e.clientX - start.current.x);
  };
  const onUp = () => {
    start.current = null;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") setWidth(width - 16);
    else if (e.key === "ArrowRight") setWidth(width + 16);
    else return;
    e.preventDefault();
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the scenario panel"
      aria-valuemin={SIDE_MIN}
      aria-valuemax={SIDE_MAX}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onDoubleClick={() => setWidth(SIDE_DEFAULT)}
      onKeyDown={onKey}
      className="group absolute inset-y-0 -right-1.5 z-10 hidden w-3 cursor-col-resize touch-none outline-none xl:block"
    >
      <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:w-0.5 group-hover:bg-sky-400 group-focus-visible:w-0.5 group-focus-visible:bg-sky-500" />
    </div>
  );
}

function Shell() {
  const { bundle } = useData();
  const { ready, init, tab, setTab, simple, setSimple } = useStore();
  const [navOpen, setNavOpen] = useState(false);
  const [sideOpen, setSideOpen] = useState(false);
  const [sideWidth, setSideWidth] = useSideWidth();
  const helpOpen = useHelp((s) => s.topic !== null);
  const openHelp = useHelp((s) => s.open);

  useEffect(() => {
    if (!ready) init(defaultScenario(bundle));
    const fromHash = location.hash.slice(1) as TabId;
    if (ALL.some((t) => t.id === fromHash)) setTab(fromHash);
  }, [bundle, init, ready, setTab]);

  // A hidden page (simple view, or an old link) falls back to the Dashboard.
  useEffect(() => {
    if (ready && !tabVisible(tab, simple)) setTab("dashboard");
  }, [ready, tab, simple, setTab]);

  if (!ready) return <Loading />;
  const visibleTab = tabVisible(tab, simple) ? tab : "dashboard";
  const current = ALL.find((t) => t.id === visibleTab) ?? ALL[0];

  const navGroup = (title: string, items: TabDef[]) => (
    <div className="mb-4">
      {title && <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{title}</div>}
      {items.filter((t) => tabVisible(t.id, simple)).map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => {
            setTab(t.id);
            setNavOpen(false);
          }}
          className={`flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm ${
            visibleTab === t.id ? "bg-slate-800 font-medium text-white" : "text-slate-300 hover:bg-slate-800/60 hover:text-white"
          }`}
        >
          <span className="w-4 text-center opacity-70">{t.icon}</span>
          {t.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="flex h-screen overflow-hidden">
      <nav
        className={`fixed inset-y-0 left-0 z-40 w-56 shrink-0 bg-slate-900 p-3 transition-transform lg:static lg:translate-x-0 ${
          navOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="mb-4 px-3 pt-1">
          <div className="text-sm font-semibold text-white">Engine Maintenance</div>
          <div className="text-[11px] text-slate-400">Forecast → decision → cost</div>
        </div>
        <div className="mb-4 px-3">
          <div role="radiogroup" aria-label="View" className="flex rounded-md bg-slate-800 p-0.5 text-[12px]">
            {([
              [true, "Simple", "Fewer settings and charts, plain wording"],
              [false, "Full", "Every setting, chart and page"],
            ] as const).map(([v, label, title]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={simple === v}
                title={title}
                onClick={() => setSimple(v)}
                className={`flex-1 rounded px-2 py-1 font-medium transition ${simple === v ? "bg-white text-slate-900" : "text-slate-300 hover:text-white"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mt-1 text-[10px] leading-snug text-slate-500">
            {simple ? "Simple view: advanced settings and pages are hidden." : "Full view: every setting and page."}
          </div>
        </div>
        {navGroup("", HOME)}
        {navGroup("Data science", SCIENCE)}
        {navGroup("Business", BUSINESS)}
        <button
          type="button"
          onClick={() => {
            openHelp("index");
            setNavOpen(false);
          }}
          className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm text-slate-300 hover:bg-slate-800/60 hover:text-white"
        >
          <span className="flex h-4 w-4 items-center justify-center rounded-full bg-slate-700 text-[10px] font-bold text-slate-200">?</span>
          Help topics
        </button>
        <div className="absolute bottom-3 left-3 right-3 text-[10px] leading-snug text-slate-500">
          Snapshot exported {bundle.manifest.generated_at.slice(0, 10)} · {bundle.manifest.engine_count} replay engines ·{" "}
          {bundle.manifest.risk_horizon}-cycle risk
        </div>
      </nav>
      {navOpen && <div className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setNavOpen(false)} />}

      {current.sidebar && (
        <div
          className={`fixed inset-y-0 left-0 z-30 max-w-[100vw] shrink-0 border-r border-slate-200 shadow-lg transition-transform xl:relative xl:translate-x-0 xl:shadow-none ${
            sideOpen ? "translate-x-0" : "-translate-x-full"
          }`}
          style={{ width: sideWidth }}
        >
          <Sidebar />
          <ResizeHandle width={sideWidth} setWidth={setSideWidth} />
        </div>
      )}
      {sideOpen && current.sidebar && <div className="fixed inset-0 z-20 bg-black/20 xl:hidden" onClick={() => setSideOpen(false)} />}

      <main className={`min-w-0 flex-1 overflow-y-auto transition-[padding] duration-200 ${helpOpen ? "lg:pr-[420px]" : ""}`}>
        <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-slate-200 bg-white/90 px-4 py-2 backdrop-blur lg:hidden">
          <button type="button" className="rounded border border-slate-300 px-2 py-1 text-sm" onClick={() => setNavOpen(true)}>
            ☰
          </button>
          <span className="text-sm font-semibold">{current.label}</span>
          {current.sidebar && (
            <button type="button" className="ml-auto rounded border border-slate-300 px-2 py-1 text-xs xl:hidden" onClick={() => setSideOpen(true)}>
              Scenario ⚙
            </button>
          )}
          <button
            type="button"
            aria-label="Help topics"
            className={`${current.sidebar ? "" : "ml-auto"} flex h-7 w-7 items-center justify-center rounded-full bg-slate-200 text-xs font-bold text-slate-600`}
            onClick={() => openHelp("index")}
          >
            ?
          </button>
        </div>
        {current.sidebar && (
          <div className="hidden px-6 pt-3 lg:block xl:hidden">
            <button type="button" className="rounded border border-slate-300 bg-white px-2 py-1 text-xs" onClick={() => setSideOpen(true)}>
              ⚙ Edit scenario
            </button>
          </div>
        )}
        <div className="mx-auto max-w-[1500px] px-4 py-5 sm:px-6">{current.render()}</div>
      </main>
      <HelpDrawer />
    </div>
  );
}

function Loading({ error }: { error?: string }) {
  return (
    <div className="flex h-screen items-center justify-center">
      {error ? (
        <div className="max-w-md rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800">
          Could not load the data bundle: {error}. Run <code>engine-maintenance export-web</code> and serve <code>web/</code> over HTTP.
        </div>
      ) : (
        <Spinner label="Loading frozen forecasts and replay fleet…" />
      )}
    </div>
  );
}

export function App() {
  return (
    <DataProvider fallback={(error) => <Loading error={error} />}>
      <Shell />
    </DataProvider>
  );
}
