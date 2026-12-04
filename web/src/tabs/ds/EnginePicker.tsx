/** Replay-engine picker shared by the Data and Forecast explorer tabs (selection is shared). */
import { useMemo } from "react";
import { create } from "zustand";
import { Button, Select } from "../../components/ui";
import { HelpButton } from "../../help/HelpUI";
import { useData } from "../../data/DataContext";
import { SUBSETS, subsetColor } from "./common";

type SortKey = "replay" | "failure" | "age" | "id";

interface PickerState {
  engine: number;
  subset: string;
  sort: SortKey;
  setEngine: (i: number) => void;
  setSubset: (s: string) => void;
  setSort: (s: SortKey) => void;
}

export const useEnginePick = create<PickerState>((set) => ({
  engine: 0,
  subset: "all",
  sort: "replay",
  setEngine: (engine) => set({ engine }),
  setSubset: (subset) => set({ subset }),
  setSort: (sort) => set({ sort }),
}));

export function EnginePicker() {
  const { bundle } = useData();
  const { engine, subset, sort, setEngine, setSubset, setSort } = useEnginePick();
  const list = useMemo(() => {
    const idx = bundle.engines.map((_, i) => i).filter((i) => subset === "all" || bundle.engines[i].subset === subset);
    const e = bundle.engines;
    const by: Record<SortKey, (a: number, b: number) => number> = {
      replay: (a, b) => a - b,
      failure: (a, b) => e[a].failure_at - e[b].failure_at || a - b,
      age: (a, b) => e[a].start_age - e[b].start_age || a - b,
      id: (a, b) => e[a].subset.localeCompare(e[b].subset) || e[a].engine_id - e[b].engine_id,
    };
    return idx.sort(by[sort]);
  }, [bundle, subset, sort]);
  const pos = list.indexOf(engine);
  const current = bundle.engines[engine];
  const step = (d: number) => {
    if (!list.length) return;
    const p = pos < 0 ? 0 : (pos + d + list.length) % list.length;
    setEngine(list[p]);
  };
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col gap-0.5 text-[11px] font-medium text-slate-600">
        Subset
        <Select
          value={subset}
          onChange={(s) => {
            setSubset(s);
            if (s !== "all" && bundle.engines[engine].subset !== s) {
              const first = bundle.engines.findIndex((x) => x.subset === s);
              if (first >= 0) setEngine(first);
            }
          }}
          options={[{ value: "all", label: "All subsets" }, ...SUBSETS.map((s) => ({ value: s, label: s }))]}
        />
      </label>
      <label className="flex flex-col gap-0.5 text-[11px] font-medium text-slate-600">
        Sort by
        <Select
          value={sort}
          onChange={setSort}
          options={[
            { value: "replay", label: "Replay order" },
            { value: "failure", label: "Failure soonest (hindsight)" },
            { value: "age", label: "Inspection age" },
            { value: "id", label: "Engine id" },
          ]}
        />
      </label>
      <label className="flex min-w-0 flex-col gap-0.5 text-[11px] font-medium text-slate-600">
        <span className="inline-flex items-center gap-1">
          Replay engine ({list.length})
          <HelpButton topic="data.engine-picker" />
        </span>
        <select
          className="max-w-[16rem] rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
          value={engine}
          onChange={(ev) => setEngine(Number(ev.target.value))}
        >
          {list.map((i) => {
            const e = bundle.engines[i];
            return (
              <option key={i} value={i}>
                {e.subset} #{e.engine_id} · age {e.start_age} · fails +{e.failure_at}
              </option>
            );
          })}
        </select>
      </label>
      <div className="flex gap-1">
        <Button size="sm" onClick={() => step(-1)} title="Previous engine">
          ◀
        </Button>
        <Button size="sm" onClick={() => step(1)} title="Next engine">
          ▶
        </Button>
      </div>
      <span className="inline-flex items-center gap-1 pb-1 text-[11px] text-slate-500">
        <span className="h-2 w-2 rounded-full" style={{ background: subsetColor(current.subset) }} />
        inspected at age {current.start_age}; fails {current.failure_at} cycles later (age {current.start_age + current.failure_at})
      </span>
    </div>
  );
}
