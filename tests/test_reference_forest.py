"""Verify the saved reference forest can score unlabeled histories."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import numpy as np
import pandas as pd
from click.testing import CliRunner

from engine_maintenance.cli import main
from engine_maintenance.dataset import SENSORS
from engine_maintenance.reference_forest import (
    ARTIFACT_NAME,
    fit_reference_forest,
    load_reference_forests,
    reference_forest_seed,
)
from engine_maintenance.settings import Settings


class ReferenceForestTests(TestCase):
    """Check train/save/reload and require complete prediction prefixes."""

    def test_cli_artifact_matches_in_memory_predictions_without_labels(self) -> None:
        """Save preprocessing with the forest and omit non-fit engines from training."""
        settings = Settings()
        fit = pd.DataFrame(
            [
                {
                    "subset": "FD001",
                    "engine_id": engine,
                    "cycle": cycle,
                    "setting_1": 0.0,
                    "setting_2": 0.1,
                    "setting_3": 100.0,
                    **dict.fromkeys(SENSORS, 2.0),
                    "sensor_01": engine + cycle / 5,
                    "rul": 30 - cycle,
                    "partition": "fit",
                }
                for engine in range(1, 5)
                for cycle in range(1, 31)
            ]
        )
        # This row would introduce a new subset and regime if fit filtering failed.
        held_out = fit.iloc[:1].assign(
            subset="FD002", setting_1=50.0, partition="validation"
        )
        history = fit.loc[fit["engine_id"].eq(1) & fit["cycle"].le(10)].drop(
            columns=["partition", "rul"]
        )
        inspection = history.index[-1:]
        in_memory = fit_reference_forest(
            fit, window=2, forest_seed=reference_forest_seed(settings.seed)
        )
        with TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            settings_path = data_dir / "settings.toml"
            settings_path.write_text("sensor_window = 2\n", encoding="utf-8")
            pd.concat([fit, held_out], ignore_index=True).to_parquet(
                data_dir / "train_cycles.parquet", index=False
            )
            result = CliRunner().invoke(
                main, ["--settings", str(settings_path), "train-reference-forest"]
            )
            self.assertEqual(result.exit_code, 0, result.output)
            models = load_reference_forests(data_dir / ARTIFACT_NAME)

        self.assertEqual(set(models), {"FD001"})
        model = models["FD001"]
        self.assertEqual(model.window, 2)
        self.assertEqual(len(model.feature_columns), 46)
        self.assertIn("sensor_01_mean2", model.feature_columns)
        predictions = model.predict(history, at=inspection)
        self.assertEqual(predictions.index.tolist(), inspection.tolist())
        np.testing.assert_allclose(
            predictions.to_numpy(), in_memory.predict(history, at=inspection).to_numpy()
        )
        with self.assertRaisesRegex(ValueError, "must be contiguous"):
            model.predict(history.iloc[1:])
