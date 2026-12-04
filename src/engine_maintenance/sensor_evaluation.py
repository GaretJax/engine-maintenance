"""Score trained sensor models at fixed engine inspections."""

from collections.abc import Mapping
from pathlib import Path

import numpy as np
import pandas as pd

from .cohort import COHORT_COLUMNS, DEVELOPMENT_ROLES
from .dataset import FIELDS, KEY
from .features import CYCLE_KEY
from .sensor_training import SensorModel


def match_validation_inspections(
    histories: pd.DataFrame, cohort: pd.DataFrame
) -> pd.DataFrame:
    """Locate each saved validation inspection in its prepared history.

    Args:
        histories: Validation cycle rows with unique indices.
        cohort: Prepared inspection cohort, possibly including calibration rows.

    Returns:
        One history row per saved validation inspection, retaining its input index.

    Raises:
        ValueError: The cohort is empty, ambiguous, or mismatched to the histories.
    """
    return match_cohort_inspections(
        histories, cohort.loc[cohort["partition"].eq("validation")]
    )


def match_cohort_inspections(
    histories: pd.DataFrame, cohort: pd.DataFrame
) -> pd.DataFrame:
    """Match saved development rows to prepared histories in cohort order.

    Args:
        histories: Prepared cycle rows with unique indices.
        cohort: Eligible calibration or validation inspections, one per engine.

    Returns:
        Matching history rows, retaining their input indices for prediction.

    Raises:
        ValueError: The cohort is empty, invalid, or mismatched to the histories.
    """
    planned = cohort.loc[:, COHORT_COLUMNS]
    if (
        planned.empty
        or planned.isna().to_numpy().any()
        or planned.duplicated(KEY).any()
        or not planned["partition"].isin(DEVELOPMENT_ROLES).all()
        or not planned["rul"].gt(0).all()
    ):
        raise ValueError(
            "Expected one eligible inspection per development engine. Rerun build-cohort."
        )
    matches = planned.merge(
        histories.loc[:, COHORT_COLUMNS].reset_index(names="row_id"),
        on=COHORT_COLUMNS,
        how="left",
        validate="one_to_one",
        indicator=True,
    )
    if not matches["_merge"].eq("both").all():
        raise ValueError(
            "Inspection cohort does not match the prepared histories. Rerun build-cohort."
        )
    return histories.loc[matches["row_id"]]


def score_inspections(
    model: SensorModel, histories: pd.DataFrame, inspections: pd.DataFrame
) -> pd.DataFrame:
    """Predict one RUL per inspection using only readings through that cycle.

    Args:
        model: Fitted sensor model for the subset being evaluated.
        histories: Prepared histories whose indices identify individual cycles.
        inspections: Selected history rows with their actual RUL targets.

    Returns:
        Engine and cycle keys, actual RUL, and predicted RUL for each inspection.
    """
    inspection_ages = inspections.set_index(KEY)["cycle"]
    keys = pd.MultiIndex.from_frame(histories.loc[:, KEY])
    last_visible = inspection_ages.reindex(keys).to_numpy()
    visible = histories.loc[
        histories["cycle"].to_numpy() <= last_visible, ["subset", *FIELDS]
    ]
    scores = inspections.loc[:, [*CYCLE_KEY, "rul"]].copy()
    scores["prediction"] = model.predict(visible, at=inspections.index)
    return scores


def rul_error_metrics(scores: pd.DataFrame) -> dict[str, int | float]:
    """Measure count, MAE, RMSE, and signed bias over nonempty inspection scores."""
    error = scores["prediction"].to_numpy() - scores["rul"].to_numpy()
    return {
        "inspections": len(error),
        "mae": float(np.abs(error).mean()),
        "rmse": float(np.sqrt(np.square(error).mean())),
        "bias": float(error.mean()),
    }


def summarize_rul_scores(scores: pd.DataFrame) -> pd.DataFrame:
    """Compute inspection counts, MAE, RMSE and signed bias by subset and pooled.

    Args:
        scores: Inspection rows with subset, actual ``rul`` and ``prediction``.

    Returns:
        One row per subset plus a pooled row over individual inspections.
    """
    return pd.DataFrame(
        [
            {"subset": subset, **rul_error_metrics(group)}
            for subset, group in [*scores.groupby("subset", sort=True), ("All", scores)]
        ]
    )


def validate_sensor_models(
    data_dir: Path, models: Mapping[str, SensorModel]
) -> pd.DataFrame:
    """Report validation error for saved models without refitting or tuning.

    Args:
        data_dir: Directory containing the prepared cycles and inspection cohort.
        models: Fitted models keyed by subset.

    Returns:
        Per-subset and pooled metrics for the same saved validation inspections.

    Raises:
        ValueError: A validation subset has no model or models use different windows.
    """
    cohort = pd.read_parquet(
        data_dir / "inspection_cohort.parquet",
        filters=[("partition", "==", "validation")],
    )
    histories = pd.read_parquet(
        data_dir / "train_cycles.parquet", filters=[("partition", "==", "validation")]
    ).reset_index(drop=True)
    inspections = match_validation_inspections(histories, cohort)
    parts = []
    windows = set()
    for subset, group in inspections.groupby("subset", sort=True):
        model = models.get(str(subset))
        if model is None:
            raise ValueError(f"No fitted sensor model for validation subset {subset}.")
        windows.add(model.window)
        parts.append(
            score_inspections(
                model, histories.loc[histories["subset"].eq(subset)], group
            )
        )
    if len(windows) != 1:
        raise ValueError(
            "Expected the same sensor window across the validation models."
        )
    metrics = summarize_rul_scores(pd.concat(parts, ignore_index=True))
    metrics.insert(0, "stage", "validation")
    metrics.insert(0, "window", windows.pop())
    return metrics
