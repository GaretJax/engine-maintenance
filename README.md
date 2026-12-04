# Aircraft engine predictive maintenance

Python library and Click CLI for the MIT 15.774 project. It uses NASA's simulated C-MAPSS histories to forecast remaining useful life, calibrate failure risk, and replay maintenance dispatch under illustrative shop and cost assumptions.

## Quick start

From this repository (`implementation/` inside the course workspace), with `uv` installed:

```sh
uv sync --locked
uv run --locked engine-maintenance --help
uv run --locked python -c 'import engine_maintenance'
```

The checkout includes the [generated snapshot](docs/artifacts.md) in `.cmapss-data/`. View that data without a download or model training. The downloaded ZIP is excluded from Git; `prepare-data` can fetch and verify it when rebuilding. To rerun the example maintenance reports with the saved models:

```sh
uv run --locked engine-maintenance --settings settings.toml simulate-maintenance
uv run --locked engine-maintenance --settings settings.toml sweep-maintenance
```

These commands rewrite the shipped report paths by default. To keep the snapshot untouched, copy `settings.toml` and give the copy separate report paths, or follow the [fresh rebuild procedure](docs/pipeline.md#rebuild-in-a-fresh-data-directory).

## Documentation

| Topic | Guide |
| --- | --- |
| End-to-end stages and rebuild | [Pipeline](docs/pipeline.md) |
| Every subcommand and its inputs and outputs | [Command reference](docs/commands.md) |
| TOML options, defaults, and rerun rules | [Settings](docs/settings.md) |
| Fixed parameters, model selection, dispatch, and optimization | [Design decisions](docs/decisions.md) |
| Every generated file, schemas, and join keys | [Artifact catalog](docs/artifacts.md) |
| Browser/service boundary and existing Python entry points | [UI handoff](docs/ui-handoff.md) |
| Exploratory results within fixed shop scenarios | [Sweep results](docs/maintenance-sweep-results.md) |
| Browser app that re-simulates the shop floor live | [Web explorer](web/README.md) |

Start with the [documentation index](docs/README.md). The sweep reuses one simulated validation fleet to select and report settings; it is exploratory, not independently validated, and does not rank shop scenarios. A static web explorer in `web/` re-simulates the replay in the browser; `export-web` refreshes its data.

## Development

Python 3.13 is pinned in `.python-version`. The reusable library is in `src/engine_maintenance/`; `cli.py` is the Click entry point. Put shared logic in the library, not the CLI. Use Google-style docstrings. Only load trusted local Joblib artifacts in the locked environment. For optional direnv support, review `.envrc` and then run `direnv allow`; it only adds `.venv/bin` to `PATH`.

```sh
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked python -m unittest discover -s tests
pyright src tests  # separately installed Pyright, configured for .venv
uv lock --check --offline
```
