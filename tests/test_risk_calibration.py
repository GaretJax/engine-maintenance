"""Verify calibration-only fitting and held-out failure-risk reporting."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import numpy as np
import pandas as pd
from click.testing import CliRunner
from pandas.testing import assert_frame_equal

from engine_maintenance.cli import main
from engine_maintenance.inspection_scoring import FORECASTS_NAME, MODEL_LABELS
from engine_maintenance.risk_calibration import (
    PREVALENCE_COLUMN,
    RISK_LABELS,
    evaluate_failure_risk,
    fit_risk_calibration,
)


def _forecasts() -> pd.DataFrame:
    frame = pd.DataFrame(
        {
            "subset": ["FD001", "FD002", "FD001", "FD002", "FD001", "FD002", "FD002"],
            "engine_id": list(range(1, 8)),
            "partition": ["calibration"] * 4 + ["validation"] * 3,
            "cycle": [100] * 7,
            "rul": [6, 10, 11, 60, 9, 10, 60],
        }
    )
    for i, column in enumerate(MODEL_LABELS):
        frame[column] = [5 + i, 9 + i, 18 + i, 40 + i, 11 + i, 10 + i, 35 + i]
    return frame


class RiskCalibrationTests(TestCase):
    """Check the event definition, split discipline, and artifacts."""

    def test_validation_outcomes_do_not_affect_fitted_curves(self) -> None:
        """Changing held-out outcomes changes accuracy, not the fitted probabilities."""
        forecasts = _forecasts()
        first = evaluate_failure_risk(forecasts, horizon=10)
        changed = forecasts.copy()
        changed.loc[changed["partition"].eq("validation"), "rul"] = 1000
        second = evaluate_failure_risk(changed, horizon=10)
        self.assertEqual(first.calibration, second.calibration)
        self.assertEqual(first.calibration.events, 2)
        self.assertEqual(first.calibration.prevalence, 0.5)
        self.assertEqual(
            first.validation["failure_event"].tolist(), [True, True, False]
        )
        assert_frame_equal(
            first.validation[list(RISK_LABELS)], second.validation[list(RISK_LABELS)]
        )
        assert_frame_equal(
            first.calibration.predict(first.validation.drop(columns="rul")),
            first.validation[list(RISK_LABELS)],
        )
        self.assertEqual(second.validation["failure_event"].sum(), 0)
        unrelated = forecasts.copy()
        unrelated.loc[unrelated["partition"].eq("validation"), "ridge_rul"] = -999
        self.assertEqual(fit_risk_calibration(unrelated, horizon=10), first.calibration)

    def test_rejects_one_class_and_engine_overlap(self) -> None:
        """A curve needs both outcomes, and partitions cannot share an engine."""
        forecasts = _forecasts()
        with self.assertRaisesRegex(ValueError, "both failures and survivors"):
            evaluate_failure_risk(forecasts, horizon=1)
        forecasts.loc[4, "engine_id"] = 1
        with self.assertRaisesRegex(ValueError, "one forecast per"):
            evaluate_failure_risk(forecasts, horizon=10)

    def test_cli_writes_horizon_specific_artifacts(self) -> None:
        """Verify row alignment, squared errors, and reliability-bin denominators."""
        forecasts = _forecasts()
        with TemporaryDirectory() as tmp:
            data_dir = Path(tmp)
            settings = data_dir / "settings.toml"
            settings.write_text("risk_horizon = 10\n", encoding="utf-8")
            forecasts.to_parquet(data_dir / FORECASTS_NAME, index=False)
            args = ["--settings", str(settings), "calibrate-risk"]
            result = CliRunner().invoke(main, [*args, "--summary"])
            self.assertEqual(result.exit_code, 0, (result.output, result.exception))
            self.assertIn("Calibration: 2/4", result.output)
            self.assertIn("FD002", result.output)
            override = CliRunner().invoke(main, [*args, "--horizon", "11"])
            self.assertEqual(
                override.exit_code, 0, (override.output, override.exception)
            )
            self.assertIn("Calibration: 3/4", override.output)
            parameters = json.loads(
                (data_dir / "risk_calibration_10.json").read_text(encoding="utf-8")
            )
            risks = pd.read_parquet(data_dir / "validation_risks_10.parquet")
            metrics = pd.read_csv(data_dir / "validation_risk_metrics_10.csv")
            bins = pd.read_csv(data_dir / "validation_risk_reliability_10.csv")

        self.assertEqual(parameters["horizon"], 10)
        self.assertEqual(parameters["events"], 2)
        self.assertEqual(set(parameters["curves"]), set(MODEL_LABELS))
        assert_frame_equal(
            risks[forecasts.columns], forecasts.iloc[-3:].reset_index(drop=True)
        )
        pooled = metrics.query("subset == 'All'").set_index("model")
        self.assertEqual(pooled.at[PREVALENCE_COLUMN, "brier"], 0.25)
        for model in RISK_LABELS:
            self.assertAlmostEqual(
                pooled.at[model, "brier"],
                np.square(risks[model] - risks["failure_event"].astype(float)).mean(),
            )
        self.assertTrue(
            bins.groupby("model")["inspections"].sum().eq(3).to_numpy().all()
        )
        self.assertTrue(
            bins["observed_rate"]
            .between(bins["wilson_low"] - 1e-12, bins["wilson_high"] + 1e-12)
            .to_numpy()
            .all()
        )
