/** Loads the replay bundle once, owns the worker pool, and caches report tables. */
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { SimPool } from "../workers/pool";
import { type ReplayBundle, type Row, type Table, httpFetcher, loadReplayBundle, rows } from "./bundle";

export const DATA_BASE = new URL("data/", document.baseURI).href;
const fetcher = httpFetcher(DATA_BASE);

interface DataValue {
  bundle: ReplayBundle;
  pool: SimPool;
}

const Ctx = createContext<DataValue | null>(null);

export function DataProvider({ children, fallback }: { children: ReactNode; fallback: (error?: string) => ReactNode }) {
  const [value, setValue] = useState<DataValue | null>(null);
  const [error, setError] = useState<string>();
  useEffect(() => {
    loadReplayBundle(fetcher)
      .then((bundle) => setValue({ bundle, pool: new SimPool(DATA_BASE, bundle) }))
      .catch((e) => setError(String(e?.message ?? e)));
  }, []);
  if (!value) return <>{fallback(error)}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useData(): DataValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("DataProvider missing");
  return v;
}

const tableCache = new Map<string, Promise<Row[]>>();
const jsonCache = new Map<string, Promise<unknown>>();

export function loadTable<T = Row>(name: string): Promise<T[]> {
  let p = tableCache.get(name);
  if (!p) {
    p = fetcher.json<Table>(`tables/${name}.json`).then((t) => rows(t));
    tableCache.set(name, p);
  }
  return p as Promise<T[]>;
}

export function loadJson<T>(path: string): Promise<T> {
  let p = jsonCache.get(path);
  if (!p) {
    p = fetcher.json<T>(path);
    jsonCache.set(path, p);
  }
  return p as Promise<T>;
}

/** React hook: `undefined` while loading. */
export function useTable<T = Row>(name: string): T[] | undefined {
  const [data, setData] = useState<T[]>();
  useEffect(() => {
    let live = true;
    loadTable<T>(name).then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, [name]);
  return data;
}

export function useJson<T>(path: string): T | undefined {
  const [data, setData] = useState<T>();
  useEffect(() => {
    let live = true;
    loadJson<T>(path).then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, [path]);
  return data;
}

let historyPromise: Promise<Float32Array> | null = null;
/** Lazily loads the replay engines' sensor histories (≈5 MB). */
export function useHistories(): Float32Array | undefined {
  const [data, setData] = useState<Float32Array>();
  useEffect(() => {
    let live = true;
    historyPromise ??= fetcher.buffer("histories.f32").then((b) => new Float32Array(b));
    historyPromise.then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, []);
  return data;
}
