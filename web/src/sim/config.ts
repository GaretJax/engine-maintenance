/** Build simulator configurations from the exported default scenario. */
import type { Manifest } from "../data/bundle";
import type { Assumptions, Costs, Params, Policy, SimConfig } from "./types";

export function defaultAssumptions(manifest: Manifest): Assumptions {
  const s = manifest.scenario;
  return {
    cycles: s.cycles,
    reviewInterval: s.review_interval,
    minDuration: s.min_duration,
    maxDuration: s.max_duration,
    failureOverhead: s.failure_overhead,
    weekendDays: s.weekend_days,
    replications: manifest.replications,
    seed: manifest.seed,
  };
}

export function defaultCosts(manifest: Manifest): Costs {
  return { ...manifest.scenario.costs };
}

export function defaultParams(manifest: Manifest): Params {
  const s = manifest.scenario;
  return {
    slots: s.slots,
    regularSlots: s.regular_slots,
    regularRisk: s.regular_risk,
    urgentRisk: s.urgent_risk,
    budget: s.preventive_budget_per_dispatch,
  };
}

export function buildConfig(a: Assumptions, costs: Costs, p: Params): SimConfig {
  return { ...a, ...p, costs };
}

/** Which shop-floor parameters a policy actually uses. */
export function applicableParams(policy: Policy) {
  return {
    regularSplit: policy.reserved,
    regularRisk: policy.preventive_rule === "risk",
    urgentRisk: policy.ground_high_risk,
    budget: policy.preventive_rule === "optimize",
  };
}

/** Validate assumptions/params the way the Python dataclass does; returns messages. */
export function validateConfig(config: SimConfig, policy: Policy, cyclesAvailable: number): string[] {
  const errors: string[] = [];
  const int = (v: number) => Number.isInteger(v);
  if (!int(config.cycles) || config.cycles < 1) errors.push("Replay length must be a positive integer.");
  if (config.cycles > cyclesAvailable)
    errors.push(`Replay length is limited to ${cyclesAvailable} cycles (exported probabilities).`);
  if (!int(config.reviewInterval) || config.reviewInterval < 1) errors.push("Review interval must be ≥ 1.");
  if (!int(config.slots) || config.slots < 1) errors.push("At least one bay is required.");
  if (!int(config.minDuration) || config.minDuration < 1) errors.push("Minimum duration must be ≥ 1.");
  if (config.minDuration > config.maxDuration) errors.push("Minimum duration must not exceed maximum.");
  if (config.failureOverhead < 0) errors.push("Failure overhead must be ≥ 0.");
  if (config.weekendDays < 0 || config.weekendDays > 7) errors.push("Weekend days must be 0–7.");
  if (!(0 <= config.regularRisk && config.regularRisk <= config.urgentRisk && config.urgentRisk <= 1))
    errors.push("Expected 0 ≤ regular risk ≤ urgent risk ≤ 1.");
  if (config.replications < 1) errors.push("At least one replication is required.");
  if (policy.reserved && !(config.regularSlots >= 1 && config.regularSlots < config.slots))
    errors.push("Reserved policies need at least one regular and one reserved bay.");
  if (config.budget !== null && config.budget < 0) errors.push("Spending cap must be ≥ 0.");
  for (const [k, v] of Object.entries(config.costs)) {
    if (!(v >= 0 && Number.isFinite(v))) errors.push(`Price "${k}" must be a finite, nonnegative number.`);
  }
  return errors;
}
