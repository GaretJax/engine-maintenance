"""Verify boosted-tree grid reports, persistence, and held-out scoring."""

from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import pandas as pd
from click.testing import CliRunner

from engine_maintenance.boosted_trees import ARTIFACT_NAME, load_boosted_trees
from engine_maintenance.cli import main
from engine_maintenance.dataset import SENSORS


class BoostedTreesTests(TestCase):
    """Exercise the real grid search on small prepared engine histories."""

    def test_summary_and_validation_save_aligned_cv_and_holdout_metrics(self) -> None:
        """Rank all nine pairs, reload the winning estimator, and predict causally."""
        histories = pd.DataFrame(
            [
                {
                    "subset": "FD001",
                    "partition": partition,
                    "engine_id": engine,
                    "cycle": cycle,
                    # A regime absent from fit should not be read after the inspection.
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
            settings = data_dir / "settings.toml"
            settings.write_text(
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
                    str(settings),
                    "train-boosted-trees",
                    "--summary",
                    "--validation",
                ],
            )
            self.assertEqual(result.exit_code, 0, (result.output, result.exception))
            self.assertIn("all boosted-tree CV candidates", result.output)
            self.assertRegex(result.output, r"(?m)^\s+9\s+\d+\s+\d+\s+7\s+")
            self.assertIn("Boosted trees validation accuracy", result.output)
            metrics = pd.read_csv(data_dir / "boosted_trees_cv_metrics.csv")
            folds = pd.read_csv(data_dir / "boosted_trees_cv_folds.csv")
            validation = pd.read_csv(data_dir / "boosted_trees_validation_metrics.csv")
            models = load_boosted_trees(data_dir / ARTIFACT_NAME)

        self.assertEqual(metrics["rank"].tolist(), list(range(1, 10)))
        self.assertCountEqual(
            metrics[["max_leaf_nodes", "min_samples_leaf"]].itertuples(
                index=False, name=None
            ),
            product((7, 15, 31), (3, 8, 20)),
        )
        self.assertEqual(metrics["inspections"].tolist(), [7] * 9)
        self.assertEqual(len(folds), 27)
        self.assertEqual(
            folds.groupby("fold")["inspections"].first().tolist(), [3, 2, 2]
        )
        self.assertEqual(validation["inspections"].tolist(), [1, 1])
        self.assertEqual(validation["window"].tolist(), [2, 2])
        model = models["FD001"]
        winner = metrics.iloc[0]
        self.assertEqual(model.estimator.max_leaf_nodes, winner["max_leaf_nodes"])
        self.assertEqual(model.estimator.min_samples_leaf, winner["min_samples_leaf"])
        self.assertEqual(model.estimator.max_iter, 100)
        self.assertEqual(model.estimator.learning_rate, 0.06)
        self.assertIsNone(model.estimator.max_depth)
        self.assertFalse(model.estimator.early_stopping)
        self.assertEqual(model.window, 2)
        prefix = histories.loc[
            histories["engine_id"].eq(8) & histories["cycle"].le(9)
        ].drop(columns=["partition", "rul"])
        prediction = model.predict(prefix, at=prefix.index[-1:]).iloc[0]
        self.assertGreaterEqual(prediction, 0)
        self.assertAlmostEqual(validation["mae"].iloc[-1], abs(prediction - 29))

    def test_validation_alias_requires_the_saved_cohort(self) -> None:
        """Recognize --validate and fail before tuning when no holdout file exists."""
        with TemporaryDirectory() as tmp:
            settings = Path(tmp) / "settings.toml"
            settings.touch()
            result = CliRunner().invoke(
                main, ["--settings", str(settings), "train-boosted-trees", "--validate"]
            )
            self.assertNotEqual(result.exit_code, 0)
            self.assertIn("Run build-cohort", result.output)
            self.assertFalse((Path(tmp) / ARTIFACT_NAME).exists())
