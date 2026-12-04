/** Explore one configuration on the shop floor: bays over time, fleet status and outcomes. KPIs live on the Dashboard. */
import { useEffect, useMemo, useRef, useState } from "react";
import { describeParams, findPolicy, scenarioCase } from "../analysis/scenario";
import { BayBoard, BayGantt, FleetHeatmap, OutcomeSankey, StateArea } from "../charts/shopfloor";
import { useScenarioErrors } from "../components/Sidebar";
import { Badge, Button, Card, Caveat, PageHeader, Segmented, Slider } from "../components/ui";
import { useData } from "../data/DataContext";
import { runCase, runDetailed } from "../sim/run";
import { regularBays } from "../sim/types";
import { useSimple, useStore } from "../state/store";
import { MODEL_COLORS, MODEL_SHORT, POLICY_LABELS, fmt } from "../theme";

export function StudioTab() {
  const { bundle } = useData();
  const { scenario, replication, setReplication, setTab } = useStore();
  const errors = useScenarioErrors();
  const simple = useSimple();
  const engines = bundle.engines;
  const n = bundle.replay.engineCount;
  const spec = useMemo(() => (errors.length ? null : scenarioCase(bundle, scenario)), [bundle, scenario, errors.length]);
  const result = useMemo(() => (spec ? runCase(bundle.replay, spec.config, spec.policy, spec.modelIndex) : null), [bundle, spec]);
  // The simple view always shows the first duration draw.
  const rep = simple ? 1 : Math.min(replication, scenario.assumptions.replications);
  const detail = useMemo(() => (spec ? runDetailed(bundle.replay, spec.config, spec.policy, spec.modelIndex, rep) : null), [bundle, spec, rep]);
  const cycles = scenario.assumptions.cycles;
  const [tick, setTick] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [heatMode, setHeatMode] = useState<"state" | "risk">("state");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!playing) return;
    timer.current = window.setInterval(() => setTick((t) => (t >= cycles ? (setPlaying(false), t) : t + 1)), 140);
    return () => window.clearInterval(timer.current);
  }, [playing, cycles]);
  useEffect(() => setTick((t) => Math.min(t, cycles)), [cycles]);

  if (!spec || !result || !detail) {
    return (
      <>
        <PageHeader title="Scenario studio" />
        <Caveat tone="danger" title="Invalid scenario.">
          {errors.join(" ")}
        </Caveat>
      </>
    );
  }
  const s = result.summary;
  const policy = findPolicy(bundle, scenario.policy);
  const regular = regularBays(spec.config, policy);
  const T = bundle.replay.cyclesAvailable;
  const mi = spec.modelIndex!;
  const risk = (t: number, i: number) => bundle.replay.risks[mi * T * n + t * n + i];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Scenario studio"
        help="studio.page"
        lead="One configuration on the shop floor, simulated live in your browser on the frozen validation fleet. Change anything in the scenario panel; the bays, queues and timelines update instantly."
        plain="Watch your plan at work: which engine is in which bay, flight by flight. Press Play, or change the plan in the scenario panel and see it update."
      />

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge>{POLICY_LABELS[scenario.policy]}</Badge>
        <Badge color={MODEL_COLORS[scenario.model]}>{MODEL_SHORT[scenario.model]}</Badge>
        <Badge>{describeParams(policy, scenario.params)}</Badge>
        <Badge>{simple ? `${cycles} flights · ${n} aircraft` : `${cycles} cycles · ${scenario.assumptions.replications} paired draws · ${n} aircraft`}</Badge>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm shadow-sm">
        {[
          ["Total cost", fmt.num(s.total_cost, 0)],
          ["Failures", fmt.num(s.failures, 1)],
          ["Downtime", `${fmt.int(s.down_cycles)} ${simple ? "aircraft-flights" : "aircraft-cycles"}`],
          ["Availability", fmt.pct(s.active_cycles_pct)],
          ["Bay utilization", fmt.pct(s.bay_utilization_pct)],
        ].map(([k, v]) => (
          <span key={k} className="whitespace-nowrap">
            <span className="text-slate-500">{k}</span> <b className="tabular-nums text-slate-900">{v}</b>
          </span>
        ))}
        <button type="button" onClick={() => setTab("dashboard")} className="ml-auto text-xs font-medium text-sky-700 hover:text-sky-900">
          {simple ? "Compare options on the Dashboard →" : "All KPIs vs baseline on the Dashboard →"}
        </button>
      </div>
      {s.failures === 0 && (
        <Caveat title={simple ? "No failures here" : "Zero observed failures"}>
          {simple
            ? "does not mean the risk is zero: this is one group of test engines over a limited time."
            : "does not establish zero future risk; it is one validation fleet over a finite replay."}
        </Caveat>
      )}

      <Card
        title="Shop floor"
        help="studio.shopfloor"
        subtitle="Which engine is in which bay, and when. Click a job to jump the playhead. Faded jobs finish after the replay endpoint."
        plain="Which engine is in which bay, and when. Click a job to jump to it. Faded jobs end after the period shown."
        actions={
          simple ? undefined : <>
            <span className="text-[11px] text-slate-500">Duration draw</span>
            <Segmented
              size="sm"
              value={String(rep)}
              onChange={(v) => setReplication(Number(v))}
              options={Array.from({ length: Math.min(10, scenario.assumptions.replications) }, (_, k) => ({ value: String(k + 1), label: String(k + 1) }))}
            />
          </>
        }
      >
        <div className="mb-3 flex items-center gap-3">
          <Button size="sm" variant="primary" onClick={() => (tick >= cycles ? (setTick(0), setPlaying(true)) : setPlaying(!playing))}>
            {playing ? "❚❚ Pause" : "▶ Play"}
          </Button>
          <div className="flex-1">
            <Slider value={tick} min={0} max={cycles} onChange={(v) => (setPlaying(false), setTick(v))} format={(v) => `t=${v}`} />
          </div>
        </div>
        <div className="grid gap-4 2xl:grid-cols-[3fr_2fr]">
          <BayGantt run={detail} engines={engines} slots={spec.config.slots} regular={regular} cycles={cycles} tick={tick} onTick={setTick} />
          <BayBoard
            run={detail}
            engines={engines}
            slots={spec.config.slots}
            regular={regular}
            tick={Math.min(tick, cycles)}
            risk={policy.preventive_rule === "risk" || policy.preventive_rule === "optimize" ? risk : undefined}
          />
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          {simple
            ? "Decisions use only what the forecast says up to that flight. The real failure times in the tooltips are known only afterwards."
            : "Dispatch sees only each engine's forecast risk up to the current cycle. Actual failure times shown in tooltips are hindsight, for accounting only."}
        </p>
      </Card>

      <div className="grid gap-4 xl:grid-cols-[2fr_3fr]">
        <div className="space-y-4">
          <Card help="studio.states" title="Fleet status over time" subtitle={simple ? "How many aircraft are flying, waiting or in the workshop" : `Draw ${rep}`}>
            <StateArea run={detail} n={n} cycles={cycles} tick={tick} />
          </Card>
          <Card help="studio.outcomes" title="Where the aircraft ended up" subtitle={simple ? "Each aircraft gets at most one workshop visit" : `Draw ${rep} · each aircraft has at most one job`}>
            <OutcomeSankey run={detail} n={n} cycles={cycles} />
          </Card>
        </div>
        <Card
          title="Fleet timeline"
          help="studio.timeline"
          subtitle={simple ? "Every aircraft, flight by flight" : "Every aircraft × cycle"}
          actions={
            <Segmented
              size="sm"
              value={heatMode}
              onChange={setHeatMode}
              options={[
                { value: "state", label: "State" },
                { value: "risk", label: "Forecast risk" },
              ]}
            />
          }
        >
          <FleetHeatmap run={detail} engines={engines} cycles={cycles} mode={heatMode} risk={risk} tick={tick} modelKey={scenario.model} />
        </Card>
      </div>
    </div>
  );
}

