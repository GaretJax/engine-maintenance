"""Tune and persist histogram-gradient-boosted RUL models."""

from dataclasses import dataclass
from functools import partial
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from threadpoolctl import threadpool_limits

from .features import SensorReference
from .sensor_training import (
    SensorTrainingSample,
    load_fit_cycles,
    load_sensor_models,
    sensor_prediction_features,
)
from .sensor_tuning import (
    TUNING_WINDOW,
    GridTuningResult,
    save_grid_result,
    tune_sensor_grid,
)
from .settings import Settings

ARTIFACT_NAME = "boosted_trees.joblib"
MAX_LEAF_NODES = (7, 15, 31)
MIN_LEAF_ROWS = (3, 8, 20)
BOOST_THREADS = 2


@dataclass(frozen=True, slots=True)
class BoostConfig:
    """Per-tree leaf count cap and minimum number of rows per leaf."""

    max_leaf_nodes: int
    min_samples_leaf: int


REFERENCE_CONFIG = BoostConfig(15, 20)
# Candidate order breaks ties: reference first, then fewer leaves and larger minimum leaf size.
BOOST_GRID = (
    REFERENCE_CONFIG,
    *(
        BoostConfig(cap, rows)
        for cap in MAX_LEAF_NODES
        for rows in reversed(MIN_LEAF_ROWS)
        if (cap, rows)
        != (REFERENCE_CONFIG.max_leaf_nodes, REFERENCE_CONFIG.min_samples_leaf)
    ),
)


@dataclass(frozen=True, slots=True)
class BoostedTrees:
    """Fitted histogram boosting estimator and its preprocessing for inference."""

    subset: str
    window: int
    reference: SensorReference
    feature_columns: tuple[str, ...]
    estimator: HistGradientBoostingRegressor

    def predict(
        self, histories: pd.DataFrame, *, at: pd.Index | None = None
    ) -> pd.Series:
        """Predict nonnegative RUL at selected rows of contiguous, unlabeled histories."""
        selected = sensor_prediction_features(
            histories,
            self.reference,
            subset=self.subset,
            window=self.window,
            feature_columns=self.feature_columns,
            at=at,
        )
        if selected.empty:
            return pd.Series(index=selected.index, dtype=float, name="boosted_rul")
        with threadpool_limits(limits=BOOST_THREADS, user_api="openmp"):
            values = self.estimator.predict(selected)
        return pd.Series(
            np.maximum(0.0, values), index=selected.index, name="boosted_rul"
        )


def _fit_boost_sample(
    sample: SensorTrainingSample, config: BoostConfig, *, seed: int
) -> BoostedTrees:
    estimator = HistGradientBoostingRegressor(
        loss="squared_error",
        max_iter=100,
        learning_rate=0.06,
        max_leaf_nodes=config.max_leaf_nodes,
        min_samples_leaf=config.min_samples_leaf,
        max_depth=None,
        # Scikit-learn accepts bool or "auto"; its constructor annotation infers str.
        early_stopping=False,  # pyright: ignore[reportArgumentType]
        random_state=seed,
    )
    estimator.fit(sample.features, sample.rul, sample_weight=sample.weights)
    return BoostedTrees(
        subset=sample.subset,
        window=TUNING_WINDOW,
        reference=sample.reference,
        feature_columns=tuple(str(column) for column in sample.features.columns),
        estimator=estimator,
    )


def _describe(config: BoostConfig) -> dict[str, int]:
    return {
        "max_leaf_nodes": config.max_leaf_nodes,
        "min_samples_leaf": config.min_samples_leaf,
    }


def tune_boosted_trees(
    train: pd.DataFrame, settings: Settings
) -> GridTuningResult[BoostedTrees]:
    """Tune leaf controls on fit-only grouped CV, then refit one winner per subset.

    Args:
        train: Prepared run-to-failure cycles. Non-fit partitions are ignored.
        settings: CV seed and inspection limits. The sensor window must be 2.

    Returns:
        Refit models, subset rankings, and paired fold-level metrics.
    """
    seed = int(np.random.SeedSequence(settings.seed).generate_state(1)[0])
    with threadpool_limits(limits=BOOST_THREADS, user_api="openmp"):
        return tune_sensor_grid(
            train,
            settings,
            BOOST_GRID,
            describe=_describe,
            fit_candidate=partial(_fit_boost_sample, seed=seed),
        )


def save_boosted_trees(
    data_dir: Path, settings: Settings
) -> tuple[GridTuningResult[BoostedTrees], tuple[Path, Path, Path]]:
    """Tune on prepared fit cycles and write models and both CV scorecards."""
    result = tune_boosted_trees(load_fit_cycles(data_dir), settings)
    paths = save_grid_result(
        result, data_dir / ARTIFACT_NAME, metrics_prefix="boosted_trees"
    )
    return result, paths


def load_boosted_trees(path: Path) -> dict[str, BoostedTrees]:
    """Reload boosted-tree winners from a trusted, compatible Joblib artifact."""
    return load_sensor_models(path, BoostedTrees)
