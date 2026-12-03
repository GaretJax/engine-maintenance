"""Draw planned inspections and select the development evaluation cohort."""

from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd

from .dataset import KEY, SUBSETS
from .settings import Settings, load_settings

SPLIT_COLUMNS = [*KEY, "partition", "cycles_to_failure"]
COHORT_COLUMNS = [*KEY, "partition", "cycle", "rul"]
DEVELOPMENT_ROLES = ("calibration", "validation")


def draw_inspections(splits: pd.DataFrame, settings: Settings) -> pd.DataFrame:
    """Draw one inspection per calibration or validation engine, without redraws.

    Args:
        splits: One row per training engine, with partition and failure cycle.
        settings: Random seed and inclusive inspection cycle bounds.

    Returns:
        One row per planned inspection, including draws at or after failure.

    Raises:
        ValueError: Split keys, partitions, or failure cycles are invalid.
    """
    engines = splits.loc[:, SPLIT_COLUMNS]
    if engines.loc[:, KEY].isna().to_numpy().any() or engines.duplicated(KEY).any():
        raise ValueError("Engine splits must have unique, nonmissing engine keys.")
    if not engines["partition"].isin(("fit", *DEVELOPMENT_ROLES)).to_numpy().all():
        raise ValueError("Engine splits contain an unknown partition.")
    if not engines["subset"].isin(SUBSETS).to_numpy().all():
        raise ValueError("Engine splits contain an unknown subset.")
    failures = engines["cycles_to_failure"]
    if not pd.api.types.is_integer_dtype(failures) or not (
        failures.gt(0).fillna(False).to_numpy().all()
    ):
        raise ValueError("Engine splits must contain positive integer failure cycles.")

    draws = engines.loc[engines["partition"].isin(DEVELOPMENT_ROLES)].sort_values(KEY)
    offsets = {subset: k for k, subset in enumerate(SUBSETS)}
    ages = [
        np.random.default_rng(settings.seed + 1000 + offsets[str(subset)]).integers(
            settings.inspection_min,
            settings.inspection_max,
            size=len(group),
            endpoint=True,
        )
        for subset, group in draws.groupby("subset", sort=True)
    ]
    draws["inspection_cycle"] = (
        np.concatenate(ages) if ages else np.array([], dtype=int)
    )
    draws["in_cohort"] = draws["inspection_cycle"].lt(draws["cycles_to_failure"])
    return draws.reset_index(drop=True)


def select_inspections(train: pd.DataFrame, draws: pd.DataFrame) -> pd.DataFrame:
    """Match eligible draws to the corresponding cycle rows and uncapped RUL.

    Args:
        train: Prepared run-to-failure training cycles.
        draws: Planned inspection rows from ``draw_inspections``.

    Returns:
        One row per eligible engine, identified by subset, engine ID, and cycle.

    Raises:
        ValueError: An eligible inspection is duplicated, missing, or inconsistent
            with the training cycle's partition or RUL.
    """
    eligible = draws.loc[
        draws["in_cohort"], [*SPLIT_COLUMNS, "inspection_cycle"]
    ].rename(columns={"inspection_cycle": "cycle"})
    if (
        eligible.duplicated(KEY).any()
        or not eligible["partition"].isin(DEVELOPMENT_ROLES).to_numpy().all()
    ):
        raise ValueError(
            "Expected one eligible inspection per calibration or validation engine."
        )
    cohort = eligible.merge(
        train.loc[:, COHORT_COLUMNS],
        on=[*KEY, "cycle"],
        how="left",
        validate="one_to_one",
        suffixes=("", "_train"),
    )
    if cohort["rul"].isna().to_numpy().any():
        raise ValueError(
            "An eligible inspection has no matching training cycle with RUL."
        )
    if not cohort["partition"].eq(cohort["partition_train"]).to_numpy().all():
        raise ValueError(
            "Inspection partitions do not match training cycles. Rerun prepare-data."
        )
    expected_rul = cohort["cycles_to_failure"] - cohort["cycle"]
    if not (cohort["rul"].gt(0) & cohort["rul"].eq(expected_rul)).to_numpy().all():
        raise ValueError(
            "Inspection RUL must be positive and agree with the split's failure cycle."
        )
    return cohort.loc[:, COHORT_COLUMNS]


def build_cohort(data_dir: Path, settings: Settings | None = None) -> tuple[Path, Path]:
    """Build inspection artifacts without modifying the prepared dataset.

    Args:
        data_dir: Directory containing the prepared dataset and receiving outputs.
        settings: Application settings. If omitted, load them from the data directory.

    Returns:
        Paths to the inspection draws CSV and eligible cohort Parquet, respectively.
    """
    if settings is None:
        settings = load_settings(data_dir)
    splits = pd.read_csv(data_dir / "engine_splits.csv")
    train = pd.read_parquet(data_dir / "train_cycles.parquet", columns=COHORT_COLUMNS)
    draws = draw_inspections(splits, settings)
    cohort = select_inspections(train, draws)
    draws_path = data_dir / "inspection_draws.csv"
    cohort_path = data_dir / "inspection_cohort.parquet"
    with TemporaryDirectory(dir=data_dir) as staging:
        stage = Path(staging)
        draws.to_csv(stage / draws_path.name, index=False)
        cohort.to_parquet(stage / cohort_path.name, index=False)
        (stage / draws_path.name).replace(draws_path)
        (stage / cohort_path.name).replace(cohort_path)
    return draws_path, cohort_path
