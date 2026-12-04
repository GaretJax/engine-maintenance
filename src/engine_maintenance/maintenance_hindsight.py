"""Bound rolling shared-bay replay cost using perfect future information."""

from collections.abc import Sequence

import numpy as np
from scipy.optimize import linprog
from scipy.sparse import csc_matrix

from .maintenance import ReplayEngine
from .maintenance_settings import MaintenanceConfig


def hindsight_cost_bound(
    engines: Sequence[ReplayEngine], durations: Sequence[int], config: MaintenanceConfig
) -> float:
    """Return an optimistic cost lower bound for rolling shared bays without grounding.

    Each column represents starting one engine's job at one replay cycle. A
    start before its observed failure prevents the failure; a later start is
    corrective. Not starting is allowed. The relaxation limits each engine to
    one job and enforces the number of bays on every cycle, but allows fractional
    starts. It therefore bounds total cost, not failures or aircraft availability.
    """
    n = len(engines)
    if not n or len(durations) != n:
        raise ValueError(
            "Hindsight needs a nonempty fleet and one duration per engine."
        )
    horizon = config.cycles
    costs = config.costs
    baseline = costs.idle * config.slots * horizon
    occupied_rate = costs.service + costs.downtime - costs.idle
    objective: list[float] = []
    indices: list[int] = []
    offsets = [0]
    for i, (engine, base) in enumerate(zip(engines, durations, strict=True)):
        failure_at = engine.failure_at
        if failure_at < 1 or not config.min_duration <= base <= config.max_duration:
            raise ValueError(
                "Invalid starting engine or service duration for hindsight."
            )
        no_job = (
            costs.failure + costs.downtime * (horizon - failure_at)
            if failure_at <= horizon
            else 0.0
        )
        baseline += no_job
        for tick in range(horizon):
            failed = tick >= failure_at
            occupied = min(horizon - tick, config.job_duration(base, failed=failed))
            waiting = tick - failure_at if failed else 0
            delta = (
                costs.setup
                + costs.failure * failed
                + costs.downtime * waiting
                + occupied_rate * occupied
                - no_job
            )
            if delta >= 0:
                continue  # Skipping a non-saving start releases capacity at no higher cost.
            objective.append(delta)
            indices.append(i)
            indices.extend(range(n + tick, n + tick + occupied))
            offsets.append(len(indices))
    if not objective:
        return baseline
    capacity = csc_matrix(
        (np.ones(len(indices)), np.asarray(indices), np.asarray(offsets)),
        shape=(n + horizon, len(objective)),
    )
    limits = np.concatenate((np.ones(n), np.full(horizon, config.slots)))
    result = linprog(objective, A_ub=capacity, b_ub=limits, method="highs")
    if not result.success:
        raise ValueError(
            f"Could not compute the hindsight cost bound: {result.message}"
        )
    return max(0.0, baseline + float(result.fun))
