"""Verify paired forest tuning, subset selection, and CLI artifacts."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

import pandas as pd
from click.testing import CliRunner
from sklearn.ensemble import RandomForestRegressor

from engine_maintenance.cli import main
from engine_maintenance.dataset import SENSORS
from engine_maintenance.reference_forest import (
    REFERENCE_CONFIG,
    ForestConfig,
    ReferenceForest,
)
from engine_maintenance.sensor_training import SensorTrainingSample
from engine_maintenance.settings import Settings
from engine_maintenance.tuned_forest import (
    ARTIFACT_NAME,
    FOREST_GRID,
    load_tuned_forests,
    tune_forests,
)


def _histories(subset: str) -> pd.DataFrame:
    return pd.DataFrame(
        [
            {
                "subset": subset,
                "partition": "fit"
                if engine <= 7
                else ("validation" if engine == 8 else "calibration"),
                "engine_id": engine,
                "cycle": cycle,
                "setting_1": 0.0,
                "setting_2": 0.1,
                "setting_3": 100.0,
                **dict.fromkeys(SENSORS, 2.0),
                "sensor_01": engine + cycle / 10,
                "rul": 12 - cycle,
            }
            for engine in range(1, 10)
            for cycle in range(1, 13)
        ]
    )


class TunedForestTests(TestCase):
    """Check that a common set of engine inspections ranks all candidates."""

    def test_grid_uses_paired_inspection_mae_and_refits_subset_winners(self) -> None:
        """Weight individual inspections, keep partitions separate, and handle ties."""
        histories = pd.concat(
            [_histories("FD001"), _histories("FD002")], ignore_index=True
        )
        fit = histories.loc[histories["partition"].eq("fit")].reset_index(drop=True)
        visits: dict[tuple[str, ForestConfig], list[list[int]]] = {}
        alternative = ForestConfig(None, 1)
        sampled_engines: dict[int, set[int]] = {}
        refits = []

        def fit_model(
            sample: SensorTrainingSample,
            config: ForestConfig,
            *,
            window: int,
            forest_seed: int,
            jobs: int = 1,
        ) -> ReferenceForest:
            ids = set(fit.loc[sample.features.index, "engine_id"])
            sampled_engines[id(sample.reference)] = ids
            source = fit.loc[
                fit["subset"].eq(sample.subset) & fit["engine_id"].isin(ids)
            ]
            self.assertAlmostEqual(
                sample.reference.means["sensor_01"].iloc[0], source["sensor_01"].mean()
            )
            if len(ids) == 7:
                refits.append((sample.subset, config))
            estimator = RandomForestRegressor(
                max_depth=config.max_depth, min_samples_leaf=config.min_samples_leaf
            )
            return ReferenceForest(
                sample.subset, window, forest_seed, sample.reference, (), estimator
            )

        def score(
            model: ReferenceForest, held_out: pd.DataFrame, inspections: pd.DataFrame
        ) -> pd.DataFrame:
            ids = list(inspections["engine_id"])
            self.assertTrue(
                sampled_engines[id(model.reference)].isdisjoint(held_out["engine_id"])
            )
            self.assertTrue(set(ids) <= set(range(1, 8)))
            leaf = model.estimator.min_samples_leaf
            assert isinstance(leaf, int)
            config = ForestConfig(model.estimator.max_depth, leaf)
            visits.setdefault((model.subset, config), []).append(ids)
            error = (
                4
                if (model.subset, config) != ("FD001", alternative)
                else (0 if len(ids) == 3 else 6)
            )
            return inspections[["subset", "rul"]].assign(
                prediction=inspections["rul"] + error
            )

        module = "engine_maintenance.tuned_forest"
        with (
            patch(f"{module}.fit_forest_sample", side_effect=fit_model) as fitter,
            patch(
                "engine_maintenance.sensor_tuning.score_inspections", side_effect=score
            ),
        ):
            result = tune_forests(
                histories, Settings(inspection_min=3, inspection_max=3)
            )
        self.assertEqual(len(FOREST_GRID), 16)
        self.assertEqual(len(set(FOREST_GRID)), 16)
        self.assertEqual(fitter.call_count, 2 * (3 * 16 + 1))
        for (subset, _), rows in visits.items():
            self.assertEqual(rows, visits[(subset, REFERENCE_CONFIG)])
        self.assertEqual(refits, [("FD001", alternative), ("FD002", REFERENCE_CONFIG)])
        winner = result.metrics.query("subset == 'FD001' and rank == 1").iloc[0]
        self.assertEqual(winner["inspections"], 7)
        self.assertAlmostEqual(winner["mae"], 24 / 7)
        fold_winners = result.fold_metrics.query(
            "subset == 'FD001' and max_depth.isna() and min_samples_leaf == 1",
            engine="python",
        )
        self.assertCountEqual(fold_winners["mae_delta_vs_reference"], [-4, 2, 2])

    def test_cli_summary_validation_and_saved_inference(self) -> None:
        """Train the full grid and score only the selected artifact on validation."""
        histories = _histories("FD001")
        with TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            settings = data_dir / "settings.toml"
            settings.write_text(
                "inspection_min = 3\ninspection_max = 3\n", encoding="utf-8"
            )
            histories.to_parquet(data_dir / "train_cycles.parquet", index=False)
            cohort = histories.loc[
                histories["partition"].ne("fit") & histories["cycle"].eq(3)
            ]
            cohort.to_parquet(data_dir / "inspection_cohort.parquet", index=False)
            result = CliRunner().invoke(
                main,
                [
                    "--settings",
                    str(settings),
                    "train-tuned-forest",
                    "--jobs",
                    "2",
                    "--summary",
                    "--validate",
                ],
                terminal_width=110,
            )
            self.assertEqual(result.exit_code, 0, (result.output, result.exception))
            self.assertIn("all forest CV candidates", result.output)
            self.assertIn("F3 Δ", result.output)
            self.assertIn("Tuned forest validation accuracy", result.output)
            self.assertRegex(result.output, r"(?m)^\s+16\s+\S+\s+\d+\s+7\s+")
            grid = pd.read_csv(data_dir / "tuned_forest_cv_metrics.csv")
            folds = pd.read_csv(data_dir / "tuned_forest_cv_folds.csv")
            validation = pd.read_csv(data_dir / "tuned_forest_validation_metrics.csv")
            models = load_tuned_forests(data_dir / ARTIFACT_NAME)

        self.assertEqual(grid["rank"].tolist(), list(range(1, 17)))
        self.assertEqual(len(folds), 48)
        self.assertEqual(grid["window"].tolist(), [2] * 16)
        self.assertEqual(validation["inspections"].tolist(), [1, 1])
        winner = grid.iloc[0]
        model = models["FD001"]
        depth = None if pd.isna(winner["max_depth"]) else int(winner["max_depth"])
        self.assertEqual(model.estimator.max_depth, depth)
        self.assertEqual(model.estimator.min_samples_leaf, winner["min_samples_leaf"])
        self.assertEqual(model.estimator.n_estimators, 48)
        prefix = histories.loc[
            histories["engine_id"].eq(8) & histories["cycle"].le(3)
        ].drop(columns=["partition", "rul"])
        prediction = model.predict(prefix, at=prefix.index[-1:]).iloc[0]
        self.assertAlmostEqual(validation["mae"].iloc[-1], abs(prediction - 9))
