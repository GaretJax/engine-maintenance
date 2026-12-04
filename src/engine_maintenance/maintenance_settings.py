"""Validate maintenance scenario configuration without importing the simulator."""

import math
from dataclasses import MISSING, dataclass, fields
from typing import Any


def _number(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


@dataclass(frozen=True, slots=True)
class MaintenanceCosts:
    """Costs of an occupied bay-cycle, down cycle, failure, and idle bay-cycle."""

    service: float
    downtime: float
    failure: float
    idle: float
    setup: float = 0.0

    def __post_init__(self) -> None:
        """Require finite, nonnegative scenario rates."""
        for name in ("service", "downtime", "failure", "idle", "setup"):
            rate = getattr(self, name)
            if not _number(rate) or not math.isfinite(rate) or rate < 0:
                raise ValueError(
                    f"maintenance.costs.{name} must be a finite, nonnegative number."
                )


@dataclass(frozen=True, slots=True)
class MaintenanceConfig:
    """Shared scenario settings for all dispatch and reservation policies."""

    cycles: int
    review_interval: int
    slots: int
    regular_percent: int
    failure_overhead: int
    min_duration: int
    max_duration: int
    urgent_risk: float
    costs: MaintenanceCosts
    regular_risk: float = 0.0
    weekend_days: int = 0
    preventive_budget_per_dispatch: float | None = None

    def __post_init__(self) -> None:
        """Validate capacity, the integer clock, and probability thresholds."""
        for name in (
            "cycles",
            "review_interval",
            "slots",
            "min_duration",
            "max_duration",
            "failure_overhead",
            "regular_percent",
        ):
            minimum = 0 if name in {"failure_overhead", "regular_percent"} else 1
            maximum = 100 if name == "regular_percent" else 2**63 - 1
            value = getattr(self, name)
            if type(value) is not int or not minimum <= value <= maximum:
                raise ValueError(
                    f"maintenance.{name} must be an integer between {minimum} and {maximum}."
                )
        if type(self.weekend_days) is not int or not 0 <= self.weekend_days <= 7:
            raise ValueError("maintenance.weekend_days must be an integer from 0 to 7.")
        if self.min_duration > self.max_duration:
            raise ValueError(
                "maintenance.min_duration must not exceed maintenance.max_duration."
            )
        if not (
            _number(self.regular_risk)
            and _number(self.urgent_risk)
            and 0 <= self.regular_risk <= self.urgent_risk <= 1
        ):
            raise ValueError(
                "Expected 0 <= maintenance.regular_risk <= maintenance.urgent_risk <= 1."
            )
        if not isinstance(self.costs, MaintenanceCosts):
            raise ValueError("Expected a [maintenance.costs] table.")
        budget = self.preventive_budget_per_dispatch
        if budget is not None and (
            not _number(budget) or not math.isfinite(budget) or budget < 0
        ):
            raise ValueError(
                "maintenance.preventive_budget_per_dispatch must be a finite, nonnegative number."
            )

    def job_duration(self, base: int, *, failed: bool = False) -> int:
        """Add corrective and weekend allowances to a base duration in cycles."""
        duration = base + self.failure_overhead if failed else base
        return duration + (duration * self.weekend_days + 6) // 7

    def mean_job_duration(self, *, failed: bool = False) -> float:
        """Estimate occupied cycles from the configured uniform base distribution."""
        size = self.max_duration - self.min_duration + 1
        total = 0
        for first in range(self.min_duration, self.min_duration + min(7, size)):
            # Each group uses the same rounding residue and constant seven-cycle step.
            count = 1 + (self.max_duration - first) // 7
            total += count * self.job_duration(first, failed=failed)
            total += (7 + self.weekend_days) * count * (count - 1) // 2
        return total / size

    @property
    def regular_slots(self) -> int:
        """Round the regular allocation down to a whole bay."""
        return self.slots * self.regular_percent // 100


@dataclass(frozen=True, slots=True)
class MaintenanceSearch:
    """Candidate resource levels and thresholds for the exploratory sweep."""

    bays: tuple[int, ...]
    regular_percents: tuple[int, ...]
    regular_risks: tuple[float, ...]
    urgent_risks: tuple[float, ...]
    output_dir: str | None = None

    def __post_init__(self) -> None:
        """Validate the grid and normalize TOML arrays to tuples."""
        for name, low, high, integer in (
            ("bays", 1, 2**63 - 1, True),
            ("regular_percents", 0, 100, True),
            ("regular_risks", 0, 1, False),
            ("urgent_risks", 0, 1, False),
        ):
            values = getattr(self, name)
            if (
                not isinstance(values, (list, tuple))
                or not values
                or any(
                    not (type(value) is int if integer else _number(value))
                    or not low <= value <= high
                    for value in values
                )
            ):
                raise ValueError(
                    f"maintenance.search.{name} must be a nonempty array of values from {low} to {high}."
                )
            object.__setattr__(self, name, tuple(sorted(set(values))))
        if self.output_dir is not None and (
            not isinstance(self.output_dir, str)
            or not self.output_dir.strip()
            or "\x00" in self.output_dir
        ):
            raise ValueError(
                "maintenance.search.output_dir must be a nonempty path string."
            )


@dataclass(frozen=True, slots=True)
class MaintenanceSettings:
    """Scenario and replay settings read from the maintenance TOML table."""

    config: MaintenanceConfig
    risk_horizon: int | None = None
    seed: int | None = None
    replications: int = 1
    output_dir: str | None = None
    search: MaintenanceSearch | None = None

    def __post_init__(self) -> None:
        """Validate run-level overrides and the report path."""
        if self.risk_horizon is not None and (
            type(self.risk_horizon) is not int or not 1 <= self.risk_horizon < 2**63
        ):
            raise ValueError(
                "maintenance.risk_horizon must be a positive integer below 2**63."
            )
        if self.seed is not None and (type(self.seed) is not int or self.seed < 0):
            raise ValueError("maintenance.seed must be a nonnegative integer.")
        if type(self.replications) is not int or self.replications < 1:
            raise ValueError("maintenance.replications must be a positive integer.")
        if self.output_dir is not None and (
            not isinstance(self.output_dir, str)
            or not self.output_dir.strip()
            or "\x00" in self.output_dir
        ):
            raise ValueError("maintenance.output_dir must be a nonempty path string.")

    @classmethod
    def from_table(cls, value: object) -> "MaintenanceSettings":
        """Read a flattened scenario and nested cost table, rejecting unknown keys."""
        run_fields = {field.name for field in fields(cls)} - {"config"}
        values = _table_values(
            value, MaintenanceConfig, "maintenance", extra=run_fields
        )
        run = {key: values.pop(key) for key in run_fields & values.keys()}
        if "search" in run:
            search = _table_values(
                run["search"], MaintenanceSearch, "maintenance.search"
            )
            run["search"] = MaintenanceSearch(**search)
        costs = _table_values(
            values.pop("costs"), MaintenanceCosts, "maintenance.costs"
        )
        config = MaintenanceConfig(costs=MaintenanceCosts(**costs), **values)
        return cls(config, **run)


def _table_values(
    value: object,
    schema: type[MaintenanceConfig] | type[MaintenanceCosts] | type[MaintenanceSearch],
    label: str,
    *,
    extra: set[str] | None = None,
) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError(f"[{label}] must be a TOML table.")
    allowed = {field.name for field in fields(schema)}
    unknown = value.keys() - (allowed | (extra or set()))
    if unknown:
        raise ValueError(f"unknown settings in [{label}]: {', '.join(sorted(unknown))}")
    required = {
        field.name
        for field in fields(schema)
        if field.default is MISSING and field.default_factory is MISSING
    }
    missing = required - value.keys()
    if missing:
        raise ValueError(f"missing settings in [{label}]: {', '.join(sorted(missing))}")
    return dict(value)
