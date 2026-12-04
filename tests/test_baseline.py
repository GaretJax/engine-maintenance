"""Test age-only remaining-life and failure-risk estimates."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import pandas as pd
from click.testing import CliRunner

from engine_maintenance.baseline import (
    build_age_curve,
    export_age_baseline,
    lookup_age_baseline,
    predict_age_baseline,
)
from engine_maintenance.cli import main


class AgeBaselineTests(TestCase):
    """Verify the estimates use only surviving fit engines in the same subset."""

    def setUp(self) -> None:
        """Build lifetimes with examples of conditional survival and no support."""
        self.splits = pd.DataFrame(
            {
                "subset": ["FD001"] * 6 + ["FD002"],
                "engine_id": [1, 2, 3, 4, 5, 6, 1],
                "partition": ["fit"] * 5 + ["validation", "fit"],
                "cycles_to_failure": [160, 180, 190, 210, 250, 500, 700],
            }
        )
        self.cohort = pd.DataFrame(
            {
                "subset": ["FD001"] * 3,
                "engine_id": [6, 7, 8],
                "partition": ["validation", "calibration", "validation"],
                "cycle": [180, 210, 250],
                "rul": [320, 5, 20],
            }
        )

    def test_export_contains_only_fit_engine_lifetimes(self) -> None:
        """Write the reference without cohort data or held-out lifetimes."""
        with TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            self.splits.to_csv(data_dir / "engine_splits.csv", index=False)
            path = export_age_baseline(data_dir)
            self.assertEqual(path.name, "age_baseline_reference.parquet")
            reference = pd.read_parquet(path)
        self.assertEqual(
            reference.columns.tolist(), ["subset", "engine_id", "cycles_to_failure"]
        )
        self.assertEqual(
            reference["cycles_to_failure"].tolist(), [160, 180, 190, 210, 250, 700]
        )

    def test_age_baseline_command_exports_and_summarizes_artifacts(self) -> None:
        """Use one command to save and preview all three artifacts."""
        with TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            settings = data_dir / "settings.toml"
            settings.touch()
            self.splits.to_csv(data_dir / "engine_splits.csv", index=False)
            self.cohort.to_parquet(data_dir / "inspection_cohort.parquet", index=False)
            result = CliRunner().invoke(
                main, ["--settings", str(settings), "age-baseline", "--summary"]
            )
            self.assertEqual(result.exit_code, 0, result.output)
            self.assertIn("6 rows × 3 columns", result.output)
            self.assertIn("948 rows × 8 columns", result.output)
            self.assertIn("3 rows × 11 columns", result.output)
            reference = pd.read_parquet(data_dir / "age_baseline_reference.parquet")
            curve = pd.read_parquet(data_dir / "age_baseline_curve.parquet")
            predictions = pd.read_parquet(data_dir / "age_baseline.parquet")
        self.assertNotIn(500, reference["cycles_to_failure"].tolist())
        self.assertFalse(curve.duplicated(["subset", "cycle"]).any())
        self.assertEqual(predictions["age_rul_n"].tolist(), [3, 1, 0])

    def test_lookup_needs_only_subset_and_cycle(self) -> None:
        """Predict supported ages and leave unsupported predictions missing."""
        reference = self.splits.loc[self.splits["partition"].eq("fit")]
        curve = build_age_curve(reference)
        observations = pd.DataFrame(
            {"subset": ["FD001"] * 4 + ["unknown"], "cycle": [180, 180, 249, 250, 180]}
        )
        result = lookup_age_baseline(observations, curve)
        self.assertEqual(result["age_rul_n"].tolist(), [3, 3, 1, 0, 0])
        self.assertAlmostEqual(result["average_useful_cycles"].iloc[0], 110 / 3)
        self.assertAlmostEqual(result["age_failure_prob"].iloc[0], 2 / 3)
        self.assertEqual(result["average_useful_cycles"].iloc[2], 1)
        self.assertTrue(result["average_useful_cycles"].iloc[3:].isna().all())
        self.assertTrue(result["age_failure_prob"].iloc[3:].isna().all())

    def test_empirical_risk_and_std_use_only_surviving_fit_engines(self) -> None:
        """Exclude lifetimes at or before inspection and count horizon ties."""
        result = predict_age_baseline(self.splits, self.cohort, horizon=30)
        self.assertEqual(result["age_rul_n"].tolist(), [3, 1, 0])
        self.assertEqual(result["age_failure_n"].tolist(), [2, 0, 0])
        self.assertEqual(result["risk_horizon"].tolist(), [30, 30, 30])
        self.assertAlmostEqual(result["age_rul"].iloc[0], (10 + 30 + 70) / 3)
        self.assertAlmostEqual(result["age_rul_std"].iloc[0], 30.550504633)
        self.assertAlmostEqual(result["age_failure_prob"].iloc[0], 2 / 3)
        self.assertEqual(result["age_rul"].iloc[1], 40)
        self.assertEqual(result["age_failure_prob"].iloc[1], 0)
        self.assertTrue(pd.isna(result["age_rul_std"].iloc[1]))
        self.assertEqual(result["age_rul"].iloc[2], 0)
        self.assertTrue(pd.isna(result["age_rul_std"].iloc[2]))
        self.assertTrue(pd.isna(result["age_failure_prob"].iloc[2]))
