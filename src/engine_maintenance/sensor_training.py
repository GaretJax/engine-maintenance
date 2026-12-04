"""Share sensor-model training, prediction inputs, and local artifacts."""

from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Protocol

import joblib
import numpy as np
import pandas as pd
from numpy.typing import NDArray

from .dataset import KEY
from .features import (
    CYCLE_KEY,
    SensorReference,
    fit_sensor_reference,
    transform_sensor_features,
)


class SensorModel(Protocol):
    """A fitted RUL model for one subset of compatible engine histories."""

    @property
    def subset(self) -> str:
        """Return the subset expected by the model."""
        ...

    @property
    def window(self) -> int:
        """Return the trailing window used in training."""
        ...

    @property
    def feature_columns(self) -> tuple[str, ...]:
        """Return the fitted feature names in model order."""
        ...

    def predict(
        self, histories: pd.DataFrame, *, at: pd.Index | None = None
    ) -> pd.Series:
        """Predict RUL in cycles for selected or all input rows."""
        ...


@dataclass(frozen=True, slots=True)
class SensorTrainingSample:
    """Aligned cycle features, targets, and engine-balanced weights."""

    subset: str
    reference: SensorReference
    features: pd.DataFrame
    rul: pd.Series
    weights: NDArray[np.float64]


def sample_sensor_training(
    fitting: pd.DataFrame, *, window: int
) -> SensorTrainingSample:
    """Transform all fit cycles, then sample every third cycle and endpoints.

    Args:
        fitting: Complete run-to-failure histories for one subset's fitting engines.
        window: Trailing mean length, or zero for current readings only.

    Returns:
        Fit-only normalization and a sample with equal total weight per engine.

    Raises:
        ValueError: The fitting rows do not contain exactly one subset.
    """
    subsets = fitting["subset"].unique()
    if len(subsets) != 1:
        raise ValueError(
            "A sensor model needs fitting engines from exactly one subset."
        )
    reference = fit_sensor_reference(fitting)
    features = transform_sensor_features(fitting, reference, window=window)
    sample = _select_training_cycles(fitting)
    counts = sample.groupby(KEY)["cycle"].transform("size")
    weights = 1.0 / counts.to_numpy()
    return SensorTrainingSample(
        str(subsets[0]),
        reference,
        features.loc[sample.index],
        sample.loc[sample.index, "rul"],
        weights / weights.mean(),
    )


def _select_training_cycles(fit: pd.DataFrame) -> pd.DataFrame:
    return fit.loc[fit["cycle"].mod(3).eq(0) | fit["rul"].eq(0)]


def summarize_sensor_fit(
    data_dir: Path, models: Mapping[str, SensorModel]
) -> pd.DataFrame:
    """Report fit-engine counts, sampled rows, and saved model dimensions.

    Args:
        data_dir: Directory containing the prepared training cycles just used for fitting.
        models: Saved models keyed by subset.

    Returns:
        One summary row per fitted model.
    """
    fit = load_fit_cycles(data_dir)
    sampled = _select_training_cycles(fit)
    engines = fit.groupby("subset")["engine_id"].nunique().to_dict()
    cycles = sampled.groupby("subset").size().to_dict()
    return pd.DataFrame(
        [
            {
                "subset": subset,
                "fit_engines": engines[subset],
                "sampled_cycles": cycles[subset],
                "window": model.window,
                "features": len(model.feature_columns),
            }
            for subset, model in sorted(models.items())
        ]
    )


def sensor_prediction_features(
    histories: pd.DataFrame,
    reference: SensorReference,
    *,
    subset: str,
    window: int,
    feature_columns: tuple[str, ...],
    at: pd.Index | None = None,
) -> pd.DataFrame:
    """Recreate saved model inputs without consulting evaluation labels.

    Args:
        histories: Contiguous, cycle-1 histories or prefixes.
        reference: Saved fit-only sensor normalization.
        subset: Subset expected by the fitted model.
        window: Window used when the model was fitted.
        feature_columns: Fitted feature order.
        at: Optional input index labels to select after transforming histories.

    Returns:
        Feature rows in model order for the selected input cycles.

    Raises:
        ValueError: An input is in another subset or the histories have gaps.
    """
    if not histories["subset"].eq(subset).fillna(False).to_numpy().all():
        raise ValueError(f"This model only predicts for subset {subset}.")
    ordered = histories.sort_values(CYCLE_KEY)
    expected = ordered.groupby(KEY, sort=False).cumcount().to_numpy() + 1
    if not np.array_equal(ordered["cycle"].to_numpy(), expected):
        raise ValueError(
            "Prediction histories must be contiguous and start at cycle 1."
        )
    features = transform_sensor_features(histories, reference, window=window)
    selected = features.loc[:, list(feature_columns)]
    return selected if at is None else selected.loc[at]


def load_fit_cycles(data_dir: Path) -> pd.DataFrame:
    """Read only fit-engine cycles from the prepared training table."""
    fit = pd.read_parquet(
        data_dir / "train_cycles.parquet", filters=[("partition", "==", "fit")]
    )
    if fit.empty:
        raise ValueError("No fit engines found. Run prepare-data first.")
    return fit


def save_sensor_models(models: Mapping[str, SensorModel], path: Path) -> Path:
    """Write models to a local Joblib file after serialization succeeds."""
    with TemporaryDirectory(dir=path.parent) as staging:
        pending = Path(staging) / path.name
        joblib.dump(dict(models), pending, compress=3)
        pending.replace(path)
    return path


def load_sensor_models[T: SensorModel](path: Path, model_type: type[T]) -> dict[str, T]:
    """Reload subset models of the requested type from a trusted Joblib file.

    Joblib deserialization can execute code; do not use untrusted artifacts.

    Args:
        path: Model file from training in a dependency-compatible environment.
        model_type: Expected class of each fitted model.

    Returns:
        Models keyed by subset.

    Raises:
        ValueError: The file does not contain the expected models.
    """
    models = joblib.load(path)
    if not isinstance(models, dict) or not models:
        raise ValueError("Expected a nonempty mapping of subset sensor models.")
    typed: dict[str, T] = {}
    for subset, model in models.items():
        if (
            not isinstance(subset, str)
            or not isinstance(model, model_type)
            or subset != model.subset
        ):
            raise ValueError(
                f"Expected a mapping of subset models of type {model_type.__name__}."
            )
        typed[subset] = model
    return typed
