"""Replay maintenance queues on a discrete operating-cycle clock."""

from collections.abc import Sequence
from dataclasses import dataclass
from enum import IntEnum
from typing import Literal

import numpy as np
from numpy.typing import NDArray

from .maintenance_dispatch import choose_preventive_starts
from .maintenance_settings import MaintenanceConfig, MaintenanceCosts


@dataclass(frozen=True, slots=True)
class MaintenancePolicy:
    """One combination of schedule, dedicated capacity, and high-risk grounding."""

    name: str
    batch: bool
    reserved: bool = False
    ground_high_risk: bool = False
    preventive_rule: Literal["risk", "optimize", "oldest", "none", "random"] = "risk"


OPTIMIZED_SHARED = MaintenancePolicy(
    "optimized_shared", batch=False, preventive_rule="optimize"
)


POLICIES = (
    MaintenancePolicy("batch_shared", batch=True),
    MaintenancePolicy("rolling_shared", batch=False),
    OPTIMIZED_SHARED,
    MaintenancePolicy("batch_reserved_failures", batch=True, reserved=True),
    MaintenancePolicy("rolling_reserved_failures", batch=False, reserved=True),
    MaintenancePolicy(
        "optimized_reserved_failures",
        batch=False,
        reserved=True,
        preventive_rule="optimize",
    ),
    MaintenancePolicy(
        "batch_reserved_risk", batch=True, reserved=True, ground_high_risk=True
    ),
    MaintenancePolicy(
        "rolling_reserved_risk", batch=False, reserved=True, ground_high_risk=True
    ),
    MaintenancePolicy(
        "optimized_reserved_risk",
        batch=False,
        reserved=True,
        ground_high_risk=True,
        preventive_rule="optimize",
    ),
)


REFERENCE_POLICIES = (
    MaintenancePolicy("all_oldest", batch=False, preventive_rule="oldest"),
    MaintenancePolicy("run_to_failure", batch=False, preventive_rule="none"),
    MaintenancePolicy("random_slots", batch=False, preventive_rule="random"),
)


@dataclass(frozen=True, slots=True)
class ReplayEngine:
    """An observed failure trajectory positioned at its saved inspection age."""

    subset: str
    engine_id: int
    failure_at: int
    start_age: int = 0


@dataclass(frozen=True, slots=True)
class MaintenanceJob:
    """One nonpreemptive service job; completion may be after the run ends."""

    engine: ReplayEngine
    bay: int
    bay_type: str
    reason: str
    start: int
    end: int


@dataclass(frozen=True, slots=True)
class MaintenanceRun:
    """A fleet replay's job log and accounting totals."""

    jobs: tuple[MaintenanceJob, ...]
    failures: int
    high_risk_triggers: int
    failed_wait_cycles: int
    grounded_wait_cycles: int
    service_cycles: int
    idle_regular_cycles: int
    idle_reserved_cycles: int
    completed: int
    waiting_failed_at_end: int
    waiting_grounded_at_end: int

    @property
    def down_cycles(self) -> int:
        """Count aircraft-cycles down for waiting or in-service engines."""
        return self.failed_wait_cycles + self.grounded_wait_cycles + self.service_cycles

    @property
    def idle_bay_cycles(self) -> int:
        """Count unused bay-cycles in both queues."""
        return self.idle_regular_cycles + self.idle_reserved_cycles

    def cost_breakdown(self, rates: MaintenanceCosts) -> dict[str, float]:
        """Charge occupied and idle bay time, downtime, and failures once."""
        parts = {
            "maintenance_cost": self.service_cycles * rates.service
            + len(self.jobs) * rates.setup,
            "downtime_cost": self.down_cycles * rates.downtime,
            "failure_cost": self.failures * rates.failure,
            "idle_bay_cost": self.idle_bay_cycles * rates.idle,
        }
        return {**parts, "total_cost": sum(parts.values())}


class _State(IntEnum):
    OPERATING = 0
    FAILED = 1
    GROUNDED = 2
    IN_BAY = 3
    PROTECTED = 4


def simulate_maintenance(
    engines: Sequence[ReplayEngine],
    risks: NDArray[np.float64] | None,
    durations: Sequence[int],
    config: MaintenanceConfig,
    policy: MaintenancePolicy,
    *,
    lottery: np.random.Generator | None = None,
) -> MaintenanceRun:
    """Dispatch and count costs on the same replay for one model and policy.

    Args:
        engines: Starting engines, with failure time relative to start. Ordered by
            stable engine key for deterministic priority ties.
        risks: Probability for each (elapsed cycle, engine), required by risk-based
            policies while an engine is operating. Reference policies ignore risks.
        durations: One fixed random base job duration per engine for this replay.
        config: Fleet, dispatch, grounding, and cost assumptions.
        policy: Bay and dispatch policy to simulate.
        lottery: Random generator for uniform dispatch among operating engines.

    Returns:
        Job log and separate counts of maintenance, downtime, failures, and idleness.
    """
    n = len(engines)
    optimize = policy.preventive_rule == "optimize"
    use_risk = policy.preventive_rule == "risk" or optimize
    if optimize and policy.batch:
        raise ValueError("Optimized dispatch requires rolling service starts.")
    if not n or len(durations) != n:
        raise ValueError("Expected a nonempty fleet and one duration per engine.")
    if use_risk and (risks is None or risks.shape != (config.cycles, n)):
        raise ValueError("Risk-based dispatch needs risks for each cycle and engine.")
    if policy.preventive_rule == "random" and lottery is None:
        raise ValueError("Random slots requires a random generator.")
    if any(
        not config.min_duration <= value <= config.max_duration for value in durations
    ):
        raise ValueError("A sampled duration is outside the configured bounds.")
    if any(engine.failure_at < 1 for engine in engines):
        raise ValueError("All engines must be operating at the initial inspection.")
    if policy.ground_high_risk and not (policy.reserved and use_risk):
        raise ValueError("High-risk grounding requires reserved bays and risk scores.")
    regular = config.regular_slots if policy.reserved else config.slots
    bays: list[tuple[int, int] | None] = [
        None
    ] * config.slots  # (engine index, finish cycle)
    states = [_State.OPERATING] * n
    ground_times = [0] * n
    ground_risks = [0.0] * n
    jobs = []
    failures = triggers = failed_wait = grounded_wait = busy_cycles = 0
    idle_regular = idle_reserved = completed = 0
    preventive_estimate = (
        config.costs.service * config.mean_job_duration() if optimize else 0.0
    )
    corrective_estimate = (
        config.costs.failure
        + config.costs.service * config.mean_job_duration(failed=True)
        if optimize
        else 0.0
    )

    def start(bay: int, i: int, tick: int, reason: str) -> None:
        failed = reason == "failed"
        base = config.review_interval if policy.batch and not failed else durations[i]
        duration = config.job_duration(base, failed=failed)
        bays[bay] = (i, tick + duration)
        states[i] = _State.IN_BAY
        jobs.append(
            MaintenanceJob(
                engines[i],
                bay,
                "regular" if bay < regular else "reserved",
                reason,
                tick,
                tick + duration,
            )
        )

    for tick in range(config.cycles + 1):
        for bay, assignment in enumerate(bays):
            if assignment is not None and assignment[1] == tick:
                states[assignment[0]] = _State.PROTECTED
                bays[bay] = None
                completed += 1
        for i, engine in enumerate(engines):
            if states[i] == _State.OPERATING and engine.failure_at == tick:
                states[i] = _State.FAILED
                failures += 1
        if tick == config.cycles:
            break  # Count events at the endpoint, but start no jobs outside the run.

        current = risks[tick] if use_risk and risks is not None else None
        operating = [i for i in range(n) if states[i] == _State.OPERATING]
        if current is not None:
            if any(not 0.0 <= current[i] <= 1.0 for i in operating):
                raise ValueError(
                    "Every operating engine needs a probability in [0, 1]."
                )
            if policy.ground_high_risk:
                for i in operating:
                    if current[i] >= config.urgent_risk:
                        states[i] = _State.GROUNDED
                        ground_times[i] = tick
                        ground_risks[i] = current[i].item()
                        triggers += 1

        if not policy.batch or tick % config.review_interval == 0:
            failed = sorted(
                (i for i in range(n) if states[i] == _State.FAILED),
                key=lambda i: (engines[i].failure_at, i),
            )
            grounded = sorted(
                (i for i in range(n) if states[i] == _State.GROUNDED),
                key=lambda i: (-ground_risks[i], ground_times[i], i),
            )
            free_regular = [bay for bay in range(regular) if bays[bay] is None]
            free_reserved = [
                bay for bay in range(regular, config.slots) if bays[bay] is None
            ]
            # Allocate grounded jobs first so the optimizer only sees remaining bays.
            for bay, i in zip([*free_reserved, *free_regular], grounded):
                start(bay, i, tick, "high-risk")
            free_regular = [bay for bay in free_regular if bays[bay] is None]
            if current is not None and optimize:
                candidates = [i for i in operating if states[i] == _State.OPERATING]
                selected = (
                    choose_preventive_starts(
                        current[candidates],
                        np.full(len(candidates), preventive_estimate),
                        corrective_estimate,
                        open_slots=len(free_regular),
                        spending_limit=config.preventive_budget_per_dispatch,
                    )
                    if free_regular and candidates
                    else ()
                )
                preventive = [candidates[i] for i in selected]
            elif current is not None:
                cycle_risks = current
                preventive = sorted(
                    (
                        i
                        for i in operating
                        if states[i] == _State.OPERATING
                        and cycle_risks[i] >= config.regular_risk
                    ),
                    key=lambda i: (-cycle_risks[i], i),
                )
            elif policy.preventive_rule == "random" and lottery is not None:
                preventive = lottery.permutation(operating).tolist()
            elif policy.preventive_rule == "oldest":
                # Engines still operating have all aged by the same elapsed cycles.
                preventive = sorted(operating, key=lambda i: (-engines[i].start_age, i))
            else:
                preventive = []
            for bay, i in zip(free_regular, preventive):
                start(bay, i, tick, "preventive")
            for bay, i in zip(
                (bay for bay in [*free_reserved, *free_regular] if bays[bay] is None),
                failed,
            ):
                start(bay, i, tick, "failed")

        failed_wait += states.count(_State.FAILED)
        grounded_wait += states.count(_State.GROUNDED)
        busy_cycles += states.count(_State.IN_BAY)
        idle_regular += bays[:regular].count(None)
        idle_reserved += bays[regular:].count(None)

    return MaintenanceRun(
        tuple(jobs),
        failures,
        triggers,
        failed_wait,
        grounded_wait,
        busy_cycles,
        idle_regular,
        idle_reserved,
        completed,
        states.count(_State.FAILED),
        states.count(_State.GROUNDED),
    )
