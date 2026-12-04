/**
 * The user's named scenarios (kept in this browser's localStorage).
 *
 * Scenarios are grouped by lens (service schedule + assumptions + prices).
 * Comparisons happen only inside a group: different lenses are alternative
 * views of reality, not alternatives to rank.
 */
import { useMemo, useRef, useState } from "react";
import { SCHEDULE_LABELS, compose, decompose, describeParams, findPolicy, modelIndex, policyChoiceLabel, scenarioConfig } from "../analysis/scenario";
import { EChart, type EChartsOption } from "../components/EChart";
import { Badge, Button, Card, Caveat, DataTable, PageHeader } from "../components/ui";
import { useData } from "../data/DataContext";
import { validateConfig } from "../sim/config";
import { type CaseResult, runCase } from "../sim/run";
import { type SavedScenario, type Scenario, lensKey, useStore } from "../state/store";
import { MODEL_COLORS, MODEL_SHORT, POLICY_LABELS, SERIES, STATUS, fmt } from "../theme";

const EXPORT_FORMAT = "engine-maintenance-explorer/scenarios@1";

interface Evaluated {
  item: SavedScenario;
  result: CaseResult | null;
  error?: string;
}

function lensTitle(s: Scenario) {
  return `${SCHEDULE_LABELS[decompose(s.policy).schedule]} schedule`;
}

function lensDetails(s: Scenario, defaults: Scenario | null) {
  const c = s.costs;
  const prices = `service ${c.service} · downtime ${c.downtime} · failure ${c.failure} · idle ${c.idle} · setup ${c.setup}`;
  const changed: string[] = [];
  if (defaults) {
    const a = s.assumptions;
    const d = defaults.assumptions;
    if (a.cycles !== d.cycles) changed.push(`${a.cycles} cycles`);
    if (a.reviewInterval !== d.reviewInterval) changed.push(`review every ${a.reviewInterval}`);
    if (a.minDuration !== d.minDuration || a.maxDuration !== d.maxDuration) changed.push(`jobs ${a.minDuration}–${a.maxDuration}`);
    if (a.failureOverhead !== d.failureOverhead) changed.push(`failure overhead ${a.failureOverhead}`);
    if (a.weekendDays !== d.weekendDays) changed.push(`${a.weekendDays} weekend days`);
    if (a.replications !== d.replications) changed.push(`${a.replications} draws`);
    if (a.seed !== d.seed) changed.push(`seed ${a.seed}`);
  }
  return { prices, assumptions: changed.length ? changed.join(" · ") : "snapshot assumptions" };
}

function download(name: string, text: string) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

export function LibraryTab() {
  const { bundle } = useData();
  const store = useStore();
  const { saved, defaults, activeSavedId, baseline } = store;
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [showJson, setShowJson] = useState(false);
  const [paste, setPaste] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const evaluated = useMemo<Evaluated[]>(
    () =>
      saved.map((item) => {
        try {
          const policy = findPolicy(bundle, item.scenario.policy);
          const cfg = scenarioConfig(item.scenario);
          const errors = validateConfig(cfg, policy, bundle.manifest.cycles_available);
          if (errors.length) return { item, result: null, error: errors[0] };
          return { item, result: runCase(bundle.replay, cfg, policy, modelIndex(bundle, item.scenario.model)) };
        } catch (e) {
          return { item, result: null, error: String((e as Error).message) };
        }
      }),
    [bundle, saved],
  );

  const groups = useMemo(() => {
    const map = new Map<string, Evaluated[]>();
    for (const e of evaluated) {
      const k = lensKey(e.item.scenario);
      map.set(k, [...(map.get(k) ?? []), e]);
    }
    return [...map.entries()];
  }, [evaluated]);

  const exportText = JSON.stringify({ format: EXPORT_FORMAT, exportedAt: new Date().toISOString(), scenarios: saved }, null, 2);

  const importText = (text: string) => {
    try {
      const parsed = JSON.parse(text);
      const items: SavedScenario[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.scenarios) ? parsed.scenarios : [];
      const known = new Set(bundle.manifest.models.map((x) => x.risk));
      const policies = new Set(bundle.manifest.policies.map((x) => x.name));
      const usable = items.filter((x) => known.has(x?.scenario?.model) && policies.has(x?.scenario?.policy));
      const n = store.importSaved(usable);
      setMessage(
        n
          ? { tone: "ok", text: `Imported ${n} scenario${n === 1 ? "" : "s"}${items.length > n ? ` (${items.length - n} skipped as invalid)` : ""}.` }
          : { tone: "error", text: "No valid scenarios found in that file." },
      );
    } catch {
      setMessage({ tone: "error", text: "That is not valid JSON." });
    }
  };

  const addExamples = () => {
    if (!defaults) return;
    const base = JSON.parse(JSON.stringify(defaults)) as Scenario;
    const examples: { name: string; notes: string; scenario: Scenario }[] = [
      { name: "Snapshot configuration", notes: "The CLI snapshot's default shop floor.", scenario: base },
      { name: "Lean shop (8 bays)", notes: "Fewer bays, same rules.", scenario: { ...base, params: { ...base.params, slots: 8, regularSlots: Math.min(base.params.regularSlots, 6) } } },
      { name: "Age-only forecast", notes: "Same shop floor, naive age forecast.", scenario: { ...base, model: "age_risk" } },
      { name: "Boosted trees, cautious", notes: "Lower preventive threshold.", scenario: { ...base, model: "boosted_risk", params: { ...base.params, regularRisk: Math.max(0.05, base.params.regularRisk - 0.1) } } },
    ];
    // Another policy in the same schedule: comparable with the others.
    const { schedule, reservation } = decompose(base.policy);
    if (schedule === "rolling")
      examples.push({ name: "Optimized dispatch", notes: "Same schedule and bays, expected-saving dispatch.", scenario: { ...base, policy: compose("rolling", "optimized", reservation) } });
    const now = new Date().toISOString();
    store.importSaved(examples.map((x) => ({ id: "", createdAt: now, updatedAt: now, ...x })));
    setMessage({ tone: "ok", text: `Added ${examples.length} example scenarios, all with the snapshot's schedule, assumptions and prices.` });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="My scenarios"
        help="library.page"
        lead="Named scenarios are stored in this browser only (localStorage) and survive reloads. Export them to move them to another machine or share them."
        plain="Plans you saved. They are kept in this browser only; export them to share or to use on another computer."
      >
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => fileRef.current?.click()}>⇪ Import…</Button>
          <Button
            disabled={!saved.length}
            onClick={() => {
              if (!download(`scenarios-${new Date().toLocaleDateString("en-CA")}.json`, exportText)) setShowJson(true);
            }}
          >
            ⇩ Export all
          </Button>
          <Button variant="ghost" disabled={!saved.length} onClick={() => setShowJson(!showJson)}>
            {showJson ? "Hide JSON" : "Show JSON"}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) importText(await f.text());
              e.target.value = "";
            }}
          />
        </div>
      </PageHeader>

      <CurrentCard />

      {message && (
        <div
          className={`rounded-md border px-3 py-2 text-xs ${message.tone === "ok" ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-red-300 bg-red-50 text-red-900"}`}
        >
          {message.text}
        </div>
      )}

      {showJson && (
        <Card help="library.io" title="Scenarios as JSON" subtitle="Copy this text to keep a backup, or paste a previous export below to import it.">
          <textarea readOnly className="h-48 w-full rounded-md border border-slate-300 bg-slate-50 p-2 font-mono text-[11px]" value={exportText} />
          <div className="mt-3 flex gap-2">
            <textarea
              className="h-20 flex-1 rounded-md border border-slate-300 p-2 font-mono text-[11px]"
              placeholder="Paste exported JSON here"
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
            />
            <Button disabled={!paste.trim()} onClick={() => (importText(paste), setPaste(""))}>
              Import pasted
            </Button>
          </div>
        </Card>
      )}

      {!saved.length ? (
        <Card>
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <div className="text-3xl text-slate-300">☰</div>
            <h2 className="text-base font-semibold text-slate-900">No saved scenarios yet</h2>
            <p className="max-w-md text-sm text-slate-600">
              Set up a scenario in the sidebar of any business tab and use <b>Save as…</b>, or save the current one above. Scenarios with the same
              service schedule, assumptions and prices are grouped so they can be compared.
            </p>
            <Button variant="primary" onClick={addExamples}>
              Add example scenarios
            </Button>
          </div>
        </Card>
      ) : (
        <>
          <Caveat tone="info" title="Grouped by service schedule, assumptions and prices.">
            Different schedules, assumptions and price sets are alternative views of reality, so scenarios are only compared inside their own group.
            Within a group, the policy (dispatch and reservation), the parameters and the forecaster are the variables being compared.
          </Caveat>
          {groups.map(([key, items]) => (
            <LensGroup key={key} items={items} defaults={defaults} activeId={activeSavedId} baseline={baseline} />
          ))}
        </>
      )}
    </div>
  );
}

function CurrentCard() {
  const { bundle } = useData();
  const { scenario, saved, activeSavedId, saveAs, updateSaved, setTab } = useStore();
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const active = saved.find((s) => s.id === activeSavedId);
  const dirty = active ? JSON.stringify(active.scenario) !== JSON.stringify(scenario) : true;
  const policy = findPolicy(bundle, scenario.policy);
  return (
    <Card help="library.working" title="Working scenario" subtitle={active ? `Loaded from “${active.name}”${dirty ? " · modified" : ""}` : "Not saved yet"}>
      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div className="space-y-2 text-sm">
          <div className="flex flex-wrap gap-2">
            <Badge>① {POLICY_LABELS[scenario.policy]}</Badge>
            <Badge>
              ② S{scenario.costs.service}/D{scenario.costs.downtime}/F{scenario.costs.failure}/I{scenario.costs.idle}/U{scenario.costs.setup}
            </Badge>
            <Badge color={MODEL_COLORS[scenario.model]}>④ {MODEL_SHORT[scenario.model]}</Badge>
          </div>
          <p className="text-xs text-slate-600">③ {describeParams(policy, scenario.params)}</p>
          <Button size="sm" variant="ghost" onClick={() => setTab("studio")}>
            Open in scenario studio →
          </Button>
        </div>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            saveAs(name || `Scenario ${saved.length + 1}`, notes);
            setName("");
            setNotes("");
          }}
        >
          <input
            id="library-save-name"
            className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm"
            placeholder="Name, e.g. “12 bays, boosted trees”"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            id="library-save-notes"
            className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm"
            placeholder="Notes (optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="flex gap-2">
            <Button type="submit" variant="primary" size="sm">
              Save as new
            </Button>
            {active && (
              <Button size="sm" disabled={!dirty} onClick={() => updateSaved(active.id)}>
                Overwrite “{active.name}”
              </Button>
            )}
          </div>
        </form>
      </div>
    </Card>
  );
}

function LensGroup({
  items,
  defaults,
  activeId,
  baseline,
}: {
  items: Evaluated[];
  defaults: Scenario | null;
  activeId: string | null;
  baseline: string;
}) {
  const { bundle } = useData();
  const { scenario, loadSaved, setBaseline, setTab } = useStore();
  const lens = items[0].item.scenario;
  const { prices, assumptions } = lensDetails(lens, defaults);
  const sameAsCurrent = lensKey(lens) === lensKey(scenario);
  const ok = items.filter((e) => e.result);
  const bestCost = ok.length ? Math.min(...ok.map((e) => e.result!.summary.total_cost)) : null;

  const option = useMemo<EChartsOption>(() => {
    const names = ok.map((e) => e.item.name);
    return {
      grid: [
        { left: 8, right: "52%", top: 28, bottom: 8, containLabel: true },
        { left: "54%", right: 12, top: 28, bottom: 8, containLabel: true },
      ],
      title: [
        { text: "Mean total cost", left: 8, top: 0, textStyle: { fontSize: 11, fontWeight: 500, color: "#666" } },
        { text: "Mean failures", left: "54%", top: 0, textStyle: { fontSize: 11, fontWeight: 500, color: "#666" } },
      ],
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      xAxis: [
        { type: "value", gridIndex: 0, scale: false },
        { type: "value", gridIndex: 1, minInterval: 0.5 },
      ],
      yAxis: [
        { type: "category", gridIndex: 0, inverse: true, data: names, axisLabel: { width: 120, overflow: "truncate" } },
        { type: "category", gridIndex: 1, inverse: true, data: names, axisLabel: { show: false } },
      ],
      series: [
        {
          name: "Cost",
          type: "bar",
          xAxisIndex: 0,
          yAxisIndex: 0,
          barWidth: "55%",
          data: ok.map((e) => ({
            value: +e.result!.summary.total_cost.toFixed(1),
            itemStyle: { color: MODEL_COLORS[e.item.scenario.model] ?? SERIES[0], borderRadius: [0, 4, 4, 0] },
          })),
          label: { show: true, position: "insideRight", color: "#fff", fontSize: 10, formatter: (p: { value: number }) => fmt.int(p.value) },
        },
        {
          name: "Failures",
          type: "bar",
          xAxisIndex: 1,
          yAxisIndex: 1,
          barWidth: "55%",
          data: ok.map((e) => +e.result!.summary.failures.toFixed(2)),
          itemStyle: { color: STATUS.critical, borderRadius: [0, 4, 4, 0] },
        },
      ],
    } as EChartsOption;
  }, [ok]);

  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {lensTitle(lens)}
          {sameAsCurrent && <Badge color={STATUS.good}>same as working scenario</Badge>}
        </span>
      }
      help="library.group"
      subtitle={`Prices: ${prices} · ${assumptions}`}
    >
      {ok.length > 1 && <EChart option={option} height={Math.max(120, ok.length * 30 + 40)} />}
      <div className={ok.length > 1 ? "mt-3" : ""}>
        <DataTable
          rows={items}
          maxHeight={480}
          highlight={(e) => e.item.id === activeId}
          initialSort={{ key: "cost", dir: 1 }}
          columns={[
            { key: "name", label: "Scenario", align: "left", value: (e) => e.item.name, format: (_, e) => <NameCell e={e} /> },
            {
              key: "model",
              label: "Forecaster",
              align: "left",
              value: (e) => MODEL_SHORT[e.item.scenario.model] ?? e.item.scenario.model,
              format: (v, e) => (
                <span className="flex items-center gap-1.5 whitespace-nowrap">
                  <span className="h-2 w-2 rounded-full" style={{ background: MODEL_COLORS[e.item.scenario.model] }} />
                  {String(v)}
                </span>
              ),
            },
            {
              key: "policy",
              label: "Policy",
              align: "left",
              value: (e) => policyChoiceLabel(e.item.scenario.policy),
              format: (v) => <span className="whitespace-nowrap">{String(v)}</span>,
            },
            {
              key: "params",
              label: "Parameters",
              align: "left",
              value: (e) => e.item.scenario.params.slots,
              format: (_, e) => <span className="text-slate-600">{describeParams(findPolicy(bundle, e.item.scenario.policy), e.item.scenario.params)}</span>,
            },
            { key: "cost", label: "Cost", value: (e) => e.result?.summary.total_cost ?? null, format: (v) => (v === null ? "—" : fmt.num(Number(v), 0)), heat: "lower" },
            {
              key: "dcost",
              label: "Δ best",
              value: (e) => (e.result && bestCost !== null ? e.result.summary.total_cost - bestCost : null),
              format: (v) => (v === null ? "—" : Number(v) < 0.05 ? "best" : fmt.signed(Number(v), 0)),
            },
            { key: "fail", label: "Failures", value: (e) => e.result?.summary.failures ?? null, format: (v) => (v === null ? "—" : fmt.num(Number(v), 2)), heat: "lower" },
            { key: "down", label: "Downtime", value: (e) => e.result?.summary.downtime_pct ?? null, format: (v) => (v === null ? "—" : fmt.pct(Number(v), 2)), heat: "lower" },
            {
              key: "act",
              label: "",
              value: () => null,
              format: (_, e) => (
                <Actions
                  e={e}
                  isBaseline={baseline === `saved:${e.item.id}`}
                  canBaseline={sameAsCurrent && e.item.id !== activeId}
                  onLoad={() => loadSaved(e.item.id)}
                  onOpen={() => (loadSaved(e.item.id), setTab("studio"))}
                  onBaseline={() => (setBaseline(`saved:${e.item.id}`), setTab("studio"))}
                />
              ),
            },
          ]}
        />
      </div>
      {items.some((e) => e.error) && <p className="mt-2 text-xs text-red-700">Some scenarios cannot be simulated: {items.find((e) => e.error)?.error}</p>}
      <p className="mt-2 text-[11px] text-slate-500">
        Paired over the same {lens.assumptions.replications} duration draws. These numbers come from the 132 validation engines also used to tune the
        snapshot, so small differences are not evidence of a better configuration.
      </p>
    </Card>
  );
}

function NameCell({ e }: { e: Evaluated }) {
  const { renameSaved } = useStore();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(e.item.name);
  const [notes, setNotes] = useState(e.item.notes);
  if (editing)
    return (
      <form
        className="flex min-w-[220px] flex-col gap-1"
        onClick={(ev) => ev.stopPropagation()}
        onSubmit={(ev) => {
          ev.preventDefault();
          renameSaved(e.item.id, name, notes);
          setEditing(false);
        }}
      >
        <input id={`rename-${e.item.id}`} className="rounded border border-slate-300 px-1.5 py-0.5 text-xs" value={name} onChange={(x) => setName(x.target.value)} autoFocus />
        <input className="rounded border border-slate-300 px-1.5 py-0.5 text-xs" placeholder="Notes" value={notes} onChange={(x) => setNotes(x.target.value)} />
        <div className="flex gap-1">
          <Button size="sm" variant="primary" type="submit">
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
      </form>
    );
  return (
    <div className="min-w-[160px] max-w-[280px]">
      <button type="button" className="text-left font-semibold text-slate-900 hover:underline" title="Rename" onClick={(ev) => (ev.stopPropagation(), setEditing(true))}>
        {e.item.name}
      </button>
      {e.item.notes && <div className="truncate text-[11px] text-slate-500">{e.item.notes}</div>}
      <div className="text-[10px] text-slate-400">updated {new Date(e.item.updatedAt).toLocaleDateString()}</div>
    </div>
  );
}

function Actions({
  e,
  isBaseline,
  canBaseline,
  onLoad,
  onOpen,
  onBaseline,
}: {
  e: Evaluated;
  isBaseline: boolean;
  canBaseline: boolean;
  onLoad: () => void;
  onOpen: () => void;
  onBaseline: () => void;
}) {
  const { duplicateSaved, deleteSaved } = useStore();
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="flex flex-wrap justify-end gap-1" onClick={(ev) => ev.stopPropagation()}>
      <Button size="sm" onClick={onLoad} title="Make this the working scenario">
        Load
      </Button>
      <Button size="sm" variant="ghost" onClick={onOpen} title="Load and open the scenario studio">
        Open
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={!canBaseline && !isBaseline}
        onClick={onBaseline}
        title={canBaseline ? "Compare the working scenario against this one" : "Only scenarios with the working scenario's schedule, assumptions and prices can be a baseline"}
      >
        {isBaseline ? "✓ Baseline" : "Baseline"}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => duplicateSaved(e.item.id)}>
        Duplicate
      </Button>
      {confirm ? (
        <>
          <Button size="sm" variant="danger" onClick={() => deleteSaved(e.item.id)}>
            Delete?
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
            Keep
          </Button>
        </>
      ) : (
        <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
          ✕
        </Button>
      )}
    </div>
  );
}
