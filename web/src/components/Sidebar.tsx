/** Scenario builder: (1) shop-floor model (schedule + assumptions), (2) financial model, (3) policy & parameters, (4) forecaster. */
import { useState, type ReactNode } from "react";
import {
  DISPATCH_LABELS,
  RESERVATION_LABELS,
  RESERVATION_SHORT,
  SCHEDULE_LABELS,
  compose,
  policyChoiceLabel,
  decompose,
  findPolicy,
  type Dispatch,
  type Reservation,
  type Schedule,
} from "../analysis/scenario";
import { useData } from "../data/DataContext";
import { applicableParams, validateConfig } from "../sim/config";
import { useSimple, useStore } from "../state/store";
import { MODEL_COLORS } from "../theme";
import { HelpButton } from "../help/HelpUI";
import { Button, Field, NumberInput, Segmented, Slider } from "./ui";

export const PRICE_PRESETS = [
  { id: "snapshot", label: "Snapshot (illustrative)", plain: "Balanced", patch: {} },
  { id: "failure-averse", label: "Failure-averse (failure ×5)", plain: "Failures are very costly", patch: { failure: 50 } },
  { id: "downtime", label: "Downtime-sensitive (downtime 5)", plain: "Grounded aircraft are costly", patch: { downtime: 5 } },
  { id: "capacity", label: "Expensive idle capacity (idle 1)", plain: "Empty bays are costly", patch: { idle: 1 } },
  { id: "setup", label: "Costly job setup (setup 5)", plain: "Each job is costly to start", patch: { setup: 5 } },
] as const;

/** A price input with its unit on a line below, so labels stay on one line in the two-column grid. */
function Price({ label, unit, value, step, onChange }: { label: string; unit: string; value: number; step: number; onChange: (v: number) => void }) {
  return (
    <Field label={label}>
      <NumberInput value={value} min={0} step={step} onChange={onChange} />
      <span className="mt-0.5 block text-[10px] leading-tight text-slate-400">{unit}</span>
    </Field>
  );
}

function Step({ n, title, sub, children, open: initial = true, help }: { n: number; title: string; sub?: ReactNode; children: ReactNode; open?: boolean; help?: string }) {
  const [open, setOpen] = useState(initial);
  return (
    <div className="border-b border-slate-200 px-4 py-3">
      <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => setOpen(!open)}>
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[11px] font-bold text-white">{n}</span>
        <span className="flex flex-1 items-center gap-1.5 text-sm font-semibold text-slate-900">
          {title}
          {help && <HelpButton topic={help} />}
        </span>
        <span className="text-xs text-slate-400">{open ? "−" : "+"}</span>
      </button>
      {sub && <div className="mt-1 pl-7 text-[11px] text-slate-500">{sub}</div>}
      {open && <div className="mt-3 space-y-3">{children}</div>}
    </div>
  );
}

function NotUsed({ label }: { label: string }) {
  return (
    <div className="flex justify-between text-[11px] text-slate-400">
      <span>{label}</span>
      <span>not used by this policy</span>
    </div>
  );
}

export function SaveBar() {
  const { saved, activeSavedId, saveAs, updateSaved, resetScenario, scenario } = useStore();
  const active = saved.find((s) => s.id === activeSavedId);
  const dirty = active ? JSON.stringify(active.scenario) !== JSON.stringify(scenario) : true;
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  return (
    <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-slate-500">
            Working scenario <HelpButton topic="sidebar.working" />
          </div>
          <div className="truncate text-sm font-semibold text-slate-900" title={active?.name}>
            {active ? active.name : "Unsaved scenario"}
            {active && dirty && <span className="ml-1 text-xs font-normal text-amber-700">· modified</span>}
          </div>
        </div>
        <Button size="sm" variant="ghost" onClick={resetScenario} title="Back to the snapshot scenario">
          Reset
        </Button>
      </div>
      {naming ? (
        <form
          className="mt-2 flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            saveAs(name || `Scenario ${saved.length + 1}`);
            setNaming(false);
            setName("");
          }}
        >
          <input
            autoFocus
            className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1 text-sm"
            placeholder="Scenario name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button size="sm" variant="primary" type="submit">
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setNaming(false)}>
            ✕
          </Button>
        </form>
      ) : (
        <div className="mt-2 flex gap-1">
          {active && (
            <Button size="sm" disabled={!dirty} onClick={() => updateSaved(active.id)} title="Overwrite the saved scenario">
              Save changes
            </Button>
          )}
          <Button size="sm" variant={active ? "secondary" : "primary"} onClick={() => setNaming(true)}>
            Save as…
          </Button>
        </div>
      )}
    </div>
  );
}

export function Sidebar() {
  const { bundle } = useData();
  const { scenario, setScenario, setAssumptions, setCosts, setParams, defaults } = useStore();
  const simple = useSimple();
  const m = bundle.manifest;
  const { schedule, dispatch, reservation } = decompose(scenario.policy);
  const policy = findPolicy(bundle, scenario.policy);
  const use = applicableParams(policy);
  const p = scenario.params;
  const a = scenario.assumptions;
  const c = scenario.costs;
  const errors = validateConfig({ ...a, ...p, costs: c }, policy, m.cycles_available);
  // The schedule is part of the lens; dispatch and reservation are variables. Batch reviews cannot run optimized dispatch,
  // so switching to batch falls back to the risk threshold.
  const setPolicy = (s: Schedule, d: Dispatch, r: Reservation) => {
    const name = compose(s, s === "batch" ? "threshold" : d, r);
    setScenario({ policy: name });
    const next = findPolicy(bundle, name);
    if (next.reserved && !(p.regularSlots >= 1 && p.regularSlots < p.slots)) {
      setParams({ regularSlots: Math.max(1, Math.min(p.slots - 1, Math.floor(p.slots * 0.7))) });
    }
  };
  const preset = PRICE_PRESETS.find((x) =>
    defaults ? JSON.stringify({ ...defaults.costs, ...x.patch }) === JSON.stringify(c) : false,
  );

  return (
    <aside className="thin-scroll flex h-full flex-col overflow-y-auto bg-white">
      <SaveBar />
      <Step
        n={1}
        title={simple ? "Workshop schedule" : "Shop-floor model"}
        help="sidebar.shopfloor"
        sub={
          simple ? (
            <>When engines can be sent to the workshop: at regular reviews, or on any day.</>
          ) : (
            <>
              <b className="text-slate-700">{SCHEDULE_LABELS[schedule]}</b> schedule and assumptions — a view of reality, held fixed when comparing.
            </>
          )
        }
      >
        <Field label={simple ? "Send engines" : "Service schedule"} help="sidebar.schedule" group>
          <Segmented
            block
            value={schedule}
            onChange={(v) => setPolicy(v, dispatch, reservation)}
            options={[
              { value: "batch", label: SCHEDULE_LABELS.batch, title: "Dispatch only at review cycles; uses risk-threshold dispatch" },
              { value: "rolling", label: SCHEDULE_LABELS.rolling, title: "Dispatch every cycle" },
            ]}
          />
        </Field>
        {!simple && (
        <details className="rounded-md border border-slate-200 px-2 py-1.5">
          <summary className="cursor-pointer text-[11px] font-medium text-slate-600">
            Assumptions (clock, durations, draws) <HelpButton topic="sidebar.assumptions" className="ml-1" />
          </summary>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Field label="Replay cycles">
              <NumberInput value={a.cycles} min={1} max={m.cycles_available} onChange={(v) => setAssumptions({ cycles: Math.round(v) })} />
            </Field>
            <Field label="Batch review / length">
              <NumberInput value={a.reviewInterval} min={1} max={50} onChange={(v) => setAssumptions({ reviewInterval: Math.round(v) })} />
            </Field>
            <Field label="Min base duration">
              <NumberInput value={a.minDuration} min={1} max={50} onChange={(v) => setAssumptions({ minDuration: Math.round(v) })} />
            </Field>
            <Field label="Max base duration">
              <NumberInput value={a.maxDuration} min={1} max={50} onChange={(v) => setAssumptions({ maxDuration: Math.round(v) })} />
            </Field>
            <Field label="Failure overhead">
              <NumberInput value={a.failureOverhead} min={0} max={50} onChange={(v) => setAssumptions({ failureOverhead: Math.round(v) })} />
            </Field>
            <Field label="Weekend days / 7">
              <NumberInput value={a.weekendDays} min={0} max={7} onChange={(v) => setAssumptions({ weekendDays: Math.round(v) })} />
            </Field>
            <Field label="Paired draws">
              <NumberInput value={a.replications} min={1} max={100} onChange={(v) => setAssumptions({ replications: Math.round(v) })} />
            </Field>
            <Field label="Seed">
              <NumberInput value={a.seed} min={0} onChange={(v) => setAssumptions({ seed: Math.round(v) })} />
            </Field>
          </div>
          <p className="mt-2 text-[10px] leading-snug text-slate-500">
            Risk horizon is fixed at {m.risk_horizon} cycles (only that calibration is exported). Same seed and draws → bit-identical to the CLI.
          </p>
        </details>
        )}
      </Step>

      <Step
        n={2}
        title={simple ? "Prices" : "Financial model"}
        help="sidebar.financial"
        sub={
          simple ? (
            <>Pick what matters most. Costs are in made-up units, for comparing options only.</>
          ) : (
            <>Illustrative, dimensionless prices — {preset ? preset.label : "custom"}.</>
          )
        }
      >
        <div className="flex flex-wrap gap-1">
          {PRICE_PRESETS.map((x) => (
            <button
              key={x.id}
              type="button"
              onClick={() => defaults && setCosts({ ...defaults.costs, ...x.patch })}
              className={`rounded-full border px-2 py-0.5 text-[11px] ${
                preset?.id === x.id ? "border-sky-600 bg-sky-50 text-sky-800" : "border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              {simple ? x.plain : x.label}
            </button>
          ))}
        </div>
        {simple && !preset && (
          <p className="text-[11px] text-amber-700">Custom prices are in use. Pick a profile above, or switch to the Full view to edit them.</p>
        )}
        {!simple && (
        <div className="grid grid-cols-2 gap-2">
          <Price label="Service" unit="per bay-cycle in service" value={c.service} step={0.1} onChange={(v) => setCosts({ service: v })} />
          <Price label="Downtime" unit="per aircraft-cycle down" value={c.downtime} step={0.1} onChange={(v) => setCosts({ downtime: v })} />
          <Price label="Failure" unit="per in-service failure" value={c.failure} step={1} onChange={(v) => setCosts({ failure: v })} />
          <Price label="Idle bay" unit="per empty bay-cycle" value={c.idle} step={0.05} onChange={(v) => setCosts({ idle: v })} />
          <Price label="Setup" unit="per job start" value={c.setup} step={0.5} onChange={(v) => setCosts({ setup: v })} />
        </div>
        )}
        {use.budget && !simple && (
          <p className="text-[10px] text-slate-500">Optimized dispatch uses service and failure prices to choose starts; other prices only score.</p>
        )}
      </Step>

      <Step
        n={3}
        title={simple ? "Maintenance rules" : "Policy & parameters"}
        help="sidebar.parameters"
        sub={
          simple ? (
            <>Which engines get a workshop bay, and when.</>
          ) : (
            <>
              The variables to compare and optimize: <b className="text-slate-700">{policyChoiceLabel(scenario.policy)}</b>.
            </>
          )
        }
      >
        {simple ? (
          dispatch === "optimized" && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] leading-snug text-amber-900">
              This plan uses the optimized rule, an advanced option of the Full view.{" "}
              <button type="button" className="font-medium underline" onClick={() => setPolicy(schedule, "threshold", reservation)}>
                Use a risk level instead
              </button>
            </div>
          )
        ) : (
        <Field label="Preventive dispatch" help="sidebar.dispatch" group>
          <Segmented
            block
            value={dispatch}
            onChange={(v) => setPolicy(schedule, v, reservation)}
            options={[
              { value: "threshold", label: DISPATCH_LABELS.threshold },
              {
                value: "optimized",
                label: DISPATCH_LABELS.optimized,
                disabled: schedule === "batch",
                title: schedule === "batch" ? "Needs the Rolling schedule (step 1)" : "Expected-saving selection with a spend cap",
              },
            ]}
          />
        </Field>
        )}
        {!simple && dispatch === "optimized" && (
          <p className="-mt-1 text-[10.5px] leading-snug text-amber-800">
            Short-sighted: starts a job when risk × (failure + repair service) beats a planned service now, ignoring downtime, setup and idle prices and the
            option to wait a cycle. It often services early and can cost more than a well-set risk threshold.
          </p>
        )}
        <Field label={simple ? "Bays kept free" : "Bay reservation"} help="sidebar.reservation" group>
          <Segmented
            block
            value={reservation}
            onChange={(v) => setPolicy(schedule, dispatch, v)}
            options={(Object.keys(RESERVATION_SHORT) as Reservation[]).map((r) => ({ value: r, label: RESERVATION_SHORT[r], title: RESERVATION_LABELS[r] }))}
          />
        </Field>
        <Field label={simple ? "Workshop bays" : "Total bays"}>
          <Slider value={p.slots} min={1} max={30} onChange={(v) => setParams({ slots: v, regularSlots: Math.min(p.regularSlots, Math.max(1, v - 1)) })} />
        </Field>
        {use.regularSplit ? (
          <Field label={simple ? "Bays for planned work (the rest kept free)" : "Regular bays (rest reserved)"} hint={`= ${((100 * p.regularSlots) / p.slots).toFixed(0)}% regular`}>
            <Slider
              value={p.regularSlots}
              min={1}
              max={Math.max(1, p.slots - 1)}
              onChange={(v) => setParams({ regularSlots: v })}
              format={(v) => `${v} / ${p.slots - v}`}
            />
          </Field>
        ) : simple ? null : (
          <NotUsed label="Regular / reserved split" />
        )}
        {use.regularRisk ? (
          <Field label={simple ? "Service an engine when its failure risk reaches" : "Preventive threshold (risk ≥)"}>
            <Slider value={p.regularRisk} min={0} max={1} step={0.01} onChange={(v) => setParams({ regularRisk: v, urgentRisk: Math.max(v, p.urgentRisk) })} format={(v) => `${(100 * v).toFixed(0)}%`} />
          </Field>
        ) : simple ? null : (
          <NotUsed label="Preventive threshold" />
        )}
        {use.urgentRisk ? (
          <Field label={simple ? "Ground an engine when its failure risk reaches" : "Grounding threshold (risk ≥)"}>
            <Slider value={p.urgentRisk} min={0} max={1} step={0.01} onChange={(v) => setParams({ urgentRisk: v, regularRisk: Math.min(v, p.regularRisk) })} format={(v) => `${(100 * v).toFixed(0)}%`} />
          </Field>
        ) : simple ? null : (
          <NotUsed label="Grounding threshold" />
        )}
        {simple ? null : use.budget ? (
          <Field label="Preventive spend cap / dispatch">
            <div className="flex items-center gap-2">
              <NumberInput value={p.budget ?? 0} min={0} step={5} disabled={p.budget === null} onChange={(v) => setParams({ budget: v })} />
              <label className="flex items-center gap-1 text-[11px] text-slate-600 whitespace-nowrap">
                <input type="checkbox" checked={p.budget === null} onChange={(e) => setParams({ budget: e.target.checked ? null : 60 })} />
                unlimited
              </label>
            </div>
          </Field>
        ) : (
          <NotUsed label="Preventive spend cap" />
        )}
      </Step>

      <Step
        n={4}
        title="Forecast model"
        help="sidebar.model"
        sub={
          simple ? (
            <>The model that estimates each engine&apos;s chance of failing in the next {m.risk_horizon} flights.</>
          ) : (
            <>Calibrated {m.risk_horizon}-cycle failure probability from a frozen model.</>
          )
        }
      >
        <div className="grid grid-cols-2 gap-1">
          {m.models.map((model) => (
            <button
              key={model.risk}
              type="button"
              onClick={() => setScenario({ model: model.risk })}
              className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-left text-xs ${
                scenario.model === model.risk ? "border-sky-600 bg-sky-50 font-semibold text-sky-900" : "border-slate-200 text-slate-700 hover:bg-slate-50"
              }`}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: MODEL_COLORS[model.risk] }} />
              {model.label}
            </button>
          ))}
        </div>
      </Step>
      {errors.length > 0 && (
        <div className="m-3 rounded-md border border-red-300 bg-red-50 p-2 text-xs text-red-800">
          {errors.map((e) => (
            <div key={e}>• {e}</div>
          ))}
        </div>
      )}
      <div className="flex-1" />
      <p className="px-4 py-3 text-[10px] leading-snug text-slate-400">
        {simple
          ? "Simulated engines and made-up prices. Each engine stands for one aircraft; time is counted in flights (cycles)."
          : "Simulated C-MAPSS engines, illustrative prices. Each engine stands for one aircraft; the clock is in cycles."}
      </p>
    </aside>
  );
}

export function useScenarioErrors() {
  const { bundle } = useData();
  const scenario = useStore((s) => s.scenario);
  const policy = findPolicy(bundle, scenario.policy);
  return validateConfig({ ...scenario.assumptions, ...scenario.params, costs: scenario.costs }, policy, bundle.manifest.cycles_available);
}
