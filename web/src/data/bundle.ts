/** Types and loaders for the static bundle written by `engine-maintenance export-web`. */
import type { Policy, ReplayData } from "../sim/types";

export interface Table {
  columns: string[];
  data: unknown[][];
}

export type Row = Record<string, unknown>;

/** Convert a column-oriented table to row objects. */
export function rows<T = Row>(table: Table): T[] {
  const n = table.data[0]?.length ?? 0;
  const out: T[] = [];
  for (let r = 0; r < n; r++) {
    const row: Row = {};
    table.columns.forEach((c, k) => (row[c] = table.data[k][r]));
    out.push(row as T);
  }
  return out;
}

export interface ModelInfo {
  risk: string;
  rul: string;
  label: string;
}

export interface ScenarioDefaults {
  cycles: number;
  review_interval: number;
  slots: number;
  regular_percent: number;
  failure_overhead: number;
  min_duration: number;
  max_duration: number;
  urgent_risk: number;
  regular_risk: number;
  weekend_days: number;
  preventive_budget_per_dispatch: number | null;
  regular_slots: number;
  costs: { service: number; downtime: number; failure: number; idle: number; setup: number };
}

export interface Manifest {
  version: number;
  generated_at: string;
  risk_horizon: number;
  seed: number;
  replications: number;
  cycles_available: number;
  engine_count: number;
  models: ModelInfo[];
  policies: Policy[];
  reference_policies: Policy[];
  scenario: ScenarioDefaults;
  search: {
    bays: number[];
    regular_percents: number[];
    regular_risks: number[];
    urgent_risks: number[];
  } | null;
  sweep_model: string;
  sweep_objectives: string[];
  limitation: string;
  arrays: {
    risks: { file: string; shape: [number, number, number] };
    rul: { file: string; shape: [number, number, number] };
    histories: {
      file: string;
      columns: string[];
      rows: number;
      offsets: number[];
      lengths: number[];
    };
  };
}

export interface EngineRow {
  subset: string;
  engine_id: number;
  start_age: number;
  failure_at: number;
}

export interface ReplayBundle {
  manifest: Manifest;
  engines: EngineRow[];
  referenceDraws: number[][];
  replay: ReplayData;
  rul: Float32Array;
}

export type Fetcher = {
  json: <T>(path: string) => Promise<T>;
  buffer: (path: string) => Promise<ArrayBuffer>;
};

export function httpFetcher(base: string): Fetcher {
  const url = (p: string) => `${base.replace(/\/$/, "")}/${p}`;
  return {
    json: async (p) => {
      const res = await fetch(url(p));
      if (!res.ok) throw new Error(`Failed to load ${p}: ${res.status}`);
      return res.json();
    },
    buffer: async (p) => {
      // Some static hosts only serve standard web media types; the preview build
      // also ships each binary array as `<name>.wasm`, tried when the plain name fails.
      let res = await fetch(url(p)).catch(() => null);
      if (!res?.ok) res = await fetch(url(`${p}.wasm`)).catch(() => null);
      if (!res?.ok) throw new Error(`Failed to load ${p}: ${res?.status ?? "network error"}`);
      return res.arrayBuffer();
    },
  };
}

export async function loadReplayBundle(fetcher: Fetcher): Promise<ReplayBundle> {
  const [manifest, replayJson, riskBuf, rulBuf] = await Promise.all([
    fetcher.json<Manifest>("manifest.json"),
    fetcher.json<{ engines: Table; reference_draws: number[][] }>("replay.json"),
    fetcher.buffer("risks.f64"),
    fetcher.buffer("rul.f32"),
  ]);
  const engines = rows<EngineRow>(replayJson.engines);
  const [, T, n] = manifest.arrays.risks.shape;
  const replay: ReplayData = {
    engineCount: n,
    cyclesAvailable: T,
    failureAt: Int32Array.from(engines.map((e) => e.failure_at)),
    startAge: Int32Array.from(engines.map((e) => e.start_age)),
    modelKeys: manifest.models.map((m) => m.risk),
    risks: new Float64Array(riskBuf),
  };
  return {
    manifest,
    engines,
    referenceDraws: replayJson.reference_draws,
    replay,
    rul: new Float32Array(rulBuf),
  };
}
