# Aircraft engine maintenance implementation

From the project root:

```sh
cd implementation
uv sync --locked
uv run engine-maintenance --help
uv run python -c "import engine_maintenance"
```

The development interpreter is pinned to Python 3.13 in `.python-version`.
The project uses a `src/` layout: `src/engine_maintenance/` is the importable
package, and `cli.py` is the Click entry point. As notebook steps are ported,
put the reusable logic in library modules and have the CLI call those modules.

## Linting and formatting

Ruff is installed as a development dependency by `uv sync --locked`. From
`implementation/`:

```sh
uv run --locked ruff check .
uv run --locked ruff format --check .
```

Run `uv run --locked ruff format .` to apply formatting. Use Google-style
docstrings: start with a short summary, then add `Args:`, `Returns:`, and
`Raises:` sections where they clarify the contract. Keep simple docstrings
to one line.

## Optional: use direnv

With the direnv shell hook installed, run `direnv allow` from `implementation/`
after reviewing `.envrc`. Once `uv sync --locked` has installed the project,
you can run `engine-maintenance` directly from this directory or its
subdirectories. The `.envrc` only adds `.venv/bin` to `PATH`; it does not
install dependencies.

## Prepare the data

```sh
uv run engine-maintenance prepare-data
```

The CLI looks for `settings.toml` in the working directory, then walks upward
and uses the nearest match. To select a file explicitly, place `--settings`
before the subcommand, for example:

```sh
uv run engine-maintenance --settings .cmapss-data/settings.toml prepare-data
```

`CMAPSS_SETTINGS` can also specify the file. The archive and tables are stored
in `data_dir`, which defaults to the directory containing the settings file.
Relative paths are resolved from that directory, not from where you run the
command. Absolute paths and `~` are also supported. If automatic lookup finds
no file, the CLI uses built-in defaults and stores the data in `.cmapss-data`
under the working directory.

### Application settings

Subcommands share one `Settings` object. The current keys control the data
location and dataset preparation:

```toml
data_dir = "."
source_url = "https://zenodo.org/records/15346912/files/CMAPSSData.zip?download=1"
expected_sha256 = "74bef434a34db25c7bf72e668ea4cd52afe5f2cf8e44367c55a82bfd91a5a34f"
seed = 15774
inspection_min = 40
inspection_max = 215
```

These are the built-in defaults. The file and each key are optional; unknown
keys and invalid values are rejected. Inspection bounds are inclusive. For a
mirror of the same archive, change only `source_url`. If you intentionally
select a different archive, use its trusted checksum and a fresh data directory
so the cached ZIP is not mistaken for the new source.

### Preparation steps

The command mirrors the data-preparation steps in sections 1–2 of the
[project notebook](../resources/Aircraft_Engine_Predictive_Maintenance%20%281%29.ipynb):

1. Download the [versioned NASA archive](https://doi.org/10.5281/zenodo.15346912)
   as `CMAPSSData.zip`, or reuse the local copy. Verify it against the configured
   SHA-256 before reading it. A mismatched archive is rejected, not replaced.
2. Decompress the train and test text files directly from the ZIP for FD001–FD004.
   Validate the schema and cycle histories. Official test answers remain in the ZIP.
3. Compute uncapped training RUL and reproduce the seeded engine-level fit,
   calibration, and validation splits and planned inspection ages.
4. Write or refresh these four files in the data directory:

   | File | Contents |
   | --- | --- |
   | `train_cycles.parquet` | Training cycles with RUL and partition |
   | `test_cycles.parquet` | Official test cycles, inputs only |
   | `engine_splits.csv` | One row per training engine, including any planned inspection |
   | `subset_inventory.csv` | Engine and cycle counts by subset |

The workspace's [original data files](../data/README.md) are not used or modified.
Feature engineering, inspection-cohort filtering, and model training are later steps.
