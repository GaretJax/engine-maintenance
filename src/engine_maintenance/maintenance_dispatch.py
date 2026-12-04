"""Select preventive maintenance starts from forecast costs, not replay outcomes."""

import numpy as np
from numpy.typing import NDArray
from scipy.optimize import Bounds, LinearConstraint, milp


def choose_preventive_starts(
    probabilities: NDArray[np.float64],
    preventive_costs: NDArray[np.float64],
    corrective_cost: float,
    *,
    open_slots: int,
    spending_limit: float | None,
) -> tuple[int, ...]:
    """Maximize avoided expected cost within slots and estimated spending.

    Arrays are aligned to eligible operating engines. Corrective cost is
    conditional on failure. The indices returned are ordered by expected
    savings, with input order breaking ties for equal preventive costs.
    """
    if probabilities.ndim != 1 or preventive_costs.shape != probabilities.shape:
        raise ValueError("Expected aligned one-dimensional risk and cost arrays.")
    if not np.all((0 <= probabilities) & (probabilities <= 1)):
        raise ValueError("Failure probabilities must be in [0, 1].")
    if not np.all(np.isfinite(preventive_costs) & (preventive_costs >= 0)) or not (
        np.isfinite(corrective_cost) and corrective_cost >= 0
    ):
        raise ValueError("Estimated maintenance costs must be finite and nonnegative.")
    if open_slots < 0 or (
        spending_limit is not None
        and not (np.isfinite(spending_limit) and spending_limit >= 0)
    ):
        raise ValueError(
            "Slot limits and spending limits must be nonnegative and finite."
        )

    gain = probabilities * corrective_cost - preventive_costs
    eligible = np.flatnonzero(gain > 0)
    if not open_slots or not len(eligible):
        return ()
    order = eligible[np.argsort(-gain[eligible], kind="stable")]
    spend = preventive_costs[order]
    if len(order) <= open_slots and (
        spending_limit is None or spend.sum() <= spending_limit
    ):
        return tuple(order.tolist())

    constraints = [
        LinearConstraint(np.ones((1, len(order))), -np.inf, float(open_slots))
    ]
    if spending_limit is not None:
        constraints.append(
            LinearConstraint(spend[np.newaxis, :], -np.inf, spending_limit)
        )
    result = milp(
        -gain[order],
        integrality=np.ones(len(order), dtype=int),
        bounds=Bounds(0, 1),
        constraints=constraints,
        options={"mip_rel_gap": 0.0},
    )
    if not result.success or result.x is None:
        raise ValueError(f"Could not optimize preventive starts: {result.message}")
    selected = np.flatnonzero(result.x > 0.5)
    if np.all(spend == spend[0]):
        # Equal costs make the best set of a given size the stable prefix.
        return tuple(order[: len(selected)].tolist())
    return tuple(order[selected].tolist())
