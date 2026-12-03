"""Command-line entry point for the aircraft maintenance project."""

from dataclasses import dataclass
from pathlib import Path
from random import Random
from zipfile import BadZipFile

import click
from rich import box
from rich.console import Console
from rich.progress import track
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


@main.command("build-cohort")
@pass_context
def build_inspection_cohort(context: Context) -> None:
    """Draw inspections and save the eligible calibration and validation rows."""
    from .cohort import build_cohort

    try:
        paths = build_cohort(context.data_dir, context.settings)
    except FileNotFoundError as exc:
        raise click.ClickException(f"{exc}. Run prepare-data first.") from exc
    except (OSError, ValueError, KeyError) as exc:
        raise click.ClickException(str(exc)) from exc

    console = Console()
    console.print(
        f"Inspection limits: {context.settings.inspection_min:,}–"
        f"{context.settings.inspection_max:,} cycles (inclusive)"
    )
    _show_cohort_stats(console, paths[0])
    for path in paths:
        console.print(Text.assemble(("Wrote", "green"), " ", str(path)))


def _show_cohort_stats(console: Console, draws_path: Path) -> None:
    import pandas as pd

    from .cohort import DEVELOPMENT_ROLES

    draws = pd.read_csv(draws_path)
    table = Table(title="Inspection cohort selection", box=box.SIMPLE_HEAVY)
    table.add_column("Partition", style="cyan")
    table.add_column("Subset")
    for heading in ("Drawn", "Selected", "Excluded", "Selected %"):
        table.add_column(heading, justify="right")

    def add_row(
        partition: str, subset: str, group: pd.DataFrame, *, total: bool = False
    ) -> None:
        drawn = len(group)
        selected = int(group["in_cohort"].to_numpy().sum())
        table.add_row(
            partition,
            subset,
            f"{drawn:,}",
            f"{selected:,}",
            f"{drawn - selected:,}",
            f"{selected / drawn:.1%}" if drawn else "—",
            style="bold" if total else None,
        )

    for partition in DEVELOPMENT_ROLES:
        group = draws.loc[draws["partition"].eq(partition)]
        add_row(partition.capitalize(), "All", group, total=True)
        for subset, subset_draws in group.groupby("subset", sort=True):
            add_row("", str(subset), subset_draws)
        table.add_section()
    add_row("Total", "All", draws, total=True)
    console.print(table)


class _WildcardIntRange(click.ParamType):
    name = "integer or *"

    def __init__(self, minimum: int, maximum: int | None = None) -> None:
        self.range = click.IntRange(minimum, maximum)

    def convert(
        self, value: str | int, param: click.Parameter | None, ctx: click.Context | None
    ) -> int | None:
        if value == "*":
            return None
        try:
            number = int(value)
        except ValueError:
            self.fail(f"{value!r} is not an integer or '*'", param, ctx)
        return self.range.convert(number, param, ctx)


@main.command("audit-data")
@click.option("--lifetimes", is_flag=True, help="Plot fit-engine lifetimes by subset.")
@click.option(
    "--format",
    "plot_format",
    type=click.Choice(("png", "pdf", "svg"), case_sensitive=False),
    default="png",
    show_default=True,
    help="File format for all requested plots.",
)
@click.option(
    "--sensor",
    "sensors",
    type=(
        click.Choice(("FD001", "FD002", "FD003", "FD004", "*"), case_sensitive=False),
        _WildcardIntRange(1),
        _WildcardIntRange(1, 21),
    ),
    multiple=True,
    metavar="SUBSET ENGINE_ID SENSOR_NUMBER",
    help="Plot fit-engine sensors. Use quoted '*' in any position, or repeat this option.",
)
@pass_context
def audit_data(
    context: Context,
    lifetimes: bool,
    plot_format: str,
    sensors: tuple[tuple[str, int | None, int | None], ...],
) -> None:
    """Audit fit-engine readings and optionally save exploratory plots."""
    import pandas as pd

    from .validation import (
        audit_sensors,
        expand_sensor_specs,
        save_lifetime_plot,
        save_sensor_plot,
    )

    console = Console()
    plots = []
    try:
        fit = pd.read_parquet(
            context.data_dir / "train_cycles.parquet",
            filters=[("partition", "==", "fit")],
        )
        inventory = pd.read_csv(
            context.data_dir / "subset_inventory.csv", index_col="subset"
        )
        regimes = inventory["operating_conditions"]
        if not isinstance(regimes, pd.Series):
            raise ValueError(
                "Expected one operating_conditions column in the subset inventory."
            )
        audit = audit_sensors(fit, regimes)
        selections = expand_sensor_specs(fit, sensors) if sensors else []
        if lifetimes:
            path = context.data_dir / f"engine_lifetimes.{plot_format}"
            save_lifetime_plot(fit, path, seed=context.settings.seed)
            plots.append(path)
        bulk = len(selections) > 10
        for subset, engine_id, sensor in (
            track(selections, description="Plotting sensors", console=console)
            if bulk
            else selections
        ):
            path = (
                context.data_dir
                / f"{subset}_engine_{engine_id}_sensor_{sensor:02d}.{plot_format}"
            )
            save_sensor_plot(
                fit, path, subset=subset, engine_id=engine_id, sensor=sensor
            )
            if not bulk:
                plots.append(path)
    except FileNotFoundError as exc:
        raise click.ClickException(f"{exc}. Run prepare-data first.") from exc
    except (OSError, ValueError, KeyError) as exc:
        raise click.ClickException(str(exc)) from exc

    table = Table(title="Fit-engine sensor audit", box=box.SIMPLE_HEAVY)
    table.add_column("Subset", style="cyan")
    table.add_column("Regimes", justify="right")
    table.add_column("Flat", justify="right")
    table.add_column("Flat sensors", overflow="fold")
    table.add_column("Flagged", justify="right")
    table.add_column("Assessed", justify="right")
    table.add_column("Flagged %", justify="right")
    for subset, regimes, flat_count, flat, flagged, assessed, pct in audit.itertuples(
        name=None
    ):
        table.add_row(
            str(subset),
            str(regimes),
            str(flat_count),
            str(flat),
            f"{flagged:,}",
            f"{assessed:,}",
            "—" if pd.isna(pct) else f"{pct:.2f}%",
        )
    console.print(table)
    console.print("Flagged readings are not removed.")
    for path in plots:
        console.print(Text.assemble(("Wrote", "green"), " ", str(path)))
    if bulk:
        console.print(
            f"Wrote {len(selections):,} sensor plots in", Text(str(context.data_dir))
        )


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
