"""Fit regime-specific normalization and build causal sensor features."""

from dataclasses import dataclass

import numpy as np
import pandas as pd

from .dataset import KEY, SENSORS, SETTINGS
from .settings import DEFAULT_SENSOR_WINDOW, validate_sensor_window

CYCLE_KEY = [*KEY, "cycle"]


@dataclass(frozen=True, slots=True)
class SensorReference:
    """Sensor means and population standard deviations by subset and regime."""

    means: pd.DataFrame
    scales: pd.DataFrame


def fit_sensor_reference(rows: pd.DataFrame) -> SensorReference:
    """Estimate sensor normalization from the supplied fitting histories only.

    Args:
        rows: Cycle rows from the training engines in the current split or fold.

    Returns:
        Reference indexed by subset and rounded operating setting 1.
    """
    if rows.empty:
        raise ValueError("No training rows for sensor normalization.")
    regime = pd.Series(
        np.rint(rows["setting_1"].to_numpy()).astype(int),
        index=rows.index,
        name="regime",
    )
    groups = rows.loc[:, SENSORS].groupby([rows["subset"], regime], sort=True)
    return SensorReference(groups.mean(), groups.std(ddof=0))


def transform_sensor_features(
    rows: pd.DataFrame,
    reference: SensorReference,
    *,
    window: int = DEFAULT_SENSOR_WINDOW,
) -> pd.DataFrame:
    """Build features at each cycle using only that cycle and earlier readings.

    Args:
        rows: Contiguous cycle histories (or prefixes) with unique indices.
        reference: Normalization fitted independently of the evaluation engines.
        window: Trailing mean length in cycles. Zero keeps current readings only.

    Returns:
        Features aligned to the input index: cycle, settings, normalized sensors,
        and optional trailing means of the normalized readings.

    Raises:
        ValueError: The window is invalid, rows are ambiguous, or a regime was
            absent in the training reference.
    """
    validate_sensor_window(window)
    if not rows.index.is_unique or rows.duplicated(CYCLE_KEY).any():
        raise ValueError("Sensor feature rows must have unique indices and cycle keys.")
    ordered = rows.sort_values(CYCLE_KEY)
    regimes = pd.MultiIndex.from_arrays(
        [ordered["subset"], ordered["setting_1"].round().astype(int)],
        names=reference.means.index.names,
    )
    indices = reference.means.index.get_indexer(regimes)
    if np.any(indices < 0):
        missing = sorted(
            {pair for pair, i in zip(regimes, indices, strict=True) if i < 0}
        )
        raise ValueError(
            f"Operating regimes missing from the training reference: {missing}."
        )

    center = reference.means.to_numpy()[indices]
    scale = reference.scales.to_numpy()[indices]
    difference = ordered.loc[:, SENSORS].to_numpy(dtype=float) - center
    normalized = np.divide(
        difference, scale, out=np.zeros_like(difference), where=scale > 1e-8
    )
    current = pd.DataFrame(normalized, columns=pd.Index(SENSORS), index=ordered.index)
    features = [ordered.loc[:, ["cycle", *SETTINGS]], current]
    if window:
        trailing = (
            current.groupby([ordered[key] for key in KEY], sort=False)
            .rolling(window, min_periods=1)
            .mean()
            .droplevel(list(range(len(KEY))))
        )
        features.append(trailing.add_suffix(f"_mean{window}"))
    return pd.concat(features, axis=1).reindex(rows.index)
