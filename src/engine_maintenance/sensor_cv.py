"""Plan reproducible engine-grouped sensor model comparisons."""

from collections.abc import Iterator
from dataclasses import dataclass

import numpy as np
import pandas as pd

from .dataset import SUBSETS
from .settings import Settings

N_FOLDS = 3


@dataclass(frozen=True, slots=True)
class SensorFold:
    """One fit-partition split and its eligible held-out inspections."""

    number: int
    fitting: pd.DataFrame
    held_out: pd.DataFrame
    inspections: pd.DataFrame


def sensor_folds(fit: pd.DataFrame, settings: Settings) -> Iterator[SensorFold]:
    """Assign whole engines to folds and draw one inspection per fit engine.

    Args:
        fit: Prepared fit histories for exactly one subset, with unique indices.
        settings: Seed and inclusive inspection age bounds.

    Yields:
        Numbered folds with disjoint engine groups and only pre-failure inspections.
        A fold with no surviving inspections is still yielded.

    Raises:
        ValueError: The subset has too few fit engines for the requested folds.
    """
    ids = np.unique(fit["engine_id"].to_numpy())
    subset = str(fit["subset"].iloc[0])
    if len(ids) < N_FOLDS:
        raise ValueError(
            f"{subset}: need at least {N_FOLDS} fit engines for cross-validation."
        )
    seed = np.random.SeedSequence(settings.seed, spawn_key=(SUBSETS.index(subset),))
    fold_seed, visit_seed = seed.spawn(2)
    shuffled = np.random.default_rng(fold_seed).permutation(ids)
    ages = np.random.default_rng(visit_seed).integers(
        settings.inspection_min, settings.inspection_max, size=len(ids), endpoint=True
    )
    plans = dict(zip(ids, ages, strict=True))
    for number, held_out_ids in enumerate(np.array_split(shuffled, N_FOLDS), start=1):
        held_out_mask = fit["engine_id"].isin(held_out_ids.tolist())
        held_out = fit.loc[held_out_mask]
        inspections = held_out.loc[
            held_out["cycle"].eq(held_out["engine_id"].map(plans))
            & held_out["rul"].gt(0)
        ]
        yield SensorFold(number, fit.loc[~held_out_mask], held_out, inspections)
