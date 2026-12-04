/**
 * Global scenario selection plus the user's named scenario library.
 *
 * A *lens* = shop-floor model (service schedule + fixed assumptions) + financial
 * model (prices). Lenses are alternative views of reality and are never compared
 * with each other. Within a lens, the shop-floor policy (preventive dispatch and
 * bay reservation), the shop-floor parameters and the forecast model are the
 * variables to compare and optimize.
 */
import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import type { Assumptions, Costs, Params } from "../sim/types";
import type { RulKey } from "../tabs/ds/common";

export interface Scenario {
  policy: string;
  assumptions: Assumptions;
  costs: Costs;
  params: Params;
  model: string;
}

export interface SavedScenario {
  id: string;
  name: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  scenario: Scenario;
}

export type BaselineId =
  | "default-params"
  | "age-model"
  | "ref:run_to_failure"
  | "ref:all_oldest"
  | "ref:random_slots"
  | "hindsight"
  | `policy:${string}`
  | `saved:${string}`;

export type TabId =
  | "pipeline"
  | "project"
  | "dashboard"
  | "studio"
  | "landscape"
  | "optimizer"
  | "library"
  | "data"
  | "models"
  | "forecasts"
  | "snapshot"
  | "caveats";

interface State {
  ready: boolean;
  scenario: Scenario;
  defaults: Scenario | null;
  saved: SavedScenario[];
  activeSavedId: string | null;
  baseline: BaselineId;
  tab: TabId;
  /** Forecast models tab: the comparison overview or one model's section (not persisted). */
  modelView: "overview" | RulKey;
  replication: number;
  /** Simple view: hides advanced parameters, charts and pages, and uses plainer wording. */
  simple: boolean;
  setSimple: (v: boolean) => void;
  init: (defaults: Scenario) => void;
  setScenario: (patch: Partial<Scenario>) => void;
  setAssumptions: (patch: Partial<Assumptions>) => void;
  setCosts: (patch: Partial<Costs>) => void;
  setParams: (patch: Partial<Params>) => void;
  resetScenario: () => void;
  setBaseline: (b: BaselineId) => void;
  setTab: (t: TabId) => void;
  setModelView: (v: "overview" | RulKey) => void;
  setReplication: (r: number) => void;
  saveAs: (name: string, notes?: string) => string;
  updateSaved: (id: string) => void;
  renameSaved: (id: string, name: string, notes?: string) => void;
  deleteSaved: (id: string) => void;
  loadSaved: (id: string) => void;
  duplicateSaved: (id: string) => void;
  importSaved: (items: SavedScenario[]) => number;
}

/** localStorage can be absent or throw (private windows, blocked storage). */
const safeStorage: StateStorage = {
  getItem: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storage unavailable: keep working in memory */
    }
  },
  removeItem: (k) => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  },
};

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

/** Service schedule of a policy name: optimized dispatch always runs rolling. */
export const scheduleOf = (policy: string) => (policy.startsWith("batch") ? "batch" : "rolling");

export const lensKey = (s: Scenario) =>
  JSON.stringify([scheduleOf(s.policy), s.assumptions, s.costs]);

/** Pages that the simple view leaves out. */
export const HIDDEN_IN_SIMPLE: TabId[] = ["landscape", "optimizer", "snapshot", "caveats"];
export const tabVisible = (tab: TabId, simple: boolean) => !simple || !HIDDEN_IN_SIMPLE.includes(tab);

export const sameLens = (a: Scenario, b: Scenario) => lensKey(a) === lensKey(b);

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      ready: false,
      scenario: null as unknown as Scenario,
      defaults: null,
      saved: [],
      activeSavedId: null,
      baseline: "default-params",
      tab: "pipeline",
      modelView: "overview",
      replication: 1,
      simple: true,
      setSimple: (simple) => {
        set({ simple });
        const s = get();
        if (simple && !tabVisible(s.tab, true)) s.setTab("dashboard");
      },
      init: (defaults) =>
        set((s) => ({
          ready: true,
          defaults,
          // Keep a persisted working scenario if it is structurally valid.
          scenario: s.scenario && s.scenario.params && s.scenario.assumptions ? s.scenario : clone(defaults),
        })),
      setScenario: (patch) => set((s) => ({ scenario: { ...s.scenario, ...patch } })),
      setAssumptions: (patch) =>
        set((s) => ({ scenario: { ...s.scenario, assumptions: { ...s.scenario.assumptions, ...patch } } })),
      setCosts: (patch) =>
        set((s) => ({ scenario: { ...s.scenario, costs: { ...s.scenario.costs, ...patch } } })),
      setParams: (patch) =>
        set((s) => ({ scenario: { ...s.scenario, params: { ...s.scenario.params, ...patch } } })),
      resetScenario: () => {
        const d = get().defaults;
        if (d) set({ scenario: clone(d), activeSavedId: null });
      },
      setBaseline: (baseline) => set({ baseline }),
      setTab: (tab) => {
        set({ tab });
        try {
          history.replaceState(null, "", `#${tab}`);
        } catch {
          /* ignore */
        }
      },
      setModelView: (modelView) => {
        set({ modelView });
        if (get().tab !== "models") get().setTab("models");
      },
      setReplication: (replication) => set({ replication }),
      saveAs: (name, notes = "") => {
        const now = new Date().toISOString();
        const id = newId();
        set((s) => ({
          saved: [
            ...s.saved,
            { id, name: name.trim() || "Untitled scenario", notes, createdAt: now, updatedAt: now, scenario: clone(s.scenario) },
          ],
          activeSavedId: id,
        }));
        return id;
      },
      updateSaved: (id) =>
        set((s) => ({
          saved: s.saved.map((x) =>
            x.id === id ? { ...x, scenario: clone(s.scenario), updatedAt: new Date().toISOString() } : x,
          ),
        })),
      renameSaved: (id, name, notes) =>
        set((s) => ({
          saved: s.saved.map((x) =>
            x.id === id
              ? { ...x, name: name.trim() || x.name, notes: notes ?? x.notes, updatedAt: new Date().toISOString() }
              : x,
          ),
        })),
      deleteSaved: (id) =>
        set((s) => ({
          saved: s.saved.filter((x) => x.id !== id),
          activeSavedId: s.activeSavedId === id ? null : s.activeSavedId,
          baseline: s.baseline === `saved:${id}` ? "default-params" : s.baseline,
        })),
      loadSaved: (id) => {
        const item = get().saved.find((x) => x.id === id);
        if (item) set({ scenario: clone(item.scenario), activeSavedId: id });
      },
      duplicateSaved: (id) => {
        const item = get().saved.find((x) => x.id === id);
        if (!item) return;
        const now = new Date().toISOString();
        set((s) => ({
          saved: [...s.saved, { ...clone(item), id: newId(), name: `${item.name} (copy)`, createdAt: now, updatedAt: now }],
        }));
      },
      importSaved: (items) => {
        const valid = items.filter(
          (x) => x && typeof x.name === "string" && x.scenario?.params && x.scenario?.assumptions && x.scenario?.costs,
        );
        set((s) => ({ saved: [...s.saved, ...valid.map((x) => ({ ...clone(x), id: newId() }))] }));
        return valid.length;
      },
    }),
    {
      name: "engine-maintenance-explorer",
      // v2: the Simple view became the default; earlier saved states (which stored Full) switch to Simple once.
      version: 2,
      migrate: (persisted, version) => {
        const p = (persisted ?? {}) as Record<string, unknown>;
        return (version < 2 ? { ...p, simple: true } : p) as unknown as State;
      },
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({
        saved: s.saved,
        scenario: s.scenario,
        activeSavedId: s.activeSavedId,
        baseline: s.baseline,
        simple: s.simple,
      }),
    },
  ),
);

/** True in the simple view. */
export const useSimple = () => useStore((s) => s.simple);
