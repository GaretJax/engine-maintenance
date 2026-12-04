"""Train and persist subset-specific ridge regression models for RUL."""

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge
from sklearn.pipeline import Pipeline, make_pipeline
from sklearn.preprocessing import StandardScaler

from .features import SensorReference
from .sensor_training import (
    load_fit_cycles,
    load_sensor_models,
    sample_sensor_training,
    save_sensor_models,
    sensor_prediction_features,
)
from .settings import Settings, load_settings

RIDGE_ALPHA = 10.0
ARTIFACT_NAME = "ridge_models.joblib"


@dataclass(frozen=True, slots=True)
class RidgeModel:
    """Fitted ridge pipeline and the sensor preprocessing needed to reuse it."""

    subset: str
    window: int
    reference: SensorReference
    feature_columns: tuple[str, ...]
    estimator: Pipeline

    def predict(
        self, histories: pd.DataFrame, *, at: pd.Index | None = None
    ) -> pd.Series:
        """Estimate nonnegative RUL from unlabeled histories.

        Args:
            histories: Contiguous, cycle-1 histories or prefixes in this subset.
            at: Optional input index labels to score after building features.

        Returns:
            Predicted RUL in cycles, indexed by the selected input rows.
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
        return pd.Series(
            np.maximum(0.0, values), index=selected.index, name="ridge_rul"
        )


def fit_ridge(fitting: pd.DataFrame, *, window: int) -> RidgeModel:
    """Fit normalization, scaling, and weighted ridge regression on one subset.

    Args:
        fitting: Complete run-to-failure histories from fitting engines only.
        window: Trailing mean length, or zero for current readings only.

    Returns:
        The fitted ridge model and feature transformations.
    """
    sample = sample_sensor_training(fitting, window=window)
    estimator = make_pipeline(StandardScaler(), Ridge(alpha=RIDGE_ALPHA))
    estimator.fit(sample.features, sample.rul, ridge__sample_weight=sample.weights)
    return RidgeModel(
        subset=sample.subset,
        window=window,
        reference=sample.reference,
        feature_columns=tuple(str(column) for column in sample.features.columns),
        estimator=estimator,
    )


def save_ridge_models(data_dir: Path, settings: Settings | None = None) -> Path:
    """Train one ridge model per fit subset and save the fitted pipelines.

    Args:
        data_dir: Directory with prepared training cycles and receiving the artifact.
        settings: Sensor window settings. If omitted, load them from ``data_dir``.

    Returns:
        Path to the trusted local Joblib artifact.
    """
    if settings is None:
        settings = load_settings(data_dir)
    models = {
        str(subset): fit_ridge(rows, window=settings.sensor_window)
        for subset, rows in load_fit_cycles(data_dir).groupby("subset", sort=True)
    }
    return save_sensor_models(models, data_dir / ARTIFACT_NAME)


def load_ridge_models(path: Path) -> dict[str, RidgeModel]:
    """Load fitted ridge models from a trusted local Joblib file.

    Only use an artifact you trust and the same dependency versions as training.

    Args:
        path: Path to an artifact created by ``save_ridge_models``.

    Returns:
        Fitted ridge models keyed by C-MAPSS subset.
    """
    return load_sensor_models(path, RidgeModel)
