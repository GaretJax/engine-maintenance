"""Rescore frozen forecasts by cycle and compare paired maintenance simulations."""

import json
from collections.abc import Iterator
from dataclasses import asdict, dataclass
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd
from numpy.typing import NDArray
from threadpoolctl import threadpool_limits

from .baseline import lookup_age_baseline
from .dataset import FIELDS, KEY
from .features import CYCLE_KEY
from .inspection_scoring import AGE_CURVE_NAME, load_forecast_models
from .maintenance import (
    POLICIES,
    REFERENCE_POLICIES,
    MaintenanceConfig,
    ReplayEngine,
    simulate_maintenance,
)
from .maintenance_hindsight import hindsight_cost_bound
from .risk_calibration import RISK_COLUMNS, load_risk_calibration
from .sensor_evaluation import match_cohort_inspections
from .settings import Settings

NO_FORECAST_MODEL = "no_forecast"


@dataclass(frozen=True, slots=True)
class FleetReplay:
    """Starting fleet and counterfactual per-cycle risk if engines keep operating."""

    engines: tuple[ReplayEngine, ...]
    risks: dict[str, NDArray[np.float64]]


@dataclass(frozen=True, slots=True)
class ReplayForecasts:
    """Causal point forecasts and probabilities as ``(cycles, engines)`` arrays."""

    replay: FleetReplay
    point_forecasts: dict[str, NDArray[np.float64]]


def load_validation_replay(
    data_dir: Path, settings: Settings, *, cycles: int, horizon: int
) -> FleetReplay:
    """Rescore the same validation engines at every reachable operating cycle.

    Forecasts at each age use only the prefix through that age, computed together
    using the causal feature transform and the saved fit-only normalization.
    Failure times define the replay endpoint for that engine, not its forecasts.
    """
    return score_validation_replay(
        data_dir, settings, cycles=cycles, horizon=horizon
    ).replay


def score_validation_replay(
    data_dir: Path, settings: Settings, *, cycles: int, horizon: int
) -> ReplayForecasts:
    """Return the validation replay together with its per-cycle RUL forecasts.

    Uses the same causal scoring as ``load_validation_replay``; the extra point
    forecasts (``*_rul`` columns) are for display, not dispatch.
    """
    risk_path = data_dir / f"validation_risks_{horizon}.parquet"
    if not risk_path.is_file():
        raise FileNotFoundError(
            f"Missing {risk_path}. Run calibrate-risk --horizon {horizon} first."
        )
    validation = pd.read_parquet(risk_path).sort_values(KEY, ignore_index=True)
    calibration = load_risk_calibration(data_dir / f"risk_calibration_{horizon}.json")
    if (
        calibration.horizon != horizon
        or not validation["risk_horizon"].eq(horizon).to_numpy().all()
    ):
        raise ValueError("Saved probability horizon does not match the replay horizon.")
    histories = pd.read_parquet(
        data_dir / "train_cycles.parquet", filters=[("partition", "==", "validation")]
    ).reset_index(drop=True)
    match_cohort_inspections(histories, validation)
    initial = validation.loc[:, [*CYCLE_KEY, "rul"]].rename(
        columns={"cycle": "start_age"}
    )
    initial["engine_pos"] = np.arange(len(initial))
    observed = (
        histories.loc[:, CYCLE_KEY]
        .reset_index(names="row_id")
        .merge(initial, on=KEY, validate="many_to_one")
    )
    elapsed = observed["cycle"] - observed["start_age"]
    observed = observed.loc[
        elapsed.ge(0) & elapsed.lt(observed["rul"]) & elapsed.lt(cycles)
    ].assign(elapsed=elapsed)
    if len(observed) != np.minimum(initial["rul"].to_numpy(), cycles).sum():
        raise ValueError("Prepared histories do not cover every eligible replay cycle.")
    observed = observed.set_index("row_id")

    forecasts = pd.DataFrame(index=observed.index)
    curve = pd.read_parquet(data_dir / AGE_CURVE_NAME)
    ages = lookup_age_baseline(observed[CYCLE_KEY], curve)
    forecasts["age_rul"] = ages["average_useful_cycles"].fillna(0.0).to_numpy()
    models = load_forecast_models(data_dir)
    with threadpool_limits(limits=1, user_api="blas"):
        for subset, rows in observed.groupby("subset", sort=False):
            # Prefix readings before the initial inspection still contribute to rolling features.
            max_ages = rows.groupby("engine_id")["cycle"].max()
            available = histories.loc[histories["subset"].eq(subset)]
            visible = available.loc[
                available["cycle"].le(available["engine_id"].map(max_ages)),
                ["subset", *FIELDS],
            ]
            for column, model_set in models.items():
                model = model_set[str(subset)]
                if model.window != settings.sensor_window:
                    raise ValueError(
                        f"{column} for {subset} does not use the configured sensor window."
                    )
                forecasts.loc[rows.index, column] = model.predict(
                    visible, at=rows.index
                )
    probabilities = calibration.predict(forecasts)
    times = observed["elapsed"].to_numpy(dtype=np.intp)
    positions = observed["engine_pos"].to_numpy(dtype=np.intp)
    point_forecasts = {}
    for column in RISK_COLUMNS:
        values = np.full((cycles, len(initial)), np.nan)
        values[times, positions] = forecasts[column].to_numpy(dtype=float)
        point_forecasts[column] = values
    risk_profiles = {}
    for column in RISK_COLUMNS.values():
        values = np.full((cycles, len(initial)), np.nan)
        values[times, positions] = probabilities[column].to_numpy(dtype=float)
        if not np.allclose(
            values[0], validation[column].to_numpy(dtype=float), rtol=0, atol=1e-10
        ):
            raise ValueError(
                "Initial replay probabilities disagree with saved validation. Rerun score-inspections and calibrate-risk."
            )
        risk_profiles[column] = values
    engines = tuple(
        ReplayEngine(str(subset), int(engine), int(rul), start_age=int(age))
        for subset, engine, age, rul in validation[[*CYCLE_KEY, "rul"]].itertuples(
            index=False, name=None
        )
    )
    return ReplayForecasts(FleetReplay(engines, risk_profiles), point_forecasts)


def draw_maintenance_durations(
    config: MaintenanceConfig, engine_count: int, replications: int, seed: int
) -> Iterator[tuple[int, list[int]]]:
    """Yield one matched base duration per engine for each replication."""
    if replications < 1:
        raise ValueError("At least one replication is required.")
    rng = np.random.default_rng(seed)
    for replication in range(1, replications + 1):
        yield (
            replication,
            rng.integers(
                config.min_duration,
                config.max_duration,
                size=engine_count,
                endpoint=True,
            ).tolist(),
        )


def compare_maintenance(
    replay: FleetReplay, config: MaintenanceConfig, *, replications: int, seed: int
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Run forecast and reference policies with paired, uniform base durations."""
    available_bay_cycles = config.cycles * config.slots
    total_aircraft_cycles = config.cycles * len(replay.engines)
    cases = (
        *((model, risks, POLICIES) for model, risks in replay.risks.items()),
        (NO_FORECAST_MODEL, None, REFERENCE_POLICIES),
    )
    runs = []
    jobs = []
    for replication, durations in draw_maintenance_durations(
        config, len(replay.engines), replications, seed
    ):
        # A separate stream keeps duration draws identical when the lottery is included.
        lottery = np.random.default_rng([seed, replication])
        for model, risks, policies in cases:
            for policy in policies:
                result = simulate_maintenance(
                    replay.engines,
                    risks,
                    durations,
                    config,
                    policy,
                    lottery=lottery,
                )
                identity = {
                    "replication": replication,
                    "model": model,
                    "policy": policy.name,
                }
                utilization = result.service_cycles / available_bay_cycles
                down_cycles = result.down_cycles
                active_pct = (
                    100 * (total_aircraft_cycles - down_cycles) / total_aircraft_cycles
                )
                runs.append(
                    {
                        **identity,
                        "failures": result.failures,
                        "preventive_jobs": sum(
                            job.reason != "failed" for job in result.jobs
                        ),
                        "corrective_jobs": sum(
                            job.reason == "failed" for job in result.jobs
                        ),
                        "maintenance_completed": result.completed,
                        "high_risk_triggers": result.high_risk_triggers,
                        "waiting_failed_at_end": result.waiting_failed_at_end,
                        "waiting_grounded_at_end": result.waiting_grounded_at_end,
                        "down_cycles": down_cycles,
                        "active_cycles_pct": active_pct,
                        "failed_wait_cycles": result.failed_wait_cycles,
                        "grounded_wait_cycles": result.grounded_wait_cycles,
                        "service_cycles": result.service_cycles,
                        "idle_regular_cycles": result.idle_regular_cycles,
                        "idle_reserved_cycles": result.idle_reserved_cycles,
                        "bay_utilization": utilization,
                        "bay_utilization_pct": 100 * utilization,
                        **result.cost_breakdown(config.costs),
                    }
                )
                jobs.extend(
                    {
                        **identity,
                        "subset": job.engine.subset,
                        "engine_id": job.engine.engine_id,
                        "bay": job.bay,
                        "bay_type": job.bay_type,
                        "reason": job.reason,
                        "start": job.start,
                        "end": job.end,
                    }
                    for job in result.jobs
                )
    scores = pd.DataFrame(runs)
    summary = pd.DataFrame(
        scores.drop(columns="replication")
        .groupby(["policy", "model"], sort=False, as_index=False)
        .mean()
    )
    log = pd.DataFrame(
        jobs,
        columns=pd.Index(
            [
                "replication",
                "model",
                "policy",
                *KEY,
                "bay",
                "bay_type",
                "reason",
                "start",
                "end",
            ]
        ),
    )
    return scores, summary, log


def save_maintenance_comparison(
    data_dir: Path,
    settings: Settings,
    config: MaintenanceConfig,
    *,
    horizon: int,
    replications: int,
    output_dir: Path | None = None,
    seed: int | None = None,
) -> tuple[pd.DataFrame, float, tuple[Path, ...]]:
    """Save replay policies and hindsight bounds; return summary and mean bound."""
    replay = load_validation_replay(
        data_dir, settings, cycles=config.cycles, horizon=horizon
    )
    duration_seed = settings.seed if seed is None else seed
    scores, summary, jobs = compare_maintenance(
        replay, config, replications=replications, seed=duration_seed
    )
    bounds = pd.DataFrame(
        [
            {
                "replication": replication,
                "cost_lower_bound": hindsight_cost_bound(
                    replay.engines, durations, config
                ),
            }
            for replication, durations in draw_maintenance_durations(
                config, len(replay.engines), replications, duration_seed
            )
        ]
    )
    destination = data_dir if output_dir is None else output_dir
    destination.mkdir(parents=True, exist_ok=True)
    names = (
        "maintenance_summary.csv",
        "maintenance_runs.csv",
        "maintenance_jobs.parquet",
        "maintenance_scenario.json",
        "maintenance_hindsight_bound.csv",
    )
    paths = tuple(destination / name for name in names)
    scenario = {
        **asdict(config),
        "risk_horizon": horizon,
        "seed": duration_seed,
        "replications": replications,
        "engines": len(replay.engines),
        "regular_slots": config.regular_slots,
    }
    with TemporaryDirectory(dir=destination) as staging:
        stage = Path(staging)
        summary.to_csv(stage / names[0], index=False)
        scores.to_csv(stage / names[1], index=False)
        jobs.to_parquet(stage / names[2], index=False)
        (stage / names[3]).write_text(
            json.dumps(scenario, indent=2) + "\n", encoding="utf-8"
        )
        bounds.to_csv(stage / names[4], index=False)
        for name, path in zip(names, paths, strict=True):
            (stage / name).replace(path)
    return summary, float(bounds["cost_lower_bound"].mean()), paths
