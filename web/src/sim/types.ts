/** Scenario, policy, and result types shared by the simulator and the UI. */

export type PreventiveRule = "risk" | "optimize" | "oldest" | "none" | "random";

export interface Policy {
  name: string;
  batch: boolean;
  reserved: boolean;
  ground_high_risk: boolean;
  preventive_rule: PreventiveRule;
}

/** Financial model: illustrative, dimensionless rates. */
export interface Costs {
  service: number; // per occupied bay-cycle
  downtime: number; // per down aircraft-cycle
  failure: number; // per observed failure
  idle: number; // per idle bay-cycle
  setup: number; // per job start
}

/** Fixed scenario assumptions (part of the shop-floor model, not optimized). */
export interface Assumptions {
  cycles: number;
  reviewInterval: number;
  minDuration: number;
  maxDuration: number;
  failureOverhead: number;
  weekendDays: number;
  replications: number;
  seed: number;
}

/** Shop-floor parameters: the variables to compare and optimize. */
export interface Params {
  slots: number;
  /** Whole regular bays in reserved policies (shared policies use all bays). */
  regularSlots: number;
  regularRisk: number;
  urgentRisk: number;
  /** `null` means unlimited. */
  budget: number | null;
}

export interface SimConfig extends Assumptions, Params {
  costs: Costs;
}

export const EngineState = {
  Operating: 0,
  Failed: 1,
  Grounded: 2,
  InBay: 3,
  Protected: 4,
} as const;
export type EngineStateCode = (typeof EngineState)[keyof typeof EngineState];

export interface Job {
  engine: number;
  bay: number;
  reserved: boolean;
  reason: "preventive" | "high-risk" | "failed";
  start: number;
  end: number;
}

export interface RunCounters {
  failures: number;
  highRiskTriggers: number;
  failedWaitCycles: number;
  groundedWaitCycles: number;
  serviceCycles: number;
  idleRegularCycles: number;
  idleReservedCycles: number;
  completed: number;
  waitingFailedAtEnd: number;
  waitingGroundedAtEnd: number;
  preventiveJobs: number;
  correctiveJobs: number;
  starts: number;
}

export interface Trace {
  /** Engine state per cycle, row-major [tick][engine], ticks 0..cycles. */
  states: Uint8Array;
  /** Failure events (engine, tick) including those of already-waiting engines. */
  failureTicks: Int32Array;
  /** Grounding tick per engine, -1 if never grounded. */
  groundTicks: Int32Array;
}

export interface RawRun extends RunCounters {
  jobs: Job[];
  trace?: Trace;
}

/** One replication's metrics, mirroring `maintenance_runs.csv`. */
export interface RunMetrics {
  replication: number;
  failures: number;
  preventive_jobs: number;
  corrective_jobs: number;
  maintenance_completed: number;
  high_risk_triggers: number;
  waiting_failed_at_end: number;
  waiting_grounded_at_end: number;
  in_service_at_end: number;
  down_cycles: number;
  active_cycles_pct: number;
  downtime_pct: number;
  failed_wait_cycles: number;
  grounded_wait_cycles: number;
  service_cycles: number;
  idle_regular_cycles: number;
  idle_reserved_cycles: number;
  bay_utilization_pct: number;
  maintenance_cost: number;
  downtime_cost: number;
  failure_cost: number;
  idle_bay_cost: number;
  total_cost: number;
}

export type MetricKey = Exclude<keyof RunMetrics, "replication">;

export const METRIC_KEYS: MetricKey[] = [
  "failures",
  "preventive_jobs",
  "corrective_jobs",
  "maintenance_completed",
  "high_risk_triggers",
  "waiting_failed_at_end",
  "waiting_grounded_at_end",
  "in_service_at_end",
  "down_cycles",
  "active_cycles_pct",
  "downtime_pct",
  "failed_wait_cycles",
  "grounded_wait_cycles",
  "service_cycles",
  "idle_regular_cycles",
  "idle_reserved_cycles",
  "bay_utilization_pct",
  "maintenance_cost",
  "downtime_cost",
  "failure_cost",
  "idle_bay_cost",
  "total_cost",
];

export type Summary = Record<MetricKey, number> & { max_failures: number };

/** Replay inputs: frozen fleet and per-cycle probabilities. */
export interface ReplayData {
  engineCount: number;
  cyclesAvailable: number;
  failureAt: Int32Array;
  startAge: Int32Array;
  modelKeys: string[];
  /** [model][elapsed][engine] float64; NaN where not operating. */
  risks: Float64Array;
}

export function jobDuration(config: SimConfig, base: number, failed: boolean): number {
  const duration = failed ? base + config.failureOverhead : base;
  return duration + Math.floor((duration * config.weekendDays + 6) / 7);
}

/** Mean occupied cycles under the uniform base distribution (Python formula). */
export function meanJobDuration(config: SimConfig, failed: boolean): number {
  const size = config.maxDuration - config.minDuration + 1;
  let total = 0;
  for (
    let first = config.minDuration;
    first < config.minDuration + Math.min(7, size);
    first++
  ) {
    const count = 1 + Math.floor((config.maxDuration - first) / 7);
    total += count * jobDuration(config, first, failed);
    total += ((7 + config.weekendDays) * count * (count - 1)) / 2;
  }
  return total / size;
}

/** Effective regular bays for a policy. */
export function regularBays(config: Params, policy: Policy): number {
  return policy.reserved ? config.regularSlots : config.slots;
}

/** `floor(slots × percent / 100)`, the CLI/TOML mapping. */
export function regularFromPercent(slots: number, percent: number): number {
  return Math.floor((slots * percent) / 100);
}
