"""Test causal sensor features and comparable engine-grouped experiments."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import pandas as pd
from click.testing import CliRunner
from pandas.testing import assert_frame_equal

from engine_maintenance.cli import main
from engine_maintenance.dataset import SENSORS
from engine_maintenance.features import fit_sensor_reference, transform_sensor_features
from engine_maintenance.settings import Settings
from engine_maintenance.window_evaluation import evaluate_sensor_window


def _cycle(engine: int, age: int, value: float) -> dict[str, str | int | float]:
    return {
        "subset": "FD001",
        "engine_id": engine,
        "cycle": age,
        "setting_1": 0.0,
        "setting_2": 0.1,
        "setting_3": 100.0,
        **dict.fromkeys(SENSORS, 2.0),
        "sensor_01": value,
    }


class SensorFeatureTests(TestCase):
    """Check alignment, window length, and zero-spread handling."""

    def test_trailing_means_use_neither_future_rows_nor_other_engines(self) -> None:
        """Compute two-cycle means in cycle order while preserving row alignment."""
        reference = fit_sensor_reference(
            pd.DataFrame([_cycle(1, 1, 0), _cycle(1, 2, 2)])
        )
        histories = pd.DataFrame(
            [
                _cycle(2, 3, 4),
                _cycle(3, 1, 8),
                _cycle(2, 2, 2),
                _cycle(2, 1, 0),
            ]
        )
        features = transform_sensor_features(histories, reference, window=2)
        self.assertEqual(features.shape, (4, 46))
        self.assertEqual(features["sensor_01_mean2"].tolist(), [2, 7, 0, -1])
        self.assertEqual(features["sensor_02_mean2"].tolist(), [0, 0, 0, 0])
        self.assertEqual(features["setting_2"].tolist(), [0.1] * 4)
        prefix = histories.iloc[1:]
        assert_frame_equal(
            transform_sensor_features(prefix, reference, window=2), features.iloc[1:]
        )
        current_only = transform_sensor_features(histories, reference, window=0)
        self.assertEqual(current_only.shape, (4, 25))
        self.assertFalse(any("_mean" in name for name in current_only.columns))


class WindowEvaluationTests(TestCase):
    """Check held-out inspections stay fixed when the window changes."""

    def test_variants_score_the_same_inspections_on_disjoint_engines(self) -> None:
        """Keep the fit/evaluation boundary, draws, and metrics stable across variants."""
        histories = pd.DataFrame(
            [
                {
                    **_cycle(engine, age, engine + age),
                    "partition": "fit",
                    "rul": 6 - age,
                }
                for engine in range(1, 7)
                for age in range(1, 7)
            ]
        )
        settings = Settings(inspection_min=2, inspection_max=4)
        visits = []

        def score(fitting, held_out, inspections, *, window, forest_seed):
            self.assertTrue(set(fitting["engine_id"]).isdisjoint(held_out["engine_id"]))
            visits.append(inspections.loc[:, ["engine_id", "cycle"]])
            return inspections.assign(prediction=inspections["rul"] + 2)

        with patch(
            "engine_maintenance.window_evaluation._fit_and_score", side_effect=score
        ):
            short = evaluate_sensor_window(histories, settings, window=2)
            long = evaluate_sensor_window(histories, settings, window=50)
        for first, second in zip(visits[:3], visits[3:], strict=True):
            assert_frame_equal(first, second)
        self.assertEqual(pd.concat(visits[:3])["engine_id"].nunique(), 6)
        self.assertEqual(short["inspections"].tolist(), [6, 6])
        self.assertEqual(short["mae"].tolist(), [2, 2])
        self.assertEqual(short["rmse"].tolist(), [2, 2])
        self.assertEqual(short["bias"].tolist(), [2, 2])
        assert_frame_equal(short.drop(columns="window"), long.drop(columns="window"))

    def test_optional_validation_scores_only_saved_validation_inspections(self) -> None:
        """Exercise the real forest without using calibration rows for scores."""
        partitions = {
            **dict.fromkeys(range(1, 7), "fit"),
            7: "validation",
            8: "calibration",
        }
        histories = pd.DataFrame(
            [
                {
                    **_cycle(engine, age, engine + age),
                    "partition": partition,
                    "rul": 30 - age,
                    # A regime that appears only after validation inspection must not be read.
                    "setting_1": 99.0 if engine == 7 and age > 3 else 0.0,
                }
                for engine, partition in partitions.items()
                for age in range(1, 31)
            ]
        )
        cohort = histories.loc[
            histories["partition"].ne("fit") & histories["cycle"].eq(3)
        ]
        metrics = evaluate_sensor_window(
            histories,
            Settings(inspection_min=2, inspection_max=4),
            window=2,
            cohort=cohort,
        )
        self.assertEqual(
            metrics["stage"].tolist(), ["cross-validation"] * 2 + ["validation"] * 2
        )
        self.assertEqual(metrics["inspections"].tolist(), [6, 6, 1, 1])
        self.assertTrue(metrics["mae"].ge(0).all())

    def test_window_sweep_validates_only_the_cv_winner(self) -> None:
        """Try the whole inclusive range and resolve CV ties toward shorter windows."""

        def scores(window: int, stage: str, mae: float) -> pd.DataFrame:
            return pd.DataFrame(
                [
                    {
                        "window": window,
                        "stage": stage,
                        "subset": "All",
                        "inspections": 1,
                        "mae": mae,
                        "rmse": mae,
                        "bias": mae,
                    }
                ]
            )

        def cv(fit, settings, *, window):
            self.assertEqual(fit["partition"].tolist(), ["fit"])
            return scores(window, "cross-validation", {1: 2, 2: 1, 3: 1}[window])

        module = "engine_maintenance.window_evaluation"
        with TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            settings = data_dir / "settings.toml"
            settings.touch()
            pd.DataFrame({"partition": ["fit", "validation"]}).to_parquet(
                data_dir / "train_cycles.parquet"
            )
            pd.DataFrame({"partition": ["validation"]}).to_parquet(
                data_dir / "inspection_cohort.parquet"
            )
            with (
                patch(f"{module}.evaluate_sensor_window", side_effect=cv) as search,
                patch(
                    f"{module}._score_validation",
                    return_value=scores(2, "validation", 9),
                ) as validation,
            ):
                result = CliRunner().invoke(
                    main,
                    [
                        "--settings",
                        str(settings),
                        "evaluate-window",
                        "--window-range",
                        "1",
                        "3",
                        "--jobs",
                        "2",
                        "--validate",
                    ],
                )
            self.assertEqual(result.exit_code, 0, result.output)
            self.assertIn("Selection warning", result.output)
            self.assertIn("Selected window: 2 cycles", result.output)
            self.assertCountEqual(
                [call.kwargs["window"] for call in search.call_args_list], [1, 2, 3]
            )
            validation.assert_called_once()
            self.assertEqual(validation.call_args.kwargs["window"], 2)
            saved = pd.read_csv(
                data_dir / "sensor_windows_1_to_3_metrics_with_validation.csv"
            )
        self.assertEqual(saved["window"].tolist(), [1, 2, 3, 2])
        self.assertEqual(
            saved["stage"].tolist(), ["cross-validation"] * 3 + ["validation"]
        )
