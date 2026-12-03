"""Load and validate application settings."""

import re
import tomllib
from dataclasses import dataclass, fields
from pathlib import Path
from urllib.parse import urlsplit


@dataclass(frozen=True, slots=True)
class Settings:
    """Application-wide settings shared by CLI commands and library functions."""

    source_url: str = (
        "https://zenodo.org/records/15346912/files/CMAPSSData.zip?download=1"
    )
    expected_sha256: str = (
        "74bef434a34db25c7bf72e668ea4cd52afe5f2cf8e44367c55a82bfd91a5a34f"
    )
    seed: int = 15774
    inspection_min: int = 40
    inspection_max: int = 215
    data_dir: str = "."

    def __post_init__(self) -> None:
        """Validate setting types and ranges."""
        if (
            not isinstance(self.data_dir, str)
            or not self.data_dir.strip()
            or "\x00" in self.data_dir
        ):
            raise ValueError("data_dir must be a nonempty path string")
        if not isinstance(self.source_url, str):
            raise ValueError("source_url must be an HTTP or HTTPS URL")
        url = urlsplit(self.source_url)
        if url.scheme not in {"http", "https"} or not url.hostname:
            raise ValueError("source_url must be an HTTP or HTTPS URL")
        if not isinstance(self.expected_sha256, str) or not re.fullmatch(
            r"[0-9a-fA-F]{64}", self.expected_sha256
        ):
            raise ValueError(
                "expected_sha256 must contain exactly 64 hexadecimal digits"
            )
        if type(self.seed) is not int or self.seed < 0:
            raise ValueError("seed must be a nonnegative integer")
        if any(
            type(value) is not int
            for value in (self.inspection_min, self.inspection_max)
        ) or not (1 <= self.inspection_min <= self.inspection_max < 2**63):
            raise ValueError(
                "inspection bounds must be integers with 1 <= min <= max < 2**63"
            )


def load_settings(data_dir: Path) -> Settings:
    """Load optional overrides from ``settings.toml`` in the data directory.

    Args:
        data_dir: Directory containing the optional settings file.

    Returns:
        Validated settings with defaults for keys not present in the file.

    Raises:
        ValueError: The settings file contains invalid TOML, keys, or values.
    """
    try:
        return read_settings(data_dir / "settings.toml")
    except FileNotFoundError:
        return Settings()


def read_settings(path: Path) -> Settings:
    """Read and validate a specific TOML file.

    Args:
        path: Path to an existing settings file.

    Returns:
        Validated settings with defaults for omitted keys.

    Raises:
        FileNotFoundError: The settings file does not exist.
        ValueError: The file contains invalid TOML, keys, or values.
    """
    try:
        with path.open("rb") as source:
            values = tomllib.load(source)
        unknown = values.keys() - {field.name for field in fields(Settings)}
        if unknown:
            raise ValueError(f"unknown settings: {', '.join(sorted(unknown))}")
        return Settings(**values)
    except ValueError as exc:
        raise ValueError(f"{path}: {exc}") from exc
