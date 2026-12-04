/** Enumerate shop-floor parameter grids the way the CLI sweep does, per fixed policy. */
import { applicableParams } from "../sim/config";
import type { Params, Policy } from "../sim/types";

export interface GridSpec {
  bays: number[];
  regularShares: number[]; // integer percentages, reserved policies only
  regularRisks: number[];
  urgentRisks: number[];
  budgets: (number | null)[]; // null = unlimited
}

export function range(from: number, to: number, step: number): number[] {
  if (!(step > 0) || to < from) return [from];
  const out: number[] = [];
  for (let k = 0; from + k * step <= to + 1e-9; k++) out.push(Math.round((from + k * step) * 1e6) / 1e6);
  return out;
}

/** Parse "0.1, 0.25, 0.4" or "∞" / "inf" (for budgets). */
export function parseList(text: string, allowInfinity = false): (number | null)[] {
  return text
    .split(/[,\s;]+/)
    .filter(Boolean)
    .map((t) => (allowInfinity && /^(inf|∞|unlimited|none)$/i.test(t) ? null : Number(t)))
    .filter((v) => v === null || Number.isFinite(v));
}

export const uniqSorted = <T extends number | null>(values: T[]): T[] =>
  [...new Set(values)].sort((a, b) => (a === null ? 1 : b === null ? -1 : a - b));

export function paramKey(policy: Policy, p: Params): string {
  const use = applicableParams(policy);
  return JSON.stringify([
    p.slots,
    use.regularSplit ? p.regularSlots : p.slots,
    use.regularRisk ? p.regularRisk : null,
    use.urgentRisk ? p.urgentRisk : null,
    use.budget ? p.budget : null,
  ]);
}

/** All distinct effective configurations; inapplicable knobs keep `base` values. */
export function enumerateGrid(policy: Policy, spec: GridSpec, base: Params): Params[] {
  const use = applicableParams(policy);
  const seen = new Set<string>();
  const out: Params[] = [];
  for (const slots of uniqSorted(spec.bays.filter((b) => Number.isInteger(b) && b >= 1))) {
    const splits = use.regularSplit
      ? uniqSorted(spec.regularShares.map((pct) => Math.floor((slots * pct) / 100))).filter((r) => r > 0 && r < slots)
      : [slots];
    const rrs = use.regularRisk ? uniqSorted(spec.regularRisks) : [base.regularRisk];
    const urs = use.urgentRisk ? uniqSorted(spec.urgentRisks) : [Math.max(base.urgentRisk, base.regularRisk)];
    const budgets = use.budget ? uniqSorted(spec.budgets) : [base.budget];
    for (const regularSlots of splits)
      for (const regularRisk of rrs)
        for (const urgentRisk of urs)
          for (const budget of budgets) {
            if (use.regularRisk && use.urgentRisk && regularRisk > urgentRisk) continue;
            const p: Params = {
              slots,
              regularSlots: use.regularSplit ? regularSlots : Math.min(base.regularSlots, slots),
              regularRisk: use.urgentRisk ? Math.min(regularRisk, urgentRisk) : regularRisk,
              urgentRisk: use.regularRisk ? Math.max(urgentRisk, regularRisk) : urgentRisk,
              budget,
            };
            const key = paramKey(policy, p);
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(p);
          }
  }
  return out;
}

export function gridSize(policy: Policy, spec: GridSpec, base: Params) {
  return enumerateGrid(policy, spec, base).length;
}
