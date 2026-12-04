"""Export a static, browser-readable bundle of the frozen snapshot for the web UI.

The browser cannot load Joblib estimators. Instead, this module scores the
validation replay once with the frozen models and writes the per-cycle point
forecasts and calibrated probabilities as flat binary arrays, together with JSON
copies of the shipped reports. The web application then replays maintenance
dispatch itself, so shop-floor settings, prices, and resource grids can change
without a Python service.
"""

import json
import math
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import pandas as pd

from .dataset import KEY, SENSORS
from .features import transform_sensor_features
from .inspection_scoring import MODEL_LABELS, load_forecast_models
from .maintenance import POLICIES, REFERENCE_POLICIES
from .maintenance_replay import draw_maintenance_durations, score_validation_replay
from .maintenance_settings import MaintenanceSettings
from .maintenance_sweep import LIMITATION, OBJECTIVES, REFERENCE_RISK
from .risk_calibration import RISK_COLUMNS
from .settings import Settings

BUNDLE_VERSION = 1

# Reports copied as JSON tables. Large cycle tables and job logs are excluded:
# the browser recomputes jobs and needs only the validation replay histories.
_TABLES = (
    "subset_inventory.csv",
    "engine_splits.csv",
    "inspection_draws.csv",
    "inspection_forecasts.parquet",
    "validation_risks_{horizon}.parquet",
    "age_baseline_curve.parquet",
    "validation_model_comparison.csv",
    "validation_risk_metrics_{horizon}.csv",
    "validation_risk_reliability_{horizon}.csv",
    "sensor_windows_1_to_40_metrics.csv",
    "sensor_window_0_metrics_with_validation.csv",
    "sensor_window_2_metrics_with_validation.csv",
    "sensor_window_10_metrics.csv",
    "reference_forest_validation_metrics.csv",
    "ridge_validation_metrics.csv",
    "tuned_forest_validation_metrics.csv",
    "boosted_trees_validation_metrics.csv",
    "tuned_forest_cv_metrics.csv",
    "tuned_forest_cv_folds.csv",
    "boosted_trees_cv_metrics.csv",
    "boosted_trees_cv_folds.csv",
    "neural_net_cv_metrics.csv",
    "neural_net_cv_folds.csv",
    "neural_net_depth_cv_metrics.csv",
    "neural_net_depth_cv_folds.csv",
    "neural_net_training_loss.csv",
    "neural_net_depth_training_loss.csv",
    "maintenance-example/maintenance_summary.csv",
    "maintenance-example/maintenance_runs.csv",
    "maintenance-example/maintenance_hindsight_bound.csv",
    "maintenance-sweep/maintenance_sweep_summary.csv",
    "maintenance-sweep/maintenance_sweep_runs.csv",
)
_JSON_FILES = (
    "risk_calibration_{horizon}.json",
    "maintenance-example/maintenance_scenario.json",
    "maintenance-sweep/maintenance_sweep_scenario.json",
)


def _json_value(value: object) -> object:
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (float, np.floating)):
        number = float(value)
        return None if math.isnan(number) or math.isinf(number) else number
    if isinstance(value, (np.bool_,)):
        return bool(value)
    if value is None or value is pd.NA:
        return None
    return value


def table_json(frame: pd.DataFrame) -> dict[str, object]:
    """Return a compact column-oriented table with missing values as null."""
    return {
        "columns": [str(column) for column in frame.columns],
        "data": [
            [_json_value(value) for value in frame[column].tolist()]
            for column in frame.columns
        ],
    }


def _read_table(path: Path) -> pd.DataFrame:
    if path.suffix == ".parquet":
        return pd.read_parquet(path)
    return pd.read_csv(path)


def _model_details(data_dir: Path) -> dict[str, object]:
    """Describe the fitted estimators: hyperparameters and built-in importances."""
    details: dict[str, object] = {}
    for column, models in load_forecast_models(data_dir).items():
        per_subset = {}
        for subset, model in models.items():
            estimator = model.estimator
            record: dict[str, object] = {"features": list(model.feature_columns)}
            if hasattr(estimator, "feature_importances_"):
                record["importance_kind"] = "impurity"
                record["importance"] = [
                    float(v) for v in estimator.feature_importances_
                ]
                record["params"] = {
                    "n_estimators": estimator.n_estimators,
                    "max_depth": estimator.max_depth,
                    "min_samples_leaf": estimator.min_samples_leaf,
                    "max_features": estimator.max_features,
                    "max_samples": estimator.max_samples,
                }
            elif hasattr(estimator, "steps"):
                ridge = estimator.steps[-1][1]
                record["importance_kind"] = "standardized_coefficient"
                record["importance"] = [float(v) for v in np.ravel(ridge.coef_)]
                record["params"] = {"alpha": ridge.alpha}
            elif hasattr(estimator, "max_leaf_nodes"):
                record["params"] = {
                    "max_leaf_nodes": estimator.max_leaf_nodes,
                    "min_samples_leaf": estimator.min_samples_leaf,
                    "max_iter": estimator.max_iter,
                    "learning_rate": estimator.learning_rate,
                    "n_iter": int(getattr(estimator, "n_iter_", 0)),
                }
            elif hasattr(estimator, "hidden_layer_sizes"):
                sizes = estimator.hidden_layer_sizes
                record["params"] = {
                    "hidden_layer_sizes": list(
                        sizes if isinstance(sizes, tuple) else (sizes,)
                    ),
                    "epochs_run": int(getattr(estimator, "n_iter_", 0)),
                    "max_iter": estimator.max_iter,
                }
            per_subset[str(subset)] = record
        details[column] = per_subset
    return details


def _replay_histories(
    data_dir: Path, engines: pd.DataFrame, models_dir: Path
) -> tuple[dict[str, object], np.ndarray]:
    """Return per-engine raw and regime-normalized sensor histories.

    Normalization uses the reference forest's saved fit-only reference, so it is
    the same transform the sensor models see. Readings after an engine's replay
    start are future information and must not be shown as dispatch inputs.
    """
    histories = pd.read_parquet(
        data_dir / "train_cycles.parquet", filters=[("partition", "==", "validation")]
    ).reset_index(drop=True)
    keyed = histories.merge(engines.loc[:, KEY], on=KEY, how="inner")
    order = engines.loc[:, KEY].reset_index(names="engine_pos")
    keyed = keyed.merge(order, on=KEY).sort_values(["engine_pos", "cycle"])
    keyed = keyed.reset_index(drop=True)
    reference_models = load_forecast_models(models_dir)["reference_forest_rul"]
    normalized = []
    for subset, rows in keyed.groupby("subset", sort=False):
        reference = reference_models[str(subset)].reference
        features = transform_sensor_features(rows, reference, window=0)
        normalized.append(features.loc[:, SENSORS])
    normal = pd.concat(normalized).reindex(keyed.index)
    columns = ["cycle", "setting_1", "setting_2", "setting_3", *SENSORS]
    values = np.concatenate(
        [
            keyed.loc[:, columns].to_numpy(dtype=np.float32),
            normal.to_numpy(dtype=np.float32),
        ],
        axis=1,
    )
    counts = keyed.groupby("engine_pos", sort=True).size()
    offsets = np.concatenate(([0], np.cumsum(counts.to_numpy())[:-1]))
    meta = {
        "columns": [*columns, *(f"{name}_norm" for name in SENSORS)],
        "rows": len(keyed),
        "offsets": offsets.tolist(),
        "lengths": counts.tolist(),
        "dtype": "float32",
        "layout": "row-major [row, column]; engines in replay order",
    }
    return meta, values


def export_web_bundle(
    data_dir: Path,
    settings: Settings,
    maintenance: MaintenanceSettings,
    destination: Path,
) -> tuple[Path, ...]:
    """Write the browser bundle; replay cycles cover every operating validation cycle.

    Args:
        data_dir: Directory holding the snapshot artifacts.
        settings: Validated application settings.
        maintenance: Maintenance scenario used as the UI default.
        destination: Output directory, replaced file by file.

    Returns:
        Written paths.
    """
    horizon = maintenance.risk_horizon or settings.risk_horizon
    seed = settings.seed if maintenance.seed is None else maintenance.seed
    validation = pd.read_parquet(data_dir / f"validation_risks_{horizon}.parquet")
    cycles = int(validation["rul"].max())
    scored = score_validation_replay(data_dir, settings, cycles=cycles, horizon=horizon)
    replay = scored.replay
    rul_columns = list(RISK_COLUMNS)
    risk_columns = [RISK_COLUMNS[column] for column in rul_columns]
    risks = np.stack([replay.risks[column] for column in risk_columns])
    points = np.stack([scored.point_forecasts[column] for column in rul_columns])
    engines = pd.DataFrame(
        [
            {
                "subset": e.subset,
                "engine_id": e.engine_id,
                "start_age": e.start_age,
                "failure_at": e.failure_at,
            }
            for e in replay.engines
        ]
    )
    config = maintenance.config
    draws = [
        durations
        for _, durations in draw_maintenance_durations(
            config, len(replay.engines), maintenance.replications, seed
        )
    ]
    history_meta, history_values = _replay_histories(data_dir, engines, data_dir)

    def policy_record(policy: object) -> dict[str, object]:
        return asdict(policy)  # type: ignore[call-overload]

    manifest = {
        "version": BUNDLE_VERSION,
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "risk_horizon": horizon,
        "seed": seed,
        "replications": maintenance.replications,
        "cycles_available": cycles,
        "engine_count": len(replay.engines),
        "models": [
            {"risk": risk, "rul": rul, "label": MODEL_LABELS[rul]}
            for rul, risk in zip(rul_columns, risk_columns, strict=True)
        ],
        "policies": [policy_record(policy) for policy in POLICIES],
        "reference_policies": [policy_record(p) for p in REFERENCE_POLICIES],
        "scenario": {
            **asdict(config),
            "regular_slots": config.regular_slots,
        },
        "search": asdict(maintenance.search) if maintenance.search else None,
        "sweep_model": REFERENCE_RISK,
        "sweep_objectives": OBJECTIVES,
        "limitation": LIMITATION,
        "arrays": {
            "risks": {
                "file": "risks.f64",
                "dtype": "float64",
                "shape": list(risks.shape),
                "axes": ["model", "elapsed_cycle", "engine"],
            },
            "rul": {
                "file": "rul.f32",
                "dtype": "float32",
                "shape": list(points.shape),
                "axes": ["model", "elapsed_cycle", "engine"],
            },
            "histories": {"file": "histories.f32", **history_meta},
        },
    }
    replay_record = {
        "engines": table_json(engines),
        "reference_draws": draws,
    }
    details = _model_details(data_dir)

    destination.mkdir(parents=True, exist_ok=True)
    written: list[Path] = []
    with TemporaryDirectory(dir=destination) as staging:
        stage = Path(staging)
        (stage / "tables").mkdir()
        outputs: dict[str, bytes] = {
            "manifest.json": json.dumps(manifest, indent=1).encode(),
            "replay.json": json.dumps(replay_record).encode(),
            "models.json": json.dumps(details).encode(),
            "risks.f64": risks.astype("<f8").tobytes(),
            "rul.f32": points.astype("<f4").tobytes(),
            "histories.f32": history_values.astype("<f4").tobytes(),
        }
        for pattern in _TABLES:
            name = pattern.format(horizon=horizon)
            frame = _read_table(data_dir / name)
            target = "tables/" + Path(name).stem.replace(f"_{horizon}", "") + ".json"
            outputs[target] = json.dumps(table_json(frame)).encode()
        for pattern in _JSON_FILES:
            name = pattern.format(horizon=horizon)
            target = "tables/" + Path(name).stem.replace(f"_{horizon}", "") + ".json"
            outputs[target] = (data_dir / name).read_bytes()
        for name, content in outputs.items():
            (stage / name).write_bytes(content)
        (destination / "tables").mkdir(exist_ok=True)
        for name in outputs:
            path = destination / name
            (stage / name).replace(path)
            written.append(path)
    return tuple(written)
