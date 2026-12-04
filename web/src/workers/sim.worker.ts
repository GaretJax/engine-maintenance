/// <reference lib="webworker" />
/** Simulation worker: loads the frozen replay once, then runs cases and LP bounds. */
import loadHighs, { type Highs } from "highs";
import highsWasm from "highs/runtime?url";
import { type ReplayBundle, httpFetcher, loadReplayBundle } from "../data/bundle";
import { hindsightCostBound } from "../sim/hindsight";
import { cachedDraws, runCase } from "../sim/run";
import type { Policy, SimConfig } from "../sim/types";

export interface CaseItem {
  config: SimConfig;
  policy: Policy;
  modelIndex: number | null;
}

export type WorkerRequest =
  | { id: number; kind: "init"; base: string }
  | { id: number; kind: "cases"; items: CaseItem[] }
  | { id: number; kind: "hindsight"; config: SimConfig };

let bundle: Promise<ReplayBundle> | null = null;
let highs: Promise<Highs> | null = null;

const post = (message: unknown) => (self as unknown as Worker).postMessage(message);

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.kind === "init") {
      bundle = loadReplayBundle(httpFetcher(msg.base));
      await bundle;
      post({ id: msg.id, kind: "result", result: true });
      return;
    }
    if (!bundle) throw new Error("Worker not initialized.");
    const { replay } = await bundle;
    if (msg.kind === "cases") {
      const results = [];
      let last = performance.now();
      for (let k = 0; k < msg.items.length; k++) {
        const item = msg.items[k];
        results.push(runCase(replay, item.config, item.policy, item.modelIndex));
        if (performance.now() - last > 100) {
          post({ id: msg.id, kind: "progress", done: k + 1 });
          last = performance.now();
        }
      }
      post({ id: msg.id, kind: "result", result: results });
    } else if (msg.kind === "hindsight") {
      highs ??= loadHighs({ locateFile: () => highsWasm });
      const solver = await highs;
      const draws = cachedDraws(msg.config, replay.engineCount);
      const bounds = draws.map((d, r) => {
        const value = hindsightCostBound(solver, replay, d, msg.config);
        post({ id: msg.id, kind: "progress", done: r + 1 });
        return value;
      });
      post({ id: msg.id, kind: "result", result: bounds });
    }
  } catch (error) {
    post({ id: msg.id, kind: "error", error: String((error as Error)?.message ?? error) });
  }
};
