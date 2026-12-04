/** Baseline choice shared by KPI views: the picker and the hook that simulates the chosen baseline (or solves the hindsight bound). */
import { useEffect, useMemo, useState } from "react";
import { type BaselineOption, scenarioCase } from "../analysis/scenario";
import { useData } from "../data/DataContext";
import { HelpButton } from "../help/HelpUI";
import { type CaseResult, runCase } from "../sim/run";
import { useStore } from "../state/store";

export function BaselinePicker({ options }: { options: BaselineOption[] }) {
  const { baseline, setBaseline, simple } = useStore();
  // The simple view lists the options flat, without the technical group names and descriptions.
  const groups = simple ? [""] : [...new Set(options.map((o) => o.group))];
  const current = options.find((o) => o.id === baseline);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
        {simple ? "Compare with" : "Compare against baseline"} <HelpButton topic="studio.baseline" />
      </label>
      <select
        className="max-w-xs rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
        value={baseline}
        onChange={(e) => setBaseline(e.target.value as typeof baseline)}
      >
        {groups.map((g) => {
          const items = options
            .filter((o) => simple || o.group === g)
            .map((o) => (
              <option key={o.id} value={o.id} disabled={!o.available} title={o.reason ?? o.description}>
                {o.label}
                {!o.available ? " — n/a" : ""}
              </option>
            ));
          return simple ? items : (
            <optgroup key={g} label={g}>
              {items}
            </optgroup>
          );
        })}
      </select>
      {current && !simple && <span className="max-w-xs text-[10px] leading-snug text-slate-500">{current.available ? current.description : current.reason}</span>}
    </div>
  );
}

export function useBaseline(options: BaselineOption[]) {
  const { bundle, pool } = useData();
  const { baseline, scenario } = useStore();
  const chosen = options.find((o) => o.id === baseline && o.available) ?? options[0];
  const result = useMemo<CaseResult | null>(() => {
    if (!chosen.spec) return null;
    try {
      return runCase(bundle.replay, chosen.spec.config, chosen.spec.policy, chosen.spec.modelIndex);
    } catch {
      return null;
    }
  }, [bundle, chosen]);
  const [hindsight, setHindsight] = useState<{ key: string; values: number[] } | null>(null);
  const [hProgress, setHProgress] = useState(0);
  const hKey = JSON.stringify([scenario.assumptions, scenario.costs, scenario.params.slots]);
  useEffect(() => {
    if (!chosen.hindsight || hindsight?.key === hKey) return;
    let live = true;
    setHProgress(0);
    const spec = scenarioCase(bundle, scenario);
    pool
      .hindsight(spec.config, (d) => live && setHProgress(d))
      .then((values) => live && setHindsight({ key: hKey, values }))
      .catch(() => live && setHindsight({ key: hKey, values: [] }));
    return () => {
      live = false;
    };
  }, [chosen, hKey, bundle, pool, scenario, hindsight?.key]);
  return { chosen, result, hindsight: hindsight?.key === hKey ? hindsight.values : null, hProgress };
}
