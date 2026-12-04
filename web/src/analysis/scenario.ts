/** Scenario ↔ simulator mapping, shop-floor model decomposition, and baselines. */
import type { ReplayBundle } from "../data/bundle";
import { buildConfig, defaultAssumptions, defaultCosts, defaultParams } from "../sim/config";
import type { Params, Policy, SimConfig } from "../sim/types";
import { type BaselineId, type SavedScenario, type Scenario, sameLens } from "../state/store";
import { MODEL_SHORT, POLICY_LABELS } from "../theme";

export type Schedule = "batch" | "rolling";
export type Dispatch = "threshold" | "optimized";
export type Reservation = "shared" | "reserved_failures" | "reserved_risk";

export function decompose(policy: string): { schedule: Schedule; dispatch: Dispatch; reservation: Reservation } {
  const [head, ...rest] = policy.split("_");
  const reservation = rest.join("_") as Reservation;
  if (head === "optimized") return { schedule: "rolling", dispatch: "optimized", reservation };
  return { schedule: head as Schedule, dispatch: "threshold", reservation };
}

export function compose(schedule: Schedule, dispatch: Dispatch, reservation: Reservation): string {
  return `${dispatch === "optimized" ? "optimized" : schedule}_${reservation}`;
}

export const RESERVATION_LABELS: Record<Reservation, string> = {
  shared: "Shared bays",
  reserved_failures: "Reserve for failures",
  reserved_risk: "Reserve for failures + high risk",
};

/** Short names that fit the scenario panel and tables. */
export const RESERVATION_SHORT: Record<Reservation, string> = {
  shared: "Shared",
  reserved_failures: "For failures",
  reserved_risk: "For high risk",
};
export const SCHEDULE_LABELS: Record<Schedule, string> = { batch: "Batch reviews", rolling: "Rolling" };
export const DISPATCH_LABELS: Record<Dispatch, string> = { threshold: "Risk threshold", optimized: "Optimized (MILP)" };

/** The comparable part of a policy: preventive dispatch and bay reservation, without the schedule. */
export function policyChoiceLabel(policy: string): string {
  const { dispatch, reservation } = decompose(policy);
  return `${dispatch === "optimized" ? "Optimized" : "Threshold"} · ${RESERVATION_SHORT[reservation].toLowerCase()}`;
}

/** Policies that share a schedule with `policy` (the ones that can be compared with it). */
export function sameSchedulePolicies(bundle: ReplayBundle, policy: string): string[] {
  const sched = decompose(policy).schedule;
  return bundle.manifest.policies.map((p) => p.name).filter((n) => decompose(n).schedule === sched);
}

/** Parameters made valid for a policy: reserved policies need 1 ≤ regular < total bays. */
export function paramsFor(policy: Policy, p: Params): Params {
  if (policy.reserved && !(p.regularSlots >= 1 && p.regularSlots < p.slots))
    return { ...p, regularSlots: Math.max(1, Math.min(p.slots - 1, Math.floor(p.slots * 0.7))) };
  return p;
}

export function defaultScenario(bundle: ReplayBundle): Scenario {
  const m = bundle.manifest;
  return {
    policy: "rolling_reserved_risk",
    assumptions: defaultAssumptions(m),
    costs: defaultCosts(m),
    params: defaultParams(m),
    model: "reference_forest_risk",
  };
}

export function findPolicy(bundle: ReplayBundle, name: string): Policy {
  const p = [...bundle.manifest.policies, ...bundle.manifest.reference_policies].find((x) => x.name === name);
  if (!p) throw new Error(`Unknown policy ${name}`);
  return p;
}

export function modelIndex(bundle: ReplayBundle, key: string): number {
  const i = bundle.replay.modelKeys.indexOf(key);
  if (i < 0) throw new Error(`Unknown model ${key}`);
  return i;
}

export function scenarioConfig(s: Scenario, params: Params = s.params): SimConfig {
  return buildConfig(s.assumptions, s.costs, params);
}

export interface CaseSpec {
  config: SimConfig;
  policy: Policy;
  modelIndex: number | null;
}

export function scenarioCase(bundle: ReplayBundle, s: Scenario): CaseSpec {
  return { config: scenarioConfig(s), policy: findPolicy(bundle, s.policy), modelIndex: modelIndex(bundle, s.model) };
}

/** Hindsight LP is a lower bound only for rolling, shared-bay dispatch without grounding. */
export function hindsightApplies(policy: Policy) {
  return !policy.batch && !policy.reserved && !policy.ground_high_risk;
}

export interface BaselineOption {
  id: BaselineId;
  label: string;
  group: string;
  description: string;
  available: boolean;
  reason?: string;
  spec?: CaseSpec;
  hindsight?: boolean;
}

export function baselineOptions(bundle: ReplayBundle, s: Scenario, saved: SavedScenario[]): BaselineOption[] {
  const m = bundle.manifest;
  const policy = findPolicy(bundle, s.policy);
  const defaults = defaultParams(m);
  const options: BaselineOption[] = [
    {
      id: "default-params",
      label: "Snapshot parameters",
      group: "Same shop-floor & financial model",
      description: `Same shop-floor model, prices and forecaster, with the snapshot's parameters (${defaults.slots} bays, ${defaults.regularSlots} regular, ${Math.round(100 * defaults.regularRisk)}% / ${Math.round(100 * defaults.urgentRisk)}% thresholds, cap ${defaults.budget ?? "∞"}).`,
      available: true,
      spec: { config: scenarioConfig(s, defaults), policy, modelIndex: modelIndex(bundle, s.model) },
    },
    {
      id: "age-model",
      label: "Age-only forecast",
      group: "Same shop-floor & financial model",
      description: "Same parameters, but dispatch uses the naive age-only forecast instead of the selected model.",
      available: s.model !== "age_risk",
      reason: s.model === "age_risk" ? "The selected forecaster is already age-only." : undefined,
      spec: { config: scenarioConfig(s), policy, modelIndex: modelIndex(bundle, "age_risk") },
    },
  ];
  for (const name of sameSchedulePolicies(bundle, s.policy)) {
    if (name === s.policy) continue;
    const other = findPolicy(bundle, name);
    const { dispatch, reservation } = decompose(name);
    options.push({
      id: `policy:${name}`,
      label: policyChoiceLabel(name),
      group: "Other dispatch / reservation, same parameters",
      description: `${DISPATCH_LABELS[dispatch]} with ${RESERVATION_LABELS[reservation].toLowerCase()}: same schedule, prices, forecaster and parameters${other.reserved && !(s.params.regularSlots >= 1 && s.params.regularSlots < s.params.slots) ? " (70% of bays regular)" : ""}.`,
      available: true,
      spec: { config: scenarioConfig(s, paramsFor(other, s.params)), policy: other, modelIndex: modelIndex(bundle, s.model) },
    });
  }
  for (const ref of m.reference_policies) {
    options.push({
      id: `ref:${ref.name}` as BaselineId,
      label: POLICY_LABELS[ref.name].replace(" (no forecast)", ""),
      group: "No-forecast benchmarks (rolling / shared, same bays)",
      description:
        ref.name === "run_to_failure"
          ? "Serve only failed engines. A benchmark dispatch rule, not an alternative shop model."
          : ref.name === "all_oldest"
            ? "Fill free bays with the oldest operating engines, no forecast."
            : "Seeded lottery among operating engines for each dispatch, no forecast.",
      available: true,
      spec: { config: scenarioConfig(s), policy: ref, modelIndex: null },
    });
  }
  options.push({
    id: "hindsight",
    label: "Hindsight cost lower bound",
    group: "Bounds",
    description:
      "LP relaxation with perfect knowledge of future failures and realized durations. A cost lower bound only — not a policy, schedule or failure count.",
    available: hindsightApplies(policy),
    reason: hindsightApplies(policy)
      ? undefined
      : "Valid only for rolling, shared-bay dispatch without grounding.",
    hindsight: true,
  });
  for (const item of saved) {
    const comparable = sameLens(item.scenario, s);
    options.push({
      id: `saved:${item.id}`,
      label: item.name,
      group: "My saved scenarios",
      description: `${POLICY_LABELS[item.scenario.policy]} · ${MODEL_SHORT[item.scenario.model]} · ${item.scenario.params.slots} bays`,
      available: comparable,
      reason: comparable
        ? undefined
        : "Different service schedule, assumptions or prices — alternative views of reality are not compared.",
      spec: comparable
        ? {
            config: scenarioConfig(item.scenario),
            policy: findPolicy(bundle, item.scenario.policy),
            modelIndex: modelIndex(bundle, item.scenario.model),
          }
        : undefined,
    });
  }
  return options;
}

/** Human summary of the effective parameters a policy actually uses. */
export function describeParams(policy: Policy, p: Params): string {
  const parts = [`${p.slots} bays`];
  if (policy.reserved) parts.push(`${p.regularSlots} regular / ${p.slots - p.regularSlots} reserved`);
  if (policy.preventive_rule === "risk") parts.push(`regular risk ≥ ${(100 * p.regularRisk).toFixed(0)}%`);
  if (policy.ground_high_risk) parts.push(`ground at ≥ ${(100 * p.urgentRisk).toFixed(0)}%`);
  if (policy.preventive_rule === "optimize") parts.push(`spend cap ${p.budget ?? "∞"}`);
  return parts.join(" · ");
}

/** Operating engines already at or above a risk threshold at cycle 0: the backlog a policy inherits on a cold start. */
export function startBacklog(bundle: ReplayBundle, model: string, threshold: number): number {
  const { replay } = bundle;
  const n = replay.engineCount;
  const base = modelIndex(bundle, model) * replay.cyclesAvailable * n;
  let c = 0;
  for (let i = 0; i < n; i++) if (replay.risks[base + i] >= threshold) c++;
  return c;
}
