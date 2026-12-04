"""Run paired fit-only grid searches and refit sensor model winners."""

from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import partial
from pathlib import Path

import pandas as pd

from .sensor_cv import SensorFold, sensor_folds
from .sensor_evaluation import rul_error_metrics, score_inspections
from .sensor_training import (
    SensorModel,
    SensorTrainingSample,
    sample_sensor_training,
    save_sensor_models,
)
from .settings import Settings

TUNING_WINDOW = 2


@dataclass(frozen=True, slots=True)
class GridTuningResult[Model: SensorModel]:
    """Refitted subset winners and paired CV metrics for every candidate."""

    models: dict[str, Model]
    metrics: pd.DataFrame
    fold_metrics: pd.DataFrame


def _score_grid_fold[Config, Model: SensorModel](
    fold: SensorFold,
    *,
    grid: Sequence[Config],
    fit_candidate: Callable[[SensorTrainingSample, Config], Model],
    on_fit: Callable[[Model, int | None], None] | None,
) -> pd.DataFrame:
    sample = sample_sensor_training(fold.fitting, window=TUNING_WINDOW)
    parts = []
    for candidate, config in enumerate(grid):
        model = fit_candidate(sample, config)
        if on_fit is not None:
            on_fit(model, fold.number)
        scores = score_inspections(model, fold.held_out, fold.inspections)
        parts.append(scores.assign(candidate=candidate, fold=fold.number))
    return pd.concat(parts, ignore_index=True)


def _grid_metrics(scores: pd.DataFrame, *, by_fold: bool) -> pd.DataFrame:
    pairing = ["subset", "fold"] if by_fold else ["subset"]
    keys = [*pairing, "candidate"]
    metrics = pd.DataFrame(
        [
            {**group.iloc[0].loc[keys].to_dict(), **rul_error_metrics(group)}
            for _, group in scores.groupby(keys, sort=True)
        ]
    )
    reference = metrics.loc[metrics["candidate"].eq(0), [*pairing, "mae"]].rename(
        columns={"mae": "reference_mae"}
    )
    metrics = metrics.merge(reference, on=pairing, validate="many_to_one")
    metrics["mae_delta_vs_reference"] = metrics["mae"] - metrics["reference_mae"]
    if not by_fold:
        metrics = metrics.sort_values(["subset", "mae", "candidate"], ignore_index=True)
        metrics["rank"] = metrics.groupby("subset", sort=False).cumcount() + 1
    return metrics


def _describe_candidates[Config](
    metrics: pd.DataFrame,
    grid: Sequence[Config],
    describe: Callable[[Config], Mapping[str, int | None]],
) -> pd.DataFrame:
    configs = [describe(grid[index]) for index in metrics["candidate"]]
    position = 2 if "fold" in metrics else 1
    metrics.insert(position, "window", TUNING_WINDOW)
    for i, column in enumerate(configs[0], start=position + 1):
        metrics.insert(
            i, column, pd.array([cfg[column] for cfg in configs], dtype="Int64")
        )
    return metrics.drop(columns="candidate")


def tune_sensor_grid[Config, Model: SensorModel](
    train: pd.DataFrame,
    settings: Settings,
    grid: Sequence[Config],
    *,
    describe: Callable[[Config], Mapping[str, int | None]],
    fit_candidate: Callable[[SensorTrainingSample, Config], Model],
    refit_candidate: Callable[[SensorTrainingSample, Config], Model] | None = None,
    on_fit: Callable[[Model, int | None], None] | None = None,
    jobs: int = 1,
) -> GridTuningResult[Model]:
    """Rank configurations over individual out-of-fold inspections by subset.

    Args:
        train: Prepared training cycles. Non-fit partitions are ignored.
        settings: CV seed and inspection limits. The window must be two cycles.
        grid: Candidate configurations, reference first and then in tie-break order.
        describe: Ordered mapping of configuration fields to include in scorecards.
        fit_candidate: Fit a candidate on a sample prepared only from training engines.
        refit_candidate: Optional final fitter; defaults to the same as fit_candidate.
        on_fit: Optional diagnostics callback with model and fold number (None for
            the final refit). Must be thread-safe if jobs is greater than one.
        jobs: Maximum number of concurrent subset/fold searches.

    Returns:
        Refit winners, pooled per-subset CV rankings, and paired fold metrics.
        Folds with no eligible inspections are omitted.

    Raises:
        ValueError: Invalid search settings or insufficient fit data.
    """
    if settings.sensor_window != TUNING_WINDOW:
        raise ValueError(
            f"Sensor grid tuning requires sensor_window = {TUNING_WINDOW}."
        )
    if jobs < 1 or not grid:
        raise ValueError(
            "Sensor grid tuning requires at least one job and one candidate."
        )
    fit = train.loc[train["partition"].eq("fit")].reset_index(drop=True)
    if fit.empty:
        raise ValueError("No fit engines found. Run prepare-data first.")
    by_subset = {str(subset): rows for subset, rows in fit.groupby("subset", sort=True)}
    folds = []
    for subset, rows in by_subset.items():
        eligible = [
            fold for fold in sensor_folds(rows, settings) if not fold.inspections.empty
        ]
        if not eligible:
            raise ValueError(
                f"{subset}: no fit engines survived their cross-validation inspections."
            )
        folds.extend(eligible)

    evaluate_fold = partial(
        _score_grid_fold, grid=grid, fit_candidate=fit_candidate, on_fit=on_fit
    )
    if jobs == 1:
        parts = [evaluate_fold(fold) for fold in folds]
    else:
        with ThreadPoolExecutor(max_workers=min(jobs, len(folds))) as pool:
            parts = list(pool.map(evaluate_fold, folds))
    scores = pd.concat(parts, ignore_index=True)
    metrics = _grid_metrics(scores, by_fold=False)
    refit = refit_candidate if refit_candidate is not None else fit_candidate
    models = {}
    for subset, candidate in metrics.loc[
        metrics["rank"].eq(1), ["subset", "candidate"]
    ].itertuples(index=False, name=None):
        sample = sample_sensor_training(by_subset[subset], window=TUNING_WINDOW)
        model = refit(sample, grid[candidate])
        if on_fit is not None:
            on_fit(model, None)
        models[str(subset)] = model
    return GridTuningResult(
        models,
        _describe_candidates(metrics, grid, describe),
        _describe_candidates(_grid_metrics(scores, by_fold=True), grid, describe),
    )


def save_grid_result[Model: SensorModel](
    result: GridTuningResult[Model], artifact_path: Path, *, metrics_prefix: str
) -> tuple[Path, Path, Path]:
    """Write a model artifact and both cross-validation scorecards beside it."""
    artifact = save_sensor_models(result.models, artifact_path)
    cv_path = artifact_path.parent / f"{metrics_prefix}_cv_metrics.csv"
    folds_path = artifact_path.parent / f"{metrics_prefix}_cv_folds.csv"
    result.metrics.to_csv(cv_path, index=False)
    result.fold_metrics.to_csv(folds_path, index=False)
    return artifact, cv_path, folds_path
