"""Train and persist subset-specific reference forests for RUL prediction."""

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor

from .dataset import SUBSETS
from .features import SensorReference
from .sensor_training import (
    SensorTrainingSample,
    load_fit_cycles,
    load_sensor_models,
    sample_sensor_training,
    save_sensor_models,
    sensor_prediction_features,
)
from .settings import Settings, load_settings

ARTIFACT_NAME = "reference_forests.joblib"


@dataclass(frozen=True, slots=True)
class ForestConfig:
    """Tree-size controls for the otherwise fixed forest recipe."""

    max_depth: int | None
    min_samples_leaf: int


REFERENCE_CONFIG = ForestConfig(max_depth=12, min_samples_leaf=8)


@dataclass(frozen=True, slots=True)
class ReferenceForest:
    """Fitted forest and the sensor preprocessing needed to reuse it."""

    subset: str
    window: int
    forest_seed: int
    reference: SensorReference
    feature_columns: tuple[str, ...]
    estimator: RandomForestRegressor

    def predict(
        self, histories: pd.DataFrame, *, at: pd.Index | None = None
    ) -> pd.Series:
        """Estimate RUL without using partition labels or actual RUL.

        Args:
            histories: Contiguous, cycle-1 histories or prefixes in this subset.
            at: Optional input index labels at which to return predictions. Earlier
                rows in the supplied histories still contribute rolling features.

        Returns:
            Predicted RUL in cycles, indexed by the selected input rows.

        Raises:
            ValueError: A history belongs to another subset or its cycles have gaps.
        """
        selected = sensor_prediction_features(
            histories,
            self.reference,
            subset=self.subset,
            window=self.window,
            feature_columns=self.feature_columns,
            at=at,
        )
        values = (
            self.estimator.predict(selected)
            if len(selected)
            else np.array([], dtype=float)
        )
        return pd.Series(values, index=selected.index, name="reference_forest_rul")


def reference_forest_seed(seed: int) -> int:
    """Derive the forest's 32-bit seed separately from split and visit draws."""
    stream = np.random.SeedSequence(seed, spawn_key=(len(SUBSETS),))
    return int(stream.generate_state(1)[0])


def fit_reference_forest(
    fitting: pd.DataFrame, *, window: int, forest_seed: int
) -> ReferenceForest:
    """Fit preprocessing and the fixed forest configuration on one subset.

    Args:
        fitting: Complete run-to-failure histories from fitting engines only.
        window: Trailing mean length in cycles, or zero for current sensors only.
        forest_seed: Seed for the random forest estimator.

    Returns:
        The fitted model with its feature schema and sensor reference.

    Raises:
        ValueError: Fitting data do not contain exactly one subset.
    """
    sample = sample_sensor_training(fitting, window=window)
    return fit_forest_sample(
        sample, REFERENCE_CONFIG, window=window, forest_seed=forest_seed, jobs=2
    )


def fit_forest_sample(
    sample: SensorTrainingSample,
    config: ForestConfig,
    *,
    window: int,
    forest_seed: int,
    jobs: int = 1,
) -> ReferenceForest:
    """Fit one forest configuration on an already prepared fit-only sample.

    Args:
        sample: Sample and normalization fitted on the current training engines.
        config: Maximum depth and minimum rows per leaf.
        window: Trailing window used to prepare the sample.
        forest_seed: Seed shared across forest configurations.
        jobs: Worker threads for this forest.

    Returns:
        The fitted forest and its preprocessing for inference.
    """
    forest = RandomForestRegressor(
        n_estimators=48,
        max_depth=config.max_depth,
        min_samples_leaf=config.min_samples_leaf,
        max_features=0.65,
        max_samples=0.8,
        n_jobs=jobs,
        random_state=forest_seed,
    )
    forest.fit(sample.features, sample.rul, sample_weight=sample.weights)
    return ReferenceForest(
        subset=sample.subset,
        window=window,
        forest_seed=forest_seed,
        reference=sample.reference,
        feature_columns=tuple(str(column) for column in sample.features.columns),
        estimator=forest,
    )


def save_reference_forests(data_dir: Path, settings: Settings | None = None) -> Path:
    """Train one reference forest per fit subset and write one model artifact.

    Args:
        data_dir: Directory with prepared training cycles and receiving the artifact.
        settings: Seed and sensor window. If omitted, load settings from ``data_dir``.

    Returns:
        Path to the trusted local Joblib artifact.

    Raises:
        ValueError: The prepared data contain no fit engines.
    """
    if settings is None:
        settings = load_settings(data_dir)
    fit = load_fit_cycles(data_dir)
    forest_seed = reference_forest_seed(settings.seed)
    models = {
        str(subset): fit_reference_forest(
            rows, window=settings.sensor_window, forest_seed=forest_seed
        )
        for subset, rows in fit.groupby("subset", sort=True)
    }
    return save_sensor_models(models, data_dir / ARTIFACT_NAME)


def load_reference_forests(path: Path) -> dict[str, ReferenceForest]:
    """Load a reference-forest artifact from a trusted source only.

    Joblib deserialization can execute code. Never load untrusted artifacts, and
    use the same dependency versions as the environment that created the models.

    Args:
        path: Path to an artifact created by ``save_reference_forests``.

    Returns:
        Models keyed by C-MAPSS subset.

    Raises:
        ValueError: The artifact does not contain a mapping of reference forests.
    """
    return load_sensor_models(path, ReferenceForest)
