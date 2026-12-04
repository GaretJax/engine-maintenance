"""Verify neural width comparison, loss traces, and inference."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import numpy as np
import pandas as pd
from click.testing import CliRunner
from pandas.testing import assert_frame_equal

from engine_maintenance.cli import main
from engine_maintenance.dataset import SENSORS
from engine_maintenance.neural_net import ARTIFACT_NAME, EPOCH_LIMIT, load_neural_nets


class NeuralNetTests(TestCase):
    """Exercise all widths with fit-only scaling and fixed evaluation rows."""

    def test_cli_saves_ranked_widths_and_each_fit_loss_curve(self) -> None:
        """Reload the selected model, check loss traces, and score validation once."""
        histories = pd.DataFrame(
            [
                {
                    "subset": "FD001",
                    "partition": partition,
                    "engine_id": engine,
                    "cycle": cycle,
                    "setting_1": 99.0
                    if partition == "validation" and cycle > 9
                    else 0.0,
                    "setting_2": 0.1,
                    "setting_3": 100.0,
                    **dict.fromkeys(SENSORS, 2.0),
                    "sensor_01": engine + cycle / 10,
                    "rul": 30 + engine - cycle,
                }
                for engine, partition in enumerate(
                    ["fit"] * 7 + ["validation", "calibration"], start=1
                )
                for cycle in range(1, 31 + engine)
            ]
        )
        with TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            settings_path = data_dir / "settings.toml"
            settings_path.write_text(
                "inspection_min = 9\ninspection_max = 9\n", encoding="utf-8"
            )
            histories.to_parquet(data_dir / "train_cycles.parquet", index=False)
            cohort = histories.loc[
                histories["partition"].ne("fit") & histories["cycle"].eq(9)
            ]
            cohort.to_parquet(data_dir / "inspection_cohort.parquet", index=False)
            result = CliRunner().invoke(
                main,
                [
                    "--settings",
                    str(settings_path),
                    "train-neural-net",
                    "--summary",
                    "--validation",
                ],
            )
            self.assertEqual(result.exit_code, 0, (result.output, result.exception))
            self.assertIn("all neural-net CV candidates", result.output)
            self.assertIn("Neural net validation accuracy", result.output)
            ranking = pd.read_csv(data_dir / "neural_net_cv_metrics.csv")
            validation = pd.read_csv(data_dir / "neural_net_validation_metrics.csv")
            losses = pd.read_csv(data_dir / "neural_net_training_loss.csv")
            models = load_neural_nets(data_dir / ARTIFACT_NAME)
            depth = CliRunner().invoke(
                main,
                [
                    "--settings",
                    str(settings_path),
                    "train-neural-net",
                    "--depth-comparison",
                    "--summary",
                ],
            )
            self.assertEqual(depth.exit_code, 0, (depth.output, depth.exception))
            self.assertIn("Params", depth.output)
            self.assertFalse(
                (data_dir / "neural_net_depth_validation_metrics.csv").exists()
            )
            depth_ranking = pd.read_csv(data_dir / "neural_net_depth_cv_metrics.csv")
            depth_losses = pd.read_csv(data_dir / "neural_net_depth_training_loss.csv")
            depth_model = load_neural_nets(data_dir / "neural_nets_depth.joblib")[
                "FD001"
            ]

        self.assertCountEqual(
            depth_ranking["parameters"], [577, 579, 1153, 1161, 2305, 2307]
        )
        self.assertEqual(depth_ranking["inspections"].tolist(), [7] * 6)
        one_layer = depth_ranking.loc[depth_ranking["second_layer_units"].isna()]
        cols = ["hidden_units", "mae"]
        assert_frame_equal(one_layer[cols].reset_index(drop=True), ranking[cols])
        self.assertEqual(depth_losses["parameters"].nunique(), 6)
        actual_count = sum(
            array.size
            for array in [
                *depth_model.estimator.coefs_,
                *depth_model.estimator.intercepts_,
            ]
        )
        self.assertEqual(actual_count, depth_ranking["parameters"].iloc[0])
        self.assertEqual(ranking["rank"].tolist(), [1, 2, 3])
        self.assertCountEqual(ranking["hidden_units"], [12, 24, 48])
        self.assertEqual(ranking["inspections"].tolist(), [7] * 3)
        self.assertEqual(validation["inspections"].tolist(), [1, 1])
        cv_losses = losses.loc[losses["stage"].eq("cross-validation")]
        self.assertEqual(len(cv_losses.groupby(["hidden_units", "fold"])), 9)
        self.assertTrue(np.isfinite(losses["training_loss"]).all())
        self.assertEqual(losses["epoch_limit"].unique().tolist(), [EPOCH_LIMIT])
        self.assertTrue(
            losses["at_epoch_cap"].eq(losses["epochs_run"].eq(EPOCH_LIMIT)).all()
        )
        for _, fit in losses.groupby(["stage", "fold", "hidden_units"], dropna=False):
            self.assertEqual(fit["epoch"].tolist(), list(range(1, len(fit) + 1)))

        winner = int(ranking["hidden_units"].iloc[0])
        model = models["FD001"]
        self.assertEqual(model.estimator.hidden_layer_sizes, (winner,))
        self.assertFalse(model.estimator.early_stopping)
        refit_loss = losses.loc[losses["stage"].eq("refit")]
        self.assertEqual(refit_loss["hidden_units"].unique().tolist(), [winner])
        np.testing.assert_allclose(
            refit_loss["training_loss"], model.estimator.loss_curve_
        )
        sampled = histories.loc[
            histories["partition"].eq("fit")
            & (histories["cycle"].mod(3).eq(0) | histories["rul"].eq(0))
        ]
        expected_target_mean = sampled.groupby("engine_id")["rul"].mean().mean()
        self.assertAlmostEqual(
            np.asarray(model.target_scaler.mean_).item(), expected_target_mean
        )
        prefix = histories.loc[
            histories["engine_id"].eq(8) & histories["cycle"].le(9)
        ].drop(columns=["partition", "rul"])
        prediction = model.predict(prefix, at=prefix.index[-1:]).iloc[0]
        self.assertGreaterEqual(prediction, 0)
        self.assertAlmostEqual(validation["mae"].iloc[-1], abs(prediction - 29))
