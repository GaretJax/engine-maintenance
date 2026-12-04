/**
 * The browser simulator must reproduce the Python CLI snapshot exactly:
 * duration draws, the random-slots lottery, all 570 ordinary replay runs, the
 * job log, all 7,760 sweep runs, and the hindsight LP bound.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import loadHighs from "highs";
import { beforeAll, describe, expect, it } from "vitest";
import { type Fetcher, type ReplayBundle, type Table, loadReplayBundle, rows } from "../src/data/bundle";
import { buildConfig, defaultAssumptions, defaultCosts, defaultParams } from "../src/sim/config";
import { hindsightCostBound } from "../src/sim/hindsight";
import { Generator, drawDurations } from "../src/sim/rng";
import { cachedDraws, runCase, runDetailed } from "../src/sim/run";
import { type Policy, type SimConfig, regularFromPercent } from "../src/sim/types";

const dataDir = resolve(__dirname, "../public/data");
const fixtures = resolve(__dirname, "fixtures");
const fetcher: Fetcher = {
  json: async (p) => JSON.parse(readFileSync(resolve(dataDir, p), "utf8")),
  buffer: async (p) => {
    const b = readFileSync(resolve(dataDir, p));
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  },
};
const table = (name: string) => rows(JSON.parse(readFileSync(resolve(dataDir, "tables", name), "utf8")) as Table);
const fixture = JSON.parse(readFileSync(resolve(fixtures, "rng_and_lp.json"), "utf8"));

let bundle: ReplayBundle;
let base: SimConfig;
let allPolicies: Policy[];
beforeAll(async () => {
  bundle = await loadReplayBundle(fetcher);
  const m = bundle.manifest;
  base = buildConfig(defaultAssumptions(m), defaultCosts(m), defaultParams(m));
  allPolicies = [...m.policies, ...m.reference_policies];
});

describe("NumPy-compatible RNG", () => {
  it("reproduces integer draws for several seeds and ranges", () => {
    for (const c of fixture.durations) {
      expect(drawDurations(c.low, c.high, 50, 3, c.seed)).toEqual(c.draws);
    }
  });
  it("reproduces Generator.permutation streams", () => {
    for (const c of fixture.permutations) {
      const g = new Generator([c.seed, c.replication]);
      const got = [0, 1, 5, 40, 132, 7].map((n) => g.permutation([...Array(n).keys()]));
      expect(got).toEqual(c.perms);
    }
  });
  it("reproduces the exported paired duration draws", () => {
    expect(cachedDraws(base, bundle.replay.engineCount)).toEqual(bundle.referenceDraws);
  });
});

describe("ordinary replay snapshot (maintenance_runs.csv)", () => {
  it("matches every (replication, model, policy) run", () => {
    const expected = table("maintenance_runs.json") as Record<string, number | string>[];
    const keys = [
      "failures", "preventive_jobs", "corrective_jobs", "maintenance_completed",
      "high_risk_triggers", "waiting_failed_at_end", "waiting_grounded_at_end",
      "down_cycles", "failed_wait_cycles", "grounded_wait_cycles", "service_cycles",
      "idle_regular_cycles", "idle_reserved_cycles",
    ] as const;
    const floats = ["active_cycles_pct", "bay_utilization_pct", "maintenance_cost", "downtime_cost", "failure_cost", "idle_bay_cost", "total_cost"] as const;
    let checked = 0;
    const cache = new Map<string, ReturnType<typeof runCase>>();
    for (const row of expected) {
      const policy = allPolicies.find((p) => p.name === row.policy)!;
      const modelIndex = row.model === "no_forecast" ? null : bundle.replay.modelKeys.indexOf(String(row.model));
      const key = `${row.policy}|${row.model}`;
      if (!cache.has(key)) cache.set(key, runCase(bundle.replay, base, policy, modelIndex));
      const got = cache.get(key)!.runs[Number(row.replication) - 1];
      for (const k of keys) expect(got[k], `${key} r${row.replication} ${k}`).toBe(row[k]);
      for (const k of floats) expect(got[k]).toBeCloseTo(Number(row[k]), 9);
      checked++;
    }
    expect(checked).toBe(570);
  });

  it("matches the replication-1 job log, bay by bay", () => {
    const jobs = JSON.parse(readFileSync(resolve(fixtures, "jobs_replication_1.json"), "utf8"));
    const n = jobs.policy.length;
    const groups = new Map<string, string[]>();
    for (let k = 0; k < n; k++) {
      const key = `${jobs.policy[k]}|${jobs.model[k]}`;
      const line = `${jobs.subset[k]}#${jobs.engine_id[k]} bay${jobs.bay[k]} ${jobs.bay_type[k]} ${jobs.reason[k]} ${jobs.start[k]}-${jobs.end[k]}`;
      groups.set(key, [...(groups.get(key) ?? []), line]);
    }
    for (const [key, lines] of groups) {
      const [policyName, model] = key.split("|");
      const policy = allPolicies.find((p) => p.name === policyName)!;
      const modelIndex = model === "no_forecast" ? null : bundle.replay.modelKeys.indexOf(model);
      const run = runDetailed(bundle.replay, base, policy, modelIndex, 1);
      const got = run.jobs.map((j) => {
        const e = bundle.engines[j.engine];
        return `${e.subset}#${e.engine_id} bay${j.bay} ${j.reserved ? "reserved" : "regular"} ${j.reason} ${j.start}-${j.end}`;
      });
      expect(got, key).toEqual(lines);
    }
  });
});

describe("exploratory sweep snapshot", () => {
  it("matches all sweep runs", () => {
    const summary = table("maintenance_sweep_summary.json") as Record<string, number | string | boolean | null>[];
    const runs = table("maintenance_sweep_runs.json") as Record<string, number>[];
    const byConfig = new Map<number, Record<string, number>[]>();
    for (const r of runs) byConfig.set(r.config_id, [...(byConfig.get(r.config_id) ?? []), r]);
    const model = bundle.replay.modelKeys.indexOf(bundle.manifest.sweep_model);
    for (const s of summary) {
      const policy = bundle.manifest.policies.find((p) => p.name === s.policy)!;
      const config: SimConfig = {
        ...base,
        slots: Number(s.slots),
        regularSlots: Number(s.regular_slots),
        regularRisk: s.regular_risk === null ? base.regularRisk : Number(s.regular_risk),
        urgentRisk: s.urgent_risk === null ? 1 : Number(s.urgent_risk),
      };
      const result = runCase(bundle.replay, config, policy, model);
      for (const expected of byConfig.get(Number(s.config_id))!) {
        const got = result.runs[expected.replication - 1];
        expect(got.failures).toBe(expected.failures);
        expect(got.in_service_at_end).toBe(expected.in_service_at_end);
        expect(got.waiting_failed_at_end + got.waiting_grounded_at_end).toBe(expected.waiting_at_end);
        expect(got.total_cost).toBeCloseTo(expected.total_cost, 9);
        expect(got.idle_bay_cost).toBeCloseTo(expected.idle_bay_cost, 9);
      }
      expect(result.summary.total_cost).toBeCloseTo(Number(s.total_cost), 9);
    }
    expect(summary.length).toBe(776);
  });

  it("maps TOML percentages to whole regular bays like the CLI", () => {
    expect(regularFromPercent(10, 70)).toBe(7);
    expect(regularFromPercent(7, 60)).toBe(4);
  });
});

describe("hindsight lower bound (HiGHS LP)", () => {
  it("matches the snapshot bounds and other prices", async () => {
    const highs = await loadHighs();
    const bounds = table("maintenance_hindsight_bound.json") as { replication: number; cost_lower_bound: number }[];
    const draws = cachedDraws(base, bundle.replay.engineCount);
    for (const b of bounds) {
      const got = hindsightCostBound(highs, bundle.replay, draws[b.replication - 1], base);
      expect(got).toBeCloseTo(b.cost_lower_bound, 4);
    }
    for (const c of fixture.hindsight) {
      const config = { ...base, slots: c.slots, cycles: c.cycles, costs: { ...base.costs, failure: c.failure, idle: c.idle } };
      const durations = drawDurations(config.minDuration, config.maxDuration, bundle.replay.engineCount, 1, 15774)[0];
      expect(hindsightCostBound(highs, bundle.replay, durations, config)).toBeCloseTo(c.bound, 4);
    }
  });
});
