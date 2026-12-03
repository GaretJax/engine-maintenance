"""Command-line entry point for the aircraft maintenance project."""

from dataclasses import dataclass
from pathlib import Path
from random import Random
from zipfile import BadZipFile

import click
from rich import box
from rich.console import Console
from rich.table import Table
from rich.text import Text

from .settings import Settings, read_settings


@dataclass(frozen=True, slots=True)
class Context:
    """Share the resolved settings and data directory across subcommands."""

    settings: Settings
    data_dir: Path
    settings_path: Path | None


pass_context = click.make_pass_decorator(Context)


def _find_settings(start: Path) -> Path | None:
    for directory in (start, *start.parents):
        candidate = directory / "settings.toml"
        if candidate.is_file():
            return candidate
    return None


@click.group()
@click.option(
    "--settings",
    "settings_path",
    type=click.Path(dir_okay=False, path_type=Path),
    envvar="CMAPSS_SETTINGS",
    help="TOML settings file. Defaults to the nearest settings.toml in this directory or its parents.",
)
@click.pass_context
def main(ctx: click.Context, settings_path: Path | None) -> None:
    """Run aircraft engine predictive maintenance commands."""
    cwd = Path.cwd()
    path = (
        settings_path.expanduser().absolute()
        if settings_path is not None
        else _find_settings(cwd)
    )
    try:
        if path is None:
            settings = Settings(data_dir=".cmapss-data")
            base_dir = cwd
        else:
            settings = read_settings(path)
            base_dir = path.parent
        data_dir = (base_dir / Path(settings.data_dir).expanduser()).resolve()
        ctx.obj = Context(settings, data_dir, path)
    except (OSError, ValueError) as exc:
        raise click.ClickException(str(exc)) from exc


@main.command("prepare-data")
@click.option(
    "--summary",
    is_flag=True,
    help="Show the subset inventory, dataset totals, and prepared table previews.",
)
@pass_context
def prepare_data(context: Context, summary: bool) -> None:
    """Fetch, verify, and prepare NASA C-MAPSS FD001–FD004."""
    from .dataset import prepare_dataset

    console = Console()
    console.print(
        Text.assemble(("Preparing C-MAPSS", "bold cyan"), " in ", str(context.data_dir))
    )
    try:
        paths = prepare_dataset(context.data_dir, context.settings)
    except (OSError, ValueError, KeyError, BadZipFile) as exc:
        raise click.ClickException(str(exc)) from exc
    for path in paths:
        console.print(Text.assemble(("Wrote", "green"), " ", path.name))
    if summary:
        try:
            _show_subset_inventory(console, context.data_dir / "subset_inventory.csv")
            rng = Random(context.settings.seed)
            for path in paths:
                _show_table_summary(console, path, rng)
        except (OSError, ValueError) as exc:
            raise click.ClickException(
                f"Could not summarize prepared tables: {exc}"
            ) from exc


def _show_subset_inventory(console: Console, path: Path) -> None:
    import pandas as pd

    inventory = pd.read_csv(path)
    table = Table(
        title="C-MAPSS subset inventory", box=box.SIMPLE_HEAVY, show_footer=True
    )
    table.add_column("Subset", footer="Total", style="cyan")
    table.add_column("Conditions", justify="right")
    table.add_column("Fault modes")
    metrics = (
        ("Train engines", "train_engines"),
        ("Train cycles", "train_cycles"),
        ("Test engines", "test_engines"),
        ("Test cycles", "test_cycles"),
    )
    for label, key in metrics:
        table.add_column(label, justify="right", footer=f"{inventory[key].sum():,}")
    keys = [
        "subset",
        "operating_conditions",
        "fault_modes",
        *(key for _, key in metrics),
    ]
    for subset, conditions, faults, *counts in inventory[keys].itertuples(
        index=False, name=None
    ):
        table.add_row(
            str(subset),
            str(conditions),
            str(faults),
            *(f"{count:,}" for count in counts),
        )
    console.print()
    console.print(table)


def _show_table_summary(console: Console, path: Path, rng: Random) -> None:
    import pandas as pd

    frame = pd.read_parquet(path) if path.suffix == ".parquet" else pd.read_csv(path)
    rows, columns = frame.shape
    first = range(min(2, rows))
    last = range(max(len(first), rows - 2), rows)
    middle = range(len(first), last.start)
    selected = [*first, *sorted(rng.sample(middle, k=min(2, len(middle)))), *last]
    preview = frame.iloc[selected]
    table = Table(
        title=Text(path.name, style="bold"),
        caption=f"{rows:,} rows × {columns} columns",
        box=box.SIMPLE_HEAVY,
        collapse_padding=True,
    )
    table.add_column("Column", style="cyan", overflow="fold")
    table.add_column("Type", style="dim", overflow="fold")
    gaps = {j for j in range(1, len(selected)) if selected[j] - selected[j - 1] > 1}
    for j, i in enumerate(selected):
        if j in gaps:
            table.add_column("…", style="dim")
        table.add_column(f"Row {i + 1:,}", justify="right", overflow="fold")
    for name, dtype in frame.dtypes.items():
        values = []
        for j, value in enumerate(preview[name]):
            if j in gaps:
                values.append(Text(""))
            values.append(Text("—" if pd.isna(value) else str(value)))
        table.add_row(Text(str(name)), str(dtype), *values)
    console.print()
    console.print(table)
