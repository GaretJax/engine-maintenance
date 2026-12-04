"""Save aligned development forecasts and compare frozen models on validation."""

from collections.abc import Mapping
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd

from . import boosted_trees, neural_net, reference_forest, ridge, tuned_forest
from .baseline import lookup_age_baseline
from .cohort import COHORT_COLUMNS, DEVELOPMENT_ROLES
from .sensor_evaluation import (
    match_cohort_inspections,
    score_inspections,
    summarize_rul_scores,
)
from .sensor_training import SensorModel

FORECASTS_NAME = "inspection_forecasts.parquet"
COMPARISON_NAME = "validation_model_comparison.csv"
AGE_CURVE_NAME = "age_baseline_curve.parquet"
MODEL_LABELS = {
    "age_rul": "Age only",
    "ridge_rul": "Ridge",
    "reference_forest_rul": "Reference forest",
    "tuned_forest_rul": "Tuned forest",
    "boosted_rul": "Boosted trees",
    "neural_rul": "Neural net",
}
_SENSOR_COLUMNS = tuple(column for column in MODEL_LABELS if column != "age_rul")


def forecast_inspections(
    histories: pd.DataFrame,
    cohort: pd.DataFrame,
    age_curve: pd.DataFrame,
    models: Mapping[str, Mapping[str, SensorModel]],
    *,
    window: int,
) -> pd.DataFrame:
    """Score every model on the same saved calibration and validation rows.

    Args:
        histories: Prepared development histories with unique row indices.
        cohort: Fixed eligible inspections from the development partitions.
        age_curve: Saved fit-engine age baseline lookup table.
        models: Sensor models keyed by output column and then by subset.
        window: Expected sensor window shared by every assessed sensor model.

    Returns:
        One row per inspection in cohort order, with actual RUL, all six forecasts,
        and age-baseline support count. An unsupported age uses the development
        baseline's zero-cycle fallback, not a missing row or a dropped inspection.

    Raises:
        ValueError: A cohort match, model, window, or prediction is invalid.
    """
    if set(models) != set(_SENSOR_COLUMNS):
        raise ValueError("Expected one artifact for every sensor model family.")
    inspections = match_cohort_inspections(histories, cohort)
    forecasts = inspections.loc[:, COHORT_COLUMNS].copy()
    age = lookup_age_baseline(forecasts, age_curve)
    forecasts["age_rul"] = age["average_useful_cycles"].fillna(0.0).to_numpy()
    forecasts["age_rul_n"] = age["age_rul_n"].to_numpy()

    for subset, rows in inspections.groupby("subset", sort=False):
        subset_histories = histories.loc[histories["subset"].eq(subset)]
        for column, by_subset in models.items():
            model = by_subset.get(str(subset))
            name = MODEL_LABELS[column]
            if model is None:
                raise ValueError(f"Missing {name} model for {subset}.")
            if model.window != window:
                raise ValueError(
                    f"{name} model for {subset} uses a {model.window}-cycle window; "
                    f"expected {window}. Check the settings and artifacts."
                )
            scores = score_inspections(model, subset_histories, rows)
            forecasts.loc[rows.index, column] = scores["prediction"]
    values = forecasts.loc[:, list(MODEL_LABELS)].to_numpy(dtype=float)
    if not np.isfinite(values).all() or (values < 0).any():
        raise ValueError(
            "Every model must produce a finite nonnegative RUL for every inspection."
        )
    return forecasts.loc[:, [*COHORT_COLUMNS, *MODEL_LABELS, "age_rul_n"]].reset_index(
        drop=True
    )


def compare_validation_forecasts(forecasts: pd.DataFrame) -> pd.DataFrame:
    """Report validation accuracy in cycles, by subset and pooled across engines."""
    validation = forecasts.loc[forecasts["partition"].eq("validation")]
    if validation.empty:
        raise ValueError(
            "No eligible validation inspections. Check the cohort from build-cohort."
        )
    parts = []
    for column in MODEL_LABELS:
        scores = validation[["subset", "rul", column]].rename(
            columns={column: "prediction"}
        )
        metrics = summarize_rul_scores(scores)
        metrics.insert(0, "model", column)
        metrics.insert(0, "partition", "validation")
        parts.append(metrics)
    return pd.concat(parts, ignore_index=True)


def load_forecast_models(data_dir: Path) -> dict[str, Mapping[str, SensorModel]]:
    """Load the five frozen model families from trusted local artifacts."""
    final_neural = neural_net.load_neural_nets(
        data_dir / neural_net.DEPTH_ARTIFACT_NAME
    )
    if any(
        model.estimator.max_iter != neural_net.EPOCH_LIMIT
        for model in final_neural.values()
    ):
        raise ValueError(
            f"Expected final neural models trained with the {neural_net.EPOCH_LIMIT}-epoch cap. "
            "Run train-neural-net --depth-comparison before scoring."
        )
    return {
        "ridge_rul": ridge.load_ridge_models(data_dir / ridge.ARTIFACT_NAME),
        "reference_forest_rul": reference_forest.load_reference_forests(
            data_dir / reference_forest.ARTIFACT_NAME
        ),
        "tuned_forest_rul": tuned_forest.load_tuned_forests(
            data_dir / tuned_forest.ARTIFACT_NAME
        ),
        "boosted_rul": boosted_trees.load_boosted_trees(
            data_dir / boosted_trees.ARTIFACT_NAME
        ),
        "neural_rul": final_neural,
    }


def _check_scoring_inputs(data_dir: Path) -> None:
    prerequisites = {
        "train_cycles.parquet": "prepare-data",
        "inspection_cohort.parquet": "build-cohort",
        AGE_CURVE_NAME: "age-baseline",
        ridge.ARTIFACT_NAME: "train-ridge",
        reference_forest.ARTIFACT_NAME: "train-reference-forest",
        tuned_forest.ARTIFACT_NAME: "train-tuned-forest",
        boosted_trees.ARTIFACT_NAME: "train-boosted-trees",
        neural_net.DEPTH_ARTIFACT_NAME: "train-neural-net --depth-comparison",
    }
    for name, command in prerequisites.items():
        path = data_dir / name
        if not path.is_file():
            raise FileNotFoundError(f"Missing {path}. Run {command} first.")


def save_inspection_scores(
    data_dir: Path, *, window: int
) -> tuple[pd.DataFrame, pd.DataFrame, tuple[Path, Path]]:
    """Load trusted fitted artifacts, then save forecasts and validation metrics.

    Args:
        data_dir: Prepared data and trusted Joblib models, also receiving outputs.
        window: Expected window for all fitted sensor models.

    Returns:
        Development forecasts, validation metrics, and their output paths.
    """
    _check_scoring_inputs(data_dir)
    cohort = pd.read_parquet(data_dir / "inspection_cohort.parquet")
    histories = pd.read_parquet(
        data_dir / "train_cycles.parquet",
        filters=[("partition", "in", DEVELOPMENT_ROLES)],
    ).reset_index(drop=True)
    curve = pd.read_parquet(data_dir / AGE_CURVE_NAME)
    forecasts = forecast_inspections(
        histories, cohort, curve, load_forecast_models(data_dir), window=window
    )
    comparison = compare_validation_forecasts(forecasts)
    forecasts_path, comparison_path = (
        data_dir / FORECASTS_NAME,
        data_dir / COMPARISON_NAME,
    )
    with TemporaryDirectory(dir=data_dir) as staging:
        stage = Path(staging)
        forecasts.to_parquet(stage / FORECASTS_NAME, index=False)
        comparison.to_csv(stage / COMPARISON_NAME, index=False)
        (stage / FORECASTS_NAME).replace(forecasts_path)
        (stage / COMPARISON_NAME).replace(comparison_path)
    return forecasts, comparison, (forecasts_path, comparison_path)
