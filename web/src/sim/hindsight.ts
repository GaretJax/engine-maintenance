/**
 * Port of `hindsight_cost_bound`: an LP relaxation using actual future failure
 * times and the paired realized durations. Its value is an optimistic cost
 * lower bound for rolling shared-bay dispatch without grounding. It is not a
 * feasible schedule, and its failures/availability are meaningless.
 */
import type { Highs } from "highs";
import { type ReplayData, type SimConfig, jobDuration } from "./types";

export function hindsightCostBound(
  highs: Highs,
  replay: ReplayData,
  durations: ArrayLike<number>,
  config: SimConfig,
): number {
  const n = replay.engineCount;
  const horizon = config.cycles;
  const costs = config.costs;
  let baseline = costs.idle * config.slots * horizon;
  const occupiedRate = costs.service + costs.downtime - costs.idle;
  const objective: number[] = [];
  const indices: number[] = [];
  const starts: number[] = [0];
  for (let i = 0; i < n; i++) {
    const failureAt = replay.failureAt[i];
    const base = durations[i];
    const noJob = failureAt <= horizon ? costs.failure + costs.downtime * (horizon - failureAt) : 0;
    baseline += noJob;
    for (let tick = 0; tick < horizon; tick++) {
      const failed = tick >= failureAt;
      const occupied = Math.min(horizon - tick, jobDuration(config, base, failed));
      const waiting = failed ? tick - failureAt : 0;
      const delta =
        costs.setup +
        costs.failure * (failed ? 1 : 0) +
        costs.downtime * waiting +
        occupiedRate * occupied -
        noJob;
      if (delta >= 0) continue;
      objective.push(delta);
      indices.push(i);
      for (let k = n + tick; k < n + tick + occupied; k++) indices.push(k);
      starts.push(indices.length);
    }
  }
  if (!objective.length) return baseline;
  const numCols = objective.length;
  const numRows = n + horizon;
  const rowUpper = new Float64Array(numRows);
  rowUpper.fill(1, 0, n);
  rowUpper.fill(config.slots, n);
  const model = highs.createModel({
    numCols,
    numRows,
    colCost: Float64Array.from(objective),
    colLower: new Float64Array(numCols),
    colUpper: new Float64Array(numCols).fill(highs.infinity),
    rowLower: new Float64Array(numRows).fill(-highs.infinity),
    rowUpper,
    matrix: {
      format: "csc",
      numRows,
      numCols,
      starts: Int32Array.from(starts),
      indices: Int32Array.from(indices),
      values: new Float64Array(indices.length).fill(1),
    },
  } as Parameters<Highs["createModel"]>[0]);
  try {
    model.options.set({ output_flag: false });
    model.run();
    const status = model.getModelStatus();
    if (status !== highs.constants.modelStatus.optimal) {
      throw new Error(`Could not compute the hindsight cost bound (status ${status}).`);
    }
    return Math.max(0, baseline + model.getObjectiveValue());
  } finally {
    model.dispose();
  }
}
