/** The cold-start limitation, with the working scenario's own backlog at cycle 0. */
import { findPolicy, scenarioConfig, startBacklog } from "../analysis/scenario";
import { useData } from "../data/DataContext";
import { applicableParams } from "../sim/config";
import { regularBays } from "../sim/types";
import { useStore } from "../state/store";
import { MODEL_SHORT, fmt } from "../theme";

export function useStartBacklog() {
  const { bundle } = useData();
  const scenario = useStore((s) => s.scenario);
  const policy = findPolicy(bundle, scenario.policy);
  // Optimized dispatch has no preventive threshold; its break-even probability with snapshot prices is about 29%.
  const threshold = applicableParams(policy).regularRisk ? scenario.params.regularRisk : null;
  const t = threshold ?? scenario.params.regularRisk;
  return {
    n: bundle.replay.engineCount,
    model: MODEL_SHORT[scenario.model],
    threshold: t,
    usesThreshold: threshold !== null,
    backlog: startBacklog(bundle, scenario.model, t),
    regular: regularBays(scenarioConfig(scenario), policy),
  };
}

/** One paragraph; the caller supplies the frame. */
export function WarmupText() {
  const b = useStartBacklog();
  return (
    <>
      The replay starts every engine at its inspection age as if no maintenance policy had been running before cycle 0. Engines the policy would
      already have serviced are all eligible at once, so the first cycles clear a backlog instead of showing the policy in steady operation: with the{" "}
      {b.model} forecaster, <b>{b.backlog}</b> of {b.n} engines are already at or above a {fmt.prob(b.threshold)} risk at cycle 0
      {b.usesThreshold ? " (your preventive threshold)" : ""}, against {b.regular} bays open to preventive work. The lower the threshold (the lower the
      risk appetite), the longer this backlog, which inflates early waiting, downtime and bay use and penalizes cautious settings. <b>Not corrected
      here.</b> Possible remedies: run the policy through a warm-up period and count costs and KPIs only after it; exclude engines that are already above
      the threshold at the start; or start from a steady-state mix of ages. Because the fleet is closed (one job per engine, no new arrivals), a warm-up
      inside the current replay would also shrink the population, so it needs a longer replay or serviced engines that re-enter. The end of the
      horizon has the mirror effect: jobs and failures just before the last cycle are cut off.
    </>
  );
}
