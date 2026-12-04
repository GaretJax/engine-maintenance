/** A small pool of simulation workers with chunked scheduling, progress, and cancellation. */
import loadHighs, { type Highs } from "highs";
import highsWasm from "highs/runtime?url";
import type { ReplayBundle } from "../data/bundle";
import { hindsightCostBound } from "../sim/hindsight";
import { type CaseResult, cachedDraws, runCase } from "../sim/run";
import type { SimConfig } from "../sim/types";
import type { CaseItem, WorkerRequest } from "./sim.worker";

export type { CaseItem };

type Pending = {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onProgress?: (done: number) => void;
};

class SimWorker {
  readonly worker: Worker;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  ready: Promise<unknown>;

  constructor(base: string) {
    this.worker = new Worker(new URL("./sim.worker.ts", import.meta.url), { type: "module" });
    this.worker.onerror = (event) => {
      event.preventDefault?.();
      for (const p of this.pending.values()) p.reject(new Error("Worker failed to start."));
      this.pending.clear();
    };
    this.worker.onmessage = (event) => {
      const { id, kind } = event.data;
      const p = this.pending.get(id);
      if (!p) return;
      if (kind === "progress") p.onProgress?.(event.data.done);
      else {
        this.pending.delete(id);
        if (kind === "error") p.reject(new Error(event.data.error));
        else p.resolve(event.data.result);
      }
    };
    // Some hosts (sandboxed iframes, strict CSP) block module workers; time out and fall back.
    this.ready = Promise.race([
      this.request({ kind: "init", base }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Worker init timed out.")), 15000)),
    ]);
  }

  request<T>(body: WorkerRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never, onProgress?: (done: number) => void): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      this.worker.postMessage({ ...body, id });
    });
  }
}

export class CancelledError extends Error {
  constructor() {
    super("Cancelled");
  }
}

export interface RunOptions {
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

export class SimPool {
  private workers: SimWorker[] = [];
  private usable: Promise<SimWorker[]>;
  private highs: Promise<Highs> | null = null;
  fallback = false;

  constructor(
    base: string,
    private bundle: ReplayBundle,
    size = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)),
  ) {
    try {
      this.workers = Array.from({ length: size }, () => new SimWorker(base));
    } catch {
      this.workers = [];
    }
    this.usable = Promise.allSettled(this.workers.map((w) => w.ready)).then((settled) => {
      const ok = this.workers.filter((_, k) => settled[k].status === "fulfilled");
      this.fallback = ok.length === 0;
      return ok;
    });
  }

  get size() {
    return this.fallback ? 1 : Math.max(1, this.workers.length);
  }

  /** Main-thread path when workers are unavailable: chunked, yielding to keep the UI alive. */
  private async runLocal(items: CaseItem[], options: RunOptions): Promise<CaseResult[]> {
    const results: CaseResult[] = [];
    let last = performance.now();
    for (const item of items) {
      if (options.signal?.aborted) throw new CancelledError();
      results.push(runCase(this.bundle.replay, item.config, item.policy, item.modelIndex));
      if (performance.now() - last > 40) {
        options.onProgress?.(results.length, items.length);
        await tick();
        last = performance.now();
      }
    }
    options.onProgress?.(results.length, items.length);
    return results;
  }

  /** Run many cases in parallel; results are returned in input order. */
  async runCases(items: CaseItem[], options: RunOptions = {}): Promise<CaseResult[]> {
    const total = items.length;
    const results = new Array<CaseResult>(total);
    if (!total) return results;
    const workers = await this.usable;
    if (!workers.length) return this.runLocal(items, options);
    const chunkSize = Math.max(1, Math.min(40, Math.ceil(total / (workers.length * 6))));
    const chunks: [number, CaseItem[]][] = [];
    for (let s = 0; s < total; s += chunkSize) chunks.push([s, items.slice(s, s + chunkSize)]);
    const partial = new Map<number, number>();
    let finished = 0;
    const report = () => {
      let done = finished;
      for (const v of partial.values()) done += v;
      options.onProgress?.(done, total);
    };
    let next = 0;
    const loop = async (w: SimWorker) => {
      await w.ready;
      while (next < chunks.length) {
        if (options.signal?.aborted) throw new CancelledError();
        const [start, chunk] = chunks[next++];
        const out = await w.request<CaseResult[]>({ kind: "cases", items: chunk }, (done) => {
          partial.set(start, done);
          report();
        });
        partial.delete(start);
        finished += chunk.length;
        out.forEach((r, k) => (results[start + k] = r));
        report();
      }
    };
    await Promise.all(workers.map(loop));
    if (options.signal?.aborted) throw new CancelledError();
    return results;
  }

  /** Hindsight LP bound per paired draw (rolling/shared without grounding only). */
  async hindsight(config: SimConfig, onProgress?: (done: number) => void): Promise<number[]> {
    const workers = await this.usable;
    if (workers.length) return workers[0].request<number[]>({ kind: "hindsight", config }, onProgress);
    this.highs ??= loadHighs({ locateFile: () => highsWasm });
    const solver = await this.highs;
    const draws = cachedDraws(config, this.bundle.replay.engineCount);
    const out: number[] = [];
    for (const d of draws) {
      out.push(hindsightCostBound(solver, this.bundle.replay, d, config));
      onProgress?.(out.length);
      await tick();
    }
    return out;
  }
}
