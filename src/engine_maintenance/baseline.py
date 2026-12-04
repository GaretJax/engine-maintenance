"""Predict remaining life and failure risk from age and fit-engine lifetimes."""

from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd

from .cohort import COHORT_COLUMNS, DEVELOPMENT_ROLES
from .dataset import KEY
from .settings import DEFAULT_RISK_HORIZON

REFERENCE_NAME = "age_baseline_reference.parquet"
AGE_KEY = ["subset", "cycle"]


def _fit_lifetimes(splits: pd.DataFrame) -> pd.DataFrame:
    if splits.duplicated(KEY).any():
        raise ValueError("Engine splits must have unique engine keys.")
    fit = splits.loc[splits["partition"].eq("fit"), [*KEY, "cycles_to_failure"]]
    if fit.loc[:, KEY].isna().to_numpy().any():
        raise ValueError("Fit engines must have nonmissing subset and engine IDs.")
    lifetimes = fit["cycles_to_failure"]
    if not pd.api.types.is_integer_dtype(lifetimes) or not (
        lifetimes.gt(0).fillna(False).to_numpy().all()
    ):
        raise ValueError("Fit engines must have positive integer failure cycles.")
    return fit.sort_values(KEY, ignore_index=True)


def export_age_baseline(data_dir: Path) -> Path:
    """Export the fit-engine lifetimes needed to reuse the age baseline.

    Args:
        data_dir: Directory containing ``engine_splits.csv`` and receiving the export.

    Returns:
        Path to the Parquet reference artifact, with one row per fit engine.

    Raises:
        ValueError: The fit-engine lifetimes are missing or invalid.
    """
    reference = _fit_lifetimes(pd.read_csv(data_dir / "engine_splits.csv"))
    if reference.empty:
        raise ValueError("No fit engines found in engine_splits.csv.")
    return _save_parquet(reference, data_dir / REFERENCE_NAME)


def build_age_curve(
    reference: pd.DataFrame, *, horizon: int = DEFAULT_RISK_HORIZON
) -> pd.DataFrame:
    """Precompute age-only predictions for each subset and supported cycle.

    Args:
        reference: Fit-engine lifetimes from the baseline reference artifact.
        horizon: Inclusive failure-risk window in cycles after inspection.

    Returns:
        One row per subset and cycle with at least one surviving fit engine,
        starting at cycle 1. Mean RUL is stored as ``average_useful_cycles``.

    Raises:
        ValueError: The horizon is invalid.
    """
    if type(horizon) is not int or not 1 <= horizon < 2**63:
        raise ValueError(
            "The failure-risk horizon must be a positive integer below 2**63."
        )

    records = []
    for subset, engines in reference.groupby("subset", sort=True):
        lifetimes = engines["cycles_to_failure"].to_numpy()
        for age in range(1, int(lifetimes.max())):
            remaining = lifetimes[lifetimes > age] - age
            n = len(remaining)
            failures = int(np.count_nonzero(remaining <= horizon))
            std = float(remaining.std(ddof=1)) if n > 1 else np.nan
            records.append(
                (subset, age, float(remaining.mean()), std, n, failures, failures / n)
            )

    curve = pd.DataFrame(
        records,
        columns=pd.Index(
            [
                *AGE_KEY,
                "average_useful_cycles",
                "age_rul_std",
                "age_rul_n",
                "age_failure_n",
                "age_failure_prob",
            ]
        ),
    ).astype(
        {
            "cycle": "int64",
            "average_useful_cycles": "float64",
            "age_rul_std": "float64",
            "age_rul_n": "int64",
            "age_failure_n": "int64",
            "age_failure_prob": "float64",
        }
    )
    curve["risk_horizon"] = horizon
    return curve


def lookup_age_baseline(
    observations: pd.DataFrame, curve: pd.DataFrame
) -> pd.DataFrame:
    """Join new observations to the saved baseline without labels or engine IDs.

    Args:
        observations: Rows with ``subset`` and ``cycle`` and optional identifying fields.
        curve: The age curve with unique subset–cycle keys.

    Returns:
        Input observations in their original order with baseline estimates added.
        Unmatched observations have zero support and missing mean RUL and risk.
    """
    predictions = observations.merge(
        curve, on=AGE_KEY, how="left", validate="many_to_one"
    )
    for count in ("age_rul_n", "age_failure_n"):
        predictions[count] = predictions[count].fillna(0).astype("int64")
    return predictions


def predict_age_baseline(
    splits: pd.DataFrame, cohort: pd.DataFrame, *, horizon: int = DEFAULT_RISK_HORIZON
) -> pd.DataFrame:
    """Predict RUL and empirical failure risk for each inspection.

    Args:
        splits: Engine-level partitions and failure cycles from prepare-data.
        cohort: Eligible calibration and validation rows from build-cohort.
        horizon: Positive number of cycles over which to estimate failure risk.

    Returns:
        Cohort rows with the mean and sample standard deviation of remaining
        lifetimes, support count, horizon, failure count, and failure probability.
        With no support the point forecast is zero; probability is missing.
        Standard deviation is missing with fewer than two supporting engines.

    Raises:
        ValueError: The horizon is invalid or input keys or partitions are invalid.
    """
    curve = build_age_curve(_fit_lifetimes(splits), horizon=horizon)
    return _predict_cohort(cohort, curve, horizon=horizon)


def _predict_cohort(
    cohort: pd.DataFrame, curve: pd.DataFrame, *, horizon: int
) -> pd.DataFrame:
    if (
        cohort.duplicated(KEY).any()
        or not cohort["partition"].isin(DEVELOPMENT_ROLES).to_numpy().all()
    ):
        raise ValueError(
            "Expected one inspection per calibration or validation engine."
        )

    predictions = lookup_age_baseline(cohort.loc[:, COHORT_COLUMNS], curve).rename(
        columns={"average_useful_cycles": "age_rul"}
    )
    # Keep the original zero-RUL fallback for the development scorecard only.
    predictions["age_rul"] = predictions["age_rul"].fillna(0.0)
    predictions["risk_horizon"] = horizon
    return predictions


def save_age_baseline(
    data_dir: Path, *, horizon: int = DEFAULT_RISK_HORIZON
) -> tuple[Path, Path, Path]:
    """Write fit lifetimes, the age curve, and cohort predictions.

    Args:
        data_dir: Directory containing the prepared splits and inspection cohort.
        horizon: Inclusive failure-risk window in cycles after inspection.

    Returns:
        Paths to the lifetime reference, age curve, and cohort predictions Parquet files.
    """
    reference = _fit_lifetimes(pd.read_csv(data_dir / "engine_splits.csv"))
    if reference.empty:
        raise ValueError("No fit engines found in engine_splits.csv.")
    cohort = pd.read_parquet(data_dir / "inspection_cohort.parquet")
    curve = build_age_curve(reference, horizon=horizon)
    predictions = _predict_cohort(cohort, curve, horizon=horizon)
    reference_path = data_dir / REFERENCE_NAME
    curve_path = data_dir / "age_baseline_curve.parquet"
    predictions_path = data_dir / "age_baseline.parquet"
    artifacts = (
        (reference_path, reference),
        (curve_path, curve),
        (predictions_path, predictions),
    )
    with TemporaryDirectory(dir=data_dir) as staging:
        stage = Path(staging)
        for path, frame in artifacts:
            frame.to_parquet(stage / path.name, index=False)
        for path, _ in artifacts:
            (stage / path.name).replace(path)
    return reference_path, curve_path, predictions_path


def _save_parquet(frame: pd.DataFrame, path: Path) -> Path:
    with TemporaryDirectory(dir=path.parent) as staging:
        pending = Path(staging) / path.name
        frame.to_parquet(pending, index=False)
        pending.replace(path)
    return path
