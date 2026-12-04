"""Verify fit-only ridge training and reloading for unlabeled histories."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import numpy as np
import pandas as pd
from click.testing import CliRunner

from engine_maintenance.cli import main
from engine_maintenance.cohort import COHORT_COLUMNS
from engine_maintenance.dataset import SENSORS
from engine_maintenance.ridge import ARTIFACT_NAME, fit_ridge, load_ridge_models


class RidgeTests(TestCase):
    """Verify that scalers and features are part of the persisted model."""

    def test_ridge_cli_matches_fit_only_predictions_after_reload(self) -> None:
        """Keep calibration histories out of scaling and ridge regression."""
        fit = pd.DataFrame(
            [
                {
                    "subset": "FD001",
                    "engine_id": engine,
                    "cycle": cycle,
                    "partition": "fit",
                    "setting_1": 0.0,
                    "setting_2": 0.1,
                    "setting_3": 100.0,
                    **dict.fromkeys(SENSORS, 2.0),
                    "sensor_01": engine + cycle / 10,
                    "rul": 30 - cycle,
                }
                for engine in range(1, 5)
                for cycle in range(1, 31)
            ]
        )
        calibration = fit.assign(
            engine_id=50, partition="calibration", sensor_01=1000.0
        )
        validation = fit.loc[fit["engine_id"].eq(1)].assign(
            engine_id=51, partition="validation"
        )
        history = validation.loc[validation["cycle"].le(10)].drop(
            columns=["partition", "rul"]
        )
        inspection = history.index[-1:]
        in_memory = fit_ridge(fit, window=2)
        with TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            settings_path = data_dir / "settings.toml"
            settings_path.write_text("sensor_window = 2\n", encoding="utf-8")
            pd.concat([fit, calibration, validation], ignore_index=True).to_parquet(
                data_dir / "train_cycles.parquet", index=False
            )
            cohort = pd.concat(
                [calibration.iloc[:1], validation.loc[validation["cycle"].eq(10)]]
            )
            cohort.loc[:, COHORT_COLUMNS].to_parquet(
                data_dir / "inspection_cohort.parquet", index=False
            )
            result = CliRunner().invoke(
                main,
                [
                    "--settings",
                    str(settings_path),
                    "train-ridge",
                    "--summary",
                    "--validate",
                ],
            )
            self.assertEqual(result.exit_code, 0, result.output)
            self.assertIn("Sensor model training summary", result.output)
            self.assertIn("Ridge validation accuracy", result.output)
            models = load_ridge_models(data_dir / ARTIFACT_NAME)
            metrics = pd.read_csv(data_dir / "ridge_validation_metrics.csv")

        self.assertEqual(set(models), {"FD001"})
        model = models["FD001"]
        self.assertEqual(model.estimator.named_steps["ridge"].alpha, 10)
        self.assertIn("sensor_01_mean2", model.feature_columns)
        np.testing.assert_allclose(
            model.estimator.named_steps["standardscaler"].mean_,
            in_memory.estimator.named_steps["standardscaler"].mean_,
        )
        predictions = model.predict(history, at=inspection)
        self.assertEqual(predictions.index.tolist(), inspection.tolist())
        self.assertGreaterEqual(predictions.iloc[0], 0)
        self.assertEqual(metrics["inspections"].tolist(), [1, 1])
        self.assertEqual(metrics["stage"].tolist(), ["validation", "validation"])
        self.assertAlmostEqual(metrics["mae"].iloc[-1], abs(predictions.iloc[0] - 20))
        np.testing.assert_allclose(
            predictions.to_numpy(), in_memory.predict(history, at=inspection).to_numpy()
        )
