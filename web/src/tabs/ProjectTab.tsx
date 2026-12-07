/**
 * The project in prose: what the proposal set out to do, why and how, how this
 * app maps onto it, and a description of the C-MAPSS data set with its numbers.
 */
import { useMemo, type ReactNode } from "react";
import { EChart, type EChartsOption } from "../components/EChart";
import { Card, Caveat, PageHeader } from "../components/ui";
import { useData, useTable } from "../data/DataContext";
import { HelpButton, ReferenceItem } from "../help/HelpUI";
import { REFERENCES } from "../help/references";
import { type TabId, tabVisible, useSimple, useStore } from "../state/store";
import { SERIES, fmt } from "../theme";
import { WarmupText } from "../components/WarmupNote";

interface SubsetRow {
  subset: string;
  operating_conditions: number;
  fault_modes: string;
  train_engines: number;
  train_cycles: number;
  test_engines: number;
  test_cycles: number;
}
interface SplitRow {
  subset: string;
  engine_id: number;
  partition: string;
  cycles_to_failure: number;
}

const quantile = (sorted: number[], q: number) => {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

function Prose({ children }: { children: ReactNode }) {
  return <div className="max-w-3xl space-y-3 text-[14.5px] leading-relaxed text-slate-700">{children}</div>;
}

function SectionTitle({ n, title, help }: { n?: string; title: string; help?: string }) {
  return (
    <h2 className="mb-3 mt-8 flex items-center gap-2 text-lg font-semibold tracking-tight text-slate-900 first:mt-0">
      {n && <span className="text-sm font-medium text-slate-400">{n}</span>}
      {title}
      {help && <HelpButton topic={help} />}
    </h2>
  );
}

function Figure({ value, label, sub }: { value: string; label: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <div className="text-2xl font-semibold tabular-nums tracking-tight text-slate-900">{value}</div>
      <div className="text-xs font-medium text-slate-700">{label}</div>
      {sub && <div className="mt-0.5 text-[11px] leading-snug text-slate-500">{sub}</div>}
    </div>
  );
}

function Link({ tab, children }: { tab: TabId; children: ReactNode }) {
  const setTab = useStore((s) => s.setTab);
  const simple = useStore((s) => s.simple);
  if (!tabVisible(tab, simple)) return <span className="font-medium text-slate-700">{children}</span>;
  return (
    <button type="button" onClick={() => setTab(tab)} className="font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900">
      {children}
    </button>
  );
}

const STAGES = [
  {
    n: "1",
    title: "Predict",
    body: "Estimate each engine's remaining useful life (RUL) from its sensor history, with models from simple regression to tuned tree ensembles and a small neural network, scored by MAE and RMSE. Turn the point forecast into the probability of failing within a planning horizon, since one number hides how uncertain the failure time is.",
    color: SERIES[0],
  },
  {
    n: "2",
    title: "Decide",
    body: "Feed those predictions into a constrained maintenance model for a fleet at a single, hypothetical base: binary decisions on which engines get preventive maintenance, minimizing expected maintenance, failure and unavailability costs under limited maintenance slots, servicing time and budget, with failure-risk thresholds.",
    color: SERIES[1],
  },
  {
    n: "3",
    title: "Evaluate",
    body: "Compare the recommendations with simpler rules (service by accumulated cycles, fixed thresholds) in simulated maintenance scenarios: expected cost, failures not prevented, early servicing and aircraft availability, with transparent assumptions and sensitivity analyses instead of claims about a real base.",
    color: SERIES[2],
  },
];

type Status = "done" | "adapted" | "outside";
const STATUS_STYLE: Record<Status, { label: string; cls: string }> = {
  done: { label: "In the app", cls: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  adapted: { label: "Adapted", cls: "bg-amber-50 text-amber-900 ring-amber-200" },
  outside: { label: "Not in the app", cls: "bg-slate-100 text-slate-600 ring-slate-200" },
};

const MAPPING: { plan: string; here: ReactNode; status: Status; tab?: TabId }[] = [
  {
    plan: "RUL models: simple regressions, tuned random forests, XGBoost, basic neural networks",
    here: "Ridge regression, a reference and a tuned random forest, histogram gradient-boosted trees (scikit-learn, in the role of XGBoost) and a small neural network, against an age-only baseline.",
    status: "adapted",
    tab: "models",
  },
  {
    plan: "Accuracy by MAE and RMSE, training and validation separated by engine",
    here: "Whole engines are split into fit, calibration and validation partitions; frozen models are scored once on held-out inspections.",
    status: "done",
    tab: "models",
  },
  {
    plan: "Probability of failure within a planning horizon",
    here: "Each forecast is calibrated into a 30-cycle failure probability on the calibration engines; dispatch works on that probability.",
    status: "done",
    tab: "models",
  },
  {
    plan: "Binary selection minimizing expected maintenance, failure and unavailability costs, with slot and budget constraints",
    here: "Optimized preventive dispatch: start or defer each engine by expected saving, limited by free bays and a spend cap per dispatch. Because every engine has the same expected planned-job cost, this reduces to a risk cutoff with a cap on starts, so no MILP solver is needed. Risk-threshold dispatch and bays reserved for failures are the alternatives.",
    status: "done",
    tab: "studio",
  },
  {
    plan: "Servicing time and personnel capacity",
    here: "Job lengths are drawn per engine (longer after a failure, padded for weekends). Personnel is not modelled separately: a bay stands for a slot with its crew.",
    status: "adapted",
  },
  {
    plan: "Minimum readiness and acceptable failure risk",
    here: "Fleet availability and failures are reported for every scenario; the optimizer can require a minimum availability and cap mean or worst-case failures.",
    status: "done",
    tab: "optimizer",
  },
  {
    plan: "Comparison with simpler prioritization rules",
    here: "No-forecast benchmarks (service the oldest engines first, run to failure, random slots) and threshold rules run on the same aircraft and draws as every forecaster.",
    status: "done",
    tab: "dashboard",
  },
  {
    plan: "Transparent assumptions and sensitivity analyses",
    here: "Every price and shop-floor assumption is editable; price presets, the parameter landscape and the optimizer show how results move. Prices are dimensionless, not USAF costs.",
    status: "done",
    tab: "landscape",
  },
  {
    plan: "Interviews with USAF maintenance officers to refine objective and constraints",
    here: "Not reflected here: the shop-floor rules and prices are stylized assumptions.",
    status: "outside",
  },
  {
    plan: "N-CMAPSS, with recorded commercial flight profiles",
    here: "Not used; only the original C-MAPSS training files are.",
    status: "outside",
  },
];

export function ProjectTab() {
  const { bundle } = useData();
  const simple = useSimple();
  const inventory = useTable<SubsetRow>("subset_inventory");
  const splits = useTable<SplitRow>("engine_splits");
  const replay = bundle.replay;
  const horizon = bundle.manifest.risk_horizon;
  const replayCycles = bundle.manifest.scenario?.cycles ?? 100;

  const stats = useMemo(() => {
    if (!inventory || !splits) return null;
    const life = (rows: SplitRow[]) => rows.map((r) => r.cycles_to_failure).sort((a, b) => a - b);
    const all = life(splits);
    const parts: Record<string, number> = {};
    for (const r of splits) parts[r.partition] = (parts[r.partition] ?? 0) + 1;
    const bySubset = inventory.map((s) => {
      const rows = splits.filter((r) => r.subset === s.subset);
      const l = life(rows);
      const count = (p: string) => rows.filter((r) => r.partition === p).length;
      return {
        ...s,
        life: l,
        box: [l[0], quantile(l, 0.25), quantile(l, 0.5), quantile(l, 0.75), l[l.length - 1]],
        fit: count("fit"),
        calibration: count("calibration"),
        validation: count("validation"),
      };
    });
    return {
      engines: all.length,
      rows: inventory.reduce((a, s) => a + s.train_cycles, 0),
      testEngines: inventory.reduce((a, s) => a + s.test_engines, 0),
      min: all[0],
      median: quantile(all, 0.5),
      max: all[all.length - 1],
      parts,
      bySubset,
    };
  }, [inventory, splits]);

  const fleet = useMemo(() => {
    const ages = Array.from(replay.startAge).sort((a, b) => a - b);
    const fails = Array.from(replay.failureAt);
    return {
      n: replay.engineCount,
      ageMin: ages[0],
      ageMedian: quantile(ages, 0.5),
      ageMax: ages[ages.length - 1],
      inHorizon: fails.filter((f) => f <= horizon).length,
      inReplay: fails.filter((f) => f <= replayCycles).length,
    };
  }, [replay, horizon, replayCycles]);

  const lifeOption = useMemo<EChartsOption | null>(() => {
    if (!stats) return null;
    const cats = stats.bySubset.map((s) => s.subset);
    return {
      grid: { left: 52, right: 16, top: 10, bottom: 40 },
      tooltip: {
        trigger: "item",
        formatter: (p: any) => {
          const s = stats.bySubset[p.dataIndex];
          if (!s) return "";
          const [mn, q1, md, q3, mx] = s.box;
          return `<b>${s.subset}</b> · ${s.train_engines} engines<br/>min ${mn} · Q1 ${fmt.num(q1, 0)} · median ${fmt.num(md, 0)} · Q3 ${fmt.num(q3, 0)} · max ${mx} cycles`;
        },
      },
      xAxis: { type: "value", name: "Cycles from first record to failure", nameLocation: "middle", nameGap: 26, min: 100, axisLabel: { fontSize: 10 }, splitLine: { lineStyle: { color: "#f1f5f9" } } },
      yAxis: { type: "category", data: cats, inverse: true, axisTick: { show: false }, axisLabel: { fontSize: 11, color: "#0f172a" } },
      series: [
        {
          type: "boxplot",
          boxWidth: [10, 18],
          itemStyle: { color: "#dbeafe", borderColor: SERIES[0], borderWidth: 1.5 },
          data: stats.bySubset.map((s) => s.box),
        },
        {
          type: "scatter",
          symbolSize: 4,
          itemStyle: { color: SERIES[0], opacity: 0.25 },
          tooltip: { show: false },
          data: stats.bySubset.flatMap((s) => s.life.map((v) => [v, s.subset])),
        },
      ],
    } as EChartsOption;
  }, [stats]);

  const refs = ["gao2026", "aflcmc-cbm", "saxena2008", "nasa-pcoe", "arias2021", "mitici2023"].map((id) => REFERENCES[id]);

  return (
    <div className="pb-8">
      <PageHeader
        title="Project & data set"
        help="project.page"
        lead="Aircraft engine predictive maintenance: can forecasts of remaining useful life make maintenance decisions cheaper and keep more aircraft available when maintenance capacity is short?"
      />

      <Card>
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Central question</div>
        <p className="mt-1 max-w-4xl text-[17px] leading-snug text-slate-900">
          Can AI/ML-assisted predictions of aircraft engine remaining useful life improve maintenance prioritization and resource allocation at a hypothetical U.S.
          Air Force base, by enabling decisions that minimize expected engine maintenance and failure-related costs and so enhance operational readiness?
        </p>
        <p className="mt-2 text-xs text-slate-500">Group 9 project proposal, 15.774 AI for Operations, November 2026.</p>
      </Card>

      <SectionTitle n="01" title="Why" help="project.why" />
      <Prose>
        <p>
          Engine maintenance underpins three goals that pull against each other: safety, availability and operational readiness. Maintenance managers balance
          planned preventive work, unexpected repairs, limits on people and equipment, and the daily needs of their units. Servicing an engine too early spends
          scarce maintenance capacity and money; deferring it too long raises the risk of a failure, unplanned downtime and an aircraft that cannot fly its mission.
        </p>
        <p>
          The problem is not hypothetical. A June 2026 GAO report found that the Air Force's KC-135 and KC-46A tanker fleets missed their availability and
          mission-capable standards from FY19 to FY25, citing shortages of skilled maintainers, missing replacement parts and inadequate base infrastructure, and
          recommended risk-based mitigation and better resource allocation. The Air Force already applies AI/ML to sensor and maintenance data in its Condition
          Based Maintenance Plus (CBM+) program to spot impending failures.
        </p>
        <p>
          This project asks the next question: once such predictions exist, how should they drive decisions when resources are constrained? The decision maker
          is a maintenance officer who must choose which engines get preventive work in a limited servicing window, when competing needs outstrip the shop's
          capacity. The aim is not a new algorithm to rival CBM+, but a clear, interpretable analysis of what predictions are worth once they meet a capacity limit.
        </p>
      </Prose>

      <SectionTitle n="02" title="How: a two-stage approach, then an evaluation" help="project.approach" />
      <div className="grid gap-3 [&>*]:min-w-0 md:grid-cols-3">
        {STAGES.map((s) => (
          <div key={s.n} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" style={{ borderTop: `3px solid ${s.color}` }}>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums" style={{ color: s.color }}>
                {s.n}
              </span>
              <span className="text-base font-semibold text-slate-900">{s.title}</span>
            </div>
            <p className="mt-2 text-[13.5px] leading-relaxed text-slate-700">{s.body}</p>
          </div>
        ))}
      </div>
      <p className="mt-3 max-w-3xl text-[13px] leading-relaxed text-slate-600">
        The <Link tab="pipeline">Pipeline overview</Link> shows how these stages are wired in this app, from raw sensor files to the cost of a maintenance plan.
      </p>

      <SectionTitle n="03" title="What this app implements" help="project.mapping" />
      <Card pad={false}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13px]">
            <thead>
              <tr className="border-b border-slate-200 text-left text-[11px] text-slate-500">
                <th className="w-[32%] px-4 py-2 font-medium">The proposal planned</th>
                <th className="px-4 py-2 font-medium">In this app</th>
                <th className="w-28 px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 align-top">
              {MAPPING.map((r) => (
                <tr key={r.plan}>
                  <td className="px-4 py-2.5 text-slate-900">{r.plan}</td>
                  <td className="px-4 py-2.5 leading-relaxed text-slate-700">
                    {r.here}
                    {r.tab && tabVisible(r.tab, simple) && (
                      <>
                        {" "}
                        <Link tab={r.tab}>Open →</Link>
                      </>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${STATUS_STYLE[r.status].cls}`}>
                      {STATUS_STYLE[r.status].label}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <SectionTitle n="04" title="The data set: NASA C-MAPSS" help="project.dataset" />
      {stats ? (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 [&>*]:min-w-0 md:grid-cols-4">
            <Figure value={fmt.int(stats.engines)} label="Run-to-failure engines" sub={`in 4 subsets; ${fmt.int(stats.testEngines)} truncated test engines unused`} />
            <Figure value={fmt.int(stats.rows)} label="Engine-cycle records" sub="one row per engine per operating cycle" />
            <Figure value="26" label="Columns per record" sub="engine id, cycle, 3 operational settings, 21 sensors" />
            <Figure value={`${stats.min}–${stats.max}`} label="Cycles to failure" sub={`median ${fmt.num(stats.median, 0)} cycles`} />
          </div>
          <div className="grid gap-6 [&>*]:min-w-0 xl:grid-cols-[1fr_1fr]">
            <Prose>
              <p>
                The Commercial Modular Aero-Propulsion System Simulation (C-MAPSS) data set was published by NASA's Prognostics Center of Excellence for research on
                engine prognostics. It simulates a fleet of commercial turbofan engines, each starting with a different, unknown amount of initial wear and
                manufacturing variation, running normally at first and then degrading until it fails.
              </p>
              <p>
                Every record is one engine at one operating cycle (roughly one flight): the engine and cycle number, three operational settings (altitude, Mach
                number and throttle resolver angle, which together define the operating condition) and 21 sensor readings such as temperatures, pressures, fan and
                core speeds, fuel flow and bleed. Because each training history runs to failure, the remaining useful life at every cycle is known exactly, which
                is what makes supervised RUL models possible.
              </p>
              <p>
                The four subsets combine one or six operating conditions with one or two fault modes: high-pressure compressor (HPC) degradation alone, or HPC and
                fan degradation together. Six conditions make raw sensors jump with the flight regime, so readings are normalized per regime before modelling; two
                fault modes widen the spread of lifetimes, as the chart shows for FD003 and FD004.
              </p>
            </Prose>
            <Card title="Lifetimes by subset" subtitle={`Cycles from first record to failure, one dot per engine (${stats.engines} engines).`} help="project.lifetimes">
              {lifeOption && <EChart option={lifeOption} height={230} />}
            </Card>
          </div>

          <Card className="mt-4" pad={false}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-[13px] tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                    <th className="px-4 py-2 text-left font-medium">Subset</th>
                    <th className="px-3 py-2 text-right font-medium">Operating conditions</th>
                    <th className="px-3 py-2 text-left font-medium">Fault modes</th>
                    <th className="px-3 py-2 text-right font-medium">Engines</th>
                    <th className="px-3 py-2 text-right font-medium">Records</th>
                    <th className="px-3 py-2 text-right font-medium">Median life</th>
                    <th className="px-4 py-2 text-right font-medium">Fit / calibration / validation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stats.bySubset.map((s) => (
                    <tr key={s.subset}>
                      <td className="px-4 py-2 font-medium text-slate-900">{s.subset}</td>
                      <td className="px-3 py-2 text-right">{s.operating_conditions}</td>
                      <td className="px-3 py-2">{s.fault_modes}</td>
                      <td className="px-3 py-2 text-right">{s.train_engines}</td>
                      <td className="px-3 py-2 text-right">{fmt.int(s.train_cycles)}</td>
                      <td className="px-3 py-2 text-right">{fmt.num(s.box[2], 0)} cycles</td>
                      <td className="px-4 py-2 text-right">
                        {s.fit} / {s.calibration} / {s.validation}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 font-medium">
                    <td className="px-4 py-2">All</td>
                    <td className="px-3 py-2" />
                    <td className="px-3 py-2" />
                    <td className="px-3 py-2 text-right">{stats.engines}</td>
                    <td className="px-3 py-2 text-right">{fmt.int(stats.rows)}</td>
                    <td className="px-3 py-2 text-right">{fmt.num(stats.median, 0)} cycles</td>
                    <td className="px-4 py-2 text-right">
                      {stats.parts.fit ?? 0} / {stats.parts.calibration ?? 0} / {stats.parts.validation ?? 0}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Card>

          <SectionTitle title="From the data set to the replay fleet" help="project.fleet" />
          <div className="grid gap-6 [&>*]:min-w-0 xl:grid-cols-[1fr_1fr]">
            <Prose>
              <p>
                Whole engines, never individual cycles, are assigned to one of three partitions so that no engine's future leaks into a model that is scored on
                it: <b>{stats.parts.fit}</b> engines to fit the forecasters, <b>{stats.parts.calibration}</b> to turn their forecasts into failure probabilities,
                and <b>{stats.parts.validation}</b> held out for validation, in the same proportions within each subset.
              </p>
              <p>
                Each validation engine is observed at one randomly drawn inspection, as if a maintenance officer looked at the fleet on one day. The{" "}
                <b>{fleet.n}</b> engines still operating at that inspection form the fleet of the maintenance replay, each standing for one aircraft. They enter
                at ages from {fleet.ageMin} to {fleet.ageMax} cycles (median {fmt.num(fleet.ageMedian, 0)}). Left alone, <b>{fleet.inHorizon}</b> would fail
                within the {horizon}-cycle risk horizon and <b>{fleet.inReplay}</b> within the {replayCycles}-cycle replay: the failures that maintenance can try to
                prevent.
              </p>
            </Prose>
            <div className="grid grid-cols-2 gap-3 self-start [&>*]:min-w-0">
              <Figure value={String(fleet.n)} label="Aircraft in the replay" sub={`validation engines operating at inspection, of ${stats.parts.validation}`} />
              <Figure value={`${fleet.ageMin}–${fleet.ageMax}`} label="Age at inspection" sub={`cycles, median ${fmt.num(fleet.ageMedian, 0)}`} />
              <Figure value={String(fleet.inHorizon)} label={`Fail within ${horizon} cycles`} sub="if never serviced" />
              <Figure value={String(fleet.inReplay)} label={`Fail within ${replayCycles} cycles`} sub="if never serviced (the whole replay)" />
            </div>
          </div>

          <SectionTitle title="Limitations" help="caveats.page" />
          <div className="grid gap-3 [&>*]:min-w-0 md:grid-cols-3">
            {[
              ["Simulated, not operational", "The engines are simulated commercial turbofans, not military aircraft. A cycle is a simulated operating cycle, not a flight hour or a sortie."],
              ["No maintenance records", "The data have no maintenance periods, servicing costs, parts or personnel availability. Every price and shop-floor rule in this app is an explicit, editable assumption."],
              ["One small validation fleet", `Results rest on ${fleet.n} engines and the same roster is used to compare and to report, so rankings are exploratory and optimistic.`],
            ].map(([t, b]) => (
              <div key={t} className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
                <div className="text-sm font-semibold text-amber-950">{t}</div>
                <p className="mt-1 text-[13px] leading-relaxed text-amber-900">{b}</p>
              </div>
            ))}
          </div>
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/60 p-4">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-amber-950">
              Cold start: the replay has no warm-up <HelpButton topic="caveats.warmup" />
            </div>
            <p className="mt-1 max-w-5xl text-[13px] leading-relaxed text-amber-900">
              <WarmupText />
            </p>
          </div>
          <p className="mt-3 text-[13px] text-slate-600">
            The <Link tab="data">Data</Link> tab has the sensor histories, the split and the inspection draws in detail; <Link tab="caveats">Caveats &amp; method</Link>{" "}
            collects every limitation.
          </p>
        </>
      ) : (
        <Caveat tone="neutral">Loading the data set summary…</Caveat>
      )}

      <SectionTitle n="05" title="References" />
      <Card>
        <ul className="divide-y divide-slate-200 text-[13px]">
          {refs.map((r) => (
            <ReferenceItem key={r.url} r={r} />
          ))}
        </ul>
      </Card>
      <p className="mt-3 text-[11px] text-slate-500">
        More readings on the methods are in the reading list under Help topics.
      </p>
    </div>
  );
}
