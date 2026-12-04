/** Fixed schedule, assumptions, prices and forecaster → search the policy (dispatch, reservation) and shop-floor parameters. */
import { useMemo, useRef, useState } from "react";
import { type GridSpec, enumerateGrid, parseList, range } from "../analysis/grid";
import { DISPATCH_LABELS, RESERVATION_SHORT, SCHEDULE_LABELS, decompose, findPolicy, modelIndex, paramsFor, policyChoiceLabel, sameSchedulePolicies, scenarioConfig } from "../analysis/scenario";
import { EChart, type EChartsOption } from "../components/EChart";
import { useScenarioErrors } from "../components/Sidebar";
import { Badge, Button, Card, Caveat, DataTable, Field, Kpi, NumberInput, PageHeader, Progress, Stat } from "../components/ui";
import { useData } from "../data/DataContext";
import { HelpButton } from "../help/HelpUI";
import { applicableParams } from "../sim/config";
import { type CaseResult, paretoMask, runCase } from "../sim/run";
import type { Params } from "../sim/types";
import { useStore } from "../state/store";
import { MODEL_COLORS, MODEL_SHORT, NEUTRAL, POLICY_LABELS, SERIES, STATUS, fmt } from "../theme";
import { CancelledError } from "../workers/pool";
import { ChangeTornados } from "../charts/tornado";
import type { Policy } from "../sim/types";

interface Evaluated {
  index: number;
  policy: string;
  params: Params;
  result: CaseResult;
  feasible: boolean;
  frontier: boolean;
}

interface Constraints {
  maxMeanFailures: number | null;
  maxBays: number | null;
  maxWorstFailures: number | null;
  minActivePct: number | null;
}

const fmtList = (v: (number | null)[]) => v.map((x) => (x === null ? "∞" : String(x))).join(", ");

function RangeInput({ label, value, onChange, step, hint }: { label: string; value: [number, number, number]; onChange: (v: [number, number, number]) => void; step: number; hint?: string }) {
  return (
    <Field label={label} hint={hint}>
      <div className="grid grid-cols-3 gap-1">
        {(["from", "to", "step"] as const).map((k, i) => (
          <div key={k} className="relative">
            <NumberInput value={value[i]} step={step} min={0} onChange={(v) => onChange(value.map((x, j) => (j === i ? v : x)) as [number, number, number])} />
            <span className="pointer-events-none absolute right-6 top-1.5 text-[10px] text-slate-400">{k}</span>
          </div>
        ))}
      </div>
    </Field>
  );
}

export function OptimizerTab() {
  const { bundle, pool } = useData();
  const { scenario, setParams, setScenario, saveAs, setTab } = useStore();
  const errors = useScenarioErrors();
  const m = bundle.manifest;
  const policy = findPolicy(bundle, scenario.policy);
  // Policies to search: the working one plus any other dispatch / reservation in the same schedule.
  const candidates = useMemo(() => sameSchedulePolicies(bundle, scenario.policy), [bundle, scenario.policy]);
  const [extra, setExtra] = useState<string[]>([]);
  const searched = useMemo(
    () => candidates.filter((n) => n === scenario.policy || extra.includes(n)),
    [candidates, extra, scenario.policy],
  );
  const searchedPolicies = searched.map((n) => findPolicy(bundle, n));
  const useOf = (name: string) => applicableParams(findPolicy(bundle, name));
  // Union of the parameters the searched policies use: decides which search-space fields and table columns appear.
  const use = searchedPolicies.reduce(
    (u, p) => {
      const a = applicableParams(p);
      return { regularSplit: u.regularSplit || a.regularSplit, regularRisk: u.regularRisk || a.regularRisk, urgentRisk: u.urgentRisk || a.urgentRisk, budget: u.budget || a.budget };
    },
    { regularSplit: false, regularRisk: false, urgentRisk: false, budget: false },
  );

  const [bays, setBays] = useState<[number, number, number]>([4, 15, 1]);
  const [shares, setShares] = useState("50, 60, 70, 80, 90");
  const [rr, setRr] = useState<[number, number, number]>([0.05, 0.6, 0.05]);
  const [ur, setUr] = useState<[number, number, number]>([0.5, 0.95, 0.05]);
  const [budgets, setBudgets] = useState("20, 40, 60, 80, 120, ∞");
  const [constraints, setConstraints] = useState<Constraints>({ maxMeanFailures: null, maxBays: null, maxWorstFailures: null, minActivePct: null });
  const [failCapFromCurrent, setFailCapFromCurrent] = useState(true);
  const [state, setState] = useState<{ running: boolean; done: number; total: number; error?: string }>({ running: false, done: 0, total: 0 });
  const [results, setResults] = useState<{ key: string; items: { policy: string; params: Params; result: CaseResult }[]; seconds: number } | null>(null);
  const abort = useRef<AbortController | null>(null);

  const spec: GridSpec = {
    bays: range(bays[0], bays[1], bays[2]).map(Math.round),
    regularShares: parseList(shares).filter((v): v is number => v !== null && v >= 0 && v <= 100).map(Math.round),
    regularRisks: range(rr[0], rr[1], rr[2]).filter((v) => v >= 0 && v <= 1),
    urgentRisks: range(ur[0], ur[1], ur[2]).filter((v) => v >= 0 && v <= 1),
    budgets: parseList(budgets, true).filter((v) => v === null || v >= 0),
  };
  const grid = useMemo(
    () => searchedPolicies.flatMap((pol) => enumerateGrid(pol, spec, paramsFor(pol, scenario.params)).map((params) => ({ policy: pol.name, params }))),
    [searched.join(), JSON.stringify(spec), scenario.params], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const runs = grid.length * scenario.assumptions.replications;
  const estSeconds = grid.reduce((a, g) => a + (g.policy.startsWith("optimized") ? 3 : 1.6), 0) * scenario.assumptions.replications / 1000 / pool.size;
  const lensKey = JSON.stringify([searched, scenario.policy, scenario.model, scenario.assumptions, scenario.costs]);

  // Current configuration, always evaluated on the main thread for reference.
  const current = useMemo(() => {
    if (errors.length) return null;
    return runCase(bundle.replay, scenarioConfig(scenario), policy, modelIndex(bundle, scenario.model));
  }, [bundle, scenario, policy, errors.length]);

  const run = async () => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setState({ running: true, done: 0, total: grid.length });
    const t0 = performance.now();
    try {
      const mi = modelIndex(bundle, scenario.model);
      const out = await pool.runCases(
        grid.map((g) => ({ config: scenarioConfig(scenario, g.params), policy: findPolicy(bundle, g.policy), modelIndex: mi })),
        { signal: ctrl.signal, onProgress: (done, total) => setState({ running: true, done, total }) },
      );
      setResults({ key: lensKey, items: grid.map((g, k) => ({ ...g, result: out[k] })), seconds: (performance.now() - t0) / 1000 });
      setState({ running: false, done: grid.length, total: grid.length });
    } catch (e) {
      setState({ running: false, done: 0, total: 0, error: e instanceof CancelledError ? "Cancelled." : String((e as Error).message) });
    }
  };

  const stale = results && results.key !== lensKey;
  const failCap = failCapFromCurrent ? (current?.summary.failures ?? null) : constraints.maxMeanFailures;

  const evaluated = useMemo<Evaluated[]>(() => {
    if (!results) return [];
    const feasibleOf = (s: CaseResult["summary"], slots: number) =>
      (failCap === null || s.failures <= failCap + 1e-9) &&
      (constraints.maxBays === null || slots <= constraints.maxBays) &&
      (constraints.maxWorstFailures === null || s.max_failures <= constraints.maxWorstFailures) &&
      (constraints.minActivePct === null || s.active_cycles_pct >= constraints.minActivePct);
    const feasible = results.items.map((x) => feasibleOf(x.result.summary, x.params.slots));
    // Frontier on what the chart shows: lowest mean cost for each level of mean failures, among the feasible configurations.
    const idx = results.items.map((_, i) => i).filter((i) => feasible[i]);
    const mask = paretoMask(idx.map((i) => [results.items[i].result.summary.failures, results.items[i].result.summary.total_cost]));
    const frontier = new Set(idx.filter((_, k) => mask[k]));
    return results.items.map((x, index) => ({
      index,
      policy: x.policy,
      params: x.params,
      result: x.result,
      feasible: feasible[index],
      frontier: frontier.has(index),
    }));
  }, [results, failCap, constraints]);

  const ranked = useMemo(
    () =>
      evaluated
        .filter((e) => e.feasible)
        .sort(
          (a, b) =>
            a.result.summary.total_cost - b.result.summary.total_cost ||
            a.params.slots - b.params.slots ||
            a.result.summary.failures - b.result.summary.failures ||
            a.index - b.index,
        ),
    [evaluated],
  );
  const best = ranked[0];

  // Grid-edge detection: a best value at the boundary of the searched range is not an optimum.
  const edges: string[] = [];
  if (best && results) {
    const check = (label: string, value: number | null, values: (number | null)[]) => {
      const finite = values.filter((v): v is number => v !== null);
      if (value === null || finite.length < 2) return;
      if (value === Math.min(...finite) || value === Math.max(...finite)) edges.push(`${label} = ${value}`);
    };
    const bu = useOf(best.policy);
    check("total bays", best.params.slots, spec.bays);
    if (bu.regularRisk) check("preventive threshold", best.params.regularRisk, spec.regularRisks);
    if (bu.urgentRisk) check("grounding threshold", best.params.urgentRisk, spec.urgentRisks);
    if (bu.budget) check("spend cap", best.params.budget, spec.budgets);
  }

  const refine = () => {
    if (!best) return;
    const p = best.params;
    const use = useOf(best.policy);
    setBays([Math.max(1, p.slots - 2), p.slots + 2, 1]);
    if (use.regularRisk) setRr([Math.max(0, +(p.regularRisk - 0.05).toFixed(3)), Math.min(1, +(p.regularRisk + 0.05).toFixed(3)), 0.01]);
    if (use.urgentRisk) setUr([Math.max(0, +(p.urgentRisk - 0.05).toFixed(3)), Math.min(1, +(p.urgentRisk + 0.05).toFixed(3)), 0.01]);
    if (use.regularSplit) {
      const pct = Math.round((100 * p.regularSlots) / p.slots);
      setShares(range(Math.max(5, pct - 15), Math.min(95, pct + 15), 5).join(", "));
    }
    if (use.budget && p.budget !== null) setBudgets(range(Math.max(0, p.budget - 20), p.budget + 20, 5).join(", "));
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Optimizer"
        help="optimizer.page"
        lead={
          <>
            Holds the service schedule, assumptions, prices and forecaster fixed and searches the shop-floor parameters, and, if you tick more than one,
            the policy (preventive dispatch and bay reservation), by simulating every grid point in parallel web workers. It never changes the schedule,
            the assumptions or the forecaster.
          </>
        }
      />
      <div className="flex flex-wrap gap-2">
        <Badge>① {SCHEDULE_LABELS[decompose(scenario.policy).schedule]} schedule</Badge>
        <Badge>② prices S{scenario.costs.service}/D{scenario.costs.downtime}/F{scenario.costs.failure}/I{scenario.costs.idle}/U{scenario.costs.setup}</Badge>
        <Badge color={MODEL_COLORS[scenario.model]}>④ {MODEL_SHORT[scenario.model]}</Badge>
        <Badge>{scenario.assumptions.replications} paired draws per configuration</Badge>
      </div>
      <Caveat title="Exploratory, not validated.">
        {m.limitation} Choosing the lowest mean cost among many configurations on the same fleet is optimistically biased (winner's curse): expect the
        chosen configuration to look somewhat worse on new aircraft.
      </Caveat>

      <div className="grid gap-4 [&>*]:min-w-0 xl:grid-cols-[minmax(320px,1fr)_minmax(0,2fr)]">
        <Card help="optimizer.space" title="③ Search space" subtitle="Only parameters used by the searched policies are searched.">
          <div className="space-y-3">
            <Field label="Policies (dispatch · reservation)" hint={`${SCHEDULE_LABELS[decompose(scenario.policy).schedule]} schedule`} group>
              <div className="grid grid-cols-1 gap-1">
                {candidates.map((n) => {
                  const mine = n === scenario.policy;
                  const { dispatch, reservation } = decompose(n);
                  return (
                    <label key={n} className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs ${searched.includes(n) ? "border-sky-300 bg-sky-50" : "border-slate-200"}`} title={`${DISPATCH_LABELS[dispatch]} · ${RESERVATION_SHORT[reservation]}`}>
                      <input
                        type="checkbox"
                        checked={searched.includes(n)}
                        disabled={mine}
                        onChange={(e) => setExtra(e.target.checked ? [...extra, n] : extra.filter((x) => x !== n))}
                      />
                      <span className="min-w-0 truncate">{policyChoiceLabel(n)}</span>
                      {mine && <span className="ml-auto text-[10px] text-slate-500">current</span>}
                    </label>
                  );
                })}
              </div>
            </Field>
            <RangeInput label="Total bays" value={bays} onChange={setBays} step={1} />
            {use.regularSplit && (
              <Field label="Regular share of bays (%)" hint="mapped to whole bays, deduplicated">
                <input className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm" value={shares} onChange={(e) => setShares(e.target.value)} />
              </Field>
            )}
            {use.regularRisk && <RangeInput label="Preventive threshold (risk ≥)" value={rr} onChange={setRr} step={0.01} />}
            {use.urgentRisk && <RangeInput label="Grounding threshold (risk ≥)" value={ur} onChange={setUr} step={0.01} />}
            {use.budget && (
              <Field label="Spend cap per dispatch" hint="∞ = unlimited">
                <input className="w-full rounded-md border border-slate-300 px-2 py-1 text-sm" value={budgets} onChange={(e) => setBudgets(e.target.value)} />
              </Field>
            )}
            <div className="rounded-md bg-slate-50 p-2 text-xs text-slate-600">
              <b className="tabular-nums">{fmt.int(grid.length)}</b> distinct configurations × {scenario.assumptions.replications} draws ={" "}
              <b className="tabular-nums">{fmt.int(runs)}</b> replays · ≈{estSeconds < 1 ? "<1" : fmt.num(estSeconds, 0)} s on {pool.size} worker
              {pool.size > 1 ? "s" : ""}
              {grid.length > 5000 && <div className="mt-1 text-amber-700">Large grid — consider a coarse pass, then “Refine around best”.</div>}
            </div>
            <div className="border-t border-slate-100 pt-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                Constraints <HelpButton topic="optimizer.constraints" />
              </div>
              <label className="mb-2 flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={failCapFromCurrent} onChange={(e) => setFailCapFromCurrent(e.target.checked)} />
                Mean failures ≤ current configuration ({current ? fmt.num(current.summary.failures, 2) : "—"})
              </label>
              <div className="grid grid-cols-2 gap-2">
                {!failCapFromCurrent && (
                  <OptionalNumber label="Max mean failures" value={constraints.maxMeanFailures} step={0.1} onChange={(v) => setConstraints({ ...constraints, maxMeanFailures: v })} />
                )}
                <OptionalNumber label="Max total bays" value={constraints.maxBays} step={1} onChange={(v) => setConstraints({ ...constraints, maxBays: v })} />
                <OptionalNumber label="Max failures in any draw" value={constraints.maxWorstFailures} step={1} onChange={(v) => setConstraints({ ...constraints, maxWorstFailures: v })} />
                <OptionalNumber label="Min active cycles %" value={constraints.minActivePct} step={0.5} onChange={(v) => setConstraints({ ...constraints, minActivePct: v })} />
              </div>
              <p className="mt-2 text-[10px] text-slate-500">Objective: lowest mean total cost; ties → fewer bays, fewer failures (as the CLI).</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {state.running ? (
                <Button variant="danger" onClick={() => abort.current?.abort()}>
                  Cancel
                </Button>
              ) : (
                <Button variant="primary" onClick={run} disabled={!grid.length || errors.length > 0}>
                  ▶ Run optimization
                </Button>
              )}
              <Button onClick={refine} disabled={!best || state.running} title="Narrow the grid around the best configuration with finer steps">
                Refine around best
              </Button>
            </div>
            {state.running && <Progress done={state.done} total={state.total} label="Simulating configurations…" />}
            {state.error && <p className="text-xs text-red-700">{state.error}</p>}
          </div>
        </Card>

        <div className="space-y-4">
          {!results && !state.running && (
            <Card title="Results">
              <p className="text-sm text-slate-500">Define the search space and run. Every configuration is replayed on the same aircraft with the same paired job durations.</p>
            </Card>
          )}
          {stale && (
            <Caveat tone="danger" title="Stale results.">
              The searched policies, schedule, prices, forecaster or assumptions changed since this search ran. Rerun — a frontier found under other prices or another lens does not carry over.
            </Caveat>
          )}
          {results && !stale && current && (
            <>
              {best ? (
                <Card
                  title="Lowest mean-cost tested configuration"
                  help="optimizer.best"
                  subtitle={`${fmt.int(evaluated.length)} configurations in ${fmt.num(results.seconds, 1)} s · ${ranked.length} satisfy the constraints`}
                  actions={
                    <>
                      <Button size="sm" variant="primary" onClick={() => { setScenario({ policy: best.policy }); setParams(best.params); setTab("studio"); }}>
                        Open in studio
                      </Button>
                      <Button size="sm" onClick={() => { setScenario({ policy: best.policy }); setParams(best.params); saveAs(`Optimized · ${POLICY_LABELS[best.policy]} · ${MODEL_SHORT[scenario.model]}`); }}>
                        Apply & save
                      </Button>
                    </>
                  }
                >
                  <ParamChanges fromPolicy={policy} toPolicy={findPolicy(bundle, best.policy)} from={scenario.params} to={best.params} />
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
                    <Kpi label="Mean total cost" value={fmt.num(best.result.summary.total_cost, 0)} delta={best.result.summary.total_cost - current.summary.total_cost} deltaFormat={(d) => fmt.signed(d, 0)} versus="selected" accent={SERIES[0]} sub={`current ${fmt.num(current.summary.total_cost, 0)}`} />
                    <Kpi label="Mean failures" value={fmt.num(best.result.summary.failures, 2)} delta={best.result.summary.failures - current.summary.failures} versus="selected" accent={STATUS.critical} sub={`current ${fmt.num(current.summary.failures, 2)} · max ${best.result.summary.max_failures} in a draw`} />
                    <Kpi label="Down aircraft-cycles" value={fmt.int(best.result.summary.down_cycles)} delta={best.result.summary.down_cycles - current.summary.down_cycles} deltaFormat={(d) => fmt.signed(d, 0)} versus="selected" accent={STATUS.serious} sub={`current ${fmt.int(current.summary.down_cycles)}`} />
                    <Kpi label="Fleet availability" value={fmt.pct(best.result.summary.active_cycles_pct)} better="higher" versus="selected" delta={best.result.summary.active_cycles_pct - current.summary.active_cycles_pct} deltaFormat={(d) => `${fmt.signed(d, 1)} pp`} />
                    <Kpi label="Bay utilization" value={fmt.pct(best.result.summary.bay_utilization_pct)} better="none" versus="selected" delta={best.result.summary.bay_utilization_pct - current.summary.bay_utilization_pct} deltaFormat={(d) => `${fmt.signed(d, 1)} pp`} />
                  </div>
                  <PairedStrip best={best.result} current={current} />
                  {edges.length > 0 && (
                    <div className="mt-3">
                      <Caveat title="At the edge of the grid:">
                        {edges.join(", ")}. This is a grid boundary, not an estimated optimum — widen the range to check.
                      </Caveat>
                    </div>
                  )}
                </Card>
              ) : null}
              {best && (
                <Card
                  help="optimizer.changes"
                  title="Selected → optimized: what changes"
                  subtitle="Your selected parameters as the baseline, the optimized configuration as the scenario, on the same paired draws. Largest change first."
                >
                  <ChangeTornados
                    from={current.summary}
                    to={best.result.summary}
                    costs={scenario.costs}
                    empty="Your selected parameters are already the lowest-cost tested configuration."
                  />
                </Card>
              )}
              {!best && (
                <Caveat tone="danger" title="No tested configuration satisfies the constraints.">
                  Relax a constraint or widen the grid.
                </Caveat>
              )}
              <div className="grid gap-4 [&>*]:min-w-0 2xl:grid-cols-2">
                <Card help="optimizer.frontier" title="Cost vs failures" subtitle="Every tested configuration. The frontier is the lowest mean cost for each level of mean failures among configurations that meet your limits; Best is the cheapest of them.">
                  <FrontierScatter evaluated={evaluated} best={best} current={current} currentParams={scenario.params} />
                </Card>
                <Card help="optimizer.capacity" title="Cost of capacity" subtitle="Lowest feasible mean cost and its failures for each total bay count.">
                  <CapacityCurve evaluated={evaluated} />
                </Card>
              </div>
              <Card help="optimizer.table" title="Best tested configurations" subtitle="Feasible only; click a row to apply it to the scenario.">
                <DataTable
                  rows={ranked.slice(0, 25)}
                  onRowClick={(e) => (setScenario({ policy: e.policy }), setParams(e.params))}
                  highlight={(e) => e === best}
                  columns={[
                    { key: "rank", label: "#", value: (e) => ranked.indexOf(e) + 1, format: (v) => String(v) },
                    ...(searched.length > 1 ? [{ key: "pol", label: "Policy", align: "left" as const, value: (e: Evaluated) => policyChoiceLabel(e.policy), format: (v: unknown) => String(v) }] : []),
                    { key: "bays", label: "Bays", value: (e) => e.params.slots, format: (v) => String(v) },
                    ...(use.regularSplit ? [{ key: "reg", label: "Regular / reserved", value: (e: Evaluated) => e.params.regularSlots, format: (_: unknown, e: Evaluated) => (useOf(e.policy).regularSplit ? `${e.params.regularSlots} / ${e.params.slots - e.params.regularSlots}` : "—") }] : []),
                    ...(use.regularRisk ? [{ key: "rr", label: "Preventive ≥", value: (e: Evaluated) => e.params.regularRisk, format: (v: unknown, e: Evaluated) => (useOf(e.policy).regularRisk ? fmt.prob(Number(v)) : "—") }] : []),
                    ...(use.urgentRisk ? [{ key: "ur", label: "Ground ≥", value: (e: Evaluated) => e.params.urgentRisk, format: (v: unknown, e: Evaluated) => (useOf(e.policy).urgentRisk ? fmt.prob(Number(v)) : "—") }] : []),
                    ...(use.budget ? [{ key: "bud", label: "Spend cap", value: (e: Evaluated) => e.params.budget ?? Infinity, format: (v: unknown, e: Evaluated) => (!useOf(e.policy).budget ? "—" : v === Infinity ? "∞" : String(v)) }] : []),
                    { key: "cost", label: "Mean cost", value: (e) => e.result.summary.total_cost, heat: "lower" },
                    { key: "fail", label: "Mean failures", value: (e) => e.result.summary.failures, heat: "lower" },
                    { key: "worst", label: "Max failures", value: (e) => e.result.summary.max_failures, format: (v) => String(v) },
                    { key: "active", label: "Active %", value: (e) => e.result.summary.active_cycles_pct, heat: "higher" },
                    { key: "util", label: "Utilization %", value: (e) => e.result.summary.bay_utilization_pct },
                    { key: "front", label: "Frontier", value: (e) => (e.frontier ? "●" : ""), align: "right" },
                  ]}
                />
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function OptionalNumber({ label, value, onChange, step }: { label: string; value: number | null; onChange: (v: number | null) => void; step: number }) {
  return (
    <Field label={label}>
      <div className="flex items-center gap-1">
        <input type="checkbox" checked={value !== null} onChange={(e) => onChange(e.target.checked ? 0 : null)} />
        <NumberInput value={value ?? 0} disabled={value === null} step={step} min={0} onChange={(v) => onChange(v)} />
      </div>
    </Field>
  );
}

/** The policy and each parameter either policy uses, selected → optimized. */
function ParamChanges({ fromPolicy, toPolicy, from, to }: { fromPolicy: Policy; toPolicy: Policy; from: Params; to: Params }) {
  const ua = applicableParams(fromPolicy);
  const ub = applicableParams(toPolicy);
  const pct = (v: number) => `${(100 * v).toFixed(0)}%`;
  const a = decompose(fromPolicy.name);
  const b = decompose(toPolicy.name);
  const rows: { label: string; a: string; b: string }[] = [
    { label: "Preventive dispatch", a: DISPATCH_LABELS[a.dispatch], b: DISPATCH_LABELS[b.dispatch] },
    { label: "Bay reservation", a: RESERVATION_SHORT[a.reservation], b: RESERVATION_SHORT[b.reservation] },
    { label: "Total bays", a: String(from.slots), b: String(to.slots) },
  ];
  const opt = (use: boolean, v: string) => (use ? v : "—");
  if (ua.regularSplit || ub.regularSplit)
    rows.push({ label: "Regular / reserved bays", a: opt(ua.regularSplit, `${from.regularSlots} / ${from.slots - from.regularSlots}`), b: opt(ub.regularSplit, `${to.regularSlots} / ${to.slots - to.regularSlots}`) });
  if (ua.regularRisk || ub.regularRisk) rows.push({ label: "Preventive threshold (risk ≥)", a: opt(ua.regularRisk, pct(from.regularRisk)), b: opt(ub.regularRisk, pct(to.regularRisk)) });
  if (ua.urgentRisk || ub.urgentRisk) rows.push({ label: "Grounding threshold (risk ≥)", a: opt(ua.urgentRisk, pct(from.urgentRisk)), b: opt(ub.urgentRisk, pct(to.urgentRisk)) });
  const cap = (v: number | null) => (v === null ? "unlimited" : String(v));
  if (ua.budget || ub.budget) rows.push({ label: "Preventive spend cap / dispatch", a: opt(ua.budget, cap(from.budget)), b: opt(ub.budget, cap(to.budget)) });
  const changed = rows.filter((r) => r.a !== r.b).length;
  return (
    <div className="mb-4">
      <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-slate-700">Parameters: selected → optimized</span>
        <span className="text-slate-500">{changed ? `${changed} of ${rows.length} changed` : "no change"}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[12.5px] tabular-nums">
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => {
              const diff = r.a !== r.b;
              return (
                <tr key={r.label} className={diff ? "" : "text-slate-400"}>
                  <td className="py-1.5 pr-3 text-left">{r.label}</td>
                  <td className="py-1.5 text-right">{r.a}</td>
                  <td className="w-8 py-1.5 text-center text-slate-400">→</td>
                  <td className="py-1.5 text-left">
                    {diff ? <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900">{r.b}</span> : r.b}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PairedStrip({ best, current }: { best: CaseResult; current: CaseResult }) {
  const d = best.runs.map((r, k) => r.total_cost - current.runs[k].total_cost);
  const wins = d.filter((x) => x < 0).length;
  return (
    <div className="mt-3 grid grid-cols-3 gap-2 rounded-md bg-slate-50 p-2">
      <Stat label="Paired cost Δ (mean)" value={fmt.signed(d.reduce((a, b) => a + b, 0) / d.length, 1)} />
      <Stat label="Range across draws" value={`${fmt.signed(Math.min(...d), 0)} … ${fmt.signed(Math.max(...d), 0)}`} />
      <Stat label="Draws cheaper than current" value={`${wins} / ${d.length}`} />
    </div>
  );
}

function FrontierScatter({ evaluated, best, current, currentParams }: { evaluated: Evaluated[]; best?: Evaluated; current: CaseResult; currentParams: Params }) {
  const option = useMemo<EChartsOption>(() => {
    const pt = (e: Evaluated) => ({ value: [e.result.summary.failures, e.result.summary.total_cost, e.params.slots, e.index] });
    const maxBays = Math.max(...evaluated.map((e) => e.params.slots));
    const size = (v: number[]) => 5 + (10 * v[2]) / maxBays;
    const tip = (e: Evaluated) =>
      `<b>${e.params.slots} bays</b> · reg ${e.params.regularSlots} · p≥${(100 * e.params.regularRisk).toFixed(0)}% · ground ${(100 * e.params.urgentRisk).toFixed(0)}% · cap ${e.params.budget ?? "∞"}<br/>cost ${fmt.num(e.result.summary.total_cost, 1)} · failures ${fmt.num(e.result.summary.failures, 2)}`;
    return {
      grid: { left: 60, right: 20, top: 52, bottom: 44 },
      legend: { top: 0, right: 0 },
      tooltip: {
        trigger: "item",
        formatter: (p: unknown) => {
          const q = p as { seriesName: string; value: number[] };
          if (!Array.isArray(q.value) || q.value.length < 4) return "";
          if (q.seriesName === "Current") return `<b>Current configuration</b><br/>cost ${fmt.num(q.value[1], 1)} · failures ${fmt.num(q.value[0], 2)}`;
          return tip(evaluated[q.value[3]]);
        },
      },
      xAxis: { type: "value", name: "Mean failures", nameLocation: "middle", nameGap: 26, scale: true },
      yAxis: { type: "value", name: "Mean total cost", scale: true },
      series: [
        { name: "Infeasible", type: "scatter", symbolSize: size, itemStyle: { color: NEUTRAL, opacity: 0.5 }, data: evaluated.filter((e) => !e.feasible).map(pt) },
        { name: "Feasible", type: "scatter", symbolSize: size, itemStyle: { color: "#9dc8f7", opacity: 0.8 }, data: evaluated.filter((e) => e.feasible && !e.frontier).map(pt) },
        {
          name: "Frontier",
          type: "line",
          step: "end",
          silent: true,
          symbol: "none",
          lineStyle: { color: SERIES[0], width: 1.5 },
          data: evaluated
            .filter((e) => e.frontier)
            .map((e) => [e.result.summary.failures, e.result.summary.total_cost])
            .sort((a, b) => a[0] - b[0]),
          z: 3,
        },
        { name: "Frontier", type: "scatter", symbolSize: size, itemStyle: { color: SERIES[0], borderColor: "#fff", borderWidth: 1 }, data: evaluated.filter((e) => e.frontier).map(pt), z: 4 },
        { name: "Current", type: "scatter", symbol: "diamond", symbolSize: 14, itemStyle: { color: SERIES[1], borderColor: "#fff", borderWidth: 2 }, data: [[current.summary.failures, current.summary.total_cost, currentParams.slots, -1]] },
        // A ringed dot centred on the point: a pin marker is drawn centred too, so its head would float above the value.
        ...(best
          ? [{ name: "Best", type: "scatter" as const, symbol: "circle", symbolSize: 16, z: 6, itemStyle: { color: STATUS.good, borderColor: "#fff", borderWidth: 3, shadowBlur: 0 }, data: [pt(best)] }]
          : []),
      ],
    } as EChartsOption;
  }, [evaluated, best, current, currentParams]);
  return <EChart option={option} height={340} />;
}

function CapacityCurve({ evaluated }: { evaluated: Evaluated[] }) {
  const option = useMemo<EChartsOption>(() => {
    const bays = [...new Set(evaluated.map((e) => e.params.slots))].sort((a, b) => a - b);
    const bestAt = bays.map((b) => {
      const c = evaluated.filter((e) => e.params.slots === b && e.feasible).sort((x, y) => x.result.summary.total_cost - y.result.summary.total_cost)[0];
      const any = evaluated.filter((e) => e.params.slots === b).sort((x, y) => x.result.summary.total_cost - y.result.summary.total_cost)[0];
      return { b, c, any };
    });
    return {
      grid: [
        { left: 60, right: 20, top: 50, height: "44%" },
        { left: 60, right: 20, top: "70%", bottom: 36 },
      ],
      legend: { top: 0, right: 0 },
      tooltip: { trigger: "axis", valueFormatter: (v) => (v === null || v === undefined ? "—" : fmt.num(Number(v), 2)) },
      axisPointer: { link: [{ xAxisIndex: "all" }] },
      xAxis: [
        { type: "category", data: bays, gridIndex: 0, axisLabel: { show: false } },
        { type: "category", data: bays, gridIndex: 1, name: "Total bays", nameLocation: "middle", nameGap: 24 },
      ],
      yAxis: [
        { type: "value", scale: true, gridIndex: 0, name: "Mean cost" },
        { type: "value", gridIndex: 1, name: "Failures", minInterval: 0.5 },
      ],
      series: [
        { name: "Best feasible cost", type: "line", xAxisIndex: 0, yAxisIndex: 0, data: bestAt.map((x) => x.c?.result.summary.total_cost ?? null), itemStyle: { color: SERIES[0] }, symbolSize: 7 },
        { name: "Best cost (unconstrained)", type: "line", xAxisIndex: 0, yAxisIndex: 0, data: bestAt.map((x) => x.any?.result.summary.total_cost ?? null), itemStyle: { color: NEUTRAL }, lineStyle: { type: "dashed" }, symbolSize: 5 },
        { name: "Failures at best feasible", type: "bar", xAxisIndex: 1, yAxisIndex: 1, barWidth: "50%", data: bestAt.map((x) => x.c?.result.summary.failures ?? null), itemStyle: { color: STATUS.critical, borderRadius: [3, 3, 0, 0] } },
      ],
    } as EChartsOption;
  }, [evaluated]);
  return <EChart option={option} height={340} />;
}

export { fmtList };
