"""Audit fitting-engine sensor readings and visualize simulated wear."""

from collections.abc import Iterable
from pathlib import Path
from typing import cast

import numpy as np
import pandas as pd
from matplotlib.axes import Axes
from matplotlib.backends.backend_agg import FigureCanvasAgg
from matplotlib.figure import Figure

from .dataset import KEY, SENSORS, SUBSETS


def audit_sensors(fit: pd.DataFrame, expected_regimes: pd.Series) -> pd.DataFrame:
    """Count flat sensors and unusual readings by subset.

    Args:
        fit: Prepared cycle rows for fitting engines only.
        expected_regimes: Expected operating-condition counts indexed by subset.

    Returns:
        Per-subset flat sensors and 1.5-IQR counts. Sensor–regime pairs with
        zero IQR are excluded from both the numerator and the denominator.

    Raises:
        ValueError: Observed regime counts do not match the subset inventory.
    """
    regimes = fit["setting_1"].round().astype(int)
    audits = []
    for subset, cycles in fit.groupby("subset", sort=True):
        readings = cycles[SENSORS]
        by_regime = readings.groupby(regimes)
        flagged = assessed = 0
        for _, group in by_regime:
            q1 = cast(pd.Series, group.quantile(0.25))
            q3 = cast(pd.Series, group.quantile(0.75))
            iqr = q3 - q1
            usable = iqr.gt(0)
            outside = group.lt(q1 - 1.5 * iqr) | group.gt(q3 + 1.5 * iqr)
            flagged += int(outside.loc[:, usable].to_numpy().sum())
            assessed += len(group) * int(usable.sum())
        distinct = cast(pd.Series, readings.nunique())
        flat = [
            name
            for name, count in zip(SENSORS, distinct.to_numpy(), strict=True)
            if count == 1
        ]
        audits.append(
            {
                "subset": subset,
                "fit_regimes": by_regime.ngroups,
                "flat_sensor_count": len(flat),
                "flat_sensors": ", ".join(flat) or "none",
                "flagged_cells": flagged,
                "assessed_cells": assessed,
                "flagged_pct": round(100 * flagged / assessed, 2) if assessed else None,
            }
        )
    if not audits:
        raise ValueError("No fit engines found in the prepared training table.")
    audit = pd.DataFrame(audits).set_index("subset")
    observed = audit["fit_regimes"].sort_index()
    expected = expected_regimes.sort_index()
    if observed.to_dict() != expected.to_dict():
        raise ValueError(
            f"Operating regimes differ from the inventory: expected {expected.to_dict()}, "
            f"found {observed.to_dict()}."
        )
    return audit


def expand_sensor_specs(
    fit: pd.DataFrame, specs: Iterable[tuple[str, int | None, int | None]]
) -> list[tuple[str, int, int]]:
    """Expand wildcard specifications into unique fit-engine sensor selections.

    Args:
        fit: Prepared cycle rows for fitting engines only.
        specs: Subset, engine ID, and sensor number per request. Use ``*`` for
            any subset and ``None`` for any engine ID or sensor number.

    Returns:
        Concrete selections in request order, with duplicates removed.

    Raises:
        ValueError: A specification matches no fit engines or has an invalid sensor.
    """
    engines = fit.loc[:, KEY].drop_duplicates().sort_values(KEY)
    selections: dict[tuple[str, int, int], None] = {}
    for subset, engine_id, sensor in specs:
        if sensor is not None and not 1 <= sensor <= len(SENSORS):
            raise ValueError(f"Sensor must be between 1 and {len(SENSORS)}.")
        matches = engines
        if subset != "*":
            matches = matches.loc[matches["subset"].eq(subset)]
        if engine_id is not None:
            matches = matches.loc[matches["engine_id"].eq(engine_id)]
        if matches.empty:
            raise ValueError(
                f"No fit engines match --sensor {subset} {engine_id or '*'} {sensor or '*'}."
            )
        numbers = range(1, len(SENSORS) + 1) if sensor is None else (sensor,)
        for subset_id, fit_id in matches.itertuples(index=False, name=None):
            for number in numbers:
                selections[(str(subset_id), int(fit_id), number)] = None
    return list(selections)


def save_lifetime_plot(fit: pd.DataFrame, path: Path, *, seed: int) -> None:
    """Save a scatter plot of fit-engine lifetimes with a median per subset.

    Args:
        fit: Prepared cycle rows for fitting engines only.
        path: Output image path.
        seed: Seed used only to jitter the lifetime scatter horizontally.
    """
    figure, axis = _new_plot()
    lifetimes = fit.groupby(KEY)["cycle"].max()
    rng = np.random.default_rng(seed)
    for position, subset in enumerate(SUBSETS):
        if subset not in lifetimes.index.get_level_values("subset"):
            continue
        values = lifetimes.loc[subset].to_numpy()
        axis.scatter(
            position + rng.uniform(-0.16, 0.16, len(values)),
            values,
            s=10,
            color="#407a88",
            alpha=0.42,
            edgecolors="none",
        )
        axis.hlines(
            np.median(values), position - 0.23, position + 0.23, color="#202a32"
        )
    axis.set(
        xticks=range(len(SUBSETS)),
        xticklabels=SUBSETS,
        ylabel="Cycles to failure",
        title="Fit-engine lifetimes by subset",
    )

    figure.savefig(path, dpi=150)


def save_sensor_plot(
    fit: pd.DataFrame, path: Path, *, subset: str, engine_id: int, sensor: int
) -> None:
    """Plot raw readings and a trailing 10-cycle mean for one fit engine.

    Args:
        fit: Prepared cycle rows for fitting engines only.
        path: Output image path.
        subset: C-MAPSS subset that identifies the engine together with its ID.
        engine_id: Engine ID within the subset.
        sensor: Sensor number from 1 through 21.

    Raises:
        ValueError: The engine is not in the fit data or the sensor is invalid.
    """
    if not 1 <= sensor <= len(SENSORS):
        raise ValueError(f"Sensor must be between 1 and {len(SENSORS)}.")
    engine = fit.loc[fit["subset"].eq(subset) & fit["engine_id"].eq(engine_id)]
    if engine.empty:
        raise ValueError(f"No fit engine {engine_id} in {subset}.")
    engine = engine.sort_values("cycle")
    readings = engine[SENSORS[sensor - 1]]
    cycles = engine["cycle"].to_numpy()
    figure, axis = _new_plot()
    axis.plot(cycles, readings.to_numpy(), color="#98b9c0", lw=0.9, label="Measured")
    axis.plot(
        cycles,
        readings.rolling(10, min_periods=1).mean().to_numpy(),
        color="#923820",
        lw=2,
        label="Trailing 10-cycle mean",
    )
    axis.set(
        xlabel="Observed cycle",
        ylabel=f"Sensor {sensor:02d} (archive units)",
        title=f"{subset} · engine {engine_id}",
    )
    axis.legend(frameon=False)
    figure.savefig(path, dpi=150)


def _new_plot() -> tuple[Figure, Axes]:
    figure = Figure(figsize=(7, 4), layout="constrained")
    FigureCanvasAgg(figure)
    axis = figure.add_subplot()
    axis.spines[["top", "right"]].set_visible(False)
    axis.grid(axis="y", alpha=0.16)
    return figure, axis
