/**
 * Port of `engine_maintenance.maintenance.simulate_maintenance`.
 *
 * The order of operations per cycle mirrors the Python library exactly:
 * completions → observed failures → (endpoint stop) → high-risk grounding →
 * on dispatch cycles: grounded jobs (reserved bays first), ordinary preventive
 * starts in regular bays, failed jobs in any remaining bays → accounting.
 * Optionally records a per-cycle engine-state trace for visualization.
 */
import { choosePreventiveStarts } from "./dispatch";
import type { Generator } from "./rng";
import {
  EngineState,
  type Job,
  type Policy,
  type RawRun,
  type ReplayData,
  type SimConfig,
  jobDuration,
  meanJobDuration,
  regularBays,
} from "./types";

export interface SimulateOptions {
  lottery?: Generator;
  trace?: boolean;
}

export function simulateMaintenance(
  replay: ReplayData,
  modelIndex: number | null,
  durations: ArrayLike<number>,
  config: SimConfig,
  policy: Policy,
  options: SimulateOptions = {},
): RawRun {
  const n = replay.engineCount;
  const optimize = policy.preventive_rule === "optimize";
  const useRisk = policy.preventive_rule === "risk" || optimize;
  if (optimize && policy.batch) {
    throw new Error("Optimized dispatch requires rolling service starts.");
  }
  if (!n || durations.length !== n) {
    throw new Error("Expected a nonempty fleet and one duration per engine.");
  }
  if (useRisk && modelIndex === null) {
    throw new Error("Risk-based dispatch needs a forecast model.");
  }
  if (policy.preventive_rule === "random" && !options.lottery) {
    throw new Error("Random slots requires a random generator.");
  }
  for (let i = 0; i < n; i++) {
    if (durations[i] < config.minDuration || durations[i] > config.maxDuration) {
      throw new Error("A sampled duration is outside the configured bounds.");
    }
  }
  if (policy.ground_high_risk && !(policy.reserved && useRisk)) {
    throw new Error("High-risk grounding requires reserved bays and risk scores.");
  }
  const slots = config.slots;
  const regular = regularBays(config, policy);
  if (regular < 0 || regular > slots) throw new Error("Invalid regular bay count.");

  const failureAt = replay.failureAt;
  const startAge = replay.startAge;
  const T = replay.cyclesAvailable;
  const riskBase = modelIndex === null ? 0 : modelIndex * T * n;
  const risks = replay.risks;

  const bayEngine = new Int32Array(slots).fill(-1);
  const bayFinish = new Int32Array(slots);
  const states = new Uint8Array(n); // all Operating
  const groundTimes = new Int32Array(n);
  const groundRisks = new Float64Array(n);
  const jobs: Job[] = [];
  let failures = 0;
  let triggers = 0;
  let failedWait = 0;
  let groundedWait = 0;
  let busy = 0;
  let idleRegular = 0;
  let idleReserved = 0;
  let completed = 0;
  let preventiveJobs = 0;
  let correctiveJobs = 0;

  const preventiveEstimate = optimize ? config.costs.service * meanJobDuration(config, false) : 0;
  const correctiveEstimate = optimize
    ? config.costs.failure + config.costs.service * meanJobDuration(config, true)
    : 0;

  const trace = options.trace
    ? {
        states: new Uint8Array((config.cycles + 1) * n),
        failureTicks: new Int32Array(n).fill(-1),
        groundTicks: new Int32Array(n).fill(-1),
      }
    : undefined;

  const start = (bay: number, i: number, tick: number, reason: Job["reason"]) => {
    const failed = reason === "failed";
    const base = policy.batch && !failed ? config.reviewInterval : durations[i];
    const duration = jobDuration(config, base, failed);
    bayEngine[bay] = i;
    bayFinish[bay] = tick + duration;
    states[i] = EngineState.InBay;
    jobs.push({ engine: i, bay, reserved: bay >= regular, reason, start: tick, end: tick + duration });
    if (failed) correctiveJobs++;
    else preventiveJobs++;
  };

  const risk = (tick: number, i: number) => risks[riskBase + tick * n + i];

  for (let tick = 0; tick <= config.cycles; tick++) {
    for (let bay = 0; bay < slots; bay++) {
      if (bayEngine[bay] >= 0 && bayFinish[bay] === tick) {
        states[bayEngine[bay]] = EngineState.Protected;
        bayEngine[bay] = -1;
        completed++;
      }
    }
    for (let i = 0; i < n; i++) {
      if (states[i] === EngineState.Operating && failureAt[i] === tick) {
        states[i] = EngineState.Failed;
        failures++;
        if (trace) trace.failureTicks[i] = tick;
      }
    }
    if (tick === config.cycles) {
      if (trace) trace.states.set(states, tick * n);
      break;
    }

    const operating: number[] = [];
    for (let i = 0; i < n; i++) if (states[i] === EngineState.Operating) operating.push(i);
    if (useRisk) {
      if (tick >= T && operating.length) {
        throw new Error("Replay is longer than the exported probabilities.");
      }
      for (const i of operating) {
        const p = risk(tick, i);
        if (!(p >= 0 && p <= 1)) {
          throw new Error("Every operating engine needs a probability in [0, 1].");
        }
      }
      if (policy.ground_high_risk) {
        for (const i of operating) {
          const p = risk(tick, i);
          if (p >= config.urgentRisk) {
            states[i] = EngineState.Grounded;
            groundTimes[i] = tick;
            groundRisks[i] = p;
            triggers++;
            if (trace) trace.groundTicks[i] = tick;
          }
        }
      }
    }

    if (!policy.batch || tick % config.reviewInterval === 0) {
      const failed: number[] = [];
      const grounded: number[] = [];
      for (let i = 0; i < n; i++) {
        if (states[i] === EngineState.Failed) failed.push(i);
        else if (states[i] === EngineState.Grounded) grounded.push(i);
      }
      failed.sort((a, b) => failureAt[a] - failureAt[b] || a - b);
      grounded.sort(
        (a, b) => groundRisks[b] - groundRisks[a] || groundTimes[a] - groundTimes[b] || a - b,
      );
      let freeRegular: number[] = [];
      const freeReserved: number[] = [];
      for (let bay = 0; bay < regular; bay++) if (bayEngine[bay] < 0) freeRegular.push(bay);
      for (let bay = regular; bay < slots; bay++) if (bayEngine[bay] < 0) freeReserved.push(bay);

      const groundBays = [...freeReserved, ...freeRegular];
      for (let k = 0; k < Math.min(groundBays.length, grounded.length); k++) {
        start(groundBays[k], grounded[k], tick, "high-risk");
      }
      freeRegular = freeRegular.filter((bay) => bayEngine[bay] < 0);

      let preventive: number[] = [];
      if (useRisk && optimize) {
        const candidates = operating.filter((i) => states[i] === EngineState.Operating);
        if (freeRegular.length && candidates.length) {
          const probs = candidates.map((i) => risk(tick, i));
          const costs = new Float64Array(candidates.length).fill(preventiveEstimate);
          const selected = choosePreventiveStarts(
            probs,
            costs,
            correctiveEstimate,
            freeRegular.length,
            config.budget,
          );
          preventive = selected.map((k) => candidates[k]);
        }
      } else if (useRisk) {
        preventive = operating
          .filter((i) => states[i] === EngineState.Operating && risk(tick, i) >= config.regularRisk)
          .sort((a, b) => risk(tick, b) - risk(tick, a) || a - b);
      } else if (policy.preventive_rule === "random" && options.lottery) {
        preventive = options.lottery.permutation(operating);
      } else if (policy.preventive_rule === "oldest") {
        preventive = operating.slice().sort((a, b) => startAge[b] - startAge[a] || a - b);
      }
      for (let k = 0; k < Math.min(freeRegular.length, preventive.length); k++) {
        start(freeRegular[k], preventive[k], tick, "preventive");
      }
      const remaining = [...freeReserved, ...freeRegular].filter((bay) => bayEngine[bay] < 0);
      for (let k = 0; k < Math.min(remaining.length, failed.length); k++) {
        start(remaining[k], failed[k], tick, "failed");
      }
    }

    for (let i = 0; i < n; i++) {
      const s = states[i];
      if (s === EngineState.Failed) failedWait++;
      else if (s === EngineState.Grounded) groundedWait++;
      else if (s === EngineState.InBay) busy++;
    }
    for (let bay = 0; bay < slots; bay++) {
      if (bayEngine[bay] < 0) {
        if (bay < regular) idleRegular++;
        else idleReserved++;
      }
    }
    if (trace) trace.states.set(states, tick * n);
  }

  let waitingFailed = 0;
  let waitingGrounded = 0;
  for (let i = 0; i < n; i++) {
    if (states[i] === EngineState.Failed) waitingFailed++;
    else if (states[i] === EngineState.Grounded) waitingGrounded++;
  }
  return {
    jobs,
    trace,
    failures,
    highRiskTriggers: triggers,
    failedWaitCycles: failedWait,
    groundedWaitCycles: groundedWait,
    serviceCycles: busy,
    idleRegularCycles: idleRegular,
    idleReservedCycles: idleReserved,
    completed,
    waitingFailedAtEnd: waitingFailed,
    waitingGroundedAtEnd: waitingGrounded,
    preventiveJobs,
    correctiveJobs,
    starts: jobs.length,
  };
}
