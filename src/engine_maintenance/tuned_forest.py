"""Tune random-forest tree size on paired, fit-only engine inspections."""

from functools import partial
from pathlib import Path

import pandas as pd

from .reference_forest import (
    REFERENCE_CONFIG,
    ForestConfig,
    ReferenceForest,
    fit_forest_sample,
    reference_forest_seed,
)
from .sensor_training import load_fit_cycles, load_sensor_models
from .sensor_tuning import (
    TUNING_WINDOW,
    GridTuningResult,
    save_grid_result,
    tune_sensor_grid,
)
from .settings import Settings

ARTIFACT_NAME = "tuned_forests.joblib"
DEPTHS = (6, 12, 18, None)
LEAF_SIZES = (1, 3, 8, 24)
# Candidate order breaks exact ties: reference first, then shallower depth and larger leaf.
FOREST_GRID = (
    REFERENCE_CONFIG,
    *(
        ForestConfig(depth, leaf)
        for depth in DEPTHS
        for leaf in reversed(LEAF_SIZES)
        if (depth, leaf)
        != (REFERENCE_CONFIG.max_depth, REFERENCE_CONFIG.min_samples_leaf)
    ),
)

type ForestTuningResult = GridTuningResult[ReferenceForest]


def _describe(config: ForestConfig) -> dict[str, int | None]:
    return {"max_depth": config.max_depth, "min_samples_leaf": config.min_samples_leaf}


def tune_forests(
    train: pd.DataFrame, settings: Settings, *, jobs: int = 1
) -> ForestTuningResult:
    """Select and refit one forest per subset using the fixed 16-candidate grid.

    Args:
        train: Prepared run-to-failure cycle rows. Non-fit partitions are ignored.
        settings: Fit-only CV seed and inspection limits. The sensor window must be 2.
        jobs: Maximum number of subset/fold searches to run concurrently.

    Returns:
        Winners refit on all fit engines, per-subset rankings pooled over individual
        inspections, and per-fold scores. Folds with no eligible inspections are omitted.

    Raises:
        ValueError: Settings are invalid or a subset has insufficient fit data for CV.
    """
    fit = partial(
        fit_forest_sample,
        window=TUNING_WINDOW,
        forest_seed=reference_forest_seed(settings.seed),
    )
    return tune_sensor_grid(
        train,
        settings,
        FOREST_GRID,
        describe=_describe,
        fit_candidate=fit,
        refit_candidate=partial(fit, jobs=2),
        jobs=jobs,
    )


def save_tuned_forests(
    data_dir: Path, settings: Settings, *, jobs: int = 1
) -> tuple[ForestTuningResult, tuple[Path, Path, Path]]:
    """Tune on prepared fit data and write the models and both CV scorecards."""
    result = tune_forests(load_fit_cycles(data_dir), settings, jobs=jobs)
    return result, save_grid_result(
        result, data_dir / ARTIFACT_NAME, metrics_prefix="tuned_forest"
    )


def load_tuned_forests(path: Path) -> dict[str, ReferenceForest]:
    """Reload fitted forest winners from a trusted, compatible Joblib artifact."""
    return load_sensor_models(path, ReferenceForest)
