/** Run one configuration over paired duration draws and summarize like the CLI. */
import { Generator, drawDurations } from "./rng";
import { simulateMaintenance } from "./simulate";
import {
  type Costs,
  METRIC_KEYS,
  type Policy,
  type RawRun,
  type ReplayData,
  type RunMetrics,
  type SimConfig,
  type Summary,
} from "./types";

export function costBreakdown(run: RawRun, costs: Costs) {
  const down = run.failedWaitCycles + run.groundedWaitCycles + run.serviceCycles;
  const maintenance_cost = run.serviceCycles * costs.service + run.starts * costs.setup;
  const downtime_cost = down * costs.downtime;
  const failure_cost = run.failures * costs.failure;
  const idle_bay_cost = (run.idleRegularCycles + run.idleReservedCycles) * costs.idle;
  return {
    maintenance_cost,
    downtime_cost,
    failure_cost,
    idle_bay_cost,
    total_cost: maintenance_cost + downtime_cost + failure_cost + idle_bay_cost,
  };
}

export function runMetrics(
  run: RawRun,
  config: SimConfig,
  engineCount: number,
  replication: number,
): RunMetrics {
  const fleetCycles = config.cycles * engineCount;
  const down = run.failedWaitCycles + run.groundedWaitCycles + run.serviceCycles;
  const active = (100 * (fleetCycles - down)) / fleetCycles;
  return {
    replication,
    failures: run.failures,
    preventive_jobs: run.preventiveJobs,
    corrective_jobs: run.correctiveJobs,
    maintenance_completed: run.completed,
    high_risk_triggers: run.highRiskTriggers,
    waiting_failed_at_end: run.waitingFailedAtEnd,
    waiting_grounded_at_end: run.waitingGroundedAtEnd,
    in_service_at_end: run.starts - run.completed,
    down_cycles: down,
    active_cycles_pct: active,
    downtime_pct: (100 * down) / fleetCycles,
    failed_wait_cycles: run.failedWaitCycles,
    grounded_wait_cycles: run.groundedWaitCycles,
    service_cycles: run.serviceCycles,
    idle_regular_cycles: run.idleRegularCycles,
    idle_reserved_cycles: run.idleReservedCycles,
    bay_utilization_pct: (100 * run.serviceCycles) / (config.cycles * config.slots),
    ...costBreakdown(run, config.costs),
  };
}

export function summarize(runs: RunMetrics[]): Summary {
  const out = {} as Summary;
  for (const key of METRIC_KEYS) {
    out[key] = runs.reduce((acc, r) => acc + r[key], 0) / runs.length;
  }
  out.max_failures = Math.max(...runs.map((r) => r.failures));
  return out;
}

/** Duration draws are cached per (range, count, replications, seed). */
const drawCache = new Map<string, number[][]>();
export function cachedDraws(config: SimConfig, engineCount: number): number[][] {
  const key = `${config.minDuration}:${config.maxDuration}:${engineCount}:${config.replications}:${config.seed}`;
  let draws = drawCache.get(key);
  if (!draws) {
    draws = drawDurations(
      config.minDuration,
      config.maxDuration,
      engineCount,
      config.replications,
      config.seed,
    );
    if (drawCache.size > 32) drawCache.clear();
    drawCache.set(key, draws);
  }
  return draws;
}

export interface CaseResult {
  runs: RunMetrics[];
  summary: Summary;
}

/** Simulate a configuration for every paired draw (no job log retained). */
export function runCase(
  replay: ReplayData,
  config: SimConfig,
  policy: Policy,
  modelIndex: number | null,
): CaseResult {
  const draws = cachedDraws(config, replay.engineCount);
  const runs = draws.map((durations, r) => {
    const lottery =
      policy.preventive_rule === "random" ? new Generator([config.seed, r + 1]) : undefined;
    const raw = simulateMaintenance(replay, modelIndex, durations, config, policy, { lottery });
    return runMetrics(raw, config, replay.engineCount, r + 1);
  });
  return { runs, summary: summarize(runs) };
}

/** Simulate one replication with full job log and state trace. */
export function runDetailed(
  replay: ReplayData,
  config: SimConfig,
  policy: Policy,
  modelIndex: number | null,
  replication: number,
): RawRun {
  const draws = cachedDraws(config, replay.engineCount);
  const durations = draws[replication - 1];
  const lottery =
    policy.preventive_rule === "random" ? new Generator([config.seed, replication]) : undefined;
  return simulateMaintenance(replay, modelIndex, durations, config, policy, {
    lottery,
    trace: true,
  });
}

/** Mark rows not strictly dominated on every minimization objective. */
export function paretoMask(values: number[][]): boolean[] {
  const rounded = values.map((row) => row.map((v) => Math.round(v * 1e9) / 1e9));
  return rounded.map(
    (row) =>
      !rounded.some(
        (other) =>
          other.every((v, k) => v <= row[k]) && other.some((v, k) => v < row[k]),
      ),
  );
}
