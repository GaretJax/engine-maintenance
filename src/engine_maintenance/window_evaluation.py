"""Evaluate sensor windows with a fixed forest and engine-grouped folds."""

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import pandas as pd

from .reference_forest import fit_reference_forest, reference_forest_seed
from .sensor_cv import sensor_folds
from .sensor_evaluation import (
    match_validation_inspections,
    score_inspections,
    summarize_rul_scores,
)
from .settings import Settings, validate_sensor_window


def _fit_and_score(
    fitting: pd.DataFrame,
    held_out: pd.DataFrame,
    inspections: pd.DataFrame,
    *,
    window: int,
    forest_seed: int,
) -> pd.DataFrame:
    forest = fit_reference_forest(fitting, window=window, forest_seed=forest_seed)
    return score_inspections(forest, held_out, inspections)


def _cross_validate_subset(
    fit: pd.DataFrame,
    settings: Settings,
    window: int,
    forest_seed: int,
) -> pd.DataFrame:
    predictions = [
        _fit_and_score(
            fold.fitting,
            fold.held_out,
            fold.inspections,
            window=window,
            forest_seed=forest_seed,
        )
        for fold in sensor_folds(fit, settings)
        if not fold.inspections.empty
    ]
    if not predictions:
        subset = fit["subset"].iloc[0]
        raise ValueError(
            f"{subset}: no fit engines survived their cross-validation inspections."
        )
    return pd.concat(predictions, ignore_index=True)


def _score_validation(
    cycles: pd.DataFrame, cohort: pd.DataFrame, *, window: int, forest_seed: int
) -> pd.DataFrame:
    fit = cycles.loc[cycles["partition"].eq("fit")]
    histories = cycles.loc[cycles["partition"].eq("validation")]
    inspections = match_validation_inspections(histories, cohort)
    parts = [
        _fit_and_score(
            fit.loc[fit["subset"].eq(subset)],
            histories.loc[histories["subset"].eq(subset)],
            group,
            window=window,
            forest_seed=forest_seed,
        )
        for subset, group in inspections.groupby("subset", sort=True)
    ]
    return _summarize_scores(parts, stage="validation", window=window)


def _summarize_scores(
    parts: list[pd.DataFrame], *, stage: str, window: int
) -> pd.DataFrame:
    metrics = summarize_rul_scores(pd.concat(parts, ignore_index=True))
    metrics.insert(0, "stage", stage)
    metrics.insert(0, "window", window)
    return metrics


def evaluate_sensor_window(
    train: pd.DataFrame,
    settings: Settings,
    *,
    window: int,
    cohort: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """Compare predictions with true RUL on independent engine inspections.

    Args:
        train: Prepared cycle rows with run-to-failure RUL and engine partitions.
        settings: Seed and inclusive cross-validation inspection age bounds.
        window: One trailing sensor window, or zero for current sensors only.
        cohort: If supplied, also score its validation inspections after refitting
            on all fit engines. Calibration rows are ignored.

    Returns:
        Inspection count, MAE, RMSE, and signed bias by stage and subset, plus
        pooled metrics computed over individual inspections in each stage.
    """
    validate_sensor_window(window)
    cycles = train.reset_index(drop=True)
    fit = cycles.loc[cycles["partition"].eq("fit")]
    if fit.empty:
        raise ValueError("No fit engines found. Run prepare-data first.")

    forest_seed = reference_forest_seed(settings.seed)
    cv_parts = [
        _cross_validate_subset(group, settings, window, forest_seed)
        for _, group in fit.groupby("subset", sort=True)
    ]
    cv_metrics = _summarize_scores(cv_parts, stage="cross-validation", window=window)
    if cohort is None:
        return cv_metrics
    validation = _score_validation(
        cycles, cohort, window=window, forest_seed=forest_seed
    )
    return pd.concat([cv_metrics, validation], ignore_index=True)


def save_window_evaluation(
    data_dir: Path, settings: Settings, *, window: int, include_validation: bool = False
) -> tuple[pd.DataFrame, Path]:
    """Run one window experiment using the prepared training artifacts.

    Args:
        data_dir: Directory containing prepared training data and receiving metrics.
        settings: Seed and inclusive cross-validation inspection age bounds.
        window: One trailing sensor window, or zero for current sensors only.
        include_validation: Also refit and score the saved validation cohort.

    Returns:
        Results table and path to its CSV file.
    """
    partitions = ["fit", "validation"] if include_validation else ["fit"]
    cohort = (
        pd.read_parquet(data_dir / "inspection_cohort.parquet")
        if include_validation
        else None
    )
    train = pd.read_parquet(
        data_dir / "train_cycles.parquet", filters=[("partition", "in", partitions)]
    )
    metrics = evaluate_sensor_window(train, settings, window=window, cohort=cohort)
    suffix = "_with_validation" if include_validation else ""
    path = data_dir / f"sensor_window_{window}_metrics{suffix}.csv"
    metrics.to_csv(path, index=False)
    return metrics, path


def rank_sensor_windows(metrics: pd.DataFrame) -> pd.DataFrame:
    """Rank candidates by pooled CV MAE, breaking exact ties by shorter window.

    Args:
        metrics: Per-window metrics, optionally including validation rows.

    Returns:
        Pooled cross-validation rows in selection order.
    """
    pooled = metrics.loc[
        metrics["stage"].eq("cross-validation") & metrics["subset"].eq("All")
    ]
    return pooled.sort_values(["mae", "window"], ignore_index=True)


def save_window_sweep(
    data_dir: Path,
    settings: Settings,
    *,
    start: int,
    stop: int,
    include_validation: bool = False,
    jobs: int = 1,
    on_complete: Callable[[], None] | None = None,
) -> tuple[pd.DataFrame, int, Path]:
    """Select a sensor window on fixed engine-grouped CV and save all metrics.

    Args:
        data_dir: Directory containing prepared training data and receiving metrics.
        settings: Seed and inclusive cross-validation inspection age bounds.
        start: First positive window size to try.
        stop: Last window size to try, inclusive.
        include_validation: Read the validation cohort and score only the CV winner.
        jobs: Maximum number of candidate windows evaluated concurrently.
        on_complete: Optional callback after each window's cross-validation finishes.

    Returns:
        Metrics, selected window, and CSV path.

    Raises:
        ValueError: Window bounds are invalid or jobs is not positive.
    """
    validate_sensor_window(start)
    validate_sensor_window(stop)
    if not 1 <= start <= stop or jobs < 1:
        raise ValueError(
            "Expected 1 <= first window <= last window and at least one job."
        )

    train_path = data_dir / "train_cycles.parquet"
    fit = pd.read_parquet(train_path, filters=[("partition", "==", "fit")])
    windows = range(start, stop + 1)

    def evaluate(window: int) -> pd.DataFrame:
        return evaluate_sensor_window(fit, settings, window=window)

    def advance() -> None:
        if on_complete is not None:
            on_complete()

    by_window = {}
    if jobs == 1:
        for window in windows:
            by_window[window] = evaluate(window)
            advance()
    else:
        with ThreadPoolExecutor(max_workers=min(jobs, len(windows))) as pool:
            pending = {pool.submit(evaluate, window): window for window in windows}
            try:
                for result in as_completed(pending):
                    by_window[pending[result]] = result.result()
                    advance()
            finally:
                for result in pending:
                    result.cancel()

    metrics = pd.concat([by_window[window] for window in windows], ignore_index=True)
    winner = int(rank_sensor_windows(metrics)["window"].iloc[0])
    if include_validation:
        # Do not load validation rows or targets until the winner is fixed.
        cohort = pd.read_parquet(data_dir / "inspection_cohort.parquet")
        held_out = pd.read_parquet(
            train_path, filters=[("partition", "==", "validation")]
        )
        cycles = pd.concat([fit, held_out], ignore_index=True)
        forest_seed = reference_forest_seed(settings.seed)
        scores = _score_validation(
            cycles, cohort, window=winner, forest_seed=forest_seed
        )
        metrics = pd.concat([metrics, scores], ignore_index=True)

    suffix = "_with_validation" if include_validation else ""
    path = data_dir / f"sensor_windows_{start}_to_{stop}_metrics{suffix}.csv"
    metrics.to_csv(path, index=False)
    return metrics, winner, path
