"""Calibrate failure-within-horizon probabilities from frozen RUL forecasts."""

import json
from dataclasses import asdict, dataclass
from itertools import pairwise
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

from .cohort import COHORT_COLUMNS, DEVELOPMENT_ROLES
from .dataset import KEY
from .inspection_scoring import FORECASTS_NAME, MODEL_LABELS
from .settings import DEFAULT_RISK_HORIZON

RISK_COLUMNS = {
    column: f"{column.removesuffix('_rul')}_risk" for column in MODEL_LABELS
}
PREVALENCE_COLUMN = "prevalence_risk"
RISK_LABELS = {
    **{risk: MODEL_LABELS[forecast] for forecast, risk in RISK_COLUMNS.items()},
    PREVALENCE_COLUMN: "Event-rate baseline",
}
RELIABILITY_EDGES = (0.0, 0.10, 0.25, 0.50, 0.75, 1.0)


@dataclass(frozen=True, slots=True)
class LogisticCurve:
    """Standardization and logit coefficients for one RUL forecast column."""

    center: float
    scale: float
    slope: float
    intercept: float

    def predict(self, rul: pd.Series) -> pd.Series:
        """Convert predicted RUL to probabilities without reading any labels."""
        values = rul.to_numpy(dtype=float)
        if not np.isfinite(values).all() or (values < 0).any():
            raise ValueError("RUL forecasts must be finite and nonnegative.")
        logits = self.intercept + self.slope * ((values - self.center) / self.scale)
        return pd.Series(np.exp(-np.logaddexp(0.0, -logits)), index=rul.index)


@dataclass(frozen=True, slots=True)
class RiskCalibration:
    """Frozen calibration mapping and the constant event-rate reference."""

    horizon: int
    inspections: int
    events: int
    curves: dict[str, LogisticCurve]

    @property
    def prevalence(self) -> float:
        """Return the fraction of calibration engines that failed within the horizon."""
        return self.events / self.inspections

    def predict(self, forecasts: pd.DataFrame) -> pd.DataFrame:
        """Return one probability per model and the baseline without requiring actual RUL."""
        result = pd.DataFrame(index=forecasts.index)
        for column, curve in self.curves.items():
            result[RISK_COLUMNS[column]] = curve.predict(forecasts[[column]].iloc[:, 0])
        result[PREVALENCE_COLUMN] = self.prevalence
        return result


def load_risk_calibration(path: Path) -> RiskCalibration:
    """Load the coefficients and horizon written by ``save_failure_risk``."""
    try:
        record = json.loads(path.read_text(encoding="utf-8"))
        curves = {
            column: LogisticCurve(**values)
            for column, values in record["curves"].items()
        }
        calibration = RiskCalibration(
            record["horizon"], record["inspections"], record["events"], curves
        )
    except (ValueError, KeyError, TypeError, AttributeError) as exc:
        raise ValueError(
            "Invalid risk calibration artifact. Rerun calibrate-risk."
        ) from exc
    if (
        set(curves) != set(RISK_COLUMNS)
        or not 0 < calibration.events < calibration.inspections
    ):
        raise ValueError(
            "Incompatible risk calibration artifact. Rerun calibrate-risk."
        )
    if calibration.horizon < 1 or any(
        curve.scale <= 0
        or not np.isfinite(
            [curve.center, curve.scale, curve.slope, curve.intercept]
        ).all()
        for curve in curves.values()
    ):
        raise ValueError("Invalid horizon or coefficients. Rerun calibrate-risk.")
    return calibration


@dataclass(frozen=True, slots=True)
class RiskEvaluation:
    """Calibrators and their held-out forecasts, metrics, and reliability bins."""

    calibration: RiskCalibration
    validation: pd.DataFrame
    metrics: pd.DataFrame
    reliability: pd.DataFrame


def fit_risk_calibration(
    forecasts: pd.DataFrame, *, horizon: int = DEFAULT_RISK_HORIZON
) -> RiskCalibration:
    """Fit one pooled logistic curve per RUL forecast on calibration engines only.

    Args:
        forecasts: Saved inspection forecasts with partition and actual RUL columns.
        horizon: Inclusive failure-risk window in cycles after the inspection.

    Returns:
        Fixed logistic curves and the calibration event-rate baseline.

    Raises:
        ValueError: The horizon is invalid, calibration rows are invalid, or the
            calibration sample lacks either failures or survivors at the horizon.
    """
    if type(horizon) is not int or not 1 <= horizon < 2**63:
        raise ValueError(
            "The failure-risk horizon must be a positive integer below 2**63."
        )
    calibration = forecasts.loc[forecasts["partition"].eq("calibration")]
    _check_inspections(calibration)
    event = calibration["rul"].le(horizon)
    if event.nunique() != 2:
        raise ValueError(
            f"Calibration needs both failures and survivors at horizon {horizon} cycles."
        )
    curves = {}
    for column in MODEL_LABELS:
        values = calibration[[column]].to_numpy(dtype=float)
        if not np.isfinite(values).all() or (values < 0).any():
            raise ValueError(f"Invalid calibration RUL forecast: {column}.")
        scaler = StandardScaler().fit(values)
        model = LogisticRegression(C=10, solver="lbfgs").fit(
            scaler.transform(values), event
        )
        curves[column] = LogisticCurve(
            np.asarray(scaler.mean_).item(),
            np.asarray(scaler.scale_).item(),
            model.coef_.item(),
            model.intercept_.item(),
        )
    return RiskCalibration(horizon, len(calibration), int(event.sum()), curves)


def _check_inspections(rows: pd.DataFrame) -> None:
    if (
        rows.loc[:, COHORT_COLUMNS].isna().to_numpy().any()
        or rows.duplicated(KEY).any()
        or not rows["partition"].isin(DEVELOPMENT_ROLES).to_numpy().all()
    ):
        raise ValueError(
            "Expected one forecast per calibration or validation engine. Rerun score-inspections."
        )
    rul = rows["rul"].to_numpy(dtype=float)
    if not np.isfinite(rul).all() or (rul <= 0).any():
        raise ValueError(
            "Actual RUL must be finite and positive at each eligible inspection."
        )


def _risk_metrics(validation: pd.DataFrame, horizon: int) -> pd.DataFrame:
    rows = []
    for subset, group in [
        ("All", validation),
        *validation.groupby("subset", sort=True),
    ]:
        event = group["failure_event"].to_numpy(dtype=float)
        for model in RISK_LABELS:
            pred = group[model].to_numpy(dtype=float)
            rows.append(
                {
                    "risk_horizon": horizon,
                    "subset": subset,
                    "model": model,
                    "inspections": len(event),
                    "events": np.count_nonzero(event),
                    "mean_probability": pred.mean(),
                    "observed_rate": event.mean(),
                    "brier": np.square(pred - event).mean(),
                }
            )
    return pd.DataFrame(rows)


def _reliability_bins(validation: pd.DataFrame, horizon: int) -> pd.DataFrame:
    rows = []
    for model in RISK_LABELS:
        bin_ids = pd.cut(
            validation[model], RELIABILITY_EDGES, labels=False, include_lowest=True
        )
        for i, (lower, upper) in enumerate(pairwise(RELIABILITY_EDGES)):
            group = validation.loc[np.asarray(bin_ids) == i]
            count = len(group)
            if not count:
                continue
            events = group["failure_event"].sum()
            rate = events / count
            z = 1.959963984540054  # Standard-normal 97.5th percentile.
            denominator = 1 + z**2 / count
            center = (rate + z**2 / (2 * count)) / denominator
            half = (
                z
                * np.sqrt(rate * (1 - rate) / count + z**2 / (4 * count**2))
                / denominator
            )
            rows.append(
                {
                    "risk_horizon": horizon,
                    "model": model,
                    "bin_lower": lower,
                    "bin_upper": upper,
                    "inspections": count,
                    "events": events,
                    "mean_probability": group[model].mean(),
                    "observed_rate": rate,
                    "wilson_low": max(0.0, center - half),
                    "wilson_high": min(1.0, center + half),
                }
            )
    return pd.DataFrame(rows)


def evaluate_failure_risk(
    forecasts: pd.DataFrame, *, horizon: int = DEFAULT_RISK_HORIZON
) -> RiskEvaluation:
    """Fit on calibration only and compare the frozen probabilities on validation."""
    _check_inspections(forecasts)
    calibration = fit_risk_calibration(forecasts, horizon=horizon)
    validation = forecasts.loc[forecasts["partition"].eq("validation")].reset_index(
        drop=True
    )
    if validation.empty:
        raise ValueError(
            "No validation inspections. Rerun build-cohort and score-inspections."
        )
    probabilities = calibration.predict(validation)
    scored = pd.concat(
        [
            validation.assign(
                risk_horizon=horizon, failure_event=validation["rul"].le(horizon)
            ),
            probabilities,
        ],
        axis="columns",
    )
    return RiskEvaluation(
        calibration,
        scored,
        _risk_metrics(scored, horizon),
        _reliability_bins(scored, horizon),
    )


def save_failure_risk(
    data_dir: Path, *, horizon: int = DEFAULT_RISK_HORIZON
) -> tuple[RiskEvaluation, tuple[Path, ...]]:
    """Save horizon-specific coefficients, validation probabilities, and scorecards."""
    path = data_dir / FORECASTS_NAME
    if not path.is_file():
        raise FileNotFoundError(f"Missing {path}. Run score-inspections first.")
    evaluation = evaluate_failure_risk(pd.read_parquet(path), horizon=horizon)
    names = (
        f"risk_calibration_{horizon}.json",
        f"validation_risks_{horizon}.parquet",
        f"validation_risk_metrics_{horizon}.csv",
        f"validation_risk_reliability_{horizon}.csv",
    )
    paths = tuple(data_dir / name for name in names)
    with TemporaryDirectory(dir=data_dir) as staging:
        stage = Path(staging)
        (stage / names[0]).write_text(
            json.dumps(asdict(evaluation.calibration), indent=2) + "\n",
            encoding="utf-8",
        )
        evaluation.validation.to_parquet(stage / names[1], index=False)
        evaluation.metrics.to_csv(stage / names[2], index=False)
        evaluation.reliability.to_csv(stage / names[3], index=False)
        for name, destination in zip(names, paths, strict=True):
            (stage / name).replace(destination)
    return evaluation, paths
