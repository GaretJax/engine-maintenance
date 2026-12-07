/**
 * Causal optimized dispatch: choose ordinary preventive starts that maximize
 * expected avoided cost within free regular bays and an estimated spending cap.
 *
 * Port of `choose_preventive_starts`. The Python code calls SciPy `milp` when
 * the positive-gain engines do not all fit, but every preventive estimate is
 * equal (always the case in the replay), so the optimum is the stable
 * highest-gain prefix of maximal feasible size: a sort, no solver. That is
 * what both versions return. Unequal costs (never produced by the simulator)
 * fall back to an exact branch-and-bound knapsack.
 */

/** NumPy's pairwise summation (used by `ndarray.sum`) for bit-faithful totals. */
export function pairwiseSum(values: ArrayLike<number>, start = 0, n = values.length): number {
  if (n < 8) {
    let res = 0;
    for (let i = 0; i < n; i++) res += values[start + i];
    return res;
  }
  if (n <= 128) {
    const r = [0, 0, 0, 0, 0, 0, 0, 0];
    for (let j = 0; j < 8; j++) r[j] = values[start + j];
    let i = 8;
    for (; i < n - (n % 8); i += 8) {
      for (let j = 0; j < 8; j++) r[j] += values[start + i + j];
    }
    let res = r[0] + r[1] + (r[2] + r[3]) + (r[4] + r[5] + (r[6] + r[7]));
    for (; i < n; i++) res += values[start + i];
    return res;
  }
  let n2 = Math.floor(n / 2);
  n2 -= n2 % 8;
  return pairwiseSum(values, start, n2) + pairwiseSum(values, start + n2, n - n2);
}

const FEAS_TOL = 1e-7;

export function choosePreventiveStarts(
  probabilities: ArrayLike<number>,
  preventiveCosts: ArrayLike<number>,
  correctiveCost: number,
  openSlots: number,
  spendingLimit: number | null,
): number[] {
  const n = probabilities.length;
  const gain = new Float64Array(n);
  const eligible: number[] = [];
  for (let i = 0; i < n; i++) {
    gain[i] = probabilities[i] * correctiveCost - preventiveCosts[i];
    if (gain[i] > 0) eligible.push(i);
  }
  if (!openSlots || !eligible.length) return [];
  // Stable sort by descending gain.
  const order = eligible
    .map((index, position) => ({ index, position }))
    .sort((a, b) => gain[b.index] - gain[a.index] || a.position - b.position)
    .map((entry) => entry.index);
  const spend = order.map((i) => preventiveCosts[i]);
  if (
    order.length <= openSlots &&
    (spendingLimit === null || pairwiseSum(spend) <= spendingLimit)
  ) {
    return order;
  }
  const equal = spend.every((value) => value === spend[0]);
  if (equal) {
    let k = Math.min(order.length, openSlots);
    if (spendingLimit !== null && spend[0] > 0) {
      while (k > 0 && k * spend[0] > spendingLimit + FEAS_TOL) k--;
    }
    return order.slice(0, k);
  }
  return knapsack(order, spend, order.map((i) => gain[i]), openSlots, spendingLimit);
}

/** Exact 0/1 selection with a cardinality and budget limit (depth-first B&B). */
function knapsack(
  order: number[],
  spend: number[],
  gains: number[],
  slots: number,
  limit: number | null,
): number[] {
  const n = order.length;
  const budget = limit ?? Number.POSITIVE_INFINITY;
  let best = -1;
  let bestSet: number[] = [];
  const chosen: number[] = [];
  // Upper bound: the sum of the best remaining gains that fit in the count.
  const bound = (from: number, count: number) => {
    let total = 0;
    for (let i = from; i < n && count > 0; i++, count--) total += gains[i];
    return total;
  };
  const visit = (i: number, value: number, cost: number) => {
    if (value > best) {
      best = value;
      bestSet = chosen.slice();
    }
    if (i >= n || chosen.length >= slots) return;
    if (value + bound(i, slots - chosen.length) <= best) return;
    if (cost + spend[i] <= budget + FEAS_TOL) {
      chosen.push(i);
      visit(i + 1, value + gains[i], cost + spend[i]);
      chosen.pop();
    }
    visit(i + 1, value, cost);
  };
  visit(0, 0, 0);
  return bestSet.map((position) => order[position]);
}
