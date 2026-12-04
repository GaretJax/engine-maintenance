"""Explore maintenance resource settings separately within each dispatch policy."""

import json
from collections.abc import Iterator
from dataclasses import asdict, replace
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd
from numpy.typing import NDArray

from .maintenance import POLICIES, MaintenancePolicy, simulate_maintenance
from .maintenance_replay import (
    FleetReplay,
    draw_maintenance_durations,
    load_validation_replay,
)
from .maintenance_settings import MaintenanceConfig, MaintenanceSearch
from .settings import Settings

REFERENCE_RISK = "reference_forest_risk"
OBJECTIVES = ["slots", "failures", "total_cost"]
LIMITATION = (
    "Exploratory sensitivity analysis on one validation fleet. The same engines and initial "
    "inspections are used for selection and reporting; duration replications are not new fleets. "
    "Zero observed failures here does not establish zero future risk. "
    "These results do not independently validate any configuration or rank the policies."
)


def _grid(
    base: MaintenanceConfig, search: MaintenanceSearch, policy: MaintenancePolicy
) -> Iterator[MaintenanceConfig]:
    uses_regular_risk = policy.preventive_rule == "risk"
    for slots in search.bays:
        # Map percentages to effective bay counts, with both pools present.
        splits = (
            {slots * percent // 100: percent for percent in search.regular_percents}
            if policy.reserved
            else {slots: 100}
        )
        if policy.reserved:
            splits = {
                regular: percent
                for regular, percent in splits.items()
                if 0 < regular < slots
            }
        regular_risks = search.regular_risks if uses_regular_risk else (0.0,)
        urgent_risks = search.urgent_risks if policy.ground_high_risk else (1.0,)
        for percent, regular_risk, urgent_risk in product(
            splits.values(), regular_risks, urgent_risks
        ):
            if regular_risk <= urgent_risk:
                yield replace(
                    base,
                    slots=slots,
                    regular_percent=percent,
                    regular_risk=regular_risk,
                    urgent_risk=urgent_risk,
                )


def _knobs(
    config: MaintenanceConfig, policy: MaintenancePolicy
) -> dict[str, int | float | None]:
    regular = config.regular_slots if policy.reserved else config.slots
    return {
        "slots": config.slots,
        "regular_slots": regular,
        "regular_percent": 100 * regular / config.slots,
        "regular_risk": config.regular_risk
        if policy.preventive_rule == "risk"
        else None,
        "urgent_risk": config.urgent_risk if policy.ground_high_risk else None,
    }


def pareto_mask(values: NDArray[np.float64]) -> NDArray[np.bool_]:
    """Mark rows not strictly dominated on any minimization objective."""
    values = values.round(9)  # Suppress round-off differences, not report precision.
    return np.array(
        [
            not np.any((values <= row).all(axis=1) & (values < row).any(axis=1))
            for row in values
        ],
        dtype=bool,
    )


def sweep_maintenance(
    replay: FleetReplay,
    base: MaintenanceConfig,
    search: MaintenanceSearch,
    *,
    replications: int,
    seed: int,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Return paired runs and a cost/failure/capacity frontier per policy."""
    risks = replay.risks[REFERENCE_RISK]
    draws = tuple(
        draw_maintenance_durations(base, len(replay.engines), replications, seed)
    )
    fleet_cycles = len(replay.engines) * base.cycles
    configs = []
    records = []
    for policy in POLICIES:
        seen = set()
        for config in (base, *_grid(base, search, policy)):
            knobs = _knobs(config, policy)
            key = tuple(knobs.values())
            if key in seen:
                continue
            seen.add(key)
            identifier = len(configs) + 1
            configs.append(
                {
                    "config_id": identifier,
                    "policy": policy.name,
                    "is_current": len(seen) == 1,
                    **knobs,
                }
            )
            for replication, durations in draws:
                run = simulate_maintenance(
                    replay.engines, risks, durations, config, policy
                )
                records.append(
                    {
                        "config_id": identifier,
                        "replication": replication,
                        "failures": run.failures,
                        "in_service_at_end": len(run.jobs) - run.completed,
                        "waiting_at_end": run.waiting_failed_at_end
                        + run.waiting_grounded_at_end,
                        "active_cycles_pct": 100
                        * (fleet_cycles - run.down_cycles)
                        / fleet_cycles,
                        "bay_utilization_pct": 100
                        * run.service_cycles
                        / (config.cycles * config.slots),
                        **run.cost_breakdown(config.costs),
                    }
                )
    scores = pd.DataFrame(records)
    configurations = pd.DataFrame(configs)
    columns = [
        "failures",
        "active_cycles_pct",
        "bay_utilization_pct",
        "total_cost",
        "in_service_at_end",
        "waiting_at_end",
    ]
    grouped = scores.groupby("config_id", sort=False)
    summary = configurations.join(
        grouped[columns].mean(), on="config_id", validate="one_to_one"
    )
    worst = pd.DataFrame(grouped[["failures"]].max())
    worst.columns = pd.Index(["max_failures"])
    summary = summary.join(worst, on="config_id", validate="one_to_one")
    summary["on_frontier"] = False
    for _, group in summary.groupby("policy", sort=False):
        summary.loc[group.index, "on_frontier"] = pareto_mask(
            group[OBJECTIVES].to_numpy(dtype=float)
        )
    return scores, summary


def compare_sweep_candidates(
    summary: pd.DataFrame,
) -> Iterator[tuple[str, pd.Series, pd.Series]]:
    """Yield current and cheapest eligible settings within each fixed policy.

    Eligibility means no more total bays or mean failures than the current
    settings. The current settings are eligible, so a policy can be unchanged.
    Break cost ties by fewer bays, then fewer failures, then grid order.
    """
    for policy, group in summary.groupby("policy", sort=False):
        current = group.loc[group["is_current"]].iloc[0]
        eligible = group.loc[
            group["slots"].le(current["slots"])
            & group["failures"].le(current["failures"])
        ]
        candidate = eligible.sort_values(
            ["total_cost", "slots", "failures", "config_id"]
        ).iloc[0]
        yield str(policy), current, candidate


def save_maintenance_sweep(
    data_dir: Path,
    settings: Settings,
    base: MaintenanceConfig,
    search: MaintenanceSearch,
    *,
    horizon: int,
    replications: int,
    seed: int,
    destination: Path,
) -> tuple[pd.DataFrame, tuple[Path, ...]]:
    """Replay one existing validation fleet and save explicitly exploratory results."""
    replay = load_validation_replay(
        data_dir, settings, cycles=base.cycles, horizon=horizon
    )
    runs, summary = sweep_maintenance(
        replay, base, search, replications=replications, seed=seed
    )
    names = (
        "maintenance_sweep_summary.csv",
        "maintenance_sweep_frontier.csv",
        "maintenance_sweep_runs.csv",
        "maintenance_sweep_scenario.json",
    )
    paths = tuple(destination / name for name in names)
    metadata = {
        "exploratory": True,
        "limitation": LIMITATION,
        "model": REFERENCE_RISK,
        "engines": len(replay.engines),
        "risk_horizon": horizon,
        "replications": replications,
        "seed": seed,
        "baseline": asdict(base),
        "search": asdict(search),
        "frontier_group": "policy",
        "frontier_objectives_minimized": OBJECTIVES,
    }
    destination.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=destination) as tmp:
        stage = Path(tmp)
        summary.to_csv(stage / names[0], index=False)
        summary.loc[summary["on_frontier"]].to_csv(stage / names[1], index=False)
        runs.to_csv(stage / names[2], index=False)
        (stage / names[3]).write_text(
            json.dumps(metadata, indent=2) + "\n", encoding="utf-8"
        )
        for name, path in zip(names, paths, strict=True):
            (stage / name).replace(path)
    return summary, paths
