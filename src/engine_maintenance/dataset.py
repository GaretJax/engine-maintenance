"""Fetch and prepare NASA C-MAPSS turbofan degradation data."""

from hashlib import file_digest
from pathlib import Path
from shutil import copyfileobj
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.request import urlopen
from zipfile import ZipFile

import numpy as np
import pandas as pd

from .settings import Settings, load_settings

ARCHIVE_NAME = "CMAPSSData.zip"
SUBSETS = ("FD001", "FD002", "FD003", "FD004")
KEY = ["subset", "engine_id"]
SENSORS = [f"sensor_{i:02d}" for i in range(1, 22)]
FIELDS = [
    "engine_id",
    "cycle",
    *(f"setting_{i}" for i in range(1, 4)),
    *SENSORS,
]


def verify_archive(path: Path, settings: Settings = Settings()) -> None:
    """Verify the archive against the expected SHA-256 digest.

    Args:
        path: Local path to the ZIP archive.
        settings: Expected digest and source URL.

    Raises:
        ValueError: The archive does not match the expected digest.
    """
    with path.open("rb") as source:
        digest = file_digest(source, "sha256").hexdigest()
    if digest != settings.expected_sha256.lower():
        raise ValueError(
            f"Checksum mismatch for {path}. Check expected_sha256 or restore the archive "
            f"from {settings.source_url}."
        )


def fetch_archive(data_dir: Path, settings: Settings | None = None) -> Path:
    """Return a verified local copy of the C-MAPSS archive.

    Args:
        data_dir: Directory in which to cache the archive.
        settings: Archive settings. If omitted, load them from the data directory.

    Returns:
        Path to the verified ZIP archive.

    Raises:
        ValueError: The cached or downloaded archive fails checksum verification.
    """
    if settings is None:
        settings = load_settings(data_dir)
    data_dir.mkdir(parents=True, exist_ok=True)
    archive = data_dir / ARCHIVE_NAME
    if archive.exists():
        verify_archive(archive, settings)
        return archive

    with NamedTemporaryFile(dir=data_dir, suffix=".part", delete=False) as output:
        pending = Path(output.name)
        try:
            with urlopen(settings.source_url, timeout=90) as source:
                copyfileobj(source, output)
            output.close()
            verify_archive(pending, settings)
            pending.replace(archive)
        finally:
            pending.unlink(missing_ok=True)
    return archive


def read_cycles(bundle: ZipFile, kind: str) -> pd.DataFrame:
    """Read and validate cycle histories directly from the ZIP archive.

    Args:
        bundle: Open C-MAPSS ZIP archive.
        kind: Partition to read, either "train" or "test".

    Returns:
        Cycle rows for all four subsets, sorted by subset, engine ID, and cycle.

    Raises:
        ValueError: The rows have invalid fields, keys, or cycle sequences.
    """
    frames = []
    for subset in SUBSETS:
        with bundle.open(f"{kind}_{subset}.txt") as source:
            frame = pd.read_csv(source, sep=r"\s+", header=None)
        if frame.shape[1] != len(FIELDS):
            raise ValueError(
                f"{kind}/{subset}: expected {len(FIELDS)} fields, got {frame.shape[1]}"
            )
        frame.columns = FIELDS
        frame.insert(0, "subset", subset)
        frames.append(frame)
    cycles = pd.concat(frames, ignore_index=True).sort_values(
        [*KEY, "cycle"], ignore_index=True
    )
    if not np.isfinite(cycles[FIELDS].to_numpy(dtype=float)).all():
        raise ValueError(f"{kind}: missing or nonfinite measurements")
    if not all(
        pd.api.types.is_integer_dtype(cycles[col]) for col in ("engine_id", "cycle")
    ):
        raise ValueError(f"{kind}: engine IDs and cycles must be integers")
    if (
        np.any(cycles["engine_id"].to_numpy() <= 0)
        or cycles.duplicated([*KEY, "cycle"]).any()
    ):
        raise ValueError(f"{kind}: invalid engine IDs or duplicate cycle keys")
    expected = cycles.groupby(KEY, sort=False).cumcount() + 1
    if not np.array_equal(cycles["cycle"].to_numpy(), expected.to_numpy()):
        raise ValueError(f"{kind}: noncontiguous cycle history")
    return cycles


def make_engine_splits(
    train: pd.DataFrame, settings: Settings = Settings()
) -> pd.DataFrame:
    """Assign reproducible training partitions and planned inspection cycles.

    Args:
        train: Cycle-level training table containing subset, engine ID, and cycle.
        settings: Seed and inclusive inspection cycle bounds.

    Returns:
        One row per training engine, including its failure cycle. For calibration
        and validation engines, a draw enters the cohort only if its inspection
        cycle is strictly before failure. Fit engines have no draw or cohort flag.
    """
    parts = []
    for k, subset in enumerate(SUBSETS):
        subset_cycles = train.loc[train["subset"].eq(subset)]
        failure_cycles = subset_cycles.groupby("engine_id", sort=True)["cycle"].max()
        ids = failure_cycles.index.to_numpy()
        permuted = np.random.default_rng(settings.seed + k).permutation(ids)
        n = round(0.20 * len(ids))
        roles = pd.Series(
            "fit", index=pd.Index(ids, name="engine_id"), name="partition"
        )
        roles.loc[permuted[:n]] = "calibration"
        roles.loc[permuted[n : 2 * n]] = "validation"
        part = roles.reset_index()
        part.insert(0, "subset", subset)
        part["cycles_to_failure"] = failure_cycles.to_numpy()
        part["inspection_cycle"] = pd.Series(pd.NA, index=part.index, dtype="Int64")
        planned = part["partition"].ne("fit")
        part.loc[planned, "inspection_cycle"] = np.random.default_rng(
            settings.seed + 1000 + k
        ).integers(
            settings.inspection_min,
            settings.inspection_max + 1,
            size=int(planned.sum()),
        )
        part["in_cohort"] = part["inspection_cycle"].lt(part["cycles_to_failure"])
        parts.append(part)
    return pd.concat(parts, ignore_index=True)


def prepare_dataset(
    data_dir: Path, settings: Settings | None = None
) -> tuple[Path, ...]:
    """Fetch the C-MAPSS archive and write the prepared dataset tables.

    Args:
        data_dir: Directory for the source archive and prepared tables.
        settings: Application settings. If omitted, load them from the data directory.

    Returns:
        Paths to the train and test Parquet files, engine splits CSV, and
        subset inventory CSV, in that order.
    """
    if settings is None:
        settings = load_settings(data_dir)
    archive = fetch_archive(data_dir, settings)
    with ZipFile(archive) as bundle:
        train = read_cycles(bundle, "train")
        test = read_cycles(bundle, "test")
        for subset in SUBSETS:
            bundle.getinfo(
                f"RUL_{subset}.txt"
            )  # Check presence; leave official labels untouched.

    train["rul"] = (
        train.groupby(KEY, sort=False)["cycle"].transform("max") - train["cycle"]
    )
    splits = make_engine_splits(train, settings)
    train = train.merge(splits[[*KEY, "partition"]], on=KEY, validate="many_to_one")

    inventory = pd.DataFrame(
        {
            "subset": SUBSETS,
            "operating_conditions": [1, 6, 1, 6],
            "fault_modes": ["HPC", "HPC", "HPC + fan", "HPC + fan"],
        }
    ).set_index("subset")
    for kind, frame in (("train", train), ("test", test)):
        grouped = frame.groupby("subset")
        inventory[f"{kind}_engines"] = grouped["engine_id"].nunique()
        inventory[f"{kind}_cycles"] = grouped.size()

    attribution = {
        "source": "A. Saxena and K. Goebel (2008), NASA Ames Prognostics Data Repository",
        "doi": "10.5281/zenodo.15346912",
        "license": "CC BY 4.0",
        "source_url": settings.source_url,
        "source_sha256": settings.expected_sha256.lower(),
    }
    train.attrs.update(
        attribution,
        transformations="Named columns, subset ID, uncapped RUL, engine partition",
    )
    test.attrs.update(
        attribution,
        transformations="Named columns and subset ID; original truncated histories",
    )

    names = (
        "train_cycles.parquet",
        "test_cycles.parquet",
        "engine_splits.csv",
        "subset_inventory.csv",
    )
    with TemporaryDirectory(dir=data_dir) as staging:
        stage = Path(staging)
        train.to_parquet(stage / names[0], index=False, engine="pyarrow")
        test.to_parquet(stage / names[1], index=False, engine="pyarrow")
        splits.to_csv(stage / names[2], index=False)
        inventory.to_csv(stage / names[3])
        for name in names:
            (stage / name).replace(data_dir / name)
    return tuple(data_dir / name for name in names)
