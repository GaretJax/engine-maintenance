"""Tune feedforward RUL regressors and record fit-only optimization curves."""

import warnings
from dataclasses import dataclass
from itertools import pairwise
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.exceptions import ConvergenceWarning
from sklearn.neural_network import MLPRegressor
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits

from .dataset import SENSORS, SETTINGS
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

ARTIFACT_NAME = "neural_nets.joblib"
DEPTH_ARTIFACT_NAME = "neural_nets_depth.joblib"
EPOCH_LIMIT = 500
# Exact CV MAE ties prefer the reference width and then the smaller network.
WIDTH_GRID = ((24,), (12,), (48,))
DEPTH_GRID = (*WIDTH_GRID, (20, 10), (10, 9), (38, 13))
N_INPUTS = 1 + len(SETTINGS) + 2 * len(SENSORS)


@dataclass(frozen=True, slots=True)
class NeuralNet:
    """Fitted MLP and the feature/target transformations required for inference."""

    subset: str
    window: int
    reference: SensorReference
    feature_columns: tuple[str, ...]
    feature_scaler: StandardScaler
    target_scaler: StandardScaler
    estimator: MLPRegressor

    def predict(
        self, histories: pd.DataFrame, *, at: pd.Index | None = None
    ) -> pd.Series:
        """Predict nonnegative RUL in cycles from contiguous, unlabeled histories."""
        selected = sensor_prediction_features(
            histories,
            self.reference,
            subset=self.subset,
            window=self.window,
            feature_columns=self.feature_columns,
            at=at,
        )
        if selected.empty:
            return pd.Series(index=selected.index, dtype=float, name="neural_rul")
        scaled = np.asarray(
            self.estimator.predict(self.feature_scaler.transform(selected))
        )
        cycles = np.asarray(
            self.target_scaler.inverse_transform(scaled.reshape(-1, 1))
        ).ravel()
        return pd.Series(
            np.maximum(0.0, cycles), index=selected.index, name="neural_rul"
        )


def _fit_neural_sample(
    sample: SensorTrainingSample, hidden_layers: tuple[int, ...], *, seed: int
) -> NeuralNet:
    feature_scaler = StandardScaler().fit(sample.features)
    target = sample.rul.to_numpy(dtype=float).reshape(-1, 1)
    target_scaler = StandardScaler().fit(target, sample_weight=sample.weights)
    estimator = MLPRegressor(
        hidden_layer_sizes=hidden_layers,
        activation="relu",
        solver="adam",
        max_iter=EPOCH_LIMIT,
        tol=0.0005,
        n_iter_no_change=15,
        early_stopping=False,
        random_state=seed,
    )
    with warnings.catch_warnings():
        # Epoch-limit hits are retained per fit in the training-loss artifact.
        warnings.filterwarnings(
            "ignore",
            message="Stochastic Optimizer: Maximum iterations.*",
            category=ConvergenceWarning,
        )
        estimator.fit(
            feature_scaler.transform(sample.features),
            np.asarray(target_scaler.transform(target)).ravel(),
            sample_weight=sample.weights,
        )
    return NeuralNet(
        sample.subset,
        TUNING_WINDOW,
        sample.reference,
        tuple(str(column) for column in sample.features.columns),
        feature_scaler,
        target_scaler,
        estimator,
    )


def tune_neural_nets(
    train: pd.DataFrame, settings: Settings, *, depth_comparison: bool = False
) -> tuple[GridTuningResult[NeuralNet], pd.DataFrame]:
    """Compare widths or matched-size depths using the same fixed engine folds.

    Args:
        train: Prepared run-to-failure cycles. Non-fit partitions are ignored.
        settings: CV seed and inspection limits. The window must be two cycles.
        depth_comparison: Also evaluate a two-layer match for each single-layer width.

    Returns:
        Refit winners with CV scorecards, and one training-loss row per epoch
        for each candidate/fold fit and each final refit.
    """
    seed = np.random.SeedSequence(settings.seed).generate_state(1)[0].item()
    traces = []

    def describe(layers: tuple[int, ...]) -> dict[str, int | None]:
        row: dict[str, int | None] = {"hidden_units": layers[0]}
        if depth_comparison:
            row["second_layer_units"] = layers[1] if len(layers) > 1 else None
            row["parameters"] = sum(
                (inputs + 1) * units
                for inputs, units in pairwise((N_INPUTS, *layers, 1))
            )
        return row

    def record_fit(model: NeuralNet, fold: int | None) -> None:
        estimator = model.estimator
        sizes = estimator.hidden_layer_sizes
        layers = (sizes,) if isinstance(sizes, int) else tuple(sizes)
        traces.append(
            pd.DataFrame(
                {
                    "subset": model.subset,
                    "stage": "refit" if fold is None else "cross-validation",
                    "fold": fold,
                    **describe(layers),
                    "epoch": range(1, len(estimator.loss_curve_) + 1),
                    "training_loss": estimator.loss_curve_,
                    "epochs_run": estimator.n_iter_,
                    "epoch_limit": estimator.max_iter,
                    "at_epoch_cap": estimator.n_iter_ == estimator.max_iter,
                }
            )
        )

    # Small dense batches benefit from avoiding multithreaded BLAS overhead.
    with threadpool_limits(limits=1, user_api="blas"):
        result = tune_sensor_grid(
            train,
            settings,
            DEPTH_GRID if depth_comparison else WIDTH_GRID,
            describe=describe,
            fit_candidate=lambda sample, layers: _fit_neural_sample(
                sample, layers, seed=seed
            ),
            on_fit=record_fit,
        )
    losses = pd.concat(traces, ignore_index=True).astype({"fold": "Int64"})
    if depth_comparison:
        losses["second_layer_units"] = losses["second_layer_units"].astype("Int64")
    return result, losses


def save_neural_nets(
    data_dir: Path, settings: Settings, *, depth_comparison: bool = False
) -> tuple[GridTuningResult[NeuralNet], tuple[Path, Path, Path, Path]]:
    """Save refitted winners, CV results, and loss traces for the selected experiment."""
    result, losses = tune_neural_nets(
        load_fit_cycles(data_dir), settings, depth_comparison=depth_comparison
    )
    artifact = DEPTH_ARTIFACT_NAME if depth_comparison else ARTIFACT_NAME
    prefix = "neural_net_depth" if depth_comparison else "neural_net"
    paths = save_grid_result(result, data_dir / artifact, metrics_prefix=prefix)
    loss_path = data_dir / f"{prefix}_training_loss.csv"
    losses.to_csv(loss_path, index=False)
    return result, (*paths, loss_path)


def load_neural_nets(path: Path) -> dict[str, NeuralNet]:
    """Reload neural nets from a trusted, compatible local Joblib artifact."""
    return load_sensor_models(path, NeuralNet)
