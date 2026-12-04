"""Command-line entry point for the aircraft maintenance project."""

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from functools import partial
from math import isnan
from pathlib import Path
from random import Random
from typing import TYPE_CHECKING
from zipfile import BadZipFile

import click
from rich import box
from rich.console import Console
from rich.progress import Progress, track
from rich.table import Table
from rich.text import Text

from .settings import Settings, read_settings

if TYPE_CHECKING:
    from pandas import DataFrame

    from .sensor_training import SensorModel
    from .sensor_tuning import GridTuningResult


@dataclass(frozen=True, slots=True)
class Context:
    """Share the resolved settings and data directory across subcommands."""

    settings: Settings
    data_dir: Path
    settings_path: Path | None


pass_context = click.make_pass_decorator(Context)

MAINTENANCE_POLICY_LABELS = {
    "batch_shared": "Batch / shared",
    "rolling_shared": "Rolling / shared",
    "optimized_shared": "Optimized / shared",
    "batch_reserved_failures": "Batch / failures",
    "rolling_reserved_failures": "Rolling / failures",
    "optimized_reserved_failures": "Optimized / failures",
    "batch_reserved_risk": "Batch / high risk",
    "rolling_reserved_risk": "Rolling / high risk",
    "optimized_reserved_risk": "Optimized / high risk",
    "all_oldest": "All oldest",
    "run_to_failure": "Run to failure",
    "random_slots": "Random slots",
}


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


@main.command("age-baseline")
@click.option(
    "--horizon",
    type=click.IntRange(1, 2**63 - 1),
    help="Failure-risk window in cycles. Defaults to risk_horizon from settings (30 cycles).",
)
@click.option(
    "--summary",
    is_flag=True,
    help="Preview all baseline artifacts and show RUL and risk statistics.",
)
@pass_context
def age_baseline(context: Context, horizon: int | None, summary: bool) -> None:
    """Build an age lookup table and score the inspection cohort."""
    from .baseline import save_age_baseline

    if horizon is None:
        horizon = context.settings.risk_horizon
    try:
        paths = save_age_baseline(context.data_dir, horizon=horizon)
    except FileNotFoundError as exc:
        raise click.ClickException(
            f"{exc}. Run prepare-data and build-cohort first."
        ) from exc
    except (OSError, ValueError, KeyError) as exc:
        raise click.ClickException(str(exc)) from exc

    console = Console()
    console.print(f"Failure-risk horizon: {horizon:,} cycles after inspection")
    for path in paths:
        console.print(Text.assemble(("Wrote", "green"), " ", str(path)))
    if summary:
        try:
            rng = Random(context.settings.seed)
            for path in paths:
                _show_table_summary(console, path, rng)
            _show_age_baseline_stats(console, paths[-1])
        except (OSError, ValueError, KeyError) as exc:
            raise click.ClickException(
                f"Could not summarize age baseline: {exc}"
            ) from exc


def _show_age_baseline_stats(console: Console, path: Path) -> None:
    import pandas as pd

    from .cohort import DEVELOPMENT_ROLES

    predictions = pd.read_parquet(path)
    rul_table = Table(title="Age-only RUL accuracy (cycles)", box=box.SIMPLE_HEAVY)
    risk_table = Table(title="Age-only failure risk", box=box.SIMPLE_HEAVY)
    for table in (rul_table, risk_table):
        table.add_column("Partition", style="cyan")
    for label in ("Inspections", "MAE", "RMSE"):
        rul_table.add_column(label, justify="right")
    for label in ("Risk available", "No support", "Mean risk", "Observed failures"):
        risk_table.add_column(label, justify="right")

    groups = [
        (role.capitalize(), predictions.loc[predictions["partition"].eq(role)])
        for role in DEVELOPMENT_ROLES
    ]
    for label, rows in [*groups, ("All", predictions)]:
        error = rows["age_rul"].to_numpy() - rows["rul"].to_numpy()
        mae = f"{abs(error).mean():.1f}" if len(error) else "—"
        rmse = f"{((error**2).mean()) ** 0.5:.1f}" if len(error) else "—"
        rul_table.add_row(label, f"{len(rows):,}", mae, rmse)

        supported = rows.loc[rows["age_failure_prob"].notna()]
        observed = supported["rul"].le(supported["risk_horizon"]).to_numpy()
        risk_table.add_row(
            label,
            f"{len(supported):,}",
            f"{len(rows) - len(supported):,}",
            f"{supported['age_failure_prob'].mean():.1%}" if len(supported) else "—",
            f"{observed.mean():.1%}" if len(supported) else "—",
        )
    console.print()
    console.print(rul_table)
    console.print("RUL errors include any zero-RUL fallback forecasts.")
    console.print()
    console.print(risk_table)
    console.print(
        "Risk and observed failure rates use only inspections with fit support."
    )


@main.command("evaluate-window")
@click.option(
    "--window",
    type=click.IntRange(0, 2**63 - 1),
    help="Trailing cycles (defaults to sensor_window in settings). Use 0 for current sensors only.",
)
@click.option(
    "--window-range",
    type=(click.IntRange(1, 2**63 - 1), click.IntRange(1, 2**63 - 1)),
    metavar="MIN MAX",
    help="Try every integer window from MIN to MAX, inclusive; select by pooled CV MAE.",
)
@click.option(
    "--jobs",
    type=click.IntRange(min=1),
    default=1,
    show_default=True,
    help="Number of candidate windows to evaluate concurrently in a sweep.",
)
@click.option(
    "--validate",
    "include_validation",
    is_flag=True,
    help="Also score the saved validation cohort for the chosen window only.",
)
@pass_context
def evaluate_window(
    context: Context,
    window: int | None,
    window_range: tuple[int, int] | None,
    jobs: int,
    include_validation: bool,
) -> None:
    """Evaluate or select a sensor window with a fixed reference forest."""
    from .window_evaluation import (
        rank_sensor_windows,
        save_window_evaluation,
        save_window_sweep,
    )

    if window_range is not None and window is not None:
        raise click.UsageError("Use either --window or --window-range, not both.")
    if window_range is None and jobs != 1:
        raise click.UsageError("--jobs is only available with --window-range.")
    console = Console()
    try:
        if window_range is None:
            if window is None:
                window = context.settings.sensor_window
            label = f"{window:,}-cycle trailing mean" if window else "no trailing mean"
            console.print(
                f"Evaluating current sensors with {label} (3-fold engine-grouped CV)"
            )
            metrics, path = save_window_evaluation(
                context.data_dir,
                context.settings,
                window=window,
                include_validation=include_validation,
            )
        else:
            start, stop = window_range
            if start > stop:
                raise click.UsageError("--window-range requires MIN <= MAX.")
            console.print(
                f"Evaluating windows {start}–{stop} cycles on the same engine-grouped CV inspections."
            )
            console.print(
                "[yellow]Selection warning:[/] trying multiple windows can overfit the CV draws. "
                "The best CV error is optimistic; do not use validation to choose or retune the window."
            )
            with Progress(console=console, transient=True) as progress:
                task = progress.add_task("Evaluating windows", total=stop - start + 1)
                metrics, winner, path = save_window_sweep(
                    context.data_dir,
                    context.settings,
                    start=start,
                    stop=stop,
                    include_validation=include_validation,
                    jobs=jobs,
                    on_complete=lambda: progress.advance(task),
                )
            ranking = Table(
                title="Top CV windows by pooled MAE (cycles)", box=box.SIMPLE_HEAVY
            )
            for heading in ("Window", "Inspections", "MAE", "RMSE", "Bias"):
                ranking.add_column(heading, justify="right")
            for candidate, _, _, count, mae, rmse, bias in (
                rank_sensor_windows(metrics).head(10).itertuples(index=False, name=None)
            ):
                ranking.add_row(
                    str(candidate),
                    f"{count:,}",
                    f"{mae:.2f}",
                    f"{rmse:.2f}",
                    f"{bias:+.2f}",
                )
            console.print(ranking)
            console.print(f"Selected window: {winner} cycles (lowest pooled CV MAE).")
            if include_validation:
                console.print("Validation scored the selected window only.")
            metrics = metrics.loc[metrics["window"].eq(winner)]
    except FileNotFoundError as exc:
        prerequisite = (
            "prepare-data and build-cohort" if include_validation else "prepare-data"
        )
        raise click.ClickException(f"{exc}. Run {prerequisite} first.") from exc
    except (OSError, ValueError, KeyError) as exc:
        raise click.ClickException(str(exc)) from exc

    _show_rul_metrics(console, metrics, title="Sensor-window RUL accuracy (cycles)")
    console.print(Text.assemble(("Wrote", "green"), " ", str(path)))


def _show_rul_metrics(console: Console, metrics: "DataFrame", *, title: str) -> None:
    table = Table(title=title, box=box.SIMPLE_HEAVY)
    table.add_column("Stage")
    table.add_column("Subset", style="cyan")
    for heading in ("Inspections", "MAE", "RMSE", "Bias"):
        table.add_column(heading, justify="right")
    for _, stage, subset, count, mae, rmse, bias in metrics.itertuples(
        index=False, name=None
    ):
        table.add_row(
            str(stage),
            str(subset),
            f"{count:,}",
            f"{mae:.2f}",
            f"{rmse:.2f}",
            f"{bias:+.2f}",
            style="bold" if subset == "All" else None,
        )
    console.print(table)
    console.print("Bias is predicted minus actual RUL; positive means overprediction.")


@main.command("score-inspections")
@pass_context
def score_inspections_command(context: Context) -> None:
    """Save aligned forecasts from trusted models and compare them on validation."""
    from .cohort import DEVELOPMENT_ROLES
    from .inspection_scoring import MODEL_LABELS, save_inspection_scores

    try:
        forecasts, comparison, paths = save_inspection_scores(
            context.data_dir, window=context.settings.sensor_window
        )
    except (OSError, ValueError, KeyError) as exc:
        raise click.ClickException(str(exc)) from exc

    console = Console()
    counts = forecasts["partition"].value_counts()
    count_text = ", ".join(
        f"{counts.get(role, 0):,} {role}" for role in DEVELOPMENT_ROLES
    )
    console.print(f"Saved {len(forecasts):,} inspection forecasts ({count_text}).")
    table = Table(
        title="Validation model comparison (RUL cycles)", box=box.SIMPLE_HEAVY
    )
    table.add_column("Subset", style="cyan")
    table.add_column("Model")
    for heading in ("Inspections", "MAE", "RMSE", "Bias"):
        table.add_column(heading, justify="right")
    for subset, group in comparison.groupby("subset", sort=True):
        table.add_section()
        for _, model, _, count, mae, rmse, bias in group.sort_values("mae").itertuples(
            index=False, name=None
        ):
            table.add_row(
                str(subset),
                MODEL_LABELS[model],
                f"{count:,}",
                f"{mae:.2f}",
                f"{rmse:.2f}",
                f"{bias:+.2f}",
                style="bold" if subset == "All" else None,
            )
    console.print(table)
    console.print("Bias is predicted minus actual RUL. No model was refit or retuned.")
    for path in paths:
        console.print(Text.assemble(("Wrote", "green"), " ", str(path)))


@main.command("calibrate-risk")
@click.option(
    "--horizon",
    type=click.IntRange(1, 2**63 - 1),
    help="Inclusive failure horizon in cycles (defaults to risk_horizon in settings).",
)
@click.option("--summary", is_flag=True, help="Also show validation metrics by subset.")
@pass_context
def calibrate_risk(context: Context, horizon: int | None, summary: bool) -> None:
    """Calibrate each saved RUL model and compare its validation probabilities."""
    from .risk_calibration import RISK_LABELS, save_failure_risk

    if horizon is None:
        horizon = context.settings.risk_horizon
    try:
        result, paths = save_failure_risk(context.data_dir, horizon=horizon)
    except (OSError, ValueError, KeyError) as exc:
        raise click.ClickException(str(exc)) from exc

    console = Console()
    calibration = result.calibration
    console.print(f"Failure horizon: {horizon:,} cycles (inclusive)")
    console.print(
        f"Calibration: {calibration.events:,}/{calibration.inspections:,} failures "
        f"({calibration.prevalence:.1%}). "
        f"Validation: {result.validation['failure_event'].sum():,}/{len(result.validation):,} failures."
    )
    table = Table(title="Held-out failure-risk accuracy", box=box.SIMPLE_HEAVY)
    if summary:
        table.add_column("Subset", style="cyan")
    table.add_column("Model")
    for heading in ("Inspections", "Events", "Mean risk", "Observed", "Brier"):
        table.add_column(heading, justify="right")
    metrics = (
        result.metrics
        if summary
        else result.metrics.loc[result.metrics["subset"].eq("All")]
    )
    for subset, group in metrics.groupby("subset", sort=False):
        table.add_section()
        for _, _, model, count, events, mean, observed, brier in group.sort_values(
            "brier"
        ).itertuples(index=False, name=None):
            table.add_row(
                *([str(subset)] if summary else []),
                RISK_LABELS[model],
                f"{count:,}",
                f"{events:,}",
                f"{mean:.1%}",
                f"{observed:.1%}",
                f"{brier:.4f}",
            )
    console.print(table)
    console.print(
        "Lower Brier is better. All probability curves were fit on calibration only."
    )
    for path in paths:
        console.print(Text.assemble(("Wrote", "green"), " ", str(path)), soft_wrap=True)


@main.command("simulate-maintenance")
@pass_context
def simulate_maintenance_command(context: Context) -> None:
    """Compare maintenance policies using the [maintenance] table in settings.toml."""
    from .maintenance_replay import NO_FORECAST_MODEL, save_maintenance_comparison
    from .risk_calibration import RISK_LABELS

    maintenance = context.settings.maintenance
    if maintenance is None:
        raise click.ClickException(
            "Add a [maintenance] table to settings.toml or select one with --settings."
        )
    config = maintenance.config
    horizon = (
        maintenance.risk_horizon
        if maintenance.risk_horizon is not None
        else context.settings.risk_horizon
    )
    console = Console()
    try:
        output_dir = None
        if maintenance.output_dir is not None:
            base = context.settings_path.parent if context.settings_path else Path.cwd()
            output_dir = (base / Path(maintenance.output_dir).expanduser()).resolve()
        with console.status("Replaying validation trajectories on the cycle clock…"):
            summary, hindsight_bound, paths = save_maintenance_comparison(
                context.data_dir,
                context.settings,
                config,
                horizon=horizon,
                replications=maintenance.replications,
                output_dir=output_dir,
                seed=maintenance.seed,
            )
    except (OSError, ValueError, KeyError) as exc:
        raise click.ClickException(str(exc)) from exc

    console.print(
        f"Simulated {config.cycles:,} cycles, {config.slots} bays "
        f"({config.regular_slots} regular in reserved policies), "
        f"{horizon}-cycle risk, {maintenance.replications:,} paired duration draw(s)."
    )
    model_labels = {**RISK_LABELS, NO_FORECAST_MODEL: "No forecast"}
    table = Table(
        title="Maintenance replay — means across duration draws", box=box.SIMPLE_HEAVY
    )
    table.add_column("Policy", style="cyan")
    table.add_column("Model")
    for heading in (
        "Failures",
        "Down cycles",
        "Active cycles %",
        "Bay utilization %",
        "Cost",
    ):
        table.add_column(heading, justify="right")
    columns = [
        "model",
        "failures",
        "down_cycles",
        "active_cycles_pct",
        "bay_utilization_pct",
        "total_cost",
    ]
    for policy, group in summary.groupby("policy", sort=False):
        table.add_section()
        for row, (
            model,
            failures,
            down,
            active_pct,
            utilization_pct,
            cost,
        ) in enumerate(
            group.sort_values("total_cost")[columns].itertuples(index=False, name=None)
        ):
            table.add_row(
                MAINTENANCE_POLICY_LABELS[str(policy)] if not row else "",
                model_labels[model],
                f"{failures:.2f}",
                f"{down:,.2f}",
                f"{active_pct:.2f}%",
                f"{utilization_pct:.2f}%",
                f"{cost:,.2f}",
            )
    console.print(table)
    console.print(
        f"Hindsight cost lower bound (rolling / shared): {hindsight_bound:,.2f} "
        "(mean; not a dispatch policy)."
    )
    for path in paths:
        console.print(Text.assemble(("Wrote", "green"), " ", str(path)), soft_wrap=True)


@main.command("sweep-maintenance")
@pass_context
def sweep_maintenance_command(context: Context) -> None:
    """Explore resource settings within each fixed policy on one validation fleet."""
    from .maintenance_sweep import (
        LIMITATION,
        compare_sweep_candidates,
        save_maintenance_sweep,
    )

    maintenance = context.settings.maintenance
    if maintenance is None or maintenance.search is None:
        raise click.ClickException("Add a [maintenance.search] table to settings.toml.")
    search = maintenance.search
    horizon = (
        maintenance.risk_horizon
        if maintenance.risk_horizon is not None
        else context.settings.risk_horizon
    )
    seed = maintenance.seed if maintenance.seed is not None else context.settings.seed
    console = Console()
    try:
        destination = context.data_dir / "maintenance-sweep"
        if search.output_dir is not None:
            base = context.settings_path.parent if context.settings_path else Path.cwd()
            destination = (base / Path(search.output_dir).expanduser()).resolve()
        with console.status(
            "Sweeping resource settings within each fixed maintenance policy…"
        ):
            summary, paths = save_maintenance_sweep(
                context.data_dir,
                context.settings,
                maintenance.config,
                search,
                horizon=horizon,
                replications=maintenance.replications,
                seed=seed,
                destination=destination,
            )
    except (OSError, ValueError, KeyError) as exc:
        raise click.ClickException(str(exc)) from exc

    click.secho(f"Warning: {LIMITATION}", fg="yellow", err=True)
    console.print(
        "For each policy, show the lowest mean-cost setting with no more bays "
        "or mean failures than its current setting. This is an illustrative "
        "filter, not an operational failure limit."
    )
    table = Table(
        title="Exploratory sweep — current → candidate within each policy",
        box=box.SIMPLE_HEAVY,
        collapse_padding=True,
        pad_edge=False,
    )
    table.add_column("Policy", style="cyan")
    for heading in ("Bays", "Risk", "Mean failures", "Mean cost", "Saved"):
        table.add_column(heading, justify="right", no_wrap=True)
    for policy, current, candidate in compare_sweep_candidates(summary):
        risk_parts = []
        for threshold in ("regular_risk", "urgent_risk"):
            value = candidate[threshold]
            risk_parts.append(
                "—" if value is None or isnan(value) else f"{100 * value:.4g}%"
            )
        risk = "/".join(risk_parts)
        table.add_row(
            MAINTENANCE_POLICY_LABELS[policy],
            f"{candidate['slots']:.0f}/{candidate['regular_slots']:.0f}",
            risk,
            f"{current['failures']:.2f} → {candidate['failures']:.2f}",
            f"{current['total_cost']:,.2f} → {candidate['total_cost']:,.2f}",
            f"{current['total_cost'] - candidate['total_cost']:,.2f}",
        )
    console.print(table)
    console.print(
        "Candidate bays = total/regular; risk = regular/urgent (— = not applicable). "
        f"{len(summary):,} configurations; {int(summary['on_frontier'].sum()):,} on their policy frontier."
    )
    for path in paths:
        console.print(Text.assemble(("Wrote", "green"), " ", str(path)), soft_wrap=True)


@main.command("export-web")
@click.option(
    "--output",
    "output_dir",
    type=click.Path(file_okay=False, path_type=Path),
    default=None,
    help="Destination directory (default: web/public/data beside settings.toml).",
)
@pass_context
def export_web_command(context: Context, output_dir: Path | None) -> None:
    """Export frozen per-cycle forecasts and reports for the static web UI."""
    from .web_export import export_web_bundle

    maintenance = context.settings.maintenance
    if maintenance is None:
        raise click.ClickException("Add a [maintenance] table to settings.toml.")
    base = context.settings_path.parent if context.settings_path else Path.cwd()
    destination = (output_dir or base / "web" / "public" / "data").resolve()
    console = Console()
    try:
        with console.status("Scoring the validation replay with the frozen models…"):
            paths = export_web_bundle(
                context.data_dir, context.settings, maintenance, destination
            )
    except (OSError, ValueError, KeyError) as exc:
        raise click.ClickException(str(exc)) from exc
    total = sum(path.stat().st_size for path in paths)
    console.print(
        f"Wrote {len(paths)} files ({total / 1e6:.1f} MB) to {destination}. "
        "The browser replays dispatch from these frozen probabilities."
    )


@main.command("train-reference-forest")
@click.option(
    "--summary", is_flag=True, help="Show the fit sample and features by subset."
)
@click.option(
    "--validate",
    "include_validation",
    is_flag=True,
    help="Score the saved validation inspections.",
)
@pass_context
def train_reference_forest(
    context: Context, summary: bool, include_validation: bool
) -> None:
    """Train and save one RUL reference forest per subset."""
    from .reference_forest import load_reference_forests, save_reference_forests

    _train_sensor_models(
        context,
        "reference_forest",
        save_reference_forests,
        load_reference_forests,
        summary=summary,
        include_validation=include_validation,
    )


@main.command("train-tuned-forest")
@click.option(
    "--jobs",
    type=click.IntRange(min=1),
    default=1,
    show_default=True,
    help="Number of subset/fold searches to run concurrently.",
)
@click.option(
    "--summary", is_flag=True, help="Show all 16 ranked CV candidates for each subset."
)
@click.option(
    "--validate",
    "include_validation",
    is_flag=True,
    help="Score only the saved winners on the fixed validation inspections.",
)
@pass_context
def train_tuned_forest(
    context: Context, jobs: int, summary: bool, include_validation: bool
) -> None:
    """Tune depth and leaf size by fit-only CV and save one winner per subset."""
    from .tuned_forest import FOREST_GRID, load_tuned_forests, save_tuned_forests

    _train_sensor_grid(
        context,
        partial(save_tuned_forests, jobs=jobs),
        load_tuned_forests,
        model_name="tuned_forest",
        label="forest",
        candidate_count=len(FOREST_GRID),
        config_columns=(("max_depth", "Depth"), ("min_samples_leaf", "Leaf min")),
        summary=summary,
        include_validation=include_validation,
    )


@main.command("train-boosted-trees")
@click.option(
    "--summary", is_flag=True, help="Show all 9 ranked CV candidates for each subset."
)
@click.option(
    "--validation",
    "--validate",
    "include_validation",
    is_flag=True,
    help="Score only the saved winners on the fixed validation inspections.",
)
@pass_context
def train_boosted_trees(
    context: Context, summary: bool, include_validation: bool
) -> None:
    """Tune boosted-tree leaf controls by fit-only CV and refit the winners."""
    from .boosted_trees import BOOST_GRID, load_boosted_trees, save_boosted_trees

    _train_sensor_grid(
        context,
        save_boosted_trees,
        load_boosted_trees,
        model_name="boosted_trees",
        label="boosted-tree",
        candidate_count=len(BOOST_GRID),
        config_columns=(
            ("max_leaf_nodes", "Max leaves"),
            ("min_samples_leaf", "Leaf min"),
        ),
        summary=summary,
        include_validation=include_validation,
    )


@main.command("train-neural-net")
@click.option(
    "--depth-comparison",
    is_flag=True,
    help="Also compare two-layer networks matched to each width's parameter count.",
)
@click.option(
    "--summary",
    is_flag=True,
    help="Show the full ranked candidate table for each subset.",
)
@click.option(
    "--validation",
    "--validate",
    "include_validation",
    is_flag=True,
    help="Score only the saved winners on the fixed validation inspections.",
)
@pass_context
def train_neural_net(
    context: Context, depth_comparison: bool, summary: bool, include_validation: bool
) -> None:
    """Compare neural-net widths or depths by fit-only CV and refit winners."""
    from .neural_net import DEPTH_GRID, WIDTH_GRID, load_neural_nets, save_neural_nets

    config_columns = (
        (
            ("hidden_units", "L1"),
            ("second_layer_units", "L2"),
            ("parameters", "Params"),
        )
        if depth_comparison
        else (("hidden_units", "Hidden units"),)
    )
    _train_sensor_grid(
        context,
        partial(save_neural_nets, depth_comparison=depth_comparison),
        load_neural_nets,
        model_name="neural_net_depth" if depth_comparison else "neural_net",
        label="neural-net",
        candidate_count=len(DEPTH_GRID if depth_comparison else WIDTH_GRID),
        config_columns=config_columns,
        summary=summary,
        include_validation=include_validation,
    )


def _train_sensor_grid[Model: "SensorModel"](
    context: Context,
    save: Callable[
        [Path, Settings], "tuple[GridTuningResult[Model], tuple[Path, ...]]"
    ],
    load: Callable[[Path], Mapping[str, Model]],
    *,
    model_name: str,
    label: str,
    candidate_count: int,
    config_columns: tuple[tuple[str, str], ...],
    summary: bool,
    include_validation: bool,
) -> None:
    from .sensor_evaluation import validate_sensor_models
    from .sensor_tuning import TUNING_WINDOW

    data_dir = context.data_dir
    if include_validation and not (data_dir / "inspection_cohort.parquet").is_file():
        raise click.ClickException(
            "Inspection cohort not found. Run build-cohort before requesting validation."
        )
    console = Console()
    console.print(
        f"Tuning {candidate_count} {label} configurations per subset on fit-only "
        f"engine-grouped CV ({TUNING_WINDOW}-cycle window)."
    )
    try:
        with console.status("Evaluating grid and refitting winners…"):
            result, paths = save(data_dir, context.settings)
        _show_sensor_grid(
            console,
            result.metrics,
            result.fold_metrics,
            label=label,
            config_columns=config_columns,
            summary=summary,
        )
        for path in paths:
            console.print(Text.assemble(("Wrote", "green"), " ", str(path)))
        if include_validation:
            metrics = validate_sensor_models(data_dir, load(paths[0]))
            _write_validation_metrics(console, data_dir, model_name, metrics)
    except FileNotFoundError as exc:
        prerequisite = (
            "prepare-data and build-cohort" if include_validation else "prepare-data"
        )
        raise click.ClickException(f"{exc}. Run {prerequisite} first.") from exc
    except (OSError, ValueError, KeyError) as exc:
        raise click.ClickException(str(exc)) from exc


def _show_sensor_grid(
    console: Console,
    metrics: "DataFrame",
    folds: "DataFrame",
    *,
    label: str,
    config_columns: tuple[tuple[str, str], ...],
    summary: bool,
) -> None:
    import pandas as pd

    from .sensor_cv import N_FOLDS

    winners = metrics.loc[metrics["rank"].eq(1)]
    config_keys = [key for key, _ in config_columns]
    config_headings = [heading for _, heading in config_columns]
    table = Table(
        title=f"{label.capitalize()} CV winners by subset (cycles)",
        box=box.SIMPLE_HEAVY,
    )
    table.add_column("Subset", style="cyan")
    for heading in (*config_headings, "MAE", "Ref MAE", "Δ MAE"):
        table.add_column(heading, justify="right")
    for fold in range(1, N_FOLDS + 1):
        table.add_column(f"F{fold} Δ", justify="right", no_wrap=True)
    pairing = ["subset", *config_keys]
    paired_folds = folds.merge(winners[pairing], on=pairing, validate="many_to_one")
    deltas = paired_folds.set_index(["subset", "fold"])["mae_delta_vs_reference"]
    winner_columns = [*pairing, "mae", "reference_mae", "mae_delta_vs_reference"]
    for subset, *config, mae, reference, change in winners[winner_columns].itertuples(
        index=False, name=None
    ):
        by_fold = [deltas.get((subset, fold)) for fold in range(1, N_FOLDS + 1)]
        table.add_row(
            str(subset),
            *("None" if pd.isna(value) else str(value) for value in config),
            f"{mae:.2f}",
            f"{reference:.2f}",
            f"{change:+.2f}",
            *("—" if delta is None else f"{delta:+.2f}" for delta in by_fold),
        )
    console.print(table)
    console.print("Δ is candidate minus reference MAE; F1–F3 are the individual folds.")
    console.print(
        "CV selected these winners; use separate validation to check generalization."
    )
    if not summary:
        return
    for subset, group in metrics.groupby("subset", sort=False):
        ranking = Table(
            title=f"{subset} — all {label} CV candidates (cycles)", box=box.SIMPLE_HEAVY
        )
        for heading in (
            "Rank",
            *config_headings,
            "Inspections",
            "MAE",
            "RMSE",
            "Bias",
            "Δ MAE",
        ):
            ranking.add_column(heading, justify="right")
        columns = [
            "rank",
            *config_keys,
            "inspections",
            "mae",
            "rmse",
            "bias",
            "mae_delta_vs_reference",
        ]
        for rank, *config, count, mae, rmse, bias, change in group[columns].itertuples(
            index=False, name=None
        ):
            ranking.add_row(
                str(rank),
                *("None" if pd.isna(value) else str(value) for value in config),
                f"{count:,}",
                f"{mae:.2f}",
                f"{rmse:.2f}",
                f"{bias:+.2f}",
                f"{change:+.2f}",
                style="bold" if rank == 1 else None,
            )
        console.print(ranking)


@main.command("train-ridge")
@click.option(
    "--summary", is_flag=True, help="Show the fit sample and features by subset."
)
@click.option(
    "--validate",
    "include_validation",
    is_flag=True,
    help="Score the saved validation inspections.",
)
@pass_context
def train_ridge(context: Context, summary: bool, include_validation: bool) -> None:
    """Train and save one ridge RUL model per subset."""
    from .ridge import load_ridge_models, save_ridge_models

    _train_sensor_models(
        context,
        "ridge",
        save_ridge_models,
        load_ridge_models,
        summary=summary,
        include_validation=include_validation,
    )


def _train_sensor_models(
    context: Context,
    model_name: str,
    save: Callable[[Path, Settings], Path],
    load: Callable[[Path], Mapping[str, "SensorModel"]],
    *,
    summary: bool,
    include_validation: bool,
) -> None:
    from .sensor_evaluation import validate_sensor_models
    from .sensor_training import summarize_sensor_fit

    data_dir = context.data_dir
    if include_validation and not (data_dir / "inspection_cohort.parquet").is_file():
        raise click.ClickException(
            "Inspection cohort not found. Run build-cohort before --validate."
        )
    window = context.settings.sensor_window
    label = f"{window:,}-cycle trailing mean" if window else "current sensors only"
    console = Console()
    display_name = model_name.replace("_", " ")
    console.print(f"Training {display_name} models on fit engines ({label})")
    try:
        path = save(data_dir, context.settings)
        console.print(Text.assemble(("Wrote", "green"), " ", str(path)))
        if not (summary or include_validation):
            return
        models = load(path)
        if summary:
            _show_sensor_fit_summary(console, summarize_sensor_fit(data_dir, models))
        if include_validation:
            metrics = validate_sensor_models(data_dir, models)
            _write_validation_metrics(console, data_dir, model_name, metrics)
    except FileNotFoundError as exc:
        raise click.ClickException(
            f"{exc}. Check the outputs from prepare-data and build-cohort."
        ) from exc
    except (OSError, ValueError, KeyError) as exc:
        raise click.ClickException(str(exc)) from exc


def _write_validation_metrics(
    console: Console, data_dir: Path, model_name: str, metrics: "DataFrame"
) -> None:
    path = data_dir / f"{model_name}_validation_metrics.csv"
    metrics.to_csv(path, index=False)
    label = model_name.replace("_", " ").capitalize()
    _show_rul_metrics(console, metrics, title=f"{label} validation accuracy (cycles)")
    console.print(Text.assemble(("Wrote", "green"), " ", str(path)))


def _show_sensor_fit_summary(console: Console, counts: "DataFrame") -> None:
    table = Table(title="Sensor model training summary", box=box.SIMPLE_HEAVY)
    table.add_column("Subset", style="cyan")
    for label in ("Fit engines", "Sampled cycles", "Window", "Features"):
        table.add_column(label, justify="right")
    for subset, engines, rows, window, features in counts.itertuples(
        index=False, name=None
    ):
        table.add_row(
            str(subset), f"{engines:,}", f"{rows:,}", str(window), str(features)
        )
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
            if pd.isna(value):
                display = "—"
            elif isinstance(value, float):
                display = f"{value:.6g}"
            else:
                display = str(value)
            values.append(Text(display))
        table.add_row(Text(str(name)), str(dtype), *values)
    console.print()
    console.print(table)
