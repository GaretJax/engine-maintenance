"""Verify that all frozen models share exactly the same inspection rows."""

from dataclasses import dataclass
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import pandas as pd
from click.testing import CliRunner
from pandas.testing import assert_frame_equal

from engine_maintenance.baseline import build_age_curve
from engine_maintenance.cli import main
from engine_maintenance.cohort import COHORT_COLUMNS
from engine_maintenance.dataset import FIELDS
from engine_maintenance.inspection_scoring import (
    MODEL_LABELS,
    compare_validation_forecasts,
    forecast_inspections,
)


@dataclass(frozen=True, slots=True)
class _InspectionModel:
    subset: str
    offset: float
    window: int = 2
    feature_columns: tuple[str, ...] = ()

    def predict(
        self, histories: pd.DataFrame, *, at: pd.Index | None = None
    ) -> pd.Series:
        assert at is not None
        assert set(histories) == {"subset", *FIELDS}
        assert histories["subset"].eq(self.subset).to_numpy().all()
        ends = histories.groupby("engine_id")["cycle"].max()
        inspections = histories.loc[at]
        assert (
            inspections["cycle"].eq(inspections["engine_id"].map(ends)).to_numpy().all()
        )
        return inspections["cycle"] + self.offset


def _inputs() -> tuple[
    pd.DataFrame, pd.DataFrame, pd.DataFrame, dict[str, dict[str, _InspectionModel]]
]:
    histories = pd.DataFrame(
        [
            {
                **dict.fromkeys(FIELDS, 0.0),
                "subset": subset,
                "engine_id": engine,
                "cycle": age,
                "partition": partition,
                "rul": 5 - age,
            }
            for subset, engine, partition in (
                ("FD001", 1, "calibration"),
                ("FD001", 2, "validation"),
                ("FD002", 2, "validation"),
            )
            for age in range(1, 6)
        ],
        index=pd.Index(range(20, 35)),
    )
    # Intentionally not in history order: validation rows precede calibration.
    cohort = histories.loc[[31, 27, 21], COHORT_COLUMNS].reset_index(drop=True)
    curve = build_age_curve(
        pd.DataFrame(
            {"subset": ["FD001", "FD001", "FD002"], "cycles_to_failure": [3, 5, 2]}
        )
    )
    models = {
        column: {subset: _InspectionModel(subset, i) for subset in ("FD001", "FD002")}
        for i, column in enumerate(MODEL_LABELS)
        if column != "age_rul"
    }
    return histories, cohort, curve, models


class InspectionScoringTests(TestCase):
    """Check row alignment, baseline fallback, and validation-only metrics."""

    def test_aligned_forecasts_and_validation_metrics(self) -> None:
        """Preserve the cohort, including unsupported ages and both partitions."""
        histories, cohort, curve, models = _inputs()
        forecasts = forecast_inspections(histories, cohort, curve, models, window=2)
        assert_frame_equal(forecasts[COHORT_COLUMNS], cohort)
        self.assertEqual(forecasts["age_rul"].tolist(), [0, 2, 2])
        self.assertEqual(forecasts["age_rul_n"].tolist(), [0, 1, 2])
        self.assertEqual(forecasts["neural_rul"].tolist(), [7, 8, 7])

        comparison = compare_validation_forecasts(forecasts)
        self.assertEqual(len(comparison), 3 * len(MODEL_LABELS))
        self.assertTrue(comparison["partition"].eq("validation").all())
        pooled_age = comparison.query("subset == 'All' and model == 'age_rul'").iloc[0]
        self.assertEqual(pooled_age["inspections"], 2)
        self.assertAlmostEqual(pooled_age["mae"], 1.5)
        self.assertAlmostEqual(pooled_age["rmse"], 4.5**0.5)
        self.assertAlmostEqual(pooled_age["bias"], -1.5)
        altered = forecasts.copy()
        altered.loc[altered["partition"].eq("calibration"), "rul"] = 1000
        assert_frame_equal(compare_validation_forecasts(altered), comparison)

    def test_rejects_stale_cohort_and_mismatched_window(self) -> None:
        """Reject partition drift and model artifacts from a different window."""
        histories, cohort, curve, models = _inputs()
        stale = cohort.copy()
        stale.loc[0, "partition"] = "calibration"
        with self.assertRaisesRegex(ValueError, "does not match"):
            forecast_inspections(histories, stale, curve, models, window=2)
        with self.assertRaisesRegex(ValueError, "expected 3"):
            forecast_inspections(histories, cohort, curve, models, window=3)

    def test_score_command_names_missing_prerequisite(self) -> None:
        """Do not silently train missing models or prepare data during scoring."""
        with TemporaryDirectory() as tmp:
            settings_path = Path(tmp) / "settings.toml"
            settings_path.touch()
            result = CliRunner().invoke(
                main, ["--settings", str(settings_path), "score-inspections"]
            )
            self.assertNotEqual(result.exit_code, 0)
            self.assertIn("Run prepare-data first", result.output)
